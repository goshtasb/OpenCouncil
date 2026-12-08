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

## Executive Summary
This change adds Infinispan realm-cache support for `IdentityProviderStorageProvider.getForLogin(FetchMode, String)` so login pages do not repeatedly query JPA for login-eligible identity providers (IDPs), and refines login-cache invalidation so non-login IDP mutations do not evict cached login queries. However, the diff contains cache-invalidation, concurrency, and test defects that must be fixed before shipping.

## Problem Statement & Impact
Every login page render invokes `IdentityProviderStorageProvider.getForLogin` (`services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java:238`, `services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java:58,74,79`). Prior to this change, `InfinispanIdentityProviderStorageProvider` inherited the uncached default `getForLogin` (`server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java:165-184`), executing up to two SQL queries per login render via `JpaIdentityProviderStorageProvider.getAllStream` (`model/jpa/src/main/java/org/keycloak/models/jpa/JpaIdentityProviderStorageProvider.java:217-292`).

## Solution & Scope
- **In Scope**:
  1. Cache `getForLogin(FetchMode, String)` IDP internal ID sets per `(realmId, FetchMode)` key and `organizationId` search key using `IdentityProviderListQuery` (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java:77-79,214-255`).
  2. Conditionally invalidate login cache keys across all `FetchMode` values on IDP `create`, `update`, and `remove` only when login eligibility (`LoginFilter.getLoginPredicate()`) or organization linkage changes (`InfinispanIdentityProviderStorageProvider.java:84,93,111,382-418`).
  3. Extend `LoginFilter.getLoginPredicate()` to require `organizationId == null` or `kc.org.broker.public == "true"` (`IdentityProviderStorageProvider.java:252-256`).
  4. Re-check `idp.isEnabled()` in `OrganizationAwareIdentityProviderBean` for `ORG_ONLY` and `ALL` login lookups (`OrganizationAwareIdentityProviderBean.java:75,80`).
  5. Integration test `testCacheIDPForLogin` (`testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java:369-535`).
- **Out of Scope**: Caching `getByFlow` or `getAllStream`; changing JPA query definitions.

## User Journeys & Jobs-to-be-Done
1. **End User Logging In**: Requests the login form; Keycloak resolves realm and organization public brokers from Infinispan cache without hitting the database on warm hits.
2. **Realm Administrator Mutating IDPs**: Updates non-login IDP attributes (e.g., `trustEmail`) without evicting login caches; changing login eligibility (`enabled`, `hideOnLogin`, `linkOnly`, `kc.org.broker.public`) or `organizationId` invalidates login caches immediately.

## Success Metrics
- **North Star**: 0 JPA queries to `IDENTITY_PROVIDER` on warm `getForLogin` calls (baseline: 1–2 SQL queries per call; target: 0 SQL queries on cache hit, verified via `RealmCacheSession` inspection in `OrganizationCacheTest.java:401-415`).
- **Guardrail Metrics**: 0 stale IDP entries returned after any IDP or organization state transition; 0 leaked test fixtures across `OrganizationCacheTest` runs.

## Risks & Mitigations
1. **Stale Login Cache When Organization Is Disabled (`InfinispanIdentityProviderStorageProvider.java:91,405-412,432-445`)**: `update()` loads `original` via `getById()`, which wraps the model in `createOrganizationAwareIdentityProviderModel` where `isEnabled()` returns `false` if the linked organization is disabled. Meanwhile, `idpDelegate.getForLogin` caches IDPs based on `IdentityProviderEntity.enabled` (ignoring organization state), and `RepresentationToModel.toModel` passes an unwrapped `updated` model (`services/src/main/java/org/keycloak/services/resources/admin/IdentityProviderResource.java:191-197`). If an IDP in a disabled organization is updated from `hideOnLogin=false` to `hideOnLogin=true` (or `BROKER_PUBLIC=false`), both `getLoginPredicate().test(original)` and `getLoginPredicate().test(updated)` return `false`, skipping cache invalidation; re-enabling the organization then leaks the hidden/private IDP onto the login page because `OrganizationAwareIdentityProviderBean.java:75,80` only checks `idp.isEnabled()`. Conversely, updating a non-login field on an enabled IDP in a disabled organization sees `original=false, updated=true` and falsely invalidates the cache. **Mitigation**: Evaluate `registerIDPLoginInvalidationOnUpdate` against the unwrapped `IdentityProviderModel` (or `idpDelegate.getById`), and filter `getForLogin` results by `IdentityProviderModel::isEnabled`.
2. **Repeatable-Read Revision Bypass (`InfinispanIdentityProviderStorageProvider.java:235-240`)**: Calling `cache.addRevisioned(query, cache.getCurrentCounter())` after `cache.invalidateObject(cacheKey)` bypasses `CacheManager.addRevisioned`'s `rev > startupRevision` transaction-start guard (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/CacheManager.java:165-170`), risking caching stale repeatable-read DB snapshots. **Mitigation**: Use `startupRevision` or register proper invalidation without defeating `startupRevision`.
3. **Broken Test Cleanup & Unexercised Cache-Hit Paths (`OrganizationCacheTest.java:381,401-415,425`)**: `getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove)` uses literal `"alias"` instead of `idpRep.getAlias()`, leaking 20 IDPs; and `testCacheIDPForLogin` only calls `getForLogin` when the cache entry is `null`, leaving cache hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), `create` invalidation (`line 84`), and `remove` invalidation (`line 111`) untested. **Mitigation**: Fix cleanup alias and add assertions for warm-cache hits, multi-org search keys, and login-IDP creation/removal.

## Key Assumptions & Chief Architect Rulings
- Prioritization via Cost of Delay: fixing cache correctness defects before merge prevents authentication-page data leaks and cross-test pollution.

# PRD

## Verified Baseline
- Commit: `3a5525a88fa15e88cbcc1caa8d20647a6cc286cc` vs `main` (`93ceeeaf6a96f2b8beef368fada12e56393472e6`).
- Modified files (4):
  - `model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java`
  - `server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java`
  - `services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java`
  - `testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java`

## Functional Requirements
- **FR-1 (Login Predicate)**: `IdentityProviderStorageProvider.LoginFilter.getLoginPredicate()` MUST return `true` if and only if the `IdentityProviderModel` is non-null, `isEnabled()`, `!isLinkOnly()`, `!isHideOnLogin()`, and either `getOrganizationId() == null` or `Boolean.parseBoolean(getConfig().get(OrganizationModel.BROKER_PUBLIC))` is `true` (`IdentityProviderStorageProvider.java:252-256`).
  - *Given* an organization-linked IDP with `kc.org.broker.public != "true"`, *When* `getLoginPredicate().test(idp)` is evaluated, *Then* it MUST return `false`.
- **FR-2 (Cached `getForLogin` Retrieval)**: `InfinispanIdentityProviderStorageProvider.getForLogin(FetchMode, String)` MUST cache internal IDs returned by `idpDelegate.getForLogin(mode, organizationId)` in `IdentityProviderListQuery` under key `realm.getId() + ".idp.login." + fetchMode` and search key `organizationId != null ? organizationId : ""`, resolve each ID via `session.identityProviders().getById(id)`, and filter out disabled models (`InfinispanIdentityProviderStorageProvider.java:77-79,214-255`).
  - *Given* a populated `IdentityProviderListQuery` for `(realm, mode, searchKey)`, *When* `getForLogin(mode, organizationId)` is called without prior invalidation, *Then* it MUST return the enabled `IdentityProviderModel` stream from cache without querying `idpDelegate.getForLogin`.
- **FR-3 (Targeted Cache Invalidation)**: `InfinispanIdentityProviderStorageProvider` MUST register invalidation for all `FetchMode` login cache keys on `create(model)` and `remove(alias)` when the unwrapped IDP satisfies `getLoginPredicate()`, and on `update(model)` whenever `getLoginPredicate()` differs between the unwrapped stored IDP and `model`, or both satisfy `getLoginPredicate()` and `!Objects.equals(original.getOrganizationId(), updated.getOrganizationId())` (`InfinispanIdentityProviderStorageProvider.java:82-113,382-418`).
  - *Given* an IDP linked to a disabled organization, *When* its `hideOnLogin`, `linkOnly`, `enabled`, or `kc.org.broker.public` attribute is updated, *Then* `registerIDPLoginInvalidationOnUpdate` MUST evaluate raw IDP state (independent of `OrganizationModel.isEnabled()`) and invalidate all `FetchMode` login caches when login eligibility changes.

## Non-Functional Requirements
- **NFR-1 (Performance)**: Warm-cache `getForLogin` calls MUST execute 0 SQL queries against `IDENTITY_PROVIDER` and complete in $\le 1\text{ ms}$ p99 in local Infinispan mode.
- **NFR-2 (Consistency)**: 100% of transactions MUST honor `startupRevision` optimistic concurrency checks in `CacheManager.addRevisioned` (`CacheManager.java:165`); `getForLogin` MUST NOT pass a post-query `cache.getCurrentCounter()` that defeats repeatable-read stale-snapshot protection (`InfinispanIdentityProviderStorageProvider.java:240`).
- **NFR-3 (Security & Privacy)**: Disabled IDPs, `hideOnLogin` IDPs, `linkOnly` IDPs, non-public organization IDPs, and IDPs of disabled organizations MUST have 0% exposure on login pages (`OrganizationAwareIdentityProviderBean.java:74-83`).
- **NFR-4 (Accessibility & i18n)**: N/A: Backend caching and Freemarker bean filtering do not alter HTML markup or localization keys.

## Invariants & Architecture Compliance
- All `IdentityProviderListQuery` cache entries implement `InRealm` (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/IdentityProviderListQuery.java:28`) so realm removal evicts all login cache entries (`RealmCacheManager.java:61-65`).
- If any cached IDP ID resolves to `null` via `session.identityProviders().getById(id)`, `getForLogin` MUST register invalidation for `cacheKey` and fall back to `idpDelegate.getForLogin` (`InfinispanIdentityProviderStorageProvider.java:247-250`).

## Engineering Standards Compliance
- **00 Manifest**: Full-stack/module change requires compliance with S-01, S-02, and S-03.
- **01 Architecture §1–§4**: Respects SPI (`server-spi`), cache provider (`model/infinispan`), and login service (`services`) boundaries without circular dependencies.
- **02 Coding Practices §1–§2**: `LoginFilter.getLoginPredicate()` is a pure functional predicate; `InfinispanIdentityProviderStorageProvider` acts as the imperative shell.
- **02 Coding Practices §3 (File-Size Limits)**: Violation — `InfinispanIdentityProviderStorageProvider.java` is 447 lines, `OrganizationCacheTest.java` is 536 lines, and `IdentityProviderStorageProvider.java` is 328 lines (all exceeding the 250-line review trigger without top-of-file justification comments).
- **02 Coding Practices §6 (Testing)**: Violation — `OrganizationCacheTest.java:381,425` passes `"alias"` instead of `idpRep.getAlias()` to cleanup, and `testCacheIDPForLogin` does not test cache hits, multi-key population, or login-IDP creation/removal invalidation.
- **03 Documentation §5**: Javadoc on `registerIDPLoginInvalidationOnUpdate` (`InfinispanIdentityProviderStorageProvider.java:391-402`) documents invalidation rules clearly.

## Standards & Compliance
- **Reliability & Rollback**: Reversion is a clean git revert of commit `3a5525a88fa15e88cbcc1caa8d20647a6cc286cc` with zero schema migrations.

## Unverified Claims
1. `OrganizationAwareIdentityProviderBean.java:75,80` comments `// re-check isEnabled as idp might have been wrapped`: Assumes `getForLogin` callers always re-check `idp.isEnabled()`. Unverified for external SPI callers of `IdentityProviderStorageProvider.getForLogin`; verify by filtering `IdentityProviderModel::isEnabled` directly or testing disabled-organization behavior through `getForLogin`.
2. `InfinispanIdentityProviderStorageProvider.java:118` comments `removeAll() is (currently) called only in case the realm is being deleted`: Unverified if future callers invoke `removeAll()` outside realm deletion.

## Test Plan
- **Automated Integration Suite (`OrganizationCacheTest.java:369-535`)**:
  1. Fix cleanup at lines 303, 381, and 425 to `getCleanup().addCleanup(testRealm().identityProviders().get(idpRep.getAlias())::remove)`.
  2. Call `getForLogin` twice on populated caches and assert the returned `Stream<IdentityProviderModel>` count and contents on warm cache hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), plus query a second organization `orgbId` to exercise `query != null && cached == null` (`lines 234-241`).
  3. Test creating and removing a login-eligible IDP while caches are populated (`lines 84, 111`).
  4. Test updating an IDP's login eligibility while its organization is disabled, then re-enabling the organization and asserting the updated eligibility is reflected.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 (`getLoginPredicate`) | `OrganizationCacheTest#testCacheIDPForLogin` (non-public/hidden/disabled IDP updates) |
| FR-2 (`getForLogin` cache hit & multi-org) | `OrganizationCacheTest#testCacheIDPForLogin` (warm-cache & multi-org assertions) |
| FR-3 (Create/Update/Remove & disabled-org invalidation) | `OrganizationCacheTest#testCacheIDPForLogin` (create/remove login IDP & disabled-org update) |

## Observability & Operability
N/A: Uses existing `RealmCacheManager` trace logging (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/CacheManager.java:101-129`); no new metrics or alerts in scope.

## Rollout, Flagging & Rollback
N/A: Governed by existing `Profile.Feature.ORGANIZATION` feature flag (`InfinispanIdentityProviderStorageProvider.java:433`) and standard Infinispan realm cache configuration; rollback via commit revert.

## Dependencies & Supply Chain
N/A: No new dependencies introduced.

# Executive Summary
This change introduces Infinispan query caching for `IdentityProviderStorageProvider.getForLogin` to eliminate redundant database queries on login page loads and restricts cache invalidation to login-relevant IDP changes. **It must not ship as-is** due to three verified defects:
1. **Stale/spurious cache invalidation on disabled organizations (`InfinispanIdentityProviderStorageProvider.java:91,403-418,432-445`)**: `update()` compares a wrapped `original` model (where `isEnabled()` is `false` when the organization is disabled) against an unwrapped `updated` model, skipping invalidation when an IDP in a disabled organization is hidden/disabled and causing stale IDPs to leak when the organization is re-enabled.
2. **Repeatable-Read revision check bypass (`InfinispanIdentityProviderStorageProvider.java:235-240`)**: Passing `cache.getCurrentCounter()` to `cache.addRevisioned` after `cache.invalidateObject(cacheKey)` defeats `CacheManager.addRevisioned`'s `startupRevision` concurrency guard (`CacheManager.java:165`).
3. **Broken test cleanup and unexercised cache-hit paths (`OrganizationCacheTest.java:381,401-415,425`)**: Test cleanup attempts to delete literal `"alias"` instead of `idpRep.getAlias()`, leaking 20 IDPs, and `testCacheIDPForLogin` only executes cold-cache misses (`query == null`), leaving warm-cache hits, multi-organization cache updates, and login-IDP creation/removal untested.

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

=== S3 (Chief Engineer round-01, objection) ===
1. **Updating an IDP whose organization is disabled can leave a hidden or private IDP in the login cache (verified; this confirms Lead Risk 1, but the fix needs narrowing).**
   - **The code path:**
     - `update()` takes `original` from the caching `getById` (`InfinispanIdentityProviderStorageProvider.java:91`). That value goes through `createOrganizationAwareIdentityProviderModel` (`:432-445`), whose `isEnabled()` returns `false` when the linked organization is disabled.
     - The cached ID set holds whatever `idpDelegate.getForLogin` returned. The JPA query behind it filters on the IDP's own `enabled` column, not on the organization's state (`IdentityProviderStorageProvider.java:165-184`).
     - The admin path builds `updated` with `RepresentationToModel.toModel` (`IdentityProviderResource.java:191-197`).
   - **The failure:** take a public IDP linked to a disabled organization and set `hideOnLogin=true` (or `kc.org.broker.public=false`, or `linkOnly=true`). Both predicate checks return `false`, so `:405-407` returns without invalidating. The cache hit path (`:244-254`) never re-applies the login predicate. After the organization is re-enabled, `OrganizationAwareIdentityProviderBean.java:75,80` checks only `isEnabled()`, so the hidden or private IDP shows on the login page.
   - **Required fix:** in `update()`, base the login-eligibility decision on the stored, unwrapped model: `idpDelegate.getById(model.getInternalId())`. JPA `getById` is unwrapped (`JpaIdentityProviderStorageProvider.java:207-208`).
     - Keep checking `updated` as it is passed in. JPA `update` stores `identityProvider.isEnabled()` (`JpaIdentityProviderStorageProvider.java:121`), so `updated` already matches what gets saved.
     - Do not adopt the Lead's other suggestion to "filter getForLogin results by isEnabled". The bean already does that, and adding it to the provider is not in this diff.
   - **Required test:** link a public IDP to an organization, populate the caches, disable the organization, set `hideOnLogin=true`, re-enable the organization, then assert that `getForLogin(ALL, orgId)` no longer returns that IDP.

=== S4 (Chief Engineer round-01, objection) ===
2. **Lead Risk 2, NFR-2 and Executive Summary item 2 are wrong, and the proposed fix would break the merge path (verified).**
   - `invalidateObject` calls `bumpVersion`, which sets the key's revision to `counter.next()` (`CacheManager.java:124-138`). That revision is always greater than the session's `startupRevision` (`InfinispanIdentityProviderStorageProvider.java:58`).
   - So passing `startupRevision` at `:240` would make the guard at `CacheManager.java:165` (`rev > startupRevision`) skip caching every time. A second organization or search key would never be cached.
   - Passing `cache.getCurrentCounter()` after `invalidateObject` is the existing pattern: `RealmCacheSession.java:1111` and `InfinispanIdentityProviderStorageProvider.java:196`, both present on `main`. The `rev.equals(object.getRevision())` check still blocks a write if another transaction changed the key between `loaded` and `addRevisioned`.
   - **Required change:** delete NFR-2, Risk 2 and Executive Summary item 2. If the Lead wants the pattern hardened across the board, that belongs in its own change, not this diff.

=== S5 (Chief Engineer round-01, objection) ===
3. **NFR-1, the North Star metric and FR-2 cannot be tested as written, or do not match the code (verified).**
   - **NFR-1 (≤1 ms p99, 0 SQL):** nothing in the PRD measures either number.
   - **The North Star:** it cites `OrganizationCacheTest.java:401-415`. Those lines only check that a cache entry exists after a cold miss. They never count SQL and never call the warm path.
     - Even a warm hit still runs `session.identityProviders().getById(id)` for each cached ID (`:245`). That can reach JPA when a `CachedIdentityProvider` entry is missing, so "0 SQL" does not hold as an unconditional claim.
   - **FR-2:** it says `getForLogin` "filter[s] out disabled models". The code does not; the bean does that (`OrganizationAwareIdentityProviderBean.java:75,80`).
   - **Required change:**
     - Restate FR-2 to match the code.
     - Replace NFR-1 with a testable acceptance criterion: on a populated cache with no invalidation in between, a second `getForLogin` returns the expected aliases, and the same `IdentityProviderListQuery` entry is still there.
     - Either drop the latency and SQL-count figures, or name a harness that measures them. I found none in this repository.

=== S6 (Chief Engineer round-01, objection) ===
4. **The new test cleans up the wrong alias and leaves several new paths untested (verified).**
   - **Cleanup:** `OrganizationCacheTest.java:381` and `:425` register cleanup for the literal `"alias"`, not `idpRep.getAlias()`.
     - Whether this actually leaks IDPs across tests depends on how the realm is reset between tests. I did not verify that.
     - Line `:303` has the same bug, but it is on `main` and outside this diff. Fixing it here is an unrelated drive-by edit, so it should go in a separate commit or be dropped.
   - **Paths the test never exercises:**
     - It never asserts on the returned stream.
     - It never hits a warm cache entry (`:232-254`).
     - It never adds a second search key (`:234-241`).
     - It never creates or removes an IDP that is eligible for login. `idp-alias-1` is disabled, so `remove` at `:111` and `create` at `:84` are only exercised in the "no invalidation" direction.
   - **Required change:** the Lead's Test Plan items 2–3, plus the disabled-organization test from objection 1.

=== S7 (Chief Engineer round-01, notes) ===
**Notes (not objections)**
- **Predicate side effect:** `getLoginPredicate` is also used by `IdentityProviderBean.federatedProviderPredicate` (`IdentityProviderBean.java:226`). When organizations are disabled, the base bean now also hides non-public IDPs that are still linked to an organization. The org-aware subclass already applied that rule (`OrganizationAwareIdentityProviderBean.java:88-95`), so this looks consistent, but no test pins it.
- **File size (02 Coding Practices §3):** the Infinispan provider was already 353 lines on `main` and is 447 now. Under §3 that is a trigger for review, not an automatic failure. Splitting it is optional.
- **`removeAll` comment (`:118`):** the comment is on `main`, and the claim cannot be verified from this checkout. Login keys are `IdentityProviderListQuery` objects, which implement `InRealm` (`IdentityProviderListQuery.java:28`). The Lead's draft cites `RealmCacheManager.java:61-65` for realm-removal eviction; I did not read that code.
- **"re-check isEnabled as idp might have been wrapped" (`OrganizationAwareIdentityProviderBean.java:75,80`):** this one is verified by the wrapper at `InfinispanIdentityProviderStorageProvider.java:432-445`. It is not an unverified claim.
- **Existing bug, outside this diff:** `JpaOrganizationProvider.addIdentityProvider` (`:341-342`) receives a wrapped model. When the target organization is disabled, JPA `update` would store `enabled=false` (`:121`). This should go in a separate ticket.

=== S8 (Chief Engineer round-02 (no open objections)) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 0

I have no open objections to draft v2. It adopts Rulings 1, 3 and 4, and I checked the Ruling 2 measurement against the code. The verdict is SHIP WITH CHANGES and not SHIP IT for two reasons. First, the code at `3a5525a8` still needs the fixes the draft requires. Second, I did not run the test suite, and the advisory contract requires that before SHIP IT.

**What I checked in the code for this round**

1. **Ruling 1 (STANDS) — the draft's fix is correct.**
   - `update()` passes the wrapped result of `getById()` into `registerIDPLoginInvalidationOnUpdate` (`InfinispanIdentityProviderStorageProvider.java:91-93`).
   - In that wrapped model, `isEnabled()` also checks whether the linked organization is enabled (`:432-445`). The incoming model is not wrapped.
   - The new predicate line (`IdentityProviderStorageProvider.java:254`) returns false for both models when the organization is disabled and the IDP is made hidden, link-only or non-public. In that case nothing is invalidated.
   - On a cache hit, the stored ID set is used without checking the predicate again (`:244-254`). The bean only re-checks `isEnabled()` (`OrganizationAwareIdentityProviderBean.java:75,80`). So once the organization is re-enabled, the hidden IDP shows up on the login page.
   - Using `idpDelegate.getById(model.getInternalId())` as the original closes this gap.
   - The fix also covers organization link and unlink. Both go through `session.identityProviders().update(...)` (`model/jpa/.../JpaOrganizationProvider.java:341-342` and `:368-371`). Link sets an organization ID and unlink clears it, so the two models always have different organization IDs, and both cases invalidate whether the organization is enabled or not.
2. **The draft is not exposed to shared-object aliasing.** The cache returns copies (`CachedIdentityProvider.java:40-41`), and the copy constructor copies the config map (`IdentityProviderModel.java:113`). So when `JpaOrganizationProvider` changes the model it was given before calling `update()`, the stored original that `idpDelegate.getById` returns does not change. The comparison in FR-3 therefore works.
3. **Ruling 2 (MEASURE) — confirmed: keep `getCurrentCounter()`.**
   - `invalidateObject` calls `bumpVersion`, which stores `counter.next()` (`CacheManager.java:124-138`).
   - `addRevisioned` skips the write when `rev > startupRevision` (`:165`).
   - Passing the session's `startupRevision` at `InfinispanIdentityProviderStorageProvider.java:240` would therefore stop a second search key from ever being cached. Deleting the old NFR-2 and Risk 2 is correct.
4. **Ruling 4 — the cleanup bug is where the draft says.** The literal `"alias"` is at `OrganizationCacheTest.java:381` and `:425`, which are new in this diff, and at `:303`, which is already on `main`. Fixing only 381 and 425 matches the ruling.
5. **Create and remove use unwrapped models.** `create` evaluates the incoming model directly (`:84`). `remove` uses `idpDelegate.getByAlias(alias)` (`:100,111`). FR-3's "unwrapped IDP" wording matches the code.

=== S9 (Chief Engineer round-02, notes) ===
**Notes (not objections)**
- The draft cites `OrganizationCacheTest.java:369-535` for the test. Line 369 is the `@Test` annotation and the method signature is at line 370.
- Updating an IDP through a wrapped model while its organization is disabled can still invalidate the cache needlessly: the original is true and the updated model is false. This is only a cache miss and does not affect correctness.
- Test Plan item 5 has to do the hide step through the admin REST update (`IdentityProviderResource.java:191-197`) so that it runs the faulty `update()` path. As written in the draft, it does.

=== S10 (Chief Architect tiebreak-01) ===
I will verify each objection against the cache provider, the login predicate, and the test before ruling.RULING 1: STANDS — Root-Cause Closures. `update()` compares a `getById` model wrapped by `createOrganizationAwareIdentityProviderModel` (organization-disabled `isEnabled()` is false) with an unwrapped `updated` model, so a `hideOnLogin`, `linkOnly`, or non-public change while the organization is disabled takes the both-false return and the hit path never reapplies `getLoginPredicate()`. Decide from `idpDelegate.getById(model.getInternalId())` against the incoming `updated` model, and add the disable-organization, hide, re-enable test; keep `getForLogin` free of an `isEnabled` filter, which this diff does not implement and which still leaves a hidden or non-public id in the cached set.

RULING 2: MEASURE — Read `CacheManager.invalidateObject`, `bumpVersion`, and `addRevisioned` (`CacheManager.java:124-170`) and the pre-existing `addRevisioned(..., cache.getCurrentCounter())` calls in this class (the list-query method immediately above `getForLogin`) and at `RealmCacheSession.java:1111`. If `bumpVersion` stores `counter.next()` and the guard skips the put when that revision is greater than the second argument, delete NFR-2, Risk 2, and Executive Summary item 2 and keep `getCurrentCounter()`; if the guard accepts a put only when the second argument is the session `startupRevision`, NFR-2 stands and `:240` must pass `startupRevision`.

RULING 3: STANDS — ISO/IEC/IEEE 29148 requirements quality and Evidence Over Rhetoric. `getForLogin` resolves cached ids through `getById` and does not filter disabled models (`OrganizationAwareIdentityProviderBean` does), and `OrganizationCacheTest.java:401-415` only asserts a cache entry after a cold miss, so FR-2, the unconditional 0-SQL and ≤1 ms p99 in NFR-1, and the North Star citation are not established by this change. Restate FR-2 as the cached-id behavior and replace NFR-1 with a second `getForLogin` that returns the expected aliases while the same `IdentityProviderListQuery` remains; drop the latency and SQL figures or name a harness in this repository that measures them.

RULING 4: STANDS — 02 Coding Practices §6 and Proportionality. The new cleanups register the literal `"alias"` (`OrganizationCacheTest.java:381` and `:425`), and `testCacheIDPForLogin` never asserts the returned stream, never uses a warm entry, never adds a second search key, and never creates or removes a login-eligible IDP. Adopt Test Plan items 2–3 and the disabled-organization test from objection 1, and correct only those new cleanups; line 303 is on `main` and stays out of this diff.

SUMMARY: Ship only after update invalidation uses the unwrapped stored IDP, FR-2 and NFR-1 match the code with a warm-hit test, and the new test fixes its own aliases and covers the missing paths, leaving `addRevisioned(..., cache.getCurrentCounter())` unchanged unless the CacheManager read in ruling 2 shows the guard requires `startupRevision`.

=== S11 (Lead PM final draft (plan-v2.md)) ===
# Product Brief

## Executive Summary
This change adds Infinispan realm-cache support for `IdentityProviderStorageProvider.getForLogin(FetchMode, String)` so login flows reuse cached login-eligible identity provider (IDP) ID sets per `(realmId, FetchMode)` and organization search key, and restricts login-cache invalidation to mutations that alter login eligibility or organization linkage. **It must not ship as-is** because `update()` evaluates login invalidation against a wrapped `IdentityProviderModel` whose `isEnabled()` reflects organization state rather than raw IDP state, and `OrganizationCacheTest` registers broken cleanup aliases while leaving warm-cache hits and key invalidation paths untested.

## Problem Statement & Impact
Every login page render invokes `IdentityProviderStorageProvider.getForLogin` (`services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java:238`, `services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java:58,74,79`). Previously, `InfinispanIdentityProviderStorageProvider` inherited the uncached default `getForLogin` (`server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java:165-184`), delegating every call to `JpaIdentityProviderStorageProvider.getAllStream` (`model/jpa/src/main/java/org/keycloak/models/jpa/JpaIdentityProviderStorageProvider.java:217-292`).

## Solution & Scope
- **In Scope**:
  1. Cache `getForLogin(FetchMode, String)` IDP internal ID sets per `(realmId, FetchMode)` cache key and `organizationId` search key in `IdentityProviderListQuery` (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java:77-79,214-255`).
  2. Conditionally invalidate all `FetchMode` login cache keys on IDP `create`, `update`, and `remove` only when login eligibility (`LoginFilter.getLoginPredicate()`) or `organizationId` changes (`InfinispanIdentityProviderStorageProvider.java:84,93,111,382-418`).
  3. Extend `LoginFilter.getLoginPredicate()` to require `organizationId == null` or `kc.org.broker.public == "true"` (`IdentityProviderStorageProvider.java:252-256`).
  4. Re-check `idp.isEnabled()` in `OrganizationAwareIdentityProviderBean` for `ORG_ONLY` and `ALL` login queries (`OrganizationAwareIdentityProviderBean.java:75,80`).
  5. Integration test `testCacheIDPForLogin` (`testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java:369-535`).
- **Out of Scope**: Caching `getByFlow` or `getAllStream`; modifying pre-existing tests on `main` (`OrganizationCacheTest.java:303`).

## User Journeys & Jobs-to-be-Done
1. **End User Logging In**: Requests the login form; Keycloak resolves login-eligible IDPs from the `IdentityProviderListQuery` realm cache and filters out IDPs belonging to disabled organizations in `OrganizationAwareIdentityProviderBean`.
2. **Realm Administrator Mutating IDPs**: Updates non-login IDP attributes (e.g., `trustEmail`) without evicting login caches; changing login eligibility (`enabled`, `hideOnLogin`, `linkOnly`, `kc.org.broker.public`) or `organizationId` invalidates login caches across all `FetchMode` values.

## Success Metrics
- **North Star**: Warm `getForLogin(mode, organizationId)` calls return the expected `IdentityProviderModel` aliases while retaining the cached `IdentityProviderListQuery` instance in `RealmCacheSession` without re-running `idpDelegate.getForLogin`.
- **Guardrail Metrics**: 0 hidden, `linkOnly`, disabled, or non-public organization IDPs returned on login pages after any IDP or organization state transition; 0 unremoved test IDPs left by `testCacheIDPForLogin` cleanup callbacks.

## Risks & Mitigations
1. **Skipped Login-Cache Invalidation When Organization Is Disabled (`InfinispanIdentityProviderStorageProvider.java:91-93,403-418,432-445`)**: `update()` fetches `idpById` via `getById()`, which wraps the model in `createOrganizationAwareIdentityProviderModel` where `isEnabled()` returns `false` when the linked organization is disabled. However, `idpDelegate.getForLogin` queries JPA `IdentityProviderEntity.enabled` (ignoring organization status), and `RepresentationToModel.toModel` passes an unwrapped `updated` model (`services/src/main/java/org/keycloak/services/resources/admin/IdentityProviderResource.java:191-197`). If a public IDP linked to a disabled organization is updated with `hideOnLogin=true` (or `kc.org.broker.public=false` or `linkOnly=true`), `getLoginPredicate()` returns `false` for both `original` and `updated`, skipping invalidation (`:405-407`). When the organization is re-enabled, the cached ID set still contains the IDP and `OrganizationAwareIdentityProviderBean.java:75,80` only checks `idp.isEnabled()`, leaking the hidden/private IDP onto the login page. **Mitigation**: Pass the unwrapped stored model `idpDelegate.getById(model.getInternalId())` (`model/jpa/src/main/java/org/keycloak/models/jpa/JpaIdentityProviderStorageProvider.java:207-208`) as `original` to `registerIDPLoginInvalidationOnUpdate`.
2. **Broken Test Cleanup & Unexercised Cache Paths (`OrganizationCacheTest.java:381,401-415,425`)**: Cleanup callbacks at lines `381` and `425` pass literal `"alias"` instead of `idpRep.getAlias()`, and `testCacheIDPForLogin` never inspects returned streams, never exercises warm-cache hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), never appends a second search key (`:234-241`), and never tests `create` (`:84`) or `remove` (`:111`) invalidation for login-eligible IDPs. **Mitigation**: Fix lines `381` and `425` to use `idpRep.getAlias()` and add assertions for all missing paths.

## Key Assumptions & Chief Architect Rulings
- **Prioritization (Cost of Delay)**: Fixing disabled-organization cache invalidation and test coverage before merge prevents login-page exposure of hidden/private IDPs.
- **Ruling 1**: `update()` must evaluate `registerIDPLoginInvalidationOnUpdate` using `idpDelegate.getById(model.getInternalId())` against `model`; `getForLogin` must not add an `isEnabled()` filter.
- **Ruling 2**: Verified in `CacheManager.java:124-170` that `invalidateObject` bumps the key revision via `counter.next()`, so `addRevisioned(query, cache.getCurrentCounter())` at `InfinispanIdentityProviderStorageProvider.java:240` is required and consistent with `:196` and `RealmCacheSession.java:1111`.
- **Rulings 3 & 4**: FR-2 and NFR-1 must reflect testable cache behavior; `OrganizationCacheTest` must fix lines `381` and `425` (leaving line `303` untouched) and test warm hits, secondary search keys, login-eligible create/remove, and disabled-organization updates.

# PRD

## Verified Baseline
- Commit: `3a5525a88fa15e88cbcc1caa8d20647a6cc286cc` vs `main` (`93ceeeaf6a96f2b8beef368fada12e56393472e6`).
- Modified files (4):
  - `model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java`
  - `server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java`
  - `services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java`
  - `testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java`

## Functional Requirements
- **FR-1 (Login Predicate)**: `IdentityProviderStorageProvider.LoginFilter.getLoginPredicate()` MUST return `true` if and only if the `IdentityProviderModel` is non-null, `isEnabled()`, `!isLinkOnly()`, `!isHideOnLogin()`, and either `getOrganizationId() == null` or `Boolean.parseBoolean(getConfig().get(OrganizationModel.BROKER_PUBLIC))` is `true` (`IdentityProviderStorageProvider.java:252-256`).
  - *Given* an organization-linked IDP with `kc.org.broker.public != "true"`, *When* `getLoginPredicate().test(idp)` is evaluated, *Then* it MUST return `false`.
- **FR-2 (Cached `getForLogin` Retrieval & Bean Filtering)**: `InfinispanIdentityProviderStorageProvider.getForLogin(FetchMode, String)` MUST cache the internal IDs from `idpDelegate.getForLogin(mode, organizationId)` in `IdentityProviderListQuery` under key `realm.getId() + ".idp.login." + fetchMode` and search key `organizationId != null ? organizationId : ""`, and resolve each cached ID via `session.identityProviders().getById(id)` (`InfinispanIdentityProviderStorageProvider.java:77-79,214-255`). `OrganizationAwareIdentityProviderBean` MUST filter returned models by `idp.isEnabled()` (`OrganizationAwareIdentityProviderBean.java:75,80`).
  - *Given* a populated `IdentityProviderListQuery` for `(realm, mode, searchKey)` with no subsequent invalidation, *When* `getForLogin(mode, organizationId)` is called again, *Then* it MUST return the expected `IdentityProviderModel` stream from cache while preserving the `IdentityProviderListQuery` entry in `RealmCacheManager`.
- **FR-3 (Targeted Cache Invalidation)**: `InfinispanIdentityProviderStorageProvider` MUST register invalidation for all `FetchMode` login cache keys on `create(model)` and `remove(alias)` when the unwrapped IDP satisfies `getLoginPredicate()`, and on `update(model)` whenever `getLoginPredicate()` differs between the unwrapped stored IDP (`idpDelegate.getById(model.getInternalId())`) and `model`, or both satisfy `getLoginPredicate()` and `!Objects.equals(original.getOrganizationId(), updated.getOrganizationId())` (`InfinispanIdentityProviderStorageProvider.java:82-113,382-418`).
  - *Given* a login-eligible IDP linked to a disabled organization and cached under `FetchMode.ALL`, *When* the IDP is updated to `hideOnLogin=true` and the organization is re-enabled, *Then* all `FetchMode` login caches MUST be invalidated on the update and `getForLogin(FetchMode.ALL, orgId)` MUST NOT return that IDP.

## Non-Functional Requirements
- **NFR-1 (Cache Hit Determinism)**: On a populated login cache with 0 intervening invalidations, a second `getForLogin(mode, organizationId)` call MUST return 100% identical IDP aliases and retain the same `IdentityProviderListQuery` revision in `RealmCacheSession.getCache()`.
- **NFR-2 (Security & Privacy)**: Disabled IDPs, `hideOnLogin` IDPs, `linkOnly` IDPs, non-public organization IDPs, and IDPs of disabled organizations MUST have 0% exposure through `OrganizationAwareIdentityProviderBean` (`OrganizationAwareIdentityProviderBean.java:74-83`).
- **NFR-3 (Accessibility & i18n)**: N/A: Backend cache and Freemarker bean filtering do not modify UI markup or localization keys.

## Invariants & Architecture Compliance
- `IdentityProviderListQuery` implements `InRealm` (`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/IdentityProviderListQuery.java:28`), ensuring realm eviction clears login queries.
- When merging a new `searchKey` into an existing `IdentityProviderListQuery`, `getForLogin` invalidates the key and calls `cache.addRevisioned(query, cache.getCurrentCounter())` (`InfinispanIdentityProviderStorageProvider.java:236-240`, `CacheManager.java:124-175`).
- If any cached IDP ID resolves to `null` via `session.identityProviders().getById(id)`, `getForLogin` registers invalidation for `cacheKey` and falls back to `idpDelegate.getForLogin` (`InfinispanIdentityProviderStorageProvider.java:247-250`).

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1–§4**: Complies with module boundaries across `server-spi`, `model/infinispan`, and `services`.
- **02 Coding Practices §1–§2**: `LoginFilter.getLoginPredicate()` is a pure functional predicate; `InfinispanIdentityProviderStorageProvider` is the imperative shell.
- **02 Coding Practices §3 (File-Size Limits)**: `InfinispanIdentityProviderStorageProvider.java` (447 lines), `OrganizationCacheTest.java` (536 lines), and `IdentityProviderStorageProvider.java` (328 lines) exceed the 250-line review trigger on `main`; changes remain cohesive within existing classes.
- **02 Coding Practices §6 (Testing)**: Violation in current diff — `OrganizationCacheTest.java:381,425` registers `"alias"` instead of `idpRep.getAlias()` and omits warm-hit, multi-org, create/remove invalidation, and disabled-org update assertions.
- **03 Documentation §5**: Javadoc on `registerIDPLoginInvalidationOnUpdate` (`InfinispanIdentityProviderStorageProvider.java:391-402`) explains the invalidation rules.

## Standards & Compliance
- **Reliability & Rollback**: Stateless code change with zero database migrations; clean rollback via `git revert 3a5525a88fa15e88cbcc1caa8d20647a6cc286cc`.

## Unverified Claims
N/A: All claims in this diff are verified against the repository or covered by the required test additions before merge.

## Test Plan
- **Automated Integration Suite (`OrganizationCacheTest#testCacheIDPForLogin`, `OrganizationCacheTest.java:369-535`)**:
  1. Replace `"alias"` with `idpRep.getAlias()` at lines `381` and `425`.
  2. Assert the returned `Stream<IdentityProviderModel>` aliases on initial cold calls and on immediate second calls (warm cache hits, `InfinispanIdentityProviderStorageProvider.java:232-254`), verifying the `IdentityProviderListQuery` entry remains cached.
  3. Query `getForLogin(FetchMode.ORG_ONLY, secondOrgId)` when `FetchMode.ORG_ONLY` is already cached for `orgaId` to verify the secondary search-key merge path (`:234-241`).
  4. Create and remove a login-eligible IDP (`enabled=true, hideOnLogin=false`) while login caches are populated and assert all `FetchMode` login caches are invalidated (`:84,111`).
  5. With `orgaId` linked to a public login-eligible IDP and caches populated, disable `orgaId`, update that IDP to `hideOnLogin=true`, re-enable `orgaId`, and assert `getForLogin(FetchMode.ALL, orgaId)` does not return that IDP.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 (`getLoginPredicate`) | `OrganizationCacheTest#testCacheIDPForLogin` (non-public/hidden/disabled IDP checks) |
| FR-2 (`getForLogin` warm hit & multi-org merge) | `OrganizationCacheTest#testCacheIDPForLogin` (warm-hit stream & `secondOrgId` assertions) |
| FR-3 (`create`/`update`/`remove` & disabled-org invalidation) | `OrganizationCacheTest#testCacheIDPForLogin` (login-IDP create/remove & disabled-org `hideOnLogin` test) |
| NFR-1 & NFR-2 (Determinism & zero hidden/disabled leakage) | `OrganizationCacheTest#testCacheIDPForLogin` |

## Observability & Operability
N/A: Reuses existing `CacheManager` trace logging (`CacheManager.java:101-129`); no new telemetry in scope.

## Rollout, Flagging & Rollback
N/A: Guarded by existing `Profile.Feature.ORGANIZATION` feature flag (`InfinispanIdentityProviderStorageProvider.java:433`); rollback via single-commit revert.

## Dependencies & Supply Chain
N/A: No new dependencies added.

# Executive Summary
This change caches `IdentityProviderStorageProvider.getForLogin` queries in Infinispan and limits login-cache invalidations to login-relevant IDP mutations. **It requires two fixes before shipping**:
1. **Use the unwrapped stored IDP for update invalidation (`InfinispanIdentityProviderStorageProvider.java:91-93,403-418`)**: `update()` passes `getById(model.getInternalId())`—which wraps the IDP with organization-enabled state—into `registerIDPLoginInvalidationOnUpdate`. Updating an IDP (`hideOnLogin=true`, `linkOnly=true`, or `kc.org.broker.public=false`) while its organization is disabled sees `false` for both `original` and `updated`, skipping cache invalidation and leaking the IDP when the organization is re-enabled. Pass `idpDelegate.getById(model.getInternalId())` instead.
2. **Fix test cleanup aliases and missing test coverage (`OrganizationCacheTest.java:381,401-415,425`)**: Replace literal `"alias"` with `idpRep.getAlias()` at lines `381` and `425`, and assert returned streams on warm cache hits, multi-organization search keys, login-eligible IDP creation/removal, and updates while an organization is disabled.

=== S12 (council review summary, finding credited to Chief Engineer) ===
1. **Lead Risk 2, NFR-2 and Executive Summary item 2 are wrong, and the proposed fix would break the merge path (verified).** (`CacheManager.java:124-138`)  
   `invalidateObject` calls `bumpVersion`, which sets the key's revision to `counter.next()` (`CacheManager.java:124-138`). That revision is always greater than the session's `startupRevision` (`InfinispanIdentityProviderStorageProvider.java:58`).
   _Chief Engineer, round 1_

=== S13 (council review summary, finding credited to Chief Engineer) ===
2. **The new test cleans up the wrong alias and leaves several new paths untested (verified).** (`OrganizationCacheTest.java:381`)  
   **Cleanup:** `OrganizationCacheTest.java:381` and `:425` register cleanup for the literal `"alias"`, not `idpRep.getAlias()`.
   _Chief Engineer, round 1_

=== S14 (council review summary, finding credited to Chief Engineer) ===
3. **Updating an IDP whose organization is disabled can leave a hidden or private IDP in the login cache (verified; this confirms Lead Risk 1, but the fix needs narrowing).**  
   **The code path:**
   _Chief Engineer, round 1_

=== S15 (council review summary, finding credited to Chief Engineer) ===
4. **NFR-1, the North Star metric and FR-2 cannot be tested as written, or do not match the code (verified).**  
   **NFR-1 (≤1 ms p99, 0 SQL):** nothing in the PRD measures either number.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
