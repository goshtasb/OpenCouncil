VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked against commit `c348caf`**
- Baseline: `npm test` gives 3 pass and 0 fail on Node v26.10.0. `src/usage.js` has 10 lines and `test/usage.test.js` has 13 lines, as the draft says.
- Test 4's claims about the naive DST approach are correct. Subtracting 24-hour steps really does produce `['2026-10-31','2026-11-01','2026-11-01']` at fall-back and `['2026-03-06','2026-03-07','2026-03-09']` at spring-forward in `America/New_York`. I reproduced both with `localDay` from `src/time.js:6-13`.
- The ±14h buffer in FR-5.2 covers every local day from UTC−12 to UTC+14. Test 10's expected bounds for `Asia/Kolkata` match the FR-5.2 formula.
- Test 5's and Test 11's expected values are right. I checked them against `accountTimeZone` (`src/accounts.js:12-15`) and `dailyTotals` (`src/billing.js:20-28`). Jan 4 = 20¢, Jan 5 = 40¢, Jan 6 = 10¢, which equals `units × PRICE_PER_UNIT_CENTS` (`src/billing.js:5`).
- An account with `timezone: 'Mars/Base'` makes `localDay` throw `RangeError` (FR-3.3).
- `t.mock.timers.enable({ apis: ['Date'], now })` mocks `Date.now()` on Node v26 and promises still settle. Test 7's default-clock cases can be built as written.
- FR-6 matches Rulings R1 and R2. There is no import cycle: `usage → billing → time/accounts`.

**Objections**

1. **FR-2.4 accepts `now` values that break FR-4 and NFR-4.** FR-2.4 only checks that `now` is a finite number. I checked three cases:
   - `now = 1e20` passes that check, but `localDay` then throws `RangeError: Invalid time value` (`src/time.js:12`). That is not the `TypeError` FR-2.4 promises, and the Error Taxonomy doesn't list it.
   - For a timestamp in year 68 AD, `localDay` returns `'68-06-15'` (the `en-CA` formatter does not pad the year). FR-4.3's `Date.UTC(68, 5, 15)` then reads 68 as 1968, so the calendar comes out wrong. A BCE timestamp gives `'11-06-15'`. Both break NFR-4's ISO 8601 rule.
   - **Required change:** FR-2.4 should also reject `now < 0` or `now > Date.UTC(9999, 11, 30)` with the same `TypeError('now must be a finite timestamp in ms')`, or a named `RangeError` added to the Error Taxonomy. Add Test 7 cases for `-1`, `1e20` and `8.64e15`. Since the window spans at most 366 days back from `now`, a lower bound of 0 (1970) keeps every generated day in 4-digit years.

2. **Test 6b leaves out `metric` and `accountId`, so its expected result is wrong under Ruling R2.** None of its four events has a `metric`, and `BILLABLE_METRICS.has(undefined) === false` (verified). FR-6.1 would drop all four events, so a correct implementation returns `units: 0`, not the expected `10`. The test would fail, or someone would "fix" it by weakening the allowlist. The store also filters on `u.accountId === accountId` (`src/store.js:18`), so events without `accountId` are never returned.
   - **Required change:** give every Test 6b event `accountId` and `metric: 'api_calls'`, and state the account id (e.g. `{ id: 'a1', timezone: 'Asia/Kolkata' }`).

3. **Test 10's way of waiting is not defined.** "Allow microtasks to execute prior to resolving the deferred promises" doesn't say how many ticks to wait. `dailyUsage` must first `await store.getAccount` (FR-3.1), so a hand-counted chain of `await Promise.resolve()` depends on how the code is written. Too few ticks would wrongly fail a correct `Promise.all` implementation.
   - **Required change:** specify `await new Promise(setImmediate)` before the "both entered" assertion. Crossing that event-loop boundary runs every pending microtask, and it is not a sleep. Then resolve both deferred promises and `await` the result.

**Not checked:**
- How the production store behaves (same-millisecond events, atomicity of rollup deletion, timeouts). It is outside this repo, and Ruling R1 already covers the overlap.
- Line counts for the future `src/usage.js` and `test/usage.test.js`. The draft's ~85 and ~220 lines are estimates. Splitting the new tests into their own file should be considered if they go past 250 lines (02 Coding Practices §3).
- Whether `node:test` mock timers behave the same on Node versions older than 26.10.0. `package.json` doesn't pin a Node version.
- Any lint or format rules. None are configured in `package.json:5`.
- The ADR file name (`0001-…`) against S-03 §4's `ADR-001` numbering. The title follows the standard and the file name is cosmetic.