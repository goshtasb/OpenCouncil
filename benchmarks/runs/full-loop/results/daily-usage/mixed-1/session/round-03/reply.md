VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Baseline I checked: HEAD is `79c2923b4c4293a43377355f30456f936952e6c0` and the worktree is clean. I ran `npm test` on Node v26.10.0 and got 3 passed, 0 failed. `.council/config.yml:8` sets `lint_command: ""`, so the project has no linter to run. All six objections from round 2 are fixed in v3, and I checked them against the text. What I found this round:

1. **FR-7's `to = ts + 1` breaks binding Ruling R1, and the Test Plan doesn't catch it.**
   - **What R1 requires:** when a day has no billable rollup, usage MUST be "the sum of BILLABLE_METRICS units on that account's usageEvents whose localDay is that day."
   - **What the code would do:** `src/store.js:18` keeps only events with `u.at < to`. With `to = ts + 1`, any event on today's local day that comes after `now` is dropped.
   - **Example:** account `{id:'a1', timezone:'UTC'}`, `now = Date.UTC(2026,0,5,12)`, one `api_calls: 7` event at `Date.UTC(2026,0,5,13)`. Today's entry comes back as `usage: 0`, but R1 says 7.
   - **Inconsistency:** a rollup for today is counted in full, with no time cutoff. So the two sources disagree.
   - **Why it matters:** `now` is a caller-supplied parameter, so a past `now` with later events on the same day is a normal input, not a corner case.
   - **Change required:** set `to = Date.UTC(todayY, todayM-1, todayD+1) + 12*3600*1000`. That is the exclusive end of the local day at the most negative offset, −12h (`Etc/GMT+12`, `Pacific/Enderbury`). Keep the `localDay` day-set filter.
   - **Tests:** update Test #9's expected `to` to match. Add a test for the example above that asserts `usage: 7`.
   - **If the Lead wants `now` as a cutoff instead,** that changes R1, so it is a question for the Architect, not a choice this draft can make.

2. **FR-2 accepts any finite `now`, so the outcome for out-of-range values is unspecified and untestable.** I ran each of these:
   - `localDay(1e20,'UTC')` and `localDay(8.64e15+1,'UTC')` throw `RangeError: Invalid time value`. FR-2 says an invalid `now` rejects with `TypeError`, and the Observability section maps `RangeError` to "invalid `days`". So the error is the wrong type and blames the wrong argument.
   - `localDay(-8.64e15,'UTC')` returns `'271822-04-20'` and `localDay(8.64e15,'UTC')` returns `'275760-09-13'`. Both violate NFR-4's `YYYY-MM-DD` format, and FR-7's `split('-')` arithmetic can't parse them.
   - **The ±14h / −12h bounds in FR-7 are not valid before 1900.** `America/Juneau` in 1860 is `GMT+15:02:19` and `Asia/Manila` in 1840 is `GMT-15:56:08`. For a `now` in those years, the bounded event query silently drops events.
   - Across `Intl.supportedValuesOf('timeZone')` from 1900 to 2030, the extremes I found were +14 (`Asia/Anadyr`, 1981) and −12 (`Pacific/Enderbury`, 1938). I only sampled Jan 1 and Jul 1 of each year.
   - **Change required:** FR-2 should reject with `TypeError` when the normalized `ts` is outside `[Date.UTC(1970,0,1), Date.UTC(9999,11,31,23,59,59,999)]`. With `days ≤ 3650`, the oldest day is then no earlier than 1960, where the ±14h bound holds. Add `now = 1e20` and `now = -8.64e15` to the `TypeError` cases in Test #7.

3. **Read literally, FR-4's "All date conversions MUST use `localDay(ts, tz)`" gives wrong days when combined with FR-3.**
   - FR-3 builds the day list with `Date.UTC(endY, endM-1, endD-offset)`, which is UTC midnight. Formatting that with the account's zone moves it back a day: `localDay(Date.UTC(2026,2,7),'America/Los_Angeles')` returns `'2026-03-06'` (I ran it).
   - The FR-3 DST test would catch this, but the requirement as written tells the implementer to do the wrong thing.
   - **Change required:** FR-4 should say `localDay(·, tz)` is used only for `ts → today` and `event.at → day`. Day strings built by the FR-3 arithmetic MUST be formatted with `localDay(ms, 'UTC')`.

4. **The Traceability Matrix claims some requirements are tested when no planned test asserts them.**
   - **(a) FR-1 error-class checks:** the matrix says Test #1 checks `AccountNotFoundError.prototype instanceof Error` and `InvalidAccountTimeZoneError.prototype instanceof Error`. Test Plan #1 only checks `typeof dailyUsage`.
   - **(b) Error `name` fields:** FR-1 requires `this.name = 'AccountNotFoundError'` and `'InvalidAccountTimeZoneError'`, but neither Test #6 nor Test #11 asserts `err.name`.
   - **(c) Tenant isolation at the store call:** NFR-3 requires every store query to filter by `accountId`, but Test #9's spy only checks the range objects. It needs to assert `getAccount('a1')`, `usageRollups('a1', …)` and `usageEvents('a1', …)`.
   - **(d) Test #8 seed:** "events and rollups for a1 (10 units)" doesn't say how the 10 units are split. Under R1, a rollup of 10 plus events of 10 gives 10, but 5 + 5 gives 5. Pin it to: a1 has a 10-unit `api_calls` rollup and no events; a2 has a 50-unit rollup and a 50-unit event, both on `'2026-01-05'`; expected `[{day:'2026-01-05', usage:10}]`.
   - **Change required:** add these assertions and pin the Test #8 seed.

**What I verified, with no objection:**
- **R1 test coverage:** Test #2 covers all four combinations R1 requires.
- **DST tests:** with the naive `ts - k*DAY_MS` approach, the spring case gives `[03-06, 03-07, 03-09]` and the fall case repeats `11-01`. So Test #5 really does distinguish the two approaches.
- **`from` bound:** `Date.UTC(oldest) − 14h` is a correct lower bound.
- **Mocked clock:** with `t.mock.timers.enable({apis:['Date']})` on Node 26.10, `instanceof Date` still holds for `Date` objects created both before and after mocking. `Date.UTC` and `Intl` still work.
- **Invalid time zones:** `'Not/AZone'` throws `RangeError` from `Intl.DateTimeFormat`. An empty time zone already falls back to region or `'UTC'` (`src/accounts.js:13`).
- **Existing helpers:** the reuse claims for `localDay`, `accountTimeZone` and `BILLABLE_METRICS` match `src/time.js:6`, `src/accounts.js:12` and `src/billing.js:7`.

**Not checked:**
- How the production store behaves. Only the in-memory `src/store.js` is in this checkout.
- Whether the HTTP status mapping is right. No HTTP layer exists here.
- Whether the ~75-line source and ~220-line test file estimates hold. Nothing is written yet.
- The non-normative latency and heap targets.
- Time-zone offsets on dates other than Jan 1 and Jul 1 of each year from 1900 to 2030.
- `.council/references/*` beyond the contract quoted in the prompt.