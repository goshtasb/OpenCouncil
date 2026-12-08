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
1. **The update check uses the wrong model, so cached login lists go stale when an organization is disabled.** `model/infinispan/src/main/java/org/keycloak/models/cache/infinispan/idp/InfinispanIdentityProviderStorageProvider.java:91-93` and `:403-412`
   - **What happens:** `update()` gets `original` from `getById()`. `getById()` returns the wrapper from `createOrganizationAwareIdentityProviderModel` (`:432-446`), and the wrapper's `isEnabled()` returns false whenever the linked organization is disabled. So an org-linked IDP in a disabled org always fails `getLoginPredicate()` as `original`.
   - **Why that matters:** The cached lists are filled from the JPA query (`JpaIdentityProviderStorageProvider.java:217-290`), which only reads the IDP's own `enabled`, `hideOnLogin` and `linkOnly` columns and the config. It never checks whether the organization is enabled. So that IDP is still in the cached `ORG_ONLY`/`ALL` lists.
   - **Concrete failure:** Organization `orga` is disabled. An admin updates its public IDP through `IdentityProviderResource.updateIdpFromRep` (`:191-197`, which builds an unwrapped model with `RepresentationToModel.toModel`). The admin sets `hideOnLogin=true`, or `linkOnly=true`, or removes `BROKER_PUBLIC`. Now `original` fails the predicate (wrapper says disabled) and `updated` fails it (hidden, link-only or not public). `:405` returns early and nothing is invalidated.
   - **Result:** When `orga` is enabled again, the cached ID list still holds the IDP. `OrganizationAwareIdentityProviderBean.java:79-82` only re-checks `isEnabled()`, so the IDP shows on the login page even though it is now hidden, link-only or private. The private case exposes a non-public org broker.
   - **Fix:** Evaluate the predicate on the stored model without the wrapper (`idpDelegate.getById(...)`, or the cached `CachedIdentityProvider.getIdentityProvider()`). Alternatively, invalidate whenever any `LoginFilter` field, `BROKER_PUBLIC` or `organizationId` differs between the two models.

=== S2 (blocking finding) ===
2. **No test covers the case above, or several other paths the change adds.** `testsuite/.../OrganizationCacheTest.java:368-535`
   - The test never disables an organization.
   - It never creates or removes an IDP that *is* available for login; `:111` (`registerIDPLoginInvalidation(storedIdp)`) and `:84` are only exercised with IDPs that are not available for login.
   - It never calls `getForLogin(ORG_ONLY, null)`, which is the only `ORG_ONLY` call production makes (`OrganizationAwareIdentityProviderBean.java:74`); the test only uses `ORG_ONLY` with `orgaId`.
   - It never exercises the `idp == null` fallback (`:246-250`), or the `isEnabled()` re-filter added in `OrganizationAwareIdentityProviderBean.java:75,80`.
   - Add tests for these, at least the disabled-organization update from item 1.

=== S3 (non-blocking finding) ===
1. **Changing the shared SPI predicate also changes behaviour outside the cache.** `server-spi/src/main/java/org/keycloak/models/IdentityProviderStorageProvider.java:254`
   - `getLoginPredicate()` is also used by `IdentityProviderBean.federatedProviderPredicate()` (`services/.../IdentityProviderBean.java:225-227`). That is the base bean used when organizations are disabled for the realm.
   - In that mode, a user's linked IDP that still has an `organizationId` but is not `BROKER_PUBLIC` is now filtered out of the federated-provider list. Before this change it was shown.
   - The commit message ("Add caching support…") does not mention this. Either confirm it is intended and document it, or keep a separate predicate for the cache.

=== S4 (non-blocking finding) ===
2. **The documentation was not updated for the new rule.**
   - The `LoginFilter` Javadoc (`IdentityProviderStorageProvider.java:216`) says it "contains all fields that are considered", but `BROKER_PUBLIC` and `organizationId` are not enum entries.
   - The `getForLogin` Javadoc (`:150-152`) still lists only enabled / not link-only / not hidden.

=== S5 (non-blocking finding) ===
3. **The test cleanups delete nothing.** `OrganizationCacheTest.java:381` and `:425` use `testRealm().identityProviders().get("alias")::remove`, which removes the literal alias `"alias"`. The 21 IDPs the test creates are never cleaned up. The same mistake already exists at `:303`. Use `get(idpRep.getAlias())`.

=== S6 (non-blocking finding) ===
4. **`remove()` now always hits the database.** `InfinispanIdentityProviderStorageProvider.java:100` calls `idpDelegate.getByAlias(alias)` on every remove. Before, it only did so when the alias key was invalid. You could reuse `cached.getIdentityProvider()` when it is present.

=== S7 (non-blocking finding) ===
5. **`isEnabled()` is re-checked inconsistently.** It was added at `OrganizationAwareIdentityProviderBean.java:75,80`, but not on the realm-only path (`:58-61`) or in `IdentityProviderBean.java:238`. That is harmless today because realm-only IDPs are never wrapped, but it relies on that staying true.

=== S8 (non-blocking finding) ===
6. **The test assumes things about the realm that it does not check.**
   - The absolute counts (5/5/10, then 6/5/11, then 5/6/11) assume the test realm has no other IDPs available for login.
   - `getAll().get(0)` assumes the order of organizations returned.

   I did not run the test, so I have not confirmed whether either assumption holds.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
