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

=== S2 (Chief Architect questions-01) ===
ANSWER 1: When `auth.anonymous.device_limit` > 0, a missing or empty `X-Grafana-Device-Id` MUST fail anonymous authentication with an error and MUST insert no `anon_device` row; when `device_limit` is 0 the same request MUST authenticate and stay untracked. Check: integration test with `device_limit=1` and no header expects an error and `ListDevices` count 0; with `device_limit=0` and no header expects success and count 0. — Untracked access makes the quota unenforceable, and an IP plus User-Agent fingerprint is a second identity scheme this change does not contain. Fail closed on missing identity (outcome-wrapped guards) and keep a single device key (simplicity, single source of truth).
ANSWER 2: `ErrDeviceLimitReached` MUST map to HTTP 429 with stable code `anonymous-device-limit` and a message that the anonymous device limit is reached, and the body MUST leave out the configured limit and the live device count; every other anonymous auth error MUST keep its existing status. Check: handler test asserts status 429, JSON code `anonymous-device-limit`, and no configured-limit value; a non-quota auth failure stays 401. — A device quota is a capacity refusal, so 429 (RFC 6585, RFC 9457) stays distinct from credential failure for the auth SLI and the kill-switch runbook. Leaving the numbers out keeps the response least-privilege (OWASP) and machine-checkable.

=== S3 (Chief Architect questions-02) ===
The quota race is a policy choice the diff leaves open. I'll confirm how this store runs transactions so the ruling names a checkable lock, not a guess.ANSWER 1: When `device_limit > 0`, `CreateOrUpdateDevice` MUST enforce a hard cap: capture one UTC `now`, then inside one `sqlStore` transaction (`WithTransactionalDbSession`) acquire a database-scoped lock before any read — MySQL `GET_LOCK('anon-device-limit', 1)` with `RELEASE_LOCK` on every return, Postgres `SET lock_timeout = '1s'` then `pg_advisory_xact_lock` on a package-level constant, SQLite `PRAGMA busy_timeout = 1000` and `BEGIN IMMEDIATE` before the count — chosen with the existing `GetDBType()` switch; the in-transaction count uses `anonymousDeviceExpiration` (`30 * 24 * time.Hour`) and that `now`; an in-window device refreshes `updated_at` and keeps the same slot; a new device inserts only when that count is `< device_limit`, otherwise the call returns `ErrDeviceLimitReached`; a lock or transaction failure returns that error and inserts no row; `device_limit == 0` stays the unlocked upsert. Check: `go test ./pkg/services/anonymous/anonimpl/anonstore/ -run TestIntegrationDeviceLimit_HardCapUnderConcurrency -count=1` after raising the test DB max open connections to at least 20, and the test repeats 5 times (a) `limit=1` with 20 barrier-started distinct new device IDs yields exactly 1 nil error, 19 `errors.Is` `ErrDeviceLimitReached`, and `CountDevices` over the 30-day window equals 1; (b) one in-window row already stored, 10 barrier-started new IDs all return `ErrDeviceLimitReached`, one concurrent refresh of that stored device ID returns nil, and the count stays 1. A pool left at 1 connection invalidates the check. — Outcome-wrapped guards require the quota to bind the committed insert during the concurrent first-seen spike that exhausts capacity, and one database lock in that same transaction is the shared source of truth across Grafana processes while staying on the existing `anon_device` schema (simplicity, single source of truth).

=== S4 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 10

I checked these by reading the source only. `go` and `wire` are not installed in this checkout (`which go wire` returned "not found"), so I could not run tests, wire generation or the build. Every finding below comes from reading the code.

=== S5 (Chief Engineer round-01, objection) ===
1. **The cache is written before the database write, so a rejected device gets in on its next request (verified).** `pkg/services/anonymous/anonimpl/impl.go:86` calls `a.localCache.SetDefault(key, …)` before `CreateOrUpdateDevice` runs at `impl.go:92`. When the write returns `ErrDeviceLimitReached`, the key stays cached. The cache lasts 29 minutes (`impl.go:42`). Any request from the same device ID in that time returns `nil` at `impl.go:83-85`, and `client.go:44` then authenticates it. The limit is enforced for one request per device ID every 29 minutes. Required change: write the cache only after `CreateOrUpdateDevice` succeeds. Add test `TestIntegrationDeviceService_limitNotCachedOnReject` (limit=1, a second device ID called twice, both calls must return `ErrDeviceLimitReached`). This matches draft FR-04, but the draft does not name a fix site.

=== S6 (Chief Engineer round-01, objection) ===
2. **Ruling R1 is not implemented, and there is a second bypass the draft missed (verified).** A missing header returns `nil` at `impl.go:120-122`. A remote address that fails to parse also returns `nil` at `impl.go:125-129`, so the request authenticates untracked even when `device_limit > 0`. The PRD must add an FR for each path:
   - When `device_limit > 0`, a missing or empty header, or an unparseable IP, must return an error and insert no row.
   - When `device_limit = 0`, the request must succeed untracked.
   - Add the R1 check tests: no header with limit=1 gives an error and `ListDevices` returns 0; no header with limit=0 succeeds and `ListDevices` returns 0.
   - The PRD must also decide whether the IP-parse path follows R1. If it does not, it remains a bypass.

=== S7 (Chief Engineer round-01, objection) ===
3. **Ruling R2 is not implemented (verified).** `ErrDeviceLimitReached` is a plain `fmt.Errorf` (`anonstore/database.go:18`). `contexthandler.go:116-124` only stores the error in `reqContext.LookupTokenErr`, and nothing in the diff maps it to 429. The PRD needs:
   - A new FR: return 429 with code `anonymous-device-limit`, and leave the limit and the live device count out of the body.
   - A handler test that checks for 429, that code, and the absence of the limit value. A non-quota anonymous failure must stay 401.
   - A typed error, for example `errutil.TooManyRequests(...)`, in place of `fmt.Errorf` (02 Coding Practices §5, "typed error objects").

=== S8 (Chief Engineer round-01, objection) ===
4. **A retried update sends broken SQL (verified).** `anonstore/database.go:84` runs `args = append([]interface{}{query}, args...)` inside the `WithDbSession` callback, and that callback rewrites the captured slice. `pkg/services/sqlstore/session.go:86-103,127` re-runs the callback on SQLite `ErrLocked`/`ErrBusy`. On the second attempt the args are `[query, query, ip, …]`, so the statement is wrong. SQLite is the default database. The draft lists this only as an NFR, with no fix and no test. Required change: build the args slice outside the closure. Also add a unit test that runs the callback twice, or document why such a test cannot be written.

=== S9 (Chief Engineer round-01, objection) ===
5. **Wire still provides the old store (verified statically, not run).** `pkg/server/wire.go:375-376` still lists `anonstore.ProvideAnonDBStore` and binds `AnonStore`. The function now takes `(db.DB, int64)`, and I found no `int64` provider in that set. After this diff the service builds its own store at `impl.go:43`, so the provider is either unsatisfiable or unused. Required change: remove both lines from `wire.go`, or inject the limit some other way. Make "wire generation and `go build ./pkg/...` pass" an explicit gate, because `wire_gen.go` is gitignored (`.gitignore:192`) and nothing committed proves the build works.

=== S10 (Chief Engineer round-01, objection) ===
6. **"MUST return `ErrDeviceLimitReached`" in FR-02 is not true under concurrency (verified).** `database.go:108-117` reads `CountDevices` and then inserts, with no transaction or lock around the two steps. N new devices arriving at the same time can all read `count < limit` and all insert. The draft names TOCTOU only in its summary, and its FR-02 implies a hard limit. See the question at the end of this reply. The PRD must state the semantics that are chosen and test them.

=== S11 (Chief Engineer round-01, objection) ===
7. **Tagging is now synchronous even when the limit is off, and the latency NFRs cannot be measured (verified).** `client.go:44` now calls `TagDevice` inline for every anonymous request, including when `device_limit = 0`. The base version ran it in a goroutine with a 2-minute timeout, and this diff removed that. With no limit set, a cache miss now adds an `INSERT … ON CONFLICT` to each first request per device. The draft's numbers ("≤ 0ms" regression, "≤ 5ms", "≤ 1ms", "≤ 20ms p95") do not say how they are measured, and I found no benchmark in this checkout. Required change, either:
   - keep the async path when `device_limit == 0` (the safer choice, since it preserves current behaviour), or
   - name a benchmark, for example a `BenchmarkAnonymous_Authenticate` with a stubbed store, and the threshold it must meet.

=== S12 (Chief Engineer round-01, objection) ===
8. **The tests do not cover what the PRD promises (verified).**
   - `client_test.go:19-55` uses `anontest.NewFakeService()` and never injects `ErrDeviceLimitReached`, so the new branch at `client.go:45-47` is untested.
   - No test covers FR-03, an existing device refreshing while the instance is at the limit. `TestIntegrationBeyondDeviceLimit` (`database_test.go:51-70`) only checks rejection.
   - No test covers the `updated_at BETWEEN` window: a device older than 30 days must be rejected at the limit.
   - The PRD should list all three tests. Under "Fixed Means Tested", the test for objection 1 must fail on the current code before the fix.

=== S13 (Chief Engineer round-01, objection) ===
9. **The draft states things that are false or not in the diff.**
   - (a) It says the setting can be reverted "without restarts". That is false: the limit is read once in `setting.go` (`readAuthSettings`) and fixed into the store when it is built (`impl.go:43`). Changing `device_limit` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` needs a restart, and the Kill Switch and Runbook sections must say so.
   - (b) The metric `grafana_anonymous_device_limit_exceeded_total` does not exist in the diff. That is invented scope; either mark it as new required work with a test, or drop it.
   - (c) "Engineering Council unanimously rules" and the Chief Architect ruling in the Brief come before any ruling and must be removed.
   - (d) The runbook says "401 errors". Under R2 the status is 429.

=== S14 (Chief Engineer round-01, objection) ===
10. **The new key is missing from the config files (verified).** `conf/defaults.ini:581` and `conf/sample.ini:570` contain no `device_limit` entry under `[auth.anonymous]`. Required change: add `device_limit = 0` with a comment saying 0 means unlimited and the window is a rolling 30 days. This is the place Grafana documents config keys.

QUESTION FOR ARCHITECT: When `device_limit > 0`, is the limit a soft cap that may be exceeded by up to the number of concurrent first-time requests (count then insert, as written), or a hard cap that must hold under concurrency (count and insert in one transaction with a lock or conditional insert)? And what concurrency test pins whichever is chosen?

=== S15 (Chief Engineer round-01, notes) ===
Notes (not objections):
- `anonymousDeviceLimit` is exposed through `packages/grafana-data/src/types/config.ts:200` and `grafana-runtime/src/config.ts:97`, but nothing in `public/` or `packages/` uses it.
- The comment on `updateDevice` at `database.go:72` describes a time window. In practice the function's only caller relies on its "not found means limit reached" behaviour.
- `anonymousDeviceExpiration` is defined twice (`anonstore/database.go:16`, `api/api.go:18`). Exporting one copy would avoid drift.
- I checked one MySQL concern and it does not apply: the DSN sets `clientFoundRows=true` (`sqlstore_test.go:35`), so an update that changes nothing does not report 0 rows.
- An index on `anon_device.updated_at` exists (`migrations/anonservice/migrations.go:24`), so `CountDevices` uses an index.

=== S16 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

All ten objections from round 1 are adopted in draft v2. I checked them against commit `0e8f42c6` and they hold. The draft still has these defects:

=== S17 (Chief Engineer round-02, objection) ===
1. **FR-06 points at code that never writes a response, and leaves page loads undefined.**
   - **Evidence:** `ContextHandler` writes no status code. On an auth error it only stores the error in `reqContext.LookupTokenErr` (`pkg/services/contexthandler/contexthandler.go:116-124`). The status is decided later in `pkg/middleware/auth.go`:
     - `Auth` calls `notAuthorized` (`auth.go:131-139`).
     - For API requests that returns 401 JSON (`auth.go:37-38`). For other requests it redirects to `/login` (`auth.go:50`).
     - Routes without `ReqSignedIn` never fail. They carry on as an unauthenticated request, so a rejected device gets neither 429 nor 401 there.
   - **Change required:**
     - Retarget FR-06 and the traceability row to `pkg/middleware/auth.go`. In `notAuthorized`, check `errors.Is(c.LookupTokenErr, anonstore.ErrDeviceLimitReached)`, or `errors.As` on the errutil type. The authn service wraps client errors with `errors.Join` (`pkg/services/authn/authnimpl/service.go:207`), so a plain equality check will not match.
     - State what a non-API page load gets. R2 says "MUST map to HTTP 429" with no exception, so it is 429, not a `/login` redirect.
     - Rename the test to something like `TestMiddleware_Auth_AnonDeviceLimit`. It must cover the API case and the page case, and show that a non-quota failure still returns 401 or the redirect.

=== S18 (Chief Engineer round-02, objection) ===
2. **The configured limit is sent to every unauthenticated client, against R2's rule to omit it.**
   - **Evidence:** The diff adds `AnonymousDeviceLimit` to the frontend settings (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`). Those settings reach clients in three ways:
     - the HTML boot data (`pkg/api/index.go:29`)
     - the login page, which has no auth at all (`pkg/api/login.go:101`, route `api.go:76`)
     - `GET /api/frontend/settings/` (`api.go:417`)
   - So a device that has just been refused with 429 can still read the exact limit from `/login`. R2's least-privilege reasoning is defeated.
   - Nothing reads the field. `grep -rln anonymousDeviceLimit public packages` finds only the two type declarations. The draft's "Unverified Claim 1" (front-end use "handled outside repository") cannot be verified from this repository.
   - **Change required:** remove the field from the DTO, `frontendsettings.go`, and both `config.ts` files. If it must stay, add a requirement and test that it is withheld from anonymous and unauthenticated requests. Delete Claim 1.

=== S19 (Chief Engineer round-02, objection) ===
3. **FR-02 and the test plan leave out binding parts of R3.**
   - **Missing from FR-02:**
     - Capture one UTC "now" and use it for both the in-transaction count and the expiry window.
     - MySQL: `GET_LOCK('anon-device-limit', 1)`, with `RELEASE_LOCK` on every return path.
     - Postgres: `SET lock_timeout = '1s'`.
     - SQLite: `PRAGMA busy_timeout = 1000`.
     - A lock or transaction failure must return an error and insert no row.
     - `device_limit == 0` must stay the unlocked upsert.
   - **Missing from the test plan:** R3 case (b). With one in-window row already stored, start 10 new IDs and 1 refresh of the stored ID behind a barrier. Expect 10 `ErrDeviceLimitReached`, the refresh returns `nil`, and the count stays 1.
   - **Change required:** add those clauses to FR-02, and add case (b) to `TestIntegrationDeviceLimitHardCapUnderConcurrency`, run 5 times as R3 requires.

=== S20 (Chief Engineer round-02, objection) ===
4. **FR-05 cannot be met without changing `client.go`, but the draft does not list it.**
   - **Evidence:** `client.go:44-50` fails authentication only when the error is `ErrDeviceLimitReached`. Any other `TagDevice` error is logged as a warning and the identity is still returned. A new "missing header / bad IP" error would therefore authenticate, which breaks R1.
   - **Change required:**
     - Add `client.go` to FR-05's implementation target.
     - When `device_limit > 0`, `Authenticate` must return every `TagDevice` error.
     - Name the error type R1 uses and the status it maps to. R2 says "every other anonymous auth error MUST keep its existing status", which is 401.
     - Add a test in `client_test.go`.

=== S21 (Chief Engineer round-02, objection) ===
5. **The observability section is invented.**
   - **Evidence:** `auth.anonymous.deviceLimitExceeded` appears nowhere in `pkg/` (I grepped for it) and nothing in the PRD creates it. `authn.failedAuth` is a Go field name, not a metric. The real metric is `grafana_authn_authn_failed_authentication_total` (`pkg/services/authn/authnimpl/metrics.go:8-9,22-26`), and it counts every auth failure, not quota rejections. Ruling 9 already dropped an uninstrumented metric for the same reason.
   - **Change required:** either cut the telemetry section back to the real counter and say it is not quota-specific, or add a new quota counter or log key as an FR with a test.

=== S22 (Chief Engineer round-02, objection) ===
6. **Several statements in the draft are false.** Ruling 9 requires evidence over rhetoric.
   - "Clean revert of the 11 commits". The change is one commit (`git log`: `0e8f42c6` on top of `bdf89565`) touching 11 files.
   - "03 Documentation §6 (Config Documentation)". §6 is titled "Documentation Maintenance". Cite the Ruling 10 requirement instead.
   - "HTTP 429 prevents oracle timing attacks". Nothing supports this. Delete it.
   - NFR-Performance, "≤ 0.1 ms regression". It has no baseline, and `BenchmarkAnonymous_Authenticate` does not exist yet. State that it is a new benchmark on a stubbed store, measured against the `device_limit == 0` path at the base commit, per Ruling 7.
   - The Executive Summary says "The Council Lead and Chief Architect rule". The Lead has no ruling authority. Attribute the rejection to the Architect's round 1 summary only.

Verified and correct in v2:

=== S23 (Chief Engineer round-02, notes) ===
Notes (not objections):
- In the TS change, `anonymousDeviceLimit = undefined` gives the class field the type `undefined`. Moot if objection 2 removes the field.
- FR-03's "update to now" should say "to the single captured now" once R3 is applied.

=== S24 (Chief Architect tiebreak-01) ===
The tie-break turns on whether each objection is already proven in this diff. I will check the cited sites before ruling.RULING 1: STANDS — Outcome-wrapped guards: `tagDeviceUI` writes `localCache` before `CreateOrUpdateDevice`, so `ErrDeviceLimitReached` still leaves the key cached for 29 minutes and the next `Authenticate` succeeds. The PRD must require the cache write only after a successful write, and `TestIntegrationDeviceService_limitNotCachedOnReject` (limit=1, second device ID, both calls `errors.Is` `ErrDeviceLimitReached`) must fail on the current code.
RULING 2: STANDS — R1, outcome-wrapped guards and single source of truth: with `device_limit > 0`, a missing or empty `X-Grafana-Device-Id` and an unparseable remote address must each return an error and insert no row; with `device_limit` 0 both must authenticate untracked. The PRD must add those requirements and the header tests plus the same pair for the IP-parse path.
RULING 3: STANDS — R2 and 02 Coding Practices §5: `ErrDeviceLimitReached` is a plain `fmt.Errorf`, and this diff maps it to no HTTP status. The PRD must require a typed too-many-requests error, HTTP 429 with code `anonymous-device-limit` and a body that omits the configured limit and the live count, a handler test for that response, and status 401 for every other anonymous auth failure.
RULING 4: STANDS — Root-cause closures: `updateDevice` appends the query onto the captured `args` slice inside the `WithDbSession` callback, which sqlstore re-runs on SQLite `ErrLocked`/`ErrBusy`, so the retry executes the query text as a bound argument. Build the args slice before the closure, and add a test that runs the callback twice or state in the PRD why that test cannot be written in this repository.
RULING 5: STANDS — 01 Architecture §2 and single source of truth: `ProvideAnonDBStore` now takes `(db.DB, int64)` while `pkg/server/wire.go` is outside the diff and still provides the old constructor, and `impl.go` builds a second store. Remove that provider and the `AnonStore` binding, or inject the limit through a Wire-satisfiable provider, and gate on `wire` generation plus `go build ./pkg/...` because `wire_gen.go` is gitignored.
RULING 6: STANDS — R3, outcome-wrapped guards: `CountDevices` then insert is a soft cap, and FR-02 must state the hard cap. The PRD must require one `WithTransactionalDbSession`, the `GetDBType()` lock from R3, refresh of an in-window device, insert only when the in-transaction count is `< device_limit`, and `TestIntegrationDeviceLimitHardCapUnderConcurrency` with the test DB pool raised to at least 20 connections.
RULING 7: STANDS — Proportionality and reversibility (SRE hot path): `device_limit == 0` must keep `TagDevice` off the `Authenticate` success path by restoring the async call with the 2-minute timeout; `device_limit > 0` must call it synchronously so the quota error fails auth. Drop the unmeasured millisecond NFRs, or replace them with `BenchmarkAnonymous_Authenticate` on a stubbed store and a named threshold.
RULING 8: STANDS — 02 Coding Practices §6: `client_test.go` is unchanged and uses a fake service, so the `ErrDeviceLimitReached` branch is untested, and `TestIntegrationBeyondDeviceLimit` only rejects a second new device. The PRD must require an `Authenticate` test for that error, an at-limit refresh test for FR-03, and a test that a device older than 30 days is rejected at the limit; the objection-1 test must fail before its fix.
RULING 9: STANDS — Evidence over rhetoric and R2: `device_limit` is read once in `readAuthSettings` and copied into the store at construction, so the kill switch and runbook must say a restart is required; `grafana_anonymous_device_limit_exceeded_total` is absent from the diff and must be dropped or marked as new work with a test; the pre-ruling “Council unanimously rules” text must be removed; the runbook status must be 429.
RULING 10: STANDS — 03 Documentation §6: `conf/defaults.ini` and `conf/sample.ini` are not in the change, so `[auth.anonymous] device_limit` is undocumented. Add `device_limit = 0` under `[auth.anonymous]` in both files, with a comment that 0 means unlimited and the window is a rolling 30 days.
SUMMARY: The quota ships only when R1–R3 hold, the cache and SQL args follow a successful committed write, the unlimited path stays asynchronous, and Wire, ini docs, tests, and the runbook match the code.

=== S25 (Lead PM final draft (plan-v2.md)) ===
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

=== S26 (council review summary, finding credited to Chief Engineer) ===
1. **The cache is written before the database write, so a rejected device gets in on its next request (verified).** (`pkg/services/anonymous/anonimpl/impl.go:86`)  
   `pkg/services/anonymous/anonimpl/impl.go:86` calls `a.localCache.SetDefault(key, …)` before `CreateOrUpdateDevice` runs at `impl.go:92`. When the write returns `ErrDeviceLimitReached`, the key stays cached. The cache lasts 29 minutes (`impl.go:42`). Any request from the same device ID in that time returns `nil` at `impl.go:83-85`, and `client.go:44` then authenticates it. The limit is enforced for one request per device ID every 29 minutes. Required change: write the cache only after `CreateOrUpdateDevice` succeeds. Add test `TestIntegrationDeviceService_limitNotCachedOnReject` (limit=1, a second device ID called twice, both calls must return `ErrDeviceLimitReached`). This matches draft FR-04, but the draft does not name a fix site.
   _Chief Engineer, round 1_

=== S27 (council review summary, finding credited to Chief Engineer) ===
2. **A retried update sends broken SQL (verified).** (`anonstore/database.go:84`)  
   `anonstore/database.go:84` runs `args = append([]interface{}{query}, args...)` inside the `WithDbSession` callback, and that callback rewrites the captured slice. `pkg/services/sqlstore/session.go:86-103,127` re-runs the callback on SQLite `ErrLocked`/`ErrBusy`. On the second attempt the args are `[query, query, ip, …]`, so the statement is wrong. SQLite is the default database. The draft lists this only as an NFR, with no fix and no test. Required change: build the args slice outside the closure. Also add a unit test that runs the callback twice, or document why such a test cannot be written.
   _Chief Engineer, round 1_

=== S28 (council review summary, finding credited to Chief Engineer) ===
3. **Wire still provides the old store (verified statically, not run).** (`pkg/server/wire.go:375-376`)  
   `pkg/server/wire.go:375-376` still lists `anonstore.ProvideAnonDBStore` and binds `AnonStore`. The function now takes `(db.DB, int64)`, and I found no `int64` provider in that set. After this diff the service builds its own store at `impl.go:43`, so the provider is either unsatisfiable or unused. Required change: remove both lines from `wire.go`, or inject the limit some other way. Make "wire generation and `go build ./pkg/...` pass" an explicit gate, because `wire_gen.go` is gitignored (`.gitignore:192`) and nothing committed proves the build works.
   _Chief Engineer, round 1_

=== S29 (council review summary, finding credited to Chief Engineer) ===
4. **"MUST return `ErrDeviceLimitReached`" in FR-02 is not true under concurrency (verified).** (`database.go:108-117`)  
   `database.go:108-117` reads `CountDevices` and then inserts, with no transaction or lock around the two steps. N new devices arriving at the same time can all read `count < limit` and all insert. The draft names TOCTOU only in its summary, and its FR-02 implies a hard limit. See the question at the end of this reply. The PRD must state the semantics that are chosen and test them.
   _Chief Engineer, round 1_

=== S30 (council review summary, finding credited to Chief Engineer) ===
5. **Tagging is now synchronous even when the limit is off, and the latency NFRs cannot be measured (verified).** (`client.go:44`)  
   `client.go:44` now calls `TagDevice` inline for every anonymous request, including when `device_limit = 0`. The base version ran it in a goroutine with a 2-minute timeout, and this diff removed that. With no limit set, a cache miss now adds an `INSERT … ON CONFLICT` to each first request per device. The draft's numbers ("≤ 0ms" regression, "≤ 5ms", "≤ 1ms", "≤ 20ms p95") do not say how they are measured, and I found no benchmark in this checkout. Required change, either:
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
