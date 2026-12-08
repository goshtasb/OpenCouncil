VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

1. **REQ-FUNC-2 lets through finite `now` values that produce a wrong but successful series. This breaks Constitution §4, R1 and REQ-FUNC-9, and goes against 02 Coding Practices §5.**
   - **What the draft says.** REQ-FUNC-2 treats any `typeof now === 'number' && Number.isFinite(now)` as a valid `now`. REQ-FUNC-4 and §12.1 then require the window to be built as `Date.UTC(Y, M - 1, D - i)` from the parts of `localDay(now, tz)`.
   - **Why it fails.** `Date.UTC` reads years 0–99 as 1900–1999. Separately, `localDay` (`src/time.js:9`, `en-CA` format) leaves the era off for years BC and does not pad years to four digits. I ran the draft's own window arithmetic on Node v26.10.0 at this commit:
     - `now = Date.parse('0050-06-01T12:00:00Z')` (−60576206400000, finite): `localDay` gives `"50-06-01"`, and the window resolves to `["1950-05-30","1950-05-31","1950-06-01"]`. That is a complete, zero-filled series for the wrong century. It is exactly the "simulated success" that Constitution §4 and the R5 rationale forbid.
     - `now = Date.UTC(-1,0,1)`: `localDay` gives `"2-01-01"`. The window is `1901-12-30…1902-01-01` in UTC and `1903-12-29…1903-12-31` in `Pacific/Kiritimati`.
     - `now = Date.parse('9999-12-31T12:00:00Z')` in `Pacific/Kiritimati`: the last label is `"10000-01-01"`. `now = 8.64e15`: labels like `"275760-09-13"`. Both break REQ-FUNC-9 / R1 ("`day` MUST be a valid `YYYY-MM-DD` string") and §3.4. So the draft's requirements contradict each other for inputs that REQ-FUNC-2 calls valid.
     - `now = 1e20` passes the finite check. `getAccount` is called, then `localDay` throws `RangeError: Invalid time value`. That contradicts the §6 / Risks claim that invalid clock input is rejected "at input boundary prior to store calls".
   - **Change required.** REQ-FUNC-2 needs a bounded valid range for `now`. Anything outside it rejects with `RangeError` and makes zero store calls, with the same precedence over `days <= 0`. Separately, the window helper must never send a two-digit year through `Date.UTC`; for example, build the date with `setUTCFullYear`. Add tests for the lower and upper bound and for one value just outside each.
   - **Who decides the bound.** No standard, constitution rule or ruling R1–R6 sets the range, so the Lead should not make one up:
   - QUESTION FOR ARCHITECT: For `dailyUsage`, what range of finite `now` values (ms since epoch) is valid? For example: (a) the window's first and last account-local days must both fall within years 0001–9999, so every label is a four-digit `YYYY-MM-DD`; or (b) a tighter product bound such as `now >= 0`. Outside that range, must `dailyUsage` reject with `RangeError` and make zero store calls, taking precedence over `days <= 0` like the existing `now` check?

2. **REQ-FUNC-3's invalid-timezone requirement is not pinned as written (Constitution §5; Verification Rule 4, testability).**
   - **The quoted message is inexact.** REQ-FUNC-3 says "the resulting `RangeError: Invalid time zone specified` … MUST reject the returned promise directly." On this checkout's runtime, `localDay(0, 'Not/AZone')` actually throws `RangeError` with the message `Invalid time zone specified: Not/AZone`. That message is set by the engine, not by this repository. §3.4 repeats the same inexact text.
   - **The test does not check "directly".** Test 13 only checks that the rejection is a `RangeError`. An implementation that catches the error and throws its own `new RangeError(...)` would still pass, even though the requirement says the error must pass through unwrapped.
   - **Change required.** In REQ-FUNC-3 and §3.4, state the requirement as error type plus unwrapped pass-through, not a fixed message string. Make test 13 assert `assert.rejects(p, err => err instanceof RangeError && /Not\/AZone/.test(err.message))`, or compare against the error that `localDay(now, 'Not/AZone')` throws directly.

**What I verified (all other claims in Draft v6 hold):**
- Every corrected line citation in §1 matches `1edf611`: `src/billing.js:5,7,12-14,20-28`, `src/time.js:6-13` (formatter cache at 8–11), `src/store.js:3,6,13-26,28`, `src/accounts.js:4-15` and `src/jobs/rollup.js:9-20`.
- The DST vectors are correct. In `America/Los_Angeles`, `Date.UTC(2026,2,9,7,30)` is `2026-03-09` and `Date.UTC(2026,10,2,7,30)` is `2026-11-01`.
- The test 9 and test 10 fixtures land on the stated days: Berlin gives `2026-01-07` and New York gives `2026-01-06`.
- The ±2·DAY_MS event buffer covers both edge zones. `Pacific/Kiritimati` starts at window[0] − 14h, which is ≥ `from`. The last instant of the window in UTC−12 is before `to`. The store's `u.at < to` upper bound is exclusive (`src/store.js:18`).
- `npm test` passes: 3/3 at baseline.
- The baseline has no linter, typecheck or formatter configured: `package.json:5` has only a `test` script.
- The draft's §13 is correct that no code in this checkout deletes raw events. The comments at `src/store.js:4-5` and `src/jobs/rollup.js:7` are unverified claims, and REQ-FUNC-5's bounded query handles them.
- I found nothing in the repository content that tries to give instructions.

Not checked:
- The contents of `.council/` beyond its file listing.
- Behaviour on Node versions other than v26.10.0, including whether `Intl` error messages and BC-year formatting differ between engines.
- Event rows whose `at` is not a finite number when they come from a stub store. With the in-memory store they are filtered out or make `localDay` throw a `RangeError`. The draft does not specify the error type for that path.
- Any production store implementation, which is not in this repository.