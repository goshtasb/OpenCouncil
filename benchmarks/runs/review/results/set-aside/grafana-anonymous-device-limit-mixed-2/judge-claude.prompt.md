You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: Race condition: Multiple concurrent requests could pass the device count check simultaneously and create devices beyond the limit. Consider using a database transaction or lock.
g2: Anonymous authentication now fails entirely if anonDeviceService.TagDevice returns ErrDeviceLimitReached. Previously, device tagging was asynchronous and non-blocking. This change prevents anonymous users from authenticating when the device limit is reached.
g3: The updateDevice function returns ErrDeviceLimitReached when rowsAffected == 0, but zero affected rows means the device doesn't exist or falls outside the time window, not that a limit was reached.
g4: Time window calculation inconsistency: Using device.UpdatedAt.UTC().Add(-anonymousDeviceExpiration) as the lower bound but device.UpdatedAt as the current time may not match the intended logic. Consider using time.Now().UTC() consistently.
g5: The `tagDeviceUI` function populates the local cache with the device ID before the `CreateOrUpdateDevice` call. If `ErrDeviceLimitReached` is returned, the cache entry remains set, allowing subsequent requests to bypass the device limit until the cache expires after 29 minutes.

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The limit's fail-closed behavior and the concurrency contract are undefined. I'll read the tag and auth paths so the ruling matches the code that actually grants anonymous access.ANSWER 1: When `AnonymousDeviceLimit > 0`, `Anonymous.Authenticate` MUST deny anonymous access (nil identity and an error) on every attempt, including retries, for a request with an empty `X-Grafana-Device-Id` or an unparseable client IP, and `CreateOrUpdateDevice` MUST keep the 30-day active-device count `<= AnonymousDeviceLimit` under concurrency by committing the count check and the insert-or-reject in one `WithTransactionalDbSession` (or one row lock held across both); when `AnonymousDeviceLimit <= 0`, those same requests MUST still authenticate anonymously and remain untagged. Check: `go test ./pkg/services/anonymous/anonimpl/ -run TestAnonymous_DeviceLimit_MissingIdentity -count=1` exits 0 only if limit>0 missing-header and bad-IP cases fail closed twice in a row and the limit=0 missing-header case returns an identity; `go test ./pkg/services/anonymous/anonimpl/anonstore/ -run TestIntegrationDeviceLimitConcurrent -count=1` exits 0 only if two concurrent inserts of distinct new device IDs with one slot left yield exactly one success and `CountDevices <= limit`. — Outcome-Wrapped Guards require the cap to bind the authentication outcome whenever the limit is on, because an uncounted request sits outside the limit. Root-cause closure makes the count-and-insert one transaction, and proportionality leaves `limit <= 0` on the existing unlimited path so rollback stays a config change (reversibility).

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I agree the PR itself should not ship as it is. The draft PRD also needs these changes before it can become the build spec:

=== S4 (Chief Engineer round-01, objection) ===
1. **The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2).** Grafana connects to MySQL with `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`, also pinned by the connection-string tests at `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`). With that setting, `RowsAffected` counts rows that matched, not rows that changed. So the check at `rowsAffected == 0` in `anonstore/database.go:93-95` does not misfire when the values are unchanged. **Change:** delete the MySQL half of §4. Keep only the check-then-act race and the "deleted at login but still cached" part.

=== S5 (Chief Engineer round-01, objection) ===
2. **NFR-2's fix doesn't close the race, and the "or" lets two different things satisfy it.** `CountDevices` (`database.go:110`) and the insert (`database.go:149-153`) run in separate DB sessions. That race is real; I confirmed it by reading the code. But wrapping both in `WithTransactionalDbSession` does not stop two transactions from both seeing `count < limit` and both inserting. That holds at Postgres and MySQL default isolation, which is my understanding of how they behave; I didn't test it. The other option NFR-2 offers ("or use `time.Now().UTC()` consistently") only fixes the time bounds, not the race. **Change:** the PRD must say whether the limit is a hard cap or a soft one that concurrent requests can exceed. That decision goes to the Architect (see the question below). The requirement also needs a test: N parallel `CreateOrUpdateDevice` calls with `limit=1`, and a check that at most one new row is created (or at most a stated overshoot, if soft).

=== S6 (Chief Engineer round-01, objection) ===
3. **NFR-1 can't be measured as written.** "<1ms p99" names no benchmark, metric or test harness, and none exists for `TagDevice`. The two-indexed-statements claim is also false when the limit is reached: that path runs the count plus the update. **Change:** turn it into a Go benchmark (`BenchmarkTagDevice_Cached`) with a stated threshold, or drop the number. Say "≤2 SQL statements when uncached and under the limit" and test it with a counting fake `db.DB`.

=== S7 (Chief Engineer round-01, objection) ===
4. **A behaviour change for everyone is left unspecified.** `client.go:44` now calls `TagDevice` synchronously on the request path for **every** anonymous deployment, including `device_limit = 0`. The old code used a goroutine with a 2-minute timeout. So setting `device_limit = 0` does not restore the old behaviour, which contradicts the draft's rollback claim ("Rollback by setting `device_limit = 0`"). Also, with the cache written before the DB write (`impl.go:87` before `:93`), a request whose context is cancelled leaves the device cached but never stored for 29 minutes, which under-counts devices. **Change:** either (a) keep the async tagging when `AnonymousDeviceLimit <= 0` and test it, or (b) state the sync-for-all change and its latency cost. Fix the Rollback section either way.

=== S8 (Chief Engineer round-01, objection) ===
5. **The traceability table and tests point at the wrong things.** FR-1 (config parsing) is mapped to `pkg/api/frontendsettings_test.go`. I found no test of `[auth.anonymous]` parsing in `pkg/setting/setting_test.go`. The env-var case (`GF_AUTH_ANONYMOUS_DEVICE_LIMIT`) only works if the key is in `conf/defaults.ini`, and lines 581-593 there have no `device_limit`. The draft is right on that point. **Change:** map FR-1 to a new `pkg/setting` test covering both the INI value and the env-var override. Map FR-2 alone to a frontend-settings test.

   Test plan item 3 also needs `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`. It returns `nil` today, so the existing `client_test.go:19` cannot exercise the rejection path. Keep that, and add a test pinning that untagging at login clears the cache entry (`impl.go:100-115`).

=== S9 (Chief Engineer round-01, objection) ===
6. **The Wire fix is untested and has no green-build requirement.** `pkg/server/wire.go:375-376` still registers `anonstore.ProvideAnonDBStore`, which now takes an `int64` that nothing provides. Nothing obtains `anonstore.AnonStore` through Wire any more: `impl.go:43` builds the store directly, and `api.go:36` receives it as an argument. I could not run `wire`/`make gen-go` because there's no `go` on this machine, so a failed generation is my expectation, not something I saw. **Change:** keep the draft's `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and re-inject `anonstore.AnonStore` into `ProvideAnonymousDeviceService`. Add an explicit acceptance criterion: `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` pass.

QUESTION FOR ARCHITECT: When `device_limit > 0`, must requests with no `X-Grafana-Device-Id` (or an IP that can't be parsed) be denied anonymous access, or are they intentionally let through? Today they return `nil` early at `impl.go:120-122` / `impl.go:126-128` and get anonymous access. Anyone calling the API directly can skip the limit just by leaving out the header. Separately, is the limit a hard cap that concurrent requests must never exceed, or may it overshoot slightly? FR-3, NFR-2 and the North Star metric can't be tested until both are ruled on.

**Agreements with the draft (I checked these in the code):**

=== S10 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- Every rejected request is logged at error level through `errorLogFunc` (`authnimpl/service.go:225`), which could flood the logs under load. Consider rate-limiting or using debug level.
- `packages/grafana-runtime/src/config.ts:97`, `anonymousDeviceLimit = undefined;`, has no type annotation. Annotate it `number | undefined`.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

I checked v2 against commit `3e3993cd` and it is accurate. The cache-ordering bug is at `impl.go:83-93`. `untagDevice` deletes the device row but never touches the cache (`impl.go:100-115`). Wire still points at the old provider (`pkg/server/wire.go:375-376`), and the cache is not cleared there either. `conf/defaults.ini:581-593` has no `device_limit` entry. The fake's `TagDevice` always returns nil (`anontest/fake.go:23-25`). The line counts in the draft are right (185, 182, 80, 96). Three gaps would still change what gets built or how it is tested:

=== S12 (Chief Engineer round-02, objection) ===
1. **NFR-2 / FR-3 never say what the "one lock" is, and the concurrency test can pass on SQLite only.**
   - **Evidence:** Today the count and the insert run as two separate sessions (`anonstore/database.go:110` and `:149-153`). I searched the `pkg/services/sqlstore` files and the serverlock package for `FOR UPDATE` and lock helpers and found nothing in that scope. `anon_device` has only a unique index on `device_id` and a plain index on `updated_at` (`migrations/anonservice/migrations.go:16-19`). So there is no single row to lock. Ruling 2 already says a plain `WithTransactionalDbSession` at default isolation does not serialize this. On Postgres, under READ COMMITTED, two callers can both count 0 and both insert. `serverlock` is not an option as a drop-in: the tests pass `nil` for it (`impl_test.go`, the `ProvideAnonymousDeviceService(... nil ...)` calls). `InitTestDB` uses SQLite unless `GRAFANA_TEST_DB` is set (`pkg/infra/db/db.go:59`). That means `TestIntegrationDeviceLimitConcurrent` can pass without proving the cap holds on Postgres or MySQL.
   - **Change:** Name the lock for each database inside one `WithTransactionalDbSession`:
     - Postgres: `LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` before the count.
     - MySQL: `SELECT COUNT(*) ... WHERE updated_at BETWEEN ? AND ? FOR UPDATE`. This relies on InnoDB next-key locks on the `updated_at` index.
     - SQLite: an immediate write transaction.

     Or name a different mechanism that works across instances. Then add the concurrency test to the Postgres and MySQL integration runs (`make test-go-integration-postgres`, `make test-go-integration-mysql`, `Makefile:191,198`) as acceptance gates.

=== S13 (Chief Engineer round-02, objection) ===
2. **NFR-1's "at most 2 SQL statements" cannot hold once Ruling 2's lock is added.**
   - **Evidence:** The limit check needs a count plus an upsert or update, which is already 2 statements. The lock from objection 1 is a third on Postgres (`LOCK TABLE`) and on SQLite (`BEGIN IMMEDIATE`), and serverlock would add more (`serverlock.go:239`, `:295`). A counting fake `db.DB` would then fail against a correct build.
   - **Change:** Restate NFR-1 as at most 3 statements when the limit is on (lock + count + write) and at most 1 when the limit is 0, and test both with the counting fake. Alternatively, drop the statement count and keep only `BenchmarkTagDevice_Cached < 1ms/op`.

=== S14 (Chief Engineer round-02, objection) ===
3. **When the limit is on, a store or DB error still lets the request in (fail-open).**
   - **Evidence:** `client.go:44-50` returns `nil, err` only when `errors.Is(err, anonstore.ErrDeviceLimitReached)`. Any other error is logged and an identity is returned. FR-5 adds only "missing identity/IP" to the deny list. If the count query fails (`database.go:110-113`) or the cache/DB is unavailable, the request is never counted but still authenticated. R1's own reasoning says "an uncounted request sits outside the limit."
   - **Change:**
     - FR-5: when `AnonymousDeviceLimit > 0`, *any* non-nil `TagDevice` error makes `Authenticate` return `nil, err`.
     - FR-4: define typed sentinel errors for missing device ID and bad IP, per S-02 Coding Practices §5 "typed error objects".
     - Tests: add a case to `TestAnonymousDeviceLimitMissingIdentity` that sets `anontest.FakeService{ExpectedError: errors.New("db down")}` and asserts a nil identity when the limit is on, and an identity when the limit is 0.

=== S15 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- In an HA setup, `untagDevice` on instance B cannot clear instance A's in-memory cache. A device that logged in on B stays cached on A for up to 29 minutes (`impl.go:42`) without being counted. It's a small overshoot; worth a sentence in Risks.
- The PRD's "Unverified Claims" item about an outside consumer of `anonymousDeviceLimit` is still unverified. Nothing in this diff reads it on the frontend.
- `pkg/server/wireexts_oss.go:55` is a second Wire file listing `ProvideAnonymousDeviceService`, so FR-6's `make gen-go` gate covers it.

=== S16 (Chief Architect tiebreak-01) ===
RULING 1: MEASURE — Run `rg -n "clientFoundRows" pkg/services/sqlstore/sqlstore.go pkg/services/sqlstore/sqlstore_test.go` (Evidence Over Rhetoric). If that DSN sets clientFoundRows=true, delete the MySQL unchanged-row false positive from Problem §4 and keep the check-then-act race plus login-delete cache staleness; if the flag is absent, retain the MySQL defect and leave §4 unchanged.

RULING 2: STANDS — R1 requires a hard cap, so after concurrent inserts CountDevices must be <= AnonymousDeviceLimit, and a plain WithTransactionalDbSession at default isolation does not serialize the check and the insert (Root-Cause Closures). NFR-2 must hold one lock across the count and the insert-or-reject, drop the time.Now() alternative as a race closure, and add TestIntegrationDeviceLimitConcurrent from R1.

RULING 3: STANDS — NFR-1's "<1ms p99" names no harness, so it fails Rulings Must Be Checkable and proportionality. Require BenchmarkTagDevice_Cached with an explicit threshold or drop the number, and assert with a counting db.DB that an uncached call runs ≤2 SQL statements both under the limit and at the limit (count plus update).

RULING 4: STANDS — With device_limit=0, TagDevice stays on the request path, so the Rollback section is false under Reversibility and R1's config-only rollback. When AnonymousDeviceLimit <= 0, keep the previous async tag and its timeout and test that path; when the limit is > 0, TagDevice stays synchronous and fail-closed, and localCache is set only after a successful store (Outcome-Wrapped Guards).

RULING 5: STANDS — FR-1 is INI and env parsing, so trace it to a new pkg/setting test, which requires device_limit in conf/defaults.ini for GF_AUTH_ANONYMOUS_DEVICE_LIMIT (ISO/IEC/IEEE 29148, S-02 Coding Practices §6). Map FR-2 only to the frontend-settings test, make anontest.FakeService.TagDevice return ExpectedError, and add a test that untagDevice removes the localCache key on login.

RULING 6: STANDS — ProvideAnonDBStore's int64 parameter leaves pkg/server/wire.go without a provider while impl.go constructs the store, violating S-02 Coding Practices §1.5 DIP and S-01 Architecture §4. Use ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg), inject anonstore.AnonStore again, and require `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` to exit 0.

SUMMARY: The device limit is a hard fail-closed cap with one lock across count and insert, unlimited mode stays on the previous async tag so rollback is a config change, and the race wording, latency number, test traceability, and Wire graph must be checkable before this change can ship.

=== S17 (Lead PM final draft (plan-v2.md)) ===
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

=== S18 (council review summary, finding credited to Chief Engineer) ===
1. **The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2).** (`pkg/services/sqlstore/sqlstore.go:287`)  
   Grafana connects to MySQL with `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`, also pinned by the connection-string tests at `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`). With that setting, `RowsAffected` counts rows that matched, not rows that changed. So the check at `rowsAffected == 0` in `anonstore/database.go:93-95` does not misfire when the values are unchanged. **Change:** delete the MySQL half of §4. Keep only the check-then-act race and the "deleted at login but still cached" part.
   _Chief Engineer, round 1_

=== S19 (council review summary, finding credited to Chief Engineer) ===
2. **NFR-2's fix doesn't close the race, and the "or" lets two different things satisfy it.** (`database.go:110`)  
   `CountDevices` (`database.go:110`) and the insert (`database.go:149-153`) run in separate DB sessions. That race is real; I confirmed it by reading the code. But wrapping both in `WithTransactionalDbSession` does not stop two transactions from both seeing `count < limit` and both inserting. That holds at Postgres and MySQL default isolation, which is my understanding of how they behave; I didn't test it. The other option NFR-2 offers ("or use `time.Now().UTC()` consistently") only fixes the time bounds, not the race. **Change:** the PRD must say whether the limit is a hard cap or a soft one that concurrent requests can exceed. That decision goes to the Architect (see the question below). The requirement also needs a test: N parallel `CreateOrUpdateDevice` calls with `limit=1`, and a check that at most one new row is created (or at most a stated overshoot, if soft).
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
3. **A behaviour change for everyone is left unspecified.** (`client.go:44`)  
   `client.go:44` now calls `TagDevice` synchronously on the request path for **every** anonymous deployment, including `device_limit = 0`. The old code used a goroutine with a 2-minute timeout. So setting `device_limit = 0` does not restore the old behaviour, which contradicts the draft's rollback claim ("Rollback by setting `device_limit = 0`"). Also, with the cache written before the DB write (`impl.go:87` before `:93`), a request whose context is cancelled leaves the device cached but never stored for 29 minutes, which under-counts devices. **Change:** either (a) keep the async tagging when `AnonymousDeviceLimit <= 0` and test it, or (b) state the sync-for-all change and its latency cost. Fix the Rollback section either way.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
4. **The Wire fix is untested and has no green-build requirement.** (`pkg/server/wire.go:375-376`)  
   `pkg/server/wire.go:375-376` still registers `anonstore.ProvideAnonDBStore`, which now takes an `int64` that nothing provides. Nothing obtains `anonstore.AnonStore` through Wire any more: `impl.go:43` builds the store directly, and `api.go:36` receives it as an argument. I could not run `wire`/`make gen-go` because there's no `go` on this machine, so a failed generation is my expectation, not something I saw. **Change:** keep the draft's `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and re-inject `anonstore.AnonStore` into `ProvideAnonymousDeviceService`. Add an explicit acceptance criterion: `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` pass.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
5. **NFR-2 / FR-3 never say what the "one lock" is, and the concurrency test can pass on SQLite only.** (`anonstore/database.go:110`)  
   Today the count and the insert run as two separate sessions (`anonstore/database.go:110` and `:149-153`). I searched the `pkg/services/sqlstore` files and the serverlock package for `FOR UPDATE` and lock helpers and found nothing in that scope. `anon_device` has only a unique index on `device_id` and a plain index on `updated_at` (`migrations/anonservice/migrations.go:16-19`). So there is no single row to lock. Ruling 2 already says a plain `WithTransactionalDbSession` at default isolation does not serialize this. On Postgres, under READ COMMITTED, two callers can both count 0 and both insert. `serverlock` is not an option as a drop-in: the tests pass `nil` for it (`impl_test.go`, the `ProvideAnonymousDeviceService(... nil ...)` calls). `InitTestDB` uses SQLite unless `GRAFANA_TEST_DB` is set (`pkg/infra/db/db.go:59`). That means `TestIntegrationDeviceLimitConcurrent` can pass without proving the cap holds on Postgres or MySQL.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
