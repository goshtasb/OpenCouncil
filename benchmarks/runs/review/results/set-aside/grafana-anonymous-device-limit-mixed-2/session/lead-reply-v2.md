# Response to Objections

1. **Objection 1 & Ruling 1 (Adopted — Measured)**: Ran `rg -n "clientFoundRows" pkg/services/sqlstore/sqlstore.go pkg/services/sqlstore/sqlstore_test.go`. Confirmed `clientFoundRows=true` is set in `pkg/services/sqlstore/sqlstore.go:287` and verified in `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`. Deleted the MySQL unchanged-row false-positive claim from Problem §4 and NFR-2; retained the check-then-act race and `untagDevice` (`pkg/services/anonymous/anonimpl/impl.go:100-115`) cache staleness.
2. **Objection 2, Ruling 2 & R1 (Adopted)**: Updated FR-3, FR-5, NFR-2, and Test Plan to enforce a hard fail-closed cap (`CountDevices <= AnonymousDeviceLimit`) serialized under a single lock across `CountDevices` and insert/update in `CreateOrUpdateDevice`, dropped `time.Now()` as a race fix, required missing `X-Grafana-Device-Id` or unparseable IP (`impl.go:120-128`) to fail closed on every attempt when `AnonymousDeviceLimit > 0` while succeeding untagged when `<= 0`, and added `TestAnonymousDeviceLimitMissingIdentity` and `TestIntegrationDeviceLimitConcurrent`.
3. **Objection 3 & Ruling 3 (Adopted)**: Replaced the unharnessed p99 claim in NFR-1 and Success Metrics with `BenchmarkTagDevice_Cached` (`< 1ms/op`) and a counting fake `db.DB` assertion that uncached `CreateOrUpdateDevice` runs `<= 2` SQL statements both under the limit (count + upsert) and at the limit (count + update).
4. **Objection 4 & Ruling 4 (Adopted)**: Specified in FR-5 and Rollback that when `cfg.AnonymousDeviceLimit <= 0`, `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) preserves the previous async goroutine with `timeoutTag = 2 * time.Minute` and panic recovery; when `> 0`, it runs `TagDevice` synchronously and fails closed, setting `localCache` (`impl.go:87`) only after `CreateOrUpdateDevice` succeeds.
5. **Objection 5 & Ruling 5 (Adopted)**: Traced FR-1 (INI + `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` with `conf/defaults.ini:593`) to `pkg/setting/setting_test.go`, traced FR-2 alone to `pkg/api/frontendsettings_test.go`, required `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`, added an `untagDevice` cache-eviction test in `impl_test.go`, and annotated `anonymousDeviceLimit: number | undefined = undefined` in `packages/grafana-runtime/src/config.ts:97`.
6. **Objection 6 & Ruling 6 (Adopted)**: Restored `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (`database.go:52`) and `anonStore anonstore.AnonStore` injection into `ProvideAnonymousDeviceService` (`impl.go:37,43`) for `pkg/server/wire.go:375-376`, and added the mandatory `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` acceptance gate.

=== REVISED DOCUMENT ===
# Product Brief

## Executive Summary
This change introduces a configurable 30-day active anonymous device cap (`[auth.anonymous] device_limit`) in Grafana, exposed via `anonymousDeviceLimit`. However, the diff cannot ship as is: it caches rejected devices before DB validation, breaks the Wire dependency graph, allows unheadered requests to bypass the cap, introduces a check-then-act concurrency race, forces synchronous tagging even when `device_limit = 0`, and lacks required test coverage.

## Problem Statement & Impact
When `[auth.anonymous] enabled = true` (`pkg/setting/setting.go:1651`), Grafana previously tagged anonymous UI devices asynchronously (`pkg/services/anonymous/anonimpl/client.go:45-55` pre-diff) for telemetry (`stats.anonymous.device.ui.count`, `pkg/services/anonymous/anonimpl/impl.go:76`) without a cap. Operators need a hard limit (`device_limit`) over a rolling 30-day window.

Defects in this diff prevent reliable enforcement:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`, `untagDevice` at `:100-115`)**: `tagDeviceUI` calls `a.localCache.SetDefault(key, struct{}{})` at `:87` before `a.anonStore.CreateOrUpdateDevice` at `:93`. Rejected devices remain cached for 29m (`:42`) and bypass the limit on subsequent requests (`:83-85`). Similarly, `untagDevice` deletes the DB row on login (`:111`) without evicting `localCache`.
2. **Broken Wire Graph (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/anonstore/database.go:52`, `impl.go:37-43`)**: `ProvideAnonDBStore` requires an unprovided `int64`, while `ProvideAnonymousDeviceService` bypasses DI to construct the store directly.
3. **Missing-Header / Bad-IP Bypass (`impl.go:119-129`)**: Requests without `X-Grafana-Device-Id` or with unparseable IPs return `nil`, bypassing `device_limit > 0`.
4. **Check-Then-Act Race (`database.go:109-153`)**: `CountDevices` (`:110`) and upsert (`:149-153`) run in separate unlocked sessions, letting concurrent callers exceed `deviceLimit`.
5. **Unconditional Sync Tagging (`client.go:44-50`)**: Removing the async goroutine when `device_limit <= 0` adds DB latency to unlimited deployments and breaks config-only rollback.
6. **Missing Default INI Entry (`conf/defaults.ini:581-593`)**: Omitting `device_limit` breaks `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` env-var overrides (`pkg/setting/setting.go:1655`).

## Solution & Scope
- **In Scope**:
  - Parse `[auth.anonymous] device_limit` (`int64`, default `0`) in `pkg/setting/setting.go:375,1655` and declare `device_limit = 0` in `conf/defaults.ini:593`.
  - Expose `anonymousDeviceLimit` in `pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`, `packages/grafana-data/src/types/config.ts:200`, and `packages/grafana-runtime/src/config.ts:97` (typed `number | undefined = undefined`).
  - Preserve async goroutine tagging (`timeoutTag = 2 * time.Minute`) when `AnonymousDeviceLimit <= 0`; enforce synchronous fail-closed tagging when `> 0`, rejecting missing `X-Grafana-Device-Id` or unparseable IPs.
  - Set `localCache` only after `CreateOrUpdateDevice` succeeds, evict `localCache` in `untagDevice`, serialize count-and-write under one lock, and restore Wire DI.
- **Out of Scope**:
  - Frontend UI components consuming `anonymousDeviceLimit` and schema migrations (`anon_device` exists in `pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`).

## User Journeys & Jobs-to-be-Done
1. **Administrator**: Configures `device_limit = N` to enforce a hard cap of `N` active anonymous devices over 30 days, or `0` for unlimited async tagging.
2. **Active Anonymous Device**: Authenticates within the cap and refreshes `updated_at`, `client_ip`, and `user_agent`.
3. **Excess or Unidentified Request (when `device_limit > 0`)**: Fails closed (`nil` identity and error) on first and repeated attempts.

## Success Metrics
- **North Star**: 0 anonymous authentications granted above `AnonymousDeviceLimit` or without valid `X-Grafana-Device-Id`/IP when `AnonymousDeviceLimit > 0`.
- **Guardrails**: Cached `BenchmarkTagDevice_Cached` `< 1ms/op`; uncached `CreateOrUpdateDevice` `<= 2` SQL statements; `stats.anonymous.device.ui.count` (`impl.go:76`) remains accurate. Prioritized via Cost of Delay: shipping the cache/header bypasses negates the limit entirely.

## Risks & Mitigations
- **Cache Poisoning**: Call `localCache.SetDefault` after `CreateOrUpdateDevice` succeeds (`impl.go:93`) and `localCache.Delete` in `untagDevice` (`impl.go:111`).
- **Concurrency Overshoot**: Serialize `CountDevices` and insert/update under one lock/transaction.
- **Unlimited-Mode Regression**: Keep async tagging when `AnonymousDeviceLimit <= 0`.

## Key Assumptions & Chief Architect Rulings
- **R1 & Rulings 1–6**: When `AnonymousDeviceLimit > 0`, missing `X-Grafana-Device-Id` or unparseable IP MUST fail closed on every attempt, and `CreateOrUpdateDevice` MUST keep 30-day active count `<= AnonymousDeviceLimit` under concurrency via a single locked transaction. When `AnonymousDeviceLimit <= 0`, tagging stays async and missing-identity requests still authenticate untagged. MySQL `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`) prevents unchanged-row `RowsAffected == 0` false positives.

---

# PRD

## Verified Baseline
- Commit `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1`; `anon_device` schema in `pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`; auth pipeline in `pkg/services/authn/authnimpl/service.go:190-231` and `pkg/services/anonymous/anonimpl/client.go:30-59`.

## Unverified Claims
1. **Claim**: An external/upstream consumer uses `anonymousDeviceLimit` from `/api/frontend/settings` (`pkg/api/frontendsettings.go:198`, `packages/grafana-data/src/types/config.ts:200`).
   - **Check**: Verify `/api/frontend/settings` serialization in `pkg/api/frontendsettings_test.go`.

## Functional Requirements
- **FR-1 (Config)**: `conf/defaults.ini:593` MUST define `device_limit = 0` under `[auth.anonymous]`, and `readAuthSettings` (`pkg/setting/setting.go:1655`) MUST parse `cfg.AnonymousDeviceLimit` (`int64`) from INI and `GF_AUTH_ANONYMOUS_DEVICE_LIMIT`.
  - *Given* `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5`, *When* `cfg.Load` runs, *Then* `cfg.AnonymousDeviceLimit == 5`.
- **FR-2 (Frontend Settings)**: `getFrontendSettings` (`pkg/api/frontendsettings.go:198`) MUST set `AnonymousDeviceLimit: hs.Cfg.AnonymousDeviceLimit`, and `GrafanaBootConfig` (`packages/grafana-runtime/src/config.ts:97`) MUST declare `anonymousDeviceLimit: number | undefined = undefined`.
  - *Given* `cfg.AnonymousDeviceLimit = 10`, *When* `GET /api/frontend/settings` responds, *Then* `anonymousDeviceLimit` equals `10`.
- **FR-3 (Hard Store Cap)**: When `deviceLimit > 0`, `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:105-156`) MUST atomically check `CountDevices` in `[now - 30d, now + 1m]` and upsert or update under one lock/transaction, returning `ErrDeviceLimitReached` if `count >= deviceLimit` and the device is not already active.
  - *Given* `deviceLimit = 1` with 0 active devices, *When* two concurrent `CreateOrUpdateDevice` calls for distinct devices execute, *Then* exactly one succeeds and `CountDevices <= 1`.
- **FR-4 (Cache & Identity Enforcement)**: When `cfg.AnonymousDeviceLimit > 0`, `TagDevice` (`pkg/services/anonymous/anonimpl/impl.go:118-151`) MUST return an error if `X-Grafana-Device-Id` is empty or the client IP cannot be parsed; `tagDeviceUI` (`:80-98`) MUST call `localCache.SetDefault` ONLY after `CreateOrUpdateDevice` returns `nil`; `untagDevice` (`:100-115`) MUST delete the device's `CacheKey()` from `localCache`.
  - *Given* `deviceLimit = 1` is full (or `X-Grafana-Device-Id` is missing), *When* a request is made twice, *Then* both calls return an error and `localCache` contains no entry.
- **FR-5 (Auth Mode Split)**: In `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`), when `cfg.AnonymousDeviceLimit <= 0`, `TagDevice` MUST run asynchronously with `timeoutTag = 2 * time.Minute` and allow missing-header requests to authenticate; when `cfg.AnonymousDeviceLimit > 0`, `TagDevice` MUST run synchronously and return `nil, err` on `ErrDeviceLimitReached` or missing identity/IP.
  - *Given* `AnonymousDeviceLimit > 0` and missing `X-Grafana-Device-Id`, *When* `Authenticate` is called twice, *Then* both calls return `nil` identity and an error; *Given* `AnonymousDeviceLimit = 0`, *When* `Authenticate` is called without the header, *Then* it returns a valid `*authn.Identity`.
- **FR-6 (DI & Build)**: `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (`database.go:52`) MUST be injected as `anonstore.AnonStore` into `ProvideAnonymousDeviceService` (`impl.go:37`).
  - *Given* the workspace, *When* `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` runs, *Then* it exits `0`.

## Non-Functional Requirements
- **NFR-1 (Performance)**: `BenchmarkTagDevice_Cached` MUST complete in `< 1ms/op`. Uncached `CreateOrUpdateDevice` MUST execute `<= 2` SQL statements both under the limit and at the limit, verified via a counting fake `db.DB`.
- **NFR-2 (Concurrency)**: `CreateOrUpdateDevice` MUST hold one lock across `CountDevices` and insert/update inside `WithTransactionalDbSession` so concurrent calls never exceed `deviceLimit`.
- **NFR-3 (Security/Privacy)**: Fail closed when `AnonymousDeviceLimit > 0`; retain `ClientIP`/`UserAgent` at most `keepFor = 61d` (`impl.go:27`).
- **NFR-4 (Accessibility/i18n)**: `N/A: No UI markup or user-facing copy changed.`

## Invariants & Architecture Compliance
- Wire graph (`pkg/server/wire.go:375-376`) binds `*anonstore.AnonDBStore` to `anonstore.AnonStore`.
- Shared 30-day expiration constant (`anonymousDeviceExpiration = 30 * 24 * time.Hour`).

## Engineering Standards Compliance
- **S-00 Manifest**: Full-stack change; S-01, S-02, S-03 apply.
- **S-01 Architecture §2.2, §4 & S-02 Coding Practices §1.5 (DIP)**: `ProvideAnonymousDeviceService` depends on `anonstore.AnonStore`, not concrete `AnonDBStore`.
- **S-02 Coding Practices §3 (File Limits)**: Anonymous service files stay `< 250` lines (`database.go`: 185, `impl.go`: 182, `client.go`: 80, `api.go`: 96).
- **S-02 §5, §6 & S-03 §5**: Fail-closed error handling, adjacent tests, and `conf/defaults.ini` documentation.

## Standards & Compliance
- Fail-closed anonymous cap enforcement; full reversibility via `device_limit = 0`.

## Test Plan
1. `pkg/setting/setting_test.go`: Test `[auth.anonymous] device_limit` INI and `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` env parsing.
2. `pkg/api/frontendsettings_test.go`: Assert `anonymousDeviceLimit` in `/api/frontend/settings`.
3. `pkg/services/anonymous/anonimpl/anonstore/database_test.go`: `TestIntegrationBeyondDeviceLimit`, `TestIntegrationDeviceLimitConcurrent` (`go test ./pkg/services/anonymous/anonimpl/anonstore/ -run TestIntegrationDeviceLimitConcurrent -count=1`), and counting `db.DB` (`<= 2` SQL statements under and at limit).
4. `pkg/services/anonymous/anonimpl/impl_test.go` & `client_test.go`: Update `anontest.FakeService.TagDevice` (`anontest/fake.go:23-25`) to return `f.ExpectedError`; add `BenchmarkTagDevice_Cached`, `TestIntegrationDeviceService_DeviceLimitAndCache` (including `untagDevice` cache eviction), and `TestAnonymousDeviceLimitMissingIdentity` (`go test ./pkg/services/anonymous/anonimpl/ -run TestAnonymousDeviceLimitMissingIdentity -count=1`).

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1 | `pkg/setting/setting_test.go:TestLoadingSettings` |
| FR-2 | `pkg/api/frontendsettings_test.go` |
| FR-3, NFR-1, NFR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit`, `TestIntegrationDeviceLimitConcurrent` |
| FR-4, NFR-1 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_DeviceLimitAndCache`, `BenchmarkTagDevice_Cached` |
| FR-5, NFR-3 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate`, `TestAnonymousDeviceLimitMissingIdentity` |
| FR-6 | `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` |

## Observability & Operability
- `stats.anonymous.device.ui.count` (`impl.go:76`) tracks 30-day devices; `authnimpl/service.go:220` increments `failedAuth` on rejected requests.

## Rollout, Flagging & Rollback
- Default `device_limit = 0` keeps legacy async tagging; setting `device_limit = 0` immediately rolls back sync enforcement without DB changes.

## Dependencies & Supply Chain
`N/A: No new third-party dependencies added.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS (SHIP WITH SPECIFIED CHANGES).** Before merging, fix `localCache` ordering in `tagDeviceUI` (`impl.go:87`) and eviction in `untagDevice` (`impl.go:111`), fail closed on missing `X-Grafana-Device-Id` or unparseable IP when `AnonymousDeviceLimit > 0` (`impl.go:120-128`), preserve async tagging when `AnonymousDeviceLimit <= 0` (`client.go:44`), serialize `CreateOrUpdateDevice` under one lock (`database.go:109-153`), restore `ProvideAnonDBStore(db.DB, *setting.Cfg)` for Wire (`wire.go:375`), add `device_limit = 0` to `conf/defaults.ini:593`, and pass the full test plan.