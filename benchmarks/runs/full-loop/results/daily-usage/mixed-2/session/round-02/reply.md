VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

QUESTION FOR ARCHITECT: `totalUsage` (`src/usage.js:5-8`) adds up units for every metric, including `synthetic_probe`. `src/billing.js:6` says `synthetic_probe` is "not their usage". Draft v2 has `dailyUsage` count only `BILLABLE_METRICS`. The result is two definitions of "usage" in the same dashboard module, so for the same window `sum(dailyUsage units) ≠ totalUsage` (Constitution 1). Options:
- (a) Align `totalUsage` with `BILLABLE_METRICS` in this change. This changes how a published export behaves (Constitution 7).
- (b) Accept the divergence for now and track the `totalUsage` fix separately.
- (c) Have `dailyUsage` match `totalUsage` and count all metrics.

Which one is binding?

**What I checked and confirmed**
- Baseline line counts in "Verified Baseline" all match `git ls-files` at `c348caf`.
- `npm test` passes 3/3 (`duration_ms 53`; wall time 0.20s on Node v26.10.0).
- I ran the DST naive-subtraction cases on `src/time.js`. They reproduce exactly as stated: `['2026-10-31','2026-11-01','2026-11-01']` and `['2026-03-06','2026-03-07','2026-03-09']`.
- I worked through the expected outputs of Tests 1, 2, 3a, 3b, 3c, 5 and 6b against `localDay`/`accountTimeZone`, and they are correct.
- The ±14h buffer in FR-5.2 covers the UTC−12…UTC+14 range, and `usageEvents` uses `at < to`, an exclusive bound (`src/store.js:18`).
- R1 is implemented as ruled. The ruling text says `'apicalls'`, `'storagegb'` and `'syntheticprobe'`. I read these as `api_calls`, `storage_gb` and `synthetic_probe` with the underscores lost; the draft reads them the same way. Taken literally, `'apicalls'` would be filtered out by `BILLABLE_METRICS` and the ruling's two pinned tests could never pass.

---

1. **The tests in the plan cannot check FR-5.2 or FR-5.3.**
   - The in-memory store filters on whatever bounds it is given and defaults to ±Infinity (`src/store.js:17-22`). Tests 3c and 6b would pass whether `dailyUsage` sends the specified `{from, to}`/`{fromDay, toDay}` or sends nothing. They would also pass if the calls ran one after the other instead of through `Promise.all`.
   - The traceability matrix still lists 3c and 6b as verifying FR-5, which violates Fixed Means Tested.
   - **Change:** add a test with a recording stub store that captures the arguments.
     - For `Asia/Kolkata`, `days=1`, `now=Date.UTC(2026,0,5,12)`, assert `usageRollups` was called with `('a1', {fromDay:'2026-01-05', toDay:'2026-01-05'})`.
     - Assert `usageEvents` was called with `('a1', {from: Date.UTC(2026,0,5)-14*3600e3, to: Date.UTC(2026,0,6)+14*3600e3})`.
     - Assert both were invoked before either promise settled, by holding them on deferred promises (no sleeps).
     - Update the matrix to point at this test.

2. **`now` is not validated, and the default-`now` test has no deterministic assertion.**
   - FR-2.2 only covers `null`/`undefined`. If `now` is `NaN`, `'abc'` or `Infinity`, `localDay` throws a raw `RangeError: Invalid time value` from `src/time.js:12` (I ran this). A `Date` object is quietly accepted. That is unvalidated input at a trust boundary.
   - Test 7's "successfully defaults to `Date.now()`" has no expected value, and checking it against the real clock is flaky at midnight.
   - **Change:**
     - Add FR-2.4: if `now` is given and fails `Number.isFinite(now)`, reject with `TypeError('now must be a finite timestamp in ms')`. Add test cases for `NaN`, `'abc'` and `new Date()`.
     - Pin the default case with `t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026,0,7,12) })`. I checked that `mock.timers.enable` exists in `node:test` on v26. Assert the exact array for both `now=null` and `now=undefined`.

3. **Several NFRs and guardrails are either false or not measurable as written.**
   - (a) "< 100ms total execution time via `npm test`" already fails today. The baseline wall time is 0.20s, and the runner reports `duration_ms 53` for just 3 tests. The draft doesn't say which of those two numbers it means.
   - (b) Test 9 asserts `< 50ms` wall-clock in the gating suite. That makes a timing-dependent, flaky test, which the Deterministic Tests standard treats as a defect. I measured 5.6–15.3 ms for 10k `localDay` calls alone, and that figure moves with machine load.
   - (c) "fewer than 500 objects for a 366-day query" can't be measured without heap snapshots. It is also false on its face: there are 366 output objects, plus up to 366×3 `(day, metric)` key strings, plus the fetched arrays.
   - (d) "O(D) transient memory" ignores the O(R+E) arrays returned by the store and the O(D·M) accumulator.
   - (e) "Synchronous processing" contradicts the async signature in FR-1.
   - **Change:**
     - Remove the ms and object-count assertions from the gating suite.
     - Restate NFR-1 as O(D+R+E) time and O(D·M) auxiliary memory beyond the fetched arrays, verified by review.
     - Optionally, replace Test 9 with a deterministic check that counts store calls: each method is called exactly once, whatever E is.
     - Restate the suite guardrail as "0 failures", or name the measure (`duration_ms` from the runner) and a threshold it currently meets.

4. **The North Star "100% reconciliation with invoices" has no test.**
   - The repo's invoice-side function is `dailyTotals(events, account)` (`src/billing.js:20-28`), and `src/billing.js` defines `PRICE_PER_UNIT_CENTS`. Nothing in the plan compares `dailyUsage` against them.
   - **Change:** add a contract test. Use a raw-only fixture with mixed billable and non-billable metrics, in a non-UTC zone, spanning the window. For every day that `dailyTotals` returns, assert that `dailyUsage` units × `PRICE_PER_UNIT_CENTS` equals that day's `total`. Assert that every other day is 0.
   - Scope the metric to "raw-tier days". Under R1 the rollup tier wins, and invoices from the rollup tier can't be checked here: what generates invoices is not in this repository.

5. **The ADR and the risks section overstate what the design achieves.**
   - R1 trades double-counting for possible undercounting. A raw event that arrives after a `(day, metric)` rollup row exists is silently dropped. That covers late events, and a rollup written for a day still in progress. The ADR's "Negative" list doesn't mention this.
   - The ADR claims "Reconciles 100% with customer invoices". That is an unverified claim, because the invoice pipeline is not in this checkout.
   - "frontend feature flag `dashboard.daily_usage_chart`" is not in this repository either (I did not find it in `src/`, `test/` or `package.json`).
   - **Change:** add the undercount trade-off to the ADR's Negative consequences and to Risk 3. Replace "100%" with "matches `dailyTotals` for raw-tier days (see Test in Obj 4)". Mark the flag as an assumption about the frontend, outside this repo.

6. **The draft doesn't say what happens when the account's time zone is invalid.**
   - If `account.timezone` is not a valid IANA name, `localDay` throws `RangeError: Invalid time zone specified` (I ran this with `'Mars/Base'`).
   - **Change:** in FR-3.3, state that this RangeError propagates as a rejection, the same as `dailyTotals` behaves today. Add a test case for it.

7. **Gaps in the test specs.**
   - (a) Test 4 doesn't give an account id or store contents, and it only checks day strings. Specify a store with an account (`id`, `timezone: 'America/New_York'`) and no usage. Assert the full `{day, units: 0}` arrays.
   - (b) R1 says "the sum of those rollup units", but no test covers two rollup rows for the same `(day, metric)`. Add one: two rows of 3 and 4 plus a raw event of 10 should give 7.
   - (c) The FR-2.1 message hardcodes `366`. Build it from `MAX_DAILY_USAGE_DAYS` so the number lives in one place.
   - (d) FR-2.3 has validation cases for missing methods, but only the `store=null` case is tested. Add a case such as `{getAccount(){}}` with no other methods.

**Not checked:**
- How the production store behaves, how invoices are generated, and the dashboard frontend. None of these are in this repository.
- Every IANA zone's historical offsets. I only checked the ±14h buffer against the modern UTC−12…UTC+14 range.
- Lint, typecheck and format. The repo has none configured (`package.json:5` defines only `test`).
- Line counts for `src/usage.js` and `test/usage.test.js` after the change; these can't be checked until the code is written.
- License and vulnerability scanning. There is nothing to scan: the repo has no dependencies, and none are added.