VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

Baseline I checked: commit `1edf611`. `npm test` gives 3 pass, 0 fail (`billing.test.js` ×2, `usage.test.js` ×1). `package.json:5` defines no linter, typecheck or coverage tool. Draft v2 now matches rulings R1–R5 in substance: allowlist from `src/billing.js:7`, rollup precedence per day and metric, the `{ day, units }` output shape, the RangeError guard and the inclusive window. I confirmed `localDay(Date.UTC(2026,0,7,12),'UTC') === '2026-01-07'`, so the R3 example window `['2026-01-05','2026-01-06','2026-01-07']` follows from calendar arithmetic. The remaining objections are about whether the tests can catch regressions and whether the spec claims things it cannot back up.

1. **The DST test (§7 #6, REQ-FUNC-4) does not pin `now`, so it cannot fail the defect it exists to prevent.**
   - I ran a probe with `src/time.js` `localDay` and `America/Los_Angeles`, `days = 3`, comparing naive `now - i*86400000` against the calendar method in §12.1:
     - `now = Date.UTC(2026,2,9,7,30)` (00:30 PDT, 9 Mar): naive gives `['2026-03-06','2026-03-07','2026-03-09']` (8 Mar is skipped). Calendar method gives `['2026-03-07','2026-03-08','2026-03-09']`.
     - `now = Date.UTC(2026,10,2,7,30)` (23:30 PST, 1 Nov): naive gives `['2026-10-31','2026-11-01','2026-11-01']` (1 Nov is duplicated). Calendar method gives `['2026-10-30','2026-10-31','2026-11-01']`.
   - With `now` at local noon, the naive method returns correct labels and the test passes.
   - **Change:** make test #6 assert these two exact `now` → label vectors (spring forward and fall back). Then it fails against a millisecond-subtraction implementation (02 Coding Practices §6; Constitution §5).

2. **Tenant isolation (§3.3) and the unknown-region fallback (§13.2) have no test.**
   - §3.3 says events and rollups of other account IDs "MUST NEVER be aggregated". No case in §7 seeds another account's data.
   - §13.2 says the unrecognized-region risk is "verified by test: `defaults to UTC when account is not found`". That test covers `account === null`. It does not cover `{ region: 'unknown' }`, which is a different path in `src/accounts.js:14` (`REGION_TIME_ZONES[account.region]` is undefined).
   - **Change:** add two tests and list them in §8:
     - Seed `a2` events and rollups on the same days as `a1`, and assert `a1`'s units are unaffected.
     - Use an account `{ id:'a1', region:'xx-none' }` with an event at `Date.UTC(2026,0,6,23,30)`, and assert it is bucketed on `'2026-01-06'` (UTC).
   - Point §13.2 at the new test.

3. **The unbounded `store.usageEvents(accountId)` call (REQ-FUNC-5) is only safe if an unverified claim holds.**
   - The claims are `src/store.js:4-5` ("The nightly rollup job then folds … and deletes the raw events") and `src/store.js:16` ("anything older than RAW_RETENTION_DAYS is already in the rollups").
   - `src/jobs/rollup.js:9-20` only builds rows. Nothing in this repository deletes events (`recordUsage` at `src/store.js:24` only appends), so I cannot verify the deletion here.
   - If deletion stalls, each dashboard load pulls the account's entire raw history. N then grows without bound, which undermines the §3.1/§6 Point 11 "bounded" claims and the R5 rationale (bounded work).
   - R4's precedence rule prevents double counting but does not bound the work.
   - **Change:** call `store.usageEvents(accountId, { from, to })` with a conservative superset range:
     - `from = Date.UTC(y0, m0-1, d0) - 2*DAY_MS` and `to = Date.UTC(yN, mN-1, dN) + 2*DAY_MS`, using `DAY_MS` from `src/store.js:28`.
     - IANA offsets fall within −12 h…+14 h, so this range always contains every instant of every window day.
     - Keep the in-memory `localDay` filter as the authority, so this does not duplicate time-zone logic (Constitution §1).
   - Amend test #15 to assert both bounds are finite and that `from <= ` the first instant of `window[0]` in the account's zone. Add a case with an event at the local edge of `window[0]` in `Pacific/Kiritimati` (+14) or `Pacific/Pago_Pago` (−11) that must still be counted.

4. **Two Success Metrics have no test behind them (Constitution §4; contract rule "each NFR names how it is measured").**
   - "100% parity with `dailyTotals` calendar days" across "PST, EST, CET, IST, UTC": no test in §7 compares against `dailyTotals` (`src/billing.js:20-28`), and none uses `Asia/Kolkata` (`src/accounts.js:8`).
   - The "Store Invocation Overhead" target ("Exactly 1 call per store query method") contradicts REQ-FUNC-2, which requires 0 calls for `days <= 0`.
   - **Change:**
     - Either add a parity test, or reword the metric to name only the zones §7 actually tests. The parity test would use an event-only fixture (the same events for both functions) and assert that the non-zero `dailyUsage` days equal the `dailyTotals(events, account).map(d => d.day)` set for `region: 'us-east'` and `region: 'ap-south'`, with each `units*PRICE_PER_UNIT_CENTS === total`.
     - Qualify the invocation target with "for integer 1 ≤ days ≤ 366".

5. **The REQ-FUNC-9 assertion "units MUST be a finite non-negative number" is not backed by R1 or the data source.**
   - R1 only requires "the finite sum of selected usage units".
   - Nothing in `src/store.js:13-26` or `src/jobs/rollup.js` constrains `units` to be ≥ 0. `recordUsage` stores whatever it is given.
   - The draft names no guard that would make this true, so a negative correction row would violate a MUST that no code enforces.
   - **Change:** delete "non-negative" so REQ-FUNC-9 says exactly what R1 says. The other option is to specify a guard and a test for it, but that would be new behaviour no ruling allows. If the Lead wants a guard, they must ask the Architect first.

6. **Document accuracy and scope problems (03 Documentation §6; 02 Coding Practices: no unrelated edits).**
   - (a) §8 uses `REQ-NONFUNC-1` and `REQ-NONFUNC-2`, but §3 never defines those IDs. Label §3.1/§3.2 with them.
   - (b) §3.1 introduces an "optional standalone script (`scripts/benchmark.js`)". No such directory exists, and the file is outside the Operator's task. Move it to Out of Scope or delete it, so execution does not create an unspecified file.
   - (c) The Executive Summary says "With all eight Chief Engineer objections resolved … ready for autonomous implementation". Whether objections are resolved is decided by the council's convergence, not by the draft itself. Replace this with a neutral status line.
   - (d) Test #10 says "assert query completes with dates bucketed in UTC". Specify the fixture: an event at `Date.UTC(2026,0,6,23,30)` must land on `'2026-01-06'`. Without that, "bucketed in UTC" cannot be checked.

Not checked:
- `.council/` was not reviewed beyond its file listing: config, personas, the references contracts, and the in-repo copies of the standards and constitution. I relied on the versions supplied in the prompt.
- No production store, rollup scheduler or deletion job exists in this checkout, so I could not verify the retention and deletion behaviour (see objection 3).
- I did not test behaviour when `account.timezone` is an invalid IANA string. In that case `Intl.DateTimeFormat` throws a RangeError, which is not distinguishable from the R5 rejection. The draft is silent on it, and I am not raising it as a blocker.
- I did not test behaviour when `now` is non-finite.
- No implementation exists yet, so I did not check the ~50-line and ~160-line file-size estimates.

The same summary is saved in `~/.claude/plans/council-round-2-reactive-clarke.md`. I made no repository edits.