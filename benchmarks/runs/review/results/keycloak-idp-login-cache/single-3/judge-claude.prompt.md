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
=== S1 (blocking finding) ===
1. **`model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java:91-93` and `:405`: the update invalidation can be wrongly skipped, which leaves the login cache stale.**
   - **Cause:** `update()` gets `original` from `getById()` (line 91). `getById()` returns the object built by `createOrganizationAwareIdentityProviderModel` (line 432). That object's `isEnabled()` returns `false` whenever the linked organization is disabled. `registerIDPLoginInvalidationOnUpdate` then treats that IDP as "not a login IDP". But the cached ID list is built from `idpDelegate.getForLogin(...)` (lines 229, 238), which reads the stored `enabled` column and does not check whether the org is enabled. So the IDP is in the cache.
   - **Failure sequence:**
     1. Org O is disabled. Its IDP X is enabled, public and visible, and X's ID sits in the `ORG_ONLY`/`ALL` login caches.
     2. An admin sets `hideOnLogin=true` on X, or `linkOnly=true`, or removes `BROKER_PUBLIC`.
     3. The predicate is false for both `original` (because of the wrapper) and `updated`, so the early return at line 405 fires and nothing is invalidated.
     4. O is re-enabled. Organization updates don't touch the login keys.
     5. `OrganizationAwareIdentityProviderBean.java:75,80` re-checks only `isEnabled()`, not hide-on-login, link-only or public. So X shows on the login page even though it is hidden, link-only or private.
   - **Fix:** compare against the stored model, not the wrapper (for example `idpDelegate.getById(...)`, or the raw `CachedIdentityProvider` model). The simpler alternative is to always invalidate when `original` is linked to an org.
   - **Test:** add one for this scenario. `OrganizationCacheTest` never disables an org.

=== S2 (non-blocking finding) ===
1. **`OrganizationCacheTest.java:381` and `:425`:** `getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove)` registers removal of an IDP literally named `"alias"`, not `"idp-alias-" + i` / `"idp-alias-20"`. None of the 21 IDPs this test creates get cleaned up. `TestCleanup.java:69` catches the exception, so nothing reports it. The same mistake already exists at line 303.

=== S3 (non-blocking finding) ===
2. **`OrganizationCacheTest.java:368-535`:** most of the new invalidation code has no test:
   - removing an IDP that is available for login (`remove()` → `registerIDPLoginInvalidation`, line 111);
   - unlinking an IDP from an org (`JpaOrganizationProvider.removeIdentityProvider`, which clears `BROKER_PUBLIC`);
   - deleting an org;
   - disabling/enabling an org;
   - a non-public org IDP;
   - two different `organizationId` search keys sharing one cache entry (lines 233-240).

   The test also only checks the sizes of the cached ID sets. It never checks what `getForLogin` returns, and never checks the `isEnabled()` re-filter added in `OrganizationAwareIdentityProviderBean`.

=== S4 (non-blocking finding) ===
3. **`server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java:254`:** adding the org/`BROKER_PUBLIC` clause to `getLoginPredicate()` also changes `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:226`). That predicate filters a user's linked federated identities. With the base bean (organizations feature or realm orgs disabled), a linked IDP that belongs to an org but is not public is now filtered out, where before it was shown. The diff doesn't mention or test this. The org-aware subclass (`OrganizationAwareIdentityProviderBean.java:86-97`) already applied an equivalent filter, so it is not affected.

=== S5 (non-blocking finding) ===
4. **`InfinispanIdentityProviderStorageProvider.java:100`:** `remove()` now always calls `idpDelegate.getByAlias(alias)`, so every delete costs an extra DB read even when the IDP is in the cache. The cached model at line 105 could be reused for the login check.

=== S6 (non-blocking finding) ===
5. **`InfinispanIdentityProviderStorageProvider.java:116-120`:** `removeAll()` doesn't invalidate the login keys. The comment says it is only called on realm deletion. In this repo that holds: the only caller I found is `JpaRealmProvider.java:207`. But nothing prevents a future caller from leaving the login lists stale.

=== S7 (non-blocking finding) ===
6. **`OrganizationCacheTest.java:385`:** `getAll().get(0)` picks whichever org the server lists first (orga or orgb). The asserted counts don't depend on which one it is, but the test isn't deterministic.

I only read the code. I did not compile it or run the test suite.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
