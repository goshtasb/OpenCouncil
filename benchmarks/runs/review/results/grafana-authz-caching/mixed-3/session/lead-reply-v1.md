QUESTION FOR ARCHITECT: Does the RBAC architecture permit unevicted negative caching (denial caching) and falling back to the database when an evaluation against a cached permission set yields false?

# Product Brief

## Problem Statement & Impact
The change in commit `0a82bd1af2c327c5069e359253e34d93b08870eb` aims to optimize authorization throughput in `AuthZService` by caching permission checks directly within `Service.Check` and `Service.List`. However, as implemented, the change introduces critical architectural defects: it causes a database stampede on negative authorization checks by bypassing cached permission sets, installs an unevicted denial cache that locks users out for up to 30 seconds after permissions are granted, corrupts operational cache metrics, and introduces behavioral divergence between `Check` and `List`.

## Solution & Scope
- **In Scope**: Server-side permission map cache lookups in `Check` and `List` (`pkg/services/authz/rbac/service.go`), elimination of redundant database queries, removal of redundant in-process client cache allocation (`pkg/services/authz/rbac.go`), and enforcing atomic permission evaluation.
- **Explicitly Out of Scope**: Distributed invalidation buses, database schema migrations, and changes to remote gRPC client connection caching.

## User Journeys & Jobs-to-be-Done
- **Internal Service Caller**: As an internal caller verifying access via gRPC, I need sub-millisecond evaluation against cached permission sets without incurring database queries on repeated positive or negative checks.
- **Security Administrator**: As an administrator updating access control policies, I need granted permissions to take effect deterministically within `shortCacheTTL` (30s) without users being locked into a false denial state.

## Success Metrics
- **North Star Metric**: p99 `Check` evaluation latency < 2ms on warm cache.
- **Guardrail Metrics**: Database queries on negative authorization checks must equal 0 when permissions are cached (currently regressing to 1 DB query per negative check); cache hit accuracy must be 100%.
- **Instrumentation**: Measured via Prometheus counters `permission_cache_usage` (`pkg/services/authz/rbac/metrics.go:37`) and `request_count` (`metrics.go:44`).

## Risks & Mitigations
- **DB Stampede on Negative Checks**: Bypassing cache on `allowed == false` exposes the primary database to denial-of-service via unauthorized scans. *Mitigation*: Treat the cached permission map as atomic and exhaustive for that action; do not query the database when an evaluation returns false.
- **Denial Lockout on Grants**: `permDenialCache` lacks cache eviction hooks on permission grants. *Mitigation*: Delete `permDenialCache` completely; evaluate denials purely in-memory from the cached permission map.
- **Standards Breach**: `pkg/services/authz/rbac.go` (251 lines) exceeds the 250-line limit (S-02 §3). *Mitigation*: Inline or extract `NoopCache` to bring the file to ≤250 lines.

## Key Assumptions & Chief Architect Rulings
- **Ruling on QUESTION FOR ARCHITECT**: The Chief Architect rules that a cached permission map represents the authoritative grant set for `(namespace, identity, action)` for the duration of `shortCacheTTL`. Bypassing the cache to query the database when `checkPermission` yields `false` violates the closed-world authorization model and is prohibited. Ad-hoc unevicted denial caching (`permDenialCache`) is unsafe and MUST be removed. The PR MUST NOT ship as is.

# PRD

## Verified Baseline
- **Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (parent: `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Files Modified**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: `github.com/grafana/authlib/cache` (existing).

## Functional Requirements
- **FR-1 (Cache-First Positive Check)**: `Service.Check` MUST return `Allowed: true` when required scopes exist in the cached permission map without querying the database (`service.go:123-135`).
  * *Given* a cached permission map for `(namespace, userUID, action)` containing `dashboards:uid:dash1`, *When* `Check` is called for `dash1`, *Then* return `Allowed: true` and increment `permission_cache_usage` with `cache_hit="true"`.
- **FR-2 (Deterministic Negative Check Without DB Fallback)**: `Service.Check` MUST return `Allowed: false` directly from a cached permission map without querying the database when the required scope is absent (`service.go:123-158`).
  * *Given* a cached permission map for `(namespace, userUID, action)` lacking `dashboards:uid:dash2`, *When* `Check` is called for `dash2`, *Then* return `Allowed: false`, increment `permission_cache_usage` with `cache_hit="true"`, and issue zero database queries.
- **FR-3 (Consistent List Evaluation)**: `Service.List` MUST evaluate accessible items strictly against the cached permission map when present (`service.go:180-194`).
  * *Given* a cached permission map, *When* `List` is invoked, *Then* filter items using cached scopes without falling back to the database unless `cache.ErrNotFound` occurs.
- **FR-4 (Removal of Unevicted Denial Cache)**: The service MUST NOT maintain `permDenialCache` (`service.go:58, 85, 116-121, 153-155`; `cache.go:30-32`). Negative decisions MUST be computed dynamically in-memory.
- **FR-5 (Inproc Client Cache Configuration)**: `ProvideAuthZClient` (`rbac.go:101-105`) MUST configure in-process client options without violating repository file length limits.

## Non-Functional Requirements
- **Performance Budget**: p99 latency ≤ 2ms for warm cache evaluations; 0 DB queries on negative checks when permissions are cached.
- **Security & Tenancy**: Namespace isolation enforced via `types.NamespaceInfo`; identity types (`TypeUser`, `TypeServiceAccount`, `TypeAnonymous`) must never collide.
- **Reliability & Resource Envelope**: Heap allocations bounded by `cache.NewLocalCache` LRU settings; error rate 0% under normal load.
- **Accessibility & i18n**: N/A: Backend authorization service API with no user interface or localized text.

## Invariants & Architecture Compliance
- **Closed-World Authorization Invariant**: A subject's cached permission map for a specific action is atomic. Absence of a scope equals denial.
- **Functional Core / Imperative Shell (S-02 §2)**: Pure evaluation resides in `checkPermission` (`service.go:536`); storage and cache I/O are restricted to the service shell.

## Engineering Standards Compliance
- **S-00 Manifest**: Governed by sub-standards S-01, S-02, and S-03.
- **S-01 Architecture §2**: Module boundaries respected; package-private types remain isolated within `pkg/services/authz/rbac`.
- **S-02 Coding Practices §3**: `pkg/services/authz/rbac.go` is 251 lines, violating the 250-line review limit. It MUST be reduced to ≤250 lines or annotated with a justification comment.
- **S-02 Coding Practices §5**: Error handling distinguishes `cache.ErrNotFound` from system errors.
- **S-03 Documentation §1**: Documentation is co-located and complies with the No God Docs rule.

## Standards & Compliance
- **Security**: Fail-closed authorization model enforced across all evaluation paths.
- **Privacy**: No plaintext credentials or user PII stored in cache keys.
- **Reliability & Rollback**: Clean git rollback with zero database schema mutations.

## Test Plan
- **Unit Tests**:
  * Restore deleted unit test `TestService_getUserPermissions/should return permissions from cache if available` (`service_test.go:342`).
  * Delete anti-pattern test `Fallback to the database on outdated cache` (`service_test.go:946`).
  * Add unit test `TestService_Check_NegativeCacheEvaluationNoDB` verifying that missing scopes in cached maps return `Allowed: false` with zero database calls.
  * Delete test `Should deny on explicit cache deny entry` (`service_test.go:974`).
- **Regression Gates**: `go test ./pkg/services/authz/rbac/...` must pass with 100% determinism.

## Traceability
- **FR-1** → `TestService_CacheCheck/Allow based on cached permissions` (`service_test.go:905`).
- **FR-2** → Restored `TestService_getUserPermissions` (`service_test.go:342`) & new `TestService_Check_NegativeCacheEvaluationNoDB`.
- **FR-3** → `TestService_CacheList/List based on cached permissions` (`service_test.go:1300`).
- **FR-4** → Verified by removal of `permDenialCache` from `service.go` and `service_test.go`.
- **FR-5** → Verified by code audit of `pkg/services/authz/rbac.go:101-105`.

## Observability & Operability
- **Telemetry**: `permission_cache_usage` MUST record `cache_hit="true"` on any cache hit (regardless of allowed status), and `cache_hit="false"` strictly on `cache.ErrNotFound`.
- **SLO Impact**: Prevents database thread pool exhaustion during permission denial bursts.
- **Alerts**: Alert on `rate(permission_cache_usage{cache_hit="false"}[5m]) / rate(request_count[5m]) > 0.20`.

## Rollout, Flagging & Rollback
- **Rollout**: Internal canary release on 5% traffic; monitor DB query load on permissions tables.
- **Kill Switch & Rollback**: Immediate git revert of commit `0a82bd1af2c327c5069e359253e34d93b08870eb`.

## Dependencies & Supply Chain
- N/A: No new dependencies or third-party packages introduced.

## Unverified Claims
- **Claim 1 ("Fallback to the database on outdated cache", `service_test.go:946`)**: Assumes negative check evaluation implies cache staleness. *Status*: False claim. The RBAC model loads complete action scope sets. Verified by checking `getUserPermissions` (`service.go:370-417`).
- **Claim 2 (Inproc `NoopCache` parity, `rbac.go:103`)**: Assumes eliminating in-process client caching causes zero performance degradation. *Status*: Unverified. Verify via RPC microbenchmark before shipping.

# Executive Summary

The Engineering Council unanimously **REJECTS** pull request `0a82bd1af2c327c5069e359253e34d93b08870eb` (**DO NOT SHIP AS IS**). While intended to improve caching efficiency, the implementation contains critical defects:
1. **Database Stampede**: In `service.go:123-150`, every negative authorization check against a cached permission map bypasses the cache and queries the database, creating a severe denial-of-service vector.
2. **Denial Lockout**: `permDenialCache` (`service.go:116-121, 153-155`) caches denials without invalidation hooks, locking users out for 30 seconds after permissions are granted.
3. **Metric Corruption**: `permission_cache_usage` (`service.go:118, 137`) incorrectly records cache hits as misses on negative evaluation and conflates denial cache lookups with permission lookups.
4. **Standards Breach**: `pkg/services/authz/rbac.go` (251 lines) breaches Engineering Standard S-02 §3.

**Required Remediation**: Delete `permDenialCache`, evaluate negative checks in-memory from the cached permission map without database fallback, restore deleted cache unit tests, fix metric instrumentation, and reduce `rbac.go` to ≤250 lines.