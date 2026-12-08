VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

1. **The time zone check in FR-4 accepts offset zones beyond the ±14h/−12h window that FR-7 and NFR-3 rely on. Usage for those accounts is dropped without any error.** (Constitution §2 fail closed, §4 verifiable telemetry, Ruling R1)

   **What the draft says.** FR-2 step 4 and FR-4 call a time zone valid if `new Intl.DateTimeFormat('en-CA', { timeZone })` does not throw. FR-7 sets the `usageEvents` window to `[oldest UTC midnight − 14h, (today+1) UTC midnight + 12h)`. That window only holds if no account zone is further than +14h or −12h from UTC. NFR-3's claim that `today` is never later than `'9999-12-31'` depends on the same limit.

   **What I verified.** On Node v26.10.0, `Intl.DateTimeFormat` accepts offset time zones up to ±23:59:
   - `'+23:00'` is accepted (resolved as `+23:00`), and so is `'-23:59'`.
   - `accountTimeZone` (`src/accounts.js:13`) passes any truthy `account.timezone` straight through, so a stored `'+23:00'` passes the FR-4 check.
   - Then `localDay(Date.UTC(2026,0,4,2), '+23:00')` is `'2026-01-05'`, the oldest day in the sequence. But that instant is earlier than FR-7's `from = Date.UTC(2026,0,5) − 14h`. So `src/store.js:18` (`u.at >= from`) filters the event out, and the day shows less usage than was recorded, or `0`, with no error. The `−23:59` case loses events at the end of `today` in the same way.
   - With `'+23:00'`, a `ts` just under `Date.UTC(9999,11,31,10)` falls on local day `10000-01-01`. That brings back the five-digit-year and string-comparison problem that NFR-3 says is closed (`src/store.js:22`).
   - For reference, `Pacific/Kiritimati` gives `9999-12-31` at `ts = Date.UTC(9999,11,31,9,59,59,999)` and `10000-01-01` one millisecond later. So the draft's cap is exact for real IANA zones, but not for offset strings.

   **Required change.**
   - FR-2 step 4 and FR-4 must also reject, with `InvalidAccountTimeZoneError`, any zone whose `resolvedOptions().timeZone` is an offset string (`/^[+-]/`). NFR-4 already limits support to IANA identifiers, so this matches it.
   - Alternatively, reject any zone whose UTC offset at `ts` falls outside [−12h, +14h]. This needs to be stated precisely, because IANA zones may change their offsets in future data.
   - Add to Test #11: `{ timezone: '+23:00' }` and `{ timezone: '-23:59' }` both reject with `InvalidAccountTimeZoneError`.
   - Add a Traceability Matrix row for these cases.

**Verified, no objection:**
- **Baseline.** HEAD is `79c2923`. `npm test` runs 3 tests: 3 pass, 0 fail.
- **Size claims.** `src/usage.js` is 10 lines and `test/usage.test.js` is 13 lines, as the draft says.
- **Store behaviour the draft relies on.**
  - `usageEvents` uses a half-open `[from, to)` range (`src/store.js:18`).
  - `usageRollups` compares day strings lexically (`src/store.js:22`).
  - `BILLABLE_METRICS` is defined at `src/billing.js:7`.
  - `localDay` formats with `en-CA` (`src/time.js:9`).
- **R1 test cases.** The four combinations in Test #2 fall inside the 10-day window ending `2026-01-10`, and they cover every assertion Ruling R1 requires.
- **DST and region dates.** I checked the DST and region-fallback dates in Tests #4 and #5 by hand against the 2026 US daylight-saving transitions (Mar 8 and Nov 1), and they are correct.
- **Kiritimati boundary.** It behaves as stated: `9999-12-31` at `…9:59:59.999`, and `10000-01-01` at `…10:00`.
- **Rollup claim.** The draft correctly lists the nightly-deletion comments (`src/store.js:4-5`, `src/jobs/rollup.js:7`) as unverified, and R1 removes any dependence on them.

**Not checked:**
- I did not write a prototype implementation and run the full 12-test plan against it. Only the Intl, `localDay` and window-arithmetic facts above were run.
- I did not measure whether `test/usage.test.js` will actually stay at about 240 lines.
- I did not check pre-1970 historical (LMT) offsets for oldest days down to 1960 when `days = 3650` is used near the lower `ts` bound.
- The production store and the rollup cron are not in this checkout.