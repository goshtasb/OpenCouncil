You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: InfinispanIdentityProviderStorageProvider.getForLogin() recursively calls session.identityProviders().getById() instead of idpDelegate.getById(), causing the cache lookup to re-enter the same caching layer.
g2: Cleanup reference uses incorrect alias - should be 'idp-alias-' + i instead of 'alias'.

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The SPI contract and the 250-line rule both turn on what the code and S-02 already require. I'll read those before ruling.ANSWER 1: `IdentityProviderStorageProvider.getForLogin` MUST yield only models that satisfy `LoginFilter.getLoginPredicate()` and `isEnabled()` after organization-aware wrapping and after a cache hit reloads the model by internal id, including a provider whose linked organization is disabled. Compliance: `session.identityProviders().getForLogin(mode, orgId)` with no UI bean on the stack MUST omit a wrapped provider whose `isEnabled()` is false and MUST include that provider when the wrapped model is enabled. — Login eligibility is the storage method's public contract (S-01 §2.3, S-02 §1.1), so the enabled check belongs on the stream `getForLogin` yields. Outcome-Wrapped Guards require that check on the returned model, because wrapping can change `isEnabled` after the query and after the cache stores only ids.
ANSWER 2: A legacy source or test file this PR leaves over 250 lines MUST have a one-line top-of-file comment stating why it stays whole; split it in this PR only when the added code is its own reason to change and that same comment names the boundary. Compliance: `head -n 1` shows the justification, or `wc -l` is ≤250; a missing comment is a God-File backlog item and does not block merge. — S-02 §3 makes 250 a review trigger, requires the justification for a deliberate exception, and treats a missing justification as a backlog smell rather than an automatic failure. Proportionality forbids expanding this login-cache change into a module split of cohesive Keycloak types.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 7

The diff is at `df0739a6` and I read it against base `7a0253a5`. I did not run any tests (see "Not checked").

=== S4 (Chief Engineer round-01, objection) ===
1. **The storage layer breaks binding ruling R1: `getForLogin` returns disabled providers.**
   - **Evidence:**
     - `InfinispanIdentityProviderStorageProvider.java:218` and `:249` return `idpDelegate.getForLogin(...).map(this::createOrganizationAwareIdentityProviderModel)` without filtering.
     - On a cache hit, `:244-252` loads each cached id with `session.identityProviders().getById(id)`, which wraps the model (`:432-445`). The ids are added with no `isEnabled()` check.
     - The JPA query only filters the IdP's own `ENABLED` column (`JpaIdentityProviderStorageProvider.java:234`). It never looks at whether the organization is enabled. So providers of a disabled organization are stored in the cache and returned with `isEnabled()==false`.
     - The only filter is in the UI bean (`OrganizationAwareIdentityProviderBean.java:75,80`). The comment there ("re-check isEnabled as idp might have been wrapped") admits the storage layer does not filter.
   - **Change:** In `getForLogin`, apply `LoginFilter.getLoginPredicate()` (it already includes `isEnabled`) to every model the method returns. That covers the invalid-key path, the delegate fallback and the cache-hit path, after wrapping and after the reload.
   - **Test:** Add a run-on-server test that calls `session.identityProviders().getForLogin(ORG_ONLY|ALL, orgId)` with no bean on the stack. It must:
     - leave out a public org provider while its organization is disabled;
     - include it again once the organization is re-enabled.
   - **Correction to the Lead's draft:** The Lead's objection #2 asks for a new invalidation hook on organization changes. That is not needed. The cache stores only ids and the wrapper reads the organization's state live (`:439-443`). Filtering after the reload is the correct fix.

=== S5 (Chief Engineer round-01, objection) ===
2. **Stale cache: some updates are not invalidated, so a hidden or link-only provider can appear on the login page.**
   - **How it happens:**
     - `update()` gets `original` from `getById` (`:90`), and that model is wrapped by the organization logic (`:432-445`).
     - If the IdP's organization is disabled, `getLoginPredicate().test(original)` is false. Suppose the admin then sets `hideOnLogin=true` or `linkOnly=true`, or removes `BROKER_PUBLIC`. The updated model also fails the predicate, so `:405-407` returns early and nothing is invalidated.
     - The id stays in the `ORG_ONLY`/`ALL` lists, because it was cached while its `hideOnLogin` flag was still false.
     - Once the organization is re-enabled, `getById` returns a model with `hideOnLogin=true` and `isEnabled()==true`. The bean only checks `isEnabled` (`OrganizationAwareIdentityProviderBean.java:75,80`), so the hidden provider is rendered.
   - **Change:** Pick one:
     - evaluate `original` on the unwrapped stored model (`idpDelegate.getById(...)`); or
     - rely on the full-predicate filter after reload from objection 1, which fixes this too.
   - **Test:** Add a test for exactly this sequence: disable the organization, set `hideOnLogin=true`, re-enable the organization, then call `getForLogin`. The provider must be absent.

=== S6 (Chief Engineer round-01, objection) ===
3. **The `getLoginPredicate()` change in the SPI also changes the federated-identity path, and nothing tests or mentions it.**
   - **Evidence:**
     - The new clause at `IdentityProviderStorageProvider.java:254` is inherited by `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:225-227`).
     - `getFederatedIdentityProviders` uses that predicate (`:210-212`) for users who already have linked identities.
     - The base bean is used when organizations are off for the realm (`:195`, `organizationsDisabled`). In that mode, a linked IdP that still has an `organizationId` but no `BROKER_PUBLIC` was shown before this diff. It is now filtered out.
     - The org-aware subclass already ANDs its own organization filter, so it is not affected.
   - **Change:** Either keep the cache's eligibility check private to the Infinispan provider, or accept the new behaviour. If it is accepted, the PRD must state it and a test must pin it.

=== S7 (Chief Engineer round-01, objection) ===
4. **The test cleanup removes nothing, so about 20 IdPs leak into the rest of the class.**
   - **Evidence:**
     - `OrganizationCacheTest.java:381` and `:425` register `testRealm().identityProviders().get("alias")::remove`, which targets an IdP literally named "alias".
     - `TestCleanup.java:69` swallows the resulting exception (`// ignore`), so the failure is silent.
     - The test realm is not re-imported per method (`AbstractKeycloakTest.java:271` returns `false`), so the leak is real.
     - Under JUnit 4.13.2's default order (computed from method-name hashes), `testCacheIDPForLogin` runs before `testCacheIDPByOrg` and `testMembersCount`.
     - The same bug already existed at `:303`.
   - **Change:** Use `idpRep.getAlias()` or the loop alias at `:381` and `:425`, and also at `:303`.
   - **Correction:** The Lead cites lines 380 and 428. The correct lines are 381 and 425.

=== S8 (Chief Engineer round-01, objection) ===
5. **The test does not exercise half of the invalidation logic, and never checks what `getForLogin` actually returns.**
   - **Gaps:**
     - `registerIDPLoginInvalidation` has a true branch (`:384-388`) for creating or removing a provider that is login-eligible. No test covers it: step 1 at `:415-428` only covers providers that are not eligible.
     - Deleting an organization unlinks its IdPs through `update` (`JpaOrganizationProvider.java:141,368-371`). That path is untested.
     - Every assertion inspects the internal `IdentityProviderListQuery` sets. No assertion looks at the returned stream, so a cache hit returning wrong or disabled models would still pass.
   - **Change:** Add assertions on the aliases returned by `getForLogin` for each mode. Add cases for creating a login-eligible IdP, removing one, and deleting an organization. Add the tests from objections 1 and 2.

=== S9 (Chief Engineer round-01, objection) ===
6. **The PRD invents scope and success measures that the diff does not deliver.**
   - **Unmeasurable or unsupported requirements:** NFR-1 (p99 < 5 ms), NFR-2 ("linear scaling"), NFR-3 (50 ms cluster propagation), the "≥90% DB query drop" North Star metric, and the "Micrometer metrics/alerts for `.idp.login` keys" do not name a measurement harness, and the diff adds no instrumentation for them.
   - **Contradicted by the code:**
     - FR-1 says "without delegating to JPA". The cache-hit path still calls `getById` once per id (`:244-252`).
     - "Feature tied to `Feature.ORGANIZATION`" is false. `getForLogin` has no feature check (`:214-255`), and the cache is used for every realm through `IdentityProviderBean.java:238`.
   - **Refuted defects that should be dropped:**
     - **FR-4 (null `config`):** `config` starts as `new HashMap<>()` (`IdentityProviderModel.java:102`), JPA always sets a non-null copy (`JpaIdentityProviderStorageProvider.java:530-531`), and the copy constructor would fail before the predicate ever runs (`:113`).
     - **Lead objection #4 (multi-org thrash):** `IdentityProviderListQuery.java:39-45` copies the previous searches into the new entry, so no organization's results are wiped.
     - **Lead objection #6 (ordering):** All four callers sort with `IDP_COMPARATOR_INSTANCE` (`OrganizationAwareIdentityProviderBean.java:61,77,82`; `IdentityProviderBean.java:241`), and the SPI javadoc (`:150-164`) promises no order.
     - **Ruling item 3 (per-organization cache keys):** This is new scope with no evidence of a defect behind it.
   - **Change:** Remove these items, or restate each one with a named measurement method.

=== S10 (Chief Engineer round-01, objection) ===
7. **The draft writes verdicts for other seats.**
   - "Chief Engineer: REJECTED" and "Chief Architect Binding Ruling: DO NOT SHIP" are invented positions, and the Architect ruling list does not match R1/R2.
   - **Change:** Remove both sections. The Lead's document must not record other seats' decisions. Separately, item 3 claims the `REALM_ONLY` path at `:58` is "unprotected". It is not: realm-only IdPs have no organization, so the wrapper's `isEnabled()` equals the raw value (`:439-444`).

=== S11 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- Under R2, the two files over 250 lines (447 and 536 lines) are a backlog item, not a merge blocker.
- One `IdentityProviderListQuery` per realm and mode collects one entry per organization searched. That grows without bound across many organizations.
- `remove()` now always reads from the database at `:100`.
- Already in base (not added by this diff): JPA `update` saves `identityProvider.isEnabled()` (`JpaIdentityProviderStorageProvider.java:121`). When `JpaOrganizationProvider` passes a wrapped model (`:341-342`, `:368-371`) for a disabled organization, that could save `enabled=false`.

=== S12 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

I checked these claims against the code and they hold: the SPI default `getForLogin` already requires `BROKER_PUBLIC=true` for every organization-linked result (`server-spi/.../IdentityProviderStorageProvider.java:180`). That means applying the full `getLoginPredicate()` after reload (R1) cannot drop a provider the uncached path would have returned. The three unfiltered return points are at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254`, matching the draft's cited lines. Deleting an organization reaches the cache provider's `update` through `JpaOrganizationProvider.java:141` → `:371`. That call clears `organizationId` and `BROKER_PUBLIC`, so `registerIDPLoginInvalidationOnUpdate` (`:403`) invalidates the cache when the original provider was login-eligible. The cleanup lines 303, 381 and 425 all register `get("alias")` (grep confirmed). File lengths are 447 and 536 lines, as stated.

=== S13 (Chief Engineer round-02, objection) ===
1. **Draft v2 adds a rule that R1 does not contain.** The draft puts "UI beans MUST NOT filter storage results" inside its restatement of R1 (Key Assumptions), adds "Callers must not defensively filter disabled providers" (Invariants), and reads 03 §5 as banning "defensive UI workaround" comments. The binding R1 text only constrains what `getForLogin` returns; it says nothing about callers. If this were built as written, it would require removing the bean re-checks at `OrganizationAwareIdentityProviderBean.java:75` and `:80`. Worse, the bean's `organization.getIdentityProviders()` path at `:66-68` never calls `getForLogin`, so its `isEnabled`/`BROKER_PUBLIC` filter is the only guard that path has. A "callers must not filter" invariant would remove it. **Change:** delete those three statements. State instead that once R1 is in, the re-checks at `:75`/`:80` are redundant but harmless (optional to remove), and that `:66-68` must keep its filter.

=== S14 (Chief Engineer round-02, objection) ===
2. **The PRD describes required work as if it were already in the diff.** The Risks section says "Mitigation: Per R1, `getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload". The code at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254` returns the streams without that filter. The Traceability table names `testDisabledOrgProviderOmittedWithoutBean`, `testInvalidationOnEligibleCreateRemoveUpdate` and `testFederatedIdentityWithDisabledOrgs`. Grepping `testsuite/` finds none of the three. "Unverified Claims: N/A" is therefore wrong as well. **Change:** reword the R1 filter as a MUST to be added in this PR, mark each Traceability test as "to be added", and list the two missing items under Unverified Claims until they exist.

=== S15 (Chief Engineer round-02, objection) ===
3. **The North Star metric has no measurement.** "0 delegate database list queries executed on cache hits" is not checked anywhere in the Test Plan. The `RunOnServer` checks only assert that an `IdentityProviderListQuery` exists and how many IDs it holds. They cannot tell a cache hit from the `cached == null` branch (`InfinispanIdentityProviderStorageProvider.java:233-240`), which queries the delegate again and also leaves an entry behind. Ruling 6 applies. **Change:** restate the metric so a test can check it. For example: on a second `getForLogin(mode, orgId)` call with the same arguments, the cached `IdentityProviderListQuery` has the same `getRevision()` (`AbstractRevisioned.java:28`) and the same ID set. Otherwise drop the metric.

=== S16 (Chief Engineer round-02, objection) ===
4. **The FR-4 test cannot run where the draft puts it.** FR-4 needs a realm with organizations disabled. `OrganizationCacheTest` extends `AbstractOrganizationTest`, which turns organizations on (`AbstractOrganizationTest.java:98`). A test of the federated-identity bean would also need a login flow with a linked identity. **Change:** pin the predicate change from Ruling 3 with a unit test in `server-spi/src/test/java/org/keycloak/models/`; that directory exists (`OtpPolicyTest.java`). The test checks `getLoginPredicate()` on three models: org-linked without `BROKER_PUBLIC` → false, org-linked with `BROKER_PUBLIC=true` → true, no organization → true. If an end-to-end check is also wanted, it must go in a test class whose realm has organizations disabled. Update the Traceability table to match.

=== S17 (Chief Engineer round-02, notes) ===
Notes (not objections):
- The claims "Reliability: … ensuring consistency during concurrent cluster invalidations" and "Security: private organization IdPs protected against unauthorized discovery" have no test in the plan. Either remove them or tie them to the alias assertions required by Ruling 5.
- How the "0 leaked IdP records" guardrail is measured should be stated, e.g. after cleanup, `testRealm().identityProviders().findAll()` contains none of the `idp-alias-*` aliases.

=== S18 (Chief Architect tiebreak-01) ===
The tie-break turns on code facts the two seats dispute. I will read the changed provider, the login predicate, the list-query cache, and the test before ruling.RULING 1: STANDS — R1 and Outcome-Wrapped Guards require `getForLogin` to apply `LoginFilter.getLoginPredicate()` after `createOrganizationAwareIdentityProviderModel` and after every cache-hit `getById`, because the JPA `ENABLED` filter never sees a disabled organization (S-01 §2.3, S-02 §1.1). A run-on-server call with no UI bean must omit that public org provider while the organization is disabled and include it once the wrapped model is enabled again.

RULING 2: STANDS — `registerIDPLoginInvalidationOnUpdate` returns early when both the wrapped `getById` original and the updated model fail `getLoginPredicate()`, so a `hideOnLogin`, `linkOnly`, or `BROKER_PUBLIC` edit made while the organization is disabled leaves the id in the login lists (Root-Cause Closures, R1). The full-predicate reload filter closes the result, and the test must run disable, set `hideOnLogin`, re-enable, then `getForLogin` and find that provider absent.

RULING 3: STANDS — The new `organizationId` / `BROKER_PUBLIC` clause is on public `LoginFilter.getLoginPredicate()`, so S-01 §2.3 applies it to every caller, including `IdentityProviderBean` federated identities when the realm is not using the organization-aware bean. Keep that clause inside the cache provider, or record the federated behaviour in the PRD and pin it with a test in this repository.

RULING 4: STANDS — 02 Coding Practices §6 requires `OrganizationCacheTest` to remove the providers it creates, and both new cleanups register `identityProviders().get("alias")` instead of the alias just created. The existing identical registration in this class must use the created alias too, so later methods on the shared test realm see those providers gone.

RULING 5: STANDS — 02 Coding Practices §6 and R1 require assertions on the aliases `getForLogin` returns for `REALM_ONLY`, `ORG_ONLY`, and `ALL`, plus cases for creating a login-eligible provider, removing one, and deleting an organization that unlinks providers through `update`. `IdentityProviderListQuery` size checks leave that returned stream and the true branch of `registerIDPLoginInvalidation` unverified.

RULING 6: STANDS — ISO/IEC/IEEE 29148 and Proportionality bar requirements this diff does not implement: the p99, linear-scaling, 50 ms, 90% query-drop, and Micrometer items, the `Feature.ORGANIZATION` binding, and the per-organization key, ordering, and null-config items leave the PRD unless each names a check in this repository that fails on this tree. FR-1 must state that a hit still resolves every cached id through `session.identityProviders().getById`, as the new loop does.

RULING 7: STANDS — ISO/IEC/IEEE 42010 leaves architecture rulings with this seat, so the draft must drop the embedded Chief Engineer verdict and the invented Chief Architect ship list and follow R1 and R2. R2 classifies a missing over-250 justification as backlog, and the `REALM_ONLY` bean path is outside the disabled-organization wrap that R1 places on `getForLogin`.

SUMMARY: The change is shippable only after `getForLogin` applies the full login predicate after wrap and reload, tests assert returned aliases and the eligibility invalidation paths, cleanup deletes the created providers, the shared predicate change is private or explicitly tested, and the PRD states only behaviour this diff implements.

=== S19 (Lead PM final draft (plan-v2.md)) ===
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

=== S20 (council review summary, finding credited to Chief Engineer) ===
1. **The `getLoginPredicate()` change in the SPI also changes the federated-identity path, and nothing tests or mentions it.** (`IdentityProviderStorageProvider.java:254`)  
   The new clause at `IdentityProviderStorageProvider.java:254` is inherited by `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:225-227`).
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
2. **The test cleanup removes nothing, so about 20 IdPs leak into the rest of the class.** (`OrganizationCacheTest.java:381`)  
   `OrganizationCacheTest.java:381` and `:425` register `testRealm().identityProviders().get("alias")::remove`, which targets an IdP literally named "alias".
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
3. **The storage layer breaks binding ruling R1: `getForLogin` returns disabled providers.** (`InfinispanIdentityProviderStorageProvider.java:218`)  
   `InfinispanIdentityProviderStorageProvider.java:218` and `:249` return `idpDelegate.getForLogin(...).map(this::createOrganizationAwareIdentityProviderModel)` without filtering.
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
4. **The PRD describes required work as if it were already in the diff.** (`InfinispanIdentityProviderStorageProvider.java:218`)  
   The Risks section says "Mitigation: Per R1, `getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload". The code at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254` returns the streams without that filter. The Traceability table names `testDisabledOrgProviderOmittedWithoutBean`, `testInvalidationOnEligibleCreateRemoveUpdate` and `testFederatedIdentityWithDisabledOrgs`. Grepping `testsuite/` finds none of the three. "Unverified Claims: N/A" is therefore wrong as well. **Change:** reword the R1 filter as a MUST to be added in this PR, mark each Traceability test as "to be added", and list the two missing items under Unverified Claims until they exist.
   _Chief Engineer, round 2_

=== S24 (council review summary, finding credited to Chief Engineer) ===
5. **The North Star metric has no measurement.** (`InfinispanIdentityProviderStorageProvider.java:233-240`)  
   "0 delegate database list queries executed on cache hits" is not checked anywhere in the Test Plan. The `RunOnServer` checks only assert that an `IdentityProviderListQuery` exists and how many IDs it holds. They cannot tell a cache hit from the `cached == null` branch (`InfinispanIdentityProviderStorageProvider.java:233-240`), which queries the delegate again and also leaves an entry behind. Ruling 6 applies. **Change:** restate the metric so a test can check it. For example: on a second `getForLogin(mode, orgId)` call with the same arguments, the cached `IdentityProviderListQuery` has the same `getRevision()` (`AbstractRevisioned.java:28`) and the same ID set. Otherwise drop the metric.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
