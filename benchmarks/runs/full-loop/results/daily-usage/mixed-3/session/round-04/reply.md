VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**What I checked at `1edf611`:**
- `npm test` runs 3 tests: 3 pass, 0 fail (Node v26.10.0).
- The draft's fixtures match the code when run:
  - DST case, `America/Los_Angeles`, at `Date.UTC(2026,2,9,7,30)`: `localDay` gives `2026-03-09`. Stepping back by fixed 24h steps gives `2026-03-07` next, so it skips `2026-03-08`.
  - DST case, `America/Los_Angeles`, at `Date.UTC(2026,10,2,7,30)`: `localDay` gives `2026-11-01` twice in a row, so it repeats a day.
  - Both tests in Test #7 can therefore catch a naive 24h subtraction.
- Time zone cases also match:
  - Berlin, `Date.UTC(2026,0,6,23,30)` → `2026-01-07`
  - New York, `Date.UTC(2026,0,7,1)` → `2026-01-06`
- Error cases match:
  - `localDay(0,'Not/AZone')` throws `RangeError: Invalid time zone specified: Not/AZone`.
  - `localDay(NaN)` throws `RangeError: Invalid time value`.
  - `localDay(null)` returns `1970-01-01`, which confirms the Round 3 concern.
- The event query bounds work. `src/store.js:18` uses `at >= from && at < to`. A ±2×`DAY_MS` buffer covers UTC+14 and UTC−12, so the Test #18 edge events fall inside the query range.
- All five Round 3 objections are resolved in v4.

1. **REQ-FUNC-2 gives two different results for the same call (02 Coding Practices §5; Constitution §2).**
   - REQ-FUNC-2 says an integer `days <= 0` "MUST immediately resolve to an empty array `[]`".
   - It also says a non-finite or non-number `now` "MUST return a promise that rejects with a `RangeError`".
   - For `dailyUsage(store, 'a1', 0, NaN)` or `(store, 'a1', -5, null)` both rules apply, and they disagree.
   - Only the Solution Overview step 1 ordering suggests which one wins (reject first). The Overview is not a requirement, and no test pins it.
   - Two correct-looking implementations could therefore behave differently.
   - **Change required:**
     - Add to REQ-FUNC-2: "Validation of `days` (R5) and of `now` both happen before the `days <= 0` check. An invalid `now` rejects with `RangeError` even when `days <= 0`."
     - Add to Test #3 the cases `days = 0, now = NaN` and `days = -5, now = null`. Each must reject with `RangeError` and make zero store calls.
     - Update the traceability matrix to match.

2. **REQ-FUNC-9 / R1 promise that `units` is always a finite number, but nothing in the design makes that true (Constitution §4; R1).**
   - The store accepts any event without checking it: `src/store.js:24` `async recordUsage(event) { usage.push(event); }`.
   - Rollup rows are copied from events unchecked: `src/jobs/rollup.js:16` `row.units += e.units`.
   - Under the summing in REQ-FUNC-7, a billable event with `units: '5'` turns the day's total into the string `'05'`. I confirmed this in Node: `0 + '5'` → `'05'`, of type `string`.
   - Likewise, `units: NaN` or `undefined` makes the day's total `NaN`.
   - Either way the function resolves successfully with a value that breaks R1 ("`units` is the finite sum"). That is a wrong chart point reported as success, which Constitution §4 forbids.
   - The draft treats store data as trusted. Only `src/store.js:9` ("same async interface as the production one") supports that, and the draft itself lists that line as unverified in §13.3.
   - **Change required:**
     - Specify what happens when a selected row's `units` is not a finite number. The options are: reject with a typed error, or skip the row.
     - Add a test with a billable event whose `units` is `'5'` and another whose `units` is `NaN`.
     - No standard, constitution rule or earlier ruling settles this, so I am asking:

QUESTION FOR ARCHITECT: When a billable rollup or event that `dailyUsage` selects (R2/R4) has a `units` value that is not a finite number (for example `'5'`, `NaN`, `undefined`, `null`, `Infinity`), what MUST `dailyUsage` do? (a) Reject with a `TypeError` and return no partial series. (b) Leave the row out of the sum. (c) Something else. And must `test/usage.test.js` pin that behaviour? Note that `usageCharge` and `dailyTotals` in `src/billing.js:13,25` do no such check today. Whatever you rule, `dailyUsage` and those two functions will either match or be a known divergence.

**Not checked:**
- Production store drivers, retention or deletion jobs, and any HTTP or dashboard endpoint, including who is allowed to request a given `accountId`. None of these exist in this checkout.
- Node versions other than v26.10.0, and other ICU/tzdata builds. The DST and offset vectors were confirmed only on this runtime.
- The `.council/` directory contents beyond its listing.
- Whether the planned `test/usage.test.js` actually stays near 210 lines. The code has not been written yet.
- Lint, typecheck and format rules: none are configured in `package.json:5`, and I found no config files in the repository root.