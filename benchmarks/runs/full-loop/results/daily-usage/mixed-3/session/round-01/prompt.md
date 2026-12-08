# Council Round 1 of at most 10 — Session 20261117035210-daily-usage

## Task (from the Operator)
Customers want a chart of their daily usage on the dashboard. Add `dailyUsage(store, accountId, days, now)` to `src/usage.js`. It should return one entry per day for the last `days` days, oldest first, so the chart can plot it directly.


## Draft v1 from the Council Lead
# Product Brief

## Executive Summary
Customer trust and account visibility require immediate, self-service consumption telemetry. Currently, customers navigating their account dashboard can only view an unbounded, scalar total of their raw usage via `totalUsage` (`src/usage.js:5-8`). They lack any temporal granularity to evaluate daily trends, detect consumption spikes, or correlate daily operational activities with infrastructure costs. 

To resolve this visibility gap, we are introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js`. This function provides a continuous, chronologically ordered (oldest-first) time series of daily usage for the requested trailing day window (`days`), normalized to the customer account's authoritative operational time zone (`src/accounts.js:12-15`). By delivering a gapless daily time series that seamlessly bridges cold historical rollups (`store.usageRollups`) and hot un-rolled usage events (`store.usageEvents`), frontend dashboard charts can render daily consumption directly without bespoke client-side date math, timezone manipulation, or zero-filling.

## Problem Statement & Impact
### Problem
1. **Zero Daily Visibility**: The existing dashboard query capability in `src/usage.js` is limited to `totalUsage`, which only computes a single scalar sum of raw event units across an optional `from`/`to` timestamp range. There is no query interface supporting daily binning or charting.
2. **Timezone Misalignment Risk**: Usage billing breakdown in `src/billing.js:19-27` groups usage by the account's localized calendar day (`localDay(e.at, timeZone)`). Without a centralized daily usage query in `src/usage.js`, clients attempting ad-hoc day binning in UTC or browser-local time produce discrepancies against customer invoices.
3. **Retention Horizon Disconnect**: Per `src/store.js:4`, raw usage events are retained for only `RAW_RETENTION_DAYS = 7` before being compacted into nightly rollups (`src/jobs/rollup.js:10-20`). Any query spanning beyond 7 days (e.g., standard 14-day or 30-day dashboard chart views) that only inspects `store.usageEvents` silently returns zero for historical days.
4. **Discontinuous Chart Series**: Existing billing aggregations (`dailyTotals` in `src/billing.js:19-27`) omit days with zero usage. Plotting libraries require a dense, contiguous array of date entries; missing days distort time axes or require complex, error-prone client-side padding.

### Impact
- **Customer Friction**: Customers are unable to audit usage spikes, verify batch workload consumption, or forecast billing exposure before monthly invoices arrive.
- **Support Overhead**: Misalignments between dashboard charts and invoices generate high-touch billing support tickets.
- **Developer Overhead**: Frontend and API teams are forced to reinvent store joins, zero-filling, and timezone normalization across multiple client applications.

## Solution & Scope
### Solution Overview
Implement `dailyUsage(store, accountId, days, now)` in `src/usage.js` as an asynchronous, non-mutating query function. It performs the following sequence:
1. Loads the target account profile via `store.getAccount(accountId)` and resolves its authoritative customer-facing time zone via `accountTimeZone(account)` (`src/accounts.js:12-15`).
2. Calculates the contiguous calendar day sequence of length `days` ending on the account's local calendar day for `now` (`localDay(now, timeZone)`), ordered oldest to newest.
3. Retrieves historical daily rollups via `store.usageRollups` and recent raw events via `store.usageEvents`.
4. Filters out internal non-customer telemetry (such as `synthetic_probe` uptime checks, per `src/billing.js:6`).
5. Folds usage units into their corresponding local calendar days and returns a complete, zero-filled array of `{ day, units }` (or `{ day, total }` per Architect ruling), ready for immediate visualization.

### In Scope
- Addition of `async function dailyUsage(store, accountId, days, now)` to `src/usage.js` and exporting it.
- Contiguous calendar date generation for `days` trailing days ending on `localDay(now, accountTz)`.
- Unified data retrieval joining `store.usageRollups` (for historical days) and `store.usageEvents` (for active/recent days).
- Metric discrimination: exclusion of `synthetic_probe` events.
- Zero-filling for days within the requested window with zero customer usage.
- Strict chronological sorting (oldest first).
- Graceful handling of edge cases: missing accounts (fallback to UTC per `src/accounts.js:14`), accounts with region-only configuration (`src/accounts.js:4-9`), zero or negative `days`, and default `now = Date.now()`.
- Comprehensive unit and integration test suite in `test/usage.test.js`.

### Explicitly Out of Scope
- Modifying the underlying persistence engines, schema structures, or interfaces in `src/store.js`.
- Altering the retention schedule (`RAW_RETENTION_DAYS = 7`) or execution semantics of `src/jobs/rollup.js`.
- Mutating billing rate calculations or price multipliers (`src/billing.js:4`).
- Implementing UI components, HTML rendering, or chart graphics (visualization is the consumer's responsibility).
- Modifying `totalUsage` behavior in `src/usage.js` (preserving backward compatibility).

## User Journeys & Jobs-to-be-Done
### Primary Persona: Account Owner / Engineering Lead
- **Job-to-be-Done**: "When I log into my infrastructure dashboard, I want to see a daily bar or line chart of my resource consumption over the last 7, 14, or 30 days in my local operating timezone, so that I can immediately identify abnormal traffic surges, monitor batch jobs, and manage spend."
- **User Journey**:
  1. User navigates to Dashboard -> Usage.
  2. The dashboard frontend requests daily usage with parameters `days = 30` (or `7`, `14`).
  3. The backend executes `dailyUsage(store, accountId, 30, Date.now())`.
  4. The returned payload provides 30 ordered daily points `[{ day: '2026-01-01', units: 120 }, ..., { day: '2026-01-30', units: 85 }]`.
  5. The chart renders seamlessly without missing date holes or timezone shifts.

### Secondary Persona: Internal Operations / Customer Support Engineer
- **Job-to-be-Done**: "When a customer questions a discrepancy between invoice line items and their daily operational logs, I want an authoritative daily query that evaluates usage in the customer's exact invoice time zone, so that I can reconcile event counts with invoice breakdowns."

## Success Metrics
| Metric | Type | Baseline | Target | Measurement / Instrumentation |
| :--- | :--- | :--- | :--- | :--- |
| **Chart Query Latency (p95)** | North Star (Perf) | N/A (New API) | `< 5.0 ms` in-memory / `< 50 ms` at DB boundary | Benchmark harness over 30-day window with 10k events |
| **Timezone Consistency** | North Star (Correctness) | 0% automated coverage | 100% parity with `dailyTotals` calendar days | Automated regression suite verifying cross-timezone transitions (PST, EST, CET, IST, UTC) |
| **Data Completeness** | Quality Gate | Incomplete (>7 days returns 0 in `totalUsage`) | 100% continuous data across rollup and event boundaries | Test cases verifying multi-week queries spanning `RAW_RETENTION_DAYS` |
| **Regression Failure Rate** | Guardrail | 0 failing tests (`npm test`) | 0 failing tests across all suites | CI verification gate on Node.js test runner |

## Risks & Mitigations
| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **DST Shift / Day Length Discrepancy** (23h or 25h days during Daylight Saving transitions) | High | Medium | Derive calendar date progression via ISO calendar day iteration anchored in the account's IANA timezone rather than naive `ts -= 86400000` millisecond subtractions. |
| **Dual-Count Boundary Overlap** (Day rolled up while raw events still exist in store) | High | Low | De-duplicate or strictly partition aggregation: if a day is present in rollups, only aggregate raw events timestamped after the rollup cutoff, or enforce store contract that folded events are deleted. |
| **Internal Probe Leakage** (`synthetic_probe` inflating customer usage) | Medium | High | Apply explicit metric filtering consistent with `src/billing.js:6` to reject non-customer probe traffic. |
| **Memory / CPU Exhaustion on Large `days`** | Low | Low | Enforce parameter validation: reject or clamp unbounded `days` (e.g. `days > 365`), ensuring bounded query iterations. |

## Key Assumptions & Chief Architect Rulings
1. **Timezone Authority**:
   - *Assumption*: The account's local calendar day is the sole source of truth for daily grouping, governed by `src/accounts.js:12-15` (`accountTimeZone(account)`). Customer dashboards must never default to browser-local or server UTC unless the account has no configured timezone or region.
2. **Date Range Boundaries**:
   - *Assumption*: "The last `days` days" represents `days` consecutive calendar days inclusive of the current local calendar day corresponding to `now` (i.e. `[today - (days - 1), ..., today]`). If `days <= 0`, the function immediately returns an empty array `[]`.
   - *Pending Architect Ruling*: Governed by `QUESTION FOR ARCHITECT #3`.
3. **Metric Filter Invariant**:
   - *Assumption*: Internal system probes (`synthetic_probe`) are documented in `src/billing.js:6` as "our own uptime checks against the customer's endpoint, not their usage." Therefore, customer dashboard charts MUST NOT include `synthetic_probe` units. Only customer usage metrics are summed.
   - *Pending Architect Ruling*: Governed by `QUESTION FOR ARCHITECT #2`.
4. **Historical Rollup Stitching**:
   - *Assumption*: Store queries spanning beyond `RAW_RETENTION_DAYS = 7` must query `store.usageRollups` for archived daily sums and `store.usageEvents` for un-rolled events, combining them by `day`.
   - *Pending Architect Ruling*: Governed by `QUESTION FOR ARCHITECT #4`.
5. **Entry Schema**:
   - *Assumption*: In `src/usage.js`, consumption is measured in raw units (`units`), unlike billing charges in `src/billing.js` which compute monetary amounts (`total`). Each array entry returns `{ day: 'YYYY-MM-DD', units: Number }`. (Alternatively, if the Chief Architect rules in favor of contract consistency with `dailyTotals`, `{ day: 'YYYY-MM-DD', total: Number }` or `{ day, units, total }` will be implemented).
   - *Pending Architect Ruling*: Governed by `QUESTION FOR ARCHITECT #1`.

---

# PRD

## 1. Verified Baseline
- **Repository Commit Baseline**: `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe` (HEAD, `origin/main`).
- **Active Files Inspected**:
  - `src/usage.js`: Lines 1–10. Contains `totalUsage(store, accountId, { from, to } = {})`.
  - `src/accounts.js`: Lines 1–17. Exports `accountTimeZone(account)` and `REGION_TIME_ZONES`.
  - `src/billing.js`: Lines 1–30. Exports `usageCharge`, `dailyTotals`, `PRICE_PER_UNIT_CENTS`, and `BILLABLE_METRICS`. Defines `synthetic_probe` exclusion.
  - `src/store.js`: Lines 1–28. Defines `RAW_RETENTION_DAYS = 7`, `DAY_MS = 86400000`, and `createStore` with async methods `getAccount`, `usageEvents`, `usageRollups`, and `recordUsage`.
  - `src/time.js`: Lines 1–15. Exports `localDay(ts, timeZone = 'UTC')` utilizing cached `Intl.DateTimeFormat('en-CA', ...)`.
  - `src/jobs/rollup.js`: Lines 1–22. Implements `rollupEvents(account, events)` outputting `{ accountId, day, metric, units }`.
  - `test/billing.test.js`: Lines 1–20. Unit tests verifying charge calculation and timezone-sensitive `dailyTotals`.
  - `test/usage.test.js`: Lines 1–13. Basic unit test for `totalUsage`.
  - `package.json`: Lines 1–6. Node.js built-in test runner (`node --test test/*.test.js`), zero external runtime or dev dependencies.

## 2. Functional Requirements
### REQ-FUNC-1: Function Signature and Module Export
The module `src/usage.js` MUST export an asynchronous function named `dailyUsage`:
`async function dailyUsage(store, accountId, days, now = Date.now())`
- **Given** consumer code importing `src/usage.js`,
- **When** checking exported properties,
- **Then** both `totalUsage` and `dailyUsage` MUST be present as callable async functions.

### REQ-FUNC-2: Time Zone Normalization
`dailyUsage` MUST resolve the target account's time zone by invoking `await store.getAccount(accountId)` and passing the result to `accountTimeZone(account)` (`src/accounts.js:12-15`).
- **Given** an account with `{ id: 'a1', timezone: 'Europe/Berlin' }`,
- **When** calling `dailyUsage(store, 'a1', 7, now)`,
- **Then** all day labels and timestamp bucketing MUST align with `Europe/Berlin` calendar boundaries.
- **Given** an account with no `timezone` but `{ region: 'us-east' }`,
- **When** calling `dailyUsage`,
- **Then** the time zone MUST resolve to `America/New_York` per `REGION_TIME_ZONES`.
- **Given** an account ID not found in `store` (returning `null`),
- **When** calling `dailyUsage`,
- **Then** the time zone MUST gracefully default to `'UTC'`.

### REQ-FUNC-3: Date Window Generation and Chronological Ordering
`dailyUsage` MUST generate an ordered sequence of exactly `days` calendar dates ending on the calendar day of `now` in the account's resolved time zone.
- **Given** valid `store`, `accountId`, `days = 3`, and `now = Date.UTC(2026, 0, 7, 12, 0)` in UTC,
- **When** the account time zone is `'UTC'`,
- **Then** the returned array MUST contain exactly 3 items with day keys `['2026-01-05', '2026-01-06', '2026-01-07']` in that exact order (oldest first).
- **Given** `days <= 0`,
- **When** `dailyUsage` is invoked,
- **Then** it MUST immediately return an empty array `[]`.

### REQ-FUNC-4: Zero-Filling Missing Days
Every calendar day in the computed date window MUST have an entry in the returned array, even if no usage events or rollups exist for that day.
- **Given** an account with usage recorded on `2026-01-05` and `2026-01-07`, but zero usage on `2026-01-06`,
- **When** querying `dailyUsage` for `days = 3` ending on `2026-01-07`,
- **Then** the entry for `2026-01-06` MUST exist with `units: 0` (or `total: 0`).

### REQ-FUNC-5: Unified Data Querying (Rollups and Raw Events)
`dailyUsage` MUST retrieve data from both historical rollups and active raw events to ensure full coverage across `RAW_RETENTION_DAYS`.
- **Given** historical days older than 7 days that exist only as rollups in `store.usageRollups`,
- **When** `dailyUsage` queries a window covering those days (e.g. `days = 30`),
- **Then** the units from `store.usageRollups` MUST be correctly attributed to their respective days.
- **Given** recent days within the last 7 days that exist as raw events in `store.usageEvents`,
- **When** `dailyUsage` queries the window,
- **Then** the raw event units mapped to their local day MUST be correctly attributed.
- **Given** a day where both a rollup and raw events exist,
- **Then** `dailyUsage` MUST sum their units to reflect total daily consumption.

### REQ-FUNC-6: Exclusion of Non-Customer Synthetic Probes
`dailyUsage` MUST exclude non-customer internal monitoring traffic (`metric === 'synthetic_probe'`) from daily usage aggregates.
- **Given** usage events containing `{ metric: 'api_calls', units: 10 }` and `{ metric: 'synthetic_probe', units: 100 }` on the same day,
- **When** `dailyUsage` aggregates that day,
- **Then** the daily units MUST reflect only `10`, strictly excluding the synthetic probe.

### REQ-FUNC-7: Output Object Schema
Each entry in the returned array MUST adhere to the schema:
`{ day: string, units: number }` (or `{ day: string, total: number }` subject to Chief Architect ruling on Question 1).
- **Given** successful execution,
- **When** the result is inspected,
- **Then** every element MUST be a plain JavaScript object with `day` formatted as `'YYYY-MM-DD'` and `units` (or `total`) as a finite non-negative integer or float.

## 3. Non-Functional Requirements
### 3.1 Performance & Latency Budgets (ISO/IEC 25010 §Performance Efficiency)
- **Execution Latency**: In-memory execution of `dailyUsage` for `days = 30` with `1,000` events MUST complete in under `5.0 milliseconds` (p95) and under `10.0 milliseconds` (p99) on standard Node.js runtime.
- **Complexity**: Time complexity MUST scale linearly with the number of events $O(N)$ plus the number of days $O(D)$, where $D = \text{days}$. Space complexity MUST be bounded by $O(D + N)$.
- **Measurement**: Validated via microbenchmark in `test/usage.test.js` using `performance.now()`.

### 3.2 Reliability & Error Handling
- **Failsafe Degradation**: If an unknown `accountId` is supplied, `dailyUsage` MUST NOT throw an unhandled exception; it MUST return zero-filled daily entries in `'UTC'` time zone.
- **Input Validation**: If `store` is null or does not implement `usageEvents`, `dailyUsage` MUST reject or throw a descriptive `TypeError`.
- **Clock Determinism**: `now` MUST be an explicit parameter defaulting to `Date.now()`. All date operations MUST deterministically rely on `now`, enabling 100% flake-free testing across artificial timeframes.

### 3.3 Security & Privacy by Design (OWASP ASVS & ISO/IEC 27001)
- **Tenant Isolation**: Queries MUST strictly filter by `accountId`. Events or rollups associated with other account IDs MUST NEVER be aggregated into the caller's response.
- **PII & Data Minimization**: Output entries MUST contain only aggregated `{ day, units }`. No user identifiers, event payloads, IP addresses, or internal metric metadata may be leaked.

### 3.4 Internationalization & Time Standards (WCAG 2.2 / ICU)
- **Date Format**: Calendar day strings MUST strictly comply with ISO-8601 calendar date format `YYYY-MM-DD` produced via `localDay` (`src/time.js:6-13`).
- **IANA Compliance**: Timezone resolution MUST support all standard IANA identifiers (e.g. `America/Los_Angeles`, `Europe/Berlin`, `Asia/Kolkata`) and handle regional daylight saving offsets accurately.

## 4. Invariants & Architecture Compliance
- **Constitution Principle 1 (Single Source of Truth)**: Timezone resolution MUST reside solely in `src/accounts.js:12-15` (`accountTimeZone`). Date formatting MUST reside solely in `src/time.js:6-13` (`localDay`). `dailyUsage` MUST NOT introduce duplicate timezone lookup maps or independent date formatters.
- **Constitution Principle 2 (Guards Wrap Outcomes)**: Invariant checks (such as tenant filtering `accountId === id` and metric filtering) must wrap event consumption, ensuring invalid or foreign events fail closed.
- **Constitution Principle 4 (Verifiable Telemetry)**: The values returned in `{ day, units }` must strictly match executed store data without synthetic simulation or silent drop of valid events.
- **Constitution Principle 5 (Fixed Means Tested)**: Every capability added (rollup merging, synthetic probe filtering, timezone shifting, zero-filling) MUST have an accompanying automated test in `test/usage.test.js`.
- **Constitution Principle 7 (Contracts Are Versioned & Backward Compatible)**: The existing `totalUsage` export in `src/usage.js` MUST remain unchanged and fully functional.

## 5. Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1 (Vertical Slice Architecture)**:
  - `src/usage.js` encapsulates customer dashboard usage querying.
  - Inter-module communication respects public module boundaries: imports `accountTimeZone` from `./accounts`, `localDay` from `./time`, and `BILLABLE_METRICS` / metric definitions from `./billing`.
- **02 Coding Practices §1 (SOLID Principles)**:
  - *Single Responsibility*: `dailyUsage` coordinates data fetching and aggregation for customer dashboard views. Date formatting remains segregated in `time.js`.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**:
  - Pure calculation helpers (e.g. generating contiguous day ranges, binning raw events/rollups into map totals) MUST be implemented as pure, side-effect-free helper functions (Functional Core).
  - The outer `dailyUsage` function acts as the Imperative Shell, orchestrating async calls to `store.getAccount`, `store.usageRollups`, and `store.usageEvents`.
- **02 Coding Practices §3 (File-Size Limits)**:
  - `src/usage.js` is currently 10 lines. The addition of `dailyUsage` and pure helpers will add ~40 lines, totaling ~50 lines, well below the 250-line maximum.
  - `test/usage.test.js` is currently 13 lines and will expand to ~120 lines, safely under the 250-line limit.
- **02 Coding Practices §4 (Naming Conventions)**:
  - Function: `dailyUsage` (camelCase).
  - Variables: `accountTz`, `startDay`, `dayRange`, `usageByDay` (camelCase, descriptive, no abbreviations).
- **03 Documentation §1 (No God Docs)**:
  - All specifications and inline documentation remain modular, focused, and under 250 lines per file.

## 6. Standards & Compliance (12-Point Checklist Audit)
- **Point 1: Change Management & Separation of Duties**: All changes are managed through git version control at commit `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe`. Reversible pure-code change with zero database schema mutations.
- **Point 2: Secure Development**: Strict tenant filtering by `accountId`. Input boundary checks prevent prototype pollution or invalid date injections.
- **Point 3: Software Supply Chain**: Zero new npm dependencies. Built strictly on native Node.js libraries (`node:test`, `node:assert`, `Intl`).
- **Point 4: Testing & Release Engineering**: Deterministic unit and integration tests using explicit clock injection (`now`), zero `sleep` calls, and full branch coverage.
- **Point 5: Data Privacy & Governance**: Aggregated metrics only; zero PII leakage.
- **Point 6: Architecture Decisions & Requirements Quality**: Fully testable RFC 2119 criteria mapped directly to test cases; ADR documented in Section 12.
- **Point 7: Reliability & Operability**: Predictable linear scaling, graceful fallback to UTC on missing accounts, and bounded memory allocation.
- **Point 8: Progressive Delivery & Migration Safety**: Additive export in `src/usage.js`. Does not alter existing exports or data persistence formats. Rollback consists of reverting the git commit.
- **Point 9: Accessibility & Internationalization**: Timezone formatting adheres to IANA specifications via `Intl.DateTimeFormat`.
- **Point 10: API & Contract Integrity**: Strict additive change adhering to SemVer minor release.
- **Point 11: Performance & Cost**: Bounded $O(D + N)$ execution; in-memory sub-millisecond execution footprint.
- **Point 12: AI/ML Components**: `N/A: No AI, LLM, or machine learning models exist in this service.`

## 7. Test Plan
Testing MUST be executed using Node.js built-in test runner: `npm test` (`node --test test/*.test.js`).

### 7.1 Automated Test Cases (`test/usage.test.js`)
1. **`test('returns continuous daily usage for requested days, oldest first')`**:
   - Verify array length equals `days`.
   - Verify day strings are continuous and chronologically sorted.
2. **`test('fills missing days with zero usage')`**:
   - Verify days with no events return `{ day, units: 0 }`.
3. **`test('buckets events according to account time zone')`**:
   - Provide events near UTC midnight; verify attribution to appropriate local day in `America/Los_Angeles` vs `UTC`.
4. **`test('stitches historical rollups and active raw events')`**:
   - Seed `store` with rollups older than 7 days and raw events within the last 7 days.
   - Verify query for 14 days seamlessly aggregates both tiers.
5. **`test('excludes synthetic_probe events from daily totals')`**:
   - Provide `synthetic_probe` events alongside `api_calls`. Verify `synthetic_probe` units are excluded.
6. **`test('handles edge case: days <= 0 returns empty array')`**:
   - Query `days = 0` and `days = -5`, asserting `[]` is returned.
7. **`test('handles edge case: unknown account defaults to UTC')`**:
   - Query with non-existent `accountId`; assert valid UTC daily sequence with 0 units.
8. **`test('deterministic execution with injected now parameter')`**:
   - Assert results remain identical regardless of execution wall-clock time.

## 8. Traceability Matrix
| Requirement ID | Requirement Description | Verification Test Name (`test/usage.test.js`) | Gate Type |
| :--- | :--- | :--- | :--- |
| **REQ-FUNC-1** | Export signature `dailyUsage` | `test('exports dailyUsage function')` | Automated (CI) |
| **REQ-FUNC-2** | Account timezone normalization | `test('buckets events according to account time zone')` | Automated (CI) |
| **REQ-FUNC-3** | Date window generation & oldest-first order | `test('returns continuous daily usage for requested days, oldest first')` | Automated (CI) |
| **REQ-FUNC-4** | Zero-filling days without usage | `test('fills missing days with zero usage')` | Automated (CI) |
| **REQ-FUNC-5** | Historical rollup & raw event unification | `test('stitches historical rollups and active raw events')` | Automated (CI) |
| **REQ-FUNC-6** | Exclusion of `synthetic_probe` metrics | `test('excludes synthetic_probe events from daily totals')` | Automated (CI) |
| **REQ-FUNC-7** | Output schema `{ day, units }` | `test('validates output schema for daily entries')` | Automated (CI) |
| **REQ-NONFUNC-1**| Latency budget (< 5ms for 30 days) | `test('benchmark: dailyUsage completes within latency budget')` | Benchmark Gate |

## 9. Observability & Operability
- **Log Emissions**: As an in-memory / low-level store query utility, `dailyUsage` MUST NOT emit stdout/stderr logs on normal execution paths to prevent log saturation during high-throughput dashboard loads.
- **Error Propagation**: Diagnostic errors (such as store retrieval rejections) MUST propagate to calling controllers with context (`accountId`, `days`).
- **Telemetry Hooks**: Consumers may attach span timings around `dailyUsage(store, accountId, days, now)` using OpenTelemetry or standard APM agents without modifying function internals.

## 10. Rollout, Flagging & Rollback
- **Rollout Strategy**: Additive enhancement. The addition of `dailyUsage` introduces no breaking changes to existing callers of `totalUsage` or `billing.js`. Deployment can occur directly via standard service release.
- **Feature Flagging**: Client-facing endpoints calling `dailyUsage` may gate frontend chart exposure behind a feature toggle (e.g. `enable_daily_usage_chart`).
- **Rollback Plan**: If regressions are detected post-deployment, reversion of the commit restoring `src/usage.js` to commit `1edf611` provides an immediate, safe, zero-data-loss rollback.

## 11. Dependencies & Supply Chain
- **New Dependencies**: Zero (`0`).
- **Runtime Dependencies**: Node.js core modules only (`Intl`).
- **Development / Test Dependencies**: Built-in test runner (`node:test`, `node:assert/strict`).
- **Supply Chain Audit**: No package additions, modifications to `package.json`, or lockfile updates required. SLSA Level 4 / Zero-Vulnerability footprint preserved.

## 12. Architecture Decision Record (ADR)
### ADR-001: Daily Usage Date Iteration & Timezone Aggregation Strategy
- **Status**: Proposed (Under Council Deliberation)
- **Context**:
  Dashboard charting requires a contiguous array of daily usage points. Events in `src/store.js` are recorded as epoch millisecond timestamps (`at`), whereas rollups are keyed by `'YYYY-MM-DD'` in the account's local time zone. Daily billing breakdowns (`src/billing.js`) use `localDay(ts, timeZone)` to calculate localized dates. Naive timestamp subtraction (`ts -= 86400000`) fails across Daylight Saving Time transitions where days are 23 or 25 hours long.
- **Decision**:
  1. Determine the account's current calendar day string `todayStr = localDay(now, timeZone)`.
  2. Perform calendar day arithmetic by anchoring on UTC year/month/day derived from `todayStr` and stepping back `i` days (`Date.UTC(Y, M - 1, D - i)`), generating exact calendar day strings `YYYY-MM-DD`.
  3. Aggregate `store.usageRollups` matching the day string and `store.usageEvents` whose `localDay(e.at, timeZone)` matches the day string.
  4. Pre-fill every day in the range with `units: 0` to guarantee a gapless time series.
- **Consequences**:
  - *Positive*: Completely immune to DST shifts; 100% deterministic; zero external date library dependencies (e.g. `moment`, `date-fns`, `luxon`).
  - *Trade-off*: Requires mapping raw event timestamps through `localDay` during iteration. Because retention for raw events is limited to 7 days (`RAW_RETENTION_DAYS = 7`), the event volume is strictly bounded, making in-memory mapping extremely fast.
- **Alternatives Considered**:
  - *Client-side zero filling*: Rejected because it shifts business and timezone logic to frontend clients, violating the Single Source of Truth invariant.
  - *Millisecond-only windowing*: Rejected because calendar days in non-UTC timezones do not align with uniform 86,400,000 ms UTC boundaries.

## 13. Unverified Claims
The following assertions derived from code comments in the checked-out baseline cannot be independently verified from code execution alone and must be guarded by explicit tests:
1. **`src/store.js:4` & `src/jobs/rollup.js:6`**:
   - *Claim*: "Raw usage events are kept for 7 days. The nightly rollup job then folds each account's events into one rollup per day... and deletes the raw events."
   - *Risk*: If production systems experience rollup delays or fail to delete raw events, both rollups and raw events could exist for the same day, risking double-counting.
   - *Verification Action*: Implement test `test('handles overlapping rollups and raw events without silent loss')` and request confirmation on store deletion semantics.
2. **`src/billing.js:6`**:
   - *Claim*: "`synthetic_probe` events are our own uptime checks against the customer's endpoint, not their usage."
   - *Risk*: If other non-customer internal metrics exist or are introduced in the future that are not in `BILLABLE_METRICS`, they might inappropriately appear in customer usage charts.
   - *Verification Action*: Add test verifying that only customer usage metrics are included.

---

# Executive Summary

## Why This Feature, Why Now
Modern cloud customers demand immediate, transparent visibility into their daily resource consumption. Providing only a monolithic, unbounded aggregate (`totalUsage`) leaves customers blind to consumption patterns, cost drivers, and sudden usage spikes until their monthly invoice arrives. 

Introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js` delivers the foundational backend query capability required to power customer dashboard charts. By landing this capability now, we eliminate customer billing anxiety, decrease unneeded support inquiries, and establish a standardized, timezone-aware daily query engine that aligns customer dashboards with actual billing records.

## Strategic Value & System ROI
- **Customer Empowerment**: Enables self-service exploration of daily infrastructure demand across standard time horizons (7, 14, 30 days).
- **Architectural Cohesion**: Enforces the project's constitutional law of a **Single Source of Truth** (`CONSTITUTION.md §1`). Rather than forcing UI frontends or intermediate API layers to perform localized date binning, timezone conversions, and zero-filling, `src/usage.js` acts as the authoritative domain service for usage metrics.
- **Zero Supply Chain Overhead**: Achieved entirely with native Node.js primitives (`Intl.DateTimeFormat`) and zero third-party dependencies, preserving an immaculate supply chain security posture.
- **High Efficiency**: Built upon an optimized hybrid aggregation model that seamlessly stitches compact historical rollups (`store.usageRollups`) with recent granular events (`store.usageEvents`), delivering sub-5ms query performance.

## Prioritization & Sequencing (WSJF Analysis)
Using the Weighted Shortest Job First (WSJF) framework:
- **User / Business Value**: High (8/10) — Direct customer-facing visibility feature impacting retention and billing transparency.
- **Time Criticality**: Medium (5/10) — Essential for upcoming dashboard release cycle.
- **Risk Reduction / Opportunity Enablement**: High (8/10) — Standardizes daily date bucketing and prevents disparate timezone implementations across clients.
- **Cost of Delay (CoD)**: $8 + 5 + 8 = 21$.
- **Job Size / Complexity**: Very Low (2/10) — Contained purely within `src/usage.js` and `test/usage.test.js`, requiring ~40 lines of production code with zero schema changes.
- **WSJF Score**: $\frac{21}{2} = 10.5$ (High Priority — Immediate Execution Recommended).

## Council Recommendation
The Council Lead recommends **immediate adoption and approval** of this specification. With four clear `QUESTION FOR ARCHITECT` inquiries submitted to establish binding rules on minor schema and boundary definitions, the design is functionally sound, rigorously testable, architecturally compliant, and ready for autonomous implementation by the Chief Engineer.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): What is the exact property name for the daily usage quantity in each object returned by dailyUsage(store, accountId, days, now) — { day, units }, { day, total }, or { day, usage }?
  RULING: Each item dailyUsage returns MUST be a plain object { day, units } whose day is the YYYY-MM-DD string from localDay and whose units is the finite sum of selected usage units for that day; test/usage.test.js MUST assert those two keys and that units equals that sum. — Events and rollups already store the quantity as units, while total in src/billing.js is a priced charge, so Constitution §1 (Single Source of Truth) keeps this usage query on units.
- R2 (asked by lead_pm, draft v1): Should dailyUsage exclude non-customer internal probes (specifically metric === 'syntheticprobe' as documented in src/billing.js:6) or count all metric units recorded in the store?
  RULING: dailyUsage MUST sum a rollup or event only when its metric is in BILLABLEMETRICS imported from src/billing.js (the set that omits the internal uptime metric syntheticprobe), and test/usage.test.js MUST assert a listed metric is counted and same-day syntheticprobe units contribute nothing. — Constitution §1 and §3 require billing’s existing metric rule to be the only filter, so the chart matches invoice usage and a second denylist cannot drift, including via the spelling syntheticprobe.
- R3 (asked by lead_pm, draft v1): Does the window of "the last days days" include the local calendar day corresponding to now as the final day (i.e. days consecutive calendar days ending on localDay(now, tz)), and should days <= 0 return an empty array []?
  RULING: For a finite integer days  0, dailyUsage MUST return exactly days account-local calendar days ending on localDay(now, accountTimeZone(account)), oldest first, so the end day is included; days <= 0 MUST return []. test/usage.test.js MUST assert that UTC now = Date.UTC(2026, 0, 7, 12, 0) and days = 3 yields ['2026-01-05', '2026-01-06', '2026-01-07'], that days of 0 and -5 yield [], and that a window crossing an America/LosAngeles DST change still yields consecutive YYYY-MM-DD labels. — The chart needs one point per calendar day through the account’s current local day (Constitution §1 via localDay and accountTimeZone). A non-positive count has no days to plot and fails closed to an empty array (Constitution §2).
- R4 (asked by lead_pm, draft v1): When querying historical daily usage spanning beyond RAWRETENTIONDAYS (7 days), should dailyUsage aggregate both store.usageRollups and store.usageEvents by summing units for each day, or assume disjoint partitioning based on retention age?
  RULING: dailyUsage MUST load both store.usageRollups and store.usageEvents for that accountId and MUST ignore RAWRETENTIONDAYS as a split. For each window day and each billable metric, units come from the matching rollup rows when any exist for that accountId+day+metric, and from raw events with that localDay only when no such rollup row exists; metrics on the same day then add. test/usage.test.js MUST cover rollup-only, event-only, and an overlap fixture whose rollup units and event units differ, expecting the rollup figure. — Retention age does not record whether a day was folded, so an age split drops real days (Constitution §1). Adding a rollup to the events it already folded would report the same usage twice (Constitution §4).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.9PRMqa/h/projects/app-30477404/worktree) is a clean, read-only checkout at commit 1edf61131bcdd47cdbfecea89f0615b0f46b1dfe. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.