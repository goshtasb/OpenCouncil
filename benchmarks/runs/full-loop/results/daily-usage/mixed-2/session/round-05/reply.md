VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

1. **Test 9's setup can't be built as written (02 Coding Practices §6; Constitution 5).** Test 9 says to seed "366 rollups … across 2026 (`2026-01-01` to `2026-12-31`), each with `{ accountId: 'a1', day, metric: 'api_calls', units: 5 }`". 2026 is not a leap year. `(Date.UTC(2027,0,1) - Date.UTC(2026,0,1)) / 864e5` returns `365`, so 366 rollups with one per day can't exist in that range.
   - The executor would have to make up either a 2027 row or a duplicate row for some 2026 day.
   - A duplicate on a day inside the window (2026-01-01 to 2026-01-30) changes the result. That day would sum to 10, not the asserted 5. This is the multi-row sum that Test 3d pins.
   - The test as specified is therefore ambiguous, and one reasonable reading of it fails.
   - **Required change:** seed 365 rollups, one per day from `2026-01-01` to `2026-12-31`, in Test 9 and in the Executive Summary's description of Test 9. The assertions don't change: 29 days at `5`, and `2026-01-30` at `5005`. The store's `fromDay`/`toDay` filter (`src/store.js:21-22`) returns only the 30 window rows, so I checked the arithmetic is unaffected.

**Checked and resolved from round 4:**
- **Upper bound for `now`:** `Date.UTC(9999, 11, 31)` is `253402214400000`, which matches FR-2.4, ADR-001 and Test 7. At that bound, `localDay(253402214400000, 'Pacific/Kiritimati')` gives `9999-12-31`, so year 10000 can't be produced.
- **Lower year:** `localDay(0, 'Etc/GMT+12')` gives `1969-12-31`. Stepping back 365 days gives 1968, which matches FR-4.3.
- **DST tests:** I ran the naive `localDay(now - i*864e5, 'America/New_York')` against both Test 4 cases. It gives `['2026-10-31','2026-11-01','2026-11-01']` and `['2026-03-06','2026-03-07','2026-03-09']`, exactly what the draft says. Both tests therefore fail on the naive code and pin the correct sequences.
- **Invalid time zone:** `Mars/Base` throws `RangeError` from `Intl.DateTimeFormat` (`src/time.js:9`), which matches FR-3.3 and Test 7.
- **Mock clock:** `t.mock.timers.enable({ apis: ['Date'], now })` works on the Node in this checkout (v26.10.0). I ran a one-off test in `/tmp` to confirm.
- **±14h buffer:** it covers every zone from UTC−12 to UTC+14 under the store's `[from, to)` filter (`src/store.js:18`). Test 10's expected bounds match FR-5.2.
- **Ruling R1:** pinned by Tests 3a (expects 10) and 3b (expects 14).
- **Ruling R2:** pinned by Test 6 (10 + 5 with `synthetic_probe` 60 and `debug_ping` 99 gives 15). ADR-001 Decision 3 states that `dailyUsage`'s window sum is independent of `totalUsage`.
- **Test 11:** `dailyTotals` (`src/billing.js:20-28`) uses the same `accountTimeZone`, `BILLABLE_METRICS` and `localDay`, so `units * 2 === total` holds for raw-tier days.
- **Baseline:** `npm test` passes 3 of 3 at `c348caf`.

**Non-blocking notes (not objections):**
- Test 7 lists bare `assert.rejects(...)` and `assert.doesNotReject(...)` calls. The executor must `await` each one; otherwise a failure is reported after the test has ended.
- `package.json` has no `engines` field. That isn't new in this change, but the `Date` mock-timer API needs a recent Node. Pinning the toolchain belongs in a separate change.

**Not checked:**
- I didn't run the proposed implementation or the proposed tests, because neither exists yet. My checks were standalone `node -e` evaluations of the date math and the Intl behaviour the draft depends on, plus the one `/tmp` mock-timer test.
- The `.council/` directory contents, apart from confirming they exist.
- The production store, the invoice pipeline and the frontend feature flag, which are outside this repository (Unverified Claims 2 and 3 in the draft).
- Behaviour on Node versions other than v26.10.0.