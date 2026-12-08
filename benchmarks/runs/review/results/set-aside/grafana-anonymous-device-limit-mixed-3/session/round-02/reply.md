VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

I re-checked draft v2 against the checkout at `3e3993cd`. The Round 1 claims still hold:
- **Cache before write:** `impl.go:87` runs before `impl.go:93`.
- **Headerless and unparseable-IP requests get through:** `impl.go:120-129` returns `nil` for both.
- **Wire is broken:** `wire.go:375-376` against `database.go:52`.
- **Env override doesn't work:** `device_limit` is missing from `conf/defaults.ini:581-592`, and `applyEnvVariableOverrides` (`setting.go:689-702`) only goes through keys that are already in the file.

The five objections below are new problems in the v2 remedies themselves.

1. **The FR-2 SQL wrongly rejects expired devices when the cap has room (correctness).** FR-2 adds `ON CONFLICT (device_id) DO UPDATE ... WHERE anon_device.updated_at BETWEEN ? AND ?`.
   - **The failure:** take a device whose row is older than 30 days while the active count is below the limit. The outer `SELECT` returns a row because `COUNT(*) < limit`. The insert then hits the unique `device_id` index (`migrations/anonservice/migrations.go:17`), and the `DO UPDATE WHERE` is false. So `RowsAffected()==0` and the device gets `ErrDeviceLimitReached`.
   - **Why it's a regression:** today the code under the limit does a plain upsert (`database.go:121-148`), so that device would be refreshed and let in.
   - **It's also redundant:** the outer `WHERE count < limit OR EXISTS(active device)` already blocks the only case that must be refused (cap full and device not active).
   - **Change:** remove the `DO UPDATE ... WHERE` clause on SQLite and Postgres. MySQL `ON DUPLICATE KEY UPDATE` already has no such clause. Add a Given/When/Then: with `deviceLimit = 2`, one active device and one expired device `C`, `CreateOrUpdateDevice(C)` returns `nil` and `C.updated_at` is refreshed.

2. **The MySQL guard depends on an isolation level the operator controls (Ruling 5).** Grafana adds `transaction_isolation` to the MySQL connection string from `[database] isolation_level` (`pkg/services/sqlstore/sqlstore.go:302-305`).
   - **The failure:** under `READ-COMMITTED`, InnoDB turns off gap locks. A `COUNT(*) ... FOR UPDATE` subquery then locks only rows that already exist. Two concurrent inserts of new `device_id`s at `limit-1` can both commit.
   - FR-2's MySQL mechanism only enforces the cap under the default REPEATABLE-READ. That is the best-effort overshoot Ruling 5 rejected.
   - **Testing gap:** the NFR test as written would run only on the default SQLite test DB, where writes are serialized anyway, so it cannot catch this.
   - **Change:**
     - Name a MySQL lock that doesn't rely on gap locks. Example: `SELECT GET_LOCK('anon_device_limit', <bounded timeout>)` / `RELEASE_LOCK` in the same session, around the guarded insert.
     - Require `TestIntegrationConcurrentDeviceLimit` to run on the MySQL and Postgres integration databases, including MySQL with `isolation_level = READ-COMMITTED`.
     - Add that to the Traceability row.

3. **The merge gate never runs the performance requirement (Ruling 1).** NFR-Perf and the traceability row name `BenchmarkTagDevice_cached` and say it MUST assert query counts.
   - The blocking gate is `go test ./pkg/services/anonymous/...` (FR-5 / Test Plan), and `go test` skips `Benchmark*` functions unless `-bench` is passed. So the "0 on cache hit / ≤2 on miss" check never runs at merge.
   - "SQL queries" is also not defined. FR-2 on Postgres issues `LOCK TABLE` plus `INSERT` plus transaction begin/commit, so whether "≤2" holds depends on what gets counted.
   - **Change:**
     - Rename it to `TestTagDevice_queryCount`.
     - Define the counted unit as calls to `db.DB.WithDbSession` / `WithTransactionalDbSession` on the wrapper (`pkg/infra/db/db.go:16-20`).
     - Assert 0 calls on a cache hit and ≤2 on a miss.

4. **Store errors still let requests through when a limit is set (Ruling 3).** In the diff, `client.go` returns `nil, err` only when `errors.Is(err, ErrDeviceLimitReached)`. Any other error is logged with `Warn` and the anonymous identity is still returned.
   - **The failure:** with `deviceLimit > 0`, if the DB is unavailable, `CountDevices` (`database.go:110-113`) or the guarded write fails. That request is admitted uncounted.
   - Ruling 3 says "a request that cannot be counted is outside the cap and must fail closed." FR-4 and FR-6 cover only the limit error and the missing-header / bad-IP cases.
   - **Change:**
     - Extend FR-4: when `cfg.AnonymousDeviceLimit > 0`, any non-nil `TagDevice` error makes `Authenticate` return `nil, err`. When the limit is 0, keep today's log-and-continue behaviour.
     - Add a `TestAnonymous_Authenticate` case with `FakeService.ExpectedError = errors.New("db")`. This depends on the `anontest/fake.go:23-25` change already in the Test Plan.

5. **The FR-6 risk entry claims a mitigation that doesn't exist.**
   - **What the code does:** the only place I found that sets the header is `public/app/core/services/backend_srv.ts:161`, on fetch/XHR requests. A top-level browser page load (`GET /`) never carries `X-Grafana-Device-Id`. `Anonymous.Test` always returns `true` (`client.go:61-64`), so that page load goes through anonymous authentication.
   - **Consequence:** under FR-6 / Ruling R1, every anonymous page load is refused whenever `device_limit > 0`. "Enforce only when > 0" restates the condition the risk applies to; it does not reduce it.
   - **What I'm not asking for:** I don't dispute R1, which is binding.
   - **What the PRD must do:**
     - State this outcome in Risks and in Rollout.
     - Add a matching warning next to `device_limit` in `conf/sample.ini` and in the docs page FR-1 names.
     - Add a Given/When/Then and an integration test: with `device_limit = 1`, a request with no device header to `/` gets no anonymous identity. This makes the shipped behaviour explicit and tested rather than a side effect.

**Notes (not objections):**
- I dropped one concern after checking. Same-second MySQL updates would not falsely return `RowsAffected()==0`, because the DSN sets `clientFoundRows=true` (`sqlstore.go:287`).
- The FR-4 log assertion is feasible with the existing `pkg/infra/log/logtest/fake.go`, which records the `Warn` context.
- The FR-3 cache eviction in `untagDevice` is feasible: `CacheKey()` uses only `device_id` (`database.go:35-37`), which is in the header there.
- **Unverified claim:** the draft says frontend use of `anonymousDeviceLimit` might be "in a companion PR". That can't be checked from this repository; my grep found no consumer under `public/`.

**Not checked:**
- I did not run `make gen-go` or `go test` (read-only session), so nothing here was checked by running it.
- I did not check MySQL support for `FOR UPDATE` inside `INSERT ... SELECT` subqueries against a live server.
- I did not check SQLite "database is locked" retry behaviour under the 10-goroutine test.
- I did not read the docs page at `docs/sources/.../grafana/index.md`.
- I did not trace the authn page-route redirect path past `client.go:61-64` (the `contexthandler` and `reqSignedIn` middleware).