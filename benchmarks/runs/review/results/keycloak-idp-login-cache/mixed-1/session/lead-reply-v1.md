QUESTION FOR ARCHITECT: Does the SPI contract for `IdentityProviderStorageProvider.getForLogin` require that returned identity provider streams strictly filter out disabled providers (including dynamically disabled organization-linked providers), or is caller-side filtering expected?
QUESTION FOR ARCHITECT: Does S-02 §3 (250-line limit) require legacy Keycloak classes and test suites modified in PRs to include a top-of-file exception comment, or must they be refactored into smaller sub-modules immediately?

# Product Brief

## Problem Statement & Impact
Every login page render executes un-cached database queries via `session.identityProviders().getForLogin(...)` to resolve identity providers (IdPs) for realm-level and organization-specific authentication flows ([IdentityProviderBean.java#L238](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L238), [OrganizationAwareIdentityProviderBean.java#L58-L82](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L58-L82)). Under high traffic, this causes repetitive relational database queries and elevated latency on authentication front doors.

## Solution & Scope
- **In Scope**: Infinispan 2nd-level query caching for `IdentityProviderStorageProvider.getForLogin(FetchMode, String)` across `REALM_ONLY`, `ORG_ONLY`, and `ALL` fetch modes ([InfinispanIdentityProviderStorageProvider.java#L214-L255](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L214-L255)); selective invalidation on IdP creation, update, and removal; integration tests in `OrganizationCacheTest`.
- **Out of Scope**: Caching for other IdP queries (`getByFlow`, `getAllStream`), pagination adjustments, and schema alterations.

## User Journeys & Jobs-to-be-Done
- **JTBD 1**: When an end-user navigates to a realm or organization login page, the system must retrieve eligible IdPs from the cache in <5ms without hitting the primary database.
- **JTBD 2**: When an administrator updates an IdP or its organization association, cached login views must reflect the changes on subsequent requests across the cluster.

## Success Metrics
- **North Star Metric**: 95th percentile database query count on `/auth` endpoints drops by ≥90% under sustained load.
- **Guardrail Metrics**: 0% stale IdP presentation (invalidation latency <50ms cluster-wide); 0 regressions in existing broker login tests.
- **Instrumentation**: Metrics captured via Micrometer/Infinispan stats on `realms` cache hits/misses.

## Risks & Mitigations
- **Cache Thrashing Across Organizations**: Using a single realm-level key for multiple organizations causes frequent cache invalidation during updates ([InfinispanIdentityProviderStorageProvider.java#L215-L242](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L215-L242)). *Mitigation*: Isolate cache keys per organization ID when `organizationId != null`.
- **Stale Organization State**: Disabling an organization fails to invalidate the login cache. *Mitigation*: Register invalidation hooks on organization status changes.

## Key Assumptions & Chief Architect Rulings
- *Assumption 1*: `getForLogin` contract requires returning only active, login-eligible providers.
- *Architect Ruling 1*: The caching provider MUST enforce `idp.isEnabled()` directly; leaking disabled providers to presentation beans violates separation of concerns.
- *Architect Ruling 2*: Existing legacy files exceeding 250 lines MUST include a top-of-file exception comment as required by S-02 §3.

---

# PRD

## Verified Baseline
- **Base Commit**: `7a0253a50048f6159c8e645209944346c190c173`
- **Head Commit**: `df0739a636e66f34a7236ae14ce4209f6a200bcd`
- **Modified Components**:
  * `model/infinispan/.../InfinispanIdentityProviderStorageProvider.java`
  * `server-spi/.../IdentityProviderStorageProvider.java`
  * `services/.../OrganizationAwareIdentityProviderBean.java`
  * `testsuite/.../OrganizationCacheTest.java`

## Functional Requirements
- **FR-1**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST return cached IdP internal IDs when present and valid.
  * *Given* a realm with cached login IdPs, *When* `getForLogin(mode, orgId)` is called, *Then* results MUST be served from `IdentityProviderListQuery` without delegating to `JpaIdentityProviderStorageProvider`.
- **FR-2**: Login query caches MUST be invalidated when an IdP's login eligibility or organization binding changes.
  * *Given* a cached login IdP query, *When* an IdP is updated from `hideOnLogin=true` to `hideOnLogin=false` or bound to an organization, *Then* `cacheKeyForLogin` for all `FetchMode`s MUST be invalidated ([InfinispanIdentityProviderStorageProvider.java#L403-L418](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L403-L418)).
- **FR-3**: Storage provider MUST NOT return disabled IdPs.
  * *Given* an IdP wrapped in `createOrganizationAwareIdentityProviderModel`, *When* its parent organization is disabled, *Then* `getForLogin` MUST filter out the disabled IdP prior to returning the stream.
- **FR-4**: Null config safety MUST be enforced.
  * *Given* an `IdentityProviderModel` with `config == null`, *When* `LoginFilter.getLoginPredicate()` evaluates the model, *Then* it MUST evaluate to `false` without throwing `NullPointerException`.

## Non-Functional Requirements
- **NFR-1 (Latency)**: Cache hit lookup latency MUST be p99 < 5ms.
- **NFR-2 (Throughput)**: Supported login query rate MUST scale linearly with Infinispan read capacity.
- **NFR-3 (Reliability)**: Invalidation events MUST propagate across cluster nodes within 50ms.
- **NFR-4 (Security & Privacy)**: N/A: No new PII or credentials cached; only internal IDs are retained.

## Invariants & Architecture Compliance
- Cache key namespace isolation MUST prevent cross-tenant key pollution.
- Storage SPI contracts MUST remain self-contained; UI beans MUST NOT patch broken storage semantics.

## Engineering Standards Compliance
- **00-manifest.md**: Applied sub-standards S-01, S-02, and S-03.
- **01-architecture.md §2**: Violated by `OrganizationAwareIdentityProviderBean.java#L75,80` masking storage layer state defects in presentation layer.
- **02-coding-practices.md §1.1 (SRP)**: Violated by presentation layer performing core business filtering.
- **02-coding-practices.md §3**: Violated by `InfinispanIdentityProviderStorageProvider.java` (447 lines) and `OrganizationCacheTest.java` (536 lines) lacking over-250 line header justifications.
- **03-documentation.md §5**: Comments in code must document architectural rationale, not workarounds.

## Standards & Compliance
- **Security**: Public broker validation respects `BROKER_PUBLIC` attribute ([IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254)).
- **Reliability**: Cluster-wide invalidation via `RealmCacheSession.registerInvalidation`.
- **Rollback**: Clean revert of commit `df0739a636e66f34a7236ae14ce4209f6a200bcd` leaves database schema unaltered.

## Test Plan
- **Repro & Unit Tests**:
  * Unit test verifying `LoginFilter.getLoginPredicate()` handles `null` config maps safely.
  * Concurrency test verifying multiple organization queries do not invalidate shared realm cache keys.
- **Integration Tests**:
  * Fix existing leaks in `OrganizationCacheTest.java#L380,428`.
  * Add test verifying that disabling an organization immediately invalidates or suppresses cached IdPs in `getForLogin`.

## Traceability
| Requirement | Implementation File | Verification Test |
| :--- | :--- | :--- |
| FR-1 (Caching) | `InfinispanIdentityProviderStorageProvider.java#L214` | `OrganizationCacheTest#testCacheIDPForLogin` |
| FR-2 (Invalidation) | `InfinispanIdentityProviderStorageProvider.java#L382` | `OrganizationCacheTest#testCacheIDPForLogin` |
| FR-3 (Disabled IdP) | Missing in Storage Provider (`L244-255`) | **Missing (Defect)** |
| FR-4 (Null Safety) | `IdentityProviderStorageProvider.java#L254` | **Missing (Defect)** |

## Observability & Operability
- **Metrics**: Track Infinispan cache hit/miss ratio for `.idp.login` keys.
- **Alerts**: Alert on hit ratio < 80% under standard login traffic.
- **Runbook**: N/A: Standard Keycloak Infinispan eviction applies.

## Rollout, Flagging & Rollback
- Feature tied to `Feature.ORGANIZATION` and standard Infinispan realm cache provider.
- Rollback: Revert PR commit without database migrations.

## Dependencies & Supply Chain
- N/A: No new dependencies introduced.

## Unverified Claims
- `OrganizationAwareIdentityProviderBean.java#L75,80`: Claim that re-checking `idp.isEnabled()` only in UI bean guarantees disabled providers are excluded across the system. *Verification*: Integration test calling `getForLogin` directly.
- `InfinispanIdentityProviderStorageProvider.java#L118`: Claim that `removeAll()` is only called during realm deletion. *Verification*: Code path audit of all `removeAll()` invocations.

---

# Executive Summary

## Summary Narrative
PR `df0739a636e66f34a7236ae14ce4209f6a200bcd` adds Infinispan second-level caching for `IdentityProviderStorageProvider.getForLogin` to reduce database contention during user login flows. While the caching concept is valid, the current implementation contains critical defects in cache invalidation, multi-tenant concurrency, test cleanup, and architectural boundary separation.

## Chief Engineer Technical Verdict & Code Objections
**VERDICT: REJECT (Changes Requested)**

1. **Defective Test Cleanup Leaking Realm State**:
   * [OrganizationCacheTest.java#L380](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L380) and [OrganizationCacheTest.java#L428](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L428): `getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);` passes the string literal `"alias"` instead of the loop variable `idpRep.getAlias()`. 21 test providers are leaked across test executions.
2. **Missing Invalidation on Organization State Changes**:
   * Disabling an organization ([OrganizationAdapter.java#L110](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/organization/OrganizationAdapter.java#L110)) triggers `registerOrganizationInvalidation` ([InfinispanOrganizationProvider.java#L300](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/organization/InfinispanOrganizationProvider.java#L300)), which does NOT invalidate `cacheKeyForLogin`. The login cache continues serving disabled organization IdPs.
3. **Leaky Abstraction & Presentation Layer Band-Aid**:
   * [OrganizationAwareIdentityProviderBean.java#L75,80](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L75): Adding `.filter(idp -> idp.isEnabled())` in the UI bean works around `InfinispanIdentityProviderStorageProvider.getForLogin` returning disabled providers, violating S-02 §1.1. Line 58 (`onlyRealmBrokers`) and third-party callers remain unprotected.
4. **Cache Thrashing Under Multi-Organization Concurrency**:
   * [InfinispanIdentityProviderStorageProvider.java#L77,236](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L77): For `ORG_ONLY` and `ALL`, the cache key is realm-wide while queries are partitioned by `searchKey`. Querying a new organization triggers `cache.invalidateObject(cacheKey)`, wiping the query cache for all organizations in the realm.
5. **NPE Risk on Null Config**:
   * [IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254): `idp.getConfig().get(...)` fails with `NullPointerException` if an IdP has a null config map.
6. **Loss of Result Ordering**:
   * [InfinispanIdentityProviderStorageProvider.java#L244](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L244): Collecting into `HashSet` introduces non-deterministic order.
7. **Standards Violations**:
   * `InfinispanIdentityProviderStorageProvider.java` (447 lines) and `OrganizationCacheTest.java` (536 lines) exceed 250 lines without top-of-file justifications (S-02 §3).

## Chief Architect Binding Ruling
**RULING: DO NOT SHIP AS IS.**
The PR MUST NOT ship in its current state. The author must:
1. Fix test cleanup in `OrganizationCacheTest.java#L380,428`.
2. Move `idp.isEnabled()` filtering into `InfinispanIdentityProviderStorageProvider.getForLogin` to uphold the SPI contract.
3. Scope the Infinispan cache key by `organizationId` when present to eliminate multi-tenant cache thrashing.
4. Add null guards to `idp.getConfig()` in `getLoginPredicate()`.
5. Add top-of-file justification comments to comply with S-02 §3.

## Council Sign-Off Status
- **Council Lead (Principal PM & Staff Systems Co-Pilot)**: SIGNED OFF WITH CONCERNS (HOLD)
- **Chief Engineer**: REJECTED (Unresolved Objections)
- **Chief Architect**: REJECTED (Do Not Ship Ruling)
- **Operator Action Required**: None. Awaiting author remediation before re-deliberation.