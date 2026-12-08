# Product Brief

## Executive Summary
This change introduces a configurable maximum active device limit (`[auth.anonymous] device_limit`) for anonymous access in Grafana, exposed to the frontend via `anonymousDeviceLimit` and enforced synchronously during anonymous authentication over a rolling 30-day active window (`anonymousDeviceExpiration`). However, the diff contains critical defects—most notably a local-cache bypass that admits rejected devices on their second request, broken Wire dependency injection, missing `X-Grafana-Device-Id` enforcement on unheadered requests, a check-then-act race condition, and incomplete test coverage—that MUST be fixed before shipping.

## Problem Statement & Impact
When `[auth.anonymous] enabled = true` (`pkg/setting/setting.go:1651`), Grafana previously tagged anonymous UI devices asynchronously in a background goroutine (`pkg/services/anonymous/anonimpl/client.go:45-55` prior to diff) for telemetry only (`stats.anonymous.device.ui.count` in `pkg/services/anonymous/anonimpl/impl.go:75`), imposing no cap on concurrent/monthly active anonymous devices. Operators need a hard cap (`device_limit`) on unique active anonymous devices within a 30-day window.

The submitted implementation fails to enforce this cap reliably:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`)**: `tagDeviceUI` calls `a.localCache.SetDefault(key, struct{}{})` at line 87 *before* `a.anonStore.CreateOrUpdateDevice(ctx, device)` at line 93. When a new device exceeds `deviceLimit` and receives `ErrDeviceLimitReached`, its key remains cached for 29 minutes (`impl.go:42`). Every subsequent request from that rejected device hits `a.localCache.Get(key)` (`impl.go:83-85`), returns `nil`, and is granted anonymous access (`pkg/services/anonymous/anonimpl/client.go:44-58`).
2. **Broken Wire DI Graph (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/anonstore/database.go:52`, `pkg/services/anonymous/anonimpl/impl.go:37-43`)**: `ProvideAnonDBStore` was changed to require `deviceLimit int64`, and `ProvideAnonymousDeviceService` was changed to instantiate `anonstore.ProvideAnonDBStore` directly from `db.DB`, but `anonstore.ProvideAnonDBStore` remains registered in `pkg/server/wire.go:375-376` without an `int64` provider.
3. **Unheadered / Unparseable-IP Bypass (`pkg/services/anonymous/anonimpl/impl.go:119-129`)**: Requests omitting `X-Grafana-Device-Id` (including initial browser page loads before `FingerprintJS` resolves in `public/app/core/services/backend_srv.ts:95-103,159-162`, or direct API requests) return `nil` at `impl.go:121`, bypassing `device_limit`.
4. **TOCTOU Race & MySQL Zero-Row False Positive (`pkg/services/anonymous/anonimpl/anonstore/database.go:73-118`)**: `CountDevices` (`database.go:110`) and `INSERT` (`database.go:149-153`) run in separate DB sessions without a transaction or lock, allowing concurrent requests to exceed `deviceLimit`. In `updateDevice` (`database.go:85-97`), `rowsAffected == 0` returns `ErrDeviceLimitReached`, which can misfire on MySQL if `updated_at` (second precision) and metadata are unchanged within the same second, or when `untagDevice` (`impl.go:100-115`) deletes a device on login without evicting `localCache`.
5. **Missing Default Config & Unused Frontend Setting (`conf/defaults.ini:581-593`, `packages/grafana-data/src/types/config.ts:200`, `pkg/api/dtos/frontend_settings.go:195`)**: `device_limit` is missing from `conf/defaults.ini`, preventing standard env-var override discovery, and `FrontendSettingsDTO.AnonymousDeviceLimit` serializes `0` (`int64`) while `GrafanaConfig` types it as `number | undefined` with no frontend consumer in this checkout.

## Solution & Scope
- **In Scope**:
  - Parse `[auth.anonymous] device_limit` (`int64`, default `0` = unlimited) in `pkg/setting/setting.go:375,1655` and declare it in `conf/defaults.ini:581-593`.
  - Expose `anonymousDeviceLimit` in `FrontendSettingsDTO` (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`) and frontend config (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
  - Enforce `deviceLimit > 0` synchronously during `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) over a 30-day window (`anonymousDeviceExpiration = 30 * 24 * time.Hour` in `database.go:16` and `api.go:18`).
  - Fix cache ordering in `tagDeviceUI` (`impl.go:80-98`), cache eviction in `untagDevice` (`impl.go:100-115`), Wire DI binding (`pkg/server/wire.go:375-376`, `impl.go:36-45`, `database.go:52-54`), atomic DB limit enforcement (`database.go:73-156`), and integration/unit tests (`database_test.go`, `impl_test.go`, `client_test.go`).
- **Out of Scope**:
  - UI components rendering `anonymousDeviceLimit` (none exist in `public/app/features/admin/UserListAnonymousPage.tsx` or `AnonUsersTable.tsx`).
  - Schema migrations (`anon_device` table already exists in `pkg/services/sqlstore/migrations/anonservice/migrations.go:5-25`).

## User Journeys & Jobs-to-be-Done
1. **Instance Administrator**: Sets `[auth.anonymous] device_limit = N` so at most `N` unique devices active within the last 30 days can authenticate anonymously.
2. **Existing Anonymous Device**: Sends requests with a known `X-Grafana-Device-Id` updated within 30 days; continues to authenticate and refreshes `updated_at`, `client_ip`, and `user_agent` even when `count >= device_limit`.
3. **Excess Anonymous Device**: Attempts anonymous access when `count >= device_limit`; receives authentication denial (`ErrDeviceLimitReached` -> HTTP 401/redirect via `pkg/middleware/auth.go:37-51`) on the first and all subsequent requests until capacity frees up.

## Success Metrics
- **North Star**: 0 anonymous authentications granted to new `X-Grafana-Device-Id` values when active 30-day device count `>= AnonymousDeviceLimit` (baseline: unlimited; target: 100% enforcement across retries).
- **Guardrail Metrics**:
  - `authn.Authenticate` latency for cached active anonymous devices MUST remain `< 1ms` p99 via `localCache` (`impl.go:83`).
  - Existing telemetry `stats.anonymous.device.ui.count` (`impl.go:76`) and `GET /api/anonymous/devices` (`pkg/services/anonymous/anonimpl/api/api.go:70`) MUST remain accurate within `[now - 30d, now]`.
  - Prioritize fixes before merge via Cost of Delay: shipping the `localCache` bypass completely negates the feature's security/licensing boundary on the second request.

## Risks & Mitigations
- **LocalCache Poisoning on Rejection**: Move `a.localCache.SetDefault(key, struct{}{})` in `pkg/services/anonymous/anonimpl/impl.go:87` to execute *only after* `a.anonStore.CreateOrUpdateDevice(ctx, device)` returns `nil`, and delete `key` from `localCache` in `untagDevice` (`impl.go:111`).
- **Synchronous DB Latency on Auth Path**: `Anonymous.Authenticate` now calls `TagDevice` synchronously (`client.go:44`); `localCache` (29m TTL) bounds DB writes for accepted devices, while rejected devices query `CountDevices` (indexed on `updated_at` in `migrations.go:18`).
- **Wire Build Breakage**: Restore `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` or remove unused `anonstore.ProvideAnonDBStore` binding from `pkg/server/wire.go:375-376` while keeping `AnonStore` interface injection in `ProvideAnonymousDeviceService`.

## Key Assumptions & Chief Architect Rulings
- `device_limit <= 0` means no limit is enforced (`database.go:109`).
- Requests without `X-Grafana-Device-Id` currently return `nil` in `TagDevice` (`impl.go:120-122`); see Unverified Claims.

---

# PRD

## Verified Baseline
- Commit: `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` (11 changed files in diff).
- Schema: `anon_device` table with unique index on `device_id` and index on `updated_at` (`pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`).
- Auth flow: `ContextHandler.Middleware` (`pkg/services/contexthandler/contexthandler.go:116`) -> `authnimpl.Service.Authenticate` (`pkg/services/authn/authnimpl/service.go:190`) -> `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:30`).

## Unverified Claims
1. **Claim**: Frontend or upstream callers handle `anonymousDeviceLimit` from `/api/frontend/settings` (`pkg/api/frontendsettings.go:198`, `packages/grafana-data/src/types/config.ts:200`).
   - **Verification before merge**: Grep repository for `anonymousDeviceLimit`; either wire it into UI/boot-config tests (`pkg/api/frontendsettings_test.go`) or confirm contract with consuming plugin/UI.
2. **Claim**: Every anonymous UI request carries `X-Grafana-Device-Id` (`public/app/core/services/backend_srv.ts:159-162`), so `if deviceID == "" { return nil }` (`pkg/services/anonymous/anonimpl/impl.go:120-122`) is safe.
   - **Verification before merge**: Initial HTML navigation requests and pre-FingerprintJS requests lack `X-Grafana-Device-Id`. Verify whether unheadered requests are intentionally exempt or must be blocked/cookied when `AnonymousDeviceLimit > 0`.

## Functional Requirements
- **FR-1 (Config Parsing)**: The system MUST read `[auth.anonymous] device_limit` as `int64` with default `0` (`pkg/setting/setting.go:375,1655`) and define `device_limit = 0` in `conf/defaults.ini:593`.
  - *Given* `device_limit = 5` in INI or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5`, *When* `readAuthSettings` runs, *Then* `cfg.AnonymousDeviceLimit` MUST equal `5`.
- **FR-2 (Frontend Settings Exposure)**: `getFrontendSettings` MUST populate `AnonymousDeviceLimit` from `hs.Cfg.AnonymousDeviceLimit` (`pkg/api/frontendsettings.go:198`, `pkg/api/dtos/frontend_settings.go:195`), and `GrafanaConfig` MUST type `anonymousDeviceLimit?: number` (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
  - *Given* `cfg.AnonymousDeviceLimit = 10`, *When* `GET /api/frontend/settings` is called, *Then* JSON field `"anonymousDeviceLimit"` MUST equal `10`.
- **FR-3 (Store Device Limit Enforcement)**: When `deviceLimit > 0` and active devices in `[now - 30d, now + 1m]` are `>= deviceLimit`, `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:105-118`) MUST update an existing device whose `updated_at` is within `[now - 30d, now + 1m]` and return `ErrDeviceLimitReached` if the `device_id` does not exist or is expired (`database.go:73-103`).
  - *Given* `deviceLimit = 1` and Device A was updated 1 hour ago, *When* Device B calls `CreateOrUpdateDevice`, *Then* it MUST return `ErrDeviceLimitReached`; *When* Device A calls `CreateOrUpdateDevice`, *Then* it MUST return `nil` and update Device A.
- **FR-4 (Cache Integrity on Limit Rejection & Login Untag)**: `AnonDeviceService.tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) MUST NOT insert `key` into `localCache` when `CreateOrUpdateDevice` returns an error, and `untagDevice` (`impl.go:100-115`) MUST delete the device's cache key from `localCache` upon login.
  - *Given* `deviceLimit = 1` is reached, *When* a new Device B calls `TagDevice` twice in succession, *Then* BOTH calls MUST return `ErrDeviceLimitReached`.
- **FR-5 (Synchronous Auth Rejection)**: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST call `TagDevice` synchronously with request context `ctx`; if `errors.Is(err, anonstore.ErrDeviceLimitReached)`, it MUST return `nil, err` without authenticating.
  - *Given* `TagDevice` returns `ErrDeviceLimitReached`, *When* `Anonymous.Authenticate` executes, *Then* it MUST return `nil` identity and `ErrDeviceLimitReached`.

## Non-Functional Requirements
- **NFR-1 (Performance)**: Cached `TagDevice` execution MUST complete in `< 1ms` p99; uncached `CreateOrUpdateDevice` MUST execute at most 2 indexed SQL statements using `anon_device.device_id` and `anon_device.updated_at` indices (`migrations.go:17-18`) within the request `ctx` deadline.
- **NFR-2 (Reliability & Concurrency)**: `CreateOrUpdateDevice` (`database.go:105-156`) MUST execute `CountDevices` and `updateDevice`/upsert within a single `WithTransactionalDbSession` (or use `time.Now().UTC()` consistently in `updateDevice` WHERE bounds `database.go:80-81`) so clock skew in `device.UpdatedAt` or concurrent callers cannot corrupt enforcement.
- **NFR-3 (Security & Privacy)**: `ClientIP` and `UserAgent` (`database.go:29-30`) are retained up to `keepFor = 61d` (`impl.go:27,170`); `ErrDeviceLimitReached` MUST fail closed in `Anonymous.Authenticate`.
- **NFR-4 (Accessibility & i18n)**: `N/A: No UI markup or user-facing strings are added or modified in this diff.`

## Invariants & Architecture Compliance
- **Wire DI Invariant (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/impl.go:36-45`)**: `ProvideAnonDBStore` MUST accept `(sqlStore db.DB, cfg *setting.Cfg)` so Wire can construct `anonstore.AnonStore` and inject the `anonstore.AnonStore` interface into `ProvideAnonymousDeviceService`, preserving Dependency Inversion.
- **Expiration Window Consistency**: Both `pkg/services/anonymous/anonimpl/anonstore/database.go:16` and `pkg/services/anonymous/anonimpl/api/api.go:18` use `anonymousDeviceExpiration = 30 * 24 * time.Hour`.

## Engineering Standards Compliance
- **S-00 Manifest**: Full-stack change; S-01, S-02, and S-03 apply.
- **S-01 Architecture §2.2 & §4**: Keep `AnonStore` interface boundary between `anonimpl` and `anonstore`.
- **S-02 Coding Practices §1.5 (DIP)**: Fix `ProvideAnonymousDeviceService` (`impl.go:36-43`) to depend on the `anonstore.AnonStore` abstraction rather than constructing `anonstore.ProvideAnonDBStore` directly.
- **S-02 Coding Practices §3 (File-Size Limits)**: All modified files in `pkg/services/anonymous/` are `< 250` lines (`database.go`: 185, `impl.go`: 182, `client.go`: 80, `api.go`: 96). Pre-existing legacy config files (`pkg/setting/setting.go`, `pkg/api/frontendsettings.go`, `packages/grafana-runtime/src/config.ts`) exceed 250 lines and receive single-line field additions only.
- **S-02 Coding Practices §5 & §6 (Error Handling & Testing)**: Handle `ErrDeviceLimitReached` explicitly at the auth client boundary and add missing unit/integration tests.
- **S-03 Documentation §5**: Update `conf/defaults.ini` comments for `device_limit`.

## Standards & Compliance
- **Security/Privacy**: Prevents unbounded anonymous session proliferation when `device_limit > 0`.
- **Rollback**: Setting `[auth.anonymous] device_limit = 0` immediately disables limit enforcement without DB changes.

## Test Plan
1. `TestIntegrationBeyondDeviceLimit` (`pkg/services/anonymous/anonimpl/anonstore/database_test.go:51-70`):
   - Verify creating Device 1 succeeds (`limit = 1`).
   - Verify updating Device 1 when at limit (`limit = 1`) succeeds (`NoError`) and updates `updated_at`/`client_ip`.
   - Verify creating Device 2 when Device 1 is active returns `ErrDeviceLimitReached`.
   - Verify creating Device 2 when Device 1's `updated_at` is older than `30 * 24 * time.Hour` succeeds.
2. `TestIntegrationDeviceService_DeviceLimitAndCache` (`pkg/services/anonymous/anonimpl/impl_test.go`):
   - Verify that when `cfg.AnonymousDeviceLimit = 1`, a second distinct device gets `ErrDeviceLimitReached` on **both** its first and second `TagDevice` calls (proving `localCache` does not cache failed tags).
3. `TestAnonymous_Authenticate_DeviceLimit` (`pkg/services/anonymous/anonimpl/client_test.go:19-69`):
   - Extend `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`, and verify `Anonymous.Authenticate` returns `nil, anonstore.ErrDeviceLimitReached` when `TagDevice` fails with `ErrDeviceLimitReached`, and succeeds (logging warning) on other `TagDevice` errors.

## Traceability
| Requirement | Test |
| --- | --- |
| FR-1, FR-2 | `pkg/api/frontendsettings_test.go` (`GetFrontendSettings`) |
| FR-3, NFR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit` |
| FR-4, NFR-1 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_DeviceLimitAndCache` |
| FR-5, NFR-3 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate` |

## Observability & Operability
- Logs: `authn.service` logs failed anonymous auth attempts (`pkg/services/authn/authnimpl/service.go:230`); `client.go:49` logs `Warn("Failed to tag anonymous session")` for non-limit errors.
- Metrics: `stats.anonymous.device.ui.count` (`impl.go:76`) reports active 30-day anonymous devices; `failedAuth` counter (`authnimpl/service.go:220`) increments on rejected requests.

## Rollout, Flagging & Rollback
- Opt-in via `[auth.anonymous] device_limit` (default `0` preserves existing behavior).
- Rollback by setting `device_limit = 0` or reverting commit.

## Dependencies & Supply Chain
`N/A: No new third-party dependencies are added in this diff.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** While the PR's goal—enforcing a configurable 30-day active anonymous device limit (`[auth.anonymous] device_limit`)—is clear and well-scoped, `tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:87`) caches the device key in `localCache` *before* `CreateOrUpdateDevice` checks the limit, allowing any rejected device to bypass the limit on its second request for 29 minutes. Additionally, `ProvideAnonDBStore` (`pkg/services/anonymous/anonimpl/anonstore/database.go:52`) breaks the Wire provider signature in `pkg/server/wire.go:375`, `untagDevice` (`impl.go:111`) fails to evict `localCache`, `conf/defaults.ini` omits `device_limit`, and `client_test.go` / `impl_test.go` lack tests for limit rejection. Fix these defects before merging.
