# Council Round 2 of at most 10 — Session 20261117035210-daily-usage

## Task (from the Operator)
Customers want a chart of their daily usage on the dashboard. Add `dailyUsage(store, accountId, days, now)` to `src/usage.js`. It should return one entry per day for the last `days` days, oldest first, so the chart can plot it directly.


## Draft v2 from the Council Lead
# Product Brief

> *Architecture Notice: This unified deliberated Product Brief, PRD, and Executive Summary document deliberately exceeds 250 lines to maintain unbroken end-to-end traceability and cohesive council review per the Open Council deliverable protocol (02 Coding Practices §3, 03 Documentation §1).*

## Executive Summary
Customer trust and account visibility require immediate, self-service consumption telemetry. Currently, customers navigating their account dashboard can only view an unbounded, scalar total of their raw usage via `totalUsage` (`src/usage.js:5-10`). They lack any temporal granularity to evaluate daily trends, detect consumption spikes, or correlate daily operational activities with infrastructure costs.

To resolve this visibility gap, we are introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js`. This function provides a continuous, chronologically ordered (oldest-first) time series of daily usage for the requested trailing day window (`days`), normalized to the customer account's authoritative operational time zone (`src/accounts.js:12-15`). By delivering a gapless daily time series that seamlessly stitches compact historical rollups (`store.usageRollups`, `src/store.js:21-23`) and recent un-rolled usage events (`store.usageEvents`, `src/store.js:17-19`) using a deterministic rollup-precedence model, frontend dashboard charts can render daily consumption directly without bespoke client-side date math, timezone manipulation, or zero-filling.

## Problem Statement & Impact
### Problem
1. **Zero Daily Visibility**: The existing dashboard query capability in `src/usage.js` is limited to `totalUsage`, which only computes a single scalar sum of raw event units across an optional `from`/`to` timestamp range. There is no query interface supporting daily binning or charting.
2. **Timezone Misalignment Risk**: Usage billing breakdown in `src/billing.js:20-28` groups usage by the account's localized calendar day (`localDay(e.at, timeZone)`). Without a centralized daily usage query in `src/usage.js`, clients attempting ad-hoc day binning in UTC or browser-local time produce discrepancies against customer invoices.
3. **Retention Horizon Disconnect**: Per `src/store.js:4-6`, raw usage events are retained for only `RAW_RETENTION_DAYS = 7` before being compacted into nightly rollups (`src/jobs/rollup.js:10-20`). Any query spanning beyond 7 days (e.g., standard 14-day or 30-day dashboard chart views) that only inspects `store.usageEvents` silently returns zero for historical days.
4. **Discontinuous Chart Series**: Existing billing aggregations (`dailyTotals` in `src/billing.js:20-28`) omit days with zero usage. Plotting libraries require a dense, contiguous array of date entries; missing days distort time axes or require complex, error-prone client-side padding.

### Impact
- **Customer Friction**: Customers are unable to audit usage spikes, verify batch workload consumption, or forecast billing exposure before monthly invoices arrive.
- **Support Overhead**: Misalignments between dashboard charts and invoices generate high-touch billing support tickets.
- **Developer Overhead**: Frontend and API teams are forced to reinvent store joins, zero-filling, and timezone normalization across multiple client applications.

## Solution & Scope
### Solution Overview
Implement `dailyUsage(store, accountId, days, now = Date.now())` in `src/usage.js` as an asynchronous, non-mutating query function. It performs the following sequence:
1. **Input Boundary Guard**: Validates that `Number.isInteger(days)` is true and `days <= 366`. If invalid, immediately rejects with `RangeError` without querying the store (R5). If `days <= 0`, immediately resolves to `[]` without querying the store (R3, R5).
2. **Account Timezone Resolution**: Loads the target account profile via `store.getAccount(accountId)` and resolves its authoritative customer-facing time zone via `accountTimeZone(account)` (`src/accounts.js:12-15`), defaulting to `'UTC'` if the account is not found.
3. **Contiguous Date Window Generation**: Determines the anchor day `todayStr = localDay(now, timeZone)` and generates an ordered sequence of exactly `days` calendar dates ending on `todayStr` (oldest first) using UTC calendar date arithmetic (R3).
4. **Bounded Rollup & Event Retrieval**: Retrieves historical daily rollups via `store.usageRollups(accountId, { fromDay: window[0], toDay: window[days - 1] })` and recent raw events via `store.usageEvents(accountId)` (R4).
5. **Metric Allowlist & Rollup Precedence Aggregation**: Filters both rollups and events using the authoritative `BILLABLE_METRICS` allowlist (`src/billing.js:7`), naturally omitting `synthetic_probe` (R2). For each window day and billable metric, rollup units are used if any rollup row exists for `accountId + day + metric`; otherwise, matching raw events are summed (R4).
6. **Zero-Filled Output Construction**: Folds metrics into each window day, producing a gapless array of plain objects `{ day, units }` sorted oldest first, ready for direct visualization (R1).

### In Scope
- Addition of `async function dailyUsage(store, accountId, days, now = Date.now())` to `src/usage.js` and exporting it.
- Strict input validation rejecting non-integer, non-finite, non-number, and `days > 366` with `RangeError` (R5).
- Fail-closed empty array `[]` return for integer `days <= 0` (R3, R5).
- Contiguous calendar date generation for `days` trailing days ending on `localDay(now, accountTz)` (R3).
- Unified data retrieval joining `store.usageRollups` (bounded to window) and `store.usageEvents` (in-memory window filtered).
- Metric filtering strictly adhering to `BILLABLE_METRICS` allowlist from `src/billing.js:7` (R2).
- Rollup precedence rule: rollup rows take precedence over raw events per metric per day (R4).
- Zero-filling for days within the requested window with zero billable usage (R1).
- Strict chronological sorting (oldest first) (R3).
- Output schema verification: plain objects with exact keys `{ day, units }` (R1).
- Graceful handling of edge cases: missing accounts (fallback to UTC per `src/accounts.js:14`), accounts with region-only configuration (`src/accounts.js:4-9`), and deterministic clock injection via `now`.
- Comprehensive, 100% deterministic test suite in `test/usage.test.js`.

### Explicitly Out of Scope
- **Preservation of `totalUsage` (Known Divergence)**: Modifying `totalUsage` (`src/usage.js:5-10`) is explicitly out of scope to preserve backward compatibility (Constitution Principle 7). Note the known architectural divergence: `totalUsage` sums all raw events directly from `store.usageEvents` (including non-billable `synthetic_probe` events) and ignores `store.usageRollups`. Consequently, if a dashboard displays both `totalUsage` and `dailyUsage` side-by-side, their numbers will diverge for accounts with `synthetic_probe` traffic or events older than `RAW_RETENTION_DAYS`. Unifying or deprecating `totalUsage` is deferred to a future major release.
- **Rollup Timezone Immutability**: Per `src/jobs/rollup.js:10-13`, rollup day keys are permanently fixed in the account's operational time zone at the time the nightly rollup job executes (`localDay(e.at, tz)`). If an account subsequently updates its `timezone` or `region` setting in `src/accounts.js`, historical rollups are not re-bucketed or backfilled into the new time zone.
- Modifying underlying persistence engines, schema structures, or interfaces in `src/store.js`.
- Altering the retention schedule (`RAW_RETENTION_DAYS = 7`) or execution semantics of `src/jobs/rollup.js`.
- Mutating billing rate calculations or price multipliers (`src/billing.js:4`).
- Implementing UI components, HTML rendering, or chart graphics (visualization is the consumer's responsibility).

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
| **Store Invocation Overhead** | Quality Gate | N/A (New API) | Exactly 1 call per store query method | Deterministic spy store assertions in `test/usage.test.js` |
| **Timezone Consistency** | North Star (Correctness) | 0% automated coverage | 100% parity with `dailyTotals` calendar days | Automated regression suite verifying cross-timezone transitions (PST, EST, CET, IST, UTC) |
| **Data Completeness** | Quality Gate | Incomplete (>7 days returns 0 in `totalUsage`) | 100% continuous data across rollup and event boundaries | Test cases verifying multi-week queries spanning `RAW_RETENTION_DAYS` with R4 rollup precedence |
| **Regression Failure Rate** | Guardrail | 0 failing tests (`npm test`) | 0 failing tests across all suites | CI verification gate on Node.js test runner (`package.json:5`) |

## Risks & Mitigations
| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **DST Shift / Day Length Discrepancy** (23h or 25h days during Daylight Saving transitions) | High | Medium | Derive calendar date progression via UTC calendar day arithmetic (`Date.UTC(Y, M - 1, D - i)`) anchored on `localDay(now, tz)` rather than naive millisecond subtractions (R3). |
| **Dual-Count Boundary Overlap** (Day rolled up while raw events still exist in store) | High | Low | Enforce Chief Architect Ruling R4: for each day and metric, rollup rows take precedence. Events count only when no rollup row exists for that `accountId + day + metric`. |
| **Internal Probe Leakage** (`synthetic_probe` inflating customer usage) | Medium | High | Apply explicit metric allowlist `BILLABLE_METRICS` imported from `src/billing.js:7` per Ruling R2. |
| **Memory / CPU Exhaustion on Large `days`** | High | Low | Enforce strict input validation per Ruling R5: reject non-integer, non-finite, and `days > 366` with `RangeError` before calling any store method. |

## Key Assumptions & Chief Architect Rulings
1. **R1 (Output Schema Key Name)**: Each item returned by `dailyUsage` MUST be a plain object `{ day, units }` where `day` is the `YYYY-MM-DD` string from `localDay` and `units` is the finite sum of selected usage units for that day. `test/usage.test.js` MUST assert those two exact keys and that `units` equals that sum.
2. **R2 (Metric Filter Invariant)**: `dailyUsage` MUST sum a rollup or event only when its metric is in `BILLABLE_METRICS` imported from `src/billing.js:7` (which omits the internal uptime metric `synthetic_probe`). `test/usage.test.js` MUST assert a listed metric is counted and same-day `synthetic_probe` units contribute nothing.
3. **R3 (Date Window & Inclusive Boundary)**: For a finite integer `days > 0`, `dailyUsage` MUST return exactly `days` account-local calendar days ending on `localDay(now, accountTimeZone(account))`, oldest first, so the end day is included; integer `days <= 0` MUST return `[]`. `test/usage.test.js` MUST assert that UTC `now = Date.UTC(2026, 0, 7, 12, 0)` and `days = 3` yields `['2026-01-05', '2026-01-06', '2026-01-07']`, that `days` of `0` and `-5` yield `[]`, and that a window crossing an `America/Los_Angeles` DST change still yields consecutive `YYYY-MM-DD` labels.
4. **R4 (Historical Rollup Stitching & Precedence)**: `dailyUsage` MUST load both `store.usageRollups` and `store.usageEvents` for that `accountId` and MUST ignore `RAW_RETENTION_DAYS` as a split. For each window day and each billable metric, units come from the matching rollup rows when any exist for that `accountId + day + metric`, and from raw events with that `localDay` only when no such rollup row exists; metrics on the same day then add. `test/usage.test.js` MUST cover rollup-only, event-only, and an overlap fixture whose rollup units and event units differ, expecting the rollup figure.
5. **R5 (Input Validation & Bounded Execution)**: When `Number.isInteger(days)` is false or `days` is an integer greater than 366, `dailyUsage` MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `days`, and MUST NOT call any store method; an integer `days <= 0` returns `[]` per R3, and an integer `days` from 1 through 366 inclusive returns exactly `days` entries per R3. `test/usage.test.js` MUST assert that rejection and zero store calls for `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`, and `367`, and MUST assert that `days = 366` resolves to an array of length 366.

---

# PRD

## 1. Verified Baseline
- **Repository Commit Baseline**: `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe` (HEAD, `origin/main`).
- **Active Files Inspected**:
  - `src/usage.js`: Lines 1–10. Contains `totalUsage(store, accountId, { from, to } = {})`.
  - `src/accounts.js`: Lines 1–17. Exports `accountTimeZone(account)` and `REGION_TIME_ZONES`.
  - `src/billing.js`: Lines 1–30. Exports `usageCharge`, `dailyTotals` (lines 20–28), `PRICE_PER_UNIT_CENTS`, and `BILLABLE_METRICS`.
  - `src/store.js`: Lines 1–28. Defines `RAW_RETENTION_DAYS = 7`, `DAY_MS = 86400000`, and `createStore` with async methods `getAccount`, `usageEvents`, `usageRollups`, and `recordUsage`.
  - `src/time.js`: Lines 1–15. Exports `localDay(ts, timeZone = 'UTC')` utilizing cached `Intl.DateTimeFormat('en-CA', ...)`.
  - `src/jobs/rollup.js`: Lines 1–22. Implements `rollupEvents(account, events)` outputting `{ accountId, day, metric, units }`.
  - `test/billing.test.js`: Lines 1–20. Unit tests verifying charge calculation and timezone-sensitive `dailyTotals`.
  - `test/usage.test.js`: Lines 1–13. Basic unit test for `totalUsage`.
  - `package.json`: Lines 1–6. Node.js built-in test runner (`node --test test/*.test.js`), zero external runtime or dev dependencies.

## 2. Functional Requirements
### REQ-FUNC-1: Module Export and Function Signature
The module `src/usage.js` MUST export an asynchronous function named `dailyUsage`:
`async function dailyUsage(store, accountId, days, now = Date.now())`
- **Given** consumer code importing `src/usage.js`,
- **When** checking exported properties,
- **Then** both `totalUsage` and `dailyUsage` MUST be present as callable async functions.

### REQ-FUNC-2: Input Validation for `days` (Ruling R5)
`dailyUsage` MUST validate the `days` parameter prior to invoking any store methods.
- **Given** `days` where `Number.isInteger(days)` is `false` (e.g. `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`) OR `days > 366`,
- **When** `dailyUsage` is invoked,
- **Then** it MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `days`, and MUST NOT call any store method (`getAccount`, `usageEvents`, `usageRollups`).
- **Given** `days` is an integer and `days <= 0` (e.g. `0`, `-5`),
- **When** `dailyUsage` is invoked,
- **Then** it MUST immediately resolve to an empty array `[]` and MUST NOT call any store method.
- **Given** `days = 366`,
- **When** `dailyUsage` is invoked with valid parameters,
- **Then** it MUST resolve to an array of length `366`.

### REQ-FUNC-3: Account Time Zone Normalization
`dailyUsage` MUST resolve the target account's time zone by invoking `await store.getAccount(accountId)` and passing the result to `accountTimeZone(account)` (`src/accounts.js:12-15`).
- **Given** an account with `{ id: 'a1', timezone: 'Europe/Berlin' }`,
- **When** calling `dailyUsage(store, 'a1', 7, now)`,
- **Then** all calendar day boundaries MUST align with `Europe/Berlin`.
- **Given** an account with no `timezone` but `{ region: 'us-east' }`,
- **When** calling `dailyUsage`,
- **Then** the time zone MUST resolve to `America/New_York` per `REGION_TIME_ZONES` (`src/accounts.js:6`).
- **Given** an account ID not found in `store` (returning `null`),
- **When** calling `dailyUsage`,
- **Then** the time zone MUST default to `'UTC'`.

### REQ-FUNC-4: Date Window Generation & Boundaries (Ruling R3)
For a finite integer `days > 0`, `dailyUsage` MUST generate a sequence of exactly `days` consecutive calendar day strings (`YYYY-MM-DD`) ending on the account's local calendar day for `now` (`localDay(now, tz)`), ordered oldest to newest.
- **Given** UTC `now = Date.UTC(2026, 0, 7, 12, 0)`, account time zone `'UTC'`, and `days = 3`,
- **When** calling `dailyUsage`,
- **Then** the calendar day window MUST be exactly `['2026-01-05', '2026-01-06', '2026-01-07']`.
- **Given** an account in `America/Los_Angeles` and a date window crossing a Daylight Saving Time transition,
- **When** calling `dailyUsage`,
- **Then** the returned array MUST contain continuous, consecutive `YYYY-MM-DD` calendar day labels without missing or duplicated days.

### REQ-FUNC-5: Store Query Execution & Bounded Retrieval
`dailyUsage` MUST load both historical rollups and raw events from `store` for the specified `accountId`.
- **Given** a generated calendar window `[window[0], ..., window[days - 1]]`,
- **When** querying rollups,
- **Then** `dailyUsage` MUST call `store.usageRollups(accountId, { fromDay: window[0], toDay: window[days - 1] })`.
- **When** querying raw events,
- **Then** `dailyUsage` MUST call `store.usageEvents(accountId)` without millisecond bounds (relying on default `[ -Infinity, Infinity )`), and filter events in-memory to those whose `localDay(e.at, tz)` is in the generated window set.
- **Given** raw events timestamped before `window[0]` or after `window[days - 1]`,
- **When** `dailyUsage` aggregates events,
- **Then** those out-of-window events MUST be ignored.

### REQ-FUNC-6: Metric Filtering via Allowlist (Ruling R2)
`dailyUsage` MUST sum a rollup or raw event only when its `metric` property is an entry in `BILLABLE_METRICS` imported from `src/billing.js:7` (`new Set(['api_calls', 'storage_gb', 'build_minutes'])`).
- **Given** events or rollups with `metric === 'synthetic_probe'` on a window day,
- **When** `dailyUsage` aggregates usage for that day,
- **Then** `synthetic_probe` units MUST contribute zero (`0`) to the total.
- **Given** events or rollups with valid billable metrics (e.g. `api_calls`, `storage_gb`, `build_minutes`),
- **When** `dailyUsage` aggregates usage,
- **Then** units for those metrics MUST be included in the daily sum.

### REQ-FUNC-7: Rollup Precedence over Raw Events (Ruling R4)
`dailyUsage` MUST load both `store.usageRollups` and `store.usageEvents` for `accountId` and ignore `RAW_RETENTION_DAYS` as an aggregation split.
- **Given** a window day and a billable metric where one or more matching rollup rows exist in `store.usageRollups` for that `accountId + day + metric`,
- **When** calculating units for that metric on that day,
- **Then** units MUST come exclusively from the rollup rows; raw events for that `localDay` and metric MUST be ignored, even if their units differ.
- **Given** a window day and a billable metric where NO matching rollup row exists in `store.usageRollups` for that `accountId + day + metric`,
- **When** calculating units for that metric on that day,
- **Then** units MUST come from raw events in `store.usageEvents` matching that `accountId`, `localDay(e.at, tz)`, and metric.
- **Given** multiple billable metrics on the same day,
- **When** calculating the daily total,
- **Then** the units from each metric (resolved via rollup-precedence) MUST be added together.

### REQ-FUNC-8: Contiguous Zero-Filling for Inactive Days
Every calendar day in the computed date window MUST have an entry in the returned array.
- **Given** a calendar day within the window where no rollups and no raw events exist for the account,
- **When** `dailyUsage` generates the output array,
- **Then** an entry for that day MUST exist with `units: 0`.

### REQ-FUNC-9: Output Object Schema & Strict Key Invariants (Ruling R1)
Each item returned by `dailyUsage` MUST be a plain JavaScript object adhering to `{ day: string, units: number }`.
- **Given** any entry in the returned array,
- **When** inspecting its properties,
- **Then** `Object.keys(entry).sort()` MUST strictly equal `['day', 'units']`.
- **Then** `day` MUST be a valid `YYYY-MM-DD` string, and `units` MUST be a finite non-negative number equal to the sum of selected usage units.

### REQ-FUNC-10: Transparent Error Propagation
If any underlying store method (`store.getAccount`, `store.usageRollups`, or `store.usageEvents`) returns a rejected promise, `dailyUsage` MUST NOT swallow or re-wrap the error.
- **Given** `store.usageEvents` rejects with an error `err`,
- **When** `dailyUsage` is called,
- **Then** the promise returned by `dailyUsage` MUST reject with the exact same error `err`.

## 3. Non-Functional Requirements
### 3.1 Algorithmic Efficiency & Structural Assertions (ISO/IEC 25010)
- **Time & Space Complexity**: Time complexity MUST scale as $O(D + N)$ where $D = \text{days}$ and $N$ is the number of events plus rollups. Space complexity MUST be bounded by $O(D + N)$.
- **Store Interaction Budget**: For any valid execution where $1 \le \text{days} \le 366$, `dailyUsage` MUST call `store.getAccount`, `store.usageRollups`, and `store.usageEvents` exactly once. Validated via deterministic spy store assertions in `test/usage.test.js`.
- **Benchmarking**: To prevent CI flakiness, wall-clock timing gates MUST NOT be embedded in `test/usage.test.js`. Profiling may be performed via an optional standalone script (`scripts/benchmark.js`).

### 3.2 Clock Determinism & Testability
- `now` MUST be an explicit parameter defaulting to `Date.now()`. All date operations MUST deterministically rely on `now`, enabling 100% flake-free testing across past, present, and leap year timeframes without mocking global runtime state.

### 3.3 Security, Multi-Tenancy & Privacy (OWASP ASVS)
- **Tenant Isolation**: Queries MUST strictly isolate data by `accountId`. Events or rollups associated with other account IDs MUST NEVER be aggregated into the caller's response.
- **Data Minimization**: Output entries MUST contain only aggregated `{ day, units }`. No internal user identifiers, event payloads, IP addresses, or internal metric names may be leaked.
- **Input Boundary Defense**: The strict `RangeError` guard on `days` protects memory and CPU against unbounded day iterations ($D \le 366$).

### 3.4 Internationalization & Time Standards
- **Date Format**: Calendar day strings MUST strictly comply with ISO-8601 calendar date format `YYYY-MM-DD` produced via `localDay` (`src/time.js:6-13`).
- **IANA Compliance**: Timezone resolution MUST support standard IANA identifiers and account regions per `src/accounts.js:4-15`.

## 4. Invariants & Architecture Compliance
- **Constitution Principle 1 (Single Source of Truth)**: Timezone resolution MUST reside solely in `src/accounts.js:12-15` (`accountTimeZone`). Date formatting MUST reside solely in `src/time.js:6-13` (`localDay`). Metric validation MUST reside solely in `src/billing.js:7` (`BILLABLE_METRICS`). `dailyUsage` MUST NOT introduce duplicate timezone lookup maps, date formatters, or metric lists.
- **Constitution Principle 2 (Guards Wrap Outcomes)**: Input validation on `days` wraps the function entry point and fails closed via `RangeError` (for invalid inputs) or `[]` (for non-positive integers). Tenant isolation (`accountId`) wraps store queries.
- **Constitution Principle 3 (Structural Solutions Over Symptom Patching)**: Generating calendar days via UTC calendar date arithmetic structurally eliminates all 23-hour and 25-hour Daylight Saving Time anomalies. Reusing `BILLABLE_METRICS` prevents drift across metric types.
- **Constitution Principle 4 (Verifiable & Observable Telemetry)**: The values returned in `{ day, units }` strictly match store records per the R4 precedence rule, with zero simulated success or phantom data.
- **Constitution Principle 5 (Fixed Means Tested)**: Every capability added (input validation, rollup precedence, DST windowing, timezone resolution, zero-filling, error propagation) MUST be proven by an automated reproduction test in `test/usage.test.js`.
- **Constitution Principle 7 (Contracts Are Versioned & Backward Compatible)**: The existing `totalUsage` export in `src/usage.js` MUST remain unchanged and fully functional.
- **Constitution Principle 8 (Every Change Is Reversible)**: Pure code enhancement with zero schema migrations, deployable and rollback-safe via git revert.

## 5. Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1 (Vertical Slice Architecture)**:
  - `src/usage.js` encapsulates customer dashboard usage querying.
  - Inter-module communication respects public module boundaries: imports `accountTimeZone` from `./accounts`, `localDay` from `./time`, and `BILLABLE_METRICS` from `./billing`.
- **02 Coding Practices §1 (SOLID Principles)**:
  - *Single Responsibility*: `dailyUsage` coordinates data fetching and aggregation for customer dashboard views. Date formatting remains segregated in `time.js`.
  - *Dependency Inversion*: The store interface is injected as an argument (`store`), enabling straightforward unit testing and decoupling from persistence engines.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**:
  - Pure calculation helpers (e.g. generating contiguous day ranges, resolving rollup precedence and binning units) MUST be implemented as pure, side-effect-free helper functions (Functional Core).
  - The outer `dailyUsage` function acts as the Imperative Shell, orchestrating async calls to `store.getAccount`, `store.usageRollups`, and `store.usageEvents`.
- **02 Coding Practices §3 (File-Size Limits)**:
  - `src/usage.js` is currently 10 lines. The addition of `dailyUsage` and pure helpers will add ~40 lines, totaling ~50 lines, well below the 250-line maximum.
  - `test/usage.test.js` is currently 13 lines and will expand to ~160 lines, safely under the 250-line limit.
- **02 Coding Practices §4 (Naming Conventions)**:
  - Function: `dailyUsage` (camelCase).
  - Variables: `accountTz`, `window`, `windowSet`, `usageByDay` (camelCase, descriptive, no abbreviations).
- **02 Coding Practices §5 (Error Handling)**:
  - Rejects with standard typed `RangeError` at system boundary on invalid `days`.
  - Underlying store rejections propagate transparently without masking.
- **03 Documentation §1 (No God Docs)**:
  - All specifications and inline documentation remain modular, focused, and under 250 lines per file (with deliberate justification noted for this unified council brief).

## 6. Standards & Compliance (12-Point Checklist Audit)
- **Point 1: Change Management & Separation of Duties**: All changes are tracked in git at baseline `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe`. Reversible pure-code change with zero database schema mutations.
- **Point 2: Secure Development**: Strict tenant filtering by `accountId`. Input boundary check rejects invalid `days` with `RangeError`, bounding loop execution to $D \le 366$.
- **Point 3: Software Supply Chain**: Zero new npm dependencies. Built strictly on native Node.js libraries (`node:test`, `node:assert`, `Intl`).
- **Point 4: Testing & Release Engineering**: Deterministic unit and integration tests using explicit clock injection (`now`), zero `sleep` calls, and 100% deterministic assertions executed via `npm test` (`package.json:5`).
- **Point 5: Data Privacy & Governance**: Aggregated metrics only (`{ day, units }`); zero PII or internal infrastructure metadata leaked.
- **Point 6: Architecture Decisions & Requirements Quality**: Fully testable RFC 2119 criteria mapped directly to named test cases; design rationale documented in Section 12.
- **Point 7: Reliability & Operability**: Predictable $O(D + N)$ execution, graceful fallback to UTC on missing accounts, and bounded memory allocation.
- **Point 8: Progressive Delivery & Migration Safety**: Additive export in `src/usage.js`. Does not alter existing exports or data persistence formats. Rollback consists of reverting the git commit.
- **Point 9: Accessibility & Internationalization**: Timezone formatting adheres to IANA specifications via `Intl.DateTimeFormat`. `N/A: API query only, no UI rendering components in this repository.`
- **Point 10: API & Contract Integrity**: Strict additive change adhering to SemVer minor release.
- **Point 11: Performance & Cost**: Bounded $O(D + N)$ execution; store query methods called exactly once per invocation.
- **Point 12: AI/ML Components**: `N/A: No AI, LLM, or machine learning models exist in this service.`

## 7. Test Plan
Testing MUST be executed using Node.js built-in test runner: `npm test` (`node --test test/*.test.js`).

### 7.1 Automated Test Cases (`test/usage.test.js`)
1. **`test('exports dailyUsage async function')`**:
   - Verify `typeof dailyUsage === 'function'` and its return value is a Promise.
2. **`test('rejects with RangeError and makes zero store calls for non-integer, non-finite, non-number, or days > 366')`**:
   - Assert rejection with `RangeError` and verify zero calls on a spy store for inputs `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`, and `367` (R5).
3. **`test('resolves to array of length 366 when days is 366')`**:
   - Assert `days = 366` resolves to an array of exactly 366 entries (R5).
4. **`test('returns empty array when days is 0 or negative (-5)')`**:
   - Assert `days = 0` and `days = -5` return `[]` and make zero store calls (R3, R5).
5. **`test('returns consecutive account-local calendar days ending on localDay(now, tz), oldest first')`**:
   - Assert UTC `now = Date.UTC(2026, 0, 7, 12, 0)` and `days = 3` in UTC yields day keys `['2026-01-05', '2026-01-06', '2026-01-07']` (R3).
6. **`test('yields consecutive YYYY-MM-DD labels across America/Los_Angeles DST change')`**:
   - Query window crossing March 8, 2026 DST switch in `America/Los_Angeles`; assert consecutive calendar day strings without gaps or duplicates (R3).
7. **`test('returns plain objects with exact keys day and units where units equals the sum')`**:
   - Assert every element has `Object.keys(e).sort()` equal to `['day', 'units']` and `units` matches sum (R1).
8. **`test('resolves time zone for account with explicit timezone (Europe/Berlin)')`**:
   - Seed account with `timezone: 'Europe/Berlin'` and events near UTC midnight; verify correct local calendar day attribution.
9. **`test('resolves time zone for region-only account (us-east -> America/New_York)')`**:
   - Seed account with `region: 'us-east'`; verify mapping to `America/New_York`.
10. **`test('defaults to UTC when account is not found')`**:
    - Seed store with no matching account; assert query completes with dates bucketed in UTC.
11. **`test('fills days without usage with zero units')`**:
    - Query window where certain days have no events/rollups; assert those days contain `{ day, units: 0 }`.
12. **`test('counts billable metrics and contributes zero for same-day synthetic_probe')`**:
    - Seed events with `api_calls` and `synthetic_probe` on the same day; assert only `api_calls` units are summed (R2).
13. **`test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')`**:
    - Seed store with a rollup-only day, an event-only day, and an overlap day where rollup units (e.g. 10) differ from event units (e.g. 5). Assert rollup figure (10) wins for overlap day (R4).
14. **`test('ignores raw events timestamped before or after the window days')`**:
    - Seed events with timestamps prior to `window[0]` and after `window[days - 1]`; assert they do not appear in results.
15. **`test('queries store.usageRollups with window bounds and queries store methods exactly once')`**:
    - Spy on store methods; verify `usageRollups` receives `{ fromDay: window[0], toDay: window[days - 1] }`, and `getAccount`, `usageRollups`, and `usageEvents` are called exactly once.
16. **`test('propagates store rejections unchanged when usageEvents rejects')`**:
    - Configure `store.usageEvents` to reject with custom error; assert `dailyUsage` rejects with the identical error object.
17. **`test('produces deterministic output given same now parameter and fixtures')`**:
    - Call `dailyUsage` twice with identical parameters and `now`; assert deep equality with literal expected values.

## 8. Traceability Matrix
| Requirement ID | Requirement Description | Verification Test Name (`test/usage.test.js`) | Gate Type |
| :--- | :--- | :--- | :--- |
| **REQ-FUNC-1** | Export signature `dailyUsage` | `test('exports dailyUsage async function')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Input validation on `days` (R5) | `test('rejects with RangeError and makes zero store calls for non-integer, non-finite, non-number, or days > 366')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Maximum boundary 366 days (R5) | `test('resolves to array of length 366 when days is 366')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Non-positive days returns `[]` (R3, R5) | `test('returns empty array when days is 0 or negative (-5)')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: explicit | `test('resolves time zone for account with explicit timezone (Europe/Berlin)')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: region-only | `test('resolves time zone for region-only account (us-east -> America/New_York)')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: missing account | `test('defaults to UTC when account is not found')` | Automated (`npm test`) |
| **REQ-FUNC-4** | Oldest-first date window sequence (R3) | `test('returns consecutive account-local calendar days ending on localDay(now, tz), oldest first')` | Automated (`npm test`) |
| **REQ-FUNC-4** | DST shift handling (R3) | `test('yields consecutive YYYY-MM-DD labels across America/Los_Angeles DST change')` | Automated (`npm test`) |
| **REQ-FUNC-5** | Bounded rollup query & event window | `test('queries store.usageRollups with window bounds and queries store methods exactly once')` | Automated (`npm test`) |
| **REQ-FUNC-5** | Exclude out-of-window raw events | `test('ignores raw events timestamped before or after the window days')` | Automated (`npm test`) |
| **REQ-FUNC-6** | Allowlist `BILLABLE_METRICS` & probes (R2) | `test('counts billable metrics and contributes zero for same-day synthetic_probe')` | Automated (`npm test`) |
| **REQ-FUNC-7** | Rollup precedence & overlap fixture (R4) | `test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')` | Automated (`npm test`) |
| **REQ-FUNC-8** | Contiguous zero-filling | `test('fills days without usage with zero units')` | Automated (`npm test`) |
| **REQ-FUNC-9** | Exact keys `{ day, units }` schema (R1) | `test('returns plain objects with exact keys day and units where units equals the sum')` | Automated (`npm test`) |
| **REQ-FUNC-10**| Error propagation from store | `test('propagates store rejections unchanged when usageEvents rejects')` | Automated (`npm test`) |
| **REQ-NONFUNC-1**| Store invocation budget (1 call each) | `test('queries store.usageRollups with window bounds and queries store methods exactly once')` | Automated (`npm test`) |
| **REQ-NONFUNC-2**| Deterministic execution with `now` | `test('produces deterministic output given same now parameter and fixtures')` | Automated (`npm test`) |

## 9. Observability & Operability
- **Log Emissions**: As an in-memory / low-level store query utility, `dailyUsage` MUST NOT emit stdout/stderr logs on normal execution paths to prevent log saturation during high-throughput dashboard loads.
- **Error Propagation**: Rejections from store calls propagate directly to the caller without swallowing or obfuscating original error stacks.
- **Telemetry Hooks**: Consumers may attach OpenTelemetry spans around `dailyUsage(store, accountId, days, now)` externally without modifying function internals.

## 10. Rollout, Flagging & Rollback
- **Rollout Strategy**: Additive enhancement. The addition of `dailyUsage` introduces no breaking changes to existing callers of `totalUsage` or `billing.js`. Deployment can occur directly via standard service release.
- **Feature Flagging**: Client-facing endpoints calling `dailyUsage` may gate frontend chart exposure behind a feature toggle (e.g. `enable_daily_usage_chart`).
- **Rollback Plan**: If regressions are detected post-deployment, reversion of the commit restoring `src/usage.js` to commit `1edf611` provides an immediate, safe, zero-data-loss rollback.

## 11. Dependencies & Supply Chain
- **New Dependencies**: Zero (`0`).
- **Runtime Dependencies**: Node.js core modules only (`Intl`).
- **Development / Test Dependencies**: Built-in test runner (`node:test`, `node:assert/strict`).
- **Supply Chain Audit**: No package additions, modifications to `package.json`, or lockfile updates required. Zero third-party vulnerability exposure.

## 12. Architecture Decisions & Design Rationale
- **ADR Placement Notice**: Per 03 Documentation §4, formal Architecture Decision Records in `/docs/adrs/` are reserved for cross-cutting framework selections and major architectural boundaries. Because `dailyUsage` is a small, reversible query utility (~40 lines) within `src/usage.js` without schema changes or new dependencies, no separate `/docs/adrs/` file is required. The design decisions are recorded here:
  1. **Calendar Date Arithmetic**: Rather than naive millisecond subtraction (`ts -= 86400000`) which fails across 23-hour and 25-hour DST shifts, date sequences are generated by computing `todayStr = localDay(now, tz)` and using UTC calendar date math (`Date.UTC(Y, M - 1, D - i)`). Because UTC has no daylight saving shifts, stepping back calendar days in UTC guarantees continuous, monotonic calendar day progression across all time zones.
  2. **Rollup Precedence (Ruling R4)**: Because `RAW_RETENTION_DAYS` does not record whether a specific day's events have been folded, a temporal split risks double-counting or dropping data. Treating rollup rows as authoritative whenever present for an `accountId + day + metric` guarantees idempotency and data accuracy.
  3. **Allowlist Metric Filtering (Ruling R2)**: Direct consumption of `BILLABLE_METRICS` (`src/billing.js:7`) enforces Constitution Principle 1 (Single Source of Truth), ensuring customer dashboard charts match billing records and preventing denylist maintenance overhead.
  4. **Strict Boundary Validation (Ruling R5)**: Rejecting invalid `days` with `RangeError` before invoking any store methods enforces Constitution Principle 2 (Guards Wrap Outcomes) and provides bounded execution guarantees ($D \le 366$).

## 13. Unverified Claims
The following assertions derived from code comments in the checked-out baseline cannot be independently verified from code execution alone and are guarded by explicit architectural constraints:
1. **`src/store.js:4-6` & `src/jobs/rollup.js:6-7`**:
   - *Claim*: "Raw usage events are kept for 7 days. The nightly rollup job then folds each account's events into one rollup per day... and deletes the raw events."
   - *Risk*: If production jobs fail to delete folded events, or rollups are delayed, both rollups and raw events could exist concurrently for a day.
   - *Mitigation & Verification*: Binding Ruling R4's rollup-precedence rule structurally prevents double counting regardless of whether store deletion succeeds. Proven by test: `test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')`.
2. **`src/accounts.js:4-9`**:
   - *Claim*: "Accounts created before we stored a time zone only have a data region."
   - *Risk*: An account may possess an unrecognized region key.
   - *Mitigation & Verification*: `accountTimeZone` safely falls back to `'UTC'` (`src/accounts.js:14`), verified by test: `test('defaults to UTC when account is not found')`.

---

# Executive Summary

## Why This Feature, Why Now
Modern cloud customers demand immediate, transparent visibility into their daily resource consumption. Providing only a monolithic, unbounded aggregate (`totalUsage`) leaves customers blind to consumption patterns, cost drivers, and sudden usage spikes until their monthly invoice arrives.

Introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js` delivers the foundational backend query capability required to power customer dashboard charts. By landing this capability now, we eliminate customer billing anxiety, decrease unneeded support inquiries, and establish a standardized, timezone-aware daily query engine that aligns customer dashboards with actual billing records.

## Strategic Value & System ROI
- **Customer Empowerment**: Enables self-service exploration of daily infrastructure demand across standard time horizons (7, 14, 30 days).
- **Architectural Cohesion**: Enforces the project's constitutional law of a **Single Source of Truth** (`CONSTITUTION.md §1`). Rather than forcing UI frontends or intermediate API layers to perform localized date binning, timezone conversions, and zero-filling, `src/usage.js` acts as the authoritative domain service for usage metrics.
- **Zero Supply Chain Overhead**: Achieved entirely with native Node.js primitives (`Intl.DateTimeFormat`) and zero third-party dependencies, preserving an immaculate supply chain security posture.
- **High Efficiency**: Built upon an optimized hybrid aggregation model that seamlessly stitches compact historical rollups (`store.usageRollups`) with recent granular events (`store.usageEvents`), bounded to single-pass store retrieval and $O(D + N)$ execution.

## Prioritization & Sequencing (WSJF Analysis)
Using the Weighted Shortest Job First (WSJF) framework:
- **User / Business Value**: High (8/10) — Direct customer-facing visibility feature impacting retention and billing transparency.
- **Time Criticality**: Medium (5/10) — Essential for upcoming dashboard release cycle.
- **Risk Reduction / Opportunity Enablement**: High (8/10) — Standardizes daily date bucketing and prevents disparate timezone implementations across clients.
- **Cost of Delay (CoD)**: $8 + 5 + 8 = 21$.
- **Job Size / Complexity**: Very Low (2/10) — Contained purely within `src/usage.js` and `test/usage.test.js`, requiring ~40 lines of production code with zero schema changes.
- **WSJF Score**: $\frac{21}{2} = 10.5$ (High Priority — Immediate Execution Recommended).

## Council Recommendation
The Council Lead recommends **immediate adoption and approval** of this specification. With all eight Chief Engineer objections resolved and reconciled with binding Chief Architect Rulings R1 through R5, the design is functionally sound, rigorously testable, architecturally compliant, and ready for autonomous implementation by the Chief Engineer.


## The Lead's Response to Your Previous Objections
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
- R5 (asked by chief_engineer, round 1): For days values that R3 does not cover — non-integer (2.5), non-finite (NaN, Infinity), non-number ('3', undefined), and very large finite integers — should dailyUsage (a) reject with a RangeError, (b) return [] (fail closed, as for days <= 0), or (c) clamp to a fixed maximum? If there is a maximum, what is it (for example 365)?
  RULING: When Number.isInteger(days) is false or days is an integer greater than 366, dailyUsage MUST return a promise that rejects with a RangeError, MUST NOT coerce, truncate, or clamp days, and MUST NOT call any store method; an integer days <= 0 still returns [] per R3, and an integer days from 1 through 366 inclusive still returns exactly days entries per R3. test/usage.test.js MUST assert that rejection and zero store calls for 2.5, NaN, Infinity, '3', undefined, and 367, and MUST assert that days = 366 resolves to an array of length 366. — A [] or a clamped array would be a successful chart series for a call that did not request that window, which Constitution §4 forbids and which would be indistinguishable from R3's empty result for a non-positive count. Rejecting above 366 bounds the day loop to one Gregorian year including a leap day and fails closed at the input boundary (Constitution §2, SRE bounded work, 02 Coding Practices §5).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.9PRMqa/h/projects/app-30477404/worktree) is a clean, read-only checkout at commit 1edf61131bcdd47cdbfecea89f0615b0f46b1dfe. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.