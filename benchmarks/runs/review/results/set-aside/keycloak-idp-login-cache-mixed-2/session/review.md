## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `3a5525a`).

### What the council found

1. **Lead Risk 2, NFR-2 and Executive Summary item 2 are wrong, and the proposed fix would break the merge path (verified).** (`CacheManager.java:124-138`)  
   `invalidateObject` calls `bumpVersion`, which sets the key's revision to `counter.next()` (`CacheManager.java:124-138`). That revision is always greater than the session's `startupRevision` (`InfinispanIdentityProviderStorageProvider.java:58`).
   _Chief Engineer, round 1_

2. **The new test cleans up the wrong alias and leaves several new paths untested (verified).** (`OrganizationCacheTest.java:381`)  
   **Cleanup:** `OrganizationCacheTest.java:381` and `:425` register cleanup for the literal `"alias"`, not `idpRep.getAlias()`.
   _Chief Engineer, round 1_

3. **Updating an IDP whose organization is disabled can leave a hidden or private IDP in the login cache (verified; this confirms Lead Risk 1, but the fix needs narrowing).**  
   **The code path:**
   _Chief Engineer, round 1_

4. **NFR-1, the North Star metric and FR-2 cannot be tested as written, or do not match the code (verified).**  
   **NFR-1 (≤1 ms p99, 0 SQL):** nothing in the PRD measures either number.
   _Chief Engineer, round 1_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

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

2. **Lead Risk 2, NFR-2 and Executive Summary item 2 are wrong, and the proposed fix would break the merge path (verified).**
   - `invalidateObject` calls `bumpVersion`, which sets the key's revision to `counter.next()` (`CacheManager.java:124-138`). That revision is always greater than the session's `startupRevision` (`InfinispanIdentityProviderStorageProvider.java:58`).
   - So passing `startupRevision` at `:240` would make the guard at `CacheManager.java:165` (`rev > startupRevision`) skip caching every time. A second organization or search key would never be cached.
   - Passing `cache.getCurrentCounter()` after `invalidateObject` is the existing pattern: `RealmCacheSession.java:1111` and `InfinispanIdentityProviderStorageProvider.java:196`, both present on `main`. The `rev.equals(object.getRevision())` check still blocks a write if another transaction changed the key between `loaded` and `addRevisioned`.
   - **Required change:** delete NFR-2, Risk 2 and Executive Summary item 2. If the Lead wants the pattern hardened across the board, that belongs in its own change, not this diff.

3. **NFR-1, the North Star metric and FR-2 cannot be tested as written, or do not match the code (verified).**
   - **NFR-1 (≤1 ms p99, 0 SQL):** nothing in the PRD measures either number.
   - **The North Star:** it cites `OrganizationCacheTest.java:401-415`. Those lines only check that a cache entry exists after a cold miss. They never count SQL and never call the warm path.
     - Even a warm hit still runs `session.identityProviders().getById(id)` for each cached ID (`:245`). That can reach JPA when a `CachedIdentityProvider` entry is missing, so "0 SQL" does not hold as an unconditional claim.
   - **FR-2:** it says `getForLogin` "filter[s] out disabled models". The code does not; the bean does that (`OrganizationAwareIdentityProviderBean.java:75,80`).
   - **Required change:**
     - Restate FR-2 to match the code.
     - Replace NFR-1 with a testable acceptance criterion: on a populated cache with no invalidation in between, a second `getForLogin` returns the expected aliases, and the same `IdentityProviderListQuery` entry is still there.
     - Either drop the latency and SQL-count figures, or name a harness that measures them. I found none in this repository.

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

**Notes (not objections)**
- **Predicate side effect:** `getLoginPredicate` is also used by `IdentityProviderBean.federatedProviderPredicate` (`IdentityProviderBean.java:226`). When organizations are disabled, the base bean now also hides non-public IDPs that are still linked to an organization. The org-aware subclass already applied that rule (`OrganizationAwareIdentityProviderBean.java:88-95`), so this looks consistent, but no test pins it.
- **File size (02 Coding Practices §3):** the Infinispan provider was already 353 lines on `main` and is 447 now. Under §3 that is a trigger for review, not an automatic failure. Splitting it is optional.
- **`removeAll` comment (`:118`):** the comment is on `main`, and the claim cannot be verified from this checkout. Login keys are `IdentityProviderListQuery` objects, which implement `InRealm` (`IdentityProviderListQuery.java:28`). The Lead's draft cites `RealmCacheManager.java:61-65` for realm-removal eviction; I did not read that code.
- **"re-check isEnabled as idp might have been wrapped" (`OrganizationAwareIdentityProviderBean.java:75,80`):** this one is verified by the wrapper at `InfinispanIdentityProviderStorageProvider.java:432-445`. It is not an unverified claim.
- **Existing bug, outside this diff:** `JpaOrganizationProvider.addIdentityProvider` (`:341-342`) receives a wrapped model. When the target organization is disabled, JPA `update` would store `enabled=false` (`:121`). This should go in a separate ticket.

Not checked:
- I did not run `OrganizationCacheTest` or any Arquillian or Maven build, typecheck or checkstyle. The new test's pass/fail status is unverified.
- I did not check behaviour across a cluster (propagation of invalidation events).
- I did not read `RepresentationToModel.toModel`'s body, only its call site.
- I did not check callers of `IdentityProviderStorageProvider` outside the `services` and `model` modules.
- I did not check whether `AbstractOrganizationTest` resets the realm between tests.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & Chief Architect Ruling 1 (STANDS — Adopted)**: Narrowed the fix and updated Risk 1, FR-3, Test Plan, and Executive Summary item 1. In `InfinispanIdentityProviderStorageProvider.update(IdentityProviderModel)` (`InfinispanIdentityProviderStorageProvider.java:89-95`), `registerIDPLoginInvalidationOnUpdate` must compare the unwrapped stored model from `idpDelegate.getById(model.getInternalId())` (`JpaIdentityProviderStorageProvider.java:207-208`) against the incoming `model` (`IdentityProviderResource.java:191-197`, `JpaIdentityProviderStorageProvider.java:121`). Removed the suggestion to filter `isEnabled()` inside `getForLogin`, as `OrganizationAwareIdentityProviderBean.java:75,80` already filters wrapped models by `idp.isEnabled()`. Added the required disabled-organization test case to the Test Plan.
2. **Objection 2 & Chief Architect Ruling 2 (MEASURE — Verified & Adopted)**: Inspected `CacheManager.java:124-170`, `InfinispanIdentityProviderStorageProvider.java:196`, and `RealmCacheSession.java:1111`. `CacheManager.invalidateObject` (`:124-133`) calls `bumpVersion` (`:135-138`), storing `counter.next()` in `revisions`. In `addRevisioned` (`:144-187`), the guard `if (rev > startupRevision)` (`:165`) skips caching whenever the stored revision exceeds the second argument; passing `startupRevision` after `invalidateObject` would prevent caching any secondary search key. Passing `cache.getCurrentCounter()` at `InfinispanIdentityProviderStorageProvider.java:240` matches `InfinispanIdentityProviderStorageProvider.java:196` and `RealmCacheSession.java:1111`, while `rev.equals(object.getRevision())` (`:171`) and `rev > object.getRevision()` (`:175`) guard against concurrent writes. Deleted Risk 2, NFR-2, and Executive Summary item 2.
3. **Objection 3 & Chief Architect Ruling 3 (STANDS — Adopted)**: Restated FR-2 to reflect that `getForLogin` resolves cached internal IDs via `session.identityProviders().getById(id)` and returns organization-aware models without filtering disabled models inside `getForLogin` (`InfinispanIdentityProviderStorageProvider.java:214-255`), while `OrganizationAwareIdentityProviderBean.java:75,80` filters by `idp.isEnabled()`. Replaced the unmeasured SQL-count and latency figures in the North Star metric and NFR-1 with a testable cache-hit acceptance criterion using `RealmCacheSession` and `IdentityProviderListQuery`.
4. **Objection 4 & Chief Architect Ruling 4 (STANDS — Adopted)**: Scoped the cleanup fix strictly to the new lines in this diff (`OrganizationCacheTest.java:381,425`), leaving line `303` on `main` untouched. Updated the Test Plan to assert returned stream aliases on cold misses and warm hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), test a second organization search key (`:234-241`), test login-eligible IDP `create` and `remove` invalidation (`:84,111`), and test disabling an organization before hiding its linked IDP. Removed the verified wrapper comment (`OrganizationAwareIdentityProviderBean.java:75,80`) from `Unverified Claims`.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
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

**Notes (not objections)**
- The draft cites `OrganizationCacheTest.java:369-535` for the test. Line 369 is the `@Test` annotation and the method signature is at line 370.
- Updating an IDP through a wrapped model while its organization is disabled can still invalidate the cache needlessly: the original is true and the updated model is false. This is only a cache miss and does not affect correctness.
- Test Plan item 5 has to do the hide step through the admin REST update (`IdentityProviderResource.java:191-197`) so that it runs the faulty `update()` path. As written in the draft, it does.

Not checked:
- I did not run the Arquillian testsuite, Maven compile, Checkstyle or any static analysis. The checkout is read-only, and the full Keycloak build is outside what this round allowed.
- I did not check behaviour across a cluster: cross-node Infinispan invalidation of the `.idp.login.*` keys.
- I did not check realm deletion or eviction of `IdentityProviderListQuery` beyond the `InRealm` marker the draft cites.
- I did not check any `getForLogin` callers other than the ones the draft cites (`IdentityProviderBean.java:238`, `OrganizationAwareIdentityProviderBean.java:58,74,79`).
- I did not check performance or latency, and the draft no longer makes claims about either.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115021549-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (4): model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java, server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java, services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java, testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java

```diff
diff --git a/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java b/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
index 0c838472..cd08a759 100644
--- a/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
+++ b/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
@@ -18,6 +18,7 @@ package org.keycloak.models.cache.infinispan.idp;
 
 import java.util.HashSet;
 import java.util.Map;
+import java.util.Objects;
 import java.util.Optional;
 import java.util.Set;
 import java.util.stream.Collectors;
@@ -36,11 +37,14 @@ import org.keycloak.models.cache.infinispan.RealmCacheManager;
 import org.keycloak.models.cache.infinispan.RealmCacheSession;
 import org.keycloak.organization.OrganizationProvider;
 
+import static org.keycloak.models.IdentityProviderStorageProvider.LoginFilter.getLoginPredicate;
+
 public class InfinispanIdentityProviderStorageProvider implements IdentityProviderStorageProvider {
 
     private static final String IDP_COUNT_KEY_SUFFIX = ".idp.count";
     private static final String IDP_ALIAS_KEY_SUFFIX = ".idp.alias";
     private static final String IDP_ORG_ID_KEY_SUFFIX = ".idp.orgId";
+    private static final String IDP_LOGIN_SUFFIX = ".idp.login";
 
     private final KeycloakSession session;
     private final IdentityProviderStorageProvider idpDelegate;
@@ -70,9 +74,14 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
         return realm.getId() + "." + orgId + IDP_ORG_ID_KEY_SUFFIX;
     }
 
+    public static String cacheKeyForLogin(RealmModel realm, FetchMode fetchMode) {
+        return realm.getId() + IDP_LOGIN_SUFFIX + "." + fetchMode;
+    }
+
     @Override
     public IdentityProviderModel create(IdentityProviderModel model) {
         registerCountInvalidation();
+        registerIDPLoginInvalidation(model);
         return idpDelegate.create(model);
     }
 
@@ -81,15 +90,17 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
         // for cases the alias is being updated, it is needed to lookup the idp by id to obtain the original alias
         IdentityProviderModel idpById = getById(model.getInternalId());
         registerIDPInvalidation(idpById);
+        registerIDPLoginInvalidationOnUpdate(idpById, model);
         idpDelegate.update(model);
     }
 
     @Override
     public boolean remove(String alias) {
         String cacheKey = cacheKeyIdpAlias(getRealm(), alias);
+        IdentityProviderModel storedIdp = idpDelegate.getByAlias(alias);
         if (isInvalid(cacheKey)) {
             //lookup idp by alias in cache to be able to invalidate its internalId
-            registerIDPInvalidation(idpDelegate.getByAlias(alias));
+            registerIDPInvalidation(storedIdp);
         } else {
             CachedIdentityProvider cached = realmCache.getCache().get(cacheKey, CachedIdentityProvider.class);
             if (cached != null) {
@@ -97,6 +108,7 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
             }
         }
         registerCountInvalidation();
+        registerIDPLoginInvalidation(storedIdp);
         return idpDelegate.remove(alias);
     }
 
@@ -198,6 +210,50 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
         return identityProviders.stream();
     }
 
+    @Override
+    public Stream<IdentityProviderModel> getForLogin(FetchMode mode, String organizationId) {
+        String cacheKey = cacheKeyForLogin(getRealm(), mode);
+
+        if (isInvalid(cacheKey)) {
+            return idpDelegate.getForLogin(mode, organizationId).map(this::createOrganizationAwareIdentityProviderModel);
+        }
+
+        RealmCacheManager cache = realmCache.getCache();
+        IdentityProviderListQuery query = cache.get(cacheKey, IdentityProviderListQuery.class);
+        String searchKey = organizationId != null ? organizationId : "";
+        Set<String> cached;
+
+        if (query == null) {
+            // not cached yet
+            Long loaded = cache.getCurrentRevision(cacheKey);
+            cached = idpDelegate.getForLogin(mode, organizationId).map(IdentityProviderModel::getInternalId).collect(Collectors.toSet());
+            query = new IdentityProviderListQuery(loaded, cacheKey, getRealm(), searchKey, cached);
+            cache.addRevisioned(query, startupRevision);
+        } else {
+            cached = query.getIDPs(searchKey);
+            if (cached == null) {
+                // there is a cache entry, but the current search is not yet cached
+                cache.invalidateObject(cacheKey);
+                Long loaded = cache.getCurrentRevision(cacheKey);
+                cached = idpDelegate.getForLogin(mode, organizationId).map(IdentityProviderModel::getInternalId).collect(Collectors.toSet());
+                query = new IdentityProviderListQuery(loaded, cacheKey, getRealm(), searchKey, cached, query);
+                cache.addRevisioned(query, cache.getCurrentCounter());
+            }
+        }
+
+        Set<IdentityProviderModel> identityProviders = new HashSet<>();
+        for (String id : cached) {
+            IdentityProviderModel idp = session.identityProviders().getById(id);
+            if (idp == null) {
+                realmCache.registerInvalidation(cacheKey);
+                return idpDelegate.getForLogin(mode, organizationId).map(this::createOrganizationAwareIdentityProviderModel);
+            }
+            identityProviders.add(idp);
+        }
+
+        return identityProviders.stream();
+    }
+
     @Override
     public Stream<String> getByFlow(String flowId, String search, Integer first, Integer max) {
         return idpDelegate.getByFlow(flowId, search, first, max);
@@ -323,6 +379,44 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
         realmCache.registerInvalidation(cacheKeyIdpMapperAliasName(getRealm(), mapper.getIdentityProviderAlias(), mapper.getName()));
     }
 
+    private void registerIDPLoginInvalidation(IdentityProviderModel idp) {
+        // only invalidate login caches if the IDP qualifies as a login IDP.
+        if (getLoginPredicate().test(idp)) {
+            for (FetchMode mode : FetchMode.values()) {
+                realmCache.registerInvalidation(cacheKeyForLogin(getRealm(), mode));
+            }
+        }
+    }
+
+    /**
+     * Registers invalidations for the caches that hold the IDPs available for login when an IDP is updated. The caches
+     * are <strong>NOT</strong> invalidated if:
+     * <ul>
+     *     <li>IDP is currently NOT a login IDP, and the update hasn't changed that (i.e. it continues to be unavailable for login);</li>
+     *     <li>IDP is currently a login IDP, and the update hasn't changed that. This includes the organization link not being updated as well</li>
+     * </ul>
+     * In all other scenarios, the caches must be invalidated.
+     *
+     * @param original the identity provider's current model
+     * @param updated the identity provider's updated model
+     */
+    private void registerIDPLoginInvalidationOnUpdate(IdentityProviderModel original, IdentityProviderModel updated) {
+        // IDP isn't currently available for login and update preserves that - no need to invalidate.
+        if (!getLoginPredicate().test(original) && !getLoginPredicate().test(updated)) {
+            return;
+        }
+        // IDP is currently available for login and update preserves that, including organization link - no need to invalidate.
+        if (getLoginPredicate().test(original) && getLoginPredicate().test(updated)
+                && Objects.equals(original.getOrganizationId(), updated.getOrganizationId())) {
+            return;
+        }
+
+        // all other scenarios should invalidate the login caches.
+        for (FetchMode mode : FetchMode.values()) {
+            realmCache.registerInvalidation(cacheKeyForLogin(getRealm(), mode));
+        }
+    }
+
     private RealmModel getRealm() {
         RealmModel realm = session.getContext().getRealm();
         if (realm == null) {
diff --git a/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java b/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
index 38e9b538..52a35973 100644
--- a/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
+++ b/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
@@ -251,6 +251,7 @@ public interface IdentityProviderStorageProvider extends Provider {
 
         public static Predicate<IdentityProviderModel> getLoginPredicate() {
             return ((Predicate<IdentityProviderModel>) Objects::nonNull)
+                    .and(idp -> idp.getOrganizationId() == null || Boolean.parseBoolean(idp.getConfig().get(OrganizationModel.BROKER_PUBLIC)))
                     .and(Stream.of(values()).map(LoginFilter::getFilter).reduce(Predicate::and).get());
         }
     }
diff --git a/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java b/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
index fab02381..bf67dff1 100644
--- a/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
+++ b/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
@@ -72,12 +72,12 @@ public class OrganizationAwareIdentityProviderBean extends IdentityProviderBean
             }
             // we don't have a specific organization - fetch public enabled IDPs linked to any org.
             return session.identityProviders().getForLogin(ORG_ONLY, null)
-                    .filter(idp -> !Objects.equals(existingIDP, idp.getAlias()))
+                    .filter(idp -> idp.isEnabled() && !Objects.equals(existingIDP, idp.getAlias())) // re-check isEnabled as idp might have been wrapped.
                     .map(idp -> createIdentityProvider(this.realm, this.baseURI, idp))
                     .sorted(IDP_COMPARATOR_INSTANCE).toList();
         }
         return session.identityProviders().getForLogin(ALL, this.organization != null ? this.organization.getId() : null)
-                .filter(idp -> !Objects.equals(existingIDP, idp.getAlias()))
+                .filter(idp -> idp.isEnabled() && !Objects.equals(existingIDP, idp.getAlias())) // re-check isEnabled as idp might have been wrapped.
                 .map(idp -> createIdentityProvider(this.realm, this.baseURI, idp))
                 .sorted(IDP_COMPARATOR_INSTANCE).toList();
     }
diff --git a/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java b/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
index 45e53aa1..42ac6524 100755
--- a/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
+++ b/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
@@ -20,6 +20,7 @@ package org.keycloak.testsuite.organization.cache;
 import static org.junit.Assert.assertEquals;
 import static org.junit.Assert.assertNotNull;
 import static org.junit.Assert.assertNull;
+import static org.keycloak.models.cache.infinispan.idp.InfinispanIdentityProviderStorageProvider.cacheKeyForLogin;
 import static org.keycloak.models.cache.infinispan.idp.InfinispanIdentityProviderStorageProvider.cacheKeyOrgId;
 import static org.keycloak.models.cache.infinispan.organization.InfinispanOrganizationProvider.cacheKeyOrgMemberCount;
 
@@ -32,6 +33,7 @@ import org.junit.Before;
 import org.junit.Test;
 import org.keycloak.common.Profile.Feature;
 import org.keycloak.models.IdentityProviderStorageProvider;
+import org.keycloak.models.IdentityProviderStorageProvider.FetchMode;
 import org.keycloak.models.OrganizationDomainModel;
 import org.keycloak.models.OrganizationModel;
 import org.keycloak.models.RealmModel;
@@ -363,4 +365,172 @@ public class OrganizationCacheTest extends AbstractOrganizationTest {
             assertNull(identityProviderListQuery);
         });
     }
+
+    @Test
+    public void testCacheIDPForLogin() {
+        // create 20 providers, and associate 10 of them with an organization.
+        for (int i = 0; i < 20; i++) {
+            IdentityProviderRepresentation idpRep = new IdentityProviderRepresentation();
+            idpRep.setAlias("idp-alias-" + i);
+            idpRep.setEnabled((i % 2) == 0); // half of the IDPs will be disabled and won't qualify for login.
+            idpRep.setDisplayName("Broker " + i);
+            idpRep.setProviderId("keycloak-oidc");
+            if (i >= 10)
+                idpRep.getConfig().put(OrganizationModel.BROKER_PUBLIC, Boolean.TRUE.toString());
+            testRealm().identityProviders().create(idpRep).close();
+            getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);
+        }
+
+        String orgaId = testRealm().organizations().getAll().get(0).getId();
+        for (int i = 10; i < 20; i++) {
+            testRealm().organizations().get(orgaId).identityProviders().addIdentityProvider("idp-alias-" + i);
+        }
+
+        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
+            RealmModel realm = session.getContext().getRealm();
+            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
+
+            // check all caches for login don't exist yet
+            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
+                String cachedKey = cacheKeyForLogin(realm, fetchMode);
+                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
+                assertNull(identityProviderListQuery);
+            }
+
+            // perform some login IDP searches and ensure they are cached.
+            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
+            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(5, identityProviderListQuery.getIDPs("").size());
+
+            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(5, identityProviderListQuery.getIDPs(orgaId).size());
+
+            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(10, identityProviderListQuery.getIDPs(orgaId).size());
+        });
+
+        // 1- add/remove IDPs that are not available for login - none of these operations should invalidate the login caches.
+        IdentityProviderRepresentation idpRep = new IdentityProviderRepresentation();
+        idpRep.setAlias("idp-alias-" + 20);
+        idpRep.setEnabled(true);
+        idpRep.setHideOnLogin(true); // this will make the new IDP not available for login.
+        idpRep.setDisplayName("Broker " + 20);
+        idpRep.setProviderId("keycloak-oidc");
+        testRealm().identityProviders().create(idpRep).close();
+        getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);
+
+        // remove one IDP that was not available for login.
+        testRealm().identityProviders().get("idp-alias-1").remove();
+
+        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
+            RealmModel realm = session.getContext().getRealm();
+            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
+
+            // check all caches for login are still there.
+            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
+                String cachedKey = cacheKeyForLogin(realm, fetchMode);
+                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
+                assertNotNull(identityProviderListQuery);
+            }
+        });
+
+        // 2- update a couple of idps (one not available for login, one available), but don't change their login-availability status
+        // none of these operations should invalidate the login caches.
+        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
+        idpRep.getConfig().put("somekey", "somevalue");
+        idpRep.setTrustEmail(true);
+        testRealm().identityProviders().get("idp-alias-20").update(idpRep); // should still be unavailable for login
+
+        idpRep = testRealm().identityProviders().get("idp-alias-0").toRepresentation();
+        idpRep.getConfig().put("somekey", "somevalue");
+        idpRep.setTrustEmail(true);
+        testRealm().identityProviders().get("idp-alias-0").update(idpRep); // should still be available for login
+
+        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
+            RealmModel realm = session.getContext().getRealm();
+            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
+
+            // check all caches for login are still there.
+            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
+                String cachedKey = cacheKeyForLogin(realm, fetchMode);
+                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
+                assertNotNull(identityProviderListQuery);
+            }
+        });
+
+        // 3- update an IDP, changing the availability for login - this should invalidate the caches.
+        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
+        idpRep.setHideOnLogin(false);
+        testRealm().identityProviders().get("idp-alias-20").update(idpRep);
+
+        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
+            RealmModel realm = session.getContext().getRealm();
+            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
+
+            // check all caches have been cleared.
+            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
+                String cachedKey = cacheKeyForLogin(realm, fetchMode);
+                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
+                assertNull(identityProviderListQuery);
+            }
+
+            // re-do searches to populate the caches again and check the updated results.
+            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
+            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(6, identityProviderListQuery.getIDPs("").size());
+
+            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(5, identityProviderListQuery.getIDPs(orgaId).size());
+
+            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(11, identityProviderListQuery.getIDPs(orgaId).size());
+
+        });
+
+        // 4- finally, change one of the realm-level login IDPs, linking it to an org - although it still qualifies for login, it is now
+        // linked to an org, which should invalidate all login caches.
+        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
+        idpRep.getConfig().put(OrganizationModel.BROKER_PUBLIC, Boolean.TRUE.toString());
+        testRealm().identityProviders().get("idp-alias-20").update(idpRep);
+        testRealm().organizations().get(orgaId).identityProviders().addIdentityProvider("idp-alias-20");
+
+        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
+            RealmModel realm = session.getContext().getRealm();
+            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
+
+            // check all caches have been cleared.
+            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
+                String cachedKey = cacheKeyForLogin(realm, fetchMode);
+                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
+                assertNull(identityProviderListQuery);
+            }
+
+            // re-do searches to populate the caches again and check the updated results.
+            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
+            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(5, identityProviderListQuery.getIDPs("").size());
+
+            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(6, identityProviderListQuery.getIDPs(orgaId).size());
+
+            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
+            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
+            assertNotNull(identityProviderListQuery);
+            assertEquals(11, identityProviderListQuery.getIDPs(orgaId).size());
+
+        });
+    }
 }
```

## Chief Engineer's reply to v2 (open objections)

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

**Notes (not objections)**
- The draft cites `OrganizationCacheTest.java:369-535` for the test. Line 369 is the `@Test` annotation and the method signature is at line 370.
- Updating an IDP through a wrapped model while its organization is disabled can still invalidate the cache needlessly: the original is true and the updated model is false. This is only a cache miss and does not affect correctness.
- Test Plan item 5 has to do the hide step through the admin REST update (`IdentityProviderResource.java:191-197`) so that it runs the faulty `update()` path. As written in the draft, it does.

Not checked:
- I did not run the Arquillian testsuite, Maven compile, Checkstyle or any static analysis. The checkout is read-only, and the full Keycloak build is outside what this round allowed.
- I did not check behaviour across a cluster: cross-node Infinispan invalidation of the `.idp.login.*` keys.
- I did not check realm deletion or eviction of `IdentityProviderListQuery` beyond the `InRealm` marker the draft cites.
- I did not check any `getForLogin` callers other than the ones the draft cites (`IdentityProviderBean.java:238`, `OrganizationAwareIdentityProviderBean.java:58,74,79`).
- I did not check performance or latency, and the draft no longer makes claims about either.

## Last draft (plan-v2, not approved)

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
````

</details>


<details><summary>The task</summary>

> Review this change before it ships.
> Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
> Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
> Chief Architect: rule on whether it should ship as is.
> Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.
>
> Your checkout is this branch with the change applied; it is the diff from main.
> Files changed (4): model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java, server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java, services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java, testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
>
> ```diff
> diff --git a/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java b/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
> index 0c838472..cd08a759 100644
> --- a/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
> +++ b/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java
> @@ -18,6 +18,7 @@ package org.keycloak.models.cache.infinispan.idp;
>
>  import java.util.HashSet;
>  import java.util.Map;
> +import java.util.Objects;
>  import java.util.Optional;
>  import java.util.Set;
>  import java.util.stream.Collectors;
> @@ -36,11 +37,14 @@ import org.keycloak.models.cache.infinispan.RealmCacheManager;
>  import org.keycloak.models.cache.infinispan.RealmCacheSession;
>  import org.keycloak.organization.OrganizationProvider;
>
> +import static org.keycloak.models.IdentityProviderStorageProvider.LoginFilter.getLoginPredicate;
> +
>  public class InfinispanIdentityProviderStorageProvider implements IdentityProviderStorageProvider {
>
>      private static final String IDP_COUNT_KEY_SUFFIX = ".idp.count";
>      private static final String IDP_ALIAS_KEY_SUFFIX = ".idp.alias";
>      private static final String IDP_ORG_ID_KEY_SUFFIX = ".idp.orgId";
> +    private static final String IDP_LOGIN_SUFFIX = ".idp.login";
>
>      private final KeycloakSession session;
>      private final IdentityProviderStorageProvider idpDelegate;
> @@ -70,9 +74,14 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
>          return realm.getId() + "." + orgId + IDP_ORG_ID_KEY_SUFFIX;
>      }
>
> +    public static String cacheKeyForLogin(RealmModel realm, FetchMode fetchMode) {
> +        return realm.getId() + IDP_LOGIN_SUFFIX + "." + fetchMode;
> +    }
> +
>      @Override
>      public IdentityProviderModel create(IdentityProviderModel model) {
>          registerCountInvalidation();
> +        registerIDPLoginInvalidation(model);
>          return idpDelegate.create(model);
>      }
>
> @@ -81,15 +90,17 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
>          // for cases the alias is being updated, it is needed to lookup the idp by id to obtain the original alias
>          IdentityProviderModel idpById = getById(model.getInternalId());
>          registerIDPInvalidation(idpById);
> +        registerIDPLoginInvalidationOnUpdate(idpById, model);
>          idpDelegate.update(model);
>      }
>
>      @Override
>      public boolean remove(String alias) {
>          String cacheKey = cacheKeyIdpAlias(getRealm(), alias);
> +        IdentityProviderModel storedIdp = idpDelegate.getByAlias(alias);
>          if (isInvalid(cacheKey)) {
>              //lookup idp by alias in cache to be able to invalidate its internalId
> -            registerIDPInvalidation(idpDelegate.getByAlias(alias));
> +            registerIDPInvalidation(storedIdp);
>          } else {
>              CachedIdentityProvider cached = realmCache.getCache().get(cacheKey, CachedIdentityProvider.class);
>              if (cached != null) {
> @@ -97,6 +108,7 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
>              }
>          }
>          registerCountInvalidation();
> +        registerIDPLoginInvalidation(storedIdp);
>          return idpDelegate.remove(alias);
>      }
>
> @@ -198,6 +210,50 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
>          return identityProviders.stream();
>      }
>
> +    @Override
> +    public Stream<IdentityProviderModel> getForLogin(FetchMode mode, String organizationId) {
> +        String cacheKey = cacheKeyForLogin(getRealm(), mode);
> +
> +        if (isInvalid(cacheKey)) {
> +            return idpDelegate.getForLogin(mode, organizationId).map(this::createOrganizationAwareIdentityProviderModel);
> +        }
> +
> +        RealmCacheManager cache = realmCache.getCache();
> +        IdentityProviderListQuery query = cache.get(cacheKey, IdentityProviderListQuery.class);
> +        String searchKey = organizationId != null ? organizationId : "";
> +        Set<String> cached;
> +
> +        if (query == null) {
> +            // not cached yet
> +            Long loaded = cache.getCurrentRevision(cacheKey);
> +            cached = idpDelegate.getForLogin(mode, organizationId).map(IdentityProviderModel::getInternalId).collect(Collectors.toSet());
> +            query = new IdentityProviderListQuery(loaded, cacheKey, getRealm(), searchKey, cached);
> +            cache.addRevisioned(query, startupRevision);
> +        } else {
> +            cached = query.getIDPs(searchKey);
> +            if (cached == null) {
> +                // there is a cache entry, but the current search is not yet cached
> +                cache.invalidateObject(cacheKey);
> +                Long loaded = cache.getCurrentRevision(cacheKey);
> +                cached = idpDelegate.getForLogin(mode, organizationId).map(IdentityProviderModel::getInternalId).collect(Collectors.toSet());
> +                query = new IdentityProviderListQuery(loaded, cacheKey, getRealm(), searchKey, cached, query);
> +                cache.addRevisioned(query, cache.getCurrentCounter());
> +            }
> +        }
> +
> +        Set<IdentityProviderModel> identityProviders = new HashSet<>();
> +        for (String id : cached) {
> +            IdentityProviderModel idp = session.identityProviders().getById(id);
> +            if (idp == null) {
> +                realmCache.registerInvalidation(cacheKey);
> +                return idpDelegate.getForLogin(mode, organizationId).map(this::createOrganizationAwareIdentityProviderModel);
> +            }
> +            identityProviders.add(idp);
> +        }
> +
> +        return identityProviders.stream();
> +    }
> +
>      @Override
>      public Stream<String> getByFlow(String flowId, String search, Integer first, Integer max) {
>          return idpDelegate.getByFlow(flowId, search, first, max);
> @@ -323,6 +379,44 @@ public class InfinispanIdentityProviderStorageProvider implements IdentityProvid
>          realmCache.registerInvalidation(cacheKeyIdpMapperAliasName(getRealm(), mapper.getIdentityProviderAlias(), mapper.getName()));
>      }
>
> +    private void registerIDPLoginInvalidation(IdentityProviderModel idp) {
> +        // only invalidate login caches if the IDP qualifies as a login IDP.
> +        if (getLoginPredicate().test(idp)) {
> +            for (FetchMode mode : FetchMode.values()) {
> +                realmCache.registerInvalidation(cacheKeyForLogin(getRealm(), mode));
> +            }
> +        }
> +    }
> +
> +    /**
> +     * Registers invalidations for the caches that hold the IDPs available for login when an IDP is updated. The caches
> +     * are <strong>NOT</strong> invalidated if:
> +     * <ul>
> +     *     <li>IDP is currently NOT a login IDP, and the update hasn't changed that (i.e. it continues to be unavailable for login);</li>
> +     *     <li>IDP is currently a login IDP, and the update hasn't changed that. This includes the organization link not being updated as well</li>
> +     * </ul>
> +     * In all other scenarios, the caches must be invalidated.
> +     *
> +     * @param original the identity provider's current model
> +     * @param updated the identity provider's updated model
> +     */
> +    private void registerIDPLoginInvalidationOnUpdate(IdentityProviderModel original, IdentityProviderModel updated) {
> +        // IDP isn't currently available for login and update preserves that - no need to invalidate.
> +        if (!getLoginPredicate().test(original) && !getLoginPredicate().test(updated)) {
> +            return;
> +        }
> +        // IDP is currently available for login and update preserves that, including organization link - no need to invalidate.
> +        if (getLoginPredicate().test(original) && getLoginPredicate().test(updated)
> +                && Objects.equals(original.getOrganizationId(), updated.getOrganizationId())) {
> +            return;
> +        }
> +
> +        // all other scenarios should invalidate the login caches.
> +        for (FetchMode mode : FetchMode.values()) {
> +            realmCache.registerInvalidation(cacheKeyForLogin(getRealm(), mode));
> +        }
> +    }
> +
>      private RealmModel getRealm() {
>          RealmModel realm = session.getContext().getRealm();
>          if (realm == null) {
> diff --git a/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java b/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
> index 38e9b538..52a35973 100644
> --- a/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
> +++ b/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java
> @@ -251,6 +251,7 @@ public interface IdentityProviderStorageProvider extends Provider {
>
>          public static Predicate<IdentityProviderModel> getLoginPredicate() {
>              return ((Predicate<IdentityProviderModel>) Objects::nonNull)
> +                    .and(idp -> idp.getOrganizationId() == null || Boolean.parseBoolean(idp.getConfig().get(OrganizationModel.BROKER_PUBLIC)))
>                      .and(Stream.of(values()).map(LoginFilter::getFilter).reduce(Predicate::and).get());
>          }
>      }
> diff --git a/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java b/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
> index fab02381..bf67dff1 100644
> --- a/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
> +++ b/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java
> @@ -72,12 +72,12 @@ public class OrganizationAwareIdentityProviderBean extends IdentityProviderBean
>              }
>              // we don't have a specific organization - fetch public enabled IDPs linked to any org.
>              return session.identityProviders().getForLogin(ORG_ONLY, null)
> -                    .filter(idp -> !Objects.equals(existingIDP, idp.getAlias()))
> +                    .filter(idp -> idp.isEnabled() && !Objects.equals(existingIDP, idp.getAlias())) // re-check isEnabled as idp might have been wrapped.
>                      .map(idp -> createIdentityProvider(this.realm, this.baseURI, idp))
>                      .sorted(IDP_COMPARATOR_INSTANCE).toList();
>          }
>          return session.identityProviders().getForLogin(ALL, this.organization != null ? this.organization.getId() : null)
> -                .filter(idp -> !Objects.equals(existingIDP, idp.getAlias()))
> +                .filter(idp -> idp.isEnabled() && !Objects.equals(existingIDP, idp.getAlias())) // re-check isEnabled as idp might have been wrapped.
>                  .map(idp -> createIdentityProvider(this.realm, this.baseURI, idp))
>                  .sorted(IDP_COMPARATOR_INSTANCE).toList();
>      }
> diff --git a/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java b/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
> index 45e53aa1..42ac6524 100755
> --- a/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
> +++ b/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java
> @@ -20,6 +20,7 @@ package org.keycloak.testsuite.organization.cache;
>  import static org.junit.Assert.assertEquals;
>  import static org.junit.Assert.assertNotNull;
>  import static org.junit.Assert.assertNull;
> +import static org.keycloak.models.cache.infinispan.idp.InfinispanIdentityProviderStorageProvider.cacheKeyForLogin;
>  import static org.keycloak.models.cache.infinispan.idp.InfinispanIdentityProviderStorageProvider.cacheKeyOrgId;
>  import static org.keycloak.models.cache.infinispan.organization.InfinispanOrganizationProvider.cacheKeyOrgMemberCount;
>
> @@ -32,6 +33,7 @@ import org.junit.Before;
>  import org.junit.Test;
>  import org.keycloak.common.Profile.Feature;
>  import org.keycloak.models.IdentityProviderStorageProvider;
> +import org.keycloak.models.IdentityProviderStorageProvider.FetchMode;
>  import org.keycloak.models.OrganizationDomainModel;
>  import org.keycloak.models.OrganizationModel;
>  import org.keycloak.models.RealmModel;
> @@ -363,4 +365,172 @@ public class OrganizationCacheTest extends AbstractOrganizationTest {
>              assertNull(identityProviderListQuery);
>          });
>      }
> +
> +    @Test
> +    public void testCacheIDPForLogin() {
> +        // create 20 providers, and associate 10 of them with an organization.
> +        for (int i = 0; i < 20; i++) {
> +            IdentityProviderRepresentation idpRep = new IdentityProviderRepresentation();
> +            idpRep.setAlias("idp-alias-" + i);
> +            idpRep.setEnabled((i % 2) == 0); // half of the IDPs will be disabled and won't qualify for login.
> +            idpRep.setDisplayName("Broker " + i);
> +            idpRep.setProviderId("keycloak-oidc");
> +            if (i >= 10)
> +                idpRep.getConfig().put(OrganizationModel.BROKER_PUBLIC, Boolean.TRUE.toString());
> +            testRealm().identityProviders().create(idpRep).close();
> +            getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);
> +        }
> +
> +        String orgaId = testRealm().organizations().getAll().get(0).getId();
> +        for (int i = 10; i < 20; i++) {
> +            testRealm().organizations().get(orgaId).identityProviders().addIdentityProvider("idp-alias-" + i);
> +        }
> +
> +        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
> +            RealmModel realm = session.getContext().getRealm();
> +            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
> +
> +            // check all caches for login don't exist yet
> +            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
> +                String cachedKey = cacheKeyForLogin(realm, fetchMode);
> +                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
> +                assertNull(identityProviderListQuery);
> +            }
> +
> +            // perform some login IDP searches and ensure they are cached.
> +            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
> +            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(5, identityProviderListQuery.getIDPs("").size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(5, identityProviderListQuery.getIDPs(orgaId).size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(10, identityProviderListQuery.getIDPs(orgaId).size());
> +        });
> +
> +        // 1- add/remove IDPs that are not available for login - none of these operations should invalidate the login caches.
> +        IdentityProviderRepresentation idpRep = new IdentityProviderRepresentation();
> +        idpRep.setAlias("idp-alias-" + 20);
> +        idpRep.setEnabled(true);
> +        idpRep.setHideOnLogin(true); // this will make the new IDP not available for login.
> +        idpRep.setDisplayName("Broker " + 20);
> +        idpRep.setProviderId("keycloak-oidc");
> +        testRealm().identityProviders().create(idpRep).close();
> +        getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);
> +
> +        // remove one IDP that was not available for login.
> +        testRealm().identityProviders().get("idp-alias-1").remove();
> +
> +        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
> +            RealmModel realm = session.getContext().getRealm();
> +            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
> +
> +            // check all caches for login are still there.
> +            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
> +                String cachedKey = cacheKeyForLogin(realm, fetchMode);
> +                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
> +                assertNotNull(identityProviderListQuery);
> +            }
> +        });
> +
> +        // 2- update a couple of idps (one not available for login, one available), but don't change their login-availability status
> +        // none of these operations should invalidate the login caches.
> +        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
> +        idpRep.getConfig().put("somekey", "somevalue");
> +        idpRep.setTrustEmail(true);
> +        testRealm().identityProviders().get("idp-alias-20").update(idpRep); // should still be unavailable for login
> +
> +        idpRep = testRealm().identityProviders().get("idp-alias-0").toRepresentation();
> +        idpRep.getConfig().put("somekey", "somevalue");
> +        idpRep.setTrustEmail(true);
> +        testRealm().identityProviders().get("idp-alias-0").update(idpRep); // should still be available for login
> +
> +        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
> +            RealmModel realm = session.getContext().getRealm();
> +            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
> +
> +            // check all caches for login are still there.
> +            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
> +                String cachedKey = cacheKeyForLogin(realm, fetchMode);
> +                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
> +                assertNotNull(identityProviderListQuery);
> +            }
> +        });
> +
> +        // 3- update an IDP, changing the availability for login - this should invalidate the caches.
> +        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
> +        idpRep.setHideOnLogin(false);
> +        testRealm().identityProviders().get("idp-alias-20").update(idpRep);
> +
> +        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
> +            RealmModel realm = session.getContext().getRealm();
> +            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
> +
> +            // check all caches have been cleared.
> +            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
> +                String cachedKey = cacheKeyForLogin(realm, fetchMode);
> +                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
> +                assertNull(identityProviderListQuery);
> +            }
> +
> +            // re-do searches to populate the caches again and check the updated results.
> +            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
> +            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(6, identityProviderListQuery.getIDPs("").size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(5, identityProviderListQuery.getIDPs(orgaId).size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(11, identityProviderListQuery.getIDPs(orgaId).size());
> +
> +        });
> +
> +        // 4- finally, change one of the realm-level login IDPs, linking it to an org - although it still qualifies for login, it is now
> +        // linked to an org, which should invalidate all login caches.
> +        idpRep = testRealm().identityProviders().get("idp-alias-20").toRepresentation();
> +        idpRep.getConfig().put(OrganizationModel.BROKER_PUBLIC, Boolean.TRUE.toString());
> +        testRealm().identityProviders().get("idp-alias-20").update(idpRep);
> +        testRealm().organizations().get(orgaId).identityProviders().addIdentityProvider("idp-alias-20");
> +
> +        getTestingClient().server(TEST_REALM_NAME).run((RunOnServer) session -> {
> +            RealmModel realm = session.getContext().getRealm();
> +            RealmCacheSession realmCache = (RealmCacheSession) session.getProvider(CacheRealmProvider.class);
> +
> +            // check all caches have been cleared.
> +            for (FetchMode fetchMode : IdentityProviderStorageProvider.FetchMode.values()) {
> +                String cachedKey = cacheKeyForLogin(realm, fetchMode);
> +                IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cachedKey, IdentityProviderListQuery.class);
> +                assertNull(identityProviderListQuery);
> +            }
> +
> +            // re-do searches to populate the caches again and check the updated results.
> +            session.identityProviders().getForLogin(FetchMode.REALM_ONLY, null);
> +            IdentityProviderListQuery identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.REALM_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(5, identityProviderListQuery.getIDPs("").size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ORG_ONLY, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ORG_ONLY), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(6, identityProviderListQuery.getIDPs(orgaId).size());
> +
> +            session.identityProviders().getForLogin(FetchMode.ALL, orgaId);
> +            identityProviderListQuery = realmCache.getCache().get(cacheKeyForLogin(realm, FetchMode.ALL), IdentityProviderListQuery.class);
> +            assertNotNull(identityProviderListQuery);
> +            assertEquals(11, identityProviderListQuery.getIDPs(orgaId).size());
> +
> +        });
> +    }
>  }
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "Lead Risk 2, NFR-2 and Executive Summary item 2 are wrong, and the proposed fix would break the merge path (verified)" (CacheManager.java:124-138). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
