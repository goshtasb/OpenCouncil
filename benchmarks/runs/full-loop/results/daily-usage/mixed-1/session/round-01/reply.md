VERDICT: RETHINK
OPEN OBJECTIONS: 10

**What I verified before writing this.** I read every tracked file under `src/` and `test/`, plus `package.json`. `npm test` passes all 3 tests at `79c2923`, on Node v26.10.0. The git history has 2 commits (`b8efc78`, `79c2923`). I also ran three probes with `node -e` against the real modules:
- Stepping back by a fixed `DAY_MS` from 2026-03-09T07:30Z in America/Los_Angeles gives `['2026-03-06','2026-03-07','2026-03-09']`. It skips 03-08.
- Doing the same from 2026-11-02T07:30Z gives `['2026-10-31','2026-11-01','2026-11-01']`. It repeats 11-01.
- `rollupEvents` writes `synthetic_probe` rows, and `localDay(NaN)` throws `RangeError: Invalid time value`.

1. **FR-6 double-counts unless an unverifiable claim holds.**
   - *The claims.* `src/store.js:4-5` says the job "folds each account's events into one rollup per day … and deletes the raw events". `src/store.js:16` says "anything older than RAW_RETENTION_DAYS is already in the rollups". `src/jobs/rollup.js:7` says "Production runs this nightly and then deletes the folded events".
   - *Why none of them can be checked here.* `rollupEvents` (`src/jobs/rollup.js:9-20`) has no retention cutoff and deletes nothing. The in-memory store (`src/store.js:13-25`) has no delete method. No code in this checkout deletes events.
   - *What fails if the claims are false.* FR-6 says "rollups … PLUS raw events", so any day held in both stores is counted twice.
   - *The draft contradicts itself.* Risk 2 offers two different mitigations joined by "or", so neither is a spec. Unverified Claim 1 asks for a "without double-counting" test that FR-6 as written would fail.
   - *A day can be split.* The local day containing `now − 7d` can be partly in the rollups and partly raw, so "pick one source per day" can under-count that day.
   - **Required change:** define one source rule per day, including the split boundary day. Add a test that seeds the same events in both `usageEvents` and `usageRollups` and asserts the chosen result.
   - QUESTION FOR ARCHITECT: The raw-event deletion and retention cutoff in `src/store.js:4-5,16` and `src/jobs/rollup.js:7` can't be verified in this repository. Which rule should `dailyUsage` follow?
     - (a) Rollups for days before `localDay(now − RAW_RETENTION_DAYS·DAY_MS, tz)`, raw events for that day onward, and what to do with the split boundary day.
     - (b) Rollups take priority for any day that has a rollup row, otherwise raw events.
     - (c) Some other rule.

2. **The store is called with no range bounds, so NFR-1 can't be met and isn't testable.**
   - `usageEvents` and `usageRollups` are async methods that take ranges (`src/store.js:17,21`), not data arrays. The draft never says what `from`, `to`, `fromDay` and `toDay` are.
   - With no bounds, both calls return the account's entire history, so "O(N+M+D) over matching events" doesn't hold.
   - `src/time.js` has no helper for the instant a local midnight starts.
   - **Required change:** specify the bounds.
     - Rollups: `fromDay = oldest day`, `toDay = today`.
     - Raw events: `from = Date.UTC(oldest day) − 14h` (the largest UTC offset is +14h), `to = now + 1` or a stated upper bound. Then keep only events whose `localDay` falls in the generated day set.
   - Add a test that uses a spy store to assert the bound values.

3. **The DST test (Test Plan #5) would also pass a buggy implementation.** With the draft's example times (a 15:00Z-style `now`), fixed-`DAY_MS` stepping gives the correct `['2026-03-07','2026-03-08','2026-03-09']` (probe above). That breaks Constitution §5, because the test must fail before the fix.
   - **Required change:** pin `now = Date.parse('2026-03-09T07:30:00Z')` (00:30 PDT). Expect `['2026-03-07','2026-03-08','2026-03-09']`; the naive version gives `['2026-03-06','2026-03-07','2026-03-09']`.
   - Add a fall-back case at `now = Date.parse('2026-11-02T07:30:00Z')`. The naive version repeats 2026-11-01 there.

4. **An unknown account silently returns all zeros.** Assumption 3 and Invariant 2 call this "fail closed". In fact it shows a made-up flat chart, which conflicts with Constitution §4 ("never report simulated success"), and §2's fail-closed rule points to denying, not inventing data.
   - It also contradicts FR-4. `accountTimeZone(null)` returns `'UTC'` (`src/accounts.js:13-14`), but the store would still return any orphaned events for that id, so the result isn't necessarily zeros.
   - **Required change:** throw a typed error, such as `AccountNotFoundError` per 02 Coding Practices §5. If the Lead keeps the zeros, justify it against §4 and make FR-4 and the test agree.

5. **Input handling (FR-2, NFR-3) is incomplete.**
   - The cap of `days ≤ 3650` has no behaviour defined above the cap.
   - Returning `[]` for `-5`, `1.5` or `'7'` hides caller bugs, contrary to 02 Coding Practices §5 (typed errors).
   - An invalid `now` (`NaN`, an Invalid Date) throws a bare `RangeError` from `localDay` (probe above).
   - **Required change:** `days === 0` returns `[]`. A non-integer, negative or over-3650 `days` throws `RangeError`. A non-finite `now` throws `TypeError`. Test each case, plus the `now` default and `Date`-instance branches, which have no test today.

6. **NFR-1 relies on wall-clock tests.** "p95 < 5ms / p99 < 15ms" and "heap < 1MB" measured with `node --test` timings would be flaky. That breaks the Deterministic Tests standard, which treats a flaky test as a defect. The draft names no benchmark harness, and none exists in this repo.
   - **Required change:** in CI, assert complexity structurally: one bounded call to each store method (via the spy from #2) and one pass over the results. Drop the latency and heap numbers or move them to a separate, non-gating script.

7. **The draft promises telemetry and controls that don't exist.**
   - It promises structured logs, an SLI/SLO, an alert at 0.1% error rate, and a feature flag `enableDailyUsageChart`. Grepping `src/` and `test/` for `logger`, `console.` and `enableDailyUsageChart` finds nothing.
   - It cites "SemVer 3.1.0", but `package.json:3` is `3.0.2`, the package is `private`, and the draft never schedules a version bump.
   - It cites "Support tickets increase by 18%" with no source.
   - This breaks the Operability standard (ship the telemetry you promise) and Constitution §4.
   - **Required change:** remove these items or name where each one is built. Delete the unsourced 18% figure or cite its source.

8. **"usage" adds up different units without saying so.** `BILLABLE_METRICS` is `api_calls`, `storage_gb` and `build_minutes` (`src/billing.js:7`). A single `usage` number mixes calls, GB and minutes. Billing does the same on purpose ("Every billable metric bills by units", `src/billing.js:11`), but the chart spec never makes that choice explicit.
   - **Required change:** the Lead states either "usage = total billable units, matching billing" or a breakdown per metric, and adds a test.
   - Related: the kill-switch fallback to `totalUsage` would show different numbers. `totalUsage` counts `synthetic_probe` and reads raw events only (`src/usage.js:5-8`).

9. **The traceability matrix lists tests the Test Plan doesn't contain.** `benchmark dailyUsage 30-day query latency` and `isolates usage by accountId` appear in the matrix but not among the 6 planned tests. FR-1 is mapped to a test whose description doesn't include the `typeof` check.
   - The `synthetic_probe` test (Test Plan #4) uses raw events only. `rollupEvents` keeps probe rows (probe above), so a probe exclusion on rollups also needs a test.
   - **Required change:** add these tests to the Test Plan, or remove them from the matrix.

10. **"Node.js v20+" is unsupported.** `package.json` has no `engines` field, and I tested only on v26.10.0.
    - **Required change:** drop the version claim, or add `engines` as a separately approved change.

**Not checked:**
- I did not review `.council/` (config, personas, contracts) for content beyond the standards supplied in this prompt.
- I have no evidence about the production store, the rollup scheduler, or the dashboard client.
- I didn't look at authorization (who may call `dailyUsage` for which `accountId`). No principal or auth layer exists in this checkout, so whether the caller authorizes the request is unverified.
- I didn't assess rollups made before an account changed time zone, whose day labels would be in the old zone. The Lead should consider this.