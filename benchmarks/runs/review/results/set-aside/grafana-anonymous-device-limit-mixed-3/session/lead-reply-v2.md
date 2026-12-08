# Response to Objections

1. **Objection 1 & Ruling 1 (Testable Performance NFR & Query Count)**: **Adopted.** Removed unmeasured millisecond latency ceilings (`< 1ms`, `< 10ms`, `< 5ms`). Specified `BenchmarkTagDevice_cached` in `pkg/services/anonymous/anonimpl/impl_test.go` using a query-counting `db.DB` wrapper that asserts `0` SQL queries on a `localCache` hit and `<= 2` SQL queries on a cache miss, and added a Traceability row.
2. **Objection 2 & Ruling 2 (Verifiable Rejection Signal & North Star Gate)**: **Adopted.** Replaced the unobservable metric claim with a tested log signal: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST emit `a.log.Warn("Failed to tag anonymous session", "reason", "device_limit", "error", err)` on device-limit rejection, asserted in `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate`, with FR-3, FR-4, and FR-6 tests serving as the North Star acceptance gate.
3. **Objection 3, Ruling 3 & Ruling R1 (Fail-Closed Headerless & Unparseable-IP Requests)**: **Adopted.** Added **FR-6** with Given/When/Then: when `cfg.AnonymousDeviceLimit > 0`, `TagDevice` (`pkg/services/anonymous/anonimpl/impl.go:118-129`) and `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST fail closed (returning `nil` identity and non-nil error) if `X-Grafana-Device-Id` is empty or `web.RemoteAddr(httpReq)` fails IP parsing; when `cfg.AnonymousDeviceLimit == 0`, both remain on the current success path.
4. **Objection 4 & Ruling 4 (Strip `Header.Clone` Clause from FR-4)**: **Adopted.** Removed the `httpReqCopy.Header.Clone()` optimization clause from FR-4.
5. **Objection 5 & Ruling 5 (Single Guarded Write & N-Goroutine Concurrency Test)**: **Adopted.** Updated FR-2 and the Reliability & Concurrency NFR to specify one guarded upsert write (`INSERT INTO anon_device ... SELECT ... WHERE (SELECT COUNT(*) ...) < ? OR EXISTS (...)`) inside `WithTransactionalDbSession` across SQLite, MySQL (`FOR UPDATE` + `ON DUPLICATE KEY UPDATE`), and Postgres (`LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` + `ON CONFLICT (device_id) DO UPDATE`), returning `ErrDeviceLimitReached` when `RowsAffected() == 0`. Added `TestIntegrationConcurrentDeviceLimit` (`N` goroutines at `limit - 1` asserting stored count `<= limit`) to the Test Plan and Traceability table.
6. **Objection 6 & Ruling 6 (Explicit Wire Signature & Blocking Merge Gate)**: **Adopted.** Updated FR-5 to specify `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (`database.go:52`) and restore `anonStore anonstore.AnonStore` injection in `ProvideAnonymousDeviceService` (`impl.go:36-43`, `pkg/server/wire.go:375-376`), and added `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` as a blocking CI gate. Also consolidated the 30-day constant into `anonstore.AnonymousDeviceExpiration` and noted keeping the `errD` log fix (`impl.go:113`) in a separate commit.

=== REVISED DOCUMENT ===
# Product Brief

## Executive Summary
Commit `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` adds `[auth.anonymous] device_limit` (`pkg/setting/setting.go:375,1655`) to cap concurrent anonymous UI devices within a 30-day rolling window (`pkg/services/anonymous/anonimpl/anonstore/database.go:16,109-118`). The diff **must not ship as is**: `tagDeviceUI` caches rejected devices before writing to the DB (`pkg/services/anonymous/anonimpl/impl.go:87-95`), headerless/unparseable-IP requests bypass the cap (`impl.go:119-129`), `conf/defaults.ini` omits `device_limit` breaking `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` (`pkg/setting/setting.go:687-702`), `CreateOrUpdateDevice` can overshoot under concurrent inserts (`database.go:109-155`), and Wire DI is broken (`pkg/server/wire.go:375-376`, `database.go:52`).

## Problem Statement & Impact
Operators enabling `[auth.anonymous] enabled = true` previously had no hard cap on active anonymous devices (`pkg/services/anonymous/anonimpl/impl.go:67-78`). The proposed diff fails to enforce that cap:
1. **Cache-on-error bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`)**: `tagDeviceUI` inserts `device.CacheKey()` into `localCache` for 29 minutes (`impl.go:42,87`) *before* `a.anonStore.CreateOrUpdateDevice(ctx, device)` (`impl.go:93`). A rejected device hits `localCache` on its second request (`impl.go:83`), gets `nil`, and authenticates (`pkg/services/anonymous/anonimpl/client.go:44-58`).
2. **Fail-open unidentifiable requests (`pkg/services/anonymous/anonimpl/impl.go:119-129`)**: Requests missing `X-Grafana-Device-Id` or with unparseable `RemoteAddr` return `nil`, bypassing `device_limit`.
3. **Broken env override & Wire DI (`pkg/setting/setting.go:687-702`, `conf/defaults.ini:581-592`, `pkg/server/wire.go:375-376`)**: `applyEnvVariableOverrides` ignores `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` because `device_limit` is absent from `conf/defaults.ini`, and `ProvideAnonDBStore(sqlStore db.DB, deviceLimit int64)` (`database.go:52`) breaks Wire generation.
4. **Concurrent insert overshoot (`database.go:109-155`)**: Separate `CountDevices` and `INSERT` sessions allow concurrent requests at `limit - 1` to exceed `deviceLimit`.

## Solution & Scope
- **In Scope**:
  - Declare `device_limit = 0` in `conf/defaults.ini:593` and `;device_limit = 0` in `conf/sample.ini:582`; read in `pkg/setting/setting.go:1655`.
  - Enforce `deviceLimit > 0` via a single guarded upsert write in `AnonDBStore.CreateOrUpdateDevice` (`database.go:72-156`) and fail closed in `TagDevice`/`Anonymous.Authenticate` (`impl.go:118-151`, `client.go:44-50`) when `device_limit > 0` and `X-Grafana-Device-Id` is missing or `RemoteAddr` is unparseable.
  - Populate `localCache` (`impl.go:80-98`) **only after** `CreateOrUpdateDevice` returns `nil`, and delete the cache entry on `untagDevice` (`impl.go:100-115`).
  - Restore Wire DI with `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` (`database.go:52`, `impl.go:36-43`) and expose `anonymousDeviceLimit` in `FrontendSettingsDTO` (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`, `packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
- **Out of Scope**:
  - Frontend UI components consuming `config.anonymousDeviceLimit` (none exist in `public/`).

## User Journeys & Jobs-to-be-Done
- **Instance Operator**: Sets `[auth.anonymous] device_limit = N` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=N` (prioritized via WSJF: high cost of delay from fail-open anonymous access, small localized fix).
- **Returning Active Anonymous Device**: Authenticates when `count >= device_limit` if its `device_id` was updated within the last 30 days (`database.go:73-103`).
- **New or Unidentifiable Request Beyond Limit**: Rejected with `nil` identity and logged with `reason=device_limit` (`client.go:44-50`).

## Success Metrics
- **North Star**: 0 unauthorized anonymous authentications admitted when active 30-day devices `>= AnonymousDeviceLimit` or when `X-Grafana-Device-Id`/`RemoteAddr` is invalid while `AnonymousDeviceLimit > 0` (acceptance gate: FR-3, FR-4, and FR-6 test suite; runtime signal: structured warning log with `"reason", "device_limit"` in `pkg/services/anonymous/anonimpl/client.go:46`, verified by `TestAnonymous_Authenticate`).
- **Guardrail Metrics**: `0` SQL queries on cached `TagDevice` hits and `<= 2` SQL queries on cache misses, measured by `BenchmarkTagDevice_cached` in `pkg/services/anonymous/anonimpl/impl_test.go`.

## Risks & Mitigations
- **First-Load Header Absence (`public/app/core/services/backend_srv.ts:95-103,161`)**: Failing closed on missing `X-Grafana-Device-Id` when `device_limit > 0` rejects requests sent before `FingerprintJS` attaches the header. *Mitigation*: Enforce fail-closed behavior only when `AnonymousDeviceLimit > 0` per Ruling R1; keep `AnonymousDeviceLimit == 0` on the existing path.
- **Concurrent Insert Race (`database.go:109-155`)**: Concurrent requests at `limit - 1` can overshoot under `READ COMMITTED`. *Mitigation*: Execute a single guarded `INSERT ... SELECT` inside `WithTransactionalDbSession` with dialect serialization (FR-2).

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 & Ruling 3 (Fail-Closed Cap)**: When `AnonymousDeviceLimit > 0`, `Anonymous.Authenticate` MUST return `nil` identity and a non-nil error for any request lacking `X-Grafana-Device-Id` or with an unparseable `RemoteAddr`; when `AnonymousDeviceLimit == 0`, those requests succeed.
- **Rulings 1, 2, 4, 5, 6**: Query-count benchmark replaces unmeasured latency NFRs (R1); `reason=device_limit` log and FR-3/FR-4/FR-6 tests verify rejections (R2); `Header.Clone` change dropped (R4); single guarded write + N-goroutine test enforces concurrency bound (R5); `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and `make gen-go && go test` gate merge (R6).

---

# PRD

## Verified Baseline
- Commit: `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` vs `main` (`cc2c526368e36978369dbdf7a6d60d1a4e2379fe`), 11 changed files.

## Unverified Claims
- **Frontend consumption of `anonymousDeviceLimit`**: Set in `packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`, and `pkg/api/frontendsettings.go:198`, but `git grep anonymousDeviceLimit public/ packages/` shows zero consumers. Verify before merge whether UI consumption is in a companion PR or remove dead frontend fields.

## Functional Requirements
- **FR-1 (Config & Env Override)**: The system MUST read `[auth.anonymous] device_limit` as `int64` defaulting to `0` (`pkg/setting/setting.go:1655`) and MUST define `device_limit = 0` in `conf/defaults.ini:593` and `;device_limit = 0` in `conf/sample.ini:582`.
  - *Given* `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5` and default INI files, *When* `cfg.Load` runs (`pkg/setting/setting.go:880-922`), *Then* `cfg.AnonymousDeviceLimit` MUST equal `5`.
- **FR-2 (Single Guarded Write for Limit & Active Update)**: When `deviceLimit > 0`, `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:105-156`) MUST execute inside `WithTransactionalDbSession` a single guarded upsert write (`INSERT INTO anon_device (device_id, client_ip, user_agent, created_at, updated_at) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM anon_device WHERE updated_at BETWEEN ? AND ?) < ? OR EXISTS (SELECT 1 FROM anon_device WHERE device_id = ? AND updated_at BETWEEN ? AND ?)` with `ON CONFLICT (device_id) DO UPDATE ... WHERE anon_device.updated_at BETWEEN ? AND ?` on SQLite/Postgres—preceded by `LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` on Postgres—and `FOR UPDATE` subqueries + `ON DUPLICATE KEY UPDATE` on MySQL), returning `ErrDeviceLimitReached` when `RowsAffected() == 0`.
  - *Given* `deviceLimit = 1` and active device `A` (`UpdatedAt = now - 1h`), *When* `CreateOrUpdateDevice` runs for new device `B` or expired device `C` (`UpdatedAt < now - 30d`), *Then* it MUST return `ErrDeviceLimitReached`; *When* run for `A`, *Then* it MUST return `nil` and update `A`.
- **FR-3 (Cache After Write & Untag Eviction)**: `AnonDeviceService.tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) MUST call `a.localCache.SetDefault(key, struct{}{})` **only after** `a.anonStore.CreateOrUpdateDevice(ctx, device)` returns `nil`, and `untagDevice` (`impl.go:100-115`) MUST delete `key` from `a.localCache` (with the `errD` log fix at `impl.go:113` in a separate commit).
  - *Given* `deviceLimit = 1` is reached, *When* an unrecorded device sends two consecutive requests with the same `X-Grafana-Device-Id`, *Then* both requests MUST return `ErrDeviceLimitReached`.
- **FR-4 (Synchronous Auth Rejection & Rejection Signal)**: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST call `TagDevice` synchronously and, when `errors.Is(err, anonstore.ErrDeviceLimitReached)`, MUST log `a.log.Warn("Failed to tag anonymous session", "reason", "device_limit", "error", err)` and return `nil, err`.
  - *Given* `TagDevice` returns `anonstore.ErrDeviceLimitReached`, *When* `Anonymous.Authenticate` runs, *Then* it MUST log `"reason", "device_limit"` and return `nil, ErrDeviceLimitReached`.
- **FR-5 (Wire DI Signature & Build Gate)**: `ProvideAnonDBStore` (`database.go:52`) MUST have signature `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (reading `cfg.AnonymousDeviceLimit`), `ProvideAnonymousDeviceService` (`impl.go:36-43`) MUST accept `anonStore anonstore.AnonStore` as wired in `pkg/server/wire.go:375-376`, and `anonstore.AnonymousDeviceExpiration` SHOULD be a single exported constant replacing duplicates in `impl.go:25` and `api.go:18`.
  - *Given* the repository checkout, *When* `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` runs, *Then* Wire generation and all tests MUST pass with exit code `0`.
- **FR-6 (Fail-Closed Unidentifiable Requests)**: When `cfg.AnonymousDeviceLimit > 0`, `TagDevice` (`impl.go:118-129`) MUST return `anonstore.ErrDeviceLimitReached` (and `Anonymous.Authenticate` MUST return `nil, err`) if `X-Grafana-Device-Id` is empty (`impl.go:120`) or `network.GetIPFromAddress(addr)` fails (`impl.go:125-129`); when `cfg.AnonymousDeviceLimit == 0`, both cases MUST return `nil`.
  - *Given* a request missing `X-Grafana-Device-Id` or with `RemoteAddr = "invalid-ip"`, *When* `Anonymous.Authenticate` runs with `AnonymousDeviceLimit = 1`, *Then* both requests MUST fail with `nil` identity and non-nil error; *When* `AnonymousDeviceLimit = 0`, *Then* both MUST succeed.

## Non-Functional Requirements
- **Performance**: `BenchmarkTagDevice_cached` (`pkg/services/anonymous/anonimpl/impl_test.go`) with a query-counting `db.DB` wrapper MUST assert `0` SQL queries on a `localCache` hit and `<= 2` SQL queries on a cache miss.
- **Reliability & Concurrency**: Under `N = 10` concurrent goroutines calling `CreateOrUpdateDevice` with distinct `DeviceID`s when stored count is `deviceLimit - 1`, stored active devices MUST NOT exceed `deviceLimit` (`TestIntegrationConcurrentDeviceLimit` in `database_test.go`).
- **Security & Privacy**: Fails closed when `device_limit > 0` (Ruling R1). Stored IP and User-Agent (`database.go:26-33`) are purged after `keepFor = 61 days` (`impl.go:27,170`).
- **Accessibility & i18n**: `N/A: No UI components or user-facing strings are rendered in this change.`
- **Cost**: `0` SQL queries per cached request within the 29-minute `localCache` TTL (`impl.go:42`); `<= 2` SQL queries on cache miss.

## Invariants & Architecture Compliance
- Preserves `anon_device` schema (`pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`) and post-login `untagDevice` hook (`impl.go:58`).

## Engineering Standards Compliance
- **00 Manifest**: Full-stack config + backend change; `01-architecture.md`, `02-coding-practices.md`, and `03-documentation.md` apply.
- **01 Architecture §2 (Module Boundaries)**: `client.go:11,45` SHOULD reference `ErrDeviceLimitReached` via `pkg/services/anonymous/service.go` rather than importing `anonstore` directly.
- **02 Coding Practices §1.5 (DIP)**: Fixed by FR-5 restoring `anonstore.AnonStore` injection into `ProvideAnonymousDeviceService` (`impl.go:36-43`).
- **02 Coding Practices §3 (File-Size Limits)**: Modified `pkg/services/anonymous/...` files are `<= 185` lines. Pre-existing >250-line files (`config.ts`: 267, `frontendsettings.go`: 636, `setting.go`: 2,063) were not caused by this diff.
- **02 Coding Practices §5 (Error Handling)**: `ErrDeviceLimitReached` (`database.go:18`) SHOULD use typed `errutil.Error`.
- **03 Documentation §2, §6**: Fixed by FR-1 adding `device_limit` to `conf/defaults.ini:593`, `conf/sample.ini:582`, and `docs/sources/setup-grafana/configure-security/configure-authentication/grafana/index.md:66-77`.

## Standards & Compliance
- **Security**: FR-6 closes the headerless/invalid-IP bypass when `device_limit > 0` (OWASP ASVS least privilege).
- **Rollback**: Setting `[auth.anonymous] device_limit = 0` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0` disables enforcement without schema rollback.

## Test Plan
- **Blocking CI Gate**: `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` MUST pass before merge.
- **Unit (`pkg/services/anonymous/anonimpl/client_test.go`)**: Update `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`; in `TestAnonymous_Authenticate`, assert `nil, ErrDeviceLimitReached` and `"reason", "device_limit"` warning log.
- **Integration (`pkg/services/anonymous/anonimpl/anonstore/database_test.go`)**:
  - `TestIntegrationBeyondDeviceLimit`: assert new device returns `ErrDeviceLimitReached`, active existing device (`< 30d`) updates, and expired device (`> 30d`) returns `ErrDeviceLimitReached`.
  - `TestIntegrationConcurrentDeviceLimit`: spawn 10 goroutines inserting distinct devices at `deviceLimit - 1`; assert `CountDevices` `<= deviceLimit`.
- **Integration & Benchmark (`pkg/services/anonymous/anonimpl/impl_test.go`)**:
  - `TestIntegrationDeviceService_deviceLimit`: assert two consecutive requests from a rejected device both return `ErrDeviceLimitReached`.
  - `TestIntegrationDeviceService_unidentifiableRequest`: assert missing `X-Grafana-Device-Id` and unparseable `RemoteAddr` fail when `AnonymousDeviceLimit = 1` and succeed when `AnonymousDeviceLimit = 0`.
  - `BenchmarkTagDevice_cached`: use query-counting `db.DB` wrapper to assert `0` queries on cache hit and `<= 2` on cache miss.
- **Config (`pkg/setting/setting_test.go`)**: `TestReadAuthSettings_AnonymousDeviceLimitEnvOverride` asserting `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` populates `cfg.AnonymousDeviceLimit`.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 | `pkg/setting/setting_test.go:TestReadAuthSettings_AnonymousDeviceLimitEnvOverride` |
| FR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit` |
| FR-3 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_deviceLimit` |
| FR-4 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate` |
| FR-5 | `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` |
| FR-6 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_unidentifiableRequest` |
| NFR-Perf | `pkg/services/anonymous/anonimpl/impl_test.go:BenchmarkTagDevice_cached` |
| NFR-Concurrency | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationConcurrentDeviceLimit` |

## Observability & Operability
- **Logs & Metrics**: `client.go:46` logs `reason=device_limit` on rejection; `stats.anonymous.device.ui.count` (`impl.go:76`) tracks stored 30-day devices; `s.metrics.failedAuth` (`pkg/services/authn/authnimpl/service.go:220`) counts total failed auths.
- **Runbook**: Inspect active devices via `GET /api/anonymous/devices` (`pkg/services/anonymous/anonimpl/api/api.go:52,70`) or raise `[auth.anonymous] device_limit`.

## Rollout, Flagging & Rollback
- Opt-in via `[auth.anonymous] device_limit` (default `0` = disabled). Roll back by setting `device_limit = 0` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0`.

## Dependencies & Supply Chain
`N/A: No new dependencies added in go.mod or package.json.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** Blocking defects that must be fixed before merge:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:87-95`)**: Move `a.localCache.SetDefault` after `CreateOrUpdateDevice` succeeds (FR-3).
2. **Fail-Open Unidentifiable Requests (`pkg/services/anonymous/anonimpl/impl.go:119-129`)**: Reject requests missing `X-Grafana-Device-Id` or with unparseable `RemoteAddr` when `AnonymousDeviceLimit > 0` (FR-6, Ruling R1).
3. **Concurrent Insert Overshoot (`pkg/services/anonymous/anonimpl/anonstore/database.go:109-155`)**: Replace separate `CountDevices` + `INSERT` with a single guarded transactional upsert (FR-2, Ruling 5).
4. **Broken Env Var Override & Wire DI (`conf/defaults.ini:581-592`, `pkg/server/wire.go:375-376`, `database.go:52`, `impl.go:36-43`)**: Add `device_limit = 0` to `conf/defaults.ini`, change `ProvideAnonDBStore` to accept `*setting.Cfg`, restore `anonstore.AnonStore` injection, and pass `make gen-go && go test` (FR-1, FR-5).