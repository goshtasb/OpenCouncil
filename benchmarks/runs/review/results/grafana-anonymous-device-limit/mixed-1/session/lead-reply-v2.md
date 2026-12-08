# Response to Objections

1. **Objection 1 (Premature cache insertion permits rejected devices on retry)**: Adopted (Ruling 1). In [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87), `a.localCache.SetDefault` executes before `CreateOrUpdateDevice`. On `ErrDeviceLimitReached`, the key persists in cache for 29 minutes, causing subsequent requests to hit [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L83-L85) and authenticate. Updated FR-04 and the Test Plan to mandate caching strictly after successful persistence, verified by `TestIntegrationDeviceService_limitNotCachedOnReject` (must fail on current code).
2. **Objection 2 (Missing header and unparseable IP bypass limit)**: Adopted (Ruling 2 / R1). Returning `nil` on missing header ([impl.go#L120-L122](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L122)) or unparseable IP ([impl.go#L125-L129](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L125-L129)) allows untracked access. Added FR-05: when `device_limit > 0`, missing `X-Grafana-Device-Id` or unparseable IP MUST fail authentication and insert 0 rows; when `device_limit == 0`, both authenticate untracked. Added corresponding test specifications.
3. **Objection 3 (Untyped error and missing HTTP 429 mapping)**: Adopted (Ruling 3 / R2). Replaced generic `fmt.Errorf` ([database.go#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L18)) with a typed error via `errutil.TooManyRequests("anonymous-device-limit", ...)` per 02 Coding Practices §5. Added FR-06: context handler and auth middleware MUST map this to HTTP 429 with stable code `anonymous-device-limit`, omitting configured limit and live count from the payload; non-quota auth failures remain HTTP 401.
4. **Objection 4 (Mutating SQL args slice corrupts retry queries)**: Adopted (Ruling 4). In [database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84), `args = append([]interface{}{query}, args...)` mutates outer slice state. On SQLite retries ([session.go#L86-L103](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/sqlstore/session.go#L86-L103)), query text is prepended repeatedly. Added requirement to construct query arguments immutably within the closure and test callback idempotency.
5. **Objection 5 (Broken Wire dependency injection)**: Adopted (Ruling 5). Changing `ProvideAnonDBStore` to `(db.DB, int64)` while retaining bindings in [wire.go#L375-L376](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375-L376) breaks DI. Added requirement to remove the dangling provider or inject cleanly via Wire, gating merge on `wire ./pkg/server` generation and `go build ./pkg/...`.
6. **Objection 6 (TOCTOU concurrency race and soft cap)**: Adopted (Ruling 6 / R3). Unlocked `CountDevices` then insert permits concurrent over-allocation. Updated FR-02 to mandate a transactional hard cap inside `WithTransactionalDbSession` acquiring DB-scoped advisory locks (`MySQL GET_LOCK`, Postgres `pg_advisory_xact_lock`, SQLite `BEGIN IMMEDIATE`). Added `TestIntegrationDeviceLimitHardCapUnderConcurrency` requirement ($\ge 20$ connections).
7. **Objection 7 (Synchronous tagging on hot path and unmeasured latency claims)**: Adopted (Ruling 7). In [client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44), tagging was forced synchronous even when `device_limit == 0`. Restored asynchronous goroutine with 2-minute timeout for `device_limit == 0`; retained synchronous execution only when `device_limit > 0`. Replaced unverified millisecond claims with `BenchmarkAnonymous_Authenticate`.
8. **Objection 8 (Test coverage gaps)**: Adopted (Ruling 8). Added requirements for unit tests in [client_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client_test.go#L19-L55) asserting `ErrDeviceLimitReached` propagation, `TestIntegrationAnonStore_UpdateAtLimit` for FR-03, and at-limit rejection for expired devices (>30 days).
9. **Objection 9 (False statements, premature claims, and invented scope)**: Adopted (Ruling 9). Clarified that updating `device_limit` requires a service restart. Dropped uninstrumented metric `grafana_anonymous_device_limit_exceeded_total`. Removed premature consensus claims. Updated runbook status to 429.
10. **Objection 10 (Missing configuration documentation)**: Adopted (Ruling 10). Added requirement to document `device_limit = 0` under `[auth.anonymous]` in [defaults.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) and [sample.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/sample.ini#L570) per 03 Documentation §6.

=== REVISED DOCUMENT ===

# Product Brief

## Executive Summary
Grafana instances allowing anonymous access face unbounded database growth and connection exhaustion from public traffic. This change introduces a 30-day rolling device quota (`auth.anonymous.device_limit`). While existing active devices refresh normally, new devices exceeding capacity receive HTTP 429, protecting instance resources without altering non-anonymous authentication.

## Problem Statement & Impact
Unmetered anonymous access allows infinite unique client registrations in `anon_device`. Operators hosting public dashboards risk storage bloat and database connection exhaustion. An enforceable quota protects infrastructure while preserving legitimate recurring sessions.

## Solution & Scope
- **In Scope**:
  - Setting `[auth.anonymous] device_limit` in [setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375) and documentation in [defaults.ini](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581).
  - Synchronous transactional quota enforcement on `Authenticate()` when `device_limit > 0`.
  - Refresh of existing devices within a 30-day rolling window (`30 * 24 * time.Hour`).
  - Mapping quota rejections to HTTP 429 with error code `anonymous-device-limit`.
  - Asynchronous background tagging when `device_limit == 0`.
- **Explicitly Out of Scope**:
  - UI administration or dashboard management of registered anonymous devices.
  - Granular per-user or per-role throttling.
  - Schema migrations (relies strictly on existing `anon_device` schema).

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Operator Capacity Control)**: When hosting public dashboards, I want to cap active anonymous devices at `N`, so that client spikes cannot exhaust database capacity.
- **JTBD 2 (Returning Anonymous Viewer)**: When revisiting within 30 days during peak load, I want my active session refreshed so dashboard access remains uninterrupted.

## Success Metrics
- **North Star**: 100% adherence to `device_limit` under concurrent spikes without database degradation.
- **Guardrail Metrics**:
  - Authenticated (non-anonymous) login latency regression = 0ms.
  - Authenticate latency regression when `device_limit == 0` = 0ms (async path preserved).
- **Instrumentation**: HTTP 429 response counters and authn failure logs.

## Risks & Mitigations
- **Header Omission Bypass**: Unauthenticated clients omit `X-Grafana-Device-Id`. *Mitigation*: Fail closed on missing header when `device_limit > 0` (Ruling R1).
- **Concurrency TOCTOU Overrun**: Concurrent requests bypass read-then-write checks. *Mitigation*: Database-scoped transactional locks (Ruling R3).
- **Hot-Path Latency**: Synchronous DB queries on every anonymous request. *Mitigation*: Maintain asynchronous tagging when `device_limit == 0`; 29-minute local caching after successful DB writes.
- **Vendor Risk**: N/A: No third-party vendors or external SaaS providers introduced.

## Key Assumptions & Chief Architect Rulings
- **R1 (Header Presence)**: Missing/empty `X-Grafana-Device-Id` or unparseable IP MUST fail authentication when `device_limit > 0`; MUST authenticate untracked when `device_limit == 0`.
- **R2 (Error Mapping)**: Exceeding quota MUST return typed HTTP 429 with code `anonymous-device-limit`, omitting configured limits and live counts from the response body.
- **R3 (Concurrency Hard Cap)**: When `device_limit > 0`, quota enforcement MUST acquire database-scoped locks inside `WithTransactionalDbSession` (`GET_LOCK` for MySQL, advisory lock for Postgres, `BEGIN IMMEDIATE` for SQLite) before counting active devices.

---

# PRD

## Verified Baseline
- **Base Commit**: `bdf895658f9bae5c7ecbc76a5e0b7c9454152ac8` | **Review Commit**: `0e8f42c6eaa432ae8907b39bfd88c10ad592fc35`.
- **Files Modified (11)**: [config.ts (data)](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-data/src/types/config.ts#L200), [config.ts (runtime)](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-runtime/src/config.ts#L97), [frontend_settings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/api/dtos/frontend_settings.go#L195), [frontendsettings.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/api/frontendsettings.go#L198), [database.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L13-L118), [database_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database_test.go#L51-L70), [api.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/api/api.go#L18), [client.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44-L50), [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43-L98), [impl_test.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl_test.go#L113-L155), [setting.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L375).
- **Dependencies**: No external dependencies added.

## Functional Requirements
- **FR-01 (Configuration Parsing)**: The system MUST read `auth.anonymous.device_limit` as `int64` defaulting to `0` (unlimited) in [setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655).
- **FR-02 (Hard Cap Enforcement)**:
  - *Given* `device_limit > 0` and active devices in `[now - 30d, now + 1m]` $\ge$ `device_limit`,
  - *When* an unrecorded device attempts authentication,
  - *Then* `CreateOrUpdateDevice` MUST execute within a transactional lock, return typed `ErrDeviceLimitReached`, and insert no row.
- **FR-03 (Existing Device Refresh)**:
  - *Given* `device_limit > 0` and active devices $\ge$ `device_limit`,
  - *When* an existing device with `updated_at` within the last 30 days authenticates,
  - *Then* `updateDevice` MUST update `updated_at` to `now` and return `nil`.
- **FR-04 (Post-Commit Cache Integrity)**:
  - *Given* an authentication attempt,
  - *When* `CreateOrUpdateDevice` returns an error,
  - *Then* `tagDeviceUI` MUST NOT insert the key into `localCache`.
- **FR-05 (Identity Validation per R1)**:
  - *Given* `device_limit > 0`,
  - *When* `X-Grafana-Device-Id` is missing/empty OR remote IP fails parsing,
  - *Then* `TagDevice` MUST return an error, insert 0 rows, and fail authentication.
  - *Given* `device_limit == 0`,
  - *When* header is missing OR IP is unparseable,
  - *Then* authentication MUST succeed untracked.
- **FR-06 (HTTP 429 Status per R2)**:
  - *Given* an authentication failure caused by `ErrDeviceLimitReached`,
  - *When* handled by `ContextHandler`,
  - *Then* the response MUST be HTTP 429 with JSON body `{"message": "anonymous device limit reached", "code": "anonymous-device-limit"}`, omitting configured limit and live count.

## Non-Functional Requirements
- **NFR-Performance**: When `device_limit == 0`, `TagDevice` MUST run asynchronously via background goroutine. When `device_limit > 0`, `BenchmarkAnonymous_Authenticate` regression on cache hit MUST be $\le 0.1\text{ms}$.
- **NFR-Reliability**: SQL query arguments in [database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84) MUST be constructed immutably inside the session closure to prevent argument accumulation across SQLite retries.
- **NFR-Security**: Missing identification headers MUST fail closed when `device_limit > 0`. Error payloads MUST NOT leak internal capacity metrics.
- **NFR-Accessibility**: N/A: Backend authentication changes without UI modifications.
- **NFR-i18n**: N/A: No localized strings or locale-specific schemas introduced.
- **NFR-Cost**: N/A: Constrains database storage growth without new infrastructure overhead.

## Invariants & Architecture Compliance
- **Dependency Injection**: Services MUST register cleanly via Wire. The legacy `ProvideAnonDBStore` binding in [wire.go#L375-L376](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375-L376) must be removed or updated.
- **Transactional Atomicity**: Read-check-insert cycles MUST be protected by database-level locks across all supported database engines (`migrator.MySQL`, `migrator.Postgres`, `migrator.SQLite`).

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Manual instantiation in [impl.go#L43](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L43) while leaving stale providers in `wire.go` violates module boundaries. Provider contracts must match runtime usage.
- **02 Coding Practices §1.1 (SRP)**: Caching side effects must be isolated to confirmed database persistence.
- **02 Coding Practices §3 (File Size Limits)**: All modified files remain under the 250-line ceiling ([database.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go) is 185 lines, [impl.go](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go) is 182 lines).
- **02 Coding Practices §5 (Error Handling)**: Typed error `errutil.TooManyRequests` replaces raw `fmt.Errorf`.
- **02 Coding Practices §6 (Testing Expectations)**: Mandates unit tests for `Authenticate()` quota rejections and integration tests for concurrent hard-cap enforcement.
- **03 Documentation §6 (Config Documentation)**: Mandates documenting `device_limit = 0` in [defaults.ini#L581](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) and [sample.ini#L570](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/sample.ini#L570).

## Standards & Compliance
- **Security**: Hard cap prevents DoS exhaustion attacks. HTTP 429 prevents oracle timing attacks.
- **Privacy**: Retains ClientIP and User-Agent solely for active device attribution.
- **Reliability & Rollback**: Setting `device_limit = 0` restores unmetered access upon service restart.

## Test Plan
- **Repro Tests**:
  - `TestIntegrationDeviceService_limitNotCachedOnReject`: With `device_limit=1`, call `TagDevice` twice with an unrecorded device. Both calls MUST return `ErrDeviceLimitReached` (fails on current code).
  - `TestIntegrationRetrySQLArgsInvariance`: Invoke SQLite update closure twice; assert arguments slice is identical.
- **Hard Cap Concurrency**:
  - `TestIntegrationDeviceLimitHardCapUnderConcurrency`: Set DB pool $\ge 20$. Repeat 5 times: 20 concurrent new device IDs with `device_limit=1` yields exactly 1 success, 19 `ErrDeviceLimitReached`, and `CountDevices` = 1.
- **Identity Tests (R1)**:
  - Assert missing header or invalid IP returns error and 0 rows with `device_limit=1`; succeeds untracked with `device_limit=0`.
- **Refresh & Expiry**:
  - `TestIntegrationAnonStore_UpdateAtLimit`: Existing device in window refreshes successfully at limit.
  - `TestIntegrationAnonStore_ExpiredRejectedAtLimit`: Device older than 30 days is rejected at limit.
- **Automated Suite & Build Gates**:
  - `wire ./pkg/server` and `go build ./pkg/...` MUST pass without compilation errors.
  - Context handler test verifying HTTP 429 and absence of limit numbers in JSON response.

## Traceability
| Requirement | Implementation Target | Verification Test |
| :--- | :--- | :--- |
| FR-01 (Config) | [setting.go#L1655](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/setting/setting.go#L1655), [defaults.ini#L581](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/conf/defaults.ini#L581) | `setting_test.go` |
| FR-02 (Hard Cap) | [database.go#L105-L118](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L105-L118) | `TestIntegrationDeviceLimitHardCapUnderConcurrency` |
| FR-03 (Refresh) | [database.go#L73-L103](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L73-L103) | `TestIntegrationAnonStore_UpdateAtLimit` |
| FR-04 (Cache Safety) | [impl.go#L80-L98](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L80-L98) | `TestIntegrationDeviceService_limitNotCachedOnReject` |
| FR-05 (Identity R1) | [impl.go#L118-L135](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L118-L135) | `TestAnonDeviceService_MissingIdentity` |
| FR-06 (HTTP 429 R2) | `pkg/services/contexthandler` | `TestContextHandler_DeviceLimitExceeded` |

## Observability & Operability
- **Telemetry**: HTTP 429 responses logged under `auth.anonymous.deviceLimitExceeded`.
- **SLI/SLO**: Monitor `authn.failedAuth` for quota exhaustion trends.
- **Runbook**: If valid traffic receives 429s, set `[auth.anonymous] device_limit = 0` and restart Grafana.

## Rollout, Flagging & Rollback
- **Rollout**: Default `device_limit = 0` preserves legacy behavior. Enable via config.
- **Kill Switch**: Set `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0` and restart the Grafana process.
- **Rollback**: Clean revert of the 11 commits; zero database schema rollbacks.

## Dependencies & Supply Chain
- N/A: No new dependencies or external packages added.

## Unverified Claims
- *Claim 1*: Frontend consumption of `anonymousDeviceLimit` in [config.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/packages/grafana-data/src/types/config.ts#L200) is handled outside repository. *Verification*: Static grep across UI repos before merge.
- *Claim 2*: Synchronous DB tagging latency is negligible. *Verification*: Run `BenchmarkAnonymous_Authenticate` under concurrent load.

---

# Executive Summary

The proposed PR introduces a 30-day device quota for anonymous access. **The Council Lead and Chief Architect rule: REJECT DIFF — DO NOT SHIP AS IS.**

### Critical Deficiencies Requiring Remediation
1. **Cache Poisoning ([impl.go#L87](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L87))**: Caching keys prior to database writes permits rejected devices on subsequent requests. Fix: cache only upon committed DB write.
2. **Quota Bypasses ([impl.go#L120-L129](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/impl.go#L120-L129))**: Missing headers or unparseable IPs bypass tracking entirely. Fix: fail closed with an error when `device_limit > 0` (Ruling R1).
3. **Missing HTTP 429 Status ([database.go#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L18))**: Quota rejections yield generic 401s. Fix: typed `errutil.TooManyRequests` returning 429 with code `anonymous-device-limit` (Ruling R2).
4. **Corrupting SQL Retry Args ([database.go#L84](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L84))**: Mutating slices inside session closures breaks SQLite retries. Fix: allocate arguments immutably.
5. **Concurrency TOCTOU Overrun ([database.go#L108-L117](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/anonstore/database.go#L108-L117))**: Read-then-insert lacks transaction locks. Fix: database-scoped locking inside `WithTransactionalDbSession` (Ruling R3).
6. **Broken Wire DI & Sync Hot Path ([wire.go#L375](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/server/wire.go#L375), [client.go#L44](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.kRKc7y/h/projects/app-34913d00/review-worktrees/1794766820393-95371/pkg/services/anonymous/anonimpl/client.go#L44))**: Stale Wire providers break server builds; unmetered requests are penalized with synchronous DB queries. Fix: repair DI bindings; restore async goroutine for `device_limit == 0`.

The branch must be updated with these fixes and pass all required concurrency and unit tests before approval.