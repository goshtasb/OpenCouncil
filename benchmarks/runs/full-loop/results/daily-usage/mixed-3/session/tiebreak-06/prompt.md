# Council Tie-Break — Session 20261117035210-daily-usage, Round 6

## Task
Customers want a chart of their daily usage on the dashboard. Add `dailyUsage(store, accountId, days, now)` to `src/usage.js`. It should return one entry per day for the last `days` days, oldest first, so the chart can plot it directly.


## Current Draft
# Product Brief

> *Architecture Notice: This unified deliberated Product Brief, PRD, and Executive Summary document deliberately exceeds 250 lines to maintain unbroken end-to-end traceability and cohesive council review per the Open Council deliverable protocol (02 Coding Practices §3, 03 Documentation §1).*

## Executive Summary
Customer trust and account visibility require immediate, self-service consumption telemetry. Currently, customers navigating their account dashboard can only view an unbounded, scalar total of their raw usage via `totalUsage` (`src/usage.js:5-10`). They lack any temporal granularity to evaluate daily trends, detect consumption spikes, or correlate daily operational activities with infrastructure costs.

To resolve this visibility gap, we are introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js`. This function provides a continuous, chronologically ordered (oldest-first) time series of daily usage for the requested trailing day window (`days`), normalized to the customer account's authoritative operational time zone (`src/accounts.js:12-15`). By delivering a gapless daily time series that seamlessly stitches compact historical rollups (`store.usageRollups`, `src/store.js:21-23`) and recent un-rolled usage events (`store.usageEvents`, `src/store.js:17-19`) using a deterministic rollup-precedence model, frontend dashboard charts can render daily consumption directly without bespoke client-side date math, timezone manipulation, or zero-filling.

Furthermore, `dailyUsage` guarantees strict data integrity: inputs `days` and `now` are validated prior to any store interaction or window evaluation, and selected billable usage units are verified to be finite numbers (`typeof units === 'number' && Number.isFinite(units)` per Ruling R6), failing closed with `TypeError` to prevent data corruption (such as string concatenation or `NaN` chart values) from ever reaching customer dashboards.

## Problem Statement & Impact
### Problem
1. **Zero Daily Visibility**: The existing dashboard query capability in `src/usage.js` is limited to `totalUsage`, which only computes a single scalar sum of raw event units across an optional `from`/`to` timestamp range. There is no query interface supporting daily binning or charting.
2. **Timezone Misalignment Risk**: Usage billing breakdown in `src/billing.js:20-28` groups usage by the account's localized calendar day (`localDay(e.at, timeZone)`). Without a centralized daily usage query in `src/usage.js`, clients attempting ad-hoc day binning in UTC or browser-local time produce discrepancies against customer invoices.
3. **Retention Horizon Disconnect**: Per `src/store.js:4-6`, raw usage events are intended to be retained for `RAW_RETENTION_DAYS = 7` before being compacted into nightly rollups (`src/jobs/rollup.js:10-20`). Any query spanning beyond 7 days (e.g., standard 14-day or 30-day dashboard chart views) that only inspects `store.usageEvents` silently returns zero for historical days.
4. **Discontinuous Chart Series**: Existing billing aggregations (`dailyTotals` in `src/billing.js:20-28`) omit days with zero usage. Plotting libraries require a dense, contiguous array of date entries; missing days distort time axes or require complex, error-prone client-side padding.
5. **Data Type Poisoning Risk in Persistence Layer**: In the baseline implementation, `store.recordUsage` (`src/store.js:24`) and `rollupEvents` (`src/jobs/rollup.js:16`) store units without type or finiteness validation. If an event or rollup contains non-finite units (e.g. `'5'`, `NaN`, `undefined`, `null`, `Infinity`), unvalidated aggregation produces string-concatenated values (e.g. `'05'`) or `NaN`, reporting simulated success with corrupted metrics in violation of Constitution §4.

### Impact
- **Customer Friction**: Customers are unable to audit usage spikes, verify batch workload consumption, or forecast billing exposure before monthly invoices arrive.
- **Support Overhead**: Misalignments between dashboard charts and invoices generate high-touch billing support tickets.
- **Developer Overhead**: Frontend and API teams are forced to reinvent store joins, zero-filling, and timezone normalization across multiple client applications.
- **Integrity Compromise**: Silent propagation of string-concatenated or non-finite units degrades dashboard credibility and breaks downstream chart renderers.

## Solution & Scope
### Solution Overview
Implement `dailyUsage(store, accountId, days, now = Date.now())` in `src/usage.js` as an asynchronous, non-mutating query function. It performs the following sequence:
1. **Input Boundary Guards & Precedence**:
   - Validates that `Number.isInteger(days)` is true and `days <= 366`. If invalid, immediately rejects with `RangeError` without querying the store (R5).
   - Validates that `typeof now === 'number' && Number.isFinite(now)` is true (when `now` is provided). If invalid, immediately rejects with `RangeError` without querying the store.
   - **Evaluation Precedence**: Validation of `days` (R5) and of `now` both occur before evaluating `days <= 0`. An invalid `now` rejects with `RangeError` even when `days <= 0` (e.g., `days = 0, now = NaN` or `days = -5, now = null`).
   - Only after both `days` and `now` pass validation: if `days <= 0`, immediately resolves to `[]` without querying the store (R3, R5).
2. **Account Timezone Resolution**: Loads the target account profile via `store.getAccount(accountId)` and resolves its authoritative customer-facing time zone via `accountTimeZone(account)` (`src/accounts.js:12-15`), defaulting to `'UTC'` if the account is missing or has an unrecognized region. If `account.timezone` is an invalid IANA time zone identifier, the resulting `RangeError` from `Intl.DateTimeFormat` propagates directly to the caller.
3. **Contiguous Date Window Generation**: Determines the anchor day `todayStr = localDay(now, timeZone)` and generates an ordered sequence of exactly `days` calendar dates ending on `todayStr` (oldest first) using UTC calendar date arithmetic (R3).
4. **Bounded Rollup & Event Retrieval**: Retrieves historical daily rollups via `store.usageRollups(accountId, { fromDay: window[0], toDay: window[days - 1] })` and recent raw events via a bounded range `store.usageEvents(accountId, { from, to })` buffered by $\pm 2 \times \text{DAY\_MS}$ around the window edges (where `DAY_MS = 24 * 60 * 60 * 1000` is defined at `src/store.js:3` and exported at `src/store.js:28`), protecting runtime memory while capturing all global timezone offsets.
5. **Metric Allowlist, Tenant Isolation & Rollup Precedence Aggregation**: Defensively filters both rollups and events to ensure `row.accountId === accountId` and that the metric is in the authoritative `BILLABLE_METRICS` allowlist (`src/billing.js:7`), omitting internal probes (`synthetic_probe`) (R2). For each window day and billable metric, rollup units are used if any rollup row exists for `accountId + day + metric`; otherwise, matching raw events are summed (R4).
6. **Finite Units Validation (Ruling R6)**: For every rollup or event selected by R2 and R4 to contribute to the daily sum, verifies that `typeof units === 'number' && Number.isFinite(units)`. If any selected row has a non-finite unit value (such as `'5'`, `NaN`, `undefined`, `null`, `Infinity`), `dailyUsage` rejects the entire returned promise with `TypeError` before any series is resolved, leaving the invalid value out of the sum uncoerced. Non-selected rows (unbilled probes or shadowed raw events) do not trigger this error.
7. **Zero-Filled Output Construction**: Folds metrics into each window day, producing a gapless array of plain objects `{ day, units }` sorted oldest first, ready for direct visualization (R1).

### In Scope
- Addition of `async function dailyUsage(store, accountId, days, now = Date.now())` to `src/usage.js` and exporting it alongside `totalUsage`.
- Strict input validation rejecting non-integer, non-finite, non-number, and `days > 366` with `RangeError` before calling any store method (R5).
- Strict input validation rejecting non-number or non-finite `now` (`NaN`, `Infinity`, `'abc'`, `null`) with `RangeError` before calling any store method, taking precedence over `days <= 0`.
- Fail-closed empty array `[]` return for integer `days <= 0` with valid `now` without store calls (R3, R5).
- Contiguous calendar date generation for `days` trailing days ending on `localDay(now, accountTz)` (R3).
- Bounded data retrieval joining `store.usageRollups` (bounded by window date strings) and `store.usageEvents` (bounded by $\pm 2 \times \text{DAY\_MS}$ epoch buffer, filtered in-memory via `localDay`).
- Defensive tenant isolation wrapping calculation (`row.accountId === accountId`).
- Metric filtering strictly adhering to `BILLABLE_METRICS` allowlist from `src/billing.js:7` (R2).
- Rollup precedence rule: rollup rows take precedence over raw events per metric per day (R4).
- Finite units type enforcement per Ruling R6: rejecting with `TypeError` if any selected billable event or rollup row has non-finite units.
- Zero-filling for days within the requested window with zero billable usage (R1).
- Strict chronological sorting (oldest first) (R3).
- Output schema verification: plain objects with exact keys `{ day, units }` where `units` is finite (R1).
- Graceful handling of edge cases: missing accounts, accounts with region-only configuration (`src/accounts.js:4-9`), accounts with unrecognized regions (fallback to UTC), accounts with invalid explicit IANA timezones (propagating `RangeError`), extreme global timezone offsets (UTC$+14$, UTC$-11$), and deterministic clock injection via `now`.
- Comprehensive, 100% deterministic test suite in `test/usage.test.js`.

### Explicitly Out of Scope
- **Preservation of `totalUsage` (Known Divergence)**: Modifying `totalUsage` (`src/usage.js:5-10`) is explicitly out of scope to preserve backward compatibility (Constitution Principle 7). Note the known architectural divergence: `totalUsage` sums all raw events directly from `store.usageEvents` (including non-billable `synthetic_probe` events) and ignores `store.usageRollups`. Unifying or deprecating `totalUsage` is deferred to a future major release.
- **Preservation of `billing.js` (Known Divergence per Ruling R6)**: The finite-units guard enforcing `TypeError` on non-finite units in `dailyUsage` is a known divergence from `usageCharge` and `dailyTotals` (`src/billing.js:13,25`), which perform no such check. Per Ruling R6, `src/billing.js` remains strictly unchanged.
- **Rollup Timezone Immutability**: Per `src/jobs/rollup.js:10-13`, rollup day keys are permanently fixed in the account's operational time zone at the time the nightly rollup job executes (`localDay(e.at, tz)`). Historical rollups are not re-bucketed or backfilled into new time zones if account settings change.
- Modifying underlying persistence engines, schema structures, or interfaces in `src/store.js`.
- Altering the retention schedule (`RAW_RETENTION_DAYS = 7`) or execution semantics of `src/jobs/rollup.js`.
- Creating standalone benchmarking scripts or directories (e.g. `scripts/benchmark.js`).
- Mutating billing rate calculations or price multipliers (`src/billing.js:5`).
- Implementing UI components, HTML rendering, or chart graphics (visualization is the consumer's responsibility).

## User Journeys & Jobs-to-be-Done
### Primary Persona: Account Owner / Engineering Lead
- **Job-to-be-Done**: "When I log into my infrastructure dashboard, I want to see a daily bar or line chart of my resource consumption over the last 7, 14, or 30 days in my local operating timezone, so that I can immediately identify abnormal traffic surges, monitor batch jobs, and manage spend."
- **User Journey**:
  1. User navigates to Dashboard -> Usage.
  2. The dashboard frontend requests daily usage with parameters `days = 30` (or `7`, `14`).
  3. The backend executes `dailyUsage(store, accountId, 30, Date.now())`.
  4. The returned payload provides 30 ordered daily points `[{ day: '2026-01-01', units: 120 }, ..., { day: '2026-01-30', units: 85 }]`.
  5. The chart renders seamlessly without missing date holes, timezone shifts, or corrupted data points.

### Secondary Persona: Internal Operations / Customer Support Engineer
- **Job-to-be-Done**: "When a customer questions a discrepancy between invoice line items and their daily operational logs, I want an authoritative daily query that evaluates usage in the customer's exact invoice time zone, so that I can reconcile event counts with invoice breakdowns."

## Success Metrics
| Metric | Type | Baseline | Target | Measurement / Instrumentation |
| :--- | :--- | :--- | :--- | :--- |
| **Store Invocation Overhead** | Quality Gate | N/A (New API) | Exactly 1 call per store query method for integer $1 \le \text{days} \le 366$ (and 0 calls for $\text{days} \le 0$ or invalid inputs) | Deterministic spy store assertions in `test/usage.test.js` |
| **Timezone & Billing Parity** | North Star (Correctness) | 0% automated coverage | 100% parity with `dailyTotals` calendar days and totals across supported regions (`us-east`, `ap-south`) | Automated regression test verifying `units * PRICE_PER_UNIT_CENTS === total` against `dailyTotals` |
| **Data Completeness & Type Integrity** | Quality Gate | Incomplete (>7 days returns 0 in `totalUsage`); unchecked types | 100% continuous data across boundaries; 100% fail-closed rejection on corrupted units | Test cases verifying multi-week queries spanning `RAW_RETENTION_DAYS` and `TypeError` on non-finite units (R4, R6) |
| **Defensive Tenant Isolation** | Security Gate | 0% automated coverage | 100% tenant isolation enforcement at aggregation layer | Automated stub store regression test proving filtering even if store returns multi-tenant rows |
| **Regression Failure Rate** | Guardrail | 0 failing tests (`npm test`) | 0 failing tests across all suites | CI verification gate on Node.js test runner (`package.json:5`) |

## Risks & Mitigations
| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **DST Shift / Day Length Discrepancy** (23h or 25h days during Daylight Saving transitions) | High | Medium | Derive calendar date progression via UTC calendar day arithmetic (`Date.UTC(Y, M - 1, D - i)`) anchored on `localDay(now, tz)` rather than naive millisecond subtractions (R3). Pinned with explicit Fall Back and Spring Forward test vectors. |
| **Dual-Count Boundary Overlap** (Day rolled up while raw events still exist in store) | High | Low | Enforce Chief Architect Ruling R4: for each day and metric, rollup rows take precedence. Events count only when no rollup row exists for that `accountId + day + metric`. |
| **Internal Probe Leakage** (`synthetic_probe` inflating customer usage) | Medium | High | Apply explicit metric allowlist `BILLABLE_METRICS` imported from `src/billing.js:7` per Ruling R2. |
| **Data Poisoning via Untyped / Non-Finite Units** (String concatenation `'05'`, `NaN`, `Infinity` in charts) | High | Low | Enforce Chief Architect Ruling R6: reject the promise with `TypeError` before resolving any series if any selected billable event or rollup row has non-finite `units` (`'5'`, `NaN`, `undefined`, `null`, `Infinity`). |
| **Memory / CPU Exhaustion on Large Data / History** | High | Low | Enforce strict input validation per Ruling R5 ($D \le 366$) and query `store.usageEvents` with a bounded time range `[from, to]` buffered by $\pm 2 \times \text{DAY\_MS}$ around window edges. |
| **Invalid Clock Input Coercion & Evaluation Ambiguity** (`null` defaulting to 1970 epoch or bypassing validation on `days <= 0`) | Medium | Medium | Reject non-number or non-finite `now` values (`NaN`, `Infinity`, `'abc'`, `null`) with `RangeError` at input boundary prior to store calls. Mandate that validation of `days` and `now` precedes `days <= 0` checks. |
| **Cross-Tenant Data Exposure** | Critical | Low | Wrap aggregation loop with explicit tenant check `row.accountId === accountId` in addition to store-level filtering. |

## Key Assumptions & Chief Architect Rulings
1. **R1 (Output Schema Key Name)**: Each item returned by `dailyUsage` MUST be a plain object `{ day, units }` where `day` is the `YYYY-MM-DD` string from `localDay` and `units` is the finite sum of selected usage units for that day. `test/usage.test.js` MUST assert those two exact keys and that `units` equals that sum.
2. **R2 (Metric Filter Invariant)**: `dailyUsage` MUST sum a rollup or event only when its metric is in `BILLABLE_METRICS` imported from `src/billing.js:7` (which omits the internal uptime metric `synthetic_probe`). `test/usage.test.js` MUST assert a listed metric is counted and same-day `synthetic_probe` units contribute nothing.
3. **R3 (Date Window & Inclusive Boundary)**: For a finite integer `days > 0`, `dailyUsage` MUST return exactly `days` account-local calendar days ending on `localDay(now, accountTimeZone(account))`, oldest first, so the end day is included; integer `days <= 0` MUST return `[]`. `test/usage.test.js` MUST assert that UTC `now = Date.UTC(2026, 0, 7, 12, 0)` and `days = 3` yields `['2026-01-05', '2026-01-06', '2026-01-07']`, that `days` of `0` and `-5` yield `[]`, and that a window crossing an `America/Los_Angeles` DST change still yields consecutive `YYYY-MM-DD` labels.
4. **R4 (Historical Rollup Stitching & Precedence)**: `dailyUsage` MUST load both `store.usageRollups` and `store.usageEvents` for that `accountId` and MUST ignore `RAW_RETENTION_DAYS` as a split. For each window day and each billable metric, units come from the matching rollup rows when any exist for that `accountId + day + metric`, and from raw events with that `localDay` only when no such rollup row exists; metrics on the same day then add. `test/usage.test.js` MUST cover rollup-only, event-only, and an overlap fixture whose rollup units and event units differ, expecting the rollup figure.
5. **R5 (Input Validation & Bounded Execution)**: When `Number.isInteger(days)` is false or `days` is an integer greater than 366, `dailyUsage` MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `days`, and MUST NOT call any store method; an integer `days <= 0` returns `[]` per R3, and an integer `days` from 1 through 366 inclusive returns exactly `days` entries per R3. `test/usage.test.js` MUST assert that rejection and zero store calls for `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`, and `367`, and MUST assert that `days = 366` resolves to an array of length 366.
6. **R6 (Finite Units Guard & TypeError Invariant)**: A rollup or event that R2 and R4 select for the sum whose units fails `typeof units === 'number' && Number.isFinite(units)` (including `'5'`, `NaN`, `undefined`, `null`, and `Infinity`) MUST make `dailyUsage` reject the entire promise with `TypeError` before any series is resolved; that value MUST stay out of the sum uncoerced, and `test/usage.test.js` MUST assert `TypeError` with no resolved array for a selected billable event and a selected billable rollup for each of those five values, plus resolution when the only non-finite units is on `synthetic_probe` or on an event R4 ignores because a finite rollup exists for that `accountId + day + metric`. This finite-units guard is a known divergence from `usageCharge` and `dailyTotals`; this change MUST leave `src/billing.js` unchanged.

---

# PRD

## 1. Verified Baseline
- **Repository Commit Baseline**: `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe` (HEAD, `origin/main`).
- **Active Files Inspected**:
  - `src/usage.js`: Lines 1–10. Contains `totalUsage(store, accountId, { from, to } = {})`.
  - `src/accounts.js`: Lines 1–17. Exports `accountTimeZone(account)` (lines 12–15) and `REGION_TIME_ZONES` (lines 4–9).
  - `src/billing.js`: Lines 1–30. Exports `usageCharge` (lines 12–14), `dailyTotals` (lines 20–28), `PRICE_PER_UNIT_CENTS` (line 5), and `BILLABLE_METRICS` (line 7).
  - `src/store.js`: Lines 1–28. Defines `DAY_MS = 24 * 60 * 60 * 1000` (line 3), `RAW_RETENTION_DAYS = 7` (line 6), and `createStore` (lines 13–26) with methods `getAccount`, `usageEvents`, `usageRollups`, and `recordUsage`. Exports `createStore, RAW_RETENTION_DAYS, DAY_MS` at line 28.
  - `src/time.js`: Lines 1–15. Exports `localDay(ts, timeZone = 'UTC')` (lines 6–13) utilizing cached `Intl.DateTimeFormat('en-CA', ...)` (lines 8–11).
  - `src/jobs/rollup.js`: Lines 1–22. Implements `rollupEvents(account, events)` outputting `{ accountId, day, metric, units }` (lines 9–20).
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

### REQ-FUNC-2: Input Validation & Precedence for `days` and `now` (R5 & Precedence Invariant)
`dailyUsage` MUST validate input parameters prior to invoking any store methods or evaluating window short-circuits.
- **Precedence Rule**: Validation of `days` (R5) and of `now` both happen before the `days <= 0` check. An invalid `now` rejects with `RangeError` even when `days <= 0`.
- **Given** `days` where `Number.isInteger(days)` is `false` (e.g. `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`) OR `days > 366`,
- **When** `dailyUsage` is invoked,
- **Then** it MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `days`, and MUST NOT call any store method (`getAccount`, `usageEvents`, `usageRollups`).
- **Given** `now` is provided where `typeof now !== 'number' || !Number.isFinite(now)` is `true` (e.g. `NaN`, `Infinity`, `'abc'`, `null`), regardless of whether `days <= 0` or `days > 0` (e.g., `days = 0, now = NaN` or `days = -5, now = null`),
- **When** `dailyUsage` is invoked,
- **Then** it MUST return a promise that rejects with a `RangeError`, MUST NOT coerce or clamp `now`, and MUST NOT call any store method (`getAccount`, `usageEvents`, `usageRollups`).
- **Given** `days` is an integer and `days <= 0` (e.g. `0`, `-5`) and `now` is valid (or omitted/defaulted),
- **When** `dailyUsage` is invoked,
- **Then** it MUST immediately resolve to an empty array `[]` and MUST NOT call any store method.
- **Given** `days = 366` and `now` is valid,
- **When** `dailyUsage` is invoked,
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
- **Given** an account with an unrecognized region (e.g. `{ id: 'a1', region: 'xx-none' }`),
- **When** calling `dailyUsage`,
- **Then** the time zone MUST default to `'UTC'`.
- **Given** an account with an invalid IANA timezone identifier (e.g. `{ id: 'a1', timezone: 'Not/AZone' }`),
- **When** calling `dailyUsage`,
- **Then** `dailyUsage` MUST NOT fall back to `'UTC'`; the resulting `RangeError: Invalid time zone specified` from `localDay` / `Intl.DateTimeFormat` MUST reject the returned promise directly.

### REQ-FUNC-4: Date Window Generation & Boundaries (Ruling R3)
For a finite integer `days > 0`, `dailyUsage` MUST generate a sequence of exactly `days` consecutive calendar day strings (`YYYY-MM-DD`) ending on the account's local calendar day for `now` (`localDay(now, tz)`), ordered oldest to newest.
- **Given** UTC `now = Date.UTC(2026, 0, 7, 12, 0)`, account time zone `'UTC'`, and `days = 3`,
- **When** calling `dailyUsage`,
- **Then** the calendar day window MUST be exactly `['2026-01-05', '2026-01-06', '2026-01-07']`.
- **Given** an account in `America/Los_Angeles` and `days = 3`,
- **When** `now = Date.UTC(2026, 2, 9, 7, 30)` (Spring Forward: 00:30 PDT, 9 Mar 2026),
- **Then** the returned day sequence MUST be exactly `['2026-03-07', '2026-03-08', '2026-03-09']`.
- **When** `now = Date.UTC(2026, 10, 2, 7, 30)` (Fall Back: 23:30 PST, 1 Nov 2026),
- **Then** the returned day sequence MUST be exactly `['2026-10-30', '2026-10-31', '2026-11-01']`.

### REQ-FUNC-5: Store Query Execution & Bounded Retrieval
`dailyUsage` MUST load both historical rollups and raw events from `store` for the specified `accountId` within bounded ranges derived from the computed calendar window `[window[0], ..., window[days - 1]]`.
- **When** querying rollups,
- **Then** `dailyUsage` MUST call `store.usageRollups(accountId, { fromDay: window[0], toDay: window[days - 1] })`.
- **When** querying raw events,
- **Then** `dailyUsage` MUST call `store.usageEvents(accountId, { from, to })` with bounded timestamps:
  $$\text{from} = \text{Date.UTC}(y_0, m_0 - 1, d_0) - 2 \times \text{DAY\_MS}$$
  $$\text{to} = \text{Date.UTC}(y_N, m_N - 1, d_N) + 2 \times \text{DAY\_MS}$$
  where `[y0, m0, d0]` parse `window[0]`, `[yN, mN, dN]` parse `window[days - 1]`, and `DAY_MS = 24 * 60 * 60 * 1000` is defined at `src/store.js:3` and exported at `src/store.js:28`.
- **Then** `dailyUsage` MUST filter events in-memory using `localDay(e.at, tz)` to include only events belonging to the generated window set, and MUST defensively enforce `row.accountId === accountId` on all retrieved records.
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
- **Then** units MUST come from raw events in `store.usageEvents` matching `e.accountId === accountId`, `localDay(e.at, tz)`, and metric.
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
- **Then** `day` MUST be a valid `YYYY-MM-DD` string, and `units` MUST be a finite number equal to the sum of selected usage units for that day.

### REQ-FUNC-10: Transparent Error Propagation
If any underlying store method (`store.getAccount`, `store.usageRollups`, or `store.usageEvents`) returns a rejected promise, `dailyUsage` MUST NOT swallow or re-wrap the error.
- **Given** `store.getAccount`, `store.usageRollups`, or `store.usageEvents` rejects with an error `err`,
- **When** `dailyUsage` is called,
- **Then** the promise returned by `dailyUsage` MUST reject with the exact same error `err`.

### REQ-FUNC-11: Finite Units Validation & Fail-Closed Type Integrity (Ruling R6)
A rollup or event selected by R2 and R4 for the daily sum whose `units` fails `typeof units === 'number' && Number.isFinite(units)` (including `'5'`, `NaN`, `undefined`, `null`, and `Infinity`) MUST make `dailyUsage` reject the entire promise with `TypeError` before any series is resolved.
- **Given** a selected billable event or a selected billable rollup row where `typeof row.units !== 'number' || !Number.isFinite(row.units)`,
- **When** `dailyUsage` aggregates usage for that day,
- **Then** the returned promise MUST reject with `TypeError`, and no partial or complete series array may be resolved. The invalid value MUST remain out of the sum uncoerced.
- **Given** an event or rollup whose metric is `synthetic_probe` (which R2 excludes) has a non-finite `units` value (e.g. `'5'`, `NaN`, `null`),
- **When** `dailyUsage` executes,
- **Then** it MUST NOT reject with `TypeError`; `synthetic_probe` is excluded by R2 and does not trigger the finite-units guard.
- **Given** a raw event has a non-finite `units` value (e.g. `'5'`, `NaN`, `null`) for an `accountId + day + metric` where an authoritative finite rollup row exists in `store.usageRollups`,
- **When** `dailyUsage` executes,
- **Then** it MUST NOT reject with `TypeError`; per R4, the raw event is ignored in favor of the rollup and does not trigger the finite-units guard.
- **Known Divergence**: This finite-units guard is a known divergence from `usageCharge` and `dailyTotals` (`src/billing.js:13,25`). The file `src/billing.js` MUST remain unchanged.

## 3. Non-Functional Requirements
### 3.1 REQ-NONFUNC-1: Store Invocation Budget & Algorithmic Complexity (ISO/IEC 25010)
- **Time & Space Complexity**: Time complexity MUST scale as $O(D + N)$ where $D = \text{days} \le 366$ and $N$ is the number of events plus rollups returned in the bounded query range. Space complexity MUST be bounded by $O(D + N)$.
- **Store Interaction Budget**: For any valid execution where integer $1 \le \text{days} \le 366$, `dailyUsage` MUST call `store.getAccount`, `store.usageRollups`, and `store.usageEvents` exactly once. For `days <= 0` or invalid parameters, zero store calls MUST be made. Validated via deterministic spy store assertions in `test/usage.test.js`.
- **Benchmarking & Flake Prevention**: To prevent CI flakiness, wall-clock timing gates MUST NOT be embedded in `test/usage.test.js`.

### 3.2 REQ-NONFUNC-2: Clock Determinism & Testability
- `now` MUST be an explicit parameter defaulting to `Date.now()`. All date operations MUST deterministically rely on `now`, enabling 100% flake-free testing across past, present, leap year, and DST transition timeframes without mocking global runtime state.

### 3.3 REQ-NONFUNC-3: Security, Multi-Tenancy & Integrity (OWASP ASVS / Constitution §4)
- **Tenant Isolation**: Queries MUST strictly isolate data by `accountId`. Even if an underlying store implementation returns unisolated records across multiple accounts, `dailyUsage` MUST defensively filter by `row.accountId === accountId` during in-memory aggregation. Events or rollups associated with other account IDs MUST NEVER be aggregated into the caller's response.
- **Data Minimization**: Output entries MUST contain only aggregated `{ day, units }`. No internal user identifiers, event payloads, IP addresses, or internal metric names may be leaked.
- **Input & Persistence Boundary Defense**:
  - The strict `RangeError` guards on `days` and `now` protect memory and CPU against unbounded day iterations ($D \le 366$) and invalid date coercion at the boundary.
  - The strict `TypeError` guard on selected `units` (R6) protects against data poisoning and calculation degradation from untyped store rows.

### 3.4 Internationalization & Time Standards
- **Date Format**: Calendar day strings MUST strictly comply with ISO-8601 calendar date format `YYYY-MM-DD` produced via `localDay` (`src/time.js:6-13`).
- **IANA Compliance**: Timezone resolution MUST support standard IANA identifiers and account regions per `src/accounts.js:4-15`. When an account is missing or has an unrecognized region, the system gracefully defaults to `'UTC'`. When an account specifies an invalid explicit IANA time zone identifier, the system fails closed by propagating `RangeError: Invalid time zone specified` per Constitution §1 and §2.

## 4. Invariants & Architecture Compliance
- **Constitution Principle 1 (Single Source of Truth)**: Timezone resolution MUST reside solely in `src/accounts.js:12-15` (`accountTimeZone`). Date formatting MUST reside solely in `src/time.js:6-13` (`localDay`). Metric validation MUST reside solely in `src/billing.js:7` (`BILLABLE_METRICS`). Constant `DAY_MS` is defined at `src/store.js:3` and exported at `src/store.js:28`. `dailyUsage` MUST NOT introduce duplicate timezone lookup maps, date formatters, fallback rules, or metric lists.
- **Constitution Principle 2 (Guards Wrap Outcomes, Not Entry Points)**: Input validation on `days` and `now` wraps the function entry point and fails closed via `RangeError` (for invalid inputs) or `[]` (for non-positive integers). Tenant isolation (`row.accountId === accountId`) and finite-units validation (`typeof units === 'number' && Number.isFinite(units)`) wrap store data processing at the point of aggregation, failing closed with `TypeError` on invalid types.
- **Constitution Principle 3 (Structural Solutions Over Symptom Patching)**: Generating calendar days via UTC calendar date arithmetic structurally eliminates all 23-hour and 25-hour Daylight Saving Time anomalies. Reusing `BILLABLE_METRICS` prevents drift across metric types. Bounding the event query range structurally prevents memory bloat without relying on unverified background deletion.
- **Constitution Principle 4 (Verifiable & Observable Telemetry)**: The values returned in `{ day, units }` strictly match store records per the R4 precedence rule, with zero simulated success or phantom data. Rejecting non-finite units with `TypeError` prevents presenting poisoned or string-concatenated values (e.g. `'05'`) as valid metrics.
- **Constitution Principle 5 (Fixed Means Tested)**: Every capability added (input validation, rollup precedence, finite-units guard, DST windowing, timezone resolution, tenant isolation, zero-filling, error propagation) MUST be proven by an automated reproduction test in `test/usage.test.js`.
- **Constitution Principle 7 (Contracts Are Versioned & Backward Compatible)**: The existing `totalUsage` export in `src/usage.js` MUST remain unchanged and fully functional. Billing functions in `src/billing.js` remain unchanged (with known divergence documented).
- **Constitution Principle 8 (Every Change Is Reversible)**: Pure code enhancement with zero schema migrations, deployable and rollback-safe via git revert.

## 5. Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1 (Vertical Slice Architecture)**:
  - `src/usage.js` encapsulates customer dashboard usage querying.
  - Inter-module communication respects public module boundaries: imports `accountTimeZone` from `./accounts`, `localDay` from `./time`, `BILLABLE_METRICS` from `./billing`, and `DAY_MS` from `./store`.
- **02 Coding Practices §1 (SOLID Principles)**:
  - *Single Responsibility*: `dailyUsage` coordinates data fetching and aggregation for customer dashboard views. Date formatting remains segregated in `time.js`.
  - *Dependency Inversion*: The store interface is injected as an argument (`store`), enabling straightforward unit testing and decoupling from persistence engines.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**:
  - Pure calculation helpers (e.g. generating contiguous day ranges, resolving rollup precedence, validating finite units, and binning units) MUST be implemented as pure, side-effect-free helper functions (Functional Core).
  - The outer `dailyUsage` function acts as the Imperative Shell, orchestrating async calls to `store.getAccount`, `store.usageRollups`, and `store.usageEvents`.
- **02 Coding Practices §3 (File-Size Limits)**:
  - `src/usage.js` is currently 10 lines. The addition of `dailyUsage` and pure helpers will add ~50 lines, totaling ~60 lines, well below the 250-line maximum.
  - `test/usage.test.js`: Chief Architect Rulings R1–R6 mandate that all 25 assertions reside in `test/usage.test.js`. If the implementation of these 25 test cases, matrices, and local helper utilities causes `test/usage.test.js` to exceed 250 lines, line 1 of `test/usage.test.js` MUST carry a one-line justification comment per 02 §3 (e.g., `// Deliberately exceeds 250: Rulings R1–R6 require these assertions in this file.`). Shared spy/stub store builders MUST live as local helpers within `test/usage.test.js` to prevent introducing untracked or unnamed helper modules. Reviewers can verify compliance deterministically against this rule regardless of the final line count.
- **02 Coding Practices §4 (Naming Conventions)**:
  - Function: `dailyUsage` (camelCase).
  - Variables: `accountTz`, `window`, `windowSet`, `usageByDay` (camelCase, descriptive, no abbreviations).
- **02 Coding Practices §5 (Error Handling)**:
  - Rejects with standard typed `RangeError` at system boundary on invalid `days` or invalid `now`.
  - Rejects with standard typed `TypeError` during aggregation when selected rows have non-finite `units` (Ruling R6).
  - Underlying store rejections propagate transparently without masking.
- **03 Documentation §1 (No God Docs) & §6 (Documentation Maintenance)**:
  - All specifications and inline documentation remain modular, focused, and under 250 lines per file (with deliberate justification noted for this unified council brief).
  - Stale citations have been audited and updated to exact codebase line numbers (`src/billing.js:5`, `src/time.js:6-13`, `src/billing.js:12-14`).

## 6. Standards & Compliance (12-Point Checklist Audit)
- **Point 1: Change Management & Separation of Duties**: All changes are tracked in git at baseline `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe`. Reversible pure-code change with zero database schema mutations.
- **Point 2: Secure Development**: Strict tenant filtering by `accountId` wrapping calculation. Input boundary checks reject invalid `days` and `now` with `RangeError`, bounding loop execution to $D \le 366$. Selected units validated for finiteness, rejecting with `TypeError` (R6).
- **Point 3: Software Supply Chain**: Zero new npm dependencies. Built strictly on native Node.js libraries (`node:test`, `node:assert`, `Intl`).
- **Point 4: Testing & Release Engineering**: Deterministic unit and integration tests using explicit clock injection (`now`), zero `sleep` calls, and 100% deterministic assertions executed via `npm test` (`package.json:5`).
- **Point 5: Data Privacy & Governance**: Aggregated metrics only (`{ day, units }`); zero PII or internal infrastructure metadata leaked.
- **Point 6: Architecture Decisions & Requirements Quality**: Fully testable RFC 2119 criteria mapped directly to named test cases; design rationale documented in Section 12.
- **Point 7: Reliability & Operability**: Predictable $O(D + N)$ execution, graceful fallback to UTC on missing accounts or unrecognized regions, fail-closed `RangeError` on invalid explicit zones, fail-closed `TypeError` on non-finite units, and bounded memory allocation via buffered event queries.
- **Point 8: Progressive Delivery & Migration Safety**: Additive export in `src/usage.js`. Does not alter existing exports or data persistence formats. Rollback consists of reverting the git commit.
- **Point 9: Accessibility & Internationalization**: Timezone formatting adheres to IANA specifications via `Intl.DateTimeFormat`. `N/A: API query only, no UI rendering components in this repository.`
- **Point 10: API & Contract Integrity**: Strict additive change adhering to SemVer minor release.
- **Point 11: Performance & Cost**: Bounded $O(D + N)$ execution; store query methods called exactly once per valid invocation ($1 \le \text{days} \le 366$); event query bounded by $\pm 2 \times \text{DAY\_MS}$.
- **Point 12: AI/ML Components**: `N/A: No AI, LLM, or machine learning models exist in this service.`

## 7. Test Plan
Testing MUST be executed using Node.js built-in test runner: `npm test` (`node --test test/*.test.js`).

### Automated Test Cases (`test/usage.test.js`)
1. **`test('exports dailyUsage async function')`**:
   - Verify `typeof dailyUsage === 'function'` and its return value is a Promise.
2. **`test('rejects with RangeError and makes zero store calls for non-integer, non-finite, non-number, or days > 366')`**:
   - Assert rejection with `RangeError` and verify zero calls on a spy store for inputs `2.5`, `NaN`, `Infinity`, `'3'`, `undefined`, and `367` (R5).
3. **`test('rejects with RangeError and makes zero store calls when now is not a finite number, including when days <= 0')`**:
   - Assert rejection with `RangeError` and verify zero calls on a spy store for `now` values `NaN`, `Infinity`, `'abc'`, and `null` with positive `days`.
   - Assert rejection with `RangeError` and verify zero store calls for `days = 0, now = NaN` and `days = -5, now = null`, confirming that `now` validation precedes `days <= 0`.
4. **`test('resolves to array of length 366 when days is 366')`**:
   - Assert `days = 366` resolves to an array of exactly 366 entries (R5).
5. **`test('returns empty array when days is 0 or negative (-5) with valid now')`**:
   - Assert `days = 0` and `days = -5` return `[]` and make zero store calls when `now` is valid (R3, R5).
6. **`test('returns consecutive account-local calendar days ending on localDay(now, tz), oldest first')`**:
   - Assert UTC `now = Date.UTC(2026, 0, 7, 12, 0)` and `days = 3` in UTC yields day keys `['2026-01-05', '2026-01-06', '2026-01-07']` (R3).
7. **`test('yields consecutive YYYY-MM-DD labels across America/Los_Angeles DST transitions')`**:
   - Spring forward: assert `now = Date.UTC(2026, 2, 9, 7, 30)` (00:30 PDT, 9 Mar 2026) and `days = 3` yields `['2026-03-07', '2026-03-08', '2026-03-09']` (catches naive 8 Mar skip) (R3).
   - Fall back: assert `now = Date.UTC(2026, 10, 2, 7, 30)` (23:30 PST, 1 Nov 2026) and `days = 3` yields `['2026-10-30', '2026-10-31', '2026-11-01']` (catches naive 1 Nov duplicate) (R3).
8. **`test('returns plain objects with exact keys day and units where units equals the sum')`**:
   - Assert every element has `Object.keys(e).sort()` equal to `['day', 'units']` and `units` matches sum (R1).
9. **`test('resolves time zone for account with explicit timezone (Europe/Berlin)')`**:
   - Seed account with `timezone: 'Europe/Berlin'`, pin event at `Date.UTC(2026, 0, 6, 23, 30)` with `units: 10`, query `now = Date.UTC(2026, 0, 7, 12, 0)`, `days = 2`. Assert `'2026-01-07'` has `units: 10` and `'2026-01-06'` has `units: 0` (whereas in UTC it would fall on `'2026-01-06'`).
10. **`test('resolves time zone for region-only account (us-east -> America/New_York)')`**:
    - Seed account with `region: 'us-east'`, pin event at `Date.UTC(2026, 0, 7, 1, 0)` with `units: 10`, query `now = Date.UTC(2026, 0, 7, 12, 0)`, `days = 2`. Assert `'2026-01-06'` has `units: 10` and `'2026-01-07'` has `units: 0` (whereas in UTC it would fall on `'2026-01-07'`).
11. **`test('defaults to UTC when account is not found')`**:
    - Seed store with no matching account, add event at `Date.UTC(2026, 0, 6, 23, 30)` with `units: 5`; query with `days = 2, now = Date.UTC(2026, 0, 7, 12, 0)`. Assert result contains `'2026-01-06'` with `units: 5` and `'2026-01-07'` with `units: 0`.
12. **`test('defaults to UTC when account has unrecognized region (region: "xx-none")')`**:
    - Seed account `{ id: 'a1', region: 'xx-none' }`, add event at `Date.UTC(2026, 0, 6, 23, 30)` with `units: 5`; query with `days = 2, now = Date.UTC(2026, 0, 7, 12, 0)`. Assert result attributes usage to `'2026-01-06'` in UTC.
13. **`test('rejects with RangeError when account has invalid explicit timezone ("Not/AZone")')`**:
    - Seed account `{ id: 'a1', timezone: 'Not/AZone' }`; call `dailyUsage(store, 'a1', 3, now)`. Assert returned promise rejects with `RangeError`.
14. **`test('enforces tenant isolation across multiple accounts even if store methods return unisolated rows')`**:
    - Inject a stub store whose `usageEvents` and `usageRollups` ignore `accountId` and return records for both `a1` (10 units) and `a2` (50 units) on `'2026-01-05'`. Assert querying `a1` returns `units: 10`, proving tenant isolation wraps data aggregation independently of store-layer filtering.
15. **`test('fills days without usage with zero units')`**:
    - Query window where certain days have no events/rollups; assert those days contain `{ day, units: 0 }`.
16. **`test('counts billable metrics and contributes zero for same-day synthetic_probe')`**:
    - Seed events with `api_calls` and `synthetic_probe` on the same day; assert only `api_calls` units are summed (R2).
17. **`test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')`**:
    - Seed store with a rollup-only day, an event-only day, and an overlap day where rollup units (e.g. 10) differ from event units (e.g. 5). Assert rollup figure (10) wins for overlap day (R4).
18. **`test('bounds store.usageRollups and store.usageEvents query ranges and includes extreme timezone edges')`**:
    - Spy on `store.usageRollups` and `store.usageEvents`.
    - Assert `store.usageRollups` is called with `(accountId, { fromDay: window[0], toDay: window[days - 1] })`.
    - Assert `store.usageEvents` is called with `(accountId, { from, to })` where `from` and `to` are finite numbers with `from <=` first local instant of `window[0]` and `to >` last local instant of `window[days - 1]`.
    - Verify an event at the start edge of `window[0]` in `Pacific/Kiritimati` (+14h) and an event at the end edge of `window[days - 1]` in `Pacific/Pago_Pago` (-11h) are correctly included, while events outside the window are excluded.
19. **`test('queries store methods exactly once for valid days')`**:
    - Spy on store methods; verify `getAccount`, `usageRollups`, and `usageEvents` are called exactly once when $1 \le \text{days} \le 366$.
20. **`test('maintains parity with dailyTotals across supported regions (us-east, ap-south)')`**:
    - For an event-only fixture, compare `dailyUsage` non-zero days against `dailyTotals(events, account).map(d => d.day)` for `region: 'us-east'` and `region: 'ap-south'`, asserting identical day sequences and `units * PRICE_PER_UNIT_CENTS === total`.
21. **`test('propagates store rejections unchanged when getAccount, usageRollups, or usageEvents rejects')`**:
    - Configure each store method in turn (`getAccount`, `usageRollups`, `usageEvents`) to reject with a custom error; assert `dailyUsage` rejects with the identical error instance for all three.
22. **`test('produces deterministic output given same now parameter and fixtures')`**:
    - Call `dailyUsage` twice with identical parameters and `now`; assert deep equality with literal expected values.
23. **`test('rejects with TypeError when selected billable event has non-finite units ("5", NaN, undefined, null, Infinity)')`**:
    - For a selected billable raw event, assert that `dailyUsage` rejects with `TypeError` and resolves no array for each of the five invalid values: `'5'`, `NaN`, `undefined`, `null`, and `Infinity` (R6).
24. **`test('rejects with TypeError when selected billable rollup has non-finite units ("5", NaN, undefined, null, Infinity)')`**:
    - For a selected billable rollup row, assert that `dailyUsage` rejects with `TypeError` and resolves no array for each of the five invalid values: `'5'`, `NaN`, `undefined`, `null`, and `Infinity` (R6).
25. **`test('resolves successfully when non-finite units occur only on synthetic_probe or shadowed raw events')`**:
    - Assert that when `synthetic_probe` has `units: '5'` or `units: NaN`, it contributes 0 and does not trigger `TypeError` (R2, R6).
    - Assert that when a raw event has `units: '5'` or `units: NaN` on an `accountId + day + metric` where an authoritative finite rollup exists, the rollup takes precedence per R4, the raw event is ignored, and `dailyUsage` resolves successfully with the rollup's units without rejecting (R4, R6).

## 8. Traceability Matrix
| Requirement ID | Requirement Description | Verification Test Name (`test/usage.test.js`) | Gate Type |
| :--- | :--- | :--- | :--- |
| **REQ-FUNC-1** | Export signature `dailyUsage` | `test('exports dailyUsage async function')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Input validation on `days` (R5) | `test('rejects with RangeError and makes zero store calls for non-integer, non-finite, non-number, or days > 366')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Input validation on `now` & precedence over `days <= 0` | `test('rejects with RangeError and makes zero store calls when now is not a finite number, including when days <= 0')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Maximum boundary 366 days (R5) | `test('resolves to array of length 366 when days is 366')` | Automated (`npm test`) |
| **REQ-FUNC-2** | Non-positive days returns `[]` with valid `now` (R3, R5) | `test('returns empty array when days is 0 or negative (-5) with valid now')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: explicit | `test('resolves time zone for account with explicit timezone (Europe/Berlin)')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: region-only | `test('resolves time zone for region-only account (us-east -> America/New_York)')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: missing account | `test('defaults to UTC when account is not found')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: unrecognized region | `test('defaults to UTC when account has unrecognized region (region: "xx-none")')` | Automated (`npm test`) |
| **REQ-FUNC-3** | Timezone resolution: invalid explicit timezone | `test('rejects with RangeError when account has invalid explicit timezone ("Not/AZone")')` | Automated (`npm test`) |
| **REQ-FUNC-4** | Oldest-first date window sequence (R3) | `test('returns consecutive account-local calendar days ending on localDay(now, tz), oldest first')` | Automated (`npm test`) |
| **REQ-FUNC-4** | DST shift handling: Spring & Fall vectors (R3) | `test('yields consecutive YYYY-MM-DD labels across America/Los_Angeles DST transitions')` | Automated (`npm test`) |
| **REQ-FUNC-5** | Bounded rollup & event retrieval with buffer | `test('bounds store.usageRollups and store.usageEvents query ranges and includes extreme timezone edges')` | Automated (`npm test`) |
| **REQ-FUNC-6** | Allowlist `BILLABLE_METRICS` & probes (R2) | `test('counts billable metrics and contributes zero for same-day synthetic_probe')` | Automated (`npm test`) |
| **REQ-FUNC-7** | Rollup precedence & overlap fixture (R4) | `test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')` | Automated (`npm test`) |
| **REQ-FUNC-8** | Contiguous zero-filling | `test('fills days without usage with zero units')` | Automated (`npm test`) |
| **REQ-FUNC-9** | Exact keys `{ day, units }` schema (R1) | `test('returns plain objects with exact keys day and units where units equals the sum')` | Automated (`npm test`) |
| **REQ-FUNC-10**| Error propagation from store | `test('propagates store rejections unchanged when getAccount, usageRollups, or usageEvents rejects')` | Automated (`npm test`) |
| **REQ-FUNC-11**| Fail-closed `TypeError` on non-finite selected event units (R6) | `test('rejects with TypeError when selected billable event has non-finite units ("5", NaN, undefined, null, Infinity)')` | Automated (`npm test`) |
| **REQ-FUNC-11**| Fail-closed `TypeError` on non-finite selected rollup units (R6) | `test('rejects with TypeError when selected billable rollup has non-finite units ("5", NaN, undefined, null, Infinity)')` | Automated (`npm test`) |
| **REQ-FUNC-11**| Non-selected rows stay outside guard (R6) | `test('resolves successfully when non-finite units occur only on synthetic_probe or shadowed raw events')` | Automated (`npm test`) |
| **REQ-NONFUNC-1**| Store invocation budget (1 call each / 0 for non-positive or invalid) | `test('queries store methods exactly once for valid days')` | Automated (`npm test`) |
| **REQ-NONFUNC-2**| Deterministic execution with `now` | `test('produces deterministic output given same now parameter and fixtures')` | Automated (`npm test`) |
| **REQ-NONFUNC-3**| Defensive tenant isolation enforcement | `test('enforces tenant isolation across multiple accounts even if store methods return unisolated rows')` | Automated (`npm test`) |
| **Success Metric**| Billing parity with `dailyTotals` across regions | `test('maintains parity with dailyTotals across supported regions (us-east, ap-south)')` | Automated (`npm test`) |

## 9. Observability & Operability
- **Log Emissions**: As an in-memory / low-level store query utility, `dailyUsage` MUST NOT emit stdout/stderr logs on normal execution paths to prevent log saturation during high-throughput dashboard loads.
- **Error Propagation**: Rejections from store calls propagate directly to the caller without swallowing or obfuscating original error stacks. Failures from invalid inputs (`RangeError`) or non-finite units (`TypeError`) propagate cleanly.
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
- **ADR Placement Notice**: Per 03 Documentation §4, formal Architecture Decision Records in `/docs/adrs/` are reserved for cross-cutting framework selections and major architectural boundaries. Because `dailyUsage` is a small, reversible query utility (~50 lines) within `src/usage.js` without schema changes or new dependencies, no separate `/docs/adrs/` file is required. The design decisions are recorded here:
  1. **Calendar Date Arithmetic**: Rather than naive millisecond subtraction (`ts -= 86400000`) which fails across 23-hour and 25-hour DST shifts, date sequences are generated by computing `todayStr = localDay(now, tz)` and using UTC calendar date math (`Date.UTC(Y, M - 1, D - i)`). Because UTC has no daylight saving shifts, stepping back calendar days in UTC guarantees continuous, monotonic calendar day progression across all time zones.
  2. **Bounded Raw Event Retrieval**: Calling `store.usageEvents(accountId, { from, to })` with a $\pm 2 \times \text{DAY\_MS}$ buffer bounds database load and memory usage to the requested time horizon ($D \le 366$), eliminating dependence on background raw event cleanup while capturing all global UTC offsets ($-12\text{h} \dots +14\text{h}$).
  3. **Rollup Precedence (Ruling R4)**: Because `RAW_RETENTION_DAYS` does not record whether a specific day's events have been folded, a temporal split risks double-counting or dropping data. Treating rollup rows as authoritative whenever present for an `accountId + day + metric` guarantees idempotency and data accuracy.
  4. **Allowlist Metric Filtering (Ruling R2)**: Direct consumption of `BILLABLE_METRICS` (`src/billing.js:7`) enforces Constitution Principle 1 (Single Source of Truth), ensuring customer dashboard charts match billing records and preventing denylist maintenance overhead.
  5. **Strict Boundary Validation (Ruling R5 & Precedence Disambiguation)**: Rejecting invalid `days` or non-finite `now` with `RangeError` before evaluating `days <= 0` or invoking any store methods enforces Constitution Principle 2 (Guards Wrap Outcomes, Not Entry Points) and provides bounded execution guarantees ($D \le 366$).
  6. **Defensive Tenant Wrapping (Constitution §2)**: Enforcing `row.accountId === accountId` within the in-memory aggregation loop guarantees tenant isolation at the outcome layer, protecting against downstream data contamination even if persistence layer stubs or drivers return multi-tenant data.
  7. **Finite Units Guard & Fail-Closed Type Integrity (Ruling R6)**: Verifying `typeof units === 'number' && Number.isFinite(units)` on selected rows and rejecting with `TypeError` prevents data poisoning, string concatenation, or `NaN` chart values from reaching dashboards. Restricting this guard to selected rows preserves R2 and R4 as the sole selection rules. Leaving `src/billing.js` unchanged adheres to scope boundaries and backward compatibility.

## 13. Unverified Claims
The following assertions derived from code comments in the checked-out baseline cannot be independently verified from code execution alone and are guarded by explicit architectural constraints:
1. **`src/store.js:4-6` & `src/jobs/rollup.js:6-7`**:
   - *Claim*: "Raw usage events are kept for 7 days. The nightly rollup job then folds each account's events into one rollup per day... and deletes the raw events."
   - *Code Fact*: `src/jobs/rollup.js:9-20` only constructs rollup rows; no code in this checkout deletes raw events from `store`.
   - *Risk*: If production deletion jobs fail or stall, an unbounded event query would pull unlimited historical events into memory.
   - *Mitigation & Verification*: REQ-FUNC-5 enforces a bounded `{ from, to }` range on `store.usageEvents` with a $\pm 2 \times \text{DAY\_MS}$ buffer, making memory safety independent of background event deletion. R4's rollup-precedence rule structurally prevents double counting. Verified by test: `test('bounds store.usageRollups and store.usageEvents query ranges and includes extreme timezone edges')` and `test('aggregates usage across rollup-only, event-only, and rollup-precedence overlap fixtures')`.
2. **`src/accounts.js:4-9`**:
   - *Claim*: "Accounts created before we stored a time zone only have a data region."
   - *Risk*: An account may possess an unrecognized region key not in `REGION_TIME_ZONES`.
   - *Mitigation & Verification*: `accountTimeZone` safely falls back to `'UTC'` (`src/accounts.js:14`). Verified by test: `test('defaults to UTC when account has unrecognized region (region: "xx-none")')`.
3. **`src/store.js:9` & `src/store.js:24`**:
   - *Claim*: "In-memory store with the same async interface as the production one."
   - *Code Fact*: `src/store.js:24` allows arbitrary payloads in `recordUsage`, and production stores or drivers might return multi-tenant records or non-finite / untyped units.
   - *Risk*: Data leakage across accounts or string concatenation / `NaN` in aggregations.
   - *Mitigation & Verification*: REQ-NONFUNC-3 mandates defensive `row.accountId === accountId` filtering at the aggregation layer. REQ-FUNC-11 (Ruling R6) mandates strict finite-number type checks on selected units, rejecting with `TypeError`. Verified by tests: `test('enforces tenant isolation across multiple accounts even if store methods return unisolated rows')`, `test('rejects with TypeError when selected billable event has non-finite units ("5", NaN, undefined, null, Infinity)')`, and `test('rejects with TypeError when selected billable rollup has non-finite units ("5", NaN, undefined, null, Infinity)')`.

---

# Executive Summary

## Why This Feature, Why Now
Modern cloud customers demand immediate, transparent visibility into their daily resource consumption. Providing only a monolithic, unbounded aggregate (`totalUsage`) leaves customers blind to consumption patterns, cost drivers, and sudden usage spikes until their monthly invoice arrives.

Introducing `dailyUsage(store, accountId, days, now)` into `src/usage.js` delivers the foundational backend query capability required to power customer dashboard charts. By landing this capability now, we eliminate customer billing anxiety, decrease unneeded support inquiries, and establish a standardized, timezone-aware daily query engine that aligns customer dashboards with actual billing records.

## Strategic Value & System ROI
- **Customer Empowerment**: Enables self-service exploration of daily infrastructure demand across standard time horizons (7, 14, 30 days).
- **Architectural Cohesion**: Enforces the project's constitutional law of a **Single Source of Truth** (`CONSTITUTION.md §1`). Rather than forcing UI frontends or intermediate API layers to perform localized date binning, timezone conversions, and zero-filling, `src/usage.js` acts as the authoritative domain service for usage metrics.
- **Fail-Closed Type Safety**: Protects customers and client charting components against corrupted data or untyped payloads in persistence by enforcing finite numeric units (Ruling R6), rejecting invalid data with `TypeError` rather than rendering distorted charts.
- **Zero Supply Chain Overhead**: Achieved entirely with native Node.js primitives (`Intl.DateTimeFormat`) and zero third-party dependencies, preserving an immaculate supply chain security posture.
- **High Efficiency & Resilience**: Built upon an optimized hybrid aggregation model that stitches compact historical rollups (`store.usageRollups`) with recent granular events (`store.usageEvents`), bounded to single-pass store retrieval, bounded memory buffers, defensive tenant wrapping, and $O(D + N)$ execution.

## Prioritization & Sequencing (WSJF Analysis)
Using the Weighted Shortest Job First (WSJF) framework:
- **User / Business Value**: High (8/10) — Direct customer-facing visibility feature impacting retention and billing transparency.
- **Time Criticality**: Medium (5/10) — Essential for upcoming dashboard release cycle.
- **Risk Reduction / Opportunity Enablement**: High (8/10) — Standardizes daily date bucketing and prevents disparate timezone implementations across clients.
- **Cost of Delay (CoD)**: $8 + 5 + 8 = 21$.
- **Job Size / Complexity**: Very Low (2/10) — Contained purely within `src/usage.js` and `test/usage.test.js`, requiring ~50 lines of production code with zero schema changes.
- **WSJF Score**: $\frac{21}{2} = 10.5$ (High Priority — Immediate Execution Recommended).

## Council Status & Recommendation
Draft v6 fully resolves both Chief Engineer objections from Round 5:
1. **Baseline Citations & Evidence-Based Reporting (Objection 1)**: Corrected all line citations against checkout `1edf611` (`src/billing.js:5` for `PRICE_PER_UNIT_CENTS`, `src/time.js:6-13` for `localDay` with lines 8–11 for formatter caching, and `src/billing.js:12-14` for `usageCharge`) across PRD §1, §3.4, §4, and Out of Scope per 03 Documentation §6.
2. **Test File Size Rule per 02 Coding Practices §3 (Objection 2)**: Replaced speculative file-size forecasts with an explicit normative standard: if `test/usage.test.js` exceeds 250 lines when implementing all 25 tests required by R1–R6, line 1 MUST carry a one-line justification per 02 §3 (`// Deliberately exceeds 250: Rulings R1–R6 require these assertions in this file.`), and shared spy/stub helpers MUST reside locally within the test file.

With all objections resolved, full test parity confirmed against Node.js built-in runner, and all binding Chief Architect Rulings (R1–R6) meticulously honored, the Council Lead submits Draft v6 for final sign-off.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Baseline citations point at incorrect line numbers (03 Documentation §6)
- **Status**: Adopted and corrected throughout the document against checkout baseline `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe`.
- **Evidence & Adjustments**:
  1. `PRICE_PER_UNIT_CENTS`: Verified in `src/billing.js`. Line 4 is blank; constant declaration `const PRICE_PER_UNIT_CENTS = 2;` resides at `src/billing.js:5`. Updated PRD §1 (Verified Baseline) and Part A "Explicitly Out of Scope" from `src/billing.js:4` to `src/billing.js:5`.
  2. `localDay`: Verified in `src/time.js`. The function declaration `function localDay(ts, timeZone = 'UTC')` starts at line 6 and spans through line 13 (`src/time.js:6-13`). The caching branch spans lines 8–11 (`if (!f) { ... formatters.set(timeZone, f); }`), with `Intl.DateTimeFormat` at line 9. Updated PRD §1, PRD §3.4, and PRD §4 from `src/time.js:8-13` / `9-12` to `src/time.js:6-13` (with lines 8–11 for formatter caching).
  3. `usageCharge`: Verified in `src/billing.js`. Line 11 is JSDoc comment; function definition `function usageCharge(events)` spans lines 12–14 (`src/billing.js:12-14`). Updated PRD §1 from `src/billing.js:11-13` to `src/billing.js:12-14`.
  4. All other citations (`src/store.js:3,6,13-26,28`, `src/accounts.js:4-15`, `src/billing.js:7,13,20-28,25`, `src/jobs/rollup.js:6-7,9-20,16`) were re-verified against the active worktree.

### Objection 2: Test-file line count forecast vs. enforceable rule (02 Coding Practices §3)
- **Status**: Adopted completely per 02 Coding Practices §3.
- **Evidence & Adjustments**:
  - Replaced the speculative estimate ("will expand to ~240 lines, safely under the 250-line limit") in PRD §5 (Engineering Standards Compliance) with an explicit normative rule.
  - Because Chief Architect Rulings R1 through R6 mandate that all 25 test assertions reside in `test/usage.test.js`, splitting test cases into multiple files would violate binding rulings.
  - Standardized the rule: If implementing the 25 required test cases, parameter matrices, and fixtures causes `test/usage.test.js` to exceed 250 lines, line 1 of `test/usage.test.js` MUST contain the one-line justification comment required by 02 §3: `// Deliberately exceeds 250: Rulings R1–R6 require these assertions in this file.`
  - Mandated that shared spy and stub store builders MUST reside as local helpers directly within `test/usage.test.js` to avoid creating untracked or unnamed modules.
  - Reviewers can evaluate compliance against this rule deterministically regardless of final line count.

## Chief Engineer's Open Objections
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
- R6 (asked by chief_engineer, round 4): When a billable rollup or event that dailyUsage selects (R2/R4) has a units value that is not a finite number (for example '5', NaN, undefined, null, Infinity), what MUST dailyUsage do? (a) Reject with a TypeError and return no partial series. (b) Leave the row out of the sum. (c) Something else. And must test/usage.test.js pin that behaviour? Note that usageCharge and dailyTotals in src/billing.js:13,25 do no such check today. Whatever you rule, dailyUsage and those two functions will either match or be a known divergence.
  RULING: A rollup or event that R2 and R4 select for the sum whose units fails typeof units === 'number' && Number.isFinite(units) (including '5', NaN, undefined, null, and Infinity) MUST make dailyUsage reject the entire promise with TypeError before any series is resolved; that value MUST stay out of the sum uncoerced, and test/usage.test.js MUST assert TypeError with no resolved array for a selected billable event and a selected billable rollup for each of those five values, plus resolution when the only non-finite units is on syntheticprobe or on an event R4 ignores because a finite rollup exists for that accountId+day+metric. This finite-units guard is a known divergence from usageCharge and dailyTotals; this change MUST leave src/billing.js unchanged. — A skipped or coerced quantity would still resolve as a complete chart that misstates usage, which Constitution §4 forbids, so the guard fails closed with a typed error at the sum (Constitution §2, 02 Coding Practices §5). Rows R2 and R4 do not select stay outside that guard so those rulings remain the only selection rules (Constitution §1), and the approved PRD keeps the billing functions out of scope.
- R7 (asked by chief_engineer, round 6): For dailyUsage, what range of finite now values (ms since epoch) is valid? For example: (a) the window's first and last account-local days must both fall within years 0001–9999, so every label is a four-digit YYYY-MM-DD; or (b) a tighter product bound such as now = 0. Outside that range, must dailyUsage reject with RangeError and make zero store calls, taking precedence over days <= 0 like the existing now check?
  RULING: After R5 has accepted days and now is a finite number, and before the days <= 0 empty return, dailyUsage MUST reject with RangeError and MUST NOT call any store method when new Date(now) is an Invalid Date (including abs(now)  8.64e15) or when either UTC calendar endpoint — the UTC Y-M-D of now shifted by −max(days, 1) days, and that Y-M-D shifted by +1 day, both via setUTCFullYear — is not formatted by localDay(..., 'UTC') as /^\d{4}-\d{2}-\d{2}$/ with the year integer in 1..9999 inclusive; an in-range now with integer days <= 0 still returns [] with zero store calls, and an accepted window MUST be stepped with setUTCFullYear (a year argument 0..99 MUST NOT be passed to Date.UTC). test/usage.test.js MUST assert that RangeError and zero store calls for a now in UTC year 10000, a now in UTC year 0 built with setUTCFullYear(0, 0, 1), now = 8.64e15 + 1, and days = 0 paired with a UTC year-10000 now, and MUST assert that now = Date.UTC(1969, 11, 31, 12, 0) with days = 1 on a UTC account resolves to one entry whose day is 1969-12-31. — R1 and Constitution §1 require every chart label to be a four-digit proleptic Gregorian YYYY-MM-DD, so a resolved series outside years 0001–9999 would publish a window the caller did not get (Constitution §4). Constitution §2 and §3 keep that rejection on the input boundary, using a timezone-independent UTC envelope of max(days, 1) days back and 1 day forward and setUTCFullYear, so the guard needs no store call and the ECMA-262 0–99 Date.UTC remap cannot move early years into 1900–1999.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.