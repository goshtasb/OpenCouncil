## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `df0739a`).

### What the council found

1. **The `getLoginPredicate()` change in the SPI also changes the federated-identity path, and nothing tests or mentions it.** (`IdentityProviderStorageProvider.java:254`)  
   The new clause at `IdentityProviderStorageProvider.java:254` is inherited by `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:225-227`).
   _Chief Engineer, round 1_

2. **The test cleanup removes nothing, so about 20 IdPs leak into the rest of the class.** (`OrganizationCacheTest.java:381`)  
   `OrganizationCacheTest.java:381` and `:425` register `testRealm().identityProviders().get("alias")::remove`, which targets an IdP literally named "alias".
   _Chief Engineer, round 1_

3. **The storage layer breaks binding ruling R1: `getForLogin` returns disabled providers.** (`InfinispanIdentityProviderStorageProvider.java:218`)  
   `InfinispanIdentityProviderStorageProvider.java:218` and `:249` return `idpDelegate.getForLogin(...).map(this::createOrganizationAwareIdentityProviderModel)` without filtering.
   _Chief Engineer, round 1_

4. **The PRD describes required work as if it were already in the diff.** (`InfinispanIdentityProviderStorageProvider.java:218`)  
   The Risks section says "Mitigation: Per R1, `getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload". The code at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254` returns the streams without that filter. The Traceability table names `testDisabledOrgProviderOmittedWithoutBean`, `testInvalidationOnEligibleCreateRemoveUpdate` and `testFederatedIdentityWithDisabledOrgs`. Grepping `testsuite/` finds none of the three. "Unverified Claims: N/A" is therefore wrong as well. **Change:** reword the R1 filter as a MUST to be added in this PR, mark each Traceability test as "to be added", and list the two missing items under Unverified Claims until they exist.
   _Chief Engineer, round 2_

5. **The North Star metric has no measurement.** (`InfinispanIdentityProviderStorageProvider.java:233-240`)  
   "0 delegate database list queries executed on cache hits" is not checked anywhere in the Test Plan. The `RunOnServer` checks only assert that an `IdentityProviderListQuery` exists and how many IDs it holds. They cannot tell a cache hit from the `cached == null` branch (`InfinispanIdentityProviderStorageProvider.java:233-240`), which queries the delegate again and also leaves an entry behind. Ruling 6 applies. **Change:** restate the metric so a test can check it. For example: on a second `getForLogin(mode, orgId)` call with the same arguments, the cached `IdentityProviderListQuery` has the same `getRevision()` (`AbstractRevisioned.java:28`) and the same ID set. Otherwise drop the metric.
   _Chief Engineer, round 2_

### Every round

<details>
<summary>Chief Engineer, round 1: RETHINK</summary>

```markdown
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
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections
1. **Disabled Providers Leaked by Storage Layer**: Adopted per Ruling 1 and R1. [InfinispanIdentityProviderStorageProvider.java#L218,249,254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L218) must filter all returned streams with `LoginFilter.getLoginPredicate()` post-wrap and post-reload. Withdrew draft v1's org invalidation hook.
2. **Stale Cache on Inactive Provider Updates**: Adopted per Ruling 2. Post-reload predicate filtering guarantees hidden or link-only providers are omitted even if updated while their organization was disabled. Added disable → update `hideOnLogin=true` → re-enable test sequence.
3. **SPI Login Predicate Impact on Federated Identities**: Adopted per Ruling 3. Documented that [IdentityProviderStorageProvider.java#L254](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java#L254) restricts federated identities via [IdentityProviderBean.java#L226](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/services/src/main/java/org/keycloak/forms/login/freemarker/model/IdentityProviderBean.java#L226) when orgs are disabled; pinned by a required test.
4. **Defective Test Cleanup Leaking Providers**: Adopted per Ruling 4. [OrganizationCacheTest.java#L381,425](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/testsuite/integration-arquillian/tests/base/src/test/java/org/keycloak/testsuite/organization/cache/OrganizationCacheTest.java#L381) and line 303 must call `idpRep.getAlias()::remove` instead of literal `"alias"`.
5. **Gaps in Invalidation & Return Stream Coverage**: Adopted per Ruling 5. Added assertions on returned stream aliases, coverage for login-eligible IdP creation/removal invalidation ([InfinispanIdentityProviderStorageProvider.java#L384-L388](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.OMAEIV/h/projects/app-ba1aae5d/review-worktrees/1794768017460-19091/model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java#L384-L388)), and organization deletion unlinking.
6. **Invented Scope, Unsupported Metrics & Refuted Defects**: Adopted per Ruling 6. Dropped unmeasurable NFRs, Micrometer metrics, multi-org thrash, ordering, null-config NPE, per-org cache key scope, and `Feature.ORGANIZATION` coupling. Revised FR-1 to state cache hits resolve IDs via `session.identityProviders().getById`.
7. **Invented Verdicts & Standards Scope**: Adopted per Ruling 7. Removed simulated verdicts for other seats. Dropped claim that `REALM_ONLY` is unprotected. Treated >250 lines as S-02 §3 backlog per R2.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

I checked these claims against the code and they hold: the SPI default `getForLogin` already requires `BROKER_PUBLIC=true` for every organization-linked result (`server-spi/.../IdentityProviderStorageProvider.java:180`). That means applying the full `getLoginPredicate()` after reload (R1) cannot drop a provider the uncached path would have returned. The three unfiltered return points are at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254`, matching the draft's cited lines. Deleting an organization reaches the cache provider's `update` through `JpaOrganizationProvider.java:141` → `:371`. That call clears `organizationId` and `BROKER_PUBLIC`, so `registerIDPLoginInvalidationOnUpdate` (`:403`) invalidates the cache when the original provider was login-eligible. The cleanup lines 303, 381 and 425 all register `get("alias")` (grep confirmed). File lengths are 447 and 536 lines, as stated.

1. **Draft v2 adds a rule that R1 does not contain.** The draft puts "UI beans MUST NOT filter storage results" inside its restatement of R1 (Key Assumptions), adds "Callers must not defensively filter disabled providers" (Invariants), and reads 03 §5 as banning "defensive UI workaround" comments. The binding R1 text only constrains what `getForLogin` returns; it says nothing about callers. If this were built as written, it would require removing the bean re-checks at `OrganizationAwareIdentityProviderBean.java:75` and `:80`. Worse, the bean's `organization.getIdentityProviders()` path at `:66-68` never calls `getForLogin`, so its `isEnabled`/`BROKER_PUBLIC` filter is the only guard that path has. A "callers must not filter" invariant would remove it. **Change:** delete those three statements. State instead that once R1 is in, the re-checks at `:75`/`:80` are redundant but harmless (optional to remove), and that `:66-68` must keep its filter.

2. **The PRD describes required work as if it were already in the diff.** The Risks section says "Mitigation: Per R1, `getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload". The code at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254` returns the streams without that filter. The Traceability table names `testDisabledOrgProviderOmittedWithoutBean`, `testInvalidationOnEligibleCreateRemoveUpdate` and `testFederatedIdentityWithDisabledOrgs`. Grepping `testsuite/` finds none of the three. "Unverified Claims: N/A" is therefore wrong as well. **Change:** reword the R1 filter as a MUST to be added in this PR, mark each Traceability test as "to be added", and list the two missing items under Unverified Claims until they exist.

3. **The North Star metric has no measurement.** "0 delegate database list queries executed on cache hits" is not checked anywhere in the Test Plan. The `RunOnServer` checks only assert that an `IdentityProviderListQuery` exists and how many IDs it holds. They cannot tell a cache hit from the `cached == null` branch (`InfinispanIdentityProviderStorageProvider.java:233-240`), which queries the delegate again and also leaves an entry behind. Ruling 6 applies. **Change:** restate the metric so a test can check it. For example: on a second `getForLogin(mode, orgId)` call with the same arguments, the cached `IdentityProviderListQuery` has the same `getRevision()` (`AbstractRevisioned.java:28`) and the same ID set. Otherwise drop the metric.

4. **The FR-4 test cannot run where the draft puts it.** FR-4 needs a realm with organizations disabled. `OrganizationCacheTest` extends `AbstractOrganizationTest`, which turns organizations on (`AbstractOrganizationTest.java:98`). A test of the federated-identity bean would also need a login flow with a linked identity. **Change:** pin the predicate change from Ruling 3 with a unit test in `server-spi/src/test/java/org/keycloak/models/`; that directory exists (`OtpPolicyTest.java`). The test checks `getLoginPredicate()` on three models: org-linked without `BROKER_PUBLIC` → false, org-linked with `BROKER_PUBLIC=true` → true, no organization → true. If an end-to-end check is also wanted, it must go in a test class whose realm has organizations disabled. Update the Traceability table to match.

Notes (not objections):
- The claims "Reliability: … ensuring consistency during concurrent cluster invalidations" and "Security: private organization IdPs protected against unauthorized discovery" have no test in the plan. Either remove them or tie them to the alias assertions required by Ruling 5.
- How the "0 leaked IdP records" guardrail is measured should be stated, e.g. after cleanup, `testRealm().identityProviders().findAll()` contains none of the `idp-alias-*` aliases.

Not checked:
- I compiled nothing and ran no tests (Maven, Arquillian, linters); this checkout is read-only and the session was in plan mode.
- I did not review the cross-node behaviour of the `IdentityProviderListQuery` / `RealmCacheManager` revision logic.
- I did not trace every other caller of `getLoginPredicate()` outside `services/`.
- I did not check git history beyond the two commits.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115184017-review-pr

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
OPEN OBJECTIONS: 4

I checked these claims against the code and they hold: the SPI default `getForLogin` already requires `BROKER_PUBLIC=true` for every organization-linked result (`server-spi/.../IdentityProviderStorageProvider.java:180`). That means applying the full `getLoginPredicate()` after reload (R1) cannot drop a provider the uncached path would have returned. The three unfiltered return points are at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254`, matching the draft's cited lines. Deleting an organization reaches the cache provider's `update` through `JpaOrganizationProvider.java:141` → `:371`. That call clears `organizationId` and `BROKER_PUBLIC`, so `registerIDPLoginInvalidationOnUpdate` (`:403`) invalidates the cache when the original provider was login-eligible. The cleanup lines 303, 381 and 425 all register `get("alias")` (grep confirmed). File lengths are 447 and 536 lines, as stated.

1. **Draft v2 adds a rule that R1 does not contain.** The draft puts "UI beans MUST NOT filter storage results" inside its restatement of R1 (Key Assumptions), adds "Callers must not defensively filter disabled providers" (Invariants), and reads 03 §5 as banning "defensive UI workaround" comments. The binding R1 text only constrains what `getForLogin` returns; it says nothing about callers. If this were built as written, it would require removing the bean re-checks at `OrganizationAwareIdentityProviderBean.java:75` and `:80`. Worse, the bean's `organization.getIdentityProviders()` path at `:66-68` never calls `getForLogin`, so its `isEnabled`/`BROKER_PUBLIC` filter is the only guard that path has. A "callers must not filter" invariant would remove it. **Change:** delete those three statements. State instead that once R1 is in, the re-checks at `:75`/`:80` are redundant but harmless (optional to remove), and that `:66-68` must keep its filter.

2. **The PRD describes required work as if it were already in the diff.** The Risks section says "Mitigation: Per R1, `getForLogin` applies `LoginFilter.getLoginPredicate()` post-wrap and post-reload". The code at `InfinispanIdentityProviderStorageProvider.java:218`, `:249` and `:254` returns the streams without that filter. The Traceability table names `testDisabledOrgProviderOmittedWithoutBean`, `testInvalidationOnEligibleCreateRemoveUpdate` and `testFederatedIdentityWithDisabledOrgs`. Grepping `testsuite/` finds none of the three. "Unverified Claims: N/A" is therefore wrong as well. **Change:** reword the R1 filter as a MUST to be added in this PR, mark each Traceability test as "to be added", and list the two missing items under Unverified Claims until they exist.

3. **The North Star metric has no measurement.** "0 delegate database list queries executed on cache hits" is not checked anywhere in the Test Plan. The `RunOnServer` checks only assert that an `IdentityProviderListQuery` exists and how many IDs it holds. They cannot tell a cache hit from the `cached == null` branch (`InfinispanIdentityProviderStorageProvider.java:233-240`), which queries the delegate again and also leaves an entry behind. Ruling 6 applies. **Change:** restate the metric so a test can check it. For example: on a second `getForLogin(mode, orgId)` call with the same arguments, the cached `IdentityProviderListQuery` has the same `getRevision()` (`AbstractRevisioned.java:28`) and the same ID set. Otherwise drop the metric.

4. **The FR-4 test cannot run where the draft puts it.** FR-4 needs a realm with organizations disabled. `OrganizationCacheTest` extends `AbstractOrganizationTest`, which turns organizations on (`AbstractOrganizationTest.java:98`). A test of the federated-identity bean would also need a login flow with a linked identity. **Change:** pin the predicate change from Ruling 3 with a unit test in `server-spi/src/test/java/org/keycloak/models/`; that directory exists (`OtpPolicyTest.java`). The test checks `getLoginPredicate()` on three models: org-linked without `BROKER_PUBLIC` → false, org-linked with `BROKER_PUBLIC=true` → true, no organization → true. If an end-to-end check is also wanted, it must go in a test class whose realm has organizations disabled. Update the Traceability table to match.

Notes (not objections):
- The claims "Reliability: … ensuring consistency during concurrent cluster invalidations" and "Security: private organization IdPs protected against unauthorized discovery" have no test in the plan. Either remove them or tie them to the alias assertions required by Ruling 5.
- How the "0 leaked IdP records" guardrail is measured should be stated, e.g. after cleanup, `testRealm().identityProviders().findAll()` contains none of the `idp-alias-*` aliases.

Not checked:
- I compiled nothing and ran no tests (Maven, Arquillian, linters); this checkout is read-only and the session was in plan mode.
- I did not review the cross-node behaviour of the `IdentityProviderListQuery` / `RealmCacheManager` revision logic.
- I did not trace every other caller of `getLoginPredicate()` outside `services/`.
- I did not check git history beyond the two commits.

## Last draft (plan-v2, not approved)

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

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The getLoginPredicate() change in the SPI also changes the federated-identity path, and nothing tests or mentions it" (IdentityProviderStorageProvider.java:254). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
