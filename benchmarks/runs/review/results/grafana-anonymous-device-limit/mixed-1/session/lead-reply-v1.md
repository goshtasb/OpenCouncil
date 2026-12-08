QUESTION FOR ARCHITECT: When auth.anonymous.device_limit > 0 and a client sends no X-Grafana-Device-Id header, should the server reject anonymous authentication, fall back to a server-side device fingerprint (e.g. IP + User-Agent hash), or allow untracked access?
QUESTION FOR ARCHITECT: When anonymous device limit is exceeded, should ContextHandler map the error to HTTP 429 (Too Many Requests) with a descriptive payload or retain generic HTTP 401 (Unauthorized)?

# Product Brief

## Problem Statement & Impact
Grafana instances enabling anonymous access (`auth.anonymous.enabled = true`) currently accept unlimited unique client connections. Operators running public or semi-public dashboards face database exhaustion and resource runaway from unbounded anonymous sessions. The change attempts to enforce an active 30-day device quota (`device_limit`) to protect instance capacity.

## Solution & Scope
- **In Scope**:
  - Configuration setting `[auth.anonymous] device_limit` in [pkg/setting/setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375).
  - Enforcing device quota against the `anon_device` table over a rolling 30-day window (`30 * 24 * time.Hour`).
  - Permitting existing, non-expired devices to refresh their session while rejecting new devices once `device_limit` is reached.
  - Forwarding `anonymousDeviceLimit` to frontend settings DTO.
- **Explicitly Out of Scope**:
  - UI management or dashboard administration of active anonymous devices.
  - Granular per-user or per-role throttling.
  - Database schema changes (uses existing `anon_device` schema).

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Operator Capacity Control)**: When hosting public dashboards, I want to limit total distinct anonymous devices to `N`, so that my Grafana database and compute resources cannot be exhausted by unbounded unique visitors.
- **JTBD 2 (Returning Anonymous Viewer)**: When revisiting a dashboard as an established anonymous user within 30 days, I want continued dashboard access even when the instance is at peak device capacity.

## Success Metrics
- **North Star**: Zero instances of database or memory exhaustion from anonymous session registration spikes when `device_limit` is configured.
- **Guardrail Metrics**:
  - Authenticated user p99 latency regression ≤ 0ms (no impact on non-anonymous traffic).
  - Anonymous session validation p95 latency ≤ 5ms on cache hits.
- **Instrumentation**: Usage stat `stats.anonymous.device.ui.count` and `authn.failedAuth` counter.

## Risks & Mitigations
- **Bypass via Header Omission**: Clients omitting `X-Grafana-Device-Id` bypass tracking completely ([pkg/services/anonymous/anonimpl/impl.go#L120-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L122)). *Mitigation*: Fall back to hashed ClientIP + User-Agent or reject anonymous auth if device ID is mandatory.
- **Cache Poisoning Bypass**: Premature local cache insertion on line 87 permits blocked devices on retry. *Mitigation*: Populate cache strictly after successful DB write.
- **Auth Path Blocking**: Moving DB count and writes into synchronous `Authenticate()` adds DB latency to the hot path ([pkg/services/anonymous/anonimpl/client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44)). *Mitigation*: Bound DB timeouts and optimize indexing.
- **Vendor Risk**: N/A: No third-party vendors or external SaaS providers introduced.

## Key Assumptions & Chief Architect Rulings
- **Assumptions**: `device_limit = 0` preserves legacy behavior (unlimited devices). `X-Grafana-Device-Id` is supplied by the Grafana frontend via FingerprintJS.
- **Chief Architect Ruling**: **REJECT DIFF — DO NOT SHIP AS IS**. The change introduces critical functional flaws (cache poisoning bypass, unauthenticated header omission bypass, TOCTOU race conditions), breaks Wire dependency injection ([pkg/server/wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375)), leaks dead code to the frontend, and omits settings documentation.

---

# PRD

## Verified Baseline
- **Base Commit**: `bdf895658f9bae5c7ecbc76a5e0b7c9454152ac8` | **Review Commit**: `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`.
- **Files Modified (11)**:
  - Frontend: `packages/grafana-data/src/types/config.ts`, `packages/grafana-runtime/src/config.ts`.
  - Backend API: `pkg/api/dtos/frontend_settings.go`, `pkg/api/frontendsettings.go`.
  - Settings: `pkg/setting/setting.go`.
  - Service: `pkg/services/anonymous/anonimpl/anonstore/database.go`, `database_test.go`, `api/api.go`, `client.go`, `impl.go`, `impl_test.go`.
- **Dependencies**: No new external dependencies added.

## Functional Requirements
- **FR-01 (Configuration Parsing)**: The system MUST read `auth.anonymous.device_limit` as an `int64` defaulting to `0` (disabled/unlimited) in [pkg/setting/setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655).
- **FR-02 (Capacity Enforcement)**:
  - *Given* `device_limit > 0` and total active 30-day devices in `anon_device` is $\ge$ `device_limit`,
  - *When* an unregistered `X-Grafana-Device-Id` attempts authentication,
  - *Then* `CreateOrUpdateDevice` MUST return `ErrDeviceLimitReached` and `Authenticate()` MUST fail.
- **FR-03 (Existing Device Refresh)**:
  - *Given* `device_limit > 0` and total active devices is $\ge$ `device_limit`,
  - *When* an existing device with `updated_at` within the last 30 days connects,
  - *Then* `updateDevice` MUST update `updated_at` to `time.Now()` and return no error.
- **FR-04 (Cache Coherence on Failure)**:
  - *Given* an anonymous request rejected by `ErrDeviceLimitReached`,
  - *When* subsequent requests arrive from that same device ID,
  - *Then* `localCache` MUST NOT have cached the device ID, and subsequent requests MUST continue to be rejected.

## Non-Functional Requirements
- **NFR-Performance**: Anonymous authentication with local cache hit MUST resolve in $\le 1\text{ms}$. Cache-miss DB transaction MUST complete in $\le 20\text{ms}$ at p95.
- **NFR-Reliability**: DB retries in `updateDevice` MUST NOT mutate shared query slice arguments ([pkg/services/anonymous/anonimpl/anonstore/database.go#L80-L85](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L80-L85)).
- **NFR-Security**: Clients MUST NOT bypass device limits by omitting the `X-Grafana-Device-Id` header.
- **NFR-Accessibility**: N/A: Backend authentication and rate-limiting change with no user-facing UI modifications.
- **NFR-i18n**: N/A: No internationalized strings or locale-specific data introduced.
- **NFR-Cost**: Zero infrastructure cost delta; bounds DB storage growth.

## Invariants & Architecture Compliance
- **Dependency Injection**: Services MUST register via Wire without dangling or unbound parameters. Direct instantiation in [pkg/services/anonymous/anonimpl/impl.go#L43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43) while leaving [pkg/server/wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375) violates DI consistency.
- **Cache Correctness**: Cache insertions MUST represent verified persistence, not speculative attempts.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Direct instantiation of `ProvideAnonDBStore` bypasses the DI boundary declared in `pkg/server/wire.go`.
- **02 Coding Practices §1.1 (SRP)**: `tagDeviceUI` violates SRP and consistency by recording cache hits before side-effecting persistence completes.
- **02 Coding Practices §3 (File Size Limits)**: All 11 changed files remain under the 250-line limit (`database.go` is 185 lines, `impl.go` is 182 lines, `client.go` is 80 lines).
- **02 Coding Practices §6 (Testing Expectations)**: Breached. Unit tests for `Authenticate()` with `ErrDeviceLimitReached` are absent in `client_test.go`.
- **03 Documentation §6**: Breached. Configuration option `device_limit` is missing from `conf/defaults.ini`.

## Standards & Compliance
- **Security**: Device fingerprinting prevents unauthorized capacity exhaustion. However, client-generated IDs permit spoofing.
- **Privacy**: Stores IP and User-Agent with 61-day retention (`DeleteDevicesOlderThan`).
- **Reliability & Rollback**: Safe revert path via setting `device_limit = 0` without restarts or migrations.

## Test Plan
- **Repro Test (Cache Poisoning)**: Test `TagDevice` when `s.deviceLimit = 1`. First call with new device fails with `ErrDeviceLimitReached`. Second call with identical device ID MUST fail, not succeed via cache hit.
- **Repro Test (Wire Gen)**: Verify `make gen-go` or `wire ./pkg/server` completes without unresolved dependencies.
- **Automated Unit Suite**: Add tests in `client_test.go` verifying `Authenticate()` returns `ErrDeviceLimitReached` and logs warning.
- **Regression Gates**: `anonstore/database_test.go`, `anonimpl/impl_test.go`, and `anonimpl/client_test.go`.

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-01 (Setting) | `pkg/setting/setting.go:1655` | `setting_test.go` |
| FR-02 (Limit Reached) | `anonstore/database.go:110-117` | `TestIntegrationBeyondDeviceLimit` |
| FR-03 (Existing Refresh) | `anonstore/database.go:73-103` | `TestIntegrationAnonStore_UpdateAtLimit` (New) |
| FR-04 (Cache Safety) | `anonimpl/impl.go:80-97` | `TestAnonDeviceService_CachePoisoning` (New) |

## Observability & Operability
- **Telemetry**: Add counter metric `grafana_anonymous_device_limit_exceeded_total`.
- **SLI/SLO**: Monitor `authn.failedAuth` error rate.
- **Runbook**: If legitimate anonymous users encounter 401 errors, set `[auth.anonymous] device_limit = 0` to disable quota instantly.

## Rollout, Flagging & Rollback
- **Rollout**: Default `device_limit = 0` (feature dormant). Operators opt in by setting a positive integer.
- **Kill Switch**: Set `device_limit = 0` in INI or environment variable `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0`.
- **Rollback**: Clean git revert of the 11 files; zero database schema rollbacks required.

## Dependencies & Supply Chain
- N/A: No new external libraries or packages added.

## Unverified Claims
- *Claim 1*: "Behavior is handled outside this repository / in the frontend." The diff modifies `packages/grafana-data` and `packages/grafana-runtime` to expose `anonymousDeviceLimit`, but no frontend code consumes it. *Verification*: Grep codebase for `config.anonymousDeviceLimit` usage.
- *Claim 2*: "Tagging is safe on the synchronous request path." Moving `TagDevice` from a background goroutine to `client.go:44` assumes negligible DB latency. *Verification*: Benchmark `Authenticate()` throughput under concurrent cache misses.

---

# Executive Summary

The proposed change adds a configurable `device_limit` to Grafana's anonymous authentication to guard against capacity exhaustion. While the intent addresses a legitimate operational problem, **the Engineering Council unanimously rules: DO NOT SHIP AS IS**.

### Critical Defect Summary
1. **Cache Poisoning Defect ([impl.go:87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87))**: `tagDeviceUI` caches the device key in memory *before* calling `CreateOrUpdateDevice`. When a request is rejected for exceeding the device limit, the key remains cached. On the device's immediate next request, the cache hit bypasses database checks and grants authentication, rendering the limit useless.
2. **Trivial Header Omission Bypass ([impl.go:120](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120))**: Requests without `X-Grafana-Device-Id` immediately return `nil` and authenticate without being counted or restricted.
3. **Broken Dependency Injection ([wire.go:375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375))**: `ProvideAnonDBStore` now expects `deviceLimit int64`, breaking Wire server compilation.
4. **Auth Hot-Path Latency ([client.go:44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44))**: Converting device tagging from an asynchronous goroutine to a blocking synchronous call executes full DB table counts on cache misses directly in the request authentication path.
5. **Dead Frontend Code & Missing Docs**: Exposes `anonymousDeviceLimit` to frontend settings with zero UI implementation, and omits the setting from `conf/defaults.ini`.

The branch requires remediation of cache sequencing, header validation, Wire bindings, and unit test coverage before re-review.