## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `3e3993c`).

### What the council found

1. **The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2).** (`pkg/services/sqlstore/sqlstore.go:287`)  
   Grafana connects to MySQL with `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`, also pinned by the connection-string tests at `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`). With that setting, `RowsAffected` counts rows that matched, not rows that changed. So the check at `rowsAffected == 0` in `anonstore/database.go:93-95` does not misfire when the values are unchanged. **Change:** delete the MySQL half of §4. Keep only the check-then-act race and the "deleted at login but still cached" part.
   _Chief Engineer, round 1_

2. **NFR-2's fix doesn't close the race, and the "or" lets two different things satisfy it.** (`database.go:110`)  
   `CountDevices` (`database.go:110`) and the insert (`database.go:149-153`) run in separate DB sessions. That race is real; I confirmed it by reading the code. But wrapping both in `WithTransactionalDbSession` does not stop two transactions from both seeing `count < limit` and both inserting. That holds at Postgres and MySQL default isolation, which is my understanding of how they behave; I didn't test it. The other option NFR-2 offers ("or use `time.Now().UTC()` consistently") only fixes the time bounds, not the race. **Change:** the PRD must say whether the limit is a hard cap or a soft one that concurrent requests can exceed. That decision goes to the Architect (see the question below). The requirement also needs a test: N parallel `CreateOrUpdateDevice` calls with `limit=1`, and a check that at most one new row is created (or at most a stated overshoot, if soft).
   _Chief Engineer, round 1_

3. **A behaviour change for everyone is left unspecified.** (`client.go:44`)  
   `client.go:44` now calls `TagDevice` synchronously on the request path for **every** anonymous deployment, including `device_limit = 0`. The old code used a goroutine with a 2-minute timeout. So setting `device_limit = 0` does not restore the old behaviour, which contradicts the draft's rollback claim ("Rollback by setting `device_limit = 0`"). Also, with the cache written before the DB write (`impl.go:87` before `:93`), a request whose context is cancelled leaves the device cached but never stored for 29 minutes, which under-counts devices. **Change:** either (a) keep the async tagging when `AnonymousDeviceLimit <= 0` and test it, or (b) state the sync-for-all change and its latency cost. Fix the Rollback section either way.
   _Chief Engineer, round 1_

4. **The Wire fix is untested and has no green-build requirement.** (`pkg/server/wire.go:375-376`)  
   `pkg/server/wire.go:375-376` still registers `anonstore.ProvideAnonDBStore`, which now takes an `int64` that nothing provides. Nothing obtains `anonstore.AnonStore` through Wire any more: `impl.go:43` builds the store directly, and `api.go:36` receives it as an argument. I could not run `wire`/`make gen-go` because there's no `go` on this machine, so a failed generation is my expectation, not something I saw. **Change:** keep the draft's `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and re-inject `anonstore.AnonStore` into `ProvideAnonymousDeviceService`. Add an explicit acceptance criterion: `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` pass.
   _Chief Engineer, round 1_

5. **NFR-2 / FR-3 never say what the "one lock" is, and the concurrency test can pass on SQLite only.** (`anonstore/database.go:110`)  
   Today the count and the insert run as two separate sessions (`anonstore/database.go:110` and `:149-153`). I searched the `pkg/services/sqlstore` files and the serverlock package for `FOR UPDATE` and lock helpers and found nothing in that scope. `anon_device` has only a unique index on `device_id` and a plain index on `updated_at` (`migrations/anonservice/migrations.go:16-19`). So there is no single row to lock. Ruling 2 already says a plain `WithTransactionalDbSession` at default isolation does not serialize this. On Postgres, under READ COMMITTED, two callers can both count 0 and both insert. `serverlock` is not an option as a drop-in: the tests pass `nil` for it (`impl_test.go`, the `ProvideAnonymousDeviceService(... nil ...)` calls). `InitTestDB` uses SQLite unless `GRAFANA_TEST_DB` is set (`pkg/infra/db/db.go:59`). That means `TestIntegrationDeviceLimitConcurrent` can pass without proving the cap holds on Postgres or MySQL.
   _Chief Engineer, round 2_

### Every round

<details>
<summary>Chief Engineer, round 1: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

I agree the PR itself should not ship as it is. The draft PRD also needs these changes before it can become the build spec:

1. **The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2).** Grafana connects to MySQL with `clientFoundRows=true` (`pkg/services/sqlstore/sqlstore.go:287`, also pinned by the connection-string tests at `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`). With that setting, `RowsAffected` counts rows that matched, not rows that changed. So the check at `rowsAffected == 0` in `anonstore/database.go:93-95` does not misfire when the values are unchanged. **Change:** delete the MySQL half of §4. Keep only the check-then-act race and the "deleted at login but still cached" part.

2. **NFR-2's fix doesn't close the race, and the "or" lets two different things satisfy it.** `CountDevices` (`database.go:110`) and the insert (`database.go:149-153`) run in separate DB sessions. That race is real; I confirmed it by reading the code. But wrapping both in `WithTransactionalDbSession` does not stop two transactions from both seeing `count < limit` and both inserting. That holds at Postgres and MySQL default isolation, which is my understanding of how they behave; I didn't test it. The other option NFR-2 offers ("or use `time.Now().UTC()` consistently") only fixes the time bounds, not the race. **Change:** the PRD must say whether the limit is a hard cap or a soft one that concurrent requests can exceed. That decision goes to the Architect (see the question below). The requirement also needs a test: N parallel `CreateOrUpdateDevice` calls with `limit=1`, and a check that at most one new row is created (or at most a stated overshoot, if soft).

3. **NFR-1 can't be measured as written.** "<1ms p99" names no benchmark, metric or test harness, and none exists for `TagDevice`. The two-indexed-statements claim is also false when the limit is reached: that path runs the count plus the update. **Change:** turn it into a Go benchmark (`BenchmarkTagDevice_Cached`) with a stated threshold, or drop the number. Say "≤2 SQL statements when uncached and under the limit" and test it with a counting fake `db.DB`.

4. **A behaviour change for everyone is left unspecified.** `client.go:44` now calls `TagDevice` synchronously on the request path for **every** anonymous deployment, including `device_limit = 0`. The old code used a goroutine with a 2-minute timeout. So setting `device_limit = 0` does not restore the old behaviour, which contradicts the draft's rollback claim ("Rollback by setting `device_limit = 0`"). Also, with the cache written before the DB write (`impl.go:87` before `:93`), a request whose context is cancelled leaves the device cached but never stored for 29 minutes, which under-counts devices. **Change:** either (a) keep the async tagging when `AnonymousDeviceLimit <= 0` and test it, or (b) state the sync-for-all change and its latency cost. Fix the Rollback section either way.

5. **The traceability table and tests point at the wrong things.** FR-1 (config parsing) is mapped to `pkg/api/frontendsettings_test.go`. I found no test of `[auth.anonymous]` parsing in `pkg/setting/setting_test.go`. The env-var case (`GF_AUTH_ANONYMOUS_DEVICE_LIMIT`) only works if the key is in `conf/defaults.ini`, and lines 581-593 there have no `device_limit`. The draft is right on that point. **Change:** map FR-1 to a new `pkg/setting` test covering both the INI value and the env-var override. Map FR-2 alone to a frontend-settings test.

   Test plan item 3 also needs `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`. It returns `nil` today, so the existing `client_test.go:19` cannot exercise the rejection path. Keep that, and add a test pinning that untagging at login clears the cache entry (`impl.go:100-115`).

6. **The Wire fix is untested and has no green-build requirement.** `pkg/server/wire.go:375-376` still registers `anonstore.ProvideAnonDBStore`, which now takes an `int64` that nothing provides. Nothing obtains `anonstore.AnonStore` through Wire any more: `impl.go:43` builds the store directly, and `api.go:36` receives it as an argument. I could not run `wire`/`make gen-go` because there's no `go` on this machine, so a failed generation is my expectation, not something I saw. **Change:** keep the draft's `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and re-inject `anonstore.AnonStore` into `ProvideAnonymousDeviceService`. Add an explicit acceptance criterion: `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` pass.

QUESTION FOR ARCHITECT: When `device_limit > 0`, must requests with no `X-Grafana-Device-Id` (or an IP that can't be parsed) be denied anonymous access, or are they intentionally let through? Today they return `nil` early at `impl.go:120-122` / `impl.go:126-128` and get anonymous access. Anyone calling the API directly can skip the limit just by leaving out the header. Separately, is the limit a hard cap that concurrent requests must never exceed, or may it overshoot slightly? FR-3, NFR-2 and the North Star metric can't be tested until both are ruled on.

**Agreements with the draft (I checked these in the code):**
- **Cache bypass:** a rejected device gets in on its next request because the cache is written first (`impl.go:83-87` before `:93`). The cache key is the device ID only (`database.go:35-37`), so the second request returns `nil` at `impl.go:83-85` and the device is admitted.
- **Rejection path:** the rejection error is folded in by `errors.Join` and counted in `failedAuth` (`authnimpl/service.go:203-217`). `contexthandler.go:117-124` stores it in `LookupTokenErr`.
- **Frontend:** nothing in `public/` or `packages/` reads `anonymousDeviceLimit`, apart from the two type declarations.
- **File sizes:** `database.go` 185, `impl.go` 182, `client.go` 80, `api.go` 96 lines.
- **Shared constant:** the 30-day window (`anonymousDeviceExpiration`) is defined twice (`database.go:16`, `api.go:18`). The S-01 rules don't apply here because these are internal packages of one feature, but one source of truth would be better. That is a note, not an objection.

**Notes (not objections):**
- Every rejected request is logged at error level through `errorLogFunc` (`authnimpl/service.go:225`), which could flood the logs under load. Consider rate-limiting or using debug level.
- `packages/grafana-runtime/src/config.ts:97`, `anonymousDeviceLimit = undefined;`, has no type annotation. Annotate it `number | undefined`.

**Not checked:**
- I ran nothing. There's no Go toolchain here, so no build, no `wire` generation and no tests, and I ran no TS typecheck.
- Enterprise Wire sets (`pkg/extensions`): I did not inspect them.
- The frontend boot-config merge path.
- Real Postgres/MySQL isolation behaviour: point 2 rests on documented defaults, not a test.
- Login-hook ordering beyond `impl.go:58`.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

1. **Objection 1 & Ruling 1 (Adopted — Measured)**: Ran `rg -n "clientFoundRows" pkg/services/sqlstore/sqlstore.go pkg/services/sqlstore/sqlstore_test.go`. Confirmed `clientFoundRows=true` is set in `pkg/services/sqlstore/sqlstore.go:287` and verified in `pkg/services/sqlstore/sqlstore_test.go:35,69,75,87,105`. Deleted the MySQL unchanged-row false-positive claim from Problem §4 and NFR-2; retained the check-then-act race and `untagDevice` (`pkg/services/anonymous/anonimpl/impl.go:100-115`) cache staleness.
2. **Objection 2, Ruling 2 & R1 (Adopted)**: Updated FR-3, FR-5, NFR-2, and Test Plan to enforce a hard fail-closed cap (`CountDevices <= AnonymousDeviceLimit`) serialized under a single lock across `CountDevices` and insert/update in `CreateOrUpdateDevice`, dropped `time.Now()` as a race fix, required missing `X-Grafana-Device-Id` or unparseable IP (`impl.go:120-128`) to fail closed on every attempt when `AnonymousDeviceLimit > 0` while succeeding untagged when `<= 0`, and added `TestAnonymousDeviceLimitMissingIdentity` and `TestIntegrationDeviceLimitConcurrent`.
3. **Objection 3 & Ruling 3 (Adopted)**: Replaced the unharnessed p99 claim in NFR-1 and Success Metrics with `BenchmarkTagDevice_Cached` (`< 1ms/op`) and a counting fake `db.DB` assertion that uncached `CreateOrUpdateDevice` runs `<= 2` SQL statements both under the limit (count + upsert) and at the limit (count + update).
4. **Objection 4 & Ruling 4 (Adopted)**: Specified in FR-5 and Rollback that when `cfg.AnonymousDeviceLimit <= 0`, `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:44-50`) preserves the previous async goroutine with `timeoutTag = 2 * time.Minute` and panic recovery; when `> 0`, it runs `TagDevice` synchronously and fails closed, setting `localCache` (`impl.go:87`) only after `CreateOrUpdateDevice` succeeds.
5. **Objection 5 & Ruling 5 (Adopted)**: Traced FR-1 (INI + `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` with `conf/defaults.ini:593`) to `pkg/setting/setting_test.go`, traced FR-2 alone to `pkg/api/frontendsettings_test.go`, required `anontest.FakeService.TagDevice` (`pkg/services/anonymous/anontest/fake.go:23-25`) to return `f.ExpectedError`, added an `untagDevice` cache-eviction test in `impl_test.go`, and annotated `anonymousDeviceLimit: number | undefined = undefined` in `packages/grafana-runtime/src/config.ts:97`.
6. **Objection 6 & Ruling 6 (Adopted)**: Restored `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg) *AnonDBStore` (`database.go:52`) and `anonStore anonstore.AnonStore` injection into `ProvideAnonymousDeviceService` (`impl.go:37,43`) for `pkg/server/wire.go:375-376`, and added the mandatory `make gen-go && go build ./pkg/... && go test ./pkg/services/anonymous/...` acceptance gate.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

I checked v2 against commit `3e3993cd` and it is accurate. The cache-ordering bug is at `impl.go:83-93`. `untagDevice` deletes the device row but never touches the cache (`impl.go:100-115`). Wire still points at the old provider (`pkg/server/wire.go:375-376`), and the cache is not cleared there either. `conf/defaults.ini:581-593` has no `device_limit` entry. The fake's `TagDevice` always returns nil (`anontest/fake.go:23-25`). The line counts in the draft are right (185, 182, 80, 96). Three gaps would still change what gets built or how it is tested:

1. **NFR-2 / FR-3 never say what the "one lock" is, and the concurrency test can pass on SQLite only.**
   - **Evidence:** Today the count and the insert run as two separate sessions (`anonstore/database.go:110` and `:149-153`). I searched the `pkg/services/sqlstore` files and the serverlock package for `FOR UPDATE` and lock helpers and found nothing in that scope. `anon_device` has only a unique index on `device_id` and a plain index on `updated_at` (`migrations/anonservice/migrations.go:16-19`). So there is no single row to lock. Ruling 2 already says a plain `WithTransactionalDbSession` at default isolation does not serialize this. On Postgres, under READ COMMITTED, two callers can both count 0 and both insert. `serverlock` is not an option as a drop-in: the tests pass `nil` for it (`impl_test.go`, the `ProvideAnonymousDeviceService(... nil ...)` calls). `InitTestDB` uses SQLite unless `GRAFANA_TEST_DB` is set (`pkg/infra/db/db.go:59`). That means `TestIntegrationDeviceLimitConcurrent` can pass without proving the cap holds on Postgres or MySQL.
   - **Change:** Name the lock for each database inside one `WithTransactionalDbSession`:
     - Postgres: `LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` before the count.
     - MySQL: `SELECT COUNT(*) ... WHERE updated_at BETWEEN ? AND ? FOR UPDATE`. This relies on InnoDB next-key locks on the `updated_at` index.
     - SQLite: an immediate write transaction.

     Or name a different mechanism that works across instances. Then add the concurrency test to the Postgres and MySQL integration runs (`make test-go-integration-postgres`, `make test-go-integration-mysql`, `Makefile:191,198`) as acceptance gates.

2. **NFR-1's "at most 2 SQL statements" cannot hold once Ruling 2's lock is added.**
   - **Evidence:** The limit check needs a count plus an upsert or update, which is already 2 statements. The lock from objection 1 is a third on Postgres (`LOCK TABLE`) and on SQLite (`BEGIN IMMEDIATE`), and serverlock would add more (`serverlock.go:239`, `:295`). A counting fake `db.DB` would then fail against a correct build.
   - **Change:** Restate NFR-1 as at most 3 statements when the limit is on (lock + count + write) and at most 1 when the limit is 0, and test both with the counting fake. Alternatively, drop the statement count and keep only `BenchmarkTagDevice_Cached < 1ms/op`.

3. **When the limit is on, a store or DB error still lets the request in (fail-open).**
   - **Evidence:** `client.go:44-50` returns `nil, err` only when `errors.Is(err, anonstore.ErrDeviceLimitReached)`. Any other error is logged and an identity is returned. FR-5 adds only "missing identity/IP" to the deny list. If the count query fails (`database.go:110-113`) or the cache/DB is unavailable, the request is never counted but still authenticated. R1's own reasoning says "an uncounted request sits outside the limit."
   - **Change:**
     - FR-5: when `AnonymousDeviceLimit > 0`, *any* non-nil `TagDevice` error makes `Authenticate` return `nil, err`.
     - FR-4: define typed sentinel errors for missing device ID and bad IP, per S-02 Coding Practices §5 "typed error objects".
     - Tests: add a case to `TestAnonymousDeviceLimitMissingIdentity` that sets `anontest.FakeService{ExpectedError: errors.New("db down")}` and asserts a nil identity when the limit is on, and an identity when the limit is 0.

**Notes (not objections):**
- In an HA setup, `untagDevice` on instance B cannot clear instance A's in-memory cache. A device that logged in on B stays cached on A for up to 29 minutes (`impl.go:42`) without being counted. It's a small overshoot; worth a sentence in Risks.
- The PRD's "Unverified Claims" item about an outside consumer of `anonymousDeviceLimit` is still unverified. Nothing in this diff reads it on the frontend.
- `pkg/server/wireexts_oss.go:55` is a second Wire file listing `ProvideAnonymousDeviceService`, so FR-6's `make gen-go` gate covers it.

Not checked:
- I did not run `go build`, `make gen-go`, any Go tests, or the TypeScript typecheck. The checkout is read-only and plan mode was on, so every claim above comes from reading code.
- I did not test MySQL/Postgres locking behaviour against live databases. That part comes from documented database semantics.
- I did not read the Enterprise wire extensions, which this repository does not include.
- I did not read the frontend code that might consume `anonymousDeviceLimit`, or `pkg/api/frontendsettings_test.go`.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115021045-review-pr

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
OPEN OBJECTIONS: 3

I checked v2 against commit `3e3993cd` and it is accurate. The cache-ordering bug is at `impl.go:83-93`. `untagDevice` deletes the device row but never touches the cache (`impl.go:100-115`). Wire still points at the old provider (`pkg/server/wire.go:375-376`), and the cache is not cleared there either. `conf/defaults.ini:581-593` has no `device_limit` entry. The fake's `TagDevice` always returns nil (`anontest/fake.go:23-25`). The line counts in the draft are right (185, 182, 80, 96). Three gaps would still change what gets built or how it is tested:

1. **NFR-2 / FR-3 never say what the "one lock" is, and the concurrency test can pass on SQLite only.**
   - **Evidence:** Today the count and the insert run as two separate sessions (`anonstore/database.go:110` and `:149-153`). I searched the `pkg/services/sqlstore` files and the serverlock package for `FOR UPDATE` and lock helpers and found nothing in that scope. `anon_device` has only a unique index on `device_id` and a plain index on `updated_at` (`migrations/anonservice/migrations.go:16-19`). So there is no single row to lock. Ruling 2 already says a plain `WithTransactionalDbSession` at default isolation does not serialize this. On Postgres, under READ COMMITTED, two callers can both count 0 and both insert. `serverlock` is not an option as a drop-in: the tests pass `nil` for it (`impl_test.go`, the `ProvideAnonymousDeviceService(... nil ...)` calls). `InitTestDB` uses SQLite unless `GRAFANA_TEST_DB` is set (`pkg/infra/db/db.go:59`). That means `TestIntegrationDeviceLimitConcurrent` can pass without proving the cap holds on Postgres or MySQL.
   - **Change:** Name the lock for each database inside one `WithTransactionalDbSession`:
     - Postgres: `LOCK TABLE anon_device IN SHARE ROW EXCLUSIVE MODE` before the count.
     - MySQL: `SELECT COUNT(*) ... WHERE updated_at BETWEEN ? AND ? FOR UPDATE`. This relies on InnoDB next-key locks on the `updated_at` index.
     - SQLite: an immediate write transaction.

     Or name a different mechanism that works across instances. Then add the concurrency test to the Postgres and MySQL integration runs (`make test-go-integration-postgres`, `make test-go-integration-mysql`, `Makefile:191,198`) as acceptance gates.

2. **NFR-1's "at most 2 SQL statements" cannot hold once Ruling 2's lock is added.**
   - **Evidence:** The limit check needs a count plus an upsert or update, which is already 2 statements. The lock from objection 1 is a third on Postgres (`LOCK TABLE`) and on SQLite (`BEGIN IMMEDIATE`), and serverlock would add more (`serverlock.go:239`, `:295`). A counting fake `db.DB` would then fail against a correct build.
   - **Change:** Restate NFR-1 as at most 3 statements when the limit is on (lock + count + write) and at most 1 when the limit is 0, and test both with the counting fake. Alternatively, drop the statement count and keep only `BenchmarkTagDevice_Cached < 1ms/op`.

3. **When the limit is on, a store or DB error still lets the request in (fail-open).**
   - **Evidence:** `client.go:44-50` returns `nil, err` only when `errors.Is(err, anonstore.ErrDeviceLimitReached)`. Any other error is logged and an identity is returned. FR-5 adds only "missing identity/IP" to the deny list. If the count query fails (`database.go:110-113`) or the cache/DB is unavailable, the request is never counted but still authenticated. R1's own reasoning says "an uncounted request sits outside the limit."
   - **Change:**
     - FR-5: when `AnonymousDeviceLimit > 0`, *any* non-nil `TagDevice` error makes `Authenticate` return `nil, err`.
     - FR-4: define typed sentinel errors for missing device ID and bad IP, per S-02 Coding Practices §5 "typed error objects".
     - Tests: add a case to `TestAnonymousDeviceLimitMissingIdentity` that sets `anontest.FakeService{ExpectedError: errors.New("db down")}` and asserts a nil identity when the limit is on, and an identity when the limit is 0.

**Notes (not objections):**
- In an HA setup, `untagDevice` on instance B cannot clear instance A's in-memory cache. A device that logged in on B stays cached on A for up to 29 minutes (`impl.go:42`) without being counted. It's a small overshoot; worth a sentence in Risks.
- The PRD's "Unverified Claims" item about an outside consumer of `anonymousDeviceLimit` is still unverified. Nothing in this diff reads it on the frontend.
- `pkg/server/wireexts_oss.go:55` is a second Wire file listing `ProvideAnonymousDeviceService`, so FR-6's `make gen-go` gate covers it.

Not checked:
- I did not run `go build`, `make gen-go`, any Go tests, or the TypeScript typecheck. The checkout is read-only and plan mode was on, so every claim above comes from reading code.
- I did not test MySQL/Postgres locking behaviour against live databases. That part comes from documented database semantics.
- I did not read the Enterprise wire extensions, which this repository does not include.
- I did not read the frontend code that might consume `anonymousDeviceLimit`, or `pkg/api/frontendsettings_test.go`.

## Last draft (plan-v2, not approved)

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

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The draft's MySQL "zero rows updated" claim is wrong (Problem §4, NFR-2)" (pkg/services/sqlstore/sqlstore.go:287). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
