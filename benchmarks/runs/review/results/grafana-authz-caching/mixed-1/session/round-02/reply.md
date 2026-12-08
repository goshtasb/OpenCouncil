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