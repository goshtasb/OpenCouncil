# Product Brief

### Problem Statement & Impact
Grafana's in-process RBAC authorization service (`pkg/services/authz/rbac.go:43`) incurs database round-trips when evaluating user permissions via `Check` and `List` gRPC endpoints. The existing implementation utilized client-side response caching (30s TTL in `newRemoteRBACClient`). This PR (`0a82bd1af2c327c5069e359253e34d93b08870eb`) attempts to replace in-process client caching with service-level permission caching and negative denial caching in `rbac.Service` (`pkg/services/authz/rbac/service.go:58`). However, the implementation introduces critical architectural defects: cache key collisions, database hammering on access denials, telemetry distortion, and flawed unit tests.

### Solution & Scope
- **In Scope**: Review of server-side RBAC caching in `pkg/services/authz/rbac/service.go`, negative denial caching (`permDenialCache`), client cache configuration in `pkg/services/authz/rbac.go`, and test verification in `pkg/services/authz/rbac/service_test.go`.
- **Explicitly Out of Scope**: Remote gRPC authorization server deployment changes, Zanzana shadow client modifications (`pkg/services/authz/rbac.go:66`), and schema migrations.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (API Consumer / Dashboard Viewer)**: When an authenticated user opens a dashboard or requests resources, the AuthZ service evaluates permissions with sub-millisecond p99 latency without issuing redundant SQL queries.
- **JTBD 2 (Security Operator / Administrator)**: When an administrator revokes or grants permissions, access evaluation MUST remain consistent and not serve stale authorization denials or unauthorized grants.

### Success Metrics
- **North Star Metric**: p99 `Check` evaluation latency ≤ 2ms for cached queries.
- **Guardrail Metrics**: Zero false-negative permission denials; database query rate for unauthorized access checks ≤ baseline; telemetry error rate = 0%.
- **Instrumentation**: Prometheus metrics `iam_authz_direct_db_service_permission_cache_usage` and `iam_authz_direct_db_service_invalid_request_count` (`pkg/services/authz/rbac/metrics.go:20-38`).

### Risks & Mitigations
- **Security / Consistency Risk**: Negative denial caching (`permDenialCache`) caches `Allowed: false` for 30s (`shortCacheTTL`) without invalidation hooks when permissions are granted. *Mitigation*: Reject PR; remove negative caching or implement explicit invalidation on permission grant.
- **Availability / DB Hammering Risk**: Falling through to DB on cache non-grant (`service.go:139`) causes high DB load on unauthorized scanning. *Mitigation*: Treat cache hit without scope as a deterministic rejection.
- **Collision Risk**: Unscoped key generation in `userPermDenialCacheKey` (`cache.go:30`). *Mitigation*: Namespace keys by identity type and canonical UID with safe delimiters.

### Key Assumptions & Chief Architect Rulings
- **Chief Architect Binding Ruling**: DO NOT SHIP AS IS. PR `0a82bd1af2c327c5069e359253e34d93b08870eb` is rejected. It violates security invariants, introduces uncoordinated negative caching, corrupts Prometheus metrics, and contains flawed test assertions.

---

# PRD

### Verified Baseline
- **Repository Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (base `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Modified Files**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: No external dependencies added.

### Functional Requirements
- **FR-1 (Cache Key Canonicalization)**: The system MUST qualify permission denial keys by identity type, canonical UID, action, and resource identifiers using collision-resistant delimiters.
  * *Given* a user with numeric ID "1" and canonical UID "usr-1", *When* checking permissions, *Then* the cache key MUST resolve against `userIdentifiers.UID` (`pkg/services/authz/rbac/service.go:452`).
- **FR-2 (Deterministic Cache Evaluation)**: The system MUST NOT query the database when a complete scope map is present in `permCache` for the requested action.
  * *Given* a valid `permCache` hit for `(namespace, userUID, action)` where the resource scope is absent, *When* `Check` is called, *Then* the service MUST return `Allowed: false` without triggering `getIdentityPermissions` or querying SQL stores.
- **FR-3 (Deduplication Preservation)**: The system MUST evaluate `permCache` inside `getUserPermissions` and `getAnonymousPermissions` before initiating `singleflight.Group.Do`.
  * *Given* concurrent permission checks, *When* `getUserPermissions` executes, *Then* cached scopes MUST be returned without scheduling a redundant `sf.Do` call.
- **FR-4 (Accurate Metric Classification)**: Telemetry MUST distinguish positive cache hits, negative cache hits, and cache misses.
  * *Given* a cache hit on `permCache` yielding `Allowed: false`, *When* recording metrics, *Then* `permissionCacheUsage` MUST NOT increment `cache_hit="false"`.

### Non-Functional Requirements
- **Performance Budget**: Cache hit path execution latency ≤ 0.5ms p99; zero additional heap allocations per check.
- **Reliability & Availability**: Database query count for repeated denied requests MUST be O(1), not O(N).
- **Security & Privacy**: Strict authorization isolation; zero permission leakage across identity types (`TypeUser`, `TypeServiceAccount`, `TypeAnonymous`).
- **Accessibility & i18n**: `N/A: Backend gRPC/internal authz service with no user interface or localized text.`
- **Cost Envelope**: Neutral compute and memory footprint; cache TTL capped at 30s.

### Invariants & Architecture Compliance
- Conforms to Vertical Slice Architecture (`01-architecture.md §1`). The authz domain owns its internal cache and stores.
- Invariant: In-process authorization clients MUST maintain parity with remote clients regarding consistency semantics.

### Engineering Standards Compliance
- **S-00 Manifest**: Governs modular standards application.
- **S-01 Architecture §2.1 & §4**: Feature self-containment respected; no lateral cross-domain imports.
- **S-02 Coding Practices §1.1 (SRP)**: Violations detected: `Check` in `service.go` mixes request validation, multiple caching layers, DB fallback, and denial caching.
- **S-02 Coding Practices §3 (File Size Limits)**: `pkg/services/authz/rbac.go` expanded from 235 to 251 lines without required justification header. `service.go` stands at 724 lines (review trigger exceeded).
- **S-03 Documentation §1**: Documentation and brief kept modular and under 250 lines per logical unit.

### Standards & Compliance
- **Security**: Authorization denials MUST fail closed without state corruption.
- **Rollback Safety**: Reverting to `a57778e9053201cfedcd23c25cc1bc390745f3de` restores stable client-side caching without schema or state migration.

### Test Plan
- **TP-1 (Precedence Verification)**: Correct `TestService_CacheCheck` (`service_test.go:982`) by setting `dashboards:uid:dash1: true` to prove denial cache precedence over allowed permissions.
- **TP-2 (Key Collision Test)**: Add tests verifying distinct cache keys for `TypeUser` vs `TypeServiceAccount` vs `TypeAnonymous` with identical identifier strings.
- **TP-3 (No-DB Fallthrough Test)**: Assert that `store.GetUserPermissions` is called exactly 0 times when `permCache` contains a valid map missing the requested scope.
- **TP-4 (Regression Gate)**: Restore deleted cache-hit test in `TestService_getUserPermissions` (`service_test.go:339`).

### Traceability
- FR-1 → TP-2 (`TestService_CacheKeyDisambiguation`)
- FR-2 → TP-3 (`TestService_Check_NoDatabaseFallbackOnCacheHit`)
- FR-3 → TP-4 (`TestService_getUserPermissions/should_return_permissions_from_cache`)
- FR-4 → TP-1 (`TestService_CacheCheck/Precedence`)

### Observability & Operability
- **Metrics**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit="true|false", action="..."}`.
- **Alerts**: Alert on anomalous drop in `cache_hit="true"` ratio or spike in `invalid_request_count`.
- **Runbook**: If authorization latency degrades, disable caching flag or restart instances to flush in-memory local caches.

### Rollout, Flagging & Rollback
- **Rollout**: Gate server-side denial caching behind a feature flag (e.g. `FlagAuthZServerCache`).
- **Rollback**: Revert commit `0a82bd1af2c327c5069e359253e34d93b08870eb` immediately.

### Dependencies & Supply Chain
`N/A: No new third-party dependencies or supply chain additions introduced in this diff.`

### Unverified Claims
- **Claim 1**: "In-process caching via `NoopCache` in `ProvideAuthZClient` (`rbac.go:103`) is safe because the server caches results."
  * *Verification*: Benchmark full request pipeline in-process vs remote to verify lack of performance degradation across list/check endpoints.
- **Claim 2**: "Database fallback on `checkPermission == false` (`service.go:139`) represents an outdated cache rather than an unauthorized access attempt."
  * *Verification*: Trace permission propagation pipeline; confirm whether partial scope updates can occur during active 30s TTL.

---

# Executive Summary

### Why This Feature & Why Now
This pull request attempted to optimize the Grafana RBAC authorization engine by introducing server-side caching and negative permission denial caching, while disabling in-process client-side caching. While reducing authorization overhead is a high-priority goal for platform performance, this implementation introduces critical functional and architectural flaws.

### Council Findings & Objections
The Chief Engineer raised multiple blocking objections grounded in repository evidence:
1. **Cache Key Ambiguity & Collisions** (`pkg/services/authz/rbac/cache.go:30`): Denial keys do not encode identity types, risking cross-identity denial leakage.
2. **Database Hammering** (`pkg/services/authz/rbac/service.go:123-139`): Negative authorization checks bypass cache validity and trigger database queries for every unauthorized check.
3. **Broken Deduplication** (`pkg/services/authz/rbac/service.go:379-410`): Cache checks were deleted from `getUserPermissions`, breaking singleflight deduplication.
4. **Telemetry Corruption** (`pkg/services/authz/rbac/service.go:137`): Valid cache hits that evaluate to `false` are recorded as cache misses.
5. **Defective Test Suite** (`pkg/services/authz/rbac/service_test.go:981-982`): Unit test asserts against `false` in a boolean map, masking logic flaws.
6. **Standards Violation** (`pkg/services/authz/rbac.go:1-251`): Exceeds S-02 §3 250-line file limit without justification.

### Chief Architect Final Ruling
**DO NOT SHIP AS IS.** The change must be rejected and reworked according to the executable specifications in this PRD.
