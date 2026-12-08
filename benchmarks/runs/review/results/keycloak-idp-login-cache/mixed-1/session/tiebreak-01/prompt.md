# Council Tie-Break — Session 20261115184017-review-pr, Round 1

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


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: RETHINK
OPEN OBJECTIONS: 7

The diff is at `df0739a6` and I read it against base `7a0253a5`. I did not run any tests (see "Not checked").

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

3. **The `getLoginPredicate()` change in the SPI also changes the federated-identity path, and nothing tests or mentions it.**
   - **Evidence:**
     - The new clause at `IdentityProviderStorageProvider.java:254` is inherited by `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:225-227`).
     - `getFederatedIdentityProviders` uses that predicate (`:210-212`) for users who already have linked identities.
     - The base bean is used when organizations are off for the realm (`:195`, `organizationsDisabled`). In that mode, a linked IdP that still has an `organizationId` but no `BROKER_PUBLIC` was shown before this diff. It is now filtered out.
     - The org-aware subclass already ANDs its own organization filter, so it is not affected.
   - **Change:** Either keep the cache's eligibility check private to the Infinispan provider, or accept the new behaviour. If it is accepted, the PRD must state it and a test must pin it.

4. **The test cleanup removes nothing, so about 20 IdPs leak into the rest of the class.**
   - **Evidence:**
     - `OrganizationCacheTest.java:381` and `:425` register `testRealm().identityProviders().get("alias")::remove`, which targets an IdP literally named "alias".
     - `TestCleanup.java:69` swallows the resulting exception (`// ignore`), so the failure is silent.
     - The test realm is not re-imported per method (`AbstractKeycloakTest.java:271` returns `false`), so the leak is real.
     - Under JUnit 4.13.2's default order (computed from method-name hashes), `testCacheIDPForLogin` runs before `testCacheIDPByOrg` and `testMembersCount`.
     - The same bug already existed at `:303`.
   - **Change:** Use `idpRep.getAlias()` or the loop alias at `:381` and `:425`, and also at `:303`.
   - **Correction:** The Lead cites lines 380 and 428. The correct lines are 381 and 425.

5. **The test does not exercise half of the invalidation logic, and never checks what `getForLogin` actually returns.**
   - **Gaps:**
     - `registerIDPLoginInvalidation` has a true branch (`:384-388`) for creating or removing a provider that is login-eligible. No test covers it: step 1 at `:415-428` only covers providers that are not eligible.
     - Deleting an organization unlinks its IdPs through `update` (`JpaOrganizationProvider.java:141,368-371`). That path is untested.
     - Every assertion inspects the internal `IdentityProviderListQuery` sets. No assertion looks at the returned stream, so a cache hit returning wrong or disabled models would still pass.
   - **Change:** Add assertions on the aliases returned by `getForLogin` for each mode. Add cases for creating a login-eligible IdP, removing one, and deleting an organization. Add the tests from objections 1 and 2.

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

7. **The draft writes verdicts for other seats.**
   - "Chief Engineer: REJECTED" and "Chief Architect Binding Ruling: DO NOT SHIP" are invented positions, and the Architect ruling list does not match R1/R2.
   - **Change:** Remove both sections. The Lead's document must not record other seats' decisions. Separately, item 3 claims the `REALM_ONLY` path at `:58` is "unprotected". It is not: realm-only IdPs have no organization, so the wrapper's `isEnabled()` equals the raw value (`:439-444`).

**Notes (not objections):**
- Under R2, the two files over 250 lines (447 and 536 lines) are a backlog item, not a merge blocker.
- One `IdentityProviderListQuery` per realm and mode collects one entry per organization searched. That grows without bound across many organizations.
- `remove()` now always reads from the database at `:100`.
- Already in base (not added by this diff): JPA `update` saves `identityProvider.isEnabled()` (`JpaIdentityProviderStorageProvider.java:121`). When `JpaOrganizationProvider` passes a wrapped model (`:341-342`, `:368-371`) for a disabled organization, that could save `enabled=false`.

Not checked:
- **Tests and build:** I did not run `OrganizationCacheTest` or any Arquillian or broker login tests, the build, checkstyle, or any static analysis.
- **Cluster behaviour:** I did not check cross-node behaviour of `invalidateObject` versus `registerInvalidation`.
- **Earlier tests:** I did not check whether tests that run earlier in the class fill the login cache, which would break the "caches don't exist yet" precondition at `:392-397`.
- **Other `IdentityProviderStorageProvider` implementations:** I did not check any beyond JPA and Infinispan.
- **Other admin and import paths:** I did not check partial import or realm import paths that call `create`/`update` with wrapped models.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Does the SPI contract for IdentityProviderStorageProvider.getForLogin require that returned identity provider streams strictly filter out disabled providers (including dynamically disabled organization-linked providers), or is caller-side filtering expected?
  RULING: IdentityProviderStorageProvider.getForLogin MUST yield only models that satisfy LoginFilter.getLoginPredicate() and isEnabled() after organization-aware wrapping and after a cache hit reloads the model by internal id, including a provider whose linked organization is disabled. Compliance: session.identityProviders().getForLogin(mode, orgId) with no UI bean on the stack MUST omit a wrapped provider whose isEnabled() is false and MUST include that provider when the wrapped model is enabled. — Login eligibility is the storage method's public contract (S-01 §2.3, S-02 §1.1), so the enabled check belongs on the stream getForLogin yields. Outcome-Wrapped Guards require that check on the returned model, because wrapping can change isEnabled after the query and after the cache stores only ids.
- R2 (asked by lead_pm, draft v1): Does S-02 §3 (250-line limit) require legacy Keycloak classes and test suites modified in PRs to include a top-of-file exception comment, or must they be refactored into smaller sub-modules immediately?
  RULING: A legacy source or test file this PR leaves over 250 lines MUST have a one-line top-of-file comment stating why it stays whole; split it in this PR only when the added code is its own reason to change and that same comment names the boundary. Compliance: head -n 1 shows the justification, or wc -l is ≤250; a missing comment is a God-File backlog item and does not block merge. — S-02 §3 makes 250 a review trigger, requires the justification for a deliberate exception, and treats a missing justification as a backlog smell rather than an automatic failure. Proportionality forbids expanding this login-cache change into a module split of cohesive Keycloak types.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.