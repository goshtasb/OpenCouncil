VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 8

**What I checked.** I read every file outside `.council/` at commit `1edf611` (`package.json`, `src/{usage,accounts,billing,store,time}.js`, `src/jobs/rollup.js`, `test/{usage,billing}.test.js`). `npm test` passes 3 of 3 tests with no failures. There is no linter, typecheck or coverage tool to run, because `package.json:5` defines only `"test": "node --test test/*.test.js"`. The problem statement is accurate: `src/usage.js:5-10` exports only `totalUsage`, and there is no daily query. The overall design is sound: reuse `accountTimeZone`, `localDay` and `BILLABLE_METRICS`, which `src/billing.js:30` exports. The draft has not yet been reconciled with the binding rulings, and several of its requirements cannot be tested or measured as written.

1. **The draft contradicts binding rulings R1, R2 and R4.**
   - REQ-FUNC-5 says "Given a day where both a rollup and raw events exist, Then dailyUsage MUST sum their units." R4 says the opposite: for each account, day and metric, the rollup wins and events count only when no rollup row exists.
   - The Risk table's dual-count mitigation ("only aggregate raw events timestamped after the rollup cutoff, or enforce store contract") also conflicts with R4.
   - Unverified Claim 1 names a test, "handles overlapping rollups and raw events without silent loss". The name implies summing, which R4 forbids.
   - REQ-FUNC-6, Assumption 3 and Test 5 describe a denylist (`metric === 'synthetic_probe'`). R2 requires the allowlist `BILLABLE_METRICS` from `src/billing.js:7`.
   - REQ-FUNC-4, REQ-FUNC-7, Assumption 5 and the Solution Overview still offer `total` as an alternative. R1 fixes the shape as `{ day, units }`.
   - Assumptions 2–5 still say "Pending Architect Ruling".
   - **Fix:** rewrite REQ-FUNC-4 to 7, the Risk table, the Assumptions and §13 to match R1–R4 word for word. Use the real identifiers `BILLABLE_METRICS` and `'synthetic_probe'` (`src/billing.js:7`, `test/billing.test.js:9`). The ruling text renders them without underscores.

2. **The test plan leaves out tests the rulings require, and the traceability matrix points at tests that do not exist.**
   - R4 requires three fixtures: rollup-only, event-only, and an overlap where the rollup units differ from the event units, expecting the rollup figure. Test 4 covers only "rollups >7 days + events <7 days".
   - R3 requires a window that crosses an `America/Los_Angeles` DST change. That test is missing.
   - R3 requires the exact `Date.UTC(2026,0,7,12,0)` with `days=3` assertion. It is in REQ-FUNC-3 but not in §7.
   - R1 requires an exact-keys assertion. It appears only in the §8 matrix.
   - REQ-FUNC-2 has region-only (`us-east`) and `Europe/Berlin` cases with no test.
   - The §8 matrix names `'exports dailyUsage function'` and `'validates output schema for daily entries'`, which are not in §7.
   - Test 8 ("identical regardless of execution wall-clock time") cannot be falsified without mocking `Date.now`.
   - **Fix:** list one named test per acceptance criterion, including the R3 and R4 fixtures. Make §8 match §7 exactly. Replace Test 8 with an assertion that the output depends only on `now`: call twice with the same `now` and fixtures, and assert deep equality with literal expected values.

3. **The latency NFR is not deterministic, and part of it cannot be measured here.**
   - §3.1 puts a `performance.now()` p95 < 5 ms / p99 < 10 ms gate inside `test/usage.test.js`. A wall-clock threshold in CI is a flaky test.
   - "< 50 ms at DB boundary" has no measurement point in this repository. `src/store.js:13-26` is in-memory only.
   - **Fix:** remove the timing gate from the suite. Replace it with deterministic assertions: `getAccount`, `usageRollups` and `usageEvents` are each called exactly once (use a spy store), and the output length equals `days`. Keep O(D+N) as a code-review criterion. If the Lead still wants a latency target, name a separate non-gating benchmark script, which needs no new dependency.

4. **Input validation for `days` is unspecified beyond R3.**
   - R3 covers only finite integers > 0 and values <= 0.
   - `NaN`, `Infinity`, `2.5` and `'3'` are undefined. `Infinity` would make a day-generation loop run forever and exhaust memory.
   - The Risk table says "reject or clamp unbounded days (e.g. days > 365)", but no requirement adopts it.
   - Blocked pending the architect question below.

5. **Store query bounds are not specified.**
   - `usageEvents` takes millisecond `[from, to)` (`src/store.js:17-18`). `usageRollups` takes inclusive `fromDay`/`toDay` (`src/store.js:21-22`).
   - The draft says neither which bounds to pass nor how events at `> now` on today's local day are treated.
   - Computing millisecond edges of local days duplicates time-zone logic, against Constitution §1.
   - **Fix:** add a requirement that rollups are fetched with `{ fromDay: window[0], toDay: window[days-1] }`. Events are fetched without bounds, and only events whose `localDay(e.at, tz)` is in the window set are counted.
   - Add a test with an event dated before the window and one after it; neither may appear.

6. **The error-handling requirements cannot be tested as written.**
   - §3.2 asks for "a descriptive TypeError" when the store is invalid, but gives no message or condition.
   - §9 says errors "MUST propagate to calling controllers with context (accountId, days)". That implies a wrapped error type that is never defined (02 Coding Practices §5, typed error objects).
   - **Fix (recommended):** store rejections propagate unchanged, with one test where `usageEvents` rejects and the same error reaches the caller. Drop the TypeError clause. If wrapping is wanted, the PRD must name the error class and its fields.

7. **Several compliance and quality claims are false or unmeasurable (Constitution §4).**
   - "SLSA Level 4": this repository has no provenance or build pipeline.
   - "full branch coverage" (§6 Point 4): there is no coverage tooling (`package.json:5`).
   - "sub-millisecond execution footprint" (Point 11) contradicts the 5 ms target in §3.1.
   - ISO/IEC 27001, WCAG 2.2 and "Input boundary checks prevent prototype pollution" have no matching requirement or test.
   - **Fix:** delete these claims or replace each with a named test.

8. **Document accuracy and placement need corrections.**
   - `dailyTotals` is at `src/billing.js:20-28`, not 19-27.
   - The ADR is embedded in the PRD. 03 Documentation §4 puts ADRs in `/docs/adrs/`. Either state that no ADR is needed (the change is small and reversible) or plan `docs/adrs/ADR-001-daily-usage.md`.
   - **Known divergence:** `totalUsage` (`src/usage.js:6-7`) sums all raw events, including `synthetic_probe`, and ignores rollups. A dashboard that shows it beside the new chart will show numbers that disagree.
     - Leaving `totalUsage` unchanged is correct under Constitution §7.
     - The PRD should still list this divergence under Out of Scope so it is a recorded decision, not an accident.
   - Record that rollup day keys are fixed with the account's time zone at rollup time (`src/jobs/rollup.js:10,13`). If an account later changes time zone, its historical days stay in the old zone. Treat this as out of scope, but write it down.

QUESTION FOR ARCHITECT: For `days` values that R3 does not cover — non-integer (2.5), non-finite (NaN, Infinity), non-number ('3', undefined), and very large finite integers — should `dailyUsage` (a) reject with a `RangeError`, (b) return `[]` (fail closed, as for `days <= 0`), or (c) clamp to a fixed maximum? If there is a maximum, what is it (for example 365)?

Not checked:
- The contents of `.council/` (`personas`, `references`, `config.yml`, `DELEGATION.md`), beyond the standards and constitution supplied in the prompt.
- Any production store implementation, or whether rollups actually delete folded events (`src/store.js:4-5`, `src/jobs/rollup.js:7`). These are unverified claims; R4's rollup-wins rule makes the design safe whether or not they hold.
- Any API, controller or frontend consumer of `src/usage.js`. None exist in this checkout.
- Whether `Intl` time-zone data on the CI Node version handles all IANA zones. The Node version is not pinned in `package.json`.