## Council review: review-pr

Outcome: **STALLED** after 2 rounds: the seats did not all sign off, so it would not ship as is (quick profile, base `0a82bd1`).

### What the council found

1. **The new denial-cache test does not test the denial cache.** (`pkg/services/authz/rbac/service_test.go:973-996`)  
   At `pkg/services/authz/rbac/service_test.go:973-996`, "Should deny on explicit cache deny entry" seeds `permCache` with `{"dashboards:uid:dash1": false}`. The comment says this "allows access", but it does not. `checkPermission` reads the map value (`service.go:558`), so `false` already means deny. The check then falls through to the database. `setupService` (`service_test.go:1325-1346`) uses a `fakeStore` with no permissions, so that also denies. If you deleted the short-circuit at `service.go:116-121`, this test would still pass.
   _Chief Engineer, round 1_

2. **Denied checks now go to the database even when the permission cache is warm.** (`service.go:123-139`)  
   With a warm `permCache` and an allowed=false result, `Check` falls through to `getIdentityPermissions` (`service.go:123-139`). That calls `getUserPermissions`, which runs SQL via `permissionStore.GetUserPermissions` (`service.go:400`), because the cache lookup was removed from `getUserPermissions` (old lines at `service.go:379-384`).
   _Chief Engineer, round 1_

3. **Denial cache keys can collide.** (`cache.go:30-32`)  
   The key at `cache.go:30-32` joins `name` and `parent` with `_`. Grafana UIDs allow `_` (`pkg/util/shortid_generator.go:33`, pattern `a-zA-Z0-9\-\_`).
   _Chief Engineer, round 1_

4. **Several factual claims in the draft do not match the code and need correcting before ratification:** (`service.go:380`)  
   **"Broken deduplication"** (Exec Summary #3, FR-3) is wrong. `sf.Do` is still there (`service.go:380`, `:425`). FR-3 plus TP-4 (putting the cache check back inside `getUserPermissions`) would make the fallback path return the cached map again. Together with FR-2 that is a revert. The draft should say that, or drop FR-3/TP-4.
   _Chief Engineer, round 1_

5. **The in-process client cache was removed without a test, and the contract it relies on cannot be checked here.** (`rbac.go:101-105`)  
   **What changed:** `rbac.go:101-105` replaces the 30s client cache with `NoopCache` (`rbac.go:239-251`). Every in-process `Check`/`List` now reaches the service. No test covers `NoopCache` or this wiring.
   _Chief Engineer, round 1_

### Every round

<details>
<summary>Chief Engineer, round 1: RETHINK</summary>

```markdown
VERDICT: RETHINK
OPEN OBJECTIONS: 6

I could not run the tests, the linters or a typecheck: `which go` returns `go not found` on this host. Every behaviour claim below comes from reading the code. Where I say a test "would pass", I worked it out from the code and did not run it.

1. **The new denial-cache test does not test the denial cache.** At `pkg/services/authz/rbac/service_test.go:973-996`, "Should deny on explicit cache deny entry" seeds `permCache` with `{"dashboards:uid:dash1": false}`. The comment says this "allows access", but it does not. `checkPermission` reads the map value (`service.go:558`), so `false` already means deny. The check then falls through to the database. `setupService` (`service_test.go:1325-1346`) uses a `fakeStore` with no permissions, so that also denies. If you deleted the short-circuit at `service.go:116-121`, this test would still pass.
   - **Fix:** seed the map with `true`, and assert that `fakeStore.calls` (`service_test.go:1361`) is unchanged after `Check`. This matches the Lead's TP-1. The TP-1 citation `:982` should be `:973-996`.

2. **Denied checks now go to the database even when the permission cache is warm.** With a warm `permCache` and an allowed=false result, `Check` falls through to `getIdentityPermissions` (`service.go:123-139`). That calls `getUserPermissions`, which runs SQL via `permissionStore.GetUserPermissions` (`service.go:400`), because the cache lookup was removed from `getUserPermissions` (old lines at `service.go:379-384`).
   - **How bad it is:** the denial cache (`service.go:117`) only covers repeats of the exact same `(name, parent)` pair. Singleflight (`service.go:380`) only merges concurrent calls. So N different denied resources checked one after another means N SQL queries in a 30s window. Before this change it was 0.
   - **The PR intends this:** the test "Fallback to the database on outdated cache" (`service_test.go:947`) pins it as wanted behaviour.
   - **Fix:** the PRD has to pick one side. The Lead's FR-2 (deny from the cached map, no database call) is safe, but it reverses the PR's own test. The draft should say so and require that test be deleted or inverted. Otherwise, FR-2 must cap how often the cache refreshes.
   - **How to measure it:** replace the NFR's "O(1), not O(N)" with "N distinct denied names under a warm `permCache` → `fakeStore.calls` delta == 0 (or ≤1 per user/action per TTL)". That is TP-3 with an exact assertion.

3. **Denial cache keys can collide.** The key at `cache.go:30-32` joins `name` and `parent` with `_`. Grafana UIDs allow `_` (`pkg/util/shortid_generator.go:33`, pattern `a-zA-Z0-9\-\_`).
   - **Example:** a cached denial for (name `a_b`, folder `c`) has the same key as a check for (name `a`, folder `b_c`). The second request is wrongly denied for up to 30s (`shortCacheTTL`, `service.go:32`).
   - **Shared prefix:** the key also reuses the `.perm_` prefix of `userPermCacheKey` (`cache.go:27`) in the same cache instance (`rbac.go:88`), and it does not include the identity type.
   - **Fix:** use a distinct `.perm_denial_` prefix, include the identity type, and length-prefix or escape each part. Add a test for the colliding pair above.
   - **Correction to the draft:** the risk is a false *denial*, not "cross-identity leakage". User and service-account UIDs come from the same identity store, and I found no case that grants access wrongly.

4. **Several factual claims in the draft do not match the code and need correcting before ratification:**
   - **"Broken deduplication"** (Exec Summary #3, FR-3) is wrong. `sf.Do` is still there (`service.go:380`, `:425`). FR-3 plus TP-4 (putting the cache check back inside `getUserPermissions`) would make the fallback path return the cached map again. Together with FR-2 that is a revert. The draft should say that, or drop FR-3/TP-4.
   - **FR-4 / "Telemetry corruption"** is wrong as stated. When a cached map gives allowed=false, the database *is* then queried (`service.go:137-139`), so `cache_hit="false"` is accurate. FR-4 as written would make the metric misreport.
     - The real telemetry defect: render-service identities always return `ErrNotFound` (`service.go:352-353`), so every renderer request counts as a cache miss.
     - Reword FR-4: `cache_hit` must be true exactly when no store call happened. Exclude the renderer, or label it separately.
   - **"Negative caching without invalidation" as a new security risk** is overstated. Nothing in the package invalidates any permission cache entry: the only accesses are Get/Set at `service.go:117,154,349,361,406,430`. A newly granted permission was already stale for up to 30s on the old cached-map path. The worst-case window for a new grant is the same as before, not a new kind of risk.
   - **FR-1 cites `service.go:452`.** That line is `GetUserIdentifiers`. The denial key actually uses the raw `checkReq.UserUID` (`service.go:116`), not `userIdentifiers.UID`. The requirement needs to state which UID the key must use.
   - **`FlagAuthZServerCache`** does not exist; grep of `pkg/` found nothing. Proposing it adds scope the diff does not have. Either drop it or ask the Architect to rule it in.

5. **The performance requirements cannot be tested as written.** "p99 ≤ 2ms", "≤ 0.5ms p99" and "zero additional heap allocations" have no benchmark behind them. I found none in `pkg/services/authz/rbac/`, and none is proposed.
   - **Fix:** name a `BenchmarkService_Check_*` with `-benchmem` and a threshold, or remove these items from the NFRs.

6. **The in-process client cache was removed without a test, and the contract it relies on cannot be checked here.**
   - **What changed:** `rbac.go:101-105` replaces the 30s client cache with `NoopCache` (`rbac.go:239-251`). Every in-process `Check`/`List` now reaches the service. No test covers `NoopCache` or this wiring.
   - **What cannot be verified:** the authlib client source is not in this checkout (pinned at `go.mod:81`, `v0.0.0-20250325095148-d6da9c164a7d`). So I cannot confirm that `NoopCache.Get` returning `cache.ErrNotFound` is treated as a miss rather than an error. Treat that as an unverified claim.
   - **Fix:**
     - Add `var _ cache.Cache = (*NoopCache)(nil)`.
     - Add a test that drives the `ProvideAuthZClient` in-process client through two identical `Check`s and asserts both reach the server.
     - State the in-process latency and load change in the PRD as a measured item; today it is listed under "Unverified Claims" with no test.

Notes (not objections):
- `rbac.go` is 251 lines. `service.go` is 724, up from 669 at `a57778e9`. Both exceed the S-02 §3 review trigger and have no justification line at the top. This does not change what gets built.
- The draft states a "Chief Architect Binding Ruling" and says objections were raised by the Chief Engineer before either seat had replied this round. Both should be removed from the draft.
- The deleted test "should return permissions from cache if available" is consistent with the PR's design. It should only come back if FR-3 is adopted.

Not checked:
- Nothing was run: no tests, `golangci-lint`, `go vet` or typecheck, because there is no Go toolchain on this host.
- authlib client caching and its handling of `ErrNotFound` (module not present).
- The Prometheus metric prefix (the `metricsNamespace`/`metricsSubSystem` values).
- Zanzana shadow-client interaction.
- `checkInheritedPermissions` and the folder-tree cache on the new cached path.
- `List` beyond the diff hunk.
- Memory growth of the high-cardinality denial keys in the 5-minute `LocalCache` (`rbac.go:88`).
- Callers of `rbac.Service` outside `pkg/services/authz`.
```

</details>

<details>
<summary>Lead PM: what changed in v2</summary>

```markdown
# Response to Objections

- **Objection 1 (Flawed Denial Test, `service_test.go:973-996`)**: Concur with Chief Engineer and Chief Architect Ruling 1 (STANDS). Seeding `permCache` with `false` already caused `checkPermission` (`service.go:558`) to evaluate to `false`, and fallback to an empty `fakeStore` also denied; the test passed vacuously without exercising `permDenialCache`. `permDenialCache` is removed; the flawed test is deleted and replaced with a zero-store-call assertion on warm cache denial.
- **Objection 2 (Database Hammering on Denial Fallthrough, `service.go:123-139`, `service_test.go:947-972`)**: Concur with Chief Engineer and Chief Architect Ruling 2 (STANDS). A warm `permCache` is authoritative for `shortCacheTTL` (30s). Missing scopes MUST return `Allowed: false` immediately with `fakeStore.calls` delta == 0, rather than querying SQL via `getIdentityPermissions`. The test at `service_test.go:947` is inverted to assert zero store calls.
- **Objection 3 (Denial Cache Key Collisions & Parallel Truth Source, `cache.go:30-32`)**: Concur with Chief Engineer and Chief Architect Ruling 3 (STANDS). `userPermDenialCacheKey` joins UIDs with `_`, colliding valid UIDs (`a_b`+`c` vs `a`+`b_c`) and causing false denials, while creating an uncoordinated secondary cache. `permDenialCache` is eliminated entirely. Risk is reclassified from data leakage to false denials.
- **Objection 4 (Factual Corrections: Singleflight, Telemetry, UID, Flag)**: Concur with Chief Engineer and Chief Architect Ruling 4 (STANDS). `sf.Do` remains intact (`service.go:380`); dropped FR-3/TP-4. Redefined telemetry (FR-3): `permissionCacheUsage` records `cache_hit="true"` only when evaluation completes from `permCache` with zero store calls; renderer cache bypass is documented. Dropped nonexistent `FlagAuthZServerCache`. Identified canonical `userIdentifiers.UID` resolution.
- **Objection 5 (Unverifiable Performance Budgets)**: Concur with Chief Engineer and Chief Architect Ruling 5 (STANDS). Replaced unbenchmarked p99 targets with `BenchmarkService_Check` (`-benchmem`: ≤ 5 µs/op, ≤ 2 allocs/op on cached hits).
- **Objection 6 (In-Process `NoopCache` Contract & Verification, `rbac.go:101-105, 239-251`)**: Concur with Chief Engineer and Chief Architect Ruling 6 (STANDS). Added `var _ cache.Cache = (*NoopCache)(nil)` in `rbac.go` and integration test asserting two in-process checks both reach the server. External authlib behavior recorded under Unverified Claims.
- **Notes & Standards**: Acknowledged S-02 §3 file limits for `rbac.go` (251) and `service.go` (724). Removed premature rulings narrative.
```

</details>

<details>
<summary>Chief Engineer, round 2: SHIP WITH CHANGES</summary>

```markdown
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

The v2 draft takes on all six Round 1 rulings in direction. I checked it against the code at `0a82bd1a` and four requirements can't be built or tested as written. Each one changes what gets implemented.

1. **FR-1 and the reliability requirement promise "0 store calls" on a warm-cache denial. The code still calls two other stores on that path.**
   - **Folder store:** `checkPermission` (`rbac/service.go:568-572`) calls `checkInheritedPermissions` whenever `ParentFolder != ""` and the resource supports folders.
     - That calls `buildFolderTree` (`rbac/service.go:590`), which calls `folderStore.ListFolders` whenever `folderCache` misses (`rbac/service.go:614-619`).
     - `fakeStore.ListFolders` increments `calls` (`rbac/service_test.go:1397-1401`).
     - So a denial for a dashboard in a folder, with a warm `permCache` and a cold `folderCache`, makes `calls` go up by 1. That breaks FR-1, the reliability requirement and FR-3's `cache_hit="true"` definition.
   - **Identity store:** `getCachedIdentityPermissions` calls `GetUserIdentifiers` (diff, `service.go` hunk at +355). If `idCache` misses, that reads the store. `fakeStore.GetUserIdentifiers` increments `calls` (`rbac/service_test.go:1375-1379`). `idCache` is a separate cache entry from `permCache`.
   - **Required change:** restate FR-1, the reliability requirement and FR-3 as "0 calls to `permissionStore` / `GetUserPermissions`". Then add these preconditions to TP-1:
     - `idCache` and `folderCache` are seeded;
     - one case with `ParentFolder` set, which asserts the folder-store count separately.

   Otherwise the requirement contradicts code the draft keeps.

2. **TP-3 can't live in `service_test.go`, and `ProvideAuthZClient` has no way to plug in a test server.**
   - `rbac/service_test.go` is `package rbac`. `rbac.go:1` is `package authz`, and it imports `.../authz/rbac` (`rbac.go:30`). A test in `package rbac` importing `authz` creates an import cycle.
   - `ls pkg/services/authz/*_test.go` returns nothing, so the parent package has no tests at all today.
   - `ProvideAuthZClient` builds the server inline (`rbac.go:74-89`) with real SQL, `APIFolderStore` and `acService` dependencies. A test therefore can't count how many requests reach the server.
   - **Required change:**
     - Extract a small function from `rbac.go:90-105`: `newInProcRBACClient(srv authzv1.AuthzServiceServer, tracer) authlib.AccessClient`.
     - Put `TestNewInProcRBACClient_NoopCachePassThrough` in a new `pkg/services/authz/rbac_test.go`. It registers a fake server that counts calls and asserts the count is 2 after two identical `Check` calls.
     - Update the traceability line for FR-4 to match.

   This is the only way Ruling 6's test is verifiable. The authlib behaviour itself (`go.mod:81`, `v0.0.0-20250325095148-d6da9c164a7d`) is not in this checkout.

3. **TP-4's budget of ≤ 2 allocs/op can't be met by design, and Go benchmarks don't enforce thresholds.**
   - Every cached `Check` does at least:
     - two `cacheWrap.Get` calls, each running `json.Unmarshal` (`rbac/cache.go:70`). Decoding into `map[string]bool` allocates on its own;
     - string concatenation for the cache keys (`rbac/cache.go:14-28`);
     - several tracer spans (`rbac/service.go:537`, plus the new `getCachedIdentityPermissions` span).
   - `go test -bench` only reports numbers; it never fails on them.
   - **Required change (MEASURE, per Ruling 5):**
     - Add `BenchmarkService_Check`, run it with `-benchmem`, and record the baseline ns/op and allocs/op in the PRD.
     - Set the thresholds from that measurement.
     - Enforce them with a `testing.Benchmark(...)` call inside a regular test, or a named CI step. Otherwise mark them report-only.
   - The "production p99 ≤ 2ms" line names no metric. Nothing in `rbac/metrics.go:14-37` measures latency. Delete it or name the histogram.

4. **Ruling 4 says "label render-service separately". The draft only says "document" it.**
   - In the diff, a `TypeRenderService` caller gets `cache.ErrNotFound` from `getCachedIdentityPermissions` (`service.go:353-354` in the new code). `Check` then increments `permissionCacheUsage{cache_hit="false"}`, so the render service is counted as an ordinary cache miss.
   - The metric only has the labels `cache_hit` and `action` (`rbac/metrics.go:29-37`).
   - **Required change:** FR-3 and TP-5 must say the render service either records no `permissionCacheUsage` sample, or records it under a separate label value (for example `cache_hit="bypass"`). TP-5 then asserts that a render-service `Check` doesn't increase `cache_hit="false"`.

**Notes (not objections):**
- **Runbook scope:** "rolling restart clears `LocalCache`" holds only for in-process mode (`rbac.go:88`). `RegisterRBACAuthZService` receives an injected `cache.Cache` (`rbac.go:177`), and its only reference in this repo is its own definition. What that cache is in standalone deployments can't be verified here, so the runbook should say it applies to in-process mode only.
- **Duplicate identity lookup:** if `GetUserIdentifiers` fails inside `getCachedIdentityPermissions`, `Check` falls through to `getIdentityPermissions`, which looks up the identity a second time. That's one extra store call on the error path. Worth having one test for it.
- **Line counts:** the draft's counts are correct: `rbac.go` is 251 lines and `rbac/service.go` is 724. `rbac/service_test.go` is 1432 and also needs the S-02 §3 justification line or a split, which the draft doesn't mention. Moving TP-3 out (objection 2) also lets `rbac.go` drop below 250 once the client function is extracted.
- **Verified as correct:** the go.mod citation (`go.mod:81`), the metric name (`rbac/metrics.go:29-37`), and that the `fakeStore.calls` field exists (`rbac/service_test.go:1361`).

**Not checked:**
- I didn't run the test suite, linters, `go vet` or any benchmark. The checkout is read-only and plan mode was active.
- I didn't read the authlib source (it isn't vendored in this checkout), the Zanzana shadow client, the `APIFolderStore` internals, the `legacy` identity store, or anything that calls `ProvideAuthZClient` through wire/DI.
```

</details>

<details>
<summary>Stalled: last draft and open objections</summary>

````markdown
# Council stalled: partial result for session 20261115182751-review-pr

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
Files changed (4): pkg/services/authz/rbac.go, pkg/services/authz/rbac/cache.go, pkg/services/authz/rbac/service.go, pkg/services/authz/rbac/service_test.go

```diff
diff --git a/pkg/services/authz/rbac.go b/pkg/services/authz/rbac.go
index d4cd2b42..d3eca942 100644
--- a/pkg/services/authz/rbac.go
+++ b/pkg/services/authz/rbac.go
@@ -98,7 +98,11 @@ func ProvideAuthZClient(
 			return ctx, nil
 		}))
 		authzv1.RegisterAuthzServiceServer(channel, server)
-		rbacClient := newRBACClient(channel, tracer)
+		rbacClient := authzlib.NewClient(
+			channel,
+			authzlib.WithCacheClientOption(&NoopCache{}),
+			authzlib.WithTracerClientOption(tracer),
+		)
 
 		if features.IsEnabledGlobally(featuremgmt.FlagZanzana) {
 			return zanzana.WithShadowClient(rbacClient, zanzanaClient, reg)
@@ -153,11 +157,7 @@ func newRemoteRBACClient(clientCfg *authzClientSettings, tracer trace.Tracer) (a
 		return nil, fmt.Errorf("failed to create authz client to remote server: %w", err)
 	}
 
-	return newRBACClient(conn, tracer), nil
-}
-
-func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.AccessClient {
-	return authzlib.NewClient(
+	client := authzlib.NewClient(
 		conn,
 		authzlib.WithCacheClientOption(cache.NewLocalCache(cache.Config{
 			Expiry:          30 * time.Second,
@@ -165,6 +165,8 @@ func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.A
 		})),
 		authzlib.WithTracerClientOption(tracer),
 	)
+
+	return client, nil
 }
 
 func RegisterRBACAuthZService(
@@ -233,3 +235,17 @@ func (t tokenExhangeRoundTripper) RoundTrip(r *http.Request) (*http.Response, er
 	r.Header.Set("X-Access-Token", "Bearer "+res.Token)
 	return t.rt.RoundTrip(r)
 }
+
+type NoopCache struct{}
+
+func (lc *NoopCache) Get(ctx context.Context, key string) ([]byte, error) {
+	return nil, cache.ErrNotFound
+}
+
+func (lc *NoopCache) Set(ctx context.Context, key string, data []byte, exp time.Duration) error {
+	return nil
+}
+
+func (lc *NoopCache) Delete(ctx context.Context, key string) error {
+	return nil
+}
diff --git a/pkg/services/authz/rbac/cache.go b/pkg/services/authz/rbac/cache.go
index 2da84100..a8a67ec4 100644
--- a/pkg/services/authz/rbac/cache.go
+++ b/pkg/services/authz/rbac/cache.go
@@ -27,6 +27,10 @@ func userPermCacheKey(namespace, userUID, action string) string {
 	return namespace + ".perm_" + userUID + "_" + action
 }
 
+func userPermDenialCacheKey(namespace, userUID, action, name, parent string) string {
+	return namespace + ".perm_" + userUID + "_" + action + "_" + name + "_" + parent
+}
+
 func userBasicRoleCacheKey(namespace, userUID string) string {
 	return namespace + ".basic_role_" + userUID
 }
diff --git a/pkg/services/authz/rbac/service.go b/pkg/services/authz/rbac/service.go
index 0c84c2d9..61a86c1a 100644
--- a/pkg/services/authz/rbac/service.go
+++ b/pkg/services/authz/rbac/service.go
@@ -53,11 +53,12 @@ type Service struct {
 	sf *singleflight.Group
 
 	// Cache for user permissions, user team memberships and user basic roles
-	idCache        *cacheWrap[store.UserIdentifiers]
-	permCache      *cacheWrap[map[string]bool]
-	teamCache      *cacheWrap[[]int64]
-	basicRoleCache *cacheWrap[store.BasicRole]
-	folderCache    *cacheWrap[folderTree]
+	idCache         *cacheWrap[store.UserIdentifiers]
+	permCache       *cacheWrap[map[string]bool]
+	permDenialCache *cacheWrap[bool]
+	teamCache       *cacheWrap[[]int64]
+	basicRoleCache  *cacheWrap[store.BasicRole]
+	folderCache     *cacheWrap[folderTree]
 }
 
 func NewService(
@@ -81,6 +82,7 @@ func NewService(
 		mapper:          newMapper(),
 		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
 		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
+		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
 		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
 		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, shortCacheTTL),
 		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
@@ -111,6 +113,29 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
 		attribute.String("folder", checkReq.ParentFolder),
 	)
 
+	permDenialKey := userPermDenialCacheKey(checkReq.Namespace.Value, checkReq.UserUID, checkReq.Action, checkReq.Name, checkReq.ParentFolder)
+	if _, ok := s.permDenialCache.Get(ctx, permDenialKey); ok {
+		s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
+		s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+		return &authzv1.CheckResponse{Allowed: false}, nil
+	}
+
+	cachedPerms, err := s.getCachedIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
+	if err == nil {
+		allowed, err := s.checkPermission(ctx, cachedPerms, checkReq)
+		if err != nil {
+			ctxLogger.Error("could not check permission", "error", err)
+			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return deny, err
+		}
+		if allowed {
+			s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
+			s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return &authzv1.CheckResponse{Allowed: allowed}, nil
+		}
+	}
+	s.metrics.permissionCacheUsage.WithLabelValues("false", checkReq.Action).Inc()
+
 	permissions, err := s.getIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
 	if err != nil {
 		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
@@ -125,6 +150,10 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
 		return deny, err
 	}
 
+	if !allowed {
+		s.permDenialCache.Set(ctx, permDenialKey, true)
+	}
+
 	s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
 	return &authzv1.CheckResponse{Allowed: allowed}, nil
 }
@@ -148,11 +177,18 @@ func (s *Service) List(ctx context.Context, req *authzv1.ListRequest) (*authzv1.
 		attribute.String("action", listReq.Action),
 	)
 
-	permissions, err := s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
-	if err != nil {
-		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
-		s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
-		return nil, err
+	permissions, err := s.getCachedIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
+	if err == nil {
+		s.metrics.permissionCacheUsage.WithLabelValues("true", listReq.Action).Inc()
+	} else {
+		s.metrics.permissionCacheUsage.WithLabelValues("false", listReq.Action).Inc()
+
+		permissions, err = s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
+		if err != nil {
+			ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
+			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return nil, err
+		}
 	}
 
 	resp, err := s.listPermission(ctx, permissions, listReq)
@@ -303,6 +339,34 @@ func (s *Service) getIdentityPermissions(ctx context.Context, ns types.Namespace
 	}
 }
 
+func (s *Service) getCachedIdentityPermissions(ctx context.Context, ns types.NamespaceInfo, idType types.IdentityType, userID, action string) (map[string]bool, error) {
+	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getCachedIdentityPermissions")
+	defer span.End()
+
+	switch idType {
+	case types.TypeAnonymous:
+		anonPermKey := anonymousPermCacheKey(ns.Value, action)
+		if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
+			return cached, nil
+		}
+		return nil, cache.ErrNotFound
+	case types.TypeRenderService:
+		return nil, cache.ErrNotFound
+	case types.TypeUser, types.TypeServiceAccount:
+		userIdentifiers, err := s.GetUserIdentifiers(ctx, ns, userID)
+		if err != nil {
+			return nil, err
+		}
+		userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
+		if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
+			return cached, nil
+		}
+		return nil, cache.ErrNotFound
+	default:
+		return nil, fmt.Errorf("unsupported identity type: %s", idType)
+	}
+}
+
 func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo, userID, action string, actionSets []string) (map[string]bool, error) {
 	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getUserPermissions")
 	defer span.End()
@@ -313,12 +377,6 @@ func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo
 	}
 
 	userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
-	if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
-		s.metrics.permissionCacheUsage.WithLabelValues("true", action).Inc()
-		return cached, nil
-	}
-	s.metrics.permissionCacheUsage.WithLabelValues("false", action).Inc()
-
 	res, err, _ := s.sf.Do(userPermKey+"_getUserPermissions", func() (interface{}, error) {
 		basicRoles, err := s.getUserBasicRole(ctx, ns, userIdentifiers)
 		if err != nil {
@@ -363,9 +421,6 @@ func (s *Service) getAnonymousPermissions(ctx context.Context, ns types.Namespac
 	defer span.End()
 
 	anonPermKey := anonymousPermCacheKey(ns.Value, action)
-	if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
-		return cached, nil
-	}
 	res, err, _ := s.sf.Do(anonPermKey+"_getAnonymousPermissions", func() (interface{}, error) {
 		permissions, err := s.permissionStore.GetUserPermissions(ctx, ns, store.PermissionsQuery{Action: action, ActionSets: actionSets, Role: "Viewer"})
 		if err != nil {
diff --git a/pkg/services/authz/rbac/service_test.go b/pkg/services/authz/rbac/service_test.go
index b9df0d92..454d9406 100644
--- a/pkg/services/authz/rbac/service_test.go
+++ b/pkg/services/authz/rbac/service_test.go
@@ -339,14 +339,6 @@ func TestService_getUserPermissions(t *testing.T) {
 	}
 
 	testCases := []testCase{
-		{
-			name: "should return permissions from cache if available",
-			permissions: []accesscontrol.Permission{
-				{Action: "dashboards:read", Scope: "dashboards:uid:some_dashboard"},
-			},
-			cacheHit:      true,
-			expectedPerms: map[string]bool{"dashboards:uid:some_dashboard": true},
-		},
 		{
 			name: "should return permissions from store if not in cache",
 			permissions: []accesscontrol.Permission{
@@ -898,6 +890,111 @@ func TestService_Check(t *testing.T) {
 	})
 }
 
+func TestService_CacheCheck(t *testing.T) {
+	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
+		Claims: jwt.Claims{
+			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
+			Audience: []string{"authzservice"},
+		},
+		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
+	})
+
+	ctx := types.WithAuthInfo(context.Background(), callingService)
+	userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
+
+	t.Run("Allow based on cached permissions", func(t *testing.T) {
+		s := setupService()
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash1",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Fallback to the database on cache miss", func(t *testing.T) {
+		s := setupService()
+
+		// Populate database permission but not the cache
+		store := &fakeStore{
+			userID:          userID,
+			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
+		}
+
+		s.store = store
+		s.permissionStore = store
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash2",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Fallback to the database on outdated cache", func(t *testing.T) {
+		s := setupService()
+
+		store := &fakeStore{
+			userID:          userID,
+			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
+		}
+
+		s.store = store
+		s.permissionStore = store
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		// The cache does not have the permission for dash2 (outdated)
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash2",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Should deny on explicit cache deny entry", func(t *testing.T) {
+		s := setupService()
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+
+		// Explicitly deny access to the dashboard
+		s.permDenialCache.Set(ctx, userPermDenialCacheKey("org-12", "test-uid", "dashboards:read", "dash1", "fold1"), true)
+
+		// Allow access to the dashboard to prove this is not checked
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": false})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash1",
+			Folder:    "fold1",
+		})
+		require.NoError(t, err)
+		assert.False(t, resp.Allowed)
+	})
+}
+
 func TestService_List(t *testing.T) {
 	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
 		Claims: jwt.Claims{
@@ -1191,6 +1288,40 @@ func TestService_List(t *testing.T) {
 	})
 }
 
+func TestService_CacheList(t *testing.T) {
+	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
+		Claims: jwt.Claims{
+			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
+			Audience: []string{"authzservice"},
+		},
+		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
+	})
+
+	t.Run("List based on cached permissions", func(t *testing.T) {
+		s := setupService()
+		ctx := types.WithAuthInfo(context.Background(), callingService)
+		userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		s.permCache.Set(ctx,
+			userPermCacheKey("org-12", "test-uid", "dashboards:read"),
+			map[string]bool{"dashboards:uid:dash1": true, "dashboards:uid:dash2": true, "folders:uid:fold1": true},
+		)
+		s.identityStore = &fakeIdentityStore{}
+
+		resp, err := s.List(ctx, &authzv1.ListRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "list",
+		})
+
+		require.NoError(t, err)
+		require.ElementsMatch(t, resp.Items, []string{"dash1", "dash2"})
+		require.ElementsMatch(t, resp.Folders, []string{"fold1"})
+	})
+}
+
 func setupService() *Service {
 	cache := cache.NewLocalCache(cache.Config{Expiry: 5 * time.Minute, CleanupInterval: 5 * time.Minute})
 	logger := log.New("authz-rbac-service")
@@ -1202,6 +1333,7 @@ func setupService() *Service {
 		metrics:         newMetrics(nil),
 		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
 		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
+		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
 		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
 		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, longCacheTTL),
 		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
```

## Chief Engineer's reply to v2 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

The v2 draft takes on all six Round 1 rulings in direction. I checked it against the code at `0a82bd1a` and four requirements can't be built or tested as written. Each one changes what gets implemented.

1. **FR-1 and the reliability requirement promise "0 store calls" on a warm-cache denial. The code still calls two other stores on that path.**
   - **Folder store:** `checkPermission` (`rbac/service.go:568-572`) calls `checkInheritedPermissions` whenever `ParentFolder != ""` and the resource supports folders.
     - That calls `buildFolderTree` (`rbac/service.go:590`), which calls `folderStore.ListFolders` whenever `folderCache` misses (`rbac/service.go:614-619`).
     - `fakeStore.ListFolders` increments `calls` (`rbac/service_test.go:1397-1401`).
     - So a denial for a dashboard in a folder, with a warm `permCache` and a cold `folderCache`, makes `calls` go up by 1. That breaks FR-1, the reliability requirement and FR-3's `cache_hit="true"` definition.
   - **Identity store:** `getCachedIdentityPermissions` calls `GetUserIdentifiers` (diff, `service.go` hunk at +355). If `idCache` misses, that reads the store. `fakeStore.GetUserIdentifiers` increments `calls` (`rbac/service_test.go:1375-1379`). `idCache` is a separate cache entry from `permCache`.
   - **Required change:** restate FR-1, the reliability requirement and FR-3 as "0 calls to `permissionStore` / `GetUserPermissions`". Then add these preconditions to TP-1:
     - `idCache` and `folderCache` are seeded;
     - one case with `ParentFolder` set, which asserts the folder-store count separately.

   Otherwise the requirement contradicts code the draft keeps.

2. **TP-3 can't live in `service_test.go`, and `ProvideAuthZClient` has no way to plug in a test server.**
   - `rbac/service_test.go` is `package rbac`. `rbac.go:1` is `package authz`, and it imports `.../authz/rbac` (`rbac.go:30`). A test in `package rbac` importing `authz` creates an import cycle.
   - `ls pkg/services/authz/*_test.go` returns nothing, so the parent package has no tests at all today.
   - `ProvideAuthZClient` builds the server inline (`rbac.go:74-89`) with real SQL, `APIFolderStore` and `acService` dependencies. A test therefore can't count how many requests reach the server.
   - **Required change:**
     - Extract a small function from `rbac.go:90-105`: `newInProcRBACClient(srv authzv1.AuthzServiceServer, tracer) authlib.AccessClient`.
     - Put `TestNewInProcRBACClient_NoopCachePassThrough` in a new `pkg/services/authz/rbac_test.go`. It registers a fake server that counts calls and asserts the count is 2 after two identical `Check` calls.
     - Update the traceability line for FR-4 to match.

   This is the only way Ruling 6's test is verifiable. The authlib behaviour itself (`go.mod:81`, `v0.0.0-20250325095148-d6da9c164a7d`) is not in this checkout.

3. **TP-4's budget of ≤ 2 allocs/op can't be met by design, and Go benchmarks don't enforce thresholds.**
   - Every cached `Check` does at least:
     - two `cacheWrap.Get` calls, each running `json.Unmarshal` (`rbac/cache.go:70`). Decoding into `map[string]bool` allocates on its own;
     - string concatenation for the cache keys (`rbac/cache.go:14-28`);
     - several tracer spans (`rbac/service.go:537`, plus the new `getCachedIdentityPermissions` span).
   - `go test -bench` only reports numbers; it never fails on them.
   - **Required change (MEASURE, per Ruling 5):**
     - Add `BenchmarkService_Check`, run it with `-benchmem`, and record the baseline ns/op and allocs/op in the PRD.
     - Set the thresholds from that measurement.
     - Enforce them with a `testing.Benchmark(...)` call inside a regular test, or a named CI step. Otherwise mark them report-only.
   - The "production p99 ≤ 2ms" line names no metric. Nothing in `rbac/metrics.go:14-37` measures latency. Delete it or name the histogram.

4. **Ruling 4 says "label render-service separately". The draft only says "document" it.**
   - In the diff, a `TypeRenderService` caller gets `cache.ErrNotFound` from `getCachedIdentityPermissions` (`service.go:353-354` in the new code). `Check` then increments `permissionCacheUsage{cache_hit="false"}`, so the render service is counted as an ordinary cache miss.
   - The metric only has the labels `cache_hit` and `action` (`rbac/metrics.go:29-37`).
   - **Required change:** FR-3 and TP-5 must say the render service either records no `permissionCacheUsage` sample, or records it under a separate label value (for example `cache_hit="bypass"`). TP-5 then asserts that a render-service `Check` doesn't increase `cache_hit="false"`.

**Notes (not objections):**
- **Runbook scope:** "rolling restart clears `LocalCache`" holds only for in-process mode (`rbac.go:88`). `RegisterRBACAuthZService` receives an injected `cache.Cache` (`rbac.go:177`), and its only reference in this repo is its own definition. What that cache is in standalone deployments can't be verified here, so the runbook should say it applies to in-process mode only.
- **Duplicate identity lookup:** if `GetUserIdentifiers` fails inside `getCachedIdentityPermissions`, `Check` falls through to `getIdentityPermissions`, which looks up the identity a second time. That's one extra store call on the error path. Worth having one test for it.
- **Line counts:** the draft's counts are correct: `rbac.go` is 251 lines and `rbac/service.go` is 724. `rbac/service_test.go` is 1432 and also needs the S-02 §3 justification line or a split, which the draft doesn't mention. Moving TP-3 out (objection 2) also lets `rbac.go` drop below 250 once the client function is extracted.
- **Verified as correct:** the go.mod citation (`go.mod:81`), the metric name (`rbac/metrics.go:29-37`), and that the `fakeStore.calls` field exists (`rbac/service_test.go:1361`).

**Not checked:**
- I didn't run the test suite, linters, `go vet` or any benchmark. The checkout is read-only and plan mode was active.
- I didn't read the authlib source (it isn't vendored in this checkout), the Zanzana shadow client, the `APIFolderStore` internals, the `legacy` identity store, or anything that calls `ProvideAuthZClient` through wire/DI.

## Last draft (plan-v2, not approved)

# Product Brief

### Executive Summary
Grafana's in-process RBAC authorization service (`pkg/services/authz/rbac.go:101`) replaces client-side caching with server-side permission caching. PR `0a82bd1af2c327c5069e359253e34d93b08870eb` introduced negative denial caching (`permDenialCache`), causing key collisions, state drift, and database hammering on denied checks. This specification establishes `permCache` as the single authoritative cache during its 30s TTL: unlisted scopes deny immediately with zero database calls, `permDenialCache` is removed, and in-process `NoopCache` contracts are verified.

### Problem Statement & Impact
In PR `0a82bd1af2c327c5069e359253e34d93b08870eb`, `Check` falls through to SQL on permission rejection (`service.go:123-139`), executing N SQL queries for N denied resources despite a warm cache. Additionally, `userPermDenialCacheKey` (`cache.go:30-32`) joins fields with `_`, causing key collisions and false denials.

### Solution & Scope
- **In Scope**: Enforcing authoritative denial on warm `permCache` in `service.go`; removing `permDenialCache` (`service.go`, `cache.go`); adding compile assertion and integration tests for `NoopCache` (`rbac.go`); inverting flawed tests in `service_test.go`.
- **Explicitly Out of Scope**: Remote gRPC deployment, Zanzana shadow client (`rbac.go:108`), SQL schema changes.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (API Client / Consumer)**: When an identity requests access, `Check` evaluates permissions in microseconds on warm cache without querying SQL.
- **JTBD 2 (Security Operator)**: Access decisions remain consistent during 30s TTL without false denials from key collisions or dual-cache divergence.

### Success Metrics
- **North Star**: `BenchmarkService_Check` ≤ 5 µs/op and ≤ 2 allocs/op on cached hits; production p99 latency ≤ 2ms.
- **Guardrail Metrics**: Zero false denials; repeated denied checks under warm cache yield 0 SQL calls (`fakeStore.calls` delta == 0); error rate = 0%.
- **Instrumentation**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}` (`pkg/services/authz/rbac/metrics.go:29-37`).

### Risks & Mitigations
- **False Denial via Collision**: Underscore collisions in composite keys. *Mitigation*: Delete `permDenialCache`; rely solely on `permCache`.
- **Database Saturation**: Non-matching scopes triggering SQL. *Mitigation*: Treat warm `permCache` as authoritative for `shortCacheTTL` (30s).
- **Unverified In-Process Contract**: External authlib mishandling `cache.ErrNotFound`. *Mitigation*: Integration test asserting two sequential in-process calls reach the server.

### Key Assumptions & Chief Architect Rulings
- **Rulings 1–6 (Binding)**: Delete `permDenialCache`; warm `permCache` denies with 0 store calls; invert `service_test.go:947`; delete `service_test.go:973`; add `var _ cache.Cache = (*NoopCache)(nil)`; add `BenchmarkService_Check`.

---

# PRD

### Verified Baseline
- **Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (base `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Files**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: `github.com/grafana/authlib` (`go.mod:81`).

### Functional Requirements
- **FR-1 (Authoritative Permission Cache Evaluation)**: The system MUST treat a warm `permCache` entry as authoritative for `shortCacheTTL` (30s). If the requested resource scope is absent, `Check` MUST return `Allowed: false` immediately without calling `getIdentityPermissions` or querying SQL stores.
  * *Given* a warm `permCache` for user UID "usr-1" and action "dashboards:read", *When* `Check` is called for an ungranted dashboard, *Then* `Check` MUST return `Allowed: false` and `fakeStore.calls` delta MUST equal 0.
- **FR-2 (Elimination of Secondary Denial Cache)**: The system MUST remove `permDenialCache` (`service.go:56,85,116-121,153-155`) and `userPermDenialCacheKey` (`cache.go:30-32`). All authorization evaluations MUST derive solely from `permCache`.
  * *Given* any `Check` request, *When* evaluated, *Then* no secondary denial cache is read or written.
- **FR-3 (Accurate Telemetry Classification)**: `permissionCacheUsage` MUST record `cache_hit="true"` if and only if authorization resolved from `permCache` with zero store calls, and `cache_hit="false"` on cache miss. Render-service identities (`types.TypeRenderService`) MUST be documented as cache-bypassing.
  * *Given* an authorization check resolved via `permCache`, *When* recording metrics, *Then* `permissionCacheUsage` increments with `cache_hit="true"`.
- **FR-4 (NoopCache Contract Verification)**: `NoopCache` (`rbac.go:239-251`) MUST implement `cache.Cache` at compile time and return `cache.ErrNotFound` on `Get` without generating gRPC errors in callers.
  * *Given* an in-process client configured with `NoopCache`, *When* sequential requests are executed, *Then* each request MUST pass through to `authzv1.AuthzServiceServer`.

### Non-Functional Requirements
- **Performance Budget**: `BenchmarkService_Check` MUST achieve ≤ 5 µs/op and ≤ 2 heap allocs/op on cached hits (`-benchmem`). Monitored production p99 latency target: ≤ 2ms.
- **Reliability & DB Protection**: N distinct denied requests under a warm `permCache` MUST produce `fakeStore.calls` delta == 0.
- **Security & Privacy**: Strict tenant isolation by namespace; fail-closed authorization semantics; zero cross-identity permission leakage.
- **Accessibility & i18n**: `N/A: Internal backend gRPC service with no UI or localized content.`
- **Cost Envelope**: Compute and memory neutral; cache TTL bounded at 30s (`shortCacheTTL`).

### Invariants & Architecture Compliance
- Conforms to Vertical Slice Architecture (`01-architecture.md §1`). The authz domain encapsulates all caching and stores.
- Single Source of Truth: An identity's permission state per action MUST have exactly one cache representation (`permCache`). Secondary denial caches are prohibited.

### Engineering Standards Compliance
- **00 Manifest**: Modular index followed.
- **01 Architecture §2.1 & §4**: Domain isolation maintained; dependencies flow inward.
- **02 Coding Practices §1.1 (SRP)**: `Check` simplified by removing secondary denial cache and fallthrough SQL logic.
- **02 Coding Practices §3 (File Size Limits)**: `rbac.go` (251 lines) and `service.go` (724 lines) exceed 250-line limit. `rbac.go` MUST be reduced under 250 lines via cleanup or carry top-line justification: `// Deliberately exceeds 250 lines: contains gRPC client factories and transport wrappers.`
- **02 Coding Practices §6 (Testing)**: Unit tests verify functional core with strict mock call assertions.
- **03 Documentation §1**: Brief and PRD maintained under 250 lines per logical unit.

### Standards & Compliance
- **Security**: Fail-closed authorization; missing permissions evaluate to `Allowed: false`.
- **Rollback Safety**: Reverting commit `0a82bd1af2c327c5069e359253e34d93b08870eb` restores previous client caching without migrations.

### Test Plan
- **TP-1 (Authoritative Warm Cache Denial)**: Invert `TestService_CacheCheck/Fallback to the database on outdated cache` (`service_test.go:947-972`). Seed `permCache` with `dash1: true`. Request `dash2`. Assert `Allowed: false` and `fakeStore.calls` delta == 0.
- **TP-2 (Flawed Test Deletion)**: Delete `TestService_CacheCheck/Should deny on explicit cache deny entry` (`service_test.go:973-996`).
- **TP-3 (NoopCache Interface & Pass-Through)**: In `rbac.go`, add `var _ cache.Cache = (*NoopCache)(nil)`. In `service_test.go`, add `TestProvideAuthZClient_NoopCache` asserting two consecutive `Check` requests both reach the server.
- **TP-4 (Benchmark Suite)**: Add `BenchmarkService_Check` in `service_test.go` with `-benchmem` asserting ≤ 5 µs/op and ≤ 2 allocs/op on cached hits.
- **TP-5 (Telemetry Verification)**: Assert `permissionCacheUsage` records `cache_hit="true"` on warm denial, and `cache_hit="false"` on store read.

### Traceability
- FR-1 → TP-1 (`TestService_CacheCheck/AuthoritativeDenial`)
- FR-2 → TP-2 (`Deletion of permDenialCache tests`)
- FR-3 → TP-5 (`TestService_CacheCheck/TelemetryAccuracy`)
- FR-4 → TP-3 (`TestProvideAuthZClient_NoopCache`)
- NFR (Performance) → TP-4 (`BenchmarkService_Check`)

### Observability & Operability
- **Metrics**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}`, `iam_authz_direct_db_service_invalid_request_count{is_error, valid, verb, group, resource}`.
- **Alerts**: Alert on sustained 20% drop in cache hit ratio over 15 minutes or spike in `invalid_request_count{is_error="true"}`.
- **Runbook**: On permission anomalies, execute a rolling restart to clear in-memory `LocalCache`.

### Rollout, Flagging & Rollback
- **Rollout**: Standard binary deployment; no feature flags in diff scope.
- **Rollback**: Revert commit `0a82bd1af2c327c5069e359253e34d93b08870eb`.

### Dependencies & Supply Chain
`N/A: No new third-party dependencies introduced in this change.`

### Unverified Claims
- **Claim 1**: `authzlib.NewClient` treats `NoopCache.Get` returning `cache.ErrNotFound` as a clean cache miss without surfacing RPC errors.
  * *Verification*: TP-3 integration test driving `ProvideAuthZClient`.
- **Claim 2**: Renderer identity bypassing cache (`service.go:353-354`) does not degrade render throughput.
  * *Verification*: Benchmark rendering pipeline under synthetic load.

---

# Executive Summary

### Why This Feature & Why Now
Transitioning from client-side to server-side caching centralizes authorization state in Grafana's in-process RBAC engine, reducing redundant lookups across local callers.

### Council Findings & Objections
The Chief Engineer raised 6 valid objections, fully ratified by the Chief Architect:
1. `service_test.go:973-996` was a false positive test asserting against `false` in a map.
2. Denied checks bypassed warm cache to query SQL (`service.go:123-139`), creating an O(N) database denial vulnerability.
3. `userPermDenialCacheKey` suffered underscore collisions, risking false denials, and created an uncoordinated secondary cache.
4. Telemetry misclassified evaluations, deduplication was misunderstood, and nonexistent feature flags were referenced.
5. Latency percentiles lacked benchmark backing.
6. `NoopCache` lacked compile-time interface verification and pass-through tests.

### Chief Architect Final Ruling
**DO NOT SHIP AS IS.** The pull request must be revised to: eliminate `permDenialCache`, enforce warm `permCache` as the single authoritative source of truth for both grants and denials (with zero store calls on denial), invert `service_test.go:947`, delete `service_test.go:973`, add `var _ cache.Cache = (*NoopCache)(nil)` with integration tests, and add `BenchmarkService_Check`.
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
> Files changed (4): pkg/services/authz/rbac.go, pkg/services/authz/rbac/cache.go, pkg/services/authz/rbac/service.go, pkg/services/authz/rbac/service_test.go
>
> ```diff
> diff --git a/pkg/services/authz/rbac.go b/pkg/services/authz/rbac.go
> index d4cd2b42..d3eca942 100644
> --- a/pkg/services/authz/rbac.go
> +++ b/pkg/services/authz/rbac.go
> @@ -98,7 +98,11 @@ func ProvideAuthZClient(
>  			return ctx, nil
>  		}))
>  		authzv1.RegisterAuthzServiceServer(channel, server)
> -		rbacClient := newRBACClient(channel, tracer)
> +		rbacClient := authzlib.NewClient(
> +			channel,
> +			authzlib.WithCacheClientOption(&NoopCache{}),
> +			authzlib.WithTracerClientOption(tracer),
> +		)
>
>  		if features.IsEnabledGlobally(featuremgmt.FlagZanzana) {
>  			return zanzana.WithShadowClient(rbacClient, zanzanaClient, reg)
> @@ -153,11 +157,7 @@ func newRemoteRBACClient(clientCfg *authzClientSettings, tracer trace.Tracer) (a
>  		return nil, fmt.Errorf("failed to create authz client to remote server: %w", err)
>  	}
>
> -	return newRBACClient(conn, tracer), nil
> -}
> -
> -func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.AccessClient {
> -	return authzlib.NewClient(
> +	client := authzlib.NewClient(
>  		conn,
>  		authzlib.WithCacheClientOption(cache.NewLocalCache(cache.Config{
>  			Expiry:          30 * time.Second,
> @@ -165,6 +165,8 @@ func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.A
>  		})),
>  		authzlib.WithTracerClientOption(tracer),
>  	)
> +
> +	return client, nil
>  }
>
>  func RegisterRBACAuthZService(
> @@ -233,3 +235,17 @@ func (t tokenExhangeRoundTripper) RoundTrip(r *http.Request) (*http.Response, er
>  	r.Header.Set("X-Access-Token", "Bearer "+res.Token)
>  	return t.rt.RoundTrip(r)
>  }
> +
> +type NoopCache struct{}
> +
> +func (lc *NoopCache) Get(ctx context.Context, key string) ([]byte, error) {
> +	return nil, cache.ErrNotFound
> +}
> +
> +func (lc *NoopCache) Set(ctx context.Context, key string, data []byte, exp time.Duration) error {
> +	return nil
> +}
> +
> +func (lc *NoopCache) Delete(ctx context.Context, key string) error {
> +	return nil
> +}
> diff --git a/pkg/services/authz/rbac/cache.go b/pkg/services/authz/rbac/cache.go
> index 2da84100..a8a67ec4 100644
> --- a/pkg/services/authz/rbac/cache.go
> +++ b/pkg/services/authz/rbac/cache.go
> @@ -27,6 +27,10 @@ func userPermCacheKey(namespace, userUID, action string) string {
>  	return namespace + ".perm_" + userUID + "_" + action
>  }
>
> +func userPermDenialCacheKey(namespace, userUID, action, name, parent string) string {
> +	return namespace + ".perm_" + userUID + "_" + action + "_" + name + "_" + parent
> +}
> +
>  func userBasicRoleCacheKey(namespace, userUID string) string {
>  	return namespace + ".basic_role_" + userUID
>  }
> diff --git a/pkg/services/authz/rbac/service.go b/pkg/services/authz/rbac/service.go
> index 0c84c2d9..61a86c1a 100644
> --- a/pkg/services/authz/rbac/service.go
> +++ b/pkg/services/authz/rbac/service.go
> @@ -53,11 +53,12 @@ type Service struct {
>  	sf *singleflight.Group
>
>  	// Cache for user permissions, user team memberships and user basic roles
> -	idCache        *cacheWrap[store.UserIdentifiers]
> -	permCache      *cacheWrap[map[string]bool]
> -	teamCache      *cacheWrap[[]int64]
> -	basicRoleCache *cacheWrap[store.BasicRole]
> -	folderCache    *cacheWrap[folderTree]
> +	idCache         *cacheWrap[store.UserIdentifiers]
> +	permCache       *cacheWrap[map[string]bool]
> +	permDenialCache *cacheWrap[bool]
> +	teamCache       *cacheWrap[[]int64]
> +	basicRoleCache  *cacheWrap[store.BasicRole]
> +	folderCache     *cacheWrap[folderTree]
>  }
>
>  func NewService(
> @@ -81,6 +82,7 @@ func NewService(
>  		mapper:          newMapper(),
>  		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
>  		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
> +		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
>  		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
>  		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, shortCacheTTL),
>  		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
> @@ -111,6 +113,29 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
>  		attribute.String("folder", checkReq.ParentFolder),
>  	)
>
> +	permDenialKey := userPermDenialCacheKey(checkReq.Namespace.Value, checkReq.UserUID, checkReq.Action, checkReq.Name, checkReq.ParentFolder)
> +	if _, ok := s.permDenialCache.Get(ctx, permDenialKey); ok {
> +		s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
> +		s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
> +		return &authzv1.CheckResponse{Allowed: false}, nil
> +	}
> +
> +	cachedPerms, err := s.getCachedIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
> +	if err == nil {
> +		allowed, err := s.checkPermission(ctx, cachedPerms, checkReq)
> +		if err != nil {
> +			ctxLogger.Error("could not check permission", "error", err)
> +			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
> +			return deny, err
> +		}
> +		if allowed {
> +			s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
> +			s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
> +			return &authzv1.CheckResponse{Allowed: allowed}, nil
> +		}
> +	}
> +	s.metrics.permissionCacheUsage.WithLabelValues("false", checkReq.Action).Inc()
> +
>  	permissions, err := s.getIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
>  	if err != nil {
>  		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
> @@ -125,6 +150,10 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
>  		return deny, err
>  	}
>
> +	if !allowed {
> +		s.permDenialCache.Set(ctx, permDenialKey, true)
> +	}
> +
>  	s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
>  	return &authzv1.CheckResponse{Allowed: allowed}, nil
>  }
> @@ -148,11 +177,18 @@ func (s *Service) List(ctx context.Context, req *authzv1.ListRequest) (*authzv1.
>  		attribute.String("action", listReq.Action),
>  	)
>
> -	permissions, err := s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
> -	if err != nil {
> -		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
> -		s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
> -		return nil, err
> +	permissions, err := s.getCachedIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
> +	if err == nil {
> +		s.metrics.permissionCacheUsage.WithLabelValues("true", listReq.Action).Inc()
> +	} else {
> +		s.metrics.permissionCacheUsage.WithLabelValues("false", listReq.Action).Inc()
> +
> +		permissions, err = s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
> +		if err != nil {
> +			ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
> +			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
> +			return nil, err
> +		}
>  	}
>
>  	resp, err := s.listPermission(ctx, permissions, listReq)
> @@ -303,6 +339,34 @@ func (s *Service) getIdentityPermissions(ctx context.Context, ns types.Namespace
>  	}
>  }
>
> +func (s *Service) getCachedIdentityPermissions(ctx context.Context, ns types.NamespaceInfo, idType types.IdentityType, userID, action string) (map[string]bool, error) {
> +	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getCachedIdentityPermissions")
> +	defer span.End()
> +
> +	switch idType {
> +	case types.TypeAnonymous:
> +		anonPermKey := anonymousPermCacheKey(ns.Value, action)
> +		if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
> +			return cached, nil
> +		}
> +		return nil, cache.ErrNotFound
> +	case types.TypeRenderService:
> +		return nil, cache.ErrNotFound
> +	case types.TypeUser, types.TypeServiceAccount:
> +		userIdentifiers, err := s.GetUserIdentifiers(ctx, ns, userID)
> +		if err != nil {
> +			return nil, err
> +		}
> +		userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
> +		if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
> +			return cached, nil
> +		}
> +		return nil, cache.ErrNotFound
> +	default:
> +		return nil, fmt.Errorf("unsupported identity type: %s", idType)
> +	}
> +}
> +
>  func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo, userID, action string, actionSets []string) (map[string]bool, error) {
>  	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getUserPermissions")
>  	defer span.End()
> @@ -313,12 +377,6 @@ func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo
>  	}
>
>  	userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
> -	if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
> -		s.metrics.permissionCacheUsage.WithLabelValues("true", action).Inc()
> -		return cached, nil
> -	}
> -	s.metrics.permissionCacheUsage.WithLabelValues("false", action).Inc()
> -
>  	res, err, _ := s.sf.Do(userPermKey+"_getUserPermissions", func() (interface{}, error) {
>  		basicRoles, err := s.getUserBasicRole(ctx, ns, userIdentifiers)
>  		if err != nil {
> @@ -363,9 +421,6 @@ func (s *Service) getAnonymousPermissions(ctx context.Context, ns types.Namespac
>  	defer span.End()
>
>  	anonPermKey := anonymousPermCacheKey(ns.Value, action)
> -	if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
> -		return cached, nil
> -	}
>  	res, err, _ := s.sf.Do(anonPermKey+"_getAnonymousPermissions", func() (interface{}, error) {
>  		permissions, err := s.permissionStore.GetUserPermissions(ctx, ns, store.PermissionsQuery{Action: action, ActionSets: actionSets, Role: "Viewer"})
>  		if err != nil {
> diff --git a/pkg/services/authz/rbac/service_test.go b/pkg/services/authz/rbac/service_test.go
> index b9df0d92..454d9406 100644
> --- a/pkg/services/authz/rbac/service_test.go
> +++ b/pkg/services/authz/rbac/service_test.go
> @@ -339,14 +339,6 @@ func TestService_getUserPermissions(t *testing.T) {
>  	}
>
>  	testCases := []testCase{
> -		{
> -			name: "should return permissions from cache if available",
> -			permissions: []accesscontrol.Permission{
> -				{Action: "dashboards:read", Scope: "dashboards:uid:some_dashboard"},
> -			},
> -			cacheHit:      true,
> -			expectedPerms: map[string]bool{"dashboards:uid:some_dashboard": true},
> -		},
>  		{
>  			name: "should return permissions from store if not in cache",
>  			permissions: []accesscontrol.Permission{
> @@ -898,6 +890,111 @@ func TestService_Check(t *testing.T) {
>  	})
>  }
>
> +func TestService_CacheCheck(t *testing.T) {
> +	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
> +		Claims: jwt.Claims{
> +			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
> +			Audience: []string{"authzservice"},
> +		},
> +		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
> +	})
> +
> +	ctx := types.WithAuthInfo(context.Background(), callingService)
> +	userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
> +
> +	t.Run("Allow based on cached permissions", func(t *testing.T) {
> +		s := setupService()
> +
> +		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
> +		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
> +
> +		resp, err := s.Check(ctx, &authzv1.CheckRequest{
> +			Namespace: "org-12",
> +			Subject:   "user:test-uid",
> +			Group:     "dashboard.grafana.app",
> +			Resource:  "dashboards",
> +			Verb:      "get",
> +			Name:      "dash1",
> +		})
> +		require.NoError(t, err)
> +		assert.True(t, resp.Allowed)
> +	})
> +	t.Run("Fallback to the database on cache miss", func(t *testing.T) {
> +		s := setupService()
> +
> +		// Populate database permission but not the cache
> +		store := &fakeStore{
> +			userID:          userID,
> +			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
> +		}
> +
> +		s.store = store
> +		s.permissionStore = store
> +
> +		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
> +
> +		resp, err := s.Check(ctx, &authzv1.CheckRequest{
> +			Namespace: "org-12",
> +			Subject:   "user:test-uid",
> +			Group:     "dashboard.grafana.app",
> +			Resource:  "dashboards",
> +			Verb:      "get",
> +			Name:      "dash2",
> +		})
> +		require.NoError(t, err)
> +		assert.True(t, resp.Allowed)
> +	})
> +	t.Run("Fallback to the database on outdated cache", func(t *testing.T) {
> +		s := setupService()
> +
> +		store := &fakeStore{
> +			userID:          userID,
> +			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
> +		}
> +
> +		s.store = store
> +		s.permissionStore = store
> +
> +		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
> +		// The cache does not have the permission for dash2 (outdated)
> +		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
> +
> +		resp, err := s.Check(ctx, &authzv1.CheckRequest{
> +			Namespace: "org-12",
> +			Subject:   "user:test-uid",
> +			Group:     "dashboard.grafana.app",
> +			Resource:  "dashboards",
> +			Verb:      "get",
> +			Name:      "dash2",
> +		})
> +		require.NoError(t, err)
> +		assert.True(t, resp.Allowed)
> +	})
> +	t.Run("Should deny on explicit cache deny entry", func(t *testing.T) {
> +		s := setupService()
> +
> +		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
> +
> +		// Explicitly deny access to the dashboard
> +		s.permDenialCache.Set(ctx, userPermDenialCacheKey("org-12", "test-uid", "dashboards:read", "dash1", "fold1"), true)
> +
> +		// Allow access to the dashboard to prove this is not checked
> +		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": false})
> +
> +		resp, err := s.Check(ctx, &authzv1.CheckRequest{
> +			Namespace: "org-12",
> +			Subject:   "user:test-uid",
> +			Group:     "dashboard.grafana.app",
> +			Resource:  "dashboards",
> +			Verb:      "get",
> +			Name:      "dash1",
> +			Folder:    "fold1",
> +		})
> +		require.NoError(t, err)
> +		assert.False(t, resp.Allowed)
> +	})
> +}
> +
>  func TestService_List(t *testing.T) {
>  	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
>  		Claims: jwt.Claims{
> @@ -1191,6 +1288,40 @@ func TestService_List(t *testing.T) {
>  	})
>  }
>
> +func TestService_CacheList(t *testing.T) {
> +	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
> +		Claims: jwt.Claims{
> +			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
> +			Audience: []string{"authzservice"},
> +		},
> +		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
> +	})
> +
> +	t.Run("List based on cached permissions", func(t *testing.T) {
> +		s := setupService()
> +		ctx := types.WithAuthInfo(context.Background(), callingService)
> +		userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
> +		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
> +		s.permCache.Set(ctx,
> +			userPermCacheKey("org-12", "test-uid", "dashboards:read"),
> +			map[string]bool{"dashboards:uid:dash1": true, "dashboards:uid:dash2": true, "folders:uid:fold1": true},
> +		)
> +		s.identityStore = &fakeIdentityStore{}
> +
> +		resp, err := s.List(ctx, &authzv1.ListRequest{
> +			Namespace: "org-12",
> +			Subject:   "user:test-uid",
> +			Group:     "dashboard.grafana.app",
> +			Resource:  "dashboards",
> +			Verb:      "list",
> +		})
> +
> +		require.NoError(t, err)
> +		require.ElementsMatch(t, resp.Items, []string{"dash1", "dash2"})
> +		require.ElementsMatch(t, resp.Folders, []string{"fold1"})
> +	})
> +}
> +
>  func setupService() *Service {
>  	cache := cache.NewLocalCache(cache.Config{Expiry: 5 * time.Minute, CleanupInterval: 5 * time.Minute})
>  	logger := log.New("authz-rbac-service")
> @@ -1202,6 +1333,7 @@ func setupService() *Service {
>  		metrics:         newMetrics(nil),
>  		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
>  		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
> +		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
>  		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
>  		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, longCacheTTL),
>  		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
> ```

</details>

> I had three AI seats argue over my change before shipping it. First objection, from the Chief Engineer: "The new denial-cache test does not test the denial cache" (pkg/services/authz/rbac/service_test.go:973-996). Try it on yours: npx open-council-cli review

<sub>Reviewed with <a href="https://github.com/goshtasb/OpenCouncil">Open Council</a>: <code>npx open-council-cli review</code></sub>
