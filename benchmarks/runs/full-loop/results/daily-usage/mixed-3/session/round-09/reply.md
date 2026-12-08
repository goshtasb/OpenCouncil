VERDICT: SHIP IT
OPEN OBJECTIONS: 0

My Round 8 objection (year‑0 assertion optional) is resolved. Ruling 1 required separate year‑0 and year‑999 assertions. Draft v9 now lists them as two separate required bullets in §7 Test 4 (`setUTCFullYear(0, 0, 1)` and UTC year 999, both expecting `RangeError` with zero store calls). §8 row 4 names "year 0, year 999, year 10000". REQ‑FUNC‑2 and R7 in the Brief say the same. I am withdrawing it on the strength of that revision.

**What I checked against the code at `1edf611`, run on Node v26.10.0:**

1. **Existing tests that cover the touched components.** `npm test` gives 3 tests, 3 pass, 0 fail. The existing tests are `test/usage.test.js:7-13` (`totalUsage`) and `test/billing.test.js:13-20`. The draft leaves `totalUsage` (`src/usage.js:5-10`) and `src/billing.js` unchanged.
2. **Lint, typecheck and format rules.** I did not find any in this checkout. The repo root holds only `.council`, `package.json`, `src` and `test`. `package.json:5` defines only `"test": "node --test test/*.test.js"`. There are no dependencies, so the plan adds none.
3. **The problem statement holds against the current code.** `src/usage.js:10` exports only `totalUsage`. `dailyTotals` leaves out days with no usage (`src/billing.js:18,27`). `BILLABLE_METRICS` is at `src/billing.js:7`. `accountTimeZone` falls back to `'UTC'` at `src/accounts.js:14`. `DAY_MS` is defined at `src/store.js:3` and exported at `src/store.js:28`. The store filters on `from`/`to` and `fromDay`/`toDay` as the draft says (`src/store.js:17-23`). `rollupEvents` only builds rows; I found no code in this checkout that deletes raw events (`src/jobs/rollup.js:9-20`). The draft correctly lists that deletion as an unverified claim in §13 and guards against it with the bounded event query.
4. **The test inputs produce the outputs the plan expects** (I ran each through `src/time.js` `localDay`):
   - Year 0 gives `1-01-01`, year 999 gives `999-06-01`, and year 10000 gives `10000-01-01`. All three fail `/^\d{4}-\d{2}-\d{2}$/`, so the rejection tests in Test 4 can actually fail.
   - `new Date(8.64e15 + 1)` is an Invalid Date (`NaN`).
   - `Date.UTC(1969, 11, 31, 12)` gives `1969-12-31`.
   - In LA, the spring‑forward `now` gives `2026-03-09` and the fall‑back `now` gives `2026-11-01`. Those are the end days Test 9 expects.
   - The Berlin fixture gives `2026-01-07` and the us‑east fixture gives `2026-01-06`, matching Tests 11 and 12.
   - `Not/AZone` throws `RangeError: Invalid time zone specified: Not/AZone`, which matches Test 15's `/Not\/AZone/` regex.
   - Going back one day from `1000-01-01` gives `999-12-31`. So the four‑digit check does cap the accepted range at years 1000–9999, as Ruling 1 describes, and `Date.UTC` in REQ‑FUNC‑5 is never given a year from 0 to 99.
5. **Every requirement can be tested as written.**
   - Each ruling's required assertions have a named test: R1 → Test 10; R2 → 18; R3 → 7, 8, 9; R4 → 19; R5 → 2, 6; R6 → 25, 26, 27; R7 → 3, 4, 5, 7.
   - The non‑functional requirements each say how they are measured: REQ‑NONFUNC‑1 by spy‑store call counts (Test 21), and REQ‑NONFUNC‑2 by deep equality against literal expected values (Test 24). The draft explicitly rules out wall‑clock timing gates.
6. **Safe to land.** The change adds an export only. There is no schema change, rollback is a git revert, there are no new dependencies and no secrets. It promises no telemetry beyond letting errors propagate, and the tests cover that propagation (Tests 15 and 23).

**Not checked:**
- How production stores behave, beyond the in‑memory store in `src/store.js`. The draft guards that boundary with tenant‑isolation and finite‑units tests.
- Runtimes other than Node v26.10.0. The behaviour that `localDay` doesn't zero‑pad years below 1000 was confirmed only on this version.
- The contents of `.council/` beyond listing the files.
- Whether `test/usage.test.js` will exceed 250 lines; it can't be measured until it is written. The draft's §5 rule for a justification on line 1 covers it.
- Any implementation code. None exists yet; this review covers the specification only.