# Council Tie-Break — Session 20261115021549-review-pr, Round 1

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

## Current Draft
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


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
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

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.