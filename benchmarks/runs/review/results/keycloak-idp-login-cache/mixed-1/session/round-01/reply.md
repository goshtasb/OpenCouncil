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