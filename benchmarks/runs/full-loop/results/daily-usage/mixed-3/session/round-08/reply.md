VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**What I checked (verified at `1edf611`, Node v26.10.0)**
- **Ruling 1 (MINOR) is in.** The draft now says accepted years are 1000–9999 in the In Scope list, REQ-FUNC-2, REQ-FUNC-5 (`y0`/`yN` ≥ 1000), §3.4, §4 P3, §12.1 and §12.5. It adds no second formatter, so `src/time.js:6-13` is still the only one. I am not raising this again.
- **The draft's citations are correct:**
  - `src/store.js:3,6,13-26,28`
  - `src/accounts.js:4-9,12-15`
  - `src/billing.js:5,7,12-14,20-28`
  - `src/jobs/rollup.js:9-20`
  - `test/usage.test.js:1-13`
  - `package.json:5`
- **Baseline suite:** `npm test` gives 3 pass, 0 fail.
- **The draft's test vectors match `localDay` output:**
  - Spring forward: `Date.UTC(2026,2,9,7,30)` in `America/Los_Angeles` gives `2026-03-09`.
  - Fall back: `Date.UTC(2026,10,2,7,30)` in `America/Los_Angeles` gives `2026-11-01`.
  - Berlin: `Date.UTC(2026,0,6,23,30)` gives `2026-01-07`.
  - New York: `Date.UTC(2026,0,7,1)` gives `2026-01-06`.
  - `Date.UTC(1969,11,31,12)` in UTC gives `1969-12-31`.
  - `localDay(0,'Not/AZone')` throws `RangeError: Invalid time zone specified: Not/AZone`, which matches Test 15's `/Not\/AZone/`.
  - `new Date(8.64e15+1).getTime()` is `NaN`.
  - Year 999 gives `999-06-01` and year 10000 gives `10000-01-01`. Both fail R7's regex.
- **New finding, not a defect:** the year-0 vector (`setUTCFullYear(0,0,1)`) formats as `1-01-01`. That is the era year (1 BC), not `0000`. R7's regex still rejects it, so the R7 outcome holds.
- **Envelope check:** the account's local day is never more than one day from the UTC day of `now`. So the local window `[local−days+1, local]` always sits inside R7's UTC envelope `[utc−max(days,1), utc+1]`. The guard is never looser than the real window.

**Objections**

1. **Test 4 lets the implementer drop the year-0 assertion that R7 requires.** §7 Test 4, second sub-bullet, reads: "`now` in UTC year 0 built with `setUTCFullYear(0, 0, 1)` (or `now` in UTC year 999 where `localDay` outputs `999-XX-XX` failing the 4-digit regex)".
   - R7 says `test/usage.test.js` "MUST assert … a now in UTC year 0 built with setUTCFullYear(0, 0, 1)". The "or" makes that optional, so an implementation that only tests year 999 would pass the written plan but break R7.
   - The two cases also catch different failures. Year 0 formats as `1-01-01`, which tests the era/1-digit path and the `Date.UTC` 0–99 remap risk. Year 999 tests a 3-digit year.
   - **Change required:** replace "(or … year 999 …)" with "and `now` in UTC year 999 (`localDay` gives `999-06-01`)". Make them two separate required assertions, both expecting `RangeError` and zero store calls. Update row 4 of the §8 Traceability Matrix to match.
   - This is a one-word edit and changes nothing in the design.

**Not checked**
- Production store behaviour, and whether raw events are really deleted (`src/store.js:4-5`, `src/jobs/rollup.js:6-7`). This is an unverified claim. The draft already handles it in §13 with the bounded event query and R4 rollup precedence.
- Time zone data on Node versions other than v26.10.0. Other ICU builds may format years below 1000 differently.
- The `Pacific/Kiritimati` / `Pacific/Pago_Pago` edge fixtures in Test 20. I checked the covering argument but did not run concrete timestamps.
- Every 2026 business-justification figure (WSJF scores, impact claims). These are not checkable against code.
- `.council/` contents, beyond confirming they are not imported by `src/` or `test/`.