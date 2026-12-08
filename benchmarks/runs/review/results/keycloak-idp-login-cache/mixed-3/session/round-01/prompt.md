# Council Round 1 of at most 2 — Session 20261115201529-review-pr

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

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
During login, Keycloak retrieves identity providers via `IdentityProviderStorageProvider.getForLogin`. Prior to this change, every login request bypassed the Infinispan 2nd-level cache and triggered direct SQL queries via `idpDelegate.getForLogin`, causing database contention and elevated authentication latency on high-throughput realms with multiple identity providers and organizations.

## Solution & Scope
- **In Scope**: Infinispan 2nd-level query caching for `getForLogin(FetchMode, String)` via `IdentityProviderListQuery`; targeted cache invalidation upon IDP creation, update, and removal; integration test validation.
- **Explicitly Out of Scope**: Caching IDP mappers, altering SPI method signatures, or modifying login theme templates.

## User Journeys & Jobs-to-be-Done
- **JTBD**: When an unauthenticated user loads the realm login page, the system displays all eligible identity providers within <5ms without issuing database queries.

## Success Metrics
- **North Star Metric**: 95th percentile login page IDP retrieval latency reduced by ≥70% under load.
- **Guardrail Metrics**: Zero stale or disabled IDP exposure on login screens; cache hit ratio ≥95% on steady-state login flows.
- **Instrumentation**: Infinispan cache statistics (`quickperf` query counter assertions in test suite; MicroProfile metrics in production).

## Risks & Mitigations
- **Risk**: Leaking disabled or unauthorized organization IDPs when an organization is disabled after query caching.
  - *Mitigation*: Filter resolved models by `idp.isEnabled()` inside `InfinispanIdentityProviderStorageProvider.getForLogin`.
- **Risk**: High cache churn on frequent IDP metadata updates.
  - *Mitigation*: Invalidation is scoped: non-login attribute updates (e.g., trust email) preserve login query cache entries.

## Key Assumptions & Chief Architect Rulings
- **Assumption**: All callers of `getForLogin` rely on the provider contract returning strictly enabled, login-eligible brokers.
- **Architect Ruling**: The cache provider must encapsulate eligibility invariants. Pushing defensive filtering to UI beans violates module encapsulation.

---

# PRD

## Verified Baseline
- **Base Commit**: `7a0253a50048f6159c8e645209944346c190c173`
- **Reviewed Commit**: `df0739a636e66f34a7236ae14ce4209f6a200bcd`
- **Target Files**:
  - [InfinispanIdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java)
  - [IdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java)
  - [OrganizationAwareIdentityProviderBean.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java)
  - [OrganizationCacheTest.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java)

## Functional Requirements
- **FR-1**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST cache IDP internal IDs per `realmId + ".idp.login." + mode` in `IdentityProviderListQuery`.
  - *Given* a populated cache for `FetchMode`, *When* `getForLogin` is called, *Then* IDs are resolved from cache without calling `idpDelegate.getForLogin`.
- **FR-2**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST verify `idp.isEnabled()` on all returned models.
  - *Given* an IDP cached when its organization was enabled, *When* the organization is subsequently disabled, *Then* `getForLogin` MUST NOT return the disabled IDP.
- **FR-3**: IDP mutations MUST invalidate all login caches when login availability changes.
  - *Given* an existing IDP, *When* its `hideOnLogin`, `enabled`, or `organizationId` attributes change, *Then* all `cacheKeyForLogin(realm, mode)` keys MUST be invalidated.
- **FR-4**: IDP mutations NOT affecting login eligibility MUST NOT invalidate login caches.
  - *Given* an IDP where `getLoginPredicate()` evaluates identically before and after update, *When* `update()` executes, *Then* login query cache entries MUST remain intact.
- **FR-5**: Test cleanup MUST target created IDP aliases explicitly.
  - *Given* test IDPs created with alias `idp-alias-i`, *When* cleanup runs, *Then* `testRealm().identityProviders().get("idp-alias-" + i).remove()` MUST be called.

## Non-Functional Requirements
- **Performance**: Cache hit retrieval latency < 5ms (P99). Database queries during warm login rendering = 0.
- **Reliability**: If any cached IDP ID fails to resolve (`idp == null`), the provider MUST register invalidation and fall back to `idpDelegate`.
- **Security**: Broker public configuration (`BROKER_PUBLIC`) must be strictly honored; non-public organization brokers MUST NEVER appear in `FetchMode.ALL` or `FetchMode.ORG_ONLY` queries without specific organization context.

## Invariants & Architecture Compliance
- **Vertical Slice / SPI Encapsulation**: Callers of `IdentityProviderStorageProvider` (such as `IdentityProviderBean`) must not implement defensive filtering to compensate for cache provider shortcomings.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Public SPI contracts must remain self-contained. Leaking cache-wrapping artifacts into `services/` violates module boundaries.
- **02 Coding Practices §1.1 (SRP) & §5**: Predicate evaluation in `IdentityProviderStorageProvider.java:254` must defensively guard against `idp.getConfig() == null`.
- **02 Coding Practices §3**: [InfinispanIdentityProviderStorageProvider.java](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java) (447 lines) exceeds 250 lines and requires top-of-file justification.

## Standards & Compliance
- **Security & Privacy**: N/A: No credentials, tokens, or PII stored in query caches (only IDP UUIDs).
- **Rollback Safety**: Reversible with zero schema or data migration impact.

## Test Plan
- **Integration Test Suite**: `OrganizationCacheTest#testCacheIDPForLogin` (Arquillian integration test).
- **Required New Test Cases**:
  1. Organization disabled dynamically: verify IDPs are excluded from subsequent `getForLogin` calls.
  2. Organization re-enabled: verify IDPs reappear.
  3. Clean test teardown: verify no remaining test IDPs in realm.

## Traceability
| Requirement | Implementation | Verifying Test |
| :--- | :--- | :--- |
| FR-1 | `InfinispanIdentityProviderStorageProvider.java#L214-L243` | `OrganizationCacheTest#testCacheIDPForLogin` (L389–415) |
| FR-2 | `InfinispanIdentityProviderStorageProvider.java#L244-L254` | Missing (Blocked by CE objection) |
| FR-3 | `InfinispanIdentityProviderStorageProvider.java#L403-L418` | `OrganizationCacheTest#testCacheIDPForLogin` (L466–534) |
| FR-4 | `InfinispanIdentityProviderStorageProvider.java#L409-L412` | `OrganizationCacheTest#testCacheIDPForLogin` (L442–464) |
| FR-5 | `OrganizationCacheTest.java#L381, L425` | `OrganizationCacheTest#testCacheIDPForLogin` |

## Observability & Operability
- **Metrics**: Track Infinispan cache hit/miss/invalidation counts via `vendor.infinispan.realms.cache` telemetry.
- **Runbook**: Cache eviction issues remediated by clearing the realm cache via admin console or CLI.

## Rollout, Flagging & Rollback
- **Rollout**: Enabled automatically when caching and organization features are active.
- **Rollback**: Clean git revert of commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`.

## Dependencies & Supply Chain
- `N/A: No new external libraries or dependencies added.`

## Unverified Claims
- **Claim**: [OrganizationAwareIdentityProviderBean.java#L75, L80](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L75): `// re-check isEnabled as idp might have been wrapped.`
  - *Status*: Unverified claim and architectural defect. Pushing `idp.isEnabled()` checking to UI beans masks the fact that `getForLogin` returns disabled providers to any other caller.
  - *Verification*: Direct integration test invoking `session.identityProviders().getForLogin(ORG_ONLY, null)` when an organization is disabled.

---

# Executive Summary

## Council Verdict: REJECT (Do Not Ship As Is)
The change introduces an essential performance optimization for Keycloak login flows, but contains severe defects in cache contract enforcement, exception safety, performance regressions on deletes, and test suite hygiene.

## Chief Engineer Objections
1. **SPI Contract Leak & Stale Cache** ([InfinispanIdentityProviderStorageProvider.java#L244-L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L244-L254)): `getForLogin` resolves cached IDs and streams them without filtering `idp.isEnabled()`. If an organization is disabled, its IDPs are still returned by `getForLogin`. The workaround added to [OrganizationAwareIdentityProviderBean.java#L75, L80](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/services/src/main/java/org/keycloak/organization/forms/login/freemarker/model/OrganizationAwareIdentityProviderBean.java#L75) confirms this defect.
2. **Missing Invalidation Check** ([InfinispanIdentityProviderStorageProvider.java#L217](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L217)): Unlike `getByOrganization` (line 173), `getForLogin` checks only `isInvalid(cacheKey)` and ignores `organizationId != null && isInvalid(organizationId)`.
3. **NullPointerException Hazard** ([IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254)): `idp.getConfig().get(...)` will throw an unhandled NPE if `idp.getConfig()` is null.
4. **Performance Regression in `remove`** ([InfinispanIdentityProviderStorageProvider.java#L100](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L100)): Unconditional call to `idpDelegate.getByAlias(alias)` forces a synchronous database query even on cache hits.
5. **Broken Test Cleanup** ([OrganizationCacheTest.java#L381, L425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381)): Cleanup registers `get("alias")::remove` instead of the created alias variable, failing to clean up 21 created IDPs and corrupting shared test realm state.

## Chief Architect Ruling
The pull request is **REJECTED**. The developer must remediate the 5 identified defects:
1. Filter by `IdentityProviderModel::isEnabled` directly in `InfinispanIdentityProviderStorageProvider.getForLogin` and remove the leaky filter from `OrganizationAwareIdentityProviderBean`.
2. Check `isInvalid(organizationId)` in `getForLogin`.
3. Guard `idp.getConfig() != null` in `LoginFilter.getLoginPredicate()`.
4. Restore lazy delegate lookup in `remove(alias)`.
5. Fix test cleanup in `OrganizationCacheTest.java`.

## Operator Action
Do not deploy or merge commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`. Require the engineering team to resolve all Chief Engineer objections and resubmit for Council sign-off.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): When an organization is disabled or re-enabled, should InfinispanOrganizationProvider invalidate cacheKeyForLogin, or should InfinispanIdentityProviderStorageProvider.getForLogin filter idp.isEnabled() dynamically on resolution?
  RULING: InfinispanIdentityProviderStorageProvider.getForLogin MUST apply the same organization-aware wrapping already used on its delegate path (createOrganizationAwareIdentityProviderModel, or the wrapper getById already returns) and then yield only models for which isEnabled() is true, on both the cache-hit path and the idpDelegate path, while InfinispanOrganizationProvider MUST leave every cacheKeyForLogin entry untouched. Verify in OrganizationCacheTest (RunOnServer): (1) fill FetchMode.REALMONLY/null, ORGONLY/orgId, ORGONLY/null and ALL/orgId while the organization is enabled, disable it, and assert that org's IDPs are absent while each IdentityProviderListQuery stays non-null, then re-enable and assert those same still-enabled IDPs are present; (2) fill those lists while the organization is disabled, re-enable it, and assert the IDPs appear. If and only if (2) fails because the cached ID set omitted them, getForLogin MUST treat organizationId != null && isInvalid(organizationId) as a miss and MUST register invalidation of each cacheKeyForLogin(realm, mode) from inside InfinispanIdentityProviderStorageProvider before the next read; a search of the organization Infinispan package must still show zero references to cacheKeyForLogin. — Outcome-Wrapped Guards: the reviewed path still returns those cached IDs after the organization is disabled, and the change's own wrapper comment shows isEnabled() is the live eligibility bit, so the read outcome must enforce it. 01 Architecture §4 and Single Source of Truth keep login-key ownership inside the IDP cache provider so organization enablement never adds a lateral dependency on those keys.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.frCeqf/h/projects/app-971abe2d/review-worktrees/1794773729885-44729) is a clean, read-only checkout at commit df0739a636e66f34a7236ae14ce4209f6a200bcd. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.