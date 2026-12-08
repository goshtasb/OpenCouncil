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