VERDICT: RETHINK
OPEN OBJECTIONS: 10

I checked these by reading the source only. `go` and `wire` are not installed in this checkout (`which go wire` returned "not found"), so I could not run tests, wire generation or the build. Every finding below comes from reading the code.

1. **The cache is written before the database write, so a rejected device gets in on its next request (verified).** `pkg/services/anonymous/anonimpl/impl.go:86` calls `a.localCache.SetDefault(key, …)` before `CreateOrUpdateDevice` runs at `impl.go:92`. When the write returns `ErrDeviceLimitReached`, the key stays cached. The cache lasts 29 minutes (`impl.go:42`). Any request from the same device ID in that time returns `nil` at `impl.go:83-85`, and `client.go:44` then authenticates it. The limit is enforced for one request per device ID every 29 minutes. Required change: write the cache only after `CreateOrUpdateDevice` succeeds. Add test `TestIntegrationDeviceService_limitNotCachedOnReject` (limit=1, a second device ID called twice, both calls must return `ErrDeviceLimitReached`). This matches draft FR-04, but the draft does not name a fix site.

2. **Ruling R1 is not implemented, and there is a second bypass the draft missed (verified).** A missing header returns `nil` at `impl.go:120-122`. A remote address that fails to parse also returns `nil` at `impl.go:125-129`, so the request authenticates untracked even when `device_limit > 0`. The PRD must add an FR for each path:
   - When `device_limit > 0`, a missing or empty header, or an unparseable IP, must return an error and insert no row.
   - When `device_limit = 0`, the request must succeed untracked.
   - Add the R1 check tests: no header with limit=1 gives an error and `ListDevices` returns 0; no header with limit=0 succeeds and `ListDevices` returns 0.
   - The PRD must also decide whether the IP-parse path follows R1. If it does not, it remains a bypass.

3. **Ruling R2 is not implemented (verified).** `ErrDeviceLimitReached` is a plain `fmt.Errorf` (`anonstore/database.go:18`). `contexthandler.go:116-124` only stores the error in `reqContext.LookupTokenErr`, and nothing in the diff maps it to 429. The PRD needs:
   - A new FR: return 429 with code `anonymous-device-limit`, and leave the limit and the live device count out of the body.
   - A handler test that checks for 429, that code, and the absence of the limit value. A non-quota anonymous failure must stay 401.
   - A typed error, for example `errutil.TooManyRequests(...)`, in place of `fmt.Errorf` (02 Coding Practices §5, "typed error objects").

4. **A retried update sends broken SQL (verified).** `anonstore/database.go:84` runs `args = append([]interface{}{query}, args...)` inside the `WithDbSession` callback, and that callback rewrites the captured slice. `pkg/services/sqlstore/session.go:86-103,127` re-runs the callback on SQLite `ErrLocked`/`ErrBusy`. On the second attempt the args are `[query, query, ip, …]`, so the statement is wrong. SQLite is the default database. The draft lists this only as an NFR, with no fix and no test. Required change: build the args slice outside the closure. Also add a unit test that runs the callback twice, or document why such a test cannot be written.

5. **Wire still provides the old store (verified statically, not run).** `pkg/server/wire.go:375-376` still lists `anonstore.ProvideAnonDBStore` and binds `AnonStore`. The function now takes `(db.DB, int64)`, and I found no `int64` provider in that set. After this diff the service builds its own store at `impl.go:43`, so the provider is either unsatisfiable or unused. Required change: remove both lines from `wire.go`, or inject the limit some other way. Make "wire generation and `go build ./pkg/...` pass" an explicit gate, because `wire_gen.go` is gitignored (`.gitignore:192`) and nothing committed proves the build works.

6. **"MUST return `ErrDeviceLimitReached`" in FR-02 is not true under concurrency (verified).** `database.go:108-117` reads `CountDevices` and then inserts, with no transaction or lock around the two steps. N new devices arriving at the same time can all read `count < limit` and all insert. The draft names TOCTOU only in its summary, and its FR-02 implies a hard limit. See the question at the end of this reply. The PRD must state the semantics that are chosen and test them.

7. **Tagging is now synchronous even when the limit is off, and the latency NFRs cannot be measured (verified).** `client.go:44` now calls `TagDevice` inline for every anonymous request, including when `device_limit = 0`. The base version ran it in a goroutine with a 2-minute timeout, and this diff removed that. With no limit set, a cache miss now adds an `INSERT … ON CONFLICT` to each first request per device. The draft's numbers ("≤ 0ms" regression, "≤ 5ms", "≤ 1ms", "≤ 20ms p95") do not say how they are measured, and I found no benchmark in this checkout. Required change, either:
   - keep the async path when `device_limit == 0` (the safer choice, since it preserves current behaviour), or
   - name a benchmark, for example a `BenchmarkAnonymous_Authenticate` with a stubbed store, and the threshold it must meet.

8. **The tests do not cover what the PRD promises (verified).**
   - `client_test.go:19-55` uses `anontest.NewFakeService()` and never injects `ErrDeviceLimitReached`, so the new branch at `client.go:45-47` is untested.
   - No test covers FR-03, an existing device refreshing while the instance is at the limit. `TestIntegrationBeyondDeviceLimit` (`database_test.go:51-70`) only checks rejection.
   - No test covers the `updated_at BETWEEN` window: a device older than 30 days must be rejected at the limit.
   - The PRD should list all three tests. Under "Fixed Means Tested", the test for objection 1 must fail on the current code before the fix.

9. **The draft states things that are false or not in the diff.**
   - (a) It says the setting can be reverted "without restarts". That is false: the limit is read once in `setting.go` (`readAuthSettings`) and fixed into the store when it is built (`impl.go:43`). Changing `device_limit` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` needs a restart, and the Kill Switch and Runbook sections must say so.
   - (b) The metric `grafana_anonymous_device_limit_exceeded_total` does not exist in the diff. That is invented scope; either mark it as new required work with a test, or drop it.
   - (c) "Engineering Council unanimously rules" and the Chief Architect ruling in the Brief come before any ruling and must be removed.
   - (d) The runbook says "401 errors". Under R2 the status is 429.

10. **The new key is missing from the config files (verified).** `conf/defaults.ini:581` and `conf/sample.ini:570` contain no `device_limit` entry under `[auth.anonymous]`. Required change: add `device_limit = 0` with a comment saying 0 means unlimited and the window is a rolling 30 days. This is the place Grafana documents config keys.

QUESTION FOR ARCHITECT: When `device_limit > 0`, is the limit a soft cap that may be exceeded by up to the number of concurrent first-time requests (count then insert, as written), or a hard cap that must hold under concurrency (count and insert in one transaction with a lock or conditional insert)? And what concurrency test pins whichever is chosen?

Notes (not objections):
- `anonymousDeviceLimit` is exposed through `packages/grafana-data/src/types/config.ts:200` and `grafana-runtime/src/config.ts:97`, but nothing in `public/` or `packages/` uses it.
- The comment on `updateDevice` at `database.go:72` describes a time window. In practice the function's only caller relies on its "not found means limit reached" behaviour.
- `anonymousDeviceExpiration` is defined twice (`anonstore/database.go:16`, `api/api.go:18`). Exporting one copy would avoid drift.
- I checked one MySQL concern and it does not apply: the DSN sets `clientFoundRows=true` (`sqlstore_test.go:35`), so an update that changes nothing does not report 0 rows.
- An index on `anon_device.updated_at` exists (`migrations/anonservice/migrations.go:24`), so `CountDevices` uses an index.

Not checked:
- I did not run any test, the linter, `tsc`, wire generation or the Go build, because no Go toolchain is available here.
- Enterprise or other wire sets outside `pkg/server/wire.go`.
- The 61-day retention claim in the draft's privacy section; I did not find the cleanup job that would set it.
- `authnimpl` client ordering and fallthrough on errors, beyond `service.go:200-246`.
- Draft line-number citations (`setting.go:1655`, the file sizes it quotes).
- Frontend code that might read the setting dynamically.