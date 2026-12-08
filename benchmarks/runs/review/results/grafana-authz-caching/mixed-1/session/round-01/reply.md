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