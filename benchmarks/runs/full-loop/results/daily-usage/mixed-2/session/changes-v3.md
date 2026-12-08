# Response to Objections

### Objection 1: Verification of FR-5.2 Query Bounds and FR-5.3 Concurrency
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: As the Chief Engineer correctly observed, the in-memory test store (`src/store.js:17-22`) defaults `from`/`to` bounds to `±Infinity` and `fromDay`/`toDay` to `'0000-00-00'`/`'9999-99-99'`, allowing sequential or unpadded calls to pass existing integration tests. Mapping FR-5 to Tests 3c and 6b was inadequate under Constitution Law 5 (*Fixed Means Tested*).
- **Resolution**:
  - Added dedicated **Test 10** (*Store Query Bounds and Concurrent Invocation Verification*) to the Test Plan.
  - Test 10 constructs a recording stub store with deferred promises (`new Promise(...)`) for `usageRollups` and `usageEvents`.
  - For account `a1` in `Asia/Kolkata` (`UTC+05:30`), `days = 1`, and `now = Date.UTC(2026, 0, 5, 12, 0, 0)`:
    - Asserts `usageRollups` was invoked with exact arguments `('a1', { fromDay: '2026-01-05', toDay: '2026-01-05' })`.
    - Asserts `usageEvents` was invoked with exact arguments `('a1', { from: Date.UTC(2026, 0, 5) - 14 * 3600e3, to: Date.UTC(2026, 0, 6) + 14 * 3600e3 })`.
    - Asserts both store methods were entered concurrently before either promise settled (verified deterministically via execution flags prior to resolving the deferred promises, with zero sleeps or timers).
  - Updated the Traceability Matrix to map FR-5.1, FR-5.2, and FR-5.3 directly to Test 10.

### Objection 2: Validation of `now` and Deterministic Default Clock
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: In Node.js standard runtime, passing `NaN`, non-numbers (such as string `'abc'` or `new Date()`), or `Infinity` into `localDay(now, timeZone)` triggers a raw `RangeError: Invalid time value` from `Intl.DateTimeFormat` (`src/time.js:12`), violating boundary input validation standards (OWASP ASVS §4, 02 Coding Practices §5). Furthermore, testing `now ?? Date.now()` against the real system clock risks midnight flakes.
- **Resolution**:
  - Added **FR-2.4**: If `now` is provided (`now !== undefined && now !== null`), `dailyUsage` MUST validate `typeof now === 'number' && Number.isFinite(now)`. If invalid (including `NaN`, `'abc'`, `new Date()`, and `±Infinity`), `dailyUsage` MUST reject with a `TypeError('now must be a finite timestamp in ms')`.
  - Expanded **Test 7** with explicit negative assertions rejecting `NaN`, `'abc'`, `new Date()`, and `Infinity` with `TypeError`.
  - Pinned default clock behavior deterministically in Test 7 using `t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 7, 12, 0, 0) })`, asserting the exact returned day sequence for both `now = null` and `now = undefined`.

### Objection 3: NFR and Guardrail Measurability
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: Chief Engineer is correct: baseline test runner duration (`npm test`) on Node.js v26 already exhibits ~200ms process startup with ~53ms runner `duration_ms`. Hardcoding wall-clock thresholds (`< 100ms`, `< 50ms`) into gating assertions introduces load-dependent flakiness (violating 12-point standard #4). Furthermore, counting transient heap objects (`< 500`) without native heap profiler instrumentation is unmeasurable, and "synchronous processing" contradicts the async signature.
- **Resolution**:
  - Restated **NFR-1**: Execution time complexity is strictly $O(D + R + E)$ and auxiliary memory complexity is $O(D \cdot M)$ (where $D \le 366$ days and $M \le |\text{BILLABLE\_METRICS}| = 3$) beyond the arrays returned by the store, verified by static code review.
  - Replaced "Synchronous processing" with "In-memory processing of retrieved rollups and events".
  - Removed wall-clock millisecond and heap object count assertions from the gating suite.
  - Replaced former Test 9 with **Test 9: Algorithmic Complexity and Linear Single-Pass Store Invocation**, which loads $E = 10{,}000$ events and $R = 366$ rollups and deterministically asserts that `usageRollups` and `usageEvents` are each invoked exactly once, processing to completion without recursion or stack overflow.
  - Restated test suite guardrails in Success Metrics and Test Plan: 100% of automated tests pass deterministically with 0 failures via `npm test` (`node --test test/*.test.js`).

### Objection 4: North Star Test & Raw-Tier Invoice Reconciliation
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: The repository provides an authoritative billing function `dailyTotals(events, account)` (`src/billing.js:20-28`) and `PRICE_PER_UNIT_CENTS = 2` (`src/billing.js:5`), but Draft v2 lacked a direct contract test reconciling `dailyUsage` against them.
- **Resolution**:
  - Scoped the North Star Metric to raw-tier usage days: 100% reconciliation between `dailyUsage` unit charges (`units * PRICE_PER_UNIT_CENTS`) and invoice `dailyTotals` for days evaluated from the raw event tier.
  - Added **Test 11: Contract Reconciliation Against Invoice `dailyTotals` for Raw-Tier Days**:
    - Configured account with `region: 'us-east'` (resolving to `America/New_York`).
    - Seeded store with raw events across multiple days with a mix of billable metrics (`api_calls`, `storage_gb`, `build_minutes`) and non-billable metrics (`synthetic_probe`, `unknown_probe`).
    - Computed expected invoice totals via `dailyTotals(events, account)`.
    - Executed `dailyUsage(store, account.id, days, now)`.
    - Asserted that for every day returned by `dailyTotals`, `dailyUsageEntry.units * PRICE_PER_UNIT_CENTS === invoiceEntry.total`.
    - Asserted that every other day in the window has `units === 0`.
  - Added Test 11 to the Traceability Matrix.

### Objection 5: Risk and ADR Calibration on Undercounting and External Scope
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: Chief Engineer highlighted that Ruling R1's rollup-over-raw precedence eliminates double-counting of deletion residue at the expense of potential undercounting if raw events arrive late for an already rolled-up `(day, metric)`. Furthermore, frontend feature flags (`dashboard.daily_usage_chart`) and the production rollup/invoice generation workers are outside this repository.
- **Resolution**:
  - Updated **Risk 3** and **ADR-001 (Negative / Trade-offs)** to document the undercounting trade-off: under Ruling R1, rollups are authoritative; any raw event arriving after a rollup row for that `(day, metric)` exists is suppressed.
  - Replaced unqualified "100% reconciliation with invoices" claims with "matches `dailyTotals` calculation (`units * PRICE_PER_UNIT_CENTS === dailyTotals.total`) for raw-tier days".
  - In **Rollout, Flagging & Rollback**, explicitly marked `dashboard.daily_usage_chart` as an assumption about consuming dashboard clients outside this repository, noting that `src/usage.js` exposes an additive, unflagged backend library export.
  - Recorded both external assumptions under `## Unverified Claims`.

### Objection 6: Propagation of `RangeError` on Invalid IANA Time Zones
- **Verdict**: Adopted.
- **Analysis & Code Evidence**: If `account.timezone` contains an invalid IANA time zone identifier (e.g., `'Mars/Base'`), `Intl.DateTimeFormat` in `localDay` (`src/time.js:12`) throws a native `RangeError: Invalid time zone specified`.
- **Resolution**:
  - Updated **FR-3.3**: Specified that if `account.timezone` (or resolved time zone) is not a valid IANA time zone identifier, the resulting `RangeError` from `localDay` MUST propagate directly as a rejected Promise, matching existing `dailyTotals` behavior (`src/billing.js:24`).
  - Added a test case to **Test 7** asserting that an account configured with `timezone: 'Mars/Base'` rejects with `RangeError`.

### Objection 7: Test Specification Gaps
- **Verdict**: Adopted all sub-items (a–d).
- **Analysis & Code Evidence**:
  - 7(a): Test 4 previously omitted store setup and full object assertions.
  - 7(b): Ruling R1 requires summing multiple rollup rows for the same `(day, metric)` prior to raw suppression, but no test verified this.
  - 7(c): FR-2.1 error message hardcoded `366` instead of referencing `MAX_DAILY_USAGE_DAYS`.
  - 7(d): FR-2.3 specified validation for missing store methods, but only `store = null` was tested.
- **Resolution**:
  - **7(a)**: In **Test 4**, explicitly specified store setup (`createStore({ accounts: [{ id: 'a1', timezone: 'America/New_York' }], usage: [], rollups: [] })`) and asserted the complete array of `{ day, units: 0 }` objects across both fall-back (`2026-10-30`, `2026-10-31`, `2026-11-01`) and spring-forward (`2026-03-07`, `2026-03-08`, `2026-03-09`) transitions.
  - **7(b)**: Added **Test 3d** (*Storage Tier Precedence — Multiple Rollup Rows for Same Metric*): verified that two rollup rows of 3 and 4 units for `('2026-01-05', 'api_calls')`, plus an unpurged raw event of 10 units for the same pair, yields exactly `units: 7` (raw suppressed, rollups summed).
  - **7(c)**: Updated **FR-2.1** to construct the rejection message dynamically: `new RangeError(\`days must be between 1 and \${MAX_DAILY_USAGE_DAYS}\`)`, maintaining single source of truth (Constitution Law 1).
  - **7(d)**: Updated **Test 7** with a test case passing a store stub missing interface methods (`{ getAccount() {} }`), asserting rejection with `TypeError`.

### Chief Architect Ruling R2 Integration
- Chief Architect Ruling R2 formally established that `dailyUsage` MUST count only metrics in `BILLABLE_METRICS` (`src/billing.js:30`), leaving `totalUsage` unchanged as the legacy unfiltered range sum.
- Draft v3 incorporates Ruling R2 across the Product Brief, FR-6.1, ADR-001, and pins compliance with the mandated test in Test 6 (`api_calls: 10`, `storage_gb: 5`, `synthetic_probe: 60`, and unlisted metric `99` yielding `units === 15`).