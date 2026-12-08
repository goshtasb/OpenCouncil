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