=== S1 (blocking finding) ===
1. **Stale login cache when an IdP's org is disabled.** `model/infinispan/.../InfinispanIdentityProviderStorageProvider.java:91-93` and `:403-412`
   - **What's wrong:** `update()` gets the "original" IdP from `getById()`. That returns the wrapper built by `createOrganizationAwareIdentityProviderModel` (`:432-446`), whose `isEnabled()` returns false when the linked organization is disabled, or when organizations are turned off for the realm. `getLoginPredicate()` then treats the original as not a login IdP, even though the stored row is still enabled. The DB query behind the cached ID list (default `getForLogin`, `IdentityProviderStorageProvider.java:165-184`) does not check org state, so that IdP's ID is still in the `ORG_ONLY`/`ALL` login caches.
   - **How it breaks:** The org is disabled. An admin updates the IdP with `hideOnLogin=true`, `linkOnly=true`, or `BROKER_PUBLIC=false` (admin path: `IdentityProviderResource.java:191-197`, which passes a raw model from `RepresentationToModel.toModel`). Both predicate checks return false, so `:405` returns early and nothing is invalidated. Re-enabling the org doesn't clear these keys either: `InfinispanOrganizationProvider.registerOrganizationInvalidation` (`:300-315`) only invalidates org keys. The cached path (`:244-254`) then returns the IdP again. `OrganizationAwareIdentityProviderBean.java:75,80` re-checks only `isEnabled()`, so a hidden, link-only or non-public IdP shows on the login page until the entry is evicted.
   - **Fix:** In `update()`, evaluate the login predicate against the raw stored model (`idpDelegate.getById(model.getInternalId())`), or against raw fields, not the org-aware wrapper.
   - I found this by reading the code; I didn't run it.

=== S2 (blocking finding) ===
2. **The test never checks the cached results, and misses most invalidation paths.** `testsuite/.../OrganizationCacheTest.java:368-535`
   - It only asserts that cache entries exist or are null, plus the sizes of the cached ID sets. It never checks what `getForLogin` actually returns from the cache.
   - Not covered:
     - removing an IdP that qualifies for login;
     - toggling `BROKER_PUBLIC` on an org IdP;
     - unlinking an IdP from an org, or deleting the org (`JpaOrganizationProvider.java:141,358-372`);
     - updates made while the org is disabled (finding 1);
     - the new `isEnabled()` re-check in `OrganizationAwareIdentityProviderBean`.
   - **Fix:** Add tests for these cases, at minimum the scenario in finding 1.

=== S3 (non-blocking finding) ===
1. **Test cleanup removes the wrong alias.** `OrganizationCacheTest.java:381` and `:425` register `testRealm().identityProviders().get("alias")::remove` with the literal string `"alias"`, not the real alias, so the 21 IdPs it creates are never removed. The same mistake already exists at `:303`; this change copies it. Use the actual alias, e.g. `"idp-alias-" + i`.

=== S4 (non-blocking finding) ===
2. **Unclosed responses.** The `Response` returned by `addIdentityProvider(...)` is never closed in `OrganizationCacheTest.java` (the loop around `:384-386`, and `:505`). The shared helper closes it (`AbstractOrganizationTest.java:143`).

=== S5 (non-blocking finding) ===
3. **Shared predicate now behaves differently.** `server-spi/.../IdentityProviderStorageProvider.java:254` changes the public `LoginFilter.getLoginPredicate()`, which `IdentityProviderBean.federatedProviderPredicate()` (`IdentityProviderBean.java:226`) also uses. The base, non-org bean will now hide a user's linked IdPs that have an `organizationId` but aren't `BROKER_PUBLIC`, even when organizations are disabled for the realm. Nothing documents this, and the Javadoc for `getForLogin` (`:150-163`) and `LoginFilter` still describes the old criteria. Either confirm this is intended and update the docs, or keep the org condition only in the cache-invalidation code.

=== S6 (non-blocking finding) ===
4. **Extra DB read on every remove.** `InfinispanIdentityProviderStorageProvider.java:100` now calls `idpDelegate.getByAlias(alias)` on every `remove()`, including when the IdP is already cached. If the alias doesn't exist, `storedIdp` is null and `registerIDPInvalidation(storedIdp)` at `:103` throws a NullPointerException. That null-pointer risk existed before this change. Consider reusing the cached model, or adding a null guard.

=== S7 (non-blocking finding) ===
5. **Duplicated method.** The new `getForLogin` (`:213-255`) is a near-copy of `getByOrganization` (`:167-211`). Extracting a shared helper for the cached list lookup would keep future fixes in one place.

=== S8 (non-blocking finding) ===
6. **Comment doesn't match the code.** The new `isEnabled()` re-check in `OrganizationAwareIdentityProviderBean.java:75,80` says it covers wrapped IdPs, but it only fixes enabled-state staleness. Staleness in `hideOnLogin`, `linkOnly` or `BROKER_PUBLIC` still gets through (see Blocking 1). The `REALM_ONLY` path at `:58` and `IdentityProviderBean.java:238` don't re-check anything; for realm-level IdPs that is fine today.

I reviewed this by reading the code only. I didn't compile or run any tests.
