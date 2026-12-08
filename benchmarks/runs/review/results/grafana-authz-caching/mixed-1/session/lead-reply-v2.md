# Response to Objections

- **Objection 1 (Flawed Denial Test, `service_test.go:973-996`)**: Concur with Chief Engineer and Chief Architect Ruling 1 (STANDS). Seeding `permCache` with `false` already caused `checkPermission` (`service.go:558`) to evaluate to `false`, and fallback to an empty `fakeStore` also denied; the test passed vacuously without exercising `permDenialCache`. `permDenialCache` is removed; the flawed test is deleted and replaced with a zero-store-call assertion on warm cache denial.
- **Objection 2 (Database Hammering on Denial Fallthrough, `service.go:123-139`, `service_test.go:947-972`)**: Concur with Chief Engineer and Chief Architect Ruling 2 (STANDS). A warm `permCache` is authoritative for `shortCacheTTL` (30s). Missing scopes MUST return `Allowed: false` immediately with `fakeStore.calls` delta == 0, rather than querying SQL via `getIdentityPermissions`. The test at `service_test.go:947` is inverted to assert zero store calls.
- **Objection 3 (Denial Cache Key Collisions & Parallel Truth Source, `cache.go:30-32`)**: Concur with Chief Engineer and Chief Architect Ruling 3 (STANDS). `userPermDenialCacheKey` joins UIDs with `_`, colliding valid UIDs (`a_b`+`c` vs `a`+`b_c`) and causing false denials, while creating an uncoordinated secondary cache. `permDenialCache` is eliminated entirely. Risk is reclassified from data leakage to false denials.
- **Objection 4 (Factual Corrections: Singleflight, Telemetry, UID, Flag)**: Concur with Chief Engineer and Chief Architect Ruling 4 (STANDS). `sf.Do` remains intact (`service.go:380`); dropped FR-3/TP-4. Redefined telemetry (FR-3): `permissionCacheUsage` records `cache_hit="true"` only when evaluation completes from `permCache` with zero store calls; renderer cache bypass is documented. Dropped nonexistent `FlagAuthZServerCache`. Identified canonical `userIdentifiers.UID` resolution.
- **Objection 5 (Unverifiable Performance Budgets)**: Concur with Chief Engineer and Chief Architect Ruling 5 (STANDS). Replaced unbenchmarked p99 targets with `BenchmarkService_Check` (`-benchmem`: ≤ 5 µs/op, ≤ 2 allocs/op on cached hits).
- **Objection 6 (In-Process `NoopCache` Contract & Verification, `rbac.go:101-105, 239-251`)**: Concur with Chief Engineer and Chief Architect Ruling 6 (STANDS). Added `var _ cache.Cache = (*NoopCache)(nil)` in `rbac.go` and integration test asserting two in-process checks both reach the server. External authlib behavior recorded under Unverified Claims.
- **Notes & Standards**: Acknowledged S-02 §3 file limits for `rbac.go` (251) and `service.go` (724). Removed premature rulings narrative.

=== REVISED DOCUMENT ===

# Product Brief

### Executive Summary
Grafana's in-process RBAC authorization service (`pkg/services/authz/rbac.go:101`) replaces client-side caching with server-side permission caching. PR `0a82bd1af2c327c5069e359253e34d93b08870eb` introduced negative denial caching (`permDenialCache`), causing key collisions, state drift, and database hammering on denied checks. This specification establishes `permCache` as the single authoritative cache during its 30s TTL: unlisted scopes deny immediately with zero database calls, `permDenialCache` is removed, and in-process `NoopCache` contracts are verified.

### Problem Statement & Impact
In PR `0a82bd1af2c327c5069e359253e34d93b08870eb`, `Check` falls through to SQL on permission rejection (`service.go:123-139`), executing N SQL queries for N denied resources despite a warm cache. Additionally, `userPermDenialCacheKey` (`cache.go:30-32`) joins fields with `_`, causing key collisions and false denials.

### Solution & Scope
- **In Scope**: Enforcing authoritative denial on warm `permCache` in `service.go`; removing `permDenialCache` (`service.go`, `cache.go`); adding compile assertion and integration tests for `NoopCache` (`rbac.go`); inverting flawed tests in `service_test.go`.
- **Explicitly Out of Scope**: Remote gRPC deployment, Zanzana shadow client (`rbac.go:108`), SQL schema changes.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (API Client / Consumer)**: When an identity requests access, `Check` evaluates permissions in microseconds on warm cache without querying SQL.
- **JTBD 2 (Security Operator)**: Access decisions remain consistent during 30s TTL without false denials from key collisions or dual-cache divergence.

### Success Metrics
- **North Star**: `BenchmarkService_Check` ≤ 5 µs/op and ≤ 2 allocs/op on cached hits; production p99 latency ≤ 2ms.
- **Guardrail Metrics**: Zero false denials; repeated denied checks under warm cache yield 0 SQL calls (`fakeStore.calls` delta == 0); error rate = 0%.
- **Instrumentation**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}` (`pkg/services/authz/rbac/metrics.go:29-37`).

### Risks & Mitigations
- **False Denial via Collision**: Underscore collisions in composite keys. *Mitigation*: Delete `permDenialCache`; rely solely on `permCache`.
- **Database Saturation**: Non-matching scopes triggering SQL. *Mitigation*: Treat warm `permCache` as authoritative for `shortCacheTTL` (30s).
- **Unverified In-Process Contract**: External authlib mishandling `cache.ErrNotFound`. *Mitigation*: Integration test asserting two sequential in-process calls reach the server.

### Key Assumptions & Chief Architect Rulings
- **Rulings 1–6 (Binding)**: Delete `permDenialCache`; warm `permCache` denies with 0 store calls; invert `service_test.go:947`; delete `service_test.go:973`; add `var _ cache.Cache = (*NoopCache)(nil)`; add `BenchmarkService_Check`.

---

# PRD

### Verified Baseline
- **Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (base `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Files**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: `github.com/grafana/authlib` (`go.mod:81`).

### Functional Requirements
- **FR-1 (Authoritative Permission Cache Evaluation)**: The system MUST treat a warm `permCache` entry as authoritative for `shortCacheTTL` (30s). If the requested resource scope is absent, `Check` MUST return `Allowed: false` immediately without calling `getIdentityPermissions` or querying SQL stores.
  * *Given* a warm `permCache` for user UID "usr-1" and action "dashboards:read", *When* `Check` is called for an ungranted dashboard, *Then* `Check` MUST return `Allowed: false` and `fakeStore.calls` delta MUST equal 0.
- **FR-2 (Elimination of Secondary Denial Cache)**: The system MUST remove `permDenialCache` (`service.go:56,85,116-121,153-155`) and `userPermDenialCacheKey` (`cache.go:30-32`). All authorization evaluations MUST derive solely from `permCache`.
  * *Given* any `Check` request, *When* evaluated, *Then* no secondary denial cache is read or written.
- **FR-3 (Accurate Telemetry Classification)**: `permissionCacheUsage` MUST record `cache_hit="true"` if and only if authorization resolved from `permCache` with zero store calls, and `cache_hit="false"` on cache miss. Render-service identities (`types.TypeRenderService`) MUST be documented as cache-bypassing.
  * *Given* an authorization check resolved via `permCache`, *When* recording metrics, *Then* `permissionCacheUsage` increments with `cache_hit="true"`.
- **FR-4 (NoopCache Contract Verification)**: `NoopCache` (`rbac.go:239-251`) MUST implement `cache.Cache` at compile time and return `cache.ErrNotFound` on `Get` without generating gRPC errors in callers.
  * *Given* an in-process client configured with `NoopCache`, *When* sequential requests are executed, *Then* each request MUST pass through to `authzv1.AuthzServiceServer`.

### Non-Functional Requirements
- **Performance Budget**: `BenchmarkService_Check` MUST achieve ≤ 5 µs/op and ≤ 2 heap allocs/op on cached hits (`-benchmem`). Monitored production p99 latency target: ≤ 2ms.
- **Reliability & DB Protection**: N distinct denied requests under a warm `permCache` MUST produce `fakeStore.calls` delta == 0.
- **Security & Privacy**: Strict tenant isolation by namespace; fail-closed authorization semantics; zero cross-identity permission leakage.
- **Accessibility & i18n**: `N/A: Internal backend gRPC service with no UI or localized content.`
- **Cost Envelope**: Compute and memory neutral; cache TTL bounded at 30s (`shortCacheTTL`).

### Invariants & Architecture Compliance
- Conforms to Vertical Slice Architecture (`01-architecture.md §1`). The authz domain encapsulates all caching and stores.
- Single Source of Truth: An identity's permission state per action MUST have exactly one cache representation (`permCache`). Secondary denial caches are prohibited.

### Engineering Standards Compliance
- **00 Manifest**: Modular index followed.
- **01 Architecture §2.1 & §4**: Domain isolation maintained; dependencies flow inward.
- **02 Coding Practices §1.1 (SRP)**: `Check` simplified by removing secondary denial cache and fallthrough SQL logic.
- **02 Coding Practices §3 (File Size Limits)**: `rbac.go` (251 lines) and `service.go` (724 lines) exceed 250-line limit. `rbac.go` MUST be reduced under 250 lines via cleanup or carry top-line justification: `// Deliberately exceeds 250 lines: contains gRPC client factories and transport wrappers.`
- **02 Coding Practices §6 (Testing)**: Unit tests verify functional core with strict mock call assertions.
- **03 Documentation §1**: Brief and PRD maintained under 250 lines per logical unit.

### Standards & Compliance
- **Security**: Fail-closed authorization; missing permissions evaluate to `Allowed: false`.
- **Rollback Safety**: Reverting commit `0a82bd1af2c327c5069e359253e34d93b08870eb` restores previous client caching without migrations.

### Test Plan
- **TP-1 (Authoritative Warm Cache Denial)**: Invert `TestService_CacheCheck/Fallback to the database on outdated cache` (`service_test.go:947-972`). Seed `permCache` with `dash1: true`. Request `dash2`. Assert `Allowed: false` and `fakeStore.calls` delta == 0.
- **TP-2 (Flawed Test Deletion)**: Delete `TestService_CacheCheck/Should deny on explicit cache deny entry` (`service_test.go:973-996`).
- **TP-3 (NoopCache Interface & Pass-Through)**: In `rbac.go`, add `var _ cache.Cache = (*NoopCache)(nil)`. In `service_test.go`, add `TestProvideAuthZClient_NoopCache` asserting two consecutive `Check` requests both reach the server.
- **TP-4 (Benchmark Suite)**: Add `BenchmarkService_Check` in `service_test.go` with `-benchmem` asserting ≤ 5 µs/op and ≤ 2 allocs/op on cached hits.
- **TP-5 (Telemetry Verification)**: Assert `permissionCacheUsage` records `cache_hit="true"` on warm denial, and `cache_hit="false"` on store read.

### Traceability
- FR-1 → TP-1 (`TestService_CacheCheck/AuthoritativeDenial`)
- FR-2 → TP-2 (`Deletion of permDenialCache tests`)
- FR-3 → TP-5 (`TestService_CacheCheck/TelemetryAccuracy`)
- FR-4 → TP-3 (`TestProvideAuthZClient_NoopCache`)
- NFR (Performance) → TP-4 (`BenchmarkService_Check`)

### Observability & Operability
- **Metrics**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}`, `iam_authz_direct_db_service_invalid_request_count{is_error, valid, verb, group, resource}`.
- **Alerts**: Alert on sustained 20% drop in cache hit ratio over 15 minutes or spike in `invalid_request_count{is_error="true"}`.
- **Runbook**: On permission anomalies, execute a rolling restart to clear in-memory `LocalCache`.

### Rollout, Flagging & Rollback
- **Rollout**: Standard binary deployment; no feature flags in diff scope.
- **Rollback**: Revert commit `0a82bd1af2c327c5069e359253e34d93b08870eb`.

### Dependencies & Supply Chain
`N/A: No new third-party dependencies introduced in this change.`

### Unverified Claims
- **Claim 1**: `authzlib.NewClient` treats `NoopCache.Get` returning `cache.ErrNotFound` as a clean cache miss without surfacing RPC errors.
  * *Verification*: TP-3 integration test driving `ProvideAuthZClient`.
- **Claim 2**: Renderer identity bypassing cache (`service.go:353-354`) does not degrade render throughput.
  * *Verification*: Benchmark rendering pipeline under synthetic load.

---

# Executive Summary

### Why This Feature & Why Now
Transitioning from client-side to server-side caching centralizes authorization state in Grafana's in-process RBAC engine, reducing redundant lookups across local callers.

### Council Findings & Objections
The Chief Engineer raised 6 valid objections, fully ratified by the Chief Architect:
1. `service_test.go:973-996` was a false positive test asserting against `false` in a map.
2. Denied checks bypassed warm cache to query SQL (`service.go:123-139`), creating an O(N) database denial vulnerability.
3. `userPermDenialCacheKey` suffered underscore collisions, risking false denials, and created an uncoordinated secondary cache.
4. Telemetry misclassified evaluations, deduplication was misunderstood, and nonexistent feature flags were referenced.
5. Latency percentiles lacked benchmark backing.
6. `NoopCache` lacked compile-time interface verification and pass-through tests.

### Chief Architect Final Ruling
**DO NOT SHIP AS IS.** The pull request must be revised to: eliminate `permDenialCache`, enforce warm `permCache` as the single authoritative source of truth for both grants and denials (with zero store calls on denial), invert `service_test.go:947`, delete `service_test.go:973`, add `var _ cache.Cache = (*NoopCache)(nil)` with integration tests, and add `BenchmarkService_Check`.