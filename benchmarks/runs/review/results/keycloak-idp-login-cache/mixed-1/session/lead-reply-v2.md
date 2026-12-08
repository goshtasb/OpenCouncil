# Response to Objections
1. **Disabled Providers Leaked by Storage Layer**: Adopted per Ruling 1 and R1. [InfinispanIdentityProviderStorageProvider.java#L218,249,254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L218) must filter all returned streams with `LoginFilter.getLoginPredicate()` post-wrap and post-reload. Withdrew draft v1's org invalidation hook.
2. **Stale Cache on Inactive Provider Updates**: Adopted per Ruling 2. Post-reload predicate filtering guarantees hidden or link-only providers are omitted even if updated while their organization was disabled. Added disable → update `hideOnLogin=true` → re-enable test sequence.
3. **SPI Login Predicate Impact on Federated Identities**: Adopted per Ruling 3. Documented that [IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254) restricts federated identities via [IdentityProviderBean.java#L226](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L226) when orgs are disabled; pinned by a required test.
4. **Defective Test Cleanup Leaking Providers**: Adopted per Ruling 4. [OrganizationCacheTest.java#L381,425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381) and line 303 must call `idpRep.getAlias()::remove` instead of literal `"alias"`.
5. **Gaps in Invalidation & Return Stream Coverage**: Adopted per Ruling 5. Added assertions on returned stream aliases, coverage for login-eligible IdP creation/removal invalidation ([InfinispanIdentityProviderStorageProvider.java#L384-L388](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L384-L388)), and organization deletion unlinking.
6. **Invented Scope, Unsupported Metrics & Refuted Defects**: Adopted per Ruling 6. Dropped unmeasurable NFRs, Micrometer metrics, multi-org thrash, ordering, null-config NPE, per-org cache key scope, and `Feature.ORGANIZATION` coupling. Revised FR-1 to state cache hits resolve IDs via `session.identityProviders().getById`.
7. **Invented Verdicts & Standards Scope**: Adopted per Ruling 7. Removed simulated verdicts for other seats. Dropped claim that `REALM_ONLY` is unprotected. Treated >250 lines as S-02 §3 backlog per R2.

=== REVISED DOCUMENT ===

# Product Brief

## Problem Statement & Impact
Un-cached login page renders execute repeated relational database queries via `session.identityProviders().getForLogin(...)` ([IdentityProviderBean.java#L238](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L238), [OrganizationAwareIdentityProviderBean.java#L58-L82](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L58-L82)), generating unnecessary database contention for static identity provider configurations.

## Solution & Scope
- **In Scope**:
  - Infinispan second-level caching for `IdentityProviderStorageProvider.getForLogin(FetchMode, String)` using revisioned `IdentityProviderListQuery` entries ([InfinispanIdentityProviderStorageProvider.java#L214-L255](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L214-L255)).
  - Targeted invalidation on IdP creation, update, and removal ([InfinispanIdentityProviderStorageProvider.java#L84,93,111](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L84)).
  - Correcting test cleanup leaks and expanding invalidation test coverage in [OrganizationCacheTest.java#L369-L535](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L369-L535).
- **Explicitly Out of Scope**: Caching non-login queries (`getAllStream`, `getByFlow`), schema alterations, and third-party caching dependencies.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Authentication Rendering)**: When an unauthenticated user loads a login screen, the system resolves eligible IdPs from the Infinispan cache without querying the database for the query list.
- **JTBD 2 (Administrative Updates)**: When an administrator modifies an IdP or its organization binding, subsequent login queries reflect the change without manual cache eviction.

## Success Metrics
- **North Star Metric**: 0 delegate database list queries executed on cache hits in automated integration tests.
- **Guardrail Metrics**: 0 leaked IdP records in testsuite; 0 disabled or stale IdPs served by `getForLogin` across `REALM_ONLY`, `ORG_ONLY`, and `ALL` modes.
- **Instrumentation**: Measured via Arquillian RunOnServer cache assertions on `IdentityProviderListQuery` and direct `getForLogin` return checks.

## Risks & Mitigations
- **Leaking Disabled Providers**: JPA only checks the IdP table `ENABLED` column ([JpaIdentityProviderStorageProvider.java#L234](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/jpa/src/main/java/org/keycloak/models/jpa/JpaIdentityProviderStorageProvider.java#L234)), missing disabled organizations. *Mitigation*: Per R1, `InfinispanIdentityProviderStorageProvider.getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload.
- **Dependency & Vendor Risk**: N/A: No external libraries or third-party vendors introduced.

## Key Assumptions & Chief Architect Rulings
- **R1 (Binding)**: `IdentityProviderStorageProvider.getForLogin` MUST yield only models satisfying `LoginFilter.getLoginPredicate()` and `isEnabled()` after organization-aware wrapping and after reload by ID. UI beans MUST NOT filter storage results.
- **R2 (Binding)**: Files exceeding 250 lines require a top comment; missing comments are logged as God-File backlog debt and do not block merge.
- **Assumption 1**: The new clause in `LoginFilter.getLoginPredicate()` is intentional for federated identities in realms with disabled organizations and must be pinned with a test.

# PRD

## Verified Baseline
- **Base Commit**: `7a0253a50048f6159c8e645209944346c190c173`
- **Head Commit**: `df0739a636e66f34a7236ae14ce4209f6a200bcd`
- **Modified Components**:
  * [InfinispanIdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java)
  * [IdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java)
  * [OrganizationAwareIdentityProviderBean.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java)
  * [OrganizationCacheTest.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java)

## Functional Requirements
- **FR-1**: On cache hit, `getForLogin` MUST resolve cached provider IDs via `session.identityProviders().getById(id)` without querying the delegate list.
  * *Given* a realm with populated `IdentityProviderListQuery`, *When* `getForLogin(mode, orgId)` is called, *Then* IDs MUST be read from cache and resolved via `getById`.
- **FR-2**: Storage provider `getForLogin` MUST filter all returned models using `LoginFilter.getLoginPredicate()` post-wrap and post-reload.
  * *Given* an IdP of a disabled organization, *When* `getForLogin` is called with no UI bean present, *Then* the provider MUST be omitted from the stream (R1, S-01 §2.3, S-02 §1.1).
- **FR-3**: Invalidation MUST trigger when an IdP login availability or organization association changes.
  * *Given* a cached login query, *When* an IdP is created, removed, or updated altering login eligibility, *Then* `cacheKeyForLogin` across all `FetchMode`s MUST be invalidated ([InfinispanIdentityProviderStorageProvider.java#L382-L418](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L382-L418)).
- **FR-4**: Federated identity predicate MUST enforce `BROKER_PUBLIC` on organization-linked IdPs when organizations are disabled.
  * *Given* a realm with organizations disabled, *When* `IdentityProviderBean.getFederatedIdentityProviders` evaluates linked IdPs, *Then* providers with `organizationId != null` and `BROKER_PUBLIC != true` MUST be excluded ([IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254), [IdentityProviderBean.java#L213,226](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L213)).

## Non-Functional Requirements
- **NFR-1 (Correctness & Isolation)**: `getForLogin` MUST yield deterministic results and prevent cross-realm key leakage.
- **NFR-2 (Compatibility)**: `IdentityProviderStorageProvider` default methods MUST preserve binary and source compatibility.
- **NFR-3 (Security & Privacy)**: N/A: Only realm-scoped entity ID strings are stored; no credentials or PII.
- **NFR-4 (Accessibility & i18n)**: N/A: Backend caching logic with no user-facing UI or localized strings.
- **NFR-5 (Cost Envelope)**: N/A: Operates within existing JVM heap and Infinispan memory allocation.

## Invariants & Architecture Compliance
- Storage SPI encapsulation: Callers must not defensively filter disabled providers leaked by storage (S-01 §2.3, S-02 §1.1).
- Invalidation registration must participate in transaction lifecycle via `RealmCacheSession.registerInvalidation`.

## Engineering Standards Compliance
- **00-manifest.md**: Applied modular standards S-01, S-02, S-03.
- **01-architecture.md §2.3**: `getForLogin` public contract must guarantee its invariants.
- **02-coding-practices.md §1.1**: UI beans handle presentation; domain state filtering belongs in the storage provider.
- **02-coding-practices.md §3**: `InfinispanIdentityProviderStorageProvider.java` (447 lines) and `OrganizationCacheTest.java` (536 lines) exceed 250 lines; recorded as backlog debt per R2.
- **02-coding-practices.md §6**: Test cleanup must explicitly remove created fixtures; literal `'alias'` references violate this standard.
- **03-documentation.md §5**: Code comments must document architectural intent rather than explain defensive UI workarounds.

## Standards & Compliance
- **Security**: Private organization IdPs (`BROKER_PUBLIC=false`) are protected against unauthorized discovery.
- **Reliability**: Uses `AbstractRevisioned` cache entries ensuring consistency during concurrent cluster invalidations.
- **Rollback**: Reverting commit `df0739a636e66f34a7236ae14ce4209f6a200bcd` restores un-cached JPA behavior with 0 database schema changes.

## Test Plan
- **Integration Tests (`OrganizationCacheTest.java`)**:
  - *Cleanup Fix*: Update lines 381, 425, and 303 to remove actual created aliases ([OrganizationCacheTest.java#L381,425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381)).
  - *Stream Assertions*: Assert exact returned aliases for `REALM_ONLY`, `ORG_ONLY`, and `ALL` modes.
  - *Disabled Org Isolation*: Verify `getForLogin` without UI bean omits IdP when org is disabled, and includes it when re-enabled (Ruling 1).
  - *Update Sequence*: Disable org, set `hideOnLogin=true`, re-enable org, verify `getForLogin` omits IdP (Ruling 2).
  - *Eligible Invalidation*: Verify creating and removing login-eligible IdP invalidates login cache (Ruling 5).
  - *Org Deletion*: Verify deleting an org unlinks IdPs and invalidates login cache ([JpaOrganizationProvider.java#L141,368-371](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/jpa/src/main/java/org/keycloak/organization/jpa/JpaOrganizationProvider.java#L141)).
  - *Federated Predicate*: Verify federated identity evaluation in realm with organizations disabled (Ruling 3).

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-1 (Caching & Resolution) | `InfinispanIdentityProviderStorageProvider.java#L214-L255` | `OrganizationCacheTest#testCacheIDPForLogin` (presence checks) |
| FR-2 (Storage Filtering) | `InfinispanIdentityProviderStorageProvider.java#L218,249,254` | `OrganizationCacheTest#testDisabledOrgProviderOmittedWithoutBean` |
| FR-3 (Invalidation) | `InfinispanIdentityProviderStorageProvider.java#L382-L418` | `OrganizationCacheTest#testInvalidationOnEligibleCreateRemoveUpdate` |
| FR-4 (Federated Predicate) | `IdentityProviderStorageProvider.java#L254` | `OrganizationCacheTest#testFederatedIdentityWithDisabledOrgs` |

## Observability & Operability
- **Telemetry**: Monitored via standard Infinispan realm cache container statistics.
- **Alerts**: N/A: No custom alerts introduced.
- **Runbook**: N/A: Standard realm cache clearing clears all cached queries.

## Rollout, Flagging & Rollback
- **Rollout**: Active by default with Infinispan realm cache.
- **Flagging**: Organization-specific wrapping is gated by `Profile.Feature.ORGANIZATION`.
- **Rollback**: Revert commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`.

## Dependencies & Supply Chain
- N/A: No new dependencies introduced.

## Unverified Claims
- N/A: All requirements and verifications cite active repository code paths.

# Executive Summary

## Summary Narrative
PR `df0739a636e66f34a7236ae14ce4209f6a200bcd` adds Infinispan second-level caching for `IdentityProviderStorageProvider.getForLogin(...)` across `REALM_ONLY`, `ORG_ONLY`, and `ALL` modes. Council deliberation established that while the caching pattern is sound, the storage provider fails to filter disabled organization providers, contains an invalidation gap for providers modified while an organization is disabled, leaks test fixtures via defective test cleanup, and lacks test coverage for eligible invalidation and returned streams.

## Council Lead Recommendation
**Recommendation: HOLD FOR REQUIRED REMEDIATIONS**
The PR delivers valuable database query reduction for login screens, but requires the following targeted changes prior to sign-off:
1. **Enforce Storage Filtering**: Filter all returned streams in `InfinispanIdentityProviderStorageProvider.getForLogin` using `LoginFilter.getLoginPredicate()` post-wrap and post-reload (R1).
2. **Fix Test Cleanup**: Replace string literal `'alias'` with `idpRep.getAlias()` in `OrganizationCacheTest.java` lines 381, 425, and 303.
3. **Expand Test Coverage**: Add test assertions for returned stream aliases, eligible IdP creation/deletion invalidations, organization deletion unlinking, and update sequences during disabled organization states.
4. **Track Backlog Debt**: Record S-02 §3 file-size exceptions for `InfinispanIdentityProviderStorageProvider.java` and `OrganizationCacheTest.java` as technical debt per R2.