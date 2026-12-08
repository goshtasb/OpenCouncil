# Council Round 2 of at most 2 — Session 20261115021549-review-pr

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


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 & Chief Architect Ruling 1 (STANDS — Adopted)**: Narrowed the fix and updated Risk 1, FR-3, Test Plan, and Executive Summary item 1. In `InfinispanIdentityProviderStorageProvider.update(IdentityProviderModel)` (`InfinispanIdentityProviderStorageProvider.java:89-95`), `registerIDPLoginInvalidationOnUpdate` must compare the unwrapped stored model from `idpDelegate.getById(model.getInternalId())` (`JpaIdentityProviderStorageProvider.java:207-208`) against the incoming `model` (`IdentityProviderResource.java:191-197`, `JpaIdentityProviderStorageProvider.java:121`). Removed the suggestion to filter `isEnabled()` inside `getForLogin`, as `OrganizationAwareIdentityProviderBean.java:75,80` already filters wrapped models by `idp.isEnabled()`. Added the required disabled-organization test case to the Test Plan.
2. **Objection 2 & Chief Architect Ruling 2 (MEASURE — Verified & Adopted)**: Inspected `CacheManager.java:124-170`, `InfinispanIdentityProviderStorageProvider.java:196`, and `RealmCacheSession.java:1111`. `CacheManager.invalidateObject` (`:124-133`) calls `bumpVersion` (`:135-138`), storing `counter.next()` in `revisions`. In `addRevisioned` (`:144-187`), the guard `if (rev > startupRevision)` (`:165`) skips caching whenever the stored revision exceeds the second argument; passing `startupRevision` after `invalidateObject` would prevent caching any secondary search key. Passing `cache.getCurrentCounter()` at `InfinispanIdentityProviderStorageProvider.java:240` matches `InfinispanIdentityProviderStorageProvider.java:196` and `RealmCacheSession.java:1111`, while `rev.equals(object.getRevision())` (`:171`) and `rev > object.getRevision()` (`:175`) guard against concurrent writes. Deleted Risk 2, NFR-2, and Executive Summary item 2.
3. **Objection 3 & Chief Architect Ruling 3 (STANDS — Adopted)**: Restated FR-2 to reflect that `getForLogin` resolves cached internal IDs via `session.identityProviders().getById(id)` and returns organization-aware models without filtering disabled models inside `getForLogin` (`InfinispanIdentityProviderStorageProvider.java:214-255`), while `OrganizationAwareIdentityProviderBean.java:75,80` filters by `idp.isEnabled()`. Replaced the unmeasured SQL-count and latency figures in the North Star metric and NFR-1 with a testable cache-hit acceptance criterion using `RealmCacheSession` and `IdentityProviderListQuery`.
4. **Objection 4 & Chief Architect Ruling 4 (STANDS — Adopted)**: Scoped the cleanup fix strictly to the new lines in this diff (`OrganizationCacheTest.java:381,425`), leaving line `303` on `main` untouched. Updated the Test Plan to assert returned stream aliases on cold misses and warm hits (`InfinispanIdentityProviderStorageProvider.java:232-254`), test a second organization search key (`:234-241`), test login-eligible IDP `create` and `remove` invalidation (`:84,111`), and test disabling an organization before hiding its linked IDP. Removed the verified wrapper comment (`OrganizationAwareIdentityProviderBean.java:75,80`) from `Unverified Claims`.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
I will verify each objection against the cache provider, the login predicate, and the test before ruling.RULING 1: STANDS — Root-Cause Closures. `update()` compares a `getById` model wrapped by `createOrganizationAwareIdentityProviderModel` (organization-disabled `isEnabled()` is false) with an unwrapped `updated` model, so a `hideOnLogin`, `linkOnly`, or non-public change while the organization is disabled takes the both-false return and the hit path never reapplies `getLoginPredicate()`. Decide from `idpDelegate.getById(model.getInternalId())` against the incoming `updated` model, and add the disable-organization, hide, re-enable test; keep `getForLogin` free of an `isEnabled` filter, which this diff does not implement and which still leaves a hidden or non-public id in the cached set.

RULING 2: MEASURE — Read `CacheManager.invalidateObject`, `bumpVersion`, and `addRevisioned` (`CacheManager.java:124-170`) and the pre-existing `addRevisioned(..., cache.getCurrentCounter())` calls in this class (the list-query method immediately above `getForLogin`) and at `RealmCacheSession.java:1111`. If `bumpVersion` stores `counter.next()` and the guard skips the put when that revision is greater than the second argument, delete NFR-2, Risk 2, and Executive Summary item 2 and keep `getCurrentCounter()`; if the guard accepts a put only when the second argument is the session `startupRevision`, NFR-2 stands and `:240` must pass `startupRevision`.

RULING 3: STANDS — ISO/IEC/IEEE 29148 requirements quality and Evidence Over Rhetoric. `getForLogin` resolves cached ids through `getById` and does not filter disabled models (`OrganizationAwareIdentityProviderBean` does), and `OrganizationCacheTest.java:401-415` only asserts a cache entry after a cold miss, so FR-2, the unconditional 0-SQL and ≤1 ms p99 in NFR-1, and the North Star citation are not established by this change. Restate FR-2 as the cached-id behavior and replace NFR-1 with a second `getForLogin` that returns the expected aliases while the same `IdentityProviderListQuery` remains; drop the latency and SQL figures or name a harness in this repository that measures them.

RULING 4: STANDS — 02 Coding Practices §6 and Proportionality. The new cleanups register the literal `"alias"` (`OrganizationCacheTest.java:381` and `:425`), and `testCacheIDPForLogin` never asserts the returned stream, never uses a warm entry, never adds a second search key, and never creates or removes a login-eligible IDP. Adopt Test Plan items 2–3 and the disabled-organization test from objection 1, and correct only those new cleanups; line 303 is on `main` and stays out of this diff.

SUMMARY: Ship only after update invalidation uses the unwrapped stored IDP, FR-2 and NFR-1 match the code with a warm-hit test, and the new test fixes its own aliases and covers the missing paths, leaving `addRevisioned(..., cache.getCurrentCounter())` unchanged unless the CacheManager read in ruling 2 shows the guard requires `startupRevision`.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.pZ2DGC/h/projects/app-36ab3567/review-worktrees/1794708949014-14522) is a clean, read-only checkout at commit 3a5525a88fa15e88cbcc1caa8d20647a6cc286cc. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.