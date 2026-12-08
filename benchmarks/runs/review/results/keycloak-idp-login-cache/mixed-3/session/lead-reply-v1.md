QUESTION FOR ARCHITECT: When an organization is disabled or re-enabled, should `InfinispanOrganizationProvider` invalidate `cacheKeyForLogin`, or should `InfinispanIdentityProviderStorageProvider.getForLogin` filter `idp.isEnabled()` dynamically on resolution?
RULING: Invalidation across domain boundaries is necessary but insufficient alone; `InfinispanIdentityProviderStorageProvider.getForLogin` MUST dynamically filter IDPs via `IdentityProviderModel::isEnabled` on resolution (enforcing the SPI contract for all callers), and `InfinispanOrganizationProvider` SHOULD invalidate login caches on organization lifecycle events.

# Product Brief

## Problem Statement & Impact
During login, Keycloak retrieves identity providers via `IdentityProviderStorageProvider.getForLogin`. Prior to this change, every login request bypassed the Infinispan 2nd-level cache and triggered direct SQL queries via `idpDelegate.getForLogin`, causing database contention and elevated authentication latency on high-throughput realms with multiple identity providers and organizations.

## Solution & Scope
- **In Scope**: Infinispan 2nd-level query caching for `getForLogin(FetchMode, String)` via `IdentityProviderListQuery`; targeted cache invalidation upon IDP creation, update, and removal; integration test validation.
- **Explicitly Out of Scope**: Caching IDP mappers, altering SPI method signatures, or modifying login theme templates.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When an unauthenticated user loads the realm login page, the system displays all eligible identity providers within <5ms without issuing database queries.

## Success Metrics
- **North Star Metric**: 95th percentile login page IDP retrieval latency reduced by ≥70% under load.
- **Guardrail Metrics**: Zero stale or disabled IDP exposure on login screens; cache hit ratio ≥95% on steady-state login flows.
- **Instrumentation**: Infinispan cache statistics (`quickperf` query counter assertions in test suite; MicroProfile metrics in production).

## Risks & Mitigations
- **Risk**: Leaking disabled or unauthorized organization IDPs when an organization is disabled after query caching.
  - *Mitigation*: Filter resolved models by `idp.isEnabled()` inside `InfinispanIdentityProviderStorageProvider.getForLogin`.
- **Risk**: High cache churn on frequent IDP metadata updates.
  - *Mitigation*: Invalidation is scoped: non-login attribute updates (e.g., trust email) preserve login query cache entries.

## Key Assumptions & Chief Architect Rulings
- **Assumption**: All callers of `getForLogin` rely on the provider contract returning strictly enabled, login-eligible brokers.
- **Architect Ruling**: The cache provider must encapsulate eligibility invariants. Pushing defensive filtering to UI beans violates module encapsulation.

---

# PRD

## Verified Baseline
- **Base Commit**: `7a0253a50048f6159c8e645209944346c190c173`
- **Reviewed Commit**: `df0739a636e66f34a7236ae14ce4209f6a200bcd`
- **Target Files**:
  - [InfinispanIdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java)
  - [IdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java)
  - [OrganizationAwareIdentityProviderBean.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java)
  - [OrganizationCacheTest.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java)

## Functional Requirements
- **FR-1**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST cache IDP internal IDs per `realmId + ".idp.login." + mode` in `IdentityProviderListQuery`.
  - *Given* a populated cache for `FetchMode`, *When* `getForLogin` is called, *Then* IDs are resolved from cache without calling `idpDelegate.getForLogin`.
- **FR-2**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST verify `idp.isEnabled()` on all returned models.
  - *Given* an IDP cached when its organization was enabled, *When* the organization is subsequently disabled, *Then* `getForLogin` MUST NOT return the disabled IDP.
- **FR-3**: IDP mutations MUST invalidate all login caches when login availability changes.
  - *Given* an existing IDP, *When* its `hideOnLogin`, `enabled`, or `organizationId` attributes change, *Then* all `cacheKeyForLogin(realm, mode)` keys MUST be invalidated.
- **FR-4**: IDP mutations NOT affecting login eligibility MUST NOT invalidate login caches.
  - *Given* an IDP where `getLoginPredicate()` evaluates identically before and after update, *When* `update()` executes, *Then* login query cache entries MUST remain intact.
- **FR-5**: Test cleanup MUST target created IDP aliases explicitly.
  - *Given* test IDPs created with alias `idp-alias-i`, *When* cleanup runs, *Then* `testRealm().identityProviders().get("idp-alias-" + i).remove()` MUST be called.

## Non-Functional Requirements
- **Performance**: Cache hit retrieval latency < 5ms (P99). Database queries during warm login rendering = 0.
- **Reliability**: If any cached IDP ID fails to resolve (`idp == null`), the provider MUST register invalidation and fall back to `idpDelegate`.
- **Security**: Broker public configuration (`BROKER_PUBLIC`) must be strictly honored; non-public organization brokers MUST NEVER appear in `FetchMode.ALL` or `FetchMode.ORG_ONLY` queries without specific organization context.

## Invariants & Architecture Compliance
- **Vertical Slice / SPI Encapsulation**: Callers of `IdentityProviderStorageProvider` (such as `IdentityProviderBean`) must not implement defensive filtering to compensate for cache provider shortcomings.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Public SPI contracts must remain self-contained. Leaking cache-wrapping artifacts into `services/` violates module boundaries.
- **02 Coding Practices §1.1 (SRP) & §5**: Predicate evaluation in `IdentityProviderStorageProvider.java:254` must defensively guard against `idp.getConfig() == null`.
- **02 Coding Practices §3**: [InfinispanIdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java) (447 lines) exceeds 250 lines and requires top-of-file justification.

## Standards & Compliance
- **Security & Privacy**: N/A: No credentials, tokens, or PII stored in query caches (only IDP UUIDs).
- **Rollback Safety**: Reversible with zero schema or data migration impact.

## Test Plan
- **Integration Test Suite**: `OrganizationCacheTest#testCacheIDPForLogin` (Arquillian integration test).
- **Required New Test Cases**:
  1. Organization disabled dynamically: verify IDPs are excluded from subsequent `getForLogin` calls.
  2. Organization re-enabled: verify IDPs reappear.
  3. Clean test teardown: verify no remaining test IDPs in realm.

## Traceability
| Requirement | Implementation | Verifying Test |
| :--- | :--- | :--- |
| FR-1 | `InfinispanIdentityProviderStorageProvider.java#L214-L243` | `OrganizationCacheTest#testCacheIDPForLogin` (L389–415) |
| FR-2 | `InfinispanIdentityProviderStorageProvider.java#L244-L254` | Missing (Blocked by CE objection) |
| FR-3 | `InfinispanIdentityProviderStorageProvider.java#L403-L418` | `OrganizationCacheTest#testCacheIDPForLogin` (L466–534) |
| FR-4 | `InfinispanIdentityProviderStorageProvider.java#L409-L412` | `OrganizationCacheTest#testCacheIDPForLogin` (L442–464) |
| FR-5 | `OrganizationCacheTest.java#L381, L425` | `OrganizationCacheTest#testCacheIDPForLogin` |

## Observability & Operability
- **Metrics**: Track Infinispan cache hit/miss/invalidation counts via `vendor.infinispan.realms.cache` telemetry.
- **Runbook**: Cache eviction issues remediated by clearing the realm cache via admin console or CLI.

## Rollout, Flagging & Rollback
- **Rollout**: Enabled automatically when caching and organization features are active.
- **Rollback**: Clean git revert of commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`.

## Dependencies & Supply Chain
- `N/A: No new external libraries or dependencies added.`

## Unverified Claims
- **Claim**: [OrganizationAwareIdentityProviderBean.java#L75, L80](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L75): `// re-check isEnabled as idp might have been wrapped.`
  - *Status*: Unverified claim and architectural defect. Pushing `idp.isEnabled()` checking to UI beans masks the fact that `getForLogin` returns disabled providers to any other caller.
  - *Verification*: Direct integration test invoking `session.identityProviders().getForLogin(ORG_ONLY, null)` when an organization is disabled.

---

# Executive Summary

## Council Verdict: REJECT (Do Not Ship As Is)
The change introduces an essential performance optimization for Keycloak login flows, but contains severe defects in cache contract enforcement, exception safety, performance regressions on deletes, and test suite hygiene.

## Chief Engineer Objections
1. **SPI Contract Leak & Stale Cache** ([InfinispanIdentityProviderStorageProvider.java#L244-L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L244-L254)): `getForLogin` resolves cached IDs and streams them without filtering `idp.isEnabled()`. If an organization is disabled, its IDPs are still returned by `getForLogin`. The workaround added to [OrganizationAwareIdentityProviderBean.java#L75, L80](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L75) confirms this defect.
2. **Missing Invalidation Check** ([InfinispanIdentityProviderStorageProvider.java#L217](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L217)): Unlike `getByOrganization` (line 173), `getForLogin` checks only `isInvalid(cacheKey)` and ignores `organizationId != null && isInvalid(organizationId)`.
3. **NullPointerException Hazard** ([IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254)): `idp.getConfig().get(...)` will throw an unhandled NPE if `idp.getConfig()` is null.
4. **Performance Regression in `remove`** ([InfinispanIdentityProviderStorageProvider.java#L100](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L100)): Unconditional call to `idpDelegate.getByAlias(alias)` forces a synchronous database query even on cache hits.
5. **Broken Test Cleanup** ([OrganizationCacheTest.java#L381, L425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381)): Cleanup registers `get("alias")::remove` instead of the created alias variable, failing to clean up 21 created IDPs and corrupting shared test realm state.

## Chief Architect Ruling
The pull request is **REJECTED**. The developer must remediate the 5 identified defects:
1. Filter by `IdentityProviderModel::isEnabled` directly in `InfinispanIdentityProviderStorageProvider.getForLogin` and remove the leaky filter from `OrganizationAwareIdentityProviderBean`.
2. Check `isInvalid(organizationId)` in `getForLogin`.
3. Guard `idp.getConfig() != null` in `LoginFilter.getLoginPredicate()`.
4. Restore lazy delegate lookup in `remove(alias)`.
5. Fix test cleanup in `OrganizationCacheTest.java`.

## Operator Action
Do not deploy or merge commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`. Require the engineering team to resolve all Chief Engineer objections and resubmit for Council sign-off.