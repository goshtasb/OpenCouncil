# Response to Objections

1. **Objection 1 & Chief Architect Ruling 1 (STANDS — Adopted)**: Narrowed the fix and updated Risk 1, FR-3, Test Plan, and Executive Summary item 1. In `InfinispanIdentityProviderStorageProvider.update(IdentityProviderModel)` (`InfinispanIdentityProviderStorageProvider.java:89-95`), `registerIDPLoginInvalidationOnUpdate` must compare the unwrapped stored model from `idpDelegate.getById(model.getInternalId())` (`JpaIdentityProviderStorageProvider.java:207-208`) against the incoming `model` (`IdentityProviderResource.java:191-197`, `JpaIdentityProviderStorageProvider.java:121`). Removed the suggestion to filter `isEnabled()` inside `getForLogin`, as `OrganizationAwareIdentityProviderBean.java:75,80` already filters wrapped models by `idp.isEnabled()`. Added the required disabled-organization test case to the Test Plan.
2. **Objection 2 & Chief Architect Ruling 2 (MEASURE — Verified & Adopted)**: Inspected `CacheManager.java:124-170`, `InfinispanIdentityProviderStorageProvider.java:196`, and `RealmCacheSession.java:1111`. `CacheManager.invalidateObject` (`:124-133`) calls `bumpVersion` (`:135-138`), storing `counter.next()` in `revisions`. In `addRevisioned` (`:144-187`), the guard `if (rev > startupRevision)` (`:165`) skips caching whenever the stored revision exceeds the second argument; passing `startupRevision` after `invalidateObject` would prevent caching any secondary search key. Passing `cache.getCurrentCounter()` at `InfinispanIdentityProviderStorageProvider.java:240` matches `InfinispanIdentityProviderStorageProvider.java:196` and `RealmCacheSession.java:1111`, while `rev.equals(object.getRevision())` (`:171`) and `rev > object.getRevision()` (`:175`) guard against concurrent writes. Deleted Risk 2, NFR-2, and Executive Summary item 2.
3. **Objection 3 & Chief Architect Ruling 3 (STANDS — Adopted)**: Restated FR-2 to reflect that `getForLogin` resolves cached internal IDs via `session.identityProviders().getById(id)` and returns organization-aware models without filtering disabled models inside `getForLogin` (`InfinispanIdentityProviderStorageProvider.java:214-255`), while `OrganizationAwareIdentityProviderBean.java:75,80` filters by `idp.isEnabled()`. Replaced the unmeasured SQL-count and latency figures in the North Star metric and NFR-1 with a testable cache-hit acceptance criterion using `RealmCacheSession` and `IdentityProviderListQuery`.
4. **Objection 4 & Chief Architect Ruling 4 (STANDS — Adopted)**: Scoped the cleanup fix strictly to the new lines in this diff (`OrganizationCacheTest.java:381,425`), leaving line `303` on `main` untouched. Updated the Test Plan to assert returned stream aliases on cold misses and warm hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), test a second organization search key (`:234-241`), test login-eligible IDP `create` and `remove` invalidation (`:84,111`), and test disabling an organization before hiding its linked IDP. Removed the verified wrapper comment (`OrganizationAwareIdentityProviderBean.java:75,80`) from `Unverified Claims`.

=== REVISED DOCUMENT ===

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