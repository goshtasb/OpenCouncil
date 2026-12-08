# Response to Objections

### Objection 1: Reconciliation with Binding Rulings R1, R2, R4, and R5
- **Adopted in full.**
- **Rollup Precedence (R4)**: In `REQ-FUNC-7`, the former rule to sum rollup and raw event units for the same day has been removed. Following R4, for each window day and each billable metric in `BILLABLE_METRICS`, units are sourced from matching rollup rows (`store.usageRollups`) when any exist for `accountId + day + metric`; only when no rollup row exists for that combination are units sourced from raw events (`store.usageEvents`) matching `localDay(e.at, tz) === day`. Metrics on the same day are then summed.
- **Metric Allowlist (R2)**: In `REQ-FUNC-6`, Assumption 3, and throughout the draft, the metric denylist (`metric !== 'synthetic_probe'`) has been replaced with the authoritative allowlist: `BILLABLE_METRICS` imported directly from `src/billing.js:7` (`new Set(['api_calls', 'storage_gb', 'build_minutes'])`). Internal probe traffic (`synthetic_probe`, `src/billing.js:6`) is excluded automatically because it is not in `BILLABLE_METRICS`.
- **Output Schema Property Name (R1)**: In `REQ-FUNC-8`, `REQ-FUNC-9`, Assumption 5, and the Solution Overview, all alternative property names (`total`, `usage`) have been removed; per R1, each item returned MUST be a plain object `{ day, units }` where `day` is the `YYYY-MM-DD` string and `units` is the finite sum of selected units.
- **Risk Table & Unverified Claims**: In the Risk table, the dual-count mitigation has been updated to R4's rollup-precedence rule. In `Key Assumptions & Chief Architect Rulings`, rulings R1–R5 are cited as binding and finalized (removing all "Pending" notices). In `## 13. Unverified Claims`, Unverified Claim 1 has been re-scoped to reflect R4 (rollup precedence over raw events) rather than summing.

### Objection 2: Test Plan & Traceability Matrix Alignment
- **Adopted in full.**
- Added explicit fixtures to §7 Test Plan and §8 Traceability Matrix required by R4:
  1. Rollup-only day;
  2. Event-only day;
  3. Overlap day where rollup units and event units differ, asserting that rollup units win.
- Added test verifying DST transition per R3: consecutive `YYYY-MM-DD` labels across an `America/Los_Angeles` DST change.
- Added test verifying exact date window for UTC `now = Date.UTC(2026, 0, 7, 12, 0)` and `days = 3` yielding `['2026-01-05', '2026-01-06', '2026-01-07']` per R3.
- Added exact schema key assertion (`Object.keys(entry).sort()` equals `['day', 'units']`) per R1.
- Added tests for account timezone resolution across `Europe/Berlin`, `region`-only accounts (`us-east` mapping to `America/New_York`), and missing accounts defaulting to `'UTC'`.
- Synchronized §7 Test Plan and §8 Traceability Matrix names 1:1, resolving all previously orphaned test references (`'exports dailyUsage async function'`, `'returns plain objects with exact keys day and units where units equals the sum'`).
- Replaced the nondeterministic clock test with a deterministic assertion: calling `dailyUsage` twice with the same `now` parameter and store fixture yields identical, deep-equal outputs matching literal expected values.

### Objection 3: Latency NFR Determinism & Measurement Boundary
- **Adopted in full.**
- Removed the wall-clock threshold (`performance.now() < 5 ms`) from `test/usage.test.js` to eliminate CI flakiness.
- Removed the reference to `< 50 ms at DB boundary` because `src/store.js:13-26` is an in-memory test double and no remote database boundary exists in this repository.
- Replaced the CI gate with deterministic structural assertions: verifying that `getAccount`, `usageRollups`, and `usageEvents` are each called exactly once per valid `dailyUsage` call using a spy store, and verifying that the output array length equals `days`.
- Retained $O(D + N)$ time complexity and $O(D + N)$ space complexity as explicit code-review criteria. Noted an optional, non-gating standalone benchmark script `scripts/benchmark.js` for profiling outside `npm test`.

### Objection 4: Input Validation for `days` per Ruling R5
- **Adopted in full.**
- Adopted Binding Ruling R5: when `Number.isInteger(days)` is false or `days` is an integer greater than 366, `dailyUsage` MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `days`, and MUST NOT call any store method.
- When `days` is an integer $\le 0$, `dailyUsage` returns `[]` per R3 and R5.
- When `days` is an integer from $1$ through $366$ inclusive, `dailyUsage` returns an array of length `days`.
- Added tests asserting rejection with `RangeError` and zero store calls for `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`, and `367`, as well as resolving an array of length 366 for `days = 366`.

### Objection 5: Store Query Bounds & Window Filtering
- **Adopted in full.**
- Specified exact store query parameters:
  - `store.usageRollups(accountId, { fromDay: window[0], toDay: window[days - 1] })`, where `window[0]` is the earliest calendar day and `window[days - 1]` is the latest calendar day.
  - `store.usageEvents(accountId)` is called without millisecond bounds (relying on default `from = -Infinity, to = Infinity` per `src/store.js:17-18`), preventing duplicated timezone edge calculations (Constitution §1).
  - In-memory event filtering: an event is counted only if its `localDay(e.at, tz)` is in the generated `window` set. Events timestamped before or after the calendar window days (including future timestamps) are excluded.
- Added test: `test('ignores raw events timestamped before or after the window days')`.

### Objection 6: Error Handling Specification
- **Adopted in full.**
- Dropped the vague `TypeError` requirement for invalid stores.
- Specified that rejections from underlying store methods (`getAccount`, `usageRollups`, `usageEvents`) propagate directly and unchanged to the caller.
- Dropped the requirement for error wrapping in §3.2 and §9, aligning with standard async error propagation.
- Added test: `test('propagates store rejections unchanged when usageEvents rejects')`.

### Objection 7: Audit of Compliance Claims & Constitution §4
- **Adopted in full.**
- Removed all unmeasurable, inapplicable compliance claims: "SLSA Level 4" (no build/provenance pipeline exists), "full branch coverage" (no coverage tool in `package.json:5`), "sub-millisecond execution footprint" (conflicted with §3.1), and unverified references to ISO/IEC 27001 and prototype pollution.
- Replaced each point in Section 6 with verifiable facts and named tests in this repository, citing `package.json` (`node --test test/*.test.js`), input boundary validation via `RangeError`, tenant isolation via `accountId` filtering, and zero third-party dependencies.

### Objection 8: Document Accuracy, Placement, and Known Divergences
- **Adopted in full.**
- Corrected the citation of `dailyTotals` to `src/billing.js:20-28` (was 19-27).
- Clarified ADR placement: per 03 Documentation §4, formal ADRs in `/docs/adrs/` are reserved for major architectural decisions and cross-cutting libraries. For this small, self-contained, reversible query function in `src/usage.js`, the architectural decision and rationale are recorded directly within Section 12 of the PRD.
- Explicitly documented the **known divergence** with `totalUsage` under "Explicitly Out of Scope": `totalUsage` (`src/usage.js:5-10`) sums all raw events including `synthetic_probe` and ignores rollups. Per Constitution §7, preserving backward compatibility requires leaving `totalUsage` unmodified. This divergence is explicitly documented for dashboard authors.
- Explicitly documented **rollup timezone immutability**: rollup day keys are fixed in the account's operational timezone at the time `rollupEvents` runs (`src/jobs/rollup.js:10,13`). If an account changes time zone later, historical rollups are not re-bucketed. This is documented under Assumptions and Out of Scope.