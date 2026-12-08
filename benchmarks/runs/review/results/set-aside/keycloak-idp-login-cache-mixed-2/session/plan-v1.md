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
