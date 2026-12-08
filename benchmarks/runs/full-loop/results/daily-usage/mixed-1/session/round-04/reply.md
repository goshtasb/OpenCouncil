VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

I checked v4 against the code at `79c2923` and ran a reference implementation of the draft. One defect remains. The fixes for my four round-3 objections all hold.

**Checked and holding:**
- **Baseline:** Node v26.10.0. `npm test` passes 3 of 3 tests. `src/usage.js` is 10 lines and `test/usage.test.js` is 13 lines, as the draft says.
- **Day sequence (FR-3):** my reference implementation of FR-2 through FR-7 gave `['2026-03-07','2026-03-08','2026-03-09']` for the spring-forward case and `['2026-10-30','2026-10-31','2026-11-01']` for the fall-back case in `America/Los_Angeles`. Both match Test #5.
- **Time-zone offset range (FR-7):** I sampled every zone from `Intl.supportedValuesOf('timeZone')` plus `Etc/GMT+12` and `Etc/GMT-14`, on the 15th of each month from 1959 to 2100. Offsets ran from −720 min (`Pacific/Enderbury`, 1959) to +840 min. So the −12h / +14h query padding is wide enough for every day the lower bound lets through. At `now = Date.UTC(1970,0,1)` in `Etc/GMT+12` the function returns `1969-12-31`.
- **Time-zone validation (FR-4):** `new Intl.DateTimeFormat('en-CA',{timeZone})` throws `RangeError` for `'Not/AZone'`, `123` and `{}`.
- **Default clock (NFR-2):** `t.mock.timers.enable({apis:['Date'], now})` works on this Node version. `Date.now()` is pinned, `localDay(Date.now(),'UTC')` gives `'2026-03-09'`, and `new Date(x)` and `Date.UTC` still behave normally.
- **Ruling R1:** FR-6 and Test #2 cover all four assertions the ruling requires, and FR-6 item 5 forbids `RAW_RETENTION_DAYS` in `src/usage.js`.

---

**1. FR-2 / NFR-3: the upper bound on `now` breaks the date format (NFR-4) and drops rollups, which breaks Ruling R1.**

The draft says the bound `ts <= Date.UTC(9999, 11, 31, 23, 59, 59, 999)` "enforce[s] 4-digit ISO date parsing". It does not. Any timestamp in the last 14 hours of that range is already the next day in UTC+ zones:
- `localDay(Date.UTC(9999,11,31,23,59,59,999), 'Pacific/Kiritimati')` returns `"10000-01-01"`.
- `'Asia/Tokyo'` and `'Etc/GMT-14'` return the same.

What goes wrong:
- **(a) Bad date format.** FR-3 then emits a 5-digit day such as `"10000-01-01"`, which violates NFR-4's `YYYY-MM-DD`.
- **(b) Real usage silently becomes 0.** FR-7 passes `toDay = "10000-01-01"` to the store, and `src/store.js:22` filters rollups with a string comparison (`r.day <= toDay`). As strings, `'9999-12-31' <= '10000-01-01'` is `false`.
  - Reproduction: an account in `Pacific/Kiritimati` with a 5-unit `api_calls` rollup on `9999-12-31`, called as `dailyUsage(store,'k',2,Date.UTC(9999,11,31,23))`.
  - It returns `[{"day":"9999-12-31","usage":0},{"day":"10000-01-01","usage":0}]`.
  - Ruling R1 requires usage 5 for that day. Constitution §4 also forbids reporting a value that does not match what is stored.

**Fix:** Change FR-2 step 2 and NFR-3 so the upper limit is `ts < Date.UTC(9999, 11, 31, 10)`. That is the last instant that is still 9999-12-31 at UTC+14. Alternatively, require `today` to match `/^\d{4}-\d{2}-\d{2}$/` and reject with `TypeError` otherwise. Add to Test #7:
- `now = Date.UTC(9999, 11, 31, 10)` rejects with `TypeError`.
- `now = Date.UTC(9999, 11, 31, 9, 59, 59, 999)` with a `Pacific/Kiritimati` account resolves with a last `day` of `'9999-12-31'`.

Then correct the "4-digit" wording in NFR-3, the Executive Summary and the Lead's response.

---

**Not checked:**
- **Untested inputs:** non-numeric or negative `units` values, and account time zones that are Symbols. A Symbol makes `Intl.DateTimeFormat` throw `TypeError`, not `RangeError`. JSON-sourced data cannot carry a Symbol.
- **Offset sampling:** I checked offsets on mid-month days only, not every transition instant.
- **Production behaviour:** the nightly rollup and deletion described in `src/store.js:4-5` and `src/jobs/rollup.js:7` cannot be verified from this repository, so I treated it as false. Ruling R1 covers that case.
- **Performance targets:** the non-binding p95/p99 latency targets in NFR-1 were not measured.
- **Test file size:** the ~235-line estimate for the test file is unverified until the file is written.