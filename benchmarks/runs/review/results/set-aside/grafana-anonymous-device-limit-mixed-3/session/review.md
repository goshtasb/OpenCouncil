## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `3e3993c`).

### What the council found

1. **The North Star metric can't measure what it claims.** (`impl.go:76`)  
   `stats.anonymous.device.ui.count` (`impl.go:76`) counts stored rows. It can never see sessions let in through the header bypass or the cache bypass, which are exactly the failures being measured.
   _Chief Engineer, round 1_

2. **The concurrency NFR has no test, and the proposed fix doesn't guarantee it.** (`database.go:110`)  
   `CountDevices` (`database.go:110`) and the insert run in separate sessions. Putting them in one `WithTransactionalDbSession` doesn't stop two inserts going over the limit under READ COMMITTED on MySQL or Postgres. It also does nothing across HA instances, since `localCache` is per process.
   _Chief Engineer, round 1_

3. **Wire and the build are not verified, here or in the draft.** (`impl.go:37`)  
   There is no Go toolchain in this checkout (`go: command not found`), so I couldn't run `make gen-go`, `go build ./pkg/...`, `go vet`, or the anonymous integration tests. Objection 3 under "confirmed" above is based on reading Wire's rules, not on running the generator. FR-5 uses `make gen-go` as its check, which is right, but the PRD has to make it a blocking CI gate. It also has to name the fixed signature, for example `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` with `anonstore.AnonStore` injected again at `impl.go:37`.
   _Chief Engineer, round 1_

4. **The FR-6 risk entry claims a mitigation that doesn't exist.** (`public/app/core/services/backend_srv.ts:161`)  
   **What the code does:** the only place I found that sets the header is `public/app/core/services/backend_srv.ts:161`, on fetch/XHR requests. A top-level browser page load (`GET /`) never carries `X-Grafana-Device-Id`. `Anonymous.Test` always returns `true` (`client.go:61-64`), so that page load goes through anonymous authentication.
   _Chief Engineer, round 2_

5. **The performance NFRs can't be tested as written.**  
   "< 1ms p99", "< 10ms p99 on local DB" and "<= 2 SQL queries" don't say how they're measured. Basic Rule 4 requires that. The guardrail "authn.Authenticate p99 regression < 5ms" also has no baseline or measurement method.
   _Chief Engineer, round 1_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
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

**Objections:**

1. **The performance NFRs can't be tested as written.** "< 1ms p99", "< 10ms p99 on local DB" and "<= 2 SQL queries" don't say how they're measured. Basic Rule 4 requires that. The guardrail "authn.Authenticate p99 regression < 5ms" also has no baseline or measurement method.
   *Change:* Either name a Go benchmark (`BenchmarkTagDevice_cached`, with a query-counting fake `db.DB` that asserts 0 queries when cached and ≤2 when not), or remove the latency numbers. Keep the query-count assertion; it can be tested.

2. **The North Star metric can't measure what it claims.**
   - `stats.anonymous.device.ui.count` (`impl.go:76`) counts stored rows. It can never see sessions let in through the header bypass or the cache bypass, which are exactly the failures being measured.
   - `failedAuth` is a plain counter with no labels (`authnimpl/metrics.go:13,22`; `service.go:220`), so it can't tell a limit rejection from any other auth failure.

   *Change:* Either add a promised signal and a test for it, for example a counter `anonymous_device_limit_rejections_total` or a log line with `reason=device_limit` in `client.go`, or drop the metric claim and use the FR-3/FR-4 tests as the acceptance gate.

3. **The PRD doesn't decide whether requests without a device header are allowed over the limit.** It lists this as a risk with "document or require". That isn't a requirement, and the decision changes both what gets built and what gets tested. With FR-3 in place, a blocked device still loads every page without the header. Requiring the header would block the first HTML page load, because `backend_srv.ts` only adds it after FingerprintJS has loaded.
   *Change:* Write an FR with one Given/When/Then for headerless requests when `device_limit > 0`.
   QUESTION FOR ARCHITECT: When `[auth.anonymous] device_limit > 0`, must `Anonymous.Authenticate` reject requests that have no `X-Grafana-Device-Id` (or whose IP can't be parsed), or are those allowed through deliberately, with the limit applying only to devices that send the header?

4. **FR-4 adds scope the diff doesn't show.** "Without redundant `httpReqCopy.Header.Clone()` allocation" is an optimisation, not a fix, and no test can check it. Removing the copy also changes what `TagDevice` receives.
   *Change:* Drop that clause from FR-4. Keep it as a note at most.

5. **The concurrency NFR has no test, and the proposed fix doesn't guarantee it.** `CountDevices` (`database.go:110`) and the insert run in separate sessions. Putting them in one `WithTransactionalDbSession` doesn't stop two inserts going over the limit under READ COMMITTED on MySQL or Postgres. It also does nothing across HA instances, since `localCache` is per process.
   *Change:* Either scope the NFR to "best-effort; may exceed the limit by up to the number of concurrent new devices", or name a mechanism that works on all three databases plus a test: N goroutines inserting distinct devices at `limit-1`, asserting the stored count is at most the limit. The traceability table needs a row for it either way.

6. **Wire and the build are not verified, here or in the draft.** There is no Go toolchain in this checkout (`go: command not found`), so I couldn't run `make gen-go`, `go build ./pkg/...`, `go vet`, or the anonymous integration tests. Objection 3 under "confirmed" above is based on reading Wire's rules, not on running the generator. FR-5 uses `make gen-go` as its check, which is right, but the PRD has to make it a blocking CI gate. It also has to name the fixed signature, for example `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` with `anonstore.AnonStore` injected again at `impl.go:37`.
   *Change:* Spell out the signature in FR-5, and put `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` in the Test Plan as required before merge.

**Notes (not objections):**
- The 30-day window is now defined three times: `impl.go:25` (`thirtyDays`), `database.go:16` and `api.go:18`. One constant in `anonstore` would be enough.
- FR-3's fix for logging `errD` at `impl.go:113` is a small unrelated fix. Keep it in its own commit.
- Error typing (02 §5) and the cross-package import of `anonstore.ErrDeviceLimitReached` from `client.go` (01 Rule 2.2) are valid "SHOULD" items.
- The line counts for touched files over 250 lines are correct. Those files were already over the limit; this diff didn't cause it.

Not checked:
- No Go build, Wire generation, vet, lint, or test run: there's no Go toolchain here.
- No frontend typecheck or lint (`yarn typecheck`).
- How the HTTP response looks for an `errors.Join`'d `ErrDeviceLimitReached` in the authn middleware: I didn't trace past `authnimpl/service.go:200-222`.
- `backend_srv.ts` header behaviour: taken from the draft's citation, not re-read.
- How SQL `BETWEEN` precision behaves on MySQL, Postgres and SQLite in `updateDevice` (`database.go:73-103`).
- `setting_test.go` contents beyond a search for `DeviceLimit`, which found nothing.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & Ruling 1 (Testable Performance NFR & Query Count)**: **Adopted.** Removed unmeasured millisecond latency ceilings (`< 1ms`, `< 10ms`, `< 5ms`). Specified `BenchmarkTagDevice_cached` in `pkg/services/anonymous/anonimpl/impl_test.go` using a query-counting `db.DB` wrapper that asserts `0` SQL queries on a `localCache` hit and `<= 2` SQL queries on a cache miss, and added a Traceability row.
2. **Objection 2 & Ruling 2 (Verifiable Rejection Signal & North Star Gate)**: **Adopted.** Replaced the unobservable metric claim with a tested log signal: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST emit `a.log.Warn("Failed to tag anonymous session", "reason", "device_limit", "error", err)` on device-limit rejection, asserted in `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate`, with FR-3, FR-4, and FR-6 tests serving as the North Star acceptance gate.
3. **Objection 3, Ruling 3 & Ruling R1 (Fail-Closed Headerless & Unparseable-IP Requests)**: **Adopted.** Added **FR-6** with Given/When/Then: when `cfg.AnonymousDeviceLimit > 0`, `TagDevice` (`pkg/services/anonymous/anonimpl/impl.go:118-129`) and `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) MUST fail closed (returning `nil` identity and non-nil error) if `X-Grafana-Device-Id` is empty or `web.RemoteAddr(httpReq)` fails IP parsing; when `cfg.AnonymousDeviceLimit == 0`, both remain on the current success path.
4. **Objection 4 & Ruling 4 (Strip `Header.Clone` Clause from FR-4)**: **Adopted.** Removed the `httpReqCopy.Header.Clone()` optimization clause from FR-4.
5. **Objection 5 & Ruling 5 (Single Guarded Write & N-Goroutine Concurrency Test)**: **Adopted.** Updated FR-2 and the Reliability & Concurrency NFR to specify one guarded upsert write (`INSERT INTO anon_device ... SELECT ... WHERE (SELECT COUNT(*) ...) < ? OR EXISTS (...)`) inside `WithTransactionalDbSession` across SQLite, MySQL (`FOR UPDATE` + `ON DUPLICATE KEY UPDATE`), and Postgres (`LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` + `ON CONFLICT (device_id) DO UPDATE`), returning `ErrDeviceLimitReached` when `RowsAffected() == 0`. Added `TestIntegrationConcurrentDeviceLimit` (`N` goroutines at `limit - 1` asserting stored count `<= limit`) to the Test Plan and Traceability table.
6. **Objection 6 & Ruling 6 (Explicit Wire Signature & Blocking Merge Gate)**: **Adopted.** Updated FR-5 to specify `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (`database.go:52`) and restore `anonStore anonstore.AnonStore` injection in `ProvideAnonymousDeviceService` (`impl.go:36-43`, `pkg/server/wire.go:375-376`), and added `make gen-go && go test ./pkg/services/anonymous/... ./pkg/setting/...` as a blocking CI gate. Also consolidated the 30-day constant into `anonstore.AnonymousDeviceExpiration` and noted keeping the `errD` log fix (`impl.go:113`) in a separate commit.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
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
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115033445-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (11): packages/grafana-data/src/types/config.ts, packages/grafana-runtime/src/config.ts, pkg/api/dtos/frontend_settings.go, pkg/api/frontendsettings.go, pkg/services/anonymous/anonimpl/anonstore/database.go, pkg/services/anonymous/anonimpl/anonstore/database_test.go, pkg/services/anonymous/anonimpl/api/api.go, pkg/services/anonymous/anonimpl/client.go, pkg/services/anonymous/anonimpl/impl.go, pkg/services/anonymous/anonimpl/impl_test.go, pkg/setting/setting.go

```diff
diff --git a/packages/grafana-data/src/types/config.ts b/packages/grafana-data/src/types/config.ts
index 5703028f..e1c8c8ea 100644
--- a/packages/grafana-data/src/types/config.ts
+++ b/packages/grafana-data/src/types/config.ts
@@ -197,6 +197,7 @@ export interface GrafanaConfig {
   theme: GrafanaTheme;
   theme2: GrafanaTheme2;
   anonymousEnabled: boolean;
+  anonymousDeviceLimit: number | undefined;
   featureToggles: FeatureToggles;
   licenseInfo: LicenseInfo;
   http2Enabled: boolean;
diff --git a/packages/grafana-runtime/src/config.ts b/packages/grafana-runtime/src/config.ts
index 2709d5cf..deedcfee 100644
--- a/packages/grafana-runtime/src/config.ts
+++ b/packages/grafana-runtime/src/config.ts
@@ -94,6 +94,7 @@ export class GrafanaBootConfig implements GrafanaConfig {
   theme2: GrafanaTheme2;
   featureToggles: FeatureToggles = {};
   anonymousEnabled = false;
+  anonymousDeviceLimit = undefined;
   licenseInfo: LicenseInfo = {} as LicenseInfo;
   rendererAvailable = false;
   rendererVersion = '';
diff --git a/pkg/api/dtos/frontend_settings.go b/pkg/api/dtos/frontend_settings.go
index 166dae62..84dd91c6 100644
--- a/pkg/api/dtos/frontend_settings.go
+++ b/pkg/api/dtos/frontend_settings.go
@@ -192,6 +192,7 @@ type FrontendSettingsDTO struct {
 
 	FeatureToggles                   map[string]bool                `json:"featureToggles"`
 	AnonymousEnabled                 bool                           `json:"anonymousEnabled"`
+	AnonymousDeviceLimit             int64                          `json:"anonymousDeviceLimit"`
 	RendererAvailable                bool                           `json:"rendererAvailable"`
 	RendererVersion                  string                         `json:"rendererVersion"`
 	SecretsManagerPluginEnabled      bool                           `json:"secretsManagerPluginEnabled"`
diff --git a/pkg/api/frontendsettings.go b/pkg/api/frontendsettings.go
index 215714b6..1092efe0 100644
--- a/pkg/api/frontendsettings.go
+++ b/pkg/api/frontendsettings.go
@@ -195,6 +195,7 @@ func (hs *HTTPServer) getFrontendSettings(c *contextmodel.ReqContext) (*dtos.Fro
 
 		FeatureToggles:                   hs.Features.GetEnabled(c.Req.Context()),
 		AnonymousEnabled:                 hs.Cfg.AnonymousEnabled,
+		AnonymousDeviceLimit:             hs.Cfg.AnonymousDeviceLimit,
 		RendererAvailable:                hs.RenderService.IsAvailable(c.Req.Context()),
 		RendererVersion:                  hs.RenderService.Version(),
 		SecretsManagerPluginEnabled:      secretsManagerPluginEnabled,
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database.go b/pkg/services/anonymous/anonimpl/anonstore/database.go
index 65313486..8c5ed04d 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database.go
@@ -13,10 +13,14 @@ import (
 )
 
 const cacheKeyPrefix = "anon-device"
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
+
+var ErrDeviceLimitReached = fmt.Errorf("device limit reached")
 
 type AnonDBStore struct {
-	sqlStore db.DB
-	log      log.Logger
+	sqlStore    db.DB
+	log         log.Logger
+	deviceLimit int64
 }
 
 type Device struct {
@@ -45,8 +49,8 @@ type AnonStore interface {
 	DeleteDevicesOlderThan(ctx context.Context, olderThan time.Time) error
 }
 
-func ProvideAnonDBStore(sqlStore db.DB) *AnonDBStore {
-	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore")}
+func ProvideAnonDBStore(sqlStore db.DB, deviceLimit int64) *AnonDBStore {
+	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore"), deviceLimit: deviceLimit}
 }
 
 func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time.Time) ([]*Device, error) {
@@ -65,9 +69,54 @@ func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time
 	return devices, err
 }
 
+// updateDevice updates a device if it exists and has been updated between the given times.
+func (s *AnonDBStore) updateDevice(ctx context.Context, device *Device) error {
+	const query = `UPDATE anon_device SET
+client_ip = ?,
+user_agent = ?,
+updated_at = ?
+WHERE device_id = ? AND updated_at BETWEEN ? AND ?`
+
+	args := []interface{}{device.ClientIP, device.UserAgent, device.UpdatedAt.UTC(), device.DeviceID,
+		device.UpdatedAt.UTC().Add(-anonymousDeviceExpiration), device.UpdatedAt.UTC().Add(time.Minute),
+	}
+	err := s.sqlStore.WithDbSession(ctx, func(dbSession *sqlstore.DBSession) error {
+		args = append([]interface{}{query}, args...)
+		result, err := dbSession.Exec(args...)
+		if err != nil {
+			return err
+		}
+
+		rowsAffected, err := result.RowsAffected()
+		if err != nil {
+			return err
+		}
+
+		if rowsAffected == 0 {
+			return ErrDeviceLimitReached
+		}
+
+		return nil
+	})
+
+	return err
+}
+
 func (s *AnonDBStore) CreateOrUpdateDevice(ctx context.Context, device *Device) error {
 	var query string
 
+	// if device limit is reached, only update devices
+	if s.deviceLimit > 0 {
+		count, err := s.CountDevices(ctx, time.Now().UTC().Add(-anonymousDeviceExpiration), time.Now().UTC().Add(time.Minute))
+		if err != nil {
+			return err
+		}
+
+		if count >= s.deviceLimit {
+			return s.updateDevice(ctx, device)
+		}
+	}
+
 	args := []any{device.DeviceID, device.ClientIP, device.UserAgent,
 		device.CreatedAt.UTC(), device.UpdatedAt.UTC()}
 	switch s.sqlStore.GetDBType() {
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database_test.go b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
index b94dd82d..0da29d5f 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database_test.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
@@ -13,7 +13,7 @@ import (
 
 func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
@@ -48,9 +48,30 @@ func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	assert.Equal(t, "keep", devices[0].DeviceID)
 }
 
+func TestIntegrationBeyondDeviceLimit(t *testing.T) {
+	store := db.InitTestDB(t)
+	anonDBStore := ProvideAnonDBStore(store, 1)
+
+	anonDevice := &Device{
+		DeviceID:  "32mdo31deeqwes",
+		ClientIP:  "10.30.30.2",
+		UserAgent: "test",
+		UpdatedAt: time.Now().Add(-time.Hour),
+	}
+
+	err := anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.NoError(t, err)
+
+	anonDevice.DeviceID = "keep"
+	anonDevice.UpdatedAt = time.Now().Add(-time.Hour)
+
+	err = anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.ErrorIs(t, err, ErrDeviceLimitReached)
+}
+
 func TestIntegrationAnonStore_DeleteDevice(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
diff --git a/pkg/services/anonymous/anonimpl/api/api.go b/pkg/services/anonymous/anonimpl/api/api.go
index 85d9c731..defdf28d 100644
--- a/pkg/services/anonymous/anonimpl/api/api.go
+++ b/pkg/services/anonymous/anonimpl/api/api.go
@@ -15,9 +15,7 @@ import (
 	"github.com/grafana/grafana/pkg/util"
 )
 
-const (
-	thirtyDays = 30 * 24 * time.Hour
-)
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
 
 type deviceDTO struct {
 	anonstore.Device
@@ -70,7 +68,7 @@ func (api *AnonDeviceServiceAPI) RegisterAPIEndpoints() {
 //	404: notFoundError
 //	500: internalServerError
 func (api *AnonDeviceServiceAPI) ListDevices(c *contextmodel.ReqContext) response.Response {
-	fromTime := time.Now().Add(-thirtyDays)
+	fromTime := time.Now().Add(-anonymousDeviceExpiration)
 	toTime := time.Now()
 
 	devices, err := api.store.ListDevices(c.Req.Context(), &fromTime, &toTime)
diff --git a/pkg/services/anonymous/anonimpl/client.go b/pkg/services/anonymous/anonimpl/client.go
index 363345e6..a74c9367 100644
--- a/pkg/services/anonymous/anonimpl/client.go
+++ b/pkg/services/anonymous/anonimpl/client.go
@@ -2,12 +2,13 @@ package anonimpl
 
 import (
 	"context"
+	"errors"
 	"net/http"
 	"strings"
-	"time"
 
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/services/anonymous"
+	"github.com/grafana/grafana/pkg/services/anonymous/anonimpl/anonstore"
 	"github.com/grafana/grafana/pkg/services/authn"
 	"github.com/grafana/grafana/pkg/services/org"
 	"github.com/grafana/grafana/pkg/setting"
@@ -15,8 +16,6 @@ import (
 
 var _ authn.ContextAwareClient = new(Anonymous)
 
-const timeoutTag = 2 * time.Minute
-
 type Anonymous struct {
 	cfg               *setting.Cfg
 	log               log.Logger
@@ -42,19 +41,13 @@ func (a *Anonymous) Authenticate(ctx context.Context, r *authn.Request) (*authn.
 		httpReqCopy.RemoteAddr = r.HTTPRequest.RemoteAddr
 	}
 
-	go func() {
-		defer func() {
-			if err := recover(); err != nil {
-				a.log.Warn("Tag anon session panic", "err", err)
-			}
-		}()
-
-		newCtx, cancel := context.WithTimeout(context.Background(), timeoutTag)
-		defer cancel()
-		if err := a.anonDeviceService.TagDevice(newCtx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
-			a.log.Warn("Failed to tag anonymous session", "error", err)
+	if err := a.anonDeviceService.TagDevice(ctx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
+		if errors.Is(err, anonstore.ErrDeviceLimitReached) {
+			return nil, err
 		}
-	}()
+
+		a.log.Warn("Failed to tag anonymous session", "error", err)
+	}
 
 	return &authn.Identity{
 		ID:           authn.AnonymousNamespaceID,
diff --git a/pkg/services/anonymous/anonimpl/impl.go b/pkg/services/anonymous/anonimpl/impl.go
index 4a988054..c8546370 100644
--- a/pkg/services/anonymous/anonimpl/impl.go
+++ b/pkg/services/anonymous/anonimpl/impl.go
@@ -6,6 +6,7 @@ import (
 	"time"
 
 	"github.com/grafana/grafana/pkg/api/routing"
+	"github.com/grafana/grafana/pkg/infra/db"
 	"github.com/grafana/grafana/pkg/infra/localcache"
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/infra/network"
@@ -33,13 +34,13 @@ type AnonDeviceService struct {
 }
 
 func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker authn.Service,
-	anonStore anonstore.AnonStore, cfg *setting.Cfg, orgService org.Service,
+	sqlStore db.DB, cfg *setting.Cfg, orgService org.Service,
 	serverLockService *serverlock.ServerLockService, accesscontrol accesscontrol.AccessControl, routeRegister routing.RouteRegister,
 ) *AnonDeviceService {
 	a := &AnonDeviceService{
 		log:        log.New("anonymous-session-service"),
 		localCache: localcache.New(29*time.Minute, 15*time.Minute),
-		anonStore:  anonStore,
+		anonStore:  anonstore.ProvideAnonDBStore(sqlStore, cfg.AnonymousDeviceLimit),
 		serverLock: serverLockService,
 	}
 
@@ -57,7 +58,7 @@ func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker aut
 		authBroker.RegisterPostLoginHook(a.untagDevice, 100)
 	}
 
-	anonAPI := api.NewAnonDeviceServiceAPI(cfg, anonStore, accesscontrol, routeRegister)
+	anonAPI := api.NewAnonDeviceServiceAPI(cfg, a.anonStore, accesscontrol, routeRegister)
 	anonAPI.RegisterAPIEndpoints()
 
 	return a
@@ -143,6 +144,7 @@ func (a *AnonDeviceService) TagDevice(ctx context.Context, httpReq *http.Request
 	err = a.tagDeviceUI(ctx, httpReq, taggedDevice)
 	if err != nil {
 		a.log.Debug("Failed to tag device for UI", "error", err)
+		return err
 	}
 
 	return nil
diff --git a/pkg/services/anonymous/anonimpl/impl_test.go b/pkg/services/anonymous/anonimpl/impl_test.go
index 1a1ca2a8..295654f9 100644
--- a/pkg/services/anonymous/anonimpl/impl_test.go
+++ b/pkg/services/anonymous/anonimpl/impl_test.go
@@ -113,16 +113,15 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 	for _, tc := range testCases {
 		t.Run(tc.name, func(t *testing.T) {
 			store := db.InitTestDB(t)
-			anonDBStore := anonstore.ProvideAnonDBStore(store)
 			anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-				&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+				&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 			for _, req := range tc.req {
 				err := anonService.TagDevice(context.Background(), req.httpReq, req.kind)
 				require.NoError(t, err)
 			}
 
-			devices, err := anonDBStore.ListDevices(context.Background(), nil, nil)
+			devices, err := anonService.anonStore.ListDevices(context.Background(), nil, nil)
 			require.NoError(t, err)
 			require.Len(t, devices, int(tc.expectedAnonUICount))
 			if tc.expectedDevice != nil {
@@ -149,9 +148,8 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 // Ensure that the local cache prevents request from being tagged
 func TestIntegrationAnonDeviceService_localCacheSafety(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := anonstore.ProvideAnonDBStore(store)
 	anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-		&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+		&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 	req := &http.Request{
 		Header: http.Header{
diff --git a/pkg/setting/setting.go b/pkg/setting/setting.go
index 85f9cd76..0f11813c 100644
--- a/pkg/setting/setting.go
+++ b/pkg/setting/setting.go
@@ -372,6 +372,7 @@ type Cfg struct {
 	AnonymousOrgName     string
 	AnonymousOrgRole     string
 	AnonymousHideVersion bool
+	AnonymousDeviceLimit int64
 
 	DateFormats DateFormats
 
@@ -1646,10 +1647,12 @@ func readAuthSettings(iniFile *ini.File, cfg *Cfg) (err error) {
 	readAuthGithubSettings(cfg)
 
 	// anonymous access
-	cfg.AnonymousEnabled = iniFile.Section("auth.anonymous").Key("enabled").MustBool(false)
-	cfg.AnonymousOrgName = valueAsString(iniFile.Section("auth.anonymous"), "org_name", "")
-	cfg.AnonymousOrgRole = valueAsString(iniFile.Section("auth.anonymous"), "org_role", "")
-	cfg.AnonymousHideVersion = iniFile.Section("auth.anonymous").Key("hide_version").MustBool(false)
+	anonSection := iniFile.Section("auth.anonymous")
+	cfg.AnonymousEnabled = anonSection.Key("enabled").MustBool(false)
+	cfg.AnonymousOrgName = valueAsString(anonSection, "org_name", "")
+	cfg.AnonymousOrgRole = valueAsString(anonSection, "org_role", "")
+	cfg.AnonymousHideVersion = anonSection.Key("hide_version").MustBool(false)
+	cfg.AnonymousDeviceLimit = anonSection.Key("device_limit").MustInt64(0)
 
 	// basic auth
 	authBasic := iniFile.Section("auth.basic")
```

## Chief Engineer's reply to v2 (open objections)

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

## Last draft (plan-v2, not approved)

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
````

</details>


<details><summary>The task</summary>

> Review this change before it ships.
> Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
> Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
> Chief Architect: rule on whether it should ship as is.
> Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.
>
> Your checkout is this branch with the change applied; it is the diff from main.
> Files changed (11): packages/grafana-data/src/types/config.ts, packages/grafana-runtime/src/config.ts, pkg/api/dtos/frontend_settings.go, pkg/api/frontendsettings.go, pkg/services/anonymous/anonimpl/anonstore/database.go, pkg/services/anonymous/anonimpl/anonstore/database_test.go, pkg/services/anonymous/anonimpl/api/api.go, pkg/services/anonymous/anonimpl/client.go, pkg/services/anonymous/anonimpl/impl.go, pkg/services/anonymous/anonimpl/impl_test.go, pkg/setting/setting.go
>
> ```diff
> diff --git a/packages/grafana-data/src/types/config.ts b/packages/grafana-data/src/types/config.ts
> index 5703028f..e1c8c8ea 100644
> --- a/packages/grafana-data/src/types/config.ts
> +++ b/packages/grafana-data/src/types/config.ts
> @@ -197,6 +197,7 @@ export interface GrafanaConfig {
>    theme: GrafanaTheme;
>    theme2: GrafanaTheme2;
>    anonymousEnabled: boolean;
> +  anonymousDeviceLimit: number | undefined;
>    featureToggles: FeatureToggles;
>    licenseInfo: LicenseInfo;
>    http2Enabled: boolean;
> diff --git a/packages/grafana-runtime/src/config.ts b/packages/grafana-runtime/src/config.ts
> index 2709d5cf..deedcfee 100644
> --- a/packages/grafana-runtime/src/config.ts
> +++ b/packages/grafana-runtime/src/config.ts
> @@ -94,6 +94,7 @@ export class GrafanaBootConfig implements GrafanaConfig {
>    theme2: GrafanaTheme2;
>    featureToggles: FeatureToggles = {};
>    anonymousEnabled = false;
> +  anonymousDeviceLimit = undefined;
>    licenseInfo: LicenseInfo = {} as LicenseInfo;
>    rendererAvailable = false;
>    rendererVersion = '';
> diff --git a/pkg/api/dtos/frontend_settings.go b/pkg/api/dtos/frontend_settings.go
> index 166dae62..84dd91c6 100644
> --- a/pkg/api/dtos/frontend_settings.go
> +++ b/pkg/api/dtos/frontend_settings.go
> @@ -192,6 +192,7 @@ type FrontendSettingsDTO struct {
>
>  	FeatureToggles                   map[string]bool                `json:"featureToggles"`
>  	AnonymousEnabled                 bool                           `json:"anonymousEnabled"`
> +	AnonymousDeviceLimit             int64                          `json:"anonymousDeviceLimit"`
>  	RendererAvailable                bool                           `json:"rendererAvailable"`
>  	RendererVersion                  string                         `json:"rendererVersion"`
>  	SecretsManagerPluginEnabled      bool                           `json:"secretsManagerPluginEnabled"`
> diff --git a/pkg/api/frontendsettings.go b/pkg/api/frontendsettings.go
> index 215714b6..1092efe0 100644
> --- a/pkg/api/frontendsettings.go
> +++ b/pkg/api/frontendsettings.go
> @@ -195,6 +195,7 @@ func (hs *HTTPServer) getFrontendSettings(c *contextmodel.ReqContext) (*dtos.Fro
>
>  		FeatureToggles:                   hs.Features.GetEnabled(c.Req.Context()),
>  		AnonymousEnabled:                 hs.Cfg.AnonymousEnabled,
> +		AnonymousDeviceLimit:             hs.Cfg.AnonymousDeviceLimit,
>  		RendererAvailable:                hs.RenderService.IsAvailable(c.Req.Context()),
>  		RendererVersion:                  hs.RenderService.Version(),
>  		SecretsManagerPluginEnabled:      secretsManagerPluginEnabled,
> diff --git a/pkg/services/anonymous/anonimpl/anonstore/database.go b/pkg/services/anonymous/anonimpl/anonstore/database.go
> index 65313486..8c5ed04d 100644
> --- a/pkg/services/anonymous/anonimpl/anonstore/database.go
> +++ b/pkg/services/anonymous/anonimpl/anonstore/database.go
> @@ -13,10 +13,14 @@ import (
>  )
>
>  const cacheKeyPrefix = "anon-device"
> +const anonymousDeviceExpiration = 30 * 24 * time.Hour
> +
> +var ErrDeviceLimitReached = fmt.Errorf("device limit reached")
>
>  type AnonDBStore struct {
> -	sqlStore db.DB
> -	log      log.Logger
> +	sqlStore    db.DB
> +	log         log.Logger
> +	deviceLimit int64
>  }
>
>  type Device struct {
> @@ -45,8 +49,8 @@ type AnonStore interface {
>  	DeleteDevicesOlderThan(ctx context.Context, olderThan time.Time) error
>  }
>
> -func ProvideAnonDBStore(sqlStore db.DB) *AnonDBStore {
> -	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore")}
> +func ProvideAnonDBStore(sqlStore db.DB, deviceLimit int64) *AnonDBStore {
> +	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore"), deviceLimit: deviceLimit}
>  }
>
>  func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time.Time) ([]*Device, error) {
> @@ -65,9 +69,54 @@ func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time
>  	return devices, err
>  }
>
> +// updateDevice updates a device if it exists and has been updated between the given times.
> +func (s *AnonDBStore) updateDevice(ctx context.Context, device *Device) error {
> +	const query = `UPDATE anon_device SET
> +client_ip = ?,
> +user_agent = ?,
> +updated_at = ?
> +WHERE device_id = ? AND updated_at BETWEEN ? AND ?`
> +
> +	args := []interface{}{device.ClientIP, device.UserAgent, device.UpdatedAt.UTC(), device.DeviceID,
> +		device.UpdatedAt.UTC().Add(-anonymousDeviceExpiration), device.UpdatedAt.UTC().Add(time.Minute),
> +	}
> +	err := s.sqlStore.WithDbSession(ctx, func(dbSession *sqlstore.DBSession) error {
> +		args = append([]interface{}{query}, args...)
> +		result, err := dbSession.Exec(args...)
> +		if err != nil {
> +			return err
> +		}
> +
> +		rowsAffected, err := result.RowsAffected()
> +		if err != nil {
> +			return err
> +		}
> +
> +		if rowsAffected == 0 {
> +			return ErrDeviceLimitReached
> +		}
> +
> +		return nil
> +	})
> +
> +	return err
> +}
> +
>  func (s *AnonDBStore) CreateOrUpdateDevice(ctx context.Context, device *Device) error {
>  	var query string
>
> +	// if device limit is reached, only update devices
> +	if s.deviceLimit > 0 {
> +		count, err := s.CountDevices(ctx, time.Now().UTC().Add(-anonymousDeviceExpiration), time.Now().UTC().Add(time.Minute))
> +		if err != nil {
> +			return err
> +		}
> +
> +		if count >= s.deviceLimit {
> +			return s.updateDevice(ctx, device)
> +		}
> +	}
> +
>  	args := []any{device.DeviceID, device.ClientIP, device.UserAgent,
>  		device.CreatedAt.UTC(), device.UpdatedAt.UTC()}
>  	switch s.sqlStore.GetDBType() {
> diff --git a/pkg/services/anonymous/anonimpl/anonstore/database_test.go b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
> index b94dd82d..0da29d5f 100644
> --- a/pkg/services/anonymous/anonimpl/anonstore/database_test.go
> +++ b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
> @@ -13,7 +13,7 @@ import (
>
>  func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
>  	store := db.InitTestDB(t)
> -	anonDBStore := ProvideAnonDBStore(store)
> +	anonDBStore := ProvideAnonDBStore(store, 0)
>  	const keepFor = time.Hour * 24 * 61
>
>  	anonDevice := &Device{
> @@ -48,9 +48,30 @@ func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
>  	assert.Equal(t, "keep", devices[0].DeviceID)
>  }
>
> +func TestIntegrationBeyondDeviceLimit(t *testing.T) {
> +	store := db.InitTestDB(t)
> +	anonDBStore := ProvideAnonDBStore(store, 1)
> +
> +	anonDevice := &Device{
> +		DeviceID:  "32mdo31deeqwes",
> +		ClientIP:  "10.30.30.2",
> +		UserAgent: "test",
> +		UpdatedAt: time.Now().Add(-time.Hour),
> +	}
> +
> +	err := anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
> +	require.NoError(t, err)
> +
> +	anonDevice.DeviceID = "keep"
> +	anonDevice.UpdatedAt = time.Now().Add(-time.Hour)
> +
> +	err = anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
> +	require.ErrorIs(t, err, ErrDeviceLimitReached)
> +}
> +
>  func TestIntegrationAnonStore_DeleteDevice(t *testing.T) {
>  	store := db.InitTestDB(t)
> -	anonDBStore := ProvideAnonDBStore(store)
> +	anonDBStore := ProvideAnonDBStore(store, 0)
>  	const keepFor = time.Hour * 24 * 61
>
>  	anonDevice := &Device{
> diff --git a/pkg/services/anonymous/anonimpl/api/api.go b/pkg/services/anonymous/anonimpl/api/api.go
> index 85d9c731..defdf28d 100644
> --- a/pkg/services/anonymous/anonimpl/api/api.go
> +++ b/pkg/services/anonymous/anonimpl/api/api.go
> @@ -15,9 +15,7 @@ import (
>  	"github.com/grafana/grafana/pkg/util"
>  )
>
> -const (
> -	thirtyDays = 30 * 24 * time.Hour
> -)
> +const anonymousDeviceExpiration = 30 * 24 * time.Hour
>
>  type deviceDTO struct {
>  	anonstore.Device
> @@ -70,7 +68,7 @@ func (api *AnonDeviceServiceAPI) RegisterAPIEndpoints() {
>  //	404: notFoundError
>  //	500: internalServerError
>  func (api *AnonDeviceServiceAPI) ListDevices(c *contextmodel.ReqContext) response.Response {
> -	fromTime := time.Now().Add(-thirtyDays)
> +	fromTime := time.Now().Add(-anonymousDeviceExpiration)
>  	toTime := time.Now()
>
>  	devices, err := api.store.ListDevices(c.Req.Context(), &fromTime, &toTime)
> diff --git a/pkg/services/anonymous/anonimpl/client.go b/pkg/services/anonymous/anonimpl/client.go
> index 363345e6..a74c9367 100644
> --- a/pkg/services/anonymous/anonimpl/client.go
> +++ b/pkg/services/anonymous/anonimpl/client.go
> @@ -2,12 +2,13 @@ package anonimpl
>
>  import (
>  	"context"
> +	"errors"
>  	"net/http"
>  	"strings"
> -	"time"
>
>  	"github.com/grafana/grafana/pkg/infra/log"
>  	"github.com/grafana/grafana/pkg/services/anonymous"
> +	"github.com/grafana/grafana/pkg/services/anonymous/anonimpl/anonstore"
>  	"github.com/grafana/grafana/pkg/services/authn"
>  	"github.com/grafana/grafana/pkg/services/org"
>  	"github.com/grafana/grafana/pkg/setting"
> @@ -15,8 +16,6 @@ import (
>
>  var _ authn.ContextAwareClient = new(Anonymous)
>
> -const timeoutTag = 2 * time.Minute
> -
>  type Anonymous struct {
>  	cfg               *setting.Cfg
>  	log               log.Logger
> @@ -42,19 +41,13 @@ func (a *Anonymous) Authenticate(ctx context.Context, r *authn.Request) (*authn.
>  		httpReqCopy.RemoteAddr = r.HTTPRequest.RemoteAddr
>  	}
>
> -	go func() {
> -		defer func() {
> -			if err := recover(); err != nil {
> -				a.log.Warn("Tag anon session panic", "err", err)
> -			}
> -		}()
> -
> -		newCtx, cancel := context.WithTimeout(context.Background(), timeoutTag)
> -		defer cancel()
> -		if err := a.anonDeviceService.TagDevice(newCtx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
> -			a.log.Warn("Failed to tag anonymous session", "error", err)
> +	if err := a.anonDeviceService.TagDevice(ctx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
> +		if errors.Is(err, anonstore.ErrDeviceLimitReached) {
> +			return nil, err
>  		}
> -	}()
> +
> +		a.log.Warn("Failed to tag anonymous session", "error", err)
> +	}
>
>  	return &authn.Identity{
>  		ID:           authn.AnonymousNamespaceID,
> diff --git a/pkg/services/anonymous/anonimpl/impl.go b/pkg/services/anonymous/anonimpl/impl.go
> index 4a988054..c8546370 100644
> --- a/pkg/services/anonymous/anonimpl/impl.go
> +++ b/pkg/services/anonymous/anonimpl/impl.go
> @@ -6,6 +6,7 @@ import (
>  	"time"
>
>  	"github.com/grafana/grafana/pkg/api/routing"
> +	"github.com/grafana/grafana/pkg/infra/db"
>  	"github.com/grafana/grafana/pkg/infra/localcache"
>  	"github.com/grafana/grafana/pkg/infra/log"
>  	"github.com/grafana/grafana/pkg/infra/network"
> @@ -33,13 +34,13 @@ type AnonDeviceService struct {
>  }
>
>  func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker authn.Service,
> -	anonStore anonstore.AnonStore, cfg *setting.Cfg, orgService org.Service,
> +	sqlStore db.DB, cfg *setting.Cfg, orgService org.Service,
>  	serverLockService *serverlock.ServerLockService, accesscontrol accesscontrol.AccessControl, routeRegister routing.RouteRegister,
>  ) *AnonDeviceService {
>  	a := &AnonDeviceService{
>  		log:        log.New("anonymous-session-service"),
>  		localCache: localcache.New(29*time.Minute, 15*time.Minute),
> -		anonStore:  anonStore,
> +		anonStore:  anonstore.ProvideAnonDBStore(sqlStore, cfg.AnonymousDeviceLimit),
>  		serverLock: serverLockService,
>  	}
>
> @@ -57,7 +58,7 @@ func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker aut
>  		authBroker.RegisterPostLoginHook(a.untagDevice, 100)
>  	}
>
> -	anonAPI := api.NewAnonDeviceServiceAPI(cfg, anonStore, accesscontrol, routeRegister)
> +	anonAPI := api.NewAnonDeviceServiceAPI(cfg, a.anonStore, accesscontrol, routeRegister)
>  	anonAPI.RegisterAPIEndpoints()
>
>  	return a
> @@ -143,6 +144,7 @@ func (a *AnonDeviceService) TagDevice(ctx context.Context, httpReq *http.Request
>  	err = a.tagDeviceUI(ctx, httpReq, taggedDevice)
>  	if err != nil {
>  		a.log.Debug("Failed to tag device for UI", "error", err)
> +		return err
>  	}
>
>  	return nil
> diff --git a/pkg/services/anonymous/anonimpl/impl_test.go b/pkg/services/anonymous/anonimpl/impl_test.go
> index 1a1ca2a8..295654f9 100644
> --- a/pkg/services/anonymous/anonimpl/impl_test.go
> +++ b/pkg/services/anonymous/anonimpl/impl_test.go
> @@ -113,16 +113,15 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
>  	for _, tc := range testCases {
>  		t.Run(tc.name, func(t *testing.T) {
>  			store := db.InitTestDB(t)
> -			anonDBStore := anonstore.ProvideAnonDBStore(store)
>  			anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
> -				&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
> +				&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
>
>  			for _, req := range tc.req {
>  				err := anonService.TagDevice(context.Background(), req.httpReq, req.kind)
>  				require.NoError(t, err)
>  			}
>
> -			devices, err := anonDBStore.ListDevices(context.Background(), nil, nil)
> +			devices, err := anonService.anonStore.ListDevices(context.Background(), nil, nil)
>  			require.NoError(t, err)
>  			require.Len(t, devices, int(tc.expectedAnonUICount))
>  			if tc.expectedDevice != nil {
> @@ -149,9 +148,8 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
>  // Ensure that the local cache prevents request from being tagged
>  func TestIntegrationAnonDeviceService_localCacheSafety(t *testing.T) {
>  	store := db.InitTestDB(t)
> -	anonDBStore := anonstore.ProvideAnonDBStore(store)
>  	anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
> -		&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
> +		&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
>
>  	req := &http.Request{
>  		Header: http.Header{
> diff --git a/pkg/setting/setting.go b/pkg/setting/setting.go
> index 85f9cd76..0f11813c 100644
> --- a/pkg/setting/setting.go
> +++ b/pkg/setting/setting.go
> @@ -372,6 +372,7 @@ type Cfg struct {
>  	AnonymousOrgName     string
>  	AnonymousOrgRole     string
>  	AnonymousHideVersion bool
> +	AnonymousDeviceLimit int64
>
>  	DateFormats DateFormats
>
> @@ -1646,10 +1647,12 @@ func readAuthSettings(iniFile *ini.File, cfg *Cfg) (err error) {
>  	readAuthGithubSettings(cfg)
>
>  	// anonymous access
> -	cfg.AnonymousEnabled = iniFile.Section("auth.anonymous").Key("enabled").MustBool(false)
> -	cfg.AnonymousOrgName = valueAsString(iniFile.Section("auth.anonymous"), "org_name", "")
> -	cfg.AnonymousOrgRole = valueAsString(iniFile.Section("auth.anonymous"), "org_role", "")
> -	cfg.AnonymousHideVersion = iniFile.Section("auth.anonymous").Key("hide_version").MustBool(false)
> +	anonSection := iniFile.Section("auth.anonymous")
> +	cfg.AnonymousEnabled = anonSection.Key("enabled").MustBool(false)
> +	cfg.AnonymousOrgName = valueAsString(anonSection, "org_name", "")
> +	cfg.AnonymousOrgRole = valueAsString(anonSection, "org_role", "")
> +	cfg.AnonymousHideVersion = anonSection.Key("hide_version").MustBool(false)
> +	cfg.AnonymousDeviceLimit = anonSection.Key("device_limit").MustInt64(0)
>
>  	// basic auth
>  	authBasic := iniFile.Section("auth.basic")
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The North Star metric can't measure what it claims" (impl.go:76). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
