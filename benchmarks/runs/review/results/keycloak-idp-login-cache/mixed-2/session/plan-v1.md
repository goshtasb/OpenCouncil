# Product Brief

## Executive Summary
This change adds Infinispan second-level query caching for `IdentityProviderStorageProvider.getForLogin` operations. During login page generation, Keycloak repeatedly fetches identity providers (IdPs) available for login across realm and organization scopes. By caching query result ID sets in `IdentityProviderListQuery` and selectively invalidating entries on IdP mutations, this change aims to eliminate repetitive database roundtrips on authentication traffic paths.

## Problem Statement & Impact
On every login page render, `IdentityProviderBean` and `OrganizationAwareIdentityProviderBean` invoke `getForLogin(...)`. Without 2LC query caching, each invocation triggers underlying database queries to list and filter realm/organization IdPs. Under peak authentication load, this causes database connection saturation and increases p99 login page latency.

## Solution & Scope
- **In Scope**:
  - Implement 2LC caching in `InfinispanIdentityProviderStorageProvider.getForLogin(...)` keyed by realm ID and `FetchMode` (`REALM_ONLY`, `ORG_ONLY`, `ALL`).
  - Add query-level invalidation in `create`, `update`, and `remove` methods in `InfinispanIdentityProviderStorageProvider`.
  - Update `LoginFilter.getLoginPredicate()` to account for public organization broker configuration.
  - Integration tests in `OrganizationCacheTest`.
- **Explicitly Out of Scope**:
  - Modifying non-cached IdP storage providers (`JpaIdentityProviderStorageProvider`).
  - Caching IdP mapper queries or session-specific brokers.

## User Journeys & Jobs-to-be-Done
- **JTBD 1**: When an end-user navigates to the login screen, Keycloak serves available login IdPs directly from memory/Infinispan without querying the persistent datastore.
- **JTBD 2**: When an administrator adds, modifies, or deletes an IdP (or its organization link), the login cache invalidates immediately so subsequent logins display the correct IdP options.

## Success Metrics
- **North Star**: 0 database queries for `getForLogin` on warm cache hits during login page render.
- **Guardrail Metrics**: Login page error rate ≤ 0.001%; cache staleness window ≤ 0 ms across cluster invalidations.
- **Instrumentation**: Infinispan cache hit/miss statistics for the `realms` cache container.

## Risks & Mitigations
- **Cache Incoherence Risk**: Changes to organization state (e.g., disabling an organization) do not invalidate login IdP query caches, leaking disabled IdPs.
  - *Mitigation*: Enforce `filter(IdentityProviderModel::isEnabled)` at the provider boundary.
- **NullPointer Risk**: Missing null check on `idp.getConfig()` in SPI predicate.
  - *Mitigation*: Add defensive null check before map access.
- **Test Pollution Risk**: Faulty cleanup in test suite corrupts shared test realms.
  - *Mitigation*: Correct literal string `"alias"` to dynamic IdP alias.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `IdentityProviderModel.getConfig()` is non-null. *Rejected by Chief Engineer*: `getConfig()` can return null.
- **Assumption 2**: Callers are responsible for re-filtering disabled IdPs. *Overruled by Chief Architect*: `IdentityProviderStorageProvider.getForLogin` contract mandates returning only available login providers; the cache layer must enforce this contract directly.
- **Chief Architect Ruling**: **DO NOT SHIP AS IS**. The change contains a breaking cleanup defect in tests, an NPE vulnerability in `server-spi`, and an architectural contract violation leaking disabled IdPs from the cache provider.

---

# PRD

## Verified Baseline
- **Repository Commit**: `df0739a636e66f34a7236ae14ce4209f6a200bcd` (branch `pr`, base `7a0253a50048f6159c8e645209944346c190c173`).
- **Files Modified**:
  - `model/infinispan/.../InfinispanIdentityProviderStorageProvider.java`
  - `server-spi/.../IdentityProviderStorageProvider.java`
  - `services/.../OrganizationAwareIdentityProviderBean.java`
  - `testsuite/integration-arquillian/.../OrganizationCacheTest.java`

## Functional Requirements
- **FR-01 (Login Cache Retrieval)**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST return cached IdP instances matching `FetchMode` and `organizationId` from `IdentityProviderListQuery` when valid.
  - *Given* a realm with cached login IdPs, *When* `getForLogin(mode, orgId)` is called, *Then* it MUST return matching IdPs without invoking `idpDelegate.getForLogin`.
- **FR-02 (Enabled Status Filtering)**: `InfinispanIdentityProviderStorageProvider.getForLogin` MUST filter out any provider where `isEnabled()` evaluates to `false`.
  - *Given* an IdP bound to a disabled organization, *When* `getForLogin` executes, *Then* the returned stream MUST NOT include that IdP.
- **FR-03 (Selective Invalidation on Create/Remove)**: Cache entries for `cacheKeyForLogin(realm, mode)` MUST be invalidated upon `create()` or `remove()` IF AND ONLY IF `getLoginPredicate().test(idp)` is true.
- **FR-04 (Selective Invalidation on Update)**: `registerIDPLoginInvalidationOnUpdate` MUST invalidate all login fetch modes when an IdP transitions between login-eligible and login-ineligible, or when its `organizationId` changes.
- **FR-05 (Null-Safe SPI Predicate)**: `IdentityProviderStorageProvider.LoginFilter.getLoginPredicate()` MUST safely evaluate when `idp.getConfig()` returns null.

## Non-Functional Requirements
- **Performance Budget**: Cache hit retrieval latency < 0.5 ms p99 in-memory.
- **Reliability & Invalidation**: 0 stale IdP representations served after transactional commit.
- **Security & Privacy**: No sensitive configuration or tokens exposed in cached query descriptors.
- **Accessibility & i18n**: N/A: Backend caching logic.

## Invariants & Architecture Compliance
- **S-01 Architecture §2 (Module Boundaries & Contracts)**: Violations identified:
  - `InfinispanIdentityProviderStorageProvider.java#L244-L255` violates the public contract of `IdentityProviderStorageProvider.java#L151-L164` by returning disabled IdPs.
  - `OrganizationAwareIdentityProviderBean.java#L75,L80` introduces an imperative workaround (`.filter(idp -> idp.isEnabled())`) rather than expecting the provider contract to hold.
- **S-02 Coding Practices §1.3 (LSP) & §5 (Error Handling)**: `IdentityProviderStorageProvider.java#L254` violates null-safety by calling `.get()` directly on `idp.getConfig()`.

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Meets modularity principles; file size review triggers respected.
- **01 Architecture §2.3**: Public API contract respected via SPI interface.
- **02 Coding Practices §1.1 & §5**: Defect detected in error handling/null-safety on `idp.getConfig()`.

## Standards & Compliance
- **Security & RBAC**: IdP visibility honors realm and organization boundaries.
- **Rollback Safety**: Zero database schema changes; fully backward compatible.

## Test Plan
- **Repro 1 (Test Suite State Leak)**: `OrganizationCacheTest.java#L380` and `L423` invoke `getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove);`. Because `"alias"` is a hardcoded literal rather than the created IdP alias, 20 IdPs leak into subsequent tests. Must be updated to `get(idpRep.getAlias())::remove`.
- **Repro 2 (Organization Disablement Incoherence)**: Add test verifying that when an organization is disabled (`org.setEnabled(false)`), subsequent `getForLogin(ORG_ONLY, orgId)` calls do not return the organization's IdPs.
- **Repro 3 (Null Config Handling)**: Unit test evaluating `LoginFilter.getLoginPredicate()` against an `IdentityProviderModel` with `config = null`.

## Traceability
| Requirement | Component | Verification Test |
| :--- | :--- | :--- |
| FR-01 | `InfinispanIdentityProviderStorageProvider` | `OrganizationCacheTest#testCacheIDPForLogin` |
| FR-02 | `InfinispanIdentityProviderStorageProvider` | *Missing* (Requires new test in `OrganizationCacheTest`) |
| FR-03, FR-04 | `InfinispanIdentityProviderStorageProvider` | `OrganizationCacheTest#testCacheIDPForLogin` (steps 1–4) |
| FR-05 | `IdentityProviderStorageProvider` | *Missing* (Unit test in `IdentityProviderModelTest`) |

## Observability & Operability
- **Metrics**: Monitor `vendor.infinispan.cache.realms.hits` and `misses`.
- **Alerts**: Alert on spike in `realms` cache eviction rate > 20% standard deviation.
- **Runbook**: N/A: Standard Keycloak Infinispan subsystem operations.

## Rollout, Flagging & Rollback
- **Rollout**: Shipped within standard server distribution.
- **Flagging**: Feature tied to default Infinispan realm cache provider.
- **Rollback**: Revert commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`.

## Dependencies & Supply Chain
- N/A: No new external libraries or runtime dependencies added.

## Unverified Claims
- **Claim 1**: `OrganizationAwareIdentityProviderBean.java#L75,L80` comment: `"// re-check isEnabled as idp might have been wrapped."`
  - *Status*: Unverified claim used to justify returning disabled IdPs from the cache layer.
  - *Verification Required*: Move `.filter(IdentityProviderModel::isEnabled)` into `InfinispanIdentityProviderStorageProvider.java#L254` and verify via automated Arquillian test.

---

# Executive Summary

### Council Verdict: REJECTED / CHANGES REQUIRED BEFORE SHIP

The Council Lead (Principal PM & Staff Systems Engineer), Chief Engineer, and Chief Architect have reviewed commit `df0739a636e66f34a7236ae14ce4209f6a200bcd`. 

While the change addresses a valid performance bottleneck by caching `getForLogin` queries in Infinispan, empirical inspection reveals three critical defects that block approval:

1. **Test Suite Pollution (`OrganizationCacheTest.java#L380, L423`)**:
   The test uses the literal string `"alias"` in `getCleanup().addCleanup(testRealm().identityProviders().get("alias")::remove)`. This fails silently on cleanup (HTTP 404), leaking 20 orphaned IdPs into the shared test realm and breaking test determinism.
2. **Contract Violation & State Leak (`InfinispanIdentityProviderStorageProvider.java#L244-L255`)**:
   The cache provider returns disabled IdPs when an organization is disabled, delegating the filtering obligation to callers with an unverified comment in `OrganizationAwareIdentityProviderBean.java`. The filter MUST be enforced within `InfinispanIdentityProviderStorageProvider.getForLogin`.
3. **Null-Pointer Vulnerability (`IdentityProviderStorageProvider.java#L254`)**:
   `idp.getConfig().get(...)` lacks a null check for `idp.getConfig()`, which can throw an unhandled `NullPointerException`.

**Required Action**: Remediate the three findings and resubmit for Council sign-off. Coding must not proceed to merge until these changes are applied and verified.
