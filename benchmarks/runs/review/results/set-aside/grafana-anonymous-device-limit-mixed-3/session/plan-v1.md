# Product Brief

## Executive Summary
Commit `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` introduces a configurable `[auth.anonymous] device_limit` setting (`pkg/setting/setting.go:375,1655`) intended to cap concurrent anonymous UI devices active within a 30-day rolling window (`pkg/services/anonymous/anonimpl/anonstore/database.go:16,109-118`). However, the change as implemented **must not ship**: a cache-before-write bug in `tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:87-95`) allows any rejected device to bypass the limit on its second request for 29 minutes, missing `conf/defaults.ini` registration breaks `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` environment overrides (`pkg/setting/setting.go:687-702`), and DI/Frontend wiring is incomplete.

## Problem Statement & Impact
When anonymous access (`[auth.anonymous] enabled = true`) is enabled, Grafana previously tracked active devices asynchronously for telemetry (`stats.anonymous.device.ui.count`, `pkg/services/anonymous/anonimpl/impl.go:67-78`) without bounding the number of distinct anonymous devices. Operators requiring a hard cap on anonymous devices had no enforcement mechanism. Shipping the current diff fails to enforce that cap and degrades authentication reliability:
1. **Cache-on-error bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`)**: `tagDeviceUI` caches `device.CacheKey()` for 29 minutes (`impl.go:42,87`) *before* calling `a.anonStore.CreateOrUpdateDevice(ctx, device)` (`impl.go:93`). When a new device fails with `ErrDeviceLimitReached`, its key remains in `localCache`; every subsequent request from that device within 29 minutes hits `a.localCache.Get(key)` (`impl.go:83`), returns `nil`, and authenticates (`pkg/services/anonymous/anonimpl/client.go:52-58`).
2. **Broken env var configuration (`pkg/setting/setting.go:687-702,1655`, `conf/defaults.ini:581-593`)**: `applyEnvVariableOverrides` only iterates keys present in `conf/defaults.ini`. Because `device_limit` is omitted from `conf/defaults.ini`, `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` is silently ignored.
3. **Header-omission bypass (`pkg/services/anonymous/anonimpl/impl.go:118-129`, `public/app/core/services/backend_srv.ts:95-103,159-162`)**: `TagDevice` returns `nil` when `X-Grafana-Device-Id` is absent or `RemoteAddr` fails IP parsing, allowing initial page loads and headerless clients to authenticate above the limit.

## Solution & Scope
- **In Scope**:
  - Parse `[auth.anonymous] device_limit` in `pkg/setting/setting.go:1655` and declare `device_limit = 0` in `conf/defaults.ini:593` and `conf/sample.ini:582`.
  - Enforce `deviceLimit > 0` in `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:72-156`) and synchronously reject over-limit authentication in `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:41-50`).
  - Cache device keys in `localCache` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) **only after** `CreateOrUpdateDevice` succeeds, and evict on `untagDevice` (`impl.go:100-115`).
  - Expose `anonymousDeviceLimit` in `FrontendSettingsDTO` (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`) and frontend config types (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
- **Out of Scope**:
  - Admin UI banner or table changes consuming `config.anonymousDeviceLimit` (none exist in `public/`).
  - Cryptographic attestation of client-generated `X-Grafana-Device-Id` (`public/app/core/services/backend_srv.ts:95-103`).

## User Journeys & Jobs-to-be-Done
- **Instance Operator**: Configures `[auth.anonymous] device_limit = N` (or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=N`) so that at most `N` unique devices active within the last 30 days can authenticate anonymously, prioritizing WSJF (high cost of delay from unbounded anonymous access; small, localized fix).
- **Returning Anonymous Device**: Continues authenticating when `count >= device_limit` provided its `device_id` was updated within the last 30 days (`database.go:73-103`).
- **New Anonymous Device Beyond Limit**: Receives an authentication rejection (`ErrDeviceLimitReached`, `client.go:44-47`) on initial and all subsequent requests until an active slot frees via login untagging (`impl.go:100-115`) or 30-day expiration (`database.go:16`).

## Success Metrics
- **North Star**: 0 unauthorized anonymous sessions granted via `TagDevice` when active 30-day devices `>= AnonymousDeviceLimit` (baseline: unbounded; target: `<= AnonymousDeviceLimit`, measured by `stats.anonymous.device.ui.count` at `pkg/services/anonymous/anonimpl/impl.go:76` and `authn` failure counter `s.metrics.failedAuth` at `pkg/services/authn/authnimpl/service.go:220`).
- **Guardrail Metrics**: `authn.Authenticate` span latency (`pkg/services/authn/authnimpl/service.go:191`) p99 regression `< 5ms` on cached anonymous requests (`localCache` hit).

## Risks & Mitigations
- **TOCTOU Race on Limit Boundary (`database.go:109-155`)**: `CountDevices` and `INSERT`/`UPDATE` execute in separate `WithDbSession` calls; concurrent requests at `count == deviceLimit - 1` can overshoot the limit. *Mitigation*: Wrap count-and-upsert in `WithTransactionalDbSession` or enforce atomicity in SQL.
- **Unauthenticated Client Header (`impl.go:119-129`)**: Clients omitting `X-Grafana-Device-Id` bypass `CreateOrUpdateDevice`. *Mitigation*: Document or require `X-Grafana-Device-Id` when `deviceLimit > 0`.
- **Wire DI Mismatch (`pkg/server/wire.go:375-376`, `impl.go:36-43`)**: `ProvideAnonDBStore` now takes `deviceLimit int64` (`database.go:52`), leaving `wire.go:375` with an unprovidable `int64` parameter. *Mitigation*: Inject `*setting.Cfg` into `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and keep `anonstore.AnonStore` injected into `ProvideAnonymousDeviceService`.

## Key Assumptions & Chief Architect Rulings
- Rolling active-device window is 30 days (`anonymousDeviceExpiration = 30 * 24 * time.Hour`, `database.go:16`, `api.go:18`), with a `+1m` upper bound for MySQL second-precision timestamps (`database.go:81,110`).

---

# PRD

## Verified Baseline
- Commit: `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` (branch `pr` vs `main` `cc2c526368e36978369dbdf7a6d60d1a4e2379fe`).
- Changed files (11): `packages/grafana-data/src/types/config.ts`, `packages/grafana-runtime/src/config.ts`, `pkg/api/dtos/frontend_settings.go`, `pkg/api/frontendsettings.go`, `pkg/services/anonymous/anonimpl/anonstore/database.go`, `pkg/services/anonymous/anonimpl/anonstore/database_test.go`, `pkg/services/anonymous/anonimpl/api/api.go`, `pkg/services/anonymous/anonimpl/client.go`, `pkg/services/anonymous/anonimpl/impl.go`, `pkg/services/anonymous/anonimpl/impl_test.go`, `pkg/setting/setting.go`.

## Unverified Claims
- **Frontend consumption of `anonymousDeviceLimit`**: `packages/grafana-data/src/types/config.ts:200` and `pkg/api/frontendsettings.go:198` expose `anonymousDeviceLimit`, implying frontend handling, but `git grep anonymousDeviceLimit public/ packages/` shows zero consumers. Verify before merge whether UI consumption belongs in this PR or remove dead frontend config changes.
- **Client presence of `X-Grafana-Device-Id`**: Enforcement assumes requests carry `X-Grafana-Device-Id` (`impl.go:119`), which is only attached by `BackendSrv.internalFetch` after async `FingerprintJS.load()` (`public/app/core/services/backend_srv.ts:95-103,161`). Verify via integration test whether requests without `X-Grafana-Device-Id` should be rejected when `AnonymousDeviceLimit > 0`.

## Functional Requirements
- **FR-1 (Config & Env Override)**: The system MUST read `[auth.anonymous] device_limit` as `int64` defaulting to `0` (`pkg/setting/setting.go:1655`) and MUST define `device_limit = 0` in `conf/defaults.ini:593` (and `;device_limit = 0` in `conf/sample.ini:582`).
  - *Given* `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5` in the environment and no custom INI file, *When* `cfg.Load` executes (`pkg/setting/setting.go:880-922`), *Then* `cfg.AnonymousDeviceLimit` MUST equal `5`.
- **FR-2 (Store Limit Enforcement & Active Device Update)**: When `deviceLimit > 0` and `CountDevices(now - 30d, now + 1m) >= deviceLimit`, `AnonDBStore.CreateOrUpdateDevice` (`database.go:105-118`) MUST update an existing device whose `updated_at` is within `[UpdatedAt - 30d, UpdatedAt + 1m]` (`database.go:73-103`) and MUST return `ErrDeviceLimitReached` when `rowsAffected == 0`.
  - *Given* `deviceLimit = 1` and device `A` updated 1 hour ago, *When* `CreateOrUpdateDevice` is called for device `B`, *Then* it MUST return `ErrDeviceLimitReached`; *When* called for device `A`, *Then* it MUST return `nil` and update `updated_at`.
- **FR-3 (Cache Integrity on Tag/Untag)**: `AnonDeviceService.tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) MUST NOT populate `a.localCache` unless `a.anonStore.CreateOrUpdateDevice(ctx, device)` returns `nil`, and `untagDevice` (`impl.go:100-115`) MUST delete the device's cache key from `a.localCache` and log `errD` (fixing `impl.go:113`).
  - *Given* `deviceLimit = 1` is reached, *When* an unrecorded device sends two consecutive requests with the same `X-Grafana-Device-Id`, *Then* both requests MUST fail with `ErrDeviceLimitReached`.
- **FR-4 (Synchronous Auth Rejection)**: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:41-50`) MUST call `TagDevice` synchronously without redundant `httpReqCopy.Header.Clone()` allocation (`client.go:37-42`) and MUST return `nil, err` when `errors.Is(err, anonstore.ErrDeviceLimitReached)`.
  - *Given* `TagDevice` returns `anonstore.ErrDeviceLimitReached`, *When* `Anonymous.Authenticate` is invoked, *Then* it MUST return `nil` identity and `ErrDeviceLimitReached`.
- **FR-5 (Wire DI & Typed Error)**: `ProvideAnonDBStore` MUST integrate cleanly with Wire (`pkg/server/wire.go:375-376`, `impl.go:36-43`) by preserving `anonstore.AnonStore` injection into `ProvideAnonymousDeviceService`, and `ErrDeviceLimitReached` SHOULD be a typed `errutil.Error` (`pkg/services/contexthandler/model/model.go:116-128`).
  - *Given* `make gen-go` (`Makefile:111-113`), *When* Wire generates `./pkg/server`, *Then* generation MUST succeed with zero unresolved provider parameters.

## Non-Functional Requirements
- **Performance**: Cached `TagDevice` execution (`localCache` hit, 29m TTL at `impl.go:42`) MUST complete in `< 1ms` p99 with 0 SQL queries; uncached `CreateOrUpdateDevice` MUST execute within `<= 2` SQL queries (`< 10ms` p99 on local DB).
- **Reliability & Concurrency**: Concurrent `CreateOrUpdateDevice` calls MUST NOT exceed `deviceLimit` under race conditions (use transactional session in `database.go:109-155`).
- **Security & Privacy**: Client IP and User-Agent stored in `anon_device` (`database.go:26-33`) are retained for at most `keepFor = 61 days` (`impl.go:27,170`).
- **Accessibility & i18n**: `N/A: Backend enforcement and config plumbing with no UI components rendered in this diff.`
- **Cost**: At most 1 `COUNT(*)` + 1 `INSERT`/`UPDATE` per device per 29-minute `localCache` TTL per instance.

## Invariants & Architecture Compliance
- Preserves `anon_device` schema (`pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`, unique index on `device_id`, index on `updated_at`).
- Preserves post-login untag hook (`impl.go:58`) so logging in frees an anonymous device slot.

## Engineering Standards Compliance
- **00 Manifest**: Full-stack feature touching backend and frontend config; all sub-standards (`01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`) apply.
- **01 Architecture §1–§2**: `pkg/services/anonymous` encapsulates store, API, and auth client, but `pkg/services/anonymous/anonimpl/client.go:11,45` imports internal `anonstore.ErrDeviceLimitReached` instead of defining the error on the `anonymous` package boundary (`pkg/services/anonymous/service.go`).
- **02 Coding Practices §1.5 (DIP)**: **Violated** in `pkg/services/anonymous/anonimpl/impl.go:37,43` by replacing `anonStore anonstore.AnonStore` parameter with `sqlStore db.DB` and calling `anonstore.ProvideAnonDBStore` directly while leaving `pkg/server/wire.go:375-376` broken.
- **02 Coding Practices §3 (File-Size Limits)**: `pkg/services/anonymous/...` files are `<= 185` lines (compliant). Touched legacy files `packages/grafana-runtime/src/config.ts` (267 lines), `pkg/api/frontendsettings.go` (636 lines), and `pkg/setting/setting.go` (2,063 lines) exceed 250 lines without top-of-file justification comments.
- **02 Coding Practices §5 (Error Handling)**: **Violated** in `pkg/services/anonymous/anonimpl/anonstore/database.go:18` where `ErrDeviceLimitReached` uses raw `fmt.Errorf` instead of typed `errutil.Error`.
- **03 Documentation §2, §6**: **Violated** because `[auth.anonymous] device_limit` is missing from `conf/defaults.ini:581-593`, `conf/sample.ini:570-582`, and `docs/sources/setup-grafana/configure-security/configure-authentication/grafana/index.md:66-77`.

## Standards & Compliance
- **Security**: Unauthenticated users can spoof arbitrary `X-Grafana-Device-Id` headers to exhaust `device_limit` (denial-of-service against new anonymous users) or omit the header to bypass tagging (`impl.go:119-122`).
- **Rollback**: Setting `[auth.anonymous] device_limit = 0` immediately disables limit checks (`database.go:109`) with zero schema rollback required.

## Test Plan
- **Unit (`pkg/services/anonymous/anonimpl/client_test.go`)**: Verify `Anonymous.Authenticate` returns `nil, ErrDeviceLimitReached` when `anonDeviceService.TagDevice` returns `ErrDeviceLimitReached` (requires updating `anontest.FakeService.TagDevice` at `pkg/services/anonymous/anontest/fake.go:23-25` to return `f.ExpectedError`).
- **Integration (`pkg/services/anonymous/anonimpl/anonstore/database_test.go`)**: Extend `TestIntegrationBeyondDeviceLimit` (`database_test.go:51-70`) to verify: (a) new device beyond limit returns `ErrDeviceLimitReached`, (b) existing device within 30d window updates without error at limit, (c) existing device older than 30d returns `ErrDeviceLimitReached` at limit.
- **Integration (`pkg/services/anonymous/anonimpl/impl_test.go`)**: Add `TestIntegrationDeviceService_deviceLimit` verifying repeated requests from a rejected device are NOT admitted via `localCache` (`impl.go:83-95`).
- **Config (`pkg/setting/setting_test.go`)**: Verify `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` overrides `cfg.AnonymousDeviceLimit`.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 | `pkg/setting/setting_test.go` (`GF_AUTH_ANONYMOUS_DEVICE_LIMIT` env override test) |
| FR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit` |
| FR-3 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_deviceLimit` |
| FR-4 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate` |
| FR-5 | `make gen-go` (`pkg/server/wire.go`) & `pkg/services/anonymous/anonimpl/...` test suite |

## Observability & Operability
- **Metrics**: `stats.anonymous.device.ui.count` (`impl.go:76`) tracks active 30-day devices; `authn` failure counter `s.metrics.failedAuth` (`pkg/services/authn/authnimpl/service.go:220`) increments on rejected anonymous auth.
- **Logs**: `authn.service` logs failed anonymous auth (`service.go:230`); `impl.go:146` logs `Failed to tag device for UI` at debug level.
- **Runbook**: If legitimate anonymous users are blocked, inspect active devices via `GET /api/anonymous/devices` (`pkg/services/anonymous/anonimpl/api/api.go:52,70`) or raise `[auth.anonymous] device_limit`.

## Rollout, Flagging & Rollback
- Opt-in via `[auth.anonymous] device_limit` (default `0` = unlimited). Rollback by setting `device_limit = 0` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0` and restarting.

## Dependencies & Supply Chain
`N/A: No new external dependencies added in go.mod or package.json.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** While the diff adds the basic schema query and config field for `[auth.anonymous] device_limit`, critical defects break its core guarantees:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:87-95`)**: `tagDeviceUI` caches the device key in `localCache` before `CreateOrUpdateDevice` checks the limit; a rejected device succeeds on its second request and has unrestricted access for 29 minutes.
2. **Broken Env Var Override (`conf/defaults.ini:581-593`, `pkg/setting/setting.go:687-702`)**: Omitting `device_limit` from `conf/defaults.ini` prevents `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` from ever being applied.
3. **Wire DI Breakage & DIP Violation (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/impl.go:36-43`, `database.go:52`)**: `ProvideAnonDBStore` adds an unprovidable `int64` parameter while `ProvideAnonymousDeviceService` bypasses `anonstore.AnonStore` DI.
4. **Incomplete Tests (`database_test.go:51-70`, `client_test.go`, `impl_test.go`, `anontest/fake.go:23-25`)**: Existing-device updates at the limit, `Authenticate` error propagation (`FakeService.TagDevice` ignores `ExpectedError`), and repeated-request cache behavior are untested.
