# Council Round 2 of at most 2 — Session 20261115184017-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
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


## The Lead's Response to Your Previous Objections
# Response to Objections
1. **Disabled Providers Leaked by Storage Layer**: Adopted per Ruling 1 and R1. [InfinispanIdentityProviderStorageProvider.java#L218,249,254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L218) must filter all returned streams with `LoginFilter.getLoginPredicate()` post-wrap and post-reload. Withdrew draft v1's org invalidation hook.
2. **Stale Cache on Inactive Provider Updates**: Adopted per Ruling 2. Post-reload predicate filtering guarantees hidden or link-only providers are omitted even if updated while their organization was disabled. Added disable → update `hideOnLogin=true` → re-enable test sequence.
3. **SPI Login Predicate Impact on Federated Identities**: Adopted per Ruling 3. Documented that [IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254) restricts federated identities via [IdentityProviderBean.java#L226](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L226) when orgs are disabled; pinned by a required test.
4. **Defective Test Cleanup Leaking Providers**: Adopted per Ruling 4. [OrganizationCacheTest.java#L381,425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381) and line 303 must call `idpRep.getAlias()::remove` instead of literal `"alias"`.
5. **Gaps in Invalidation & Return Stream Coverage**: Adopted per Ruling 5. Added assertions on returned stream aliases, coverage for login-eligible IdP creation/removal invalidation ([InfinispanIdentityProviderStorageProvider.java#L384-L388](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L384-L388)), and organization deletion unlinking.
6. **Invented Scope, Unsupported Metrics & Refuted Defects**: Adopted per Ruling 6. Dropped unmeasurable NFRs, Micrometer metrics, multi-org thrash, ordering, null-config NPE, per-org cache key scope, and `Feature.ORGANIZATION` coupling. Revised FR-1 to state cache hits resolve IDs via `session.identityProviders().getById`.
7. **Invented Verdicts & Standards Scope**: Adopted per Ruling 7. Removed simulated verdicts for other seats. Dropped claim that `REALM_ONLY` is unprotected. Treated >250 lines as S-02 §3 backlog per R2.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The tie-break turns on code facts the two seats dispute. I will read the changed provider, the login predicate, the list-query cache, and the test before ruling.RULING 1: STANDS — R1 and Outcome-Wrapped Guards require `getForLogin` to apply `LoginFilter.getLoginPredicate()` after `createOrganizationAwareIdentityProviderModel` and after every cache-hit `getById`, because the JPA `ENABLED` filter never sees a disabled organization (S-01 §2.3, S-02 §1.1). A run-on-server call with no UI bean must omit that public org provider while the organization is disabled and include it once the wrapped model is enabled again.

RULING 2: STANDS — `registerIDPLoginInvalidationOnUpdate` returns early when both the wrapped `getById` original and the updated model fail `getLoginPredicate()`, so a `hideOnLogin`, `linkOnly`, or `BROKER_PUBLIC` edit made while the organization is disabled leaves the id in the login lists (Root-Cause Closures, R1). The full-predicate reload filter closes the result, and the test must run disable, set `hideOnLogin`, re-enable, then `getForLogin` and find that provider absent.

RULING 3: STANDS — The new `organizationId` / `BROKER_PUBLIC` clause is on public `LoginFilter.getLoginPredicate()`, so S-01 §2.3 applies it to every caller, including `IdentityProviderBean` federated identities when the realm is not using the organization-aware bean. Keep that clause inside the cache provider, or record the federated behaviour in the PRD and pin it with a test in this repository.

RULING 4: STANDS — 02 Coding Practices §6 requires `OrganizationCacheTest` to remove the providers it creates, and both new cleanups register `identityProviders().get("alias")` instead of the alias just created. The existing identical registration in this class must use the created alias too, so later methods on the shared test realm see those providers gone.

RULING 5: STANDS — 02 Coding Practices §6 and R1 require assertions on the aliases `getForLogin` returns for `REALM_ONLY`, `ORG_ONLY`, and `ALL`, plus cases for creating a login-eligible provider, removing one, and deleting an organization that unlinks providers through `update`. `IdentityProviderListQuery` size checks leave that returned stream and the true branch of `registerIDPLoginInvalidation` unverified.

RULING 6: STANDS — ISO/IEC/IEEE 29148 and Proportionality bar requirements this diff does not implement: the p99, linear-scaling, 50 ms, 90% query-drop, and Micrometer items, the `Feature.ORGANIZATION` binding, and the per-organization key, ordering, and null-config items leave the PRD unless each names a check in this repository that fails on this tree. FR-1 must state that a hit still resolves every cached id through `session.identityProviders().getById`, as the new loop does.

RULING 7: STANDS — ISO/IEC/IEEE 42010 leaves architecture rulings with this seat, so the draft must drop the embedded Chief Engineer verdict and the invented Chief Architect ship list and follow R1 and R2. R2 classifies a missing over-250 justification as backlog, and the `REALM_ONLY` bean path is outside the disabled-organization wrap that R1 places on `getForLogin`.

SUMMARY: The change is shippable only after `getForLogin` applies the full login predicate after wrap and reload, tests assert returned aliases and the eligibility invalidation paths, cleanup deletes the created providers, the shared predicate change is private or explicitly tested, and the PRD states only behaviour this diff implements.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Does the SPI contract for IdentityProviderStorageProvider.getForLogin require that returned identity provider streams strictly filter out disabled providers (including dynamically disabled organization-linked providers), or is caller-side filtering expected?
  RULING: IdentityProviderStorageProvider.getForLogin MUST yield only models that satisfy LoginFilter.getLoginPredicate() and isEnabled() after organization-aware wrapping and after a cache hit reloads the model by internal id, including a provider whose linked organization is disabled. Compliance: session.identityProviders().getForLogin(mode, orgId) with no UI bean on the stack MUST omit a wrapped provider whose isEnabled() is false and MUST include that provider when the wrapped model is enabled. — Login eligibility is the storage method's public contract (S-01 §2.3, S-02 §1.1), so the enabled check belongs on the stream getForLogin yields. Outcome-Wrapped Guards require that check on the returned model, because wrapping can change isEnabled after the query and after the cache stores only ids.
- R2 (asked by lead_pm, draft v1): Does S-02 §3 (250-line limit) require legacy Keycloak classes and test suites modified in PRs to include a top-of-file exception comment, or must they be refactored into smaller sub-modules immediately?
  RULING: A legacy source or test file this PR leaves over 250 lines MUST have a one-line top-of-file comment stating why it stays whole; split it in this PR only when the added code is its own reason to change and that same comment names the boundary. Compliance: head -n 1 shows the justification, or wc -l is ≤250; a missing comment is a God-File backlog item and does not block merge. — S-02 §3 makes 250 a review trigger, requires the justification for a deliberate exception, and treats a missing justification as a backlog smell rather than an automatic failure. Proportionality forbids expanding this login-cache change into a module split of cohesive Keycloak types.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091) is a clean, read-only checkout at commit df0739a636e66f34a7236ae14ce4209f6a200bcd. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.