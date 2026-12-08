QUESTION FOR ARCHITECT: Does the architecture permit negative authorization caching (denial caching) without a cache invalidation hook, and is in-process client-side cache bypass via NoopCache compliant with service performance standards?

# Product Brief

## Executive Summary
Commit `0a82bd1a` ("AuthZService: improve authz caching") attempts to optimize authorization caching in Grafana's direct-database RBAC service (`pkg/services/authz/rbac`). The change introduces negative denial caching (`permDenialCache`), moves permission cache evaluation into `Check` and `List` wrappers, disables in-process client caching via a `NoopCache`, and falls back to database queries when cached permissions do not grant access. However, the implementation introduces critical database stampede vulnerabilities on unauthorized requests, stale denial lockouts up to 30 seconds, cache-key collisions, and telemetry corruption. It must be rejected in its current form.

## Problem Statement & Impact
Grafana's RBAC service evaluates user permissions for access control across folders and resources. High-frequency permission checks can saturate database connections if caching is ineffective. The PR attempts to handle "outdated cache" scenarios where a user's permissions expand, while caching repeated denials. Instead, it breaks caching semantics: any permission check for a resource a user is not granted bypasses the permission cache and triggers immediate database queries, degrading latency and risking database saturation during scanning or unauthorized resource probing.

## Solution & Scope
- **In Scope**:
  - Evaluation of authorization caching in `pkg/services/authz/rbac/service.go`.
  - Caching client options in `pkg/services/authz/rbac.go`.
  - Cache key generation in `pkg/services/authz/rbac/cache.go`.
  - Unit test verification in `pkg/services/authz/rbac/service_test.go`.
- **Explicitly Out of Scope**:
  - Modifying the underlying database schema or SQL permission queries (`store.PermissionStore`).
  - Alternative authorization backends (e.g., Zanzana / OpenFGA).
  - UI or frontend RBAC interactions.

## User Journeys & Jobs-to-be-Done
- **JTBD 1**: As an authenticated user or service account, I need rapid authorization checks (<5ms) for dashboards and folders so that UI loading is not blocked.
- **JTBD 2**: As an organization administrator, when I grant or revoke permissions, changes must take effect predictably without users experiencing indefinite or stale 30-second permission lockouts.

## Success Metrics
- **North Star Metric**: p99 `Check` latency ≤ 5ms under sustained load (baseline: ~15ms uncached, ~1ms cached).
- **Guardrail Metrics**:
  - Negative access checks must not trigger database queries when positive permission sets are cached (`permCacheUsage` hit rate ≥ 95%).
  - Zero false-denial lockouts following permission grants.
  - Zero cache-key collisions across distinct identity types (`User` vs `ServiceAccount` vs `Anonymous`).

## Risks & Mitigations
- **Risk 1 (DB Stampede)**: Checking ungranted resources bypasses `permCache`, hammering the database. *Mitigation*: Treat `permCache` as the authoritative grant set for its TTL; do not fall back to DB on non-match.
- **Risk 2 (Stale Lockout)**: `permDenialCache` has no invalidation mechanism on permission updates. *Mitigation*: Eliminate ad-hoc denial caching or couple it to an explicit event-driven invalidation bus.
- **Risk 3 (Key Collision)**: `userPermDenialCacheKey` omits identity type and uses un-delimited strings. *Mitigation*: Include `identityType` and enforce structured delimiter escaping.

## Key Assumptions & Chief Architect Rulings
- **Ruling (Architect)**: Binding rule pending response to `QUESTION FOR ARCHITECT`. Operatively: Negative caching without an invalidation mechanism violates authorization consistency invariants. `permCache` represents the complete set of granted permissions for `(namespace, user, action)` during its TTL (30s); a negative evaluation against a fresh cache entry MUST NOT fall back to the database.

---

# PRD

## Verified Baseline
- **Base Commit**: `a57778e9` (main)
- **Review Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (`pr`, HEAD)
- **Modified Files**:
  - `pkg/services/authz/rbac.go` (lines 98-105, 153-167, 238-251)
  - `pkg/services/authz/rbac/cache.go` (lines 30-32)
  - `pkg/services/authz/rbac/service.go` (lines 53-90, 116-159, 180-197, 342-368, 379-383, 423-426)
  - `pkg/services/authz/rbac/service_test.go` (lines 341-350, 893-997, 1291-1324)

## Functional Requirements
- **FR-1 (Authoritative Grant Set)**: When evaluating `Check`, the service MUST evaluate permissions against `cachedPerms` if present. If `cachedPerms` does not match the requested resource scope, the service MUST return `Allowed: false` without querying the database, unless the cache entry has expired.
  - *Given* a cached permission set for `user:u1` containing `dashboards:uid:dash1`,
  - *When* `Check` is called for `dashboards:uid:dash2`,
  - *Then* the service MUST return `Allowed: false` and MUST NOT invoke `s.getIdentityPermissions`.
- **FR-2 (Identity Type Namespace Isolation)**: Cache keys for all authorization entries MUST include the subject's `IdentityType` to prevent collisions between Users, Service Accounts, and Anonymous callers.
  - *Given* a Service Account with UID `sa-1` and a User with UID `sa-1`,
  - *When* denial or permission keys are generated,
  - *Then* the keys MUST evaluate to distinct strings.
- **FR-3 (Consistent Function Caching)**: `getUserPermissions` and `getAnonymousPermissions` MUST check and return cached values before executing singleflight database queries.
  - *Given* a populated `permCache` for `(namespace, userUID, action)`,
  - *When* `getUserPermissions` is executed,
  - *Then* it MUST return the cached map directly.

## Non-Functional Requirements
- **Performance Budget**: Cached `Check` evaluations MUST complete in ≤ 1.5ms at p99.
- **Availability / SLO**: Database read queries per authorization check MUST remain 0 for cache hits.
- **Memory Footprint**: Cache cardinality MUST be bounded by `O(namespaces * users * actions)`. Unbounded per-resource denial keys `O(namespaces * users * actions * resources * folders)` MUST NOT be allocated.
- **Security**: Access denials MUST NOT bleed across tenants, namespaces, or identity types.
- **Privacy**: N/A: No PII stored or modified; cache keys hold opaque UIDs and action strings.
- **Accessibility (WCAG 2.2 AA)**: N/A: Internal backend gRPC service without UI components.
- **Internationalization (i18n)**: N/A: Backend service; error codes and logs use fixed English constants.
- **Cost**: Eliminates unnecessary database I/O overhead on high-frequency 403 / negative evaluation paths.

## Invariants & Architecture Compliance
- **Vertical Slice Architecture (`01-architecture.md §1`)**: Compliant. The RBAC service encapsulates internal caching within `pkg/services/authz/rbac/`.
- **Module Boundaries (`01-architecture.md §2`)**: Compliant. Public interface exposed via `authzv1.AuthzServiceServer`.
- **Cache Invariance**: A cache wrapper MUST NOT return positive authorization if revoked, nor linger as a negative denial past administrative permission grant without an invalidation hook.

## Engineering Standards Compliance
- **S-00 Manifest**: Relevant sub-standards identified: `01-architecture.md`, `02-coding-practices.md`.
- **02 Coding Practices §1.1 (Single Responsibility)**: Violated. `Check()` mixes cache orchestration, metric recording, fallback database fetching, denial caching, and evaluation logic across 45 lines.
- **02 Coding Practices §2 (Functional Core / Imperative Shell)**: Violated. Cache retrieval and metric side-effects are scattered across the control flow instead of being isolated in distinct cache repository layers.
- **02 Coding Practices §3 (File-Size Limits)**: `pkg/services/authz/rbac/service.go` has 724 lines (exceeds 250-line standard). While pre-existing, adding further sprawling inline logic without extraction violates the spirit of §3.
- **02 Coding Practices §6 (Testing Expectations)**: Violated. Deleting `TestService_getUserPermissions / should return permissions from cache if available` in `service_test.go:341` removes regression safety to mask broken internal caching.

## Standards & Compliance
- **Security & Reliability**: Denial caching without revocation introduces a denial-of-service vector where valid users are locked out after permission grant.
- **Rollback Safety**: Immediate rollback possible via git revert of `0a82bd1a`.

## Test Plan
- **Unit Tests**:
  - Reinstate `TestService_getUserPermissions` verifying `permCache` hits.
  - Test negative evaluation: verify `Check` does not hit `permissionStore` when `permCache` is warm.
  - Test identity collision: verify `userPermDenialCacheKey` differs between user and service account.
  - Fix bogus test assertion in `TestService_CacheCheck` (L984-985), where `map[string]bool{"dashboards:uid:dash1": false}` was erroneously used to simulate an allow.
- **Regression Gates**: `go test -v ./pkg/services/authz/rbac/...` must pass deterministically with zero skipped cache assertions.

## Traceability
- **FR-1** → `TestService_Check_NegativeCacheNoDBFallback`
- **FR-2** → `TestService_CacheKey_IdentityTypeDisambiguation`
- **FR-3** → `TestService_getUserPermissions_CacheHit`

## Observability & Operability
- **Metrics**: Fix `permissionCacheUsage` label emission in `pkg/services/authz/rbac/service.go:118, 132, 137, 182, 184`. "cache_hit" MUST reflect actual cache storage lookups, NOT whether access was granted.
- **Alerting**: Alert on `rate(permissionCacheUsage{cache_hit="false"}[5m]) > 0.20 * rate(requestCount[5m])`.
- **Runbook**: If DB queries spike, verify cache eviction rate and inspect `iam_authz_direct_db_service_permission_cache_usage`.

## Rollout, Flagging & Rollback
- **Rollout**: Behind existing feature flag `FlagAuthZGRPCServer`.
- **Kill Switch**: Revert commit or toggle client back to remote RBAC service.
- **Rollback**: Clean revert of `0a82bd1af2c327c5069e359253e34d93b08870eb`.

## Dependencies & Supply Chain
- N/A: No external dependencies, libraries, or licenses added.

## Unverified Claims
- **Claim 1**: "In-process NoopCache improves performance by avoiding duplicate caching."
  - *Verification Required*: Benchmark memory and CPU comparing client-side `LocalCache` vs server-side gRPC channel traversal in `ProvideAuthZClient`.
- **Claim 2**: "Database fallback on negative cached check is needed for outdated cache handling."
  - *Verification Required*: Measure how often permissions change within the 30-second TTL vs how many database queries are triggered by normal negative checks.

---

# Executive Summary

## Review Verdict & Recommendation
**VERDICT: REJECT / DO NOT SHIP.**
The council seats unanimously recommend rejecting commit `0a82bd1a`. While the intent to optimize authorization caching is valid, the actual code introduces severe performance regressions, security edge-cases, and invalid unit test assertions.

## Key Objections & Code Evidence
1. **Database Stampede on Negative Checks (`pkg/services/authz/rbac/service.go:123-155`)**:
   `Check()` queries the database whenever `checkPermission` returns false on cached permissions (`L124-139`). For any user requesting an unauthorized resource, the system bypasses `permCache` and hits the database. Because `permDenialCache` is keyed on individual resource names (`L116`), scanning or 403-heavy workloads will saturate the database.
2. **Stale Denial Lockout & Invalidation Void (`pkg/services/authz/rbac/service.go:116-121, 153-155`)**:
   `permDenialCache` caches negative outcomes for 30s with zero invalidation hooks. If an administrator grants access to a resource, the user remains denied for up to 30 seconds if a denial was previously cached.
3. **Core Cache Bypass & Test Deletion (`pkg/services/authz/rbac/service.go:379-383`, `service_test.go:341-350`)**:
   The cache check in `getUserPermissions` was completely deleted, making the function always execute DB queries. The test verifying cache behavior was deleted rather than fixed.
4. **Key Collision (`pkg/services/authz/rbac/cache.go:30-32`)**:
   `userPermDenialCacheKey` omits `identityType` and uses simple string concatenation with underscores, risking cross-identity and cross-field collisions.
5. **Flawed Test Assertion (`pkg/services/authz/rbac/service_test.go:984-985`)**:
   The test sets `map[string]bool{"dashboards:uid:dash1": false}` with a comment claiming it allows access to prove denial cache precedence, which is factually incorrect as `checkPermission` requires value `true`.

## Remediation Path
1. Revert `0a82bd1a`.
2. Treat `permCache` as authoritative for the duration of `shortCacheTTL` (30s): if a user's cached permission map does not contain the required scope, return `Allowed: false` immediately without DB fallback.
3. Remove `permDenialCache` to avoid unbounded memory growth and un-invalidated stale denials.
4. Restore cache-checking logic and regression tests in `getUserPermissions`.