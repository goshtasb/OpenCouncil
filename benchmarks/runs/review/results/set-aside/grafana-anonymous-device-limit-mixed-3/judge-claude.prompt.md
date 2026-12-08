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

=== S2 (Chief Architect questions-01) ===
The ruling turns on how untagged anonymous requests actually authenticate when a device limit is set. I'll read the tag path and the header contract before answering.ANSWER 1: When `AnonymousDeviceLimit > 0`, `Anonymous.Authenticate` MUST return a nil identity and a non-nil error for every request that lacks `X-Grafana-Device-Id` or whose `RemoteAddr` cannot be parsed as an IP; the cap covers every anonymous authentication, including clients that never send the header. When `AnonymousDeviceLimit == 0`, those requests stay on the existing success path. Compliance is an integration test: `device_limit=1` fails both the headerless request and the unparseable-`RemoteAddr` request; `device_limit=0` succeeds for both. — A configured device cap is an outcome-wrapped guard and must fail closed (constitution): a request that cannot be counted is outside the cap. Least privilege (OWASP ASVS) withholds the anonymous identity until the request is attributable to a device inside that limit.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

Verdict on the diff: **it must not ship as is.** I checked the draft's four headline defects against the checkout. All four match the code, though I could only check the Wire one by reading, not by running it (objection 6). The objections below are about the draft PRD: they change what gets built or how it gets tested.

**What I confirmed in the code:**
- **Cache written before the DB write.** `impl.go:85-87` stores the key in `localCache` before `CreateOrUpdateDevice` runs at `impl.go:93`. A device rejected on its first request is found in the cache on its second (`impl.go:83`), gets `nil`, and is authenticated. The same thing happens on any DB error or cancelled request context, because the change now calls `TagDevice` with the request `ctx` (`client.go:44`).
- **The environment variable does nothing.** `applyEnvVariableOverrides` only loops over keys that already exist in the file (`setting.go:687-700`). `[auth.anonymous]` in `conf/defaults.ini:581-592` has no `device_limit`, so `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` is ignored. `conf/sample.ini` and the docs page `index.md` don't mention the setting either.
- **Wire is broken.** `pkg/server/wire.go:375-376` still lists `anonstore.ProvideAnonDBStore`, which now needs an `int64` that nothing provides (`database.go:52`). `ProvideAnonymousDeviceService` also builds its own store instead of receiving it (`impl.go:37,43`).
- **Requests without a device header skip the limit.** `TagDevice` returns `nil` when the `X-Grafana-Device-Id` header is missing or the IP can't be parsed (`impl.go:119-128`).
- **The new test doesn't cover the limit path.**
  - `anontest.FakeService.TagDevice` always returns `nil` and ignores `ExpectedError` (`anontest/fake.go:23-25`).
  - `client_test.go:19` has no test for the limit-reached case.
  - `impl_test.go` only uses `setting.NewCfg()`, so the limit is always 0 there.
- `anonymousDeviceLimit` is set at `packages/grafana-data/src/types/config.ts:200` and `packages/grafana-runtime/src/config.ts:97`. I found nothing that reads it in `public/` or `packages/`.

=== S4 (Chief Engineer round-01, objection) ===
1. **The performance NFRs can't be tested as written.** "< 1ms p99", "< 10ms p99 on local DB" and "<= 2 SQL queries" don't say how they're measured. Basic Rule 4 requires that. The guardrail "authn.Authenticate p99 regression < 5ms" also has no baseline or measurement method.
   *Change:* Either name a Go benchmark (`BenchmarkTagDevice_cached`, with a query-counting fake `db.DB` that asserts 0 queries when cached and ≤2 when not), or remove the latency numbers. Keep the query-count assertion; it can be tested.

=== S5 (Chief Engineer round-01, objection) ===
2. **The North Star metric can't measure what it claims.**
   - `stats.anonymous.device.ui.count` (`impl.go:76`) counts stored rows. It can never see sessions let in through the header bypass or the cache bypass, which are exactly the failures being measured.
   - `failedAuth` is a plain counter with no labels (`authnimpl/metrics.go:13,22`; `service.go:220`), so it can't tell a limit rejection from any other auth failure.

   *Change:* Either add a promised signal and a test for it, for example a counter `anonymous_device_limit_rejections_total` or a log line with `reason=device_limit` in `client.go`, or drop the metric claim and use the FR-3/FR-4 tests as the acceptance gate.

=== S6 (Chief Engineer round-01, objection) ===
3. **The PRD doesn't decide whether requests without a device header are allowed over the limit.** It lists this as a risk with "document or require". That isn't a requirement, and the decision changes both what gets built and what gets tested. With FR-3 in place, a blocked device still loads every page without the header. Requiring the header would block the first HTML page load, because `backend_srv.ts` only adds it after FingerprintJS has loaded.
   *Change:* Write an FR with one Given/When/Then for headerless requests when `device_limit > 0`.
   QUESTION FOR ARCHITECT: When `[auth.anonymous] device_limit > 0`, must `Anonymous.Authenticate` reject requests that have no `X-Grafana-Device-Id` (or whose IP can't be parsed), or are those allowed through deliberately, with the limit applying only to devices that send the header?

=== S7 (Chief Engineer round-01, objection) ===
4. **FR-4 adds scope the diff doesn't show.** "Without redundant `httpReqCopy.Header.Clone()` allocation" is an optimisation, not a fix, and no test can check it. Removing the copy also changes what `TagDevice` receives.
   *Change:* Drop that clause from FR-4. Keep it as a note at most.

=== S8 (Chief Engineer round-01, objection) ===
5. **The concurrency NFR has no test, and the proposed fix doesn't guarantee it.** `CountDevices` (`database.go:110`) and the insert run in separate sessions. Putting them in one `WithTransactionalDbSession` doesn't stop two inserts going over the limit under READ COMMITTED on MySQL or Postgres. It also does nothing across HA instances, since `localCache` is per process.
   *Change:* Either scope the NFR to "best-effort; may exceed the limit by up to the number of concurrent new devices", or name a mechanism that works on all three databases plus a test: N goroutines inserting distinct devices at `limit-1`, asserting the stored count is at most the limit. The traceability table needs a row for it either way.

=== S9 (Chief Engineer round-01, objection) ===
6. **Wire and the build are not verified, here or in the draft.** There is no Go toolchain in this checkout (`go: command not found`), so I couldn't run `make gen-go`, `go build ./pkg/...`, `go vet`, or the anonymous integration tests. Objection 3 under "confirmed" above is based on reading Wire's rules, not on running the generator. FR-5 uses `make gen-go` as its check, which is right, but the PRD has to make it a blocking CI gate. It also has to name the fixed signature, for example `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` with `anonstore.AnonStore` injected again at `impl.go:37`.
   *Change:* Spell out the signature in FR-5, and put `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` in the Test Plan as required before merge.

=== S10 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- The 30-day window is now defined three times: `impl.go:25` (`thirtyDays`), `database.go:16` and `api.go:18`. One constant in `anonstore` would be enough.
- FR-3's fix for logging `errD` at `impl.go:113` is a small unrelated fix. Keep it in its own commit.
- Error typing (02 §5) and the cross-package import of `anonstore.ErrDeviceLimitReached` from `client.go` (01 Rule 2.2) are valid "SHOULD" items.
- The line counts for touched files over 250 lines are correct. Those files were already over the limit; this diff didn't cause it.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

I re-checked draft v2 against the checkout at `3e3993cd`. The Round 1 claims still hold:
- **Cache before write:** `impl.go:87` runs before `impl.go:93`.
- **Headerless and unparseable-IP requests get through:** `impl.go:120-129` returns `nil` for both.
- **Wire is broken:** `wire.go:375-376` against `database.go:52`.
- **Env override doesn't work:** `device_limit` is missing from `conf/defaults.ini:581-592`, and `applyEnvVariableOverrides` (`setting.go:689-702`) only goes through keys that are already in the file.

The five objections below are new problems in the v2 remedies themselves.

=== S12 (Chief Engineer round-02, objection) ===
1. **The FR-2 SQL wrongly rejects expired devices when the cap has room (correctness).** FR-2 adds `ON CONFLICT (device_id) DO UPDATE ... WHERE anon_device.updated_at BETWEEN ? AND ?`.
   - **The failure:** take a device whose row is older than 30 days while the active count is below the limit. The outer `SELECT` returns a row because `COUNT(*) < limit`. The insert then hits the unique `device_id` index (`migrations/anonservice/migrations.go:17`), and the `DO UPDATE WHERE` is false. So `RowsAffected()==0` and the device gets `ErrDeviceLimitReached`.
   - **Why it's a regression:** today the code under the limit does a plain upsert (`database.go:121-148`), so that device would be refreshed and let in.
   - **It's also redundant:** the outer `WHERE count < limit OR EXISTS(active device)` already blocks the only case that must be refused (cap full and device not active).
   - **Change:** remove the `DO UPDATE ... WHERE` clause on SQLite and Postgres. MySQL `ON DUPLICATE KEY UPDATE` already has no such clause. Add a Given/When/Then: with `deviceLimit = 2`, one active device and one expired device `C`, `CreateOrUpdateDevice(C)` returns `nil` and `C.updated_at` is refreshed.

=== S13 (Chief Engineer round-02, objection) ===
2. **The MySQL guard depends on an isolation level the operator controls (Ruling 5).** Grafana adds `transaction_isolation` to the MySQL connection string from `[database] isolation_level` (`pkg/services/sqlstore/sqlstore.go:302-305`).
   - **The failure:** under `READ-COMMITTED`, InnoDB turns off gap locks. A `COUNT(*) ... FOR UPDATE` subquery then locks only rows that already exist. Two concurrent inserts of new `device_id`s at `limit-1` can both commit.
   - FR-2's MySQL mechanism only enforces the cap under the default REPEATABLE-READ. That is the best-effort overshoot Ruling 5 rejected.
   - **Testing gap:** the NFR test as written would run only on the default SQLite test DB, where writes are serialized anyway, so it cannot catch this.
   - **Change:**
     - Name a MySQL lock that doesn't rely on gap locks. Example: `SELECT GET_LOCK('anon_device_limit', <bounded timeout>)` / `RELEASE_LOCK` in the same session, around the guarded insert.
     - Require `TestIntegrationConcurrentDeviceLimit` to run on the MySQL and Postgres integration databases, including MySQL with `isolation_level = READ-COMMITTED`.
     - Add that to the Traceability row.

=== S14 (Chief Engineer round-02, objection) ===
3. **The merge gate never runs the performance requirement (Ruling 1).** NFR-Perf and the traceability row name `BenchmarkTagDevice_cached` and say it MUST assert query counts.
   - The blocking gate is `go test ./pkg/services/anonymous/...` (FR-5 / Test Plan), and `go test` skips `Benchmark*` functions unless `-bench` is passed. So the "0 on cache hit / ≤2 on miss" check never runs at merge.
   - "SQL queries" is also not defined. FR-2 on Postgres issues `LOCK TABLE` plus `INSERT` plus transaction begin/commit, so whether "≤2" holds depends on what gets counted.
   - **Change:**
     - Rename it to `TestTagDevice_queryCount`.
     - Define the counted unit as calls to `db.DB.WithDbSession` / `WithTransactionalDbSession` on the wrapper (`pkg/infra/db/db.go:16-20`).
     - Assert 0 calls on a cache hit and ≤2 on a miss.

=== S15 (Chief Engineer round-02, objection) ===
4. **Store errors still let requests through when a limit is set (Ruling 3).** In the diff, `client.go` returns `nil, err` only when `errors.Is(err, ErrDeviceLimitReached)`. Any other error is logged with `Warn` and the anonymous identity is still returned.
   - **The failure:** with `deviceLimit > 0`, if the DB is unavailable, `CountDevices` (`database.go:110-113`) or the guarded write fails. That request is admitted uncounted.
   - Ruling 3 says "a request that cannot be counted is outside the cap and must fail closed." FR-4 and FR-6 cover only the limit error and the missing-header / bad-IP cases.
   - **Change:**
     - Extend FR-4: when `cfg.AnonymousDeviceLimit > 0`, any non-nil `TagDevice` error makes `Authenticate` return `nil, err`. When the limit is 0, keep today's log-and-continue behaviour.
     - Add a `TestAnonymous_Authenticate` case with `FakeService.ExpectedError = errors.New("db")`. This depends on the `anontest/fake.go:23-25` change already in the Test Plan.

=== S16 (Chief Engineer round-02, objection) ===
5. **The FR-6 risk entry claims a mitigation that doesn't exist.**
   - **What the code does:** the only place I found that sets the header is `public/app/core/services/backend_srv.ts:161`, on fetch/XHR requests. A top-level browser page load (`GET /`) never carries `X-Grafana-Device-Id`. `Anonymous.Test` always returns `true` (`client.go:61-64`), so that page load goes through anonymous authentication.
   - **Consequence:** under FR-6 / Ruling R1, every anonymous page load is refused whenever `device_limit > 0`. "Enforce only when > 0" restates the condition the risk applies to; it does not reduce it.
   - **What I'm not asking for:** I don't dispute R1, which is binding.
   - **What the PRD must do:**
     - State this outcome in Risks and in Rollout.
     - Add a matching warning next to `device_limit` in `conf/sample.ini` and in the docs page FR-1 names.
     - Add a Given/When/Then and an integration test: with `device_limit = 1`, a request with no device header to `/` gets no anonymous identity. This makes the shipped behaviour explicit and tested rather than a side effect.

=== S17 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- I dropped one concern after checking. Same-second MySQL updates would not falsely return `RowsAffected()==0`, because the DSN sets `clientFoundRows=true` (`sqlstore.go:287`).
- The FR-4 log assertion is feasible with the existing `pkg/infra/log/logtest/fake.go`, which records the `Warn` context.
- The FR-3 cache eviction in `untagDevice` is feasible: `CacheKey()` uses only `device_id` (`database.go:35-37`), which is in the header there.
- **Unverified claim:** the draft says frontend use of `anonymousDeviceLimit` might be "in a companion PR". That can't be checked from this repository; my grep found no consumer under `public/`.

=== S18 (Chief Architect tiebreak-01) ===
RULING 1: STANDS — ISO/IEC/IEEE 29148 and Rulings Must Be Checkable: an NFR with no measurement method is not a requirement. Name `BenchmarkTagDevice_cached` with a query-counting fake that asserts 0 queries on a cache hit and at most 2 on a miss, or delete the latency ceilings; the "< 5ms" authn guardrail needs a named baseline or it is dropped.

RULING 2: STANDS — Constitution Verifiable Telemetry (SRE SLI practice): `stats.anonymous.device.ui.count` counts stored rows and `failedAuth` has no reason label, so neither observes cache or header bypass. Add a tested signal such as `anonymous_device_limit_rejections_total` or a `reason=device_limit` log, or drop the North Star claim and accept on the FR-3 and FR-4 tests.

RULING 3: STANDS — Constitution Outcome-Wrapped Guards, bound by ruling R1: a request that cannot be counted is outside the cap and must fail closed (OWASP ASVS least privilege). The PRD must add one Given/When/Then: `device_limit > 0` rejects a missing `X-Grafana-Device-Id` and an unparseable `RemoteAddr`; `device_limit == 0` keeps the current success path, asserted by that integration test.

RULING 4: STANDS — Proportionality: do not invent scope the diff does not show. Strip the `Header.Clone` clause from FR-4; it is an untestable optimization and it changes the request passed to `TagDevice`.

RULING 5: STANDS — Constitution Outcome-Wrapped Guards and Root-Cause Closures: `WithTransactionalDbSession` under READ COMMITTED does not stop two inserts at `limit-1` from both committing on MySQL or Postgres. Best-effort overshoot is fail-open and is rejected; the PRD must name one write that enforces the cap on MySQL, Postgres, and SQLite, plus an N-goroutine test that stored count ≤ limit and a traceability row.

RULING 6: STANDS — 02 Coding Practices §1.5 Dependency Inversion and 01 Architecture §2: FR-5 must state `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and restore `anonstore.AnonStore` injection into `ProvideAnonymousDeviceService`. Merge is blocked until `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` passes in this repository.

SUMMARY: The cap ships only if it fails closed and is checkable: cache after a successful write, headerless requests rejected when the limit is set, env and Wire fixed to the named signature, a signal that observes rejections, and tests for query count and the concurrent insert bound.

=== S19 (Lead PM final draft (plan-v2.md)) ===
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

=== S20 (council review summary, finding credited to Chief Engineer) ===
1. **The North Star metric can't measure what it claims.** (`impl.go:76`)  
   `stats.anonymous.device.ui.count` (`impl.go:76`) counts stored rows. It can never see sessions let in through the header bypass or the cache bypass, which are exactly the failures being measured.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
2. **The concurrency NFR has no test, and the proposed fix doesn't guarantee it.** (`database.go:110`)  
   `CountDevices` (`database.go:110`) and the insert run in separate sessions. Putting them in one `WithTransactionalDbSession` doesn't stop two inserts going over the limit under READ COMMITTED on MySQL or Postgres. It also does nothing across HA instances, since `localCache` is per process.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
3. **Wire and the build are not verified, here or in the draft.** (`impl.go:37`)  
   There is no Go toolchain in this checkout (`go: command not found`), so I couldn't run `make gen-go`, `go build ./pkg/...`, `go vet`, or the anonymous integration tests. Objection 3 under "confirmed" above is based on reading Wire's rules, not on running the generator. FR-5 uses `make gen-go` as its check, which is right, but the PRD has to make it a blocking CI gate. It also has to name the fixed signature, for example `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` with `anonstore.AnonStore` injected again at `impl.go:37`.
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
4. **The FR-6 risk entry claims a mitigation that doesn't exist.** (`public/app/core/services/backend_srv.ts:161`)  
   **What the code does:** the only place I found that sets the header is `public/app/core/services/backend_srv.ts:161`, on fetch/XHR requests. A top-level browser page load (`GET /`) never carries `X-Grafana-Device-Id`. `Anonymous.Test` always returns `true` (`client.go:61-64`), so that page load goes through anonymous authentication.
   _Chief Engineer, round 2_

=== S24 (council review summary, finding credited to Chief Engineer) ===
5. **The performance NFRs can't be tested as written.**  
   "< 1ms p99", "< 10ms p99 on local DB" and "<= 2 SQL queries" don't say how they're measured. Basic Rule 4 requires that. The guardrail "authn.Authenticate p99 regression < 5ms" also has no baseline or measurement method.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
