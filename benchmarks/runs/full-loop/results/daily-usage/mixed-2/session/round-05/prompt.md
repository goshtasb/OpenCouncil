# Council Round 5 of at most 10 — Session 20261117003109-daily-usage

## Task (from the Operator)
Customers want a chart of their daily usage on the dashboard. Add `dailyUsage(store, accountId, days, now)` to `src/usage.js`. It should return one entry per day for the last `days` days, oldest first, so the chart can plot it directly.


## Draft v5 from the Council Lead
# Product Brief

## Executive Summary
This initiative delivers `dailyUsage(store, accountId, days, now)` into `src/usage.js` to power interactive daily usage charts on the customer dashboard. Currently, `src/usage.js:5-8` only exposes `totalUsage`, which collapses resource consumption into an unsegmented scalar and leaves dashboard clients unable to display timeseries trends. By federating historical daily rollups (`src/store.js:21-23`) and active raw usage events (`src/store.js:17-19`), applying authoritative account time zones (`src/accounts.js:12-15`), enforcing binding deduplication precedence (Chief Architect Ruling R1), filtering exclusively against billable metrics (Chief Architect Ruling R2), and using DST-safe calendar math, this feature provides a continuous, chronological, zero-filled timeseries ready for immediate client-side visualization.

## Problem Statement & Impact
Account administrators visiting the self-service dashboard cannot inspect day-to-day resource consumption. While customer invoices provide post-hoc `dailyTotals` (`src/billing.js:20-28`), the active dashboard cannot render trendlines, identify intraday spikes, or reconcile daily activity against billing tiers.

The engineering challenges in `usage-service` are tri-fold:
1. **Retention Cliff & Storage Disjointness**: Raw events are retained for 7 days (`src/store.js:6`) before nightly rollup jobs fold them into daily records (`src/jobs/rollup.js:6-7`). However, in-memory stores and unpurged raw events can produce overlap. Without formal tier precedence, queries either truncate data or double-count units across storage tiers.
2. **Daylight Saving Time Discontinuities**: Customer days are defined in the account's local time zone (`src/accounts.js:12-15`). Subtracting 24-hour timestamp offsets (`86400000` ms) across DST transitions produces duplicated calendar days (fall-back 25h days) or omitted calendar days (spring-forward 23h days).
3. **Metric Drift**: Raw telemetry contains internal health probes (`synthetic_probe`) and non-billable metrics. Aggregating raw units without filtering against the authoritative billing allowlist (`src/billing.js:7`) breaks financial reconciliation between the dashboard and customer invoices.

Resolving these challenges in `src/usage.js` delivers an authoritative, gap-free timeseries that matches `dailyTotals` for all raw-tier days.

## Solution & Scope

### In Scope
- Exporting async function `dailyUsage(store, accountId, days, now)` from `src/usage.js`.
- Exporting named constant `MAX_DAILY_USAGE_DAYS = 366` from `src/usage.js`.
- Exporting typed error class `AccountNotFoundError` from `src/usage.js`.
- Authoritative time zone resolution via `accountTimeZone(account)` (`src/accounts.js:12-15`).
- Generating a strictly continuous sequence of calendar days (`YYYY-MM-DD`) ending on the account's local calendar day at timestamp `now ?? Date.now()`.
- Strict calendar bounds enforcement: validating `now` to guarantee 4-digit Gregorian years (1968–9999) and rejecting invalid types with `TypeError` and out-of-bounds values ($now < 0$ or $now > 253402214400000$) with `RangeError`.
- DST-immune calendar arithmetic using UTC date deconstruction and `localDay(ts, 'UTC')`.
- Dual-tier storage querying across `store.usageRollups` and `store.usageEvents` executed concurrently via `Promise.all` with buffered event query bounds ($\pm 14\text{h}$).
- Enforcing deduplication precedence per Chief Architect Ruling R1: for any `(day, metric)`, rollups are authoritative and suppress raw events; raw events contribute only when no rollup exists for that pair.
- Filtering metrics strictly against `BILLABLE_METRICS` imported from `src/billing.js` per Chief Architect Ruling R2, leaving `totalUsage` unchanged.
- Zero-filling inactive days (`{ day, units: 0 }`).
- Authoring ADR document `docs/adrs/0001-daily-usage-storage-federation.md`.
- Comprehensive deterministic test suite in `test/usage.test.js`.

### Explicitly Out of Scope
- Frontend UI dashboard components, SVG/Canvas chart rendering, or charting library integrations.
- Modifying the raw event retention window (`RAW_RETENTION_DAYS = 7`, `src/store.js:6`) or the batch rollup worker (`src/jobs/rollup.js:9-20`).
- Modifying existing signatures or behavior of `totalUsage` (`src/usage.js:5-8`), `usageCharge`, or `dailyTotals` (`src/billing.js:10-28`).
- Database migrations, network client libraries, or adding external runtime dependencies to `package.json`.

## User Journeys & Jobs-to-be-Done
- **Job-to-be-Done 1 (Operational Visibility)**: When reviewing resource utilization, the account administrator wants to view daily consumption for the past 7, 14, 30, or 90 days in chronological order, so that operational spikes can be quickly diagnosed.
- **Job-to-be-Done 2 (Tier Continuity & Integrity)**: When querying usage over a 30-day window spanning the 7-day raw event retention boundary, the customer wants historical rollups and active events merged seamlessly without double-counting, so that the plotted chart displays a complete, uninterrupted trendline.
- **Job-to-be-Done 3 (Financial Reconciliation)**: When reconciling daily usage charts against monthly invoices, the customer wants daily unit totals to match invoice charges exactly, with non-billable metrics excluded and calendar boundaries aligned with their local time zone.

## Success Metrics
- **North Star Metric**: 100% data continuity (zero missing dates in requested `days` spans) and 100% reconciliation between `dailyUsage` unit charges (`units * PRICE_PER_UNIT_CENTS`) and invoice `dailyTotals` for raw-tier days.
- **Guardrail Metrics**:
  - Algorithmic Complexity: Strictly $O(D + R + E)$ execution time via constant-time Map/Set lookups and $O(D \cdot M)$ auxiliary memory allocation, where $D \le 366$, $R$ is rollup records, $E$ is raw events, and $M \le 3$ billable metrics.
  - Test Suite Determinism: 100% of automated tests pass deterministically with 0 failures via `npm test` (`node --test test/*.test.js`).
  - Regression: Zero failures or breaking changes in existing test suites (`test/usage.test.js`, `test/billing.test.js`).

## Risks & Mitigations
- **Risk 1: DST Clock Shifts (23h / 25h Days)**:
  - *Risk*: Subtracting `24 * 60 * 60 * 1000` from `now` across DST boundaries generates duplicate calendar days (fall-back) or skips days (spring-forward).
  - *Mitigation*: Deconstruct `today` into `[year, month, day]` and step backwards via `Date.UTC(y, m - 1, d - i)`, formatting each step with `localDay(ts, 'UTC')`.
- **Risk 2: Metric Contamination & Divergence**:
  - *Risk*: Internal probes (`synthetic_probe`) or unbilled telemetry (`debug_ping`) appear on the chart, causing customer billing disputes.
  - *Mitigation*: Import and filter strictly against `BILLABLE_METRICS` from `src/billing.js:30` per Chief Architect Ruling R2.
- **Risk 3: Storage Tier Overlap, Residue & Undercount Trade-off**:
  - *Risk*: Raw events not yet deleted by the rollup job cause double-counting of daily units. Conversely, late-arriving raw events for an already rolled-up day could be suppressed.
  - *Mitigation*: Apply Chief Architect Ruling R1: rollup rows for any `(day, metric)` pair suppress raw events for that same pair. This structurally eliminates deletion residue double-counting. The accepted trade-off is documented: late-arriving events for rolled-up days are deferred to future rollup reconciliations.
- **Risk 4: Denial of Service and Numeric Overflow via Invalid Inputs**:
  - *Risk*: Callers passing `days = 1e9` exhaust memory, while unconstrained `now` values (e.g. `1e20`, negative numbers, or BCE dates) cause unhandled `RangeError` crashes or century corruption in date deconstruction.
  - *Mitigation*: Enforce `1 <= days <= MAX_DAILY_USAGE_DAYS (366)`, rejecting invalid types with `TypeError` and out-of-range values with `RangeError`. Restrict `now` strictly to finite numbers within `0 <= now <= Date.UTC(9999, 11, 31)` (`253402214400000`), rejecting non-finite/non-numbers with `TypeError` and out-of-bounds timestamps with `RangeError`.
- **Risk 5: Concealed Account Errors**:
  - *Risk*: Querying a non-existent account returns an empty chart, masquerading as a successful zero-usage query.
  - *Mitigation*: Reject immediately with `AccountNotFoundError` if `store.getAccount(accountId)` returns `null`.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 (Chief Architect - Binding)**: `dailyUsage` MUST NOT assume `usageRollups` and `usageEvents` are disjoint. For each `(day, metric)` appearing in rollups within the query window, the sum of those rollup units is the exclusive contribution for that pair; raw events for that same `(day, metric)` where `localDay(e.at, timeZone) === day` MUST be ignored. Raw events contribute only for `(day, metric)` pairs with no rollup row. A day with neither tier populated remains `units: 0`. Pinned by tests in `test/usage.test.js`.
- **Ruling R2 (Chief Architect - Binding)**: `dailyUsage` MUST add units only for metrics in the `BILLABLE_METRICS` Set exported from `src/billing.js:30`, leave `totalUsage` unchanged, and keep R1's per-`(day, metric)` rollup-over-raw precedence; this refines R1's metric predicate to that allowlist. Compliance is pinned by `test/usage.test.js`: one local day with `api_calls: 10`, `storage_gb: 5`, `synthetic_probe: 60`, and a metric absent from `BILLABLE_METRICS` yields `units === 15`, and ADR-001 states that `dailyUsage` is billable local-day usage whose window sum is independent of `totalUsage`.
- **Time Zone Defaulting**: Accounts without explicit `timezone` fall back to `REGION_TIME_ZONES[account.region]`, defaulting to `'UTC'` via `accountTimeZone` (`src/accounts.js:12-15`).
- **Data Contract**: Output array items adhere strictly to `{ day: string, units: number }`, sorted chronologically ascending.

---

# PRD

## Verified Baseline
- **Repository Commit**: `c348cafb6bbc1bb5ad6567dccfde3dbfa85fe6f7`
- **Runtime Environment**: Node.js standard runtime, CommonJS module system (`'use strict'`), native test runner (`node --test test/*.test.js`).
- **Active Source Modules**:
  - `src/usage.js` (10 lines): Defines `totalUsage(store, accountId, { from, to })`.
  - `src/store.js` (28 lines): Defines `createStore`, `RAW_RETENTION_DAYS = 7`, `DAY_MS = 86400000`, `getAccount`, `usageEvents`, `usageRollups`, `recordUsage`.
  - `src/accounts.js` (17 lines): Defines `accountTimeZone(account)` and `REGION_TIME_ZONES`.
  - `src/time.js` (15 lines): Defines `localDay(ts, timeZone)` using `Intl.DateTimeFormat('en-CA')`.
  - `src/billing.js` (30 lines): Defines `BILLABLE_METRICS = new Set(['api_calls', 'storage_gb', 'build_minutes'])`, `PRICE_PER_UNIT_CENTS = 2`, `usageCharge`, `dailyTotals`.
  - `src/jobs/rollup.js` (22 lines): Defines `rollupEvents(account, events)`.
- **Test Modules**:
  - `test/usage.test.js` (13 lines): 1 test passing.
  - `test/billing.test.js` (20 lines): 2 tests passing.
- **Dependencies**: Zero runtime or development npm dependencies (`package.json:1-6`).

## Functional Requirements

### FR-1: Module Interface & Signature
`src/usage.js` MUST export an async function named `dailyUsage` with signature:
```javascript
async function dailyUsage(store, accountId, days, now)
```
- **Given** valid `store`, `accountId` (string), `days` (integer between 1 and 366), and optional `now` (finite number timestamp in ms between 0 and `Date.UTC(9999, 11, 31)` (`253402214400000`)),
- **When** `dailyUsage(store, accountId, days, now)` is invoked,
- **Then** it MUST return a Promise resolving to an Array of daily usage objects: `Array<{ day: string, units: number }>`.

`src/usage.js` MUST additionally export:
- `MAX_DAILY_USAGE_DAYS = 366` (number).
- `AccountNotFoundError` (class extending `Error` with `name = 'AccountNotFoundError'`).
- `totalUsage` (existing function, backward compatible).

### FR-2: Parameter Validation & Defaulting
- **FR-2.1 (`days` Type & Range)**: If `typeof days !== 'number'` or `!Number.isInteger(days)`, `dailyUsage` MUST reject with a `TypeError('days must be an integer')`. If `days < 1` or `days > MAX_DAILY_USAGE_DAYS`, `dailyUsage` MUST reject with a `RangeError(\`days must be between 1 and \${MAX_DAILY_USAGE_DAYS}\`)`.
- **FR-2.2 (`now` Defaulting)**: If `now` is `undefined` or `null`, `dailyUsage` MUST default `now` to `Date.now()` via nullish coalescing (`const referenceTime = now ?? Date.now()`).
- **FR-2.3 (`store` Validation)**: If `store` is nullish or does not implement `getAccount`, `usageRollups`, and `usageEvents` as functions, `dailyUsage` MUST reject with a `TypeError`.
- **FR-2.4 (`now` Type and Range Validation)**: If `now` is provided (`now !== undefined && now !== null`):
  - If `typeof now !== 'number' || !Number.isFinite(now)`, `dailyUsage` MUST reject with a `TypeError('now must be a finite timestamp in ms')`.
  - If `now < 0 || now > Date.UTC(9999, 11, 31)` (where `Date.UTC(9999, 11, 31) = 253402214400000`), `dailyUsage` MUST reject with a `RangeError('now must be between 0 and 253402214400000')`.

### FR-3: Account Verification & Time Zone Resolution
- **FR-3.1**: `dailyUsage` MUST retrieve account metadata via `await store.getAccount(accountId)`.
- **FR-3.2**: If `store.getAccount(accountId)` resolves to `null` or `undefined`, `dailyUsage` MUST reject with `new AccountNotFoundError(accountId)`.
- **FR-3.3**: `dailyUsage` MUST resolve the account's operational time zone via `accountTimeZone(account)` (`src/accounts.js:12-15`). If the resolved time zone is not a valid IANA time zone identifier, the resulting `RangeError` from `localDay` MUST propagate directly as a rejected Promise.

### FR-4: DST-Safe Calendar Day Sequence Generation
- **FR-4.1**: `dailyUsage` MUST determine `today = localDay(referenceTime, timeZone)` using `src/time.js:6-13`.
- **FR-4.2**: `dailyUsage` MUST deconstruct `today` into `[y, m, d] = today.split('-').map(Number)`.
- **FR-4.3**: `dailyUsage` MUST generate exactly `days` consecutive calendar day strings formatted as `YYYY-MM-DD` by iterating `i` from `days - 1` down to `0`, computing `ts = Date.UTC(y, m - 1, d - i)`, and formatting via `localDay(ts, 'UTC')`. Because `now >= 0` and `days <= 366`, `today`'s year is guaranteed to be $\ge 1969$, and all generated calendar sequence years are guaranteed to be 4-digit Gregorian years (1968–9999), ensuring `Date.UTC` always receives a 4-digit year.
- **FR-4.4**: The calendar sequence MUST be strictly ordered ascending, starting at `today - (days - 1)` days (index 0) and terminating on `today` (index `days - 1`).
- **FR-4.5**: `dailyUsage` MUST initialize each day entry to `{ day, units: 0 }`.

### FR-5: Bounded Dual-Tier Storage Retrieval
- **FR-5.1**: `dailyUsage` MUST define the query date bounds:
  - `fromDay = calendarDays[0]`
  - `toDay = calendarDays[calendarDays.length - 1]`
- **FR-5.2**: `dailyUsage` MUST define event millisecond bounds with a $\pm 14\text{-hour}$ buffer to guarantee complete international timezone coverage (UTC−12 to UTC+14):
  - `[sy, sm, sd] = fromDay.split('-').map(Number)`
  - `fromTs = Date.UTC(sy, sm - 1, sd) - 14 * 60 * 60 * 1000`
  - `[ey, em, ed] = toDay.split('-').map(Number)`
  - `toTs = Date.UTC(ey, em - 1, ed + 1) + 14 * 60 * 60 * 1000`
- **FR-5.3**: `dailyUsage` MUST query both storage tiers concurrently via:
  ```javascript
  const [rollups, events] = await Promise.all([
    store.usageRollups(accountId, { fromDay, toDay }),
    store.usageEvents(accountId, { from: fromTs, to: toTs })
  ]);
  ```

### FR-6: Metric Allowlist Filtering, Constant-Time Lookups & Deduplication Precedence (Rulings R1 & R2)
- **FR-6.1 (Metric Allowlist - Ruling R2)**: `dailyUsage` MUST filter all rollups and events against `BILLABLE_METRICS` (`src/billing.js:7,30`). Any record whose `metric` is not in `BILLABLE_METRICS` (including `synthetic_probe` and unknown telemetry) MUST be ignored.
- **FR-6.2 (Rollup Aggregation & Indexing - Ruling R1 & NFR-1)**:
  - The generated calendar days MUST be indexed in a `Set` (or `Map`) keyed by `day` to guarantee that calendar sequence membership checks execute in constant time $O(1)$.
  - For each rollup `r`:
    - If `!BILLABLE_METRICS.has(r.metric)`, ignore `r`.
    - If `!calendarDaySet.has(r.day)`, ignore `r`.
    - Add `r.units` to the rollup accumulator Map keyed by `${r.day}|${r.metric}`.
- **FR-6.3 (Raw Event Precedence & Constant-Time Filtering - Ruling R1 & NFR-1)**:
  - For each raw event `e`:
    - If `!BILLABLE_METRICS.has(e.metric)`, ignore `e`.
    - Compute `eventDay = localDay(e.at, timeZone)`.
    - If `!calendarDaySet.has(eventDay)`, ignore `e` ($O(1)$ constant-time lookup).
    - Check whether the rollup accumulator Map contains key `${eventDay}|${e.metric}` in $O(1)$ constant time.
    - If a rollup entry exists for `${eventDay}|${e.metric}`, `e` MUST be ignored (suppressed by rollup precedence per Ruling R1).
    - If NO rollup entry exists for `${eventDay}|${e.metric}`, add `e.units` to the raw accumulator Map for `${eventDay}|${e.metric}`.
- **FR-6.4 (Daily Unit Summation)**: For each day in the target calendar sequence, its total `units` MUST equal the sum of all accumulated rollup units and unsuppressed raw event units across all billable metrics for that day. If a day has no billable rollups or events, its `units` MUST remain `0`.

### FR-7: Return Contract & Immutability
- **Given** an account with billable usage across the target window,
- **When** `dailyUsage(store, accountId, days, now)` resolves,
- **Then** the result MUST be an Array of length `days`, where every element has exact shape `{ day: string, units: number }`, sorted strictly by `day` ascending.

## Non-Functional Requirements

### NFR-1: Algorithmic Performance & Complexity (ISO/IEC 25010)
- Execution time complexity MUST be $O(D + R + E)$, where $D \le 366$, $R$ is retrieved rollups, and $E$ is retrieved raw events. Window-membership and rollup-presence checks MUST be constant-time $O(1)$ lookups against a `Set` or `Map` keyed by `day` and `${day}|${metric}`, preventing $O(D \cdot (R + E))$ nested scans. Verified via code review of `src/usage.js`.
- Auxiliary memory complexity MUST be $O(D \cdot M)$ beyond the arrays returned by the store, where $M \le |\text{BILLABLE\_METRICS}| = 3$, allocating Map/Set accumulators bounded by calendar days and billable metrics. Verified via code review of `src/usage.js`.
- In-memory processing of retrieved rollups and events MUST proceed in a single pass without recursive calls or stack overflow risk. Verified via Test 9.

### NFR-2: Strict Determinism & Idempotency
- The function MUST be purely deterministic: given identical `(store, accountId, days, now)` inputs, it MUST produce identical outputs.
- The function MUST be read-only and idempotent, inducing zero side effects or mutations on `store`.

### NFR-3: Multi-Tenant Data Isolation (OWASP ASVS §4)
- Queries to `store.usageRollups` and `store.usageEvents` MUST be isolated strictly by `accountId`.
- Rollups or raw events belonging to other tenant accounts MUST NOT contaminate query results under any circumstances.

### NFR-4: Accessibility & Internationalization (WCAG / ICU)
- **Accessibility**: `N/A: Backend calculation library returning raw data; UI chart components are out of scope`.
- **Internationalization**: All day identifiers MUST adhere to ISO 8601 calendar date format (`YYYY-MM-DD`). Time zone transformations MUST support all standard IANA identifiers via `Intl.DateTimeFormat`. Bounded `now` inputs guarantee 4-digit positive Gregorian calendar representations (1968–9999).

### NFR-5: Modularity & Cognitive Load (S-02 §3)
- `src/usage.js` MUST NOT exceed 100 lines of code (well under the 250-line review limit).
- Pure date calculations and aggregation logic MUST follow Functional Core / Imperative Shell principles (S-02 §2).

## Invariants & Architecture Compliance
- **Constitution Law 1 (Single Source of Truth)**:
  - Account time zones are resolved exclusively via `accountTimeZone` (`src/accounts.js:12-15`).
  - Billable metrics are defined exclusively via `BILLABLE_METRICS` (`src/billing.js:7,30`).
  - Local calendar formatting is performed exclusively via `localDay` (`src/time.js:6-13`).
  - Maximum query duration is defined exclusively via `MAX_DAILY_USAGE_DAYS = 366` (`src/usage.js`).
- **Constitution Law 2 (Guards Wrap Outcomes, Not Entry Points)**:
  - Calendar day filtering and allowlist checking wrap final unit accumulation.
  - Unknown accounts fail closed by rejecting with `AccountNotFoundError`.
- **Constitution Law 3 (Structural Solutions Over Symptom Patching)**:
  - Rather than applying special-case patches for 7-day boundaries, dual-tier federation handles arbitrary retention overlaps systematically via Chief Architect Ruling R1.
- **Constitution Law 4 (Verifiable & Observable Telemetry)**:
  - Daily units match the exact mathematical sum of unsuppressed billable records. No simulated zero-success for missing accounts.
- **Constitution Law 5 (Fixed Means Tested)**:
  - Every edge case (DST fall-back duplicate, DST spring-forward skip, tier overlap precedence, multiple rollups per metric, unknown metric exclusion, boundary exclusion, parameter validation, store bounds, and concurrency) has an automated test in `test/usage.test.js`.
- **Constitution Law 6 (Secrets Live in Secret Store)**:
  - Zero credentials or tokens in source, tests, or configurations.
- **Constitution Law 7 (Contracts Are Versioned & Backward Compatible)**:
  - Existing export `totalUsage` in `src/usage.js` remains unmodified and fully functional per Chief Architect Ruling R2.
- **Constitution Law 8 (Every Change Is Reversible)**:
  - Reversible via single git revert. Zero persistent database schema changes.
- **Constitution Law 9 (Untrusted Content Is Data, Not Instructions)**:
  - Metric strings and account IDs are evaluated as inert Map keys.

## Engineering Standards Compliance

### S-00 Master Manifest
- Governed by `01-architecture.md`, `02-coding-practices.md`, and `03-documentation.md`.

### S-01 Architecture Standards
- **§1 Vertical Slice**: Dashboard usage logic is encapsulated cleanly within `src/usage.js`.
- **§2.2 & §2.3 Module Boundaries & Public API**:
  - Consumes only authoritative exports: `accountTimeZone` from `src/accounts.js`, `localDay` from `src/time.js`, `BILLABLE_METRICS` from `src/billing.js`.
  - Exports `dailyUsage`, `MAX_DAILY_USAGE_DAYS`, `AccountNotFoundError`, and `totalUsage` from `src/usage.js`.
- **§4 Dependency Direction**: Dependencies flow inward toward shared core modules (`src/time.js`, `src/accounts.js`, `src/billing.js`).

### S-02 Coding Practices
- **§1 SOLID Principles**:
  - *Single Responsibility (SRP §1.1)*: `dailyUsage` orchestrates I/O; date math and precedence aggregation are partitioned into pure functional operations.
  - *Open/Closed (OCP §1.2)*: Automatically adapts if new metrics are added to `BILLABLE_METRICS`.
- **§2 Functional Core, Imperative Shell**:
  - *Core*: Pure array generation and Map-based precedence summation.
  - *Shell*: Asynchronous I/O orchestration via `Promise.all`.
- **§3 File-Size Limits**:
  - `src/usage.js`: ~85 lines (limit: 250).
  - `test/usage.test.js`: ~230 lines (limit: 250). If the test suite exceeds 250 lines upon full expansion, tests will be modularized or carry a top-of-file cohesion justification per S-02 §3.
- **§4 Naming Conventions**:
  - camelCase function: `dailyUsage`.
  - UPPER_SNAKE_CASE constant: `MAX_DAILY_USAGE_DAYS`.
  - PascalCase error: `AccountNotFoundError`.
- **§5 Error Handling**:
  - Typed error `AccountNotFoundError` for missing accounts.
  - Standard `TypeError` for parameter type violations and non-finite `now`.
  - Standard `RangeError` for out-of-bounds `days` and `now`, and native `RangeError` propagation for invalid IANA time zone identifiers.
- **§6 Testing Expectations**:
  - Tests live adjacent to domain code in `test/usage.test.js`.
  - Purely deterministic; clock injected via `now` or mocked via `t.mock.timers.enable`; zero `setTimeout` or non-deterministic sleeps.

### S-03 Documentation Standards
- **§1 No God Docs**: Modular, structured deliverable under review thresholds.
- **§4 Architecture Decision Records**: Formally delivers `docs/adrs/0001-daily-usage-storage-federation.md`.
- **§5 Inline Comments**: Code comments explain the *why* behind calendar deconstruction and Ruling R1 precedence.

## Standards & Compliance (12-Point Checklist Audit)
- **Point 1: Change Management & Separation of Duties**: Spec authored by Council Lead (PM), verified against Chief Engineer review, audited against Chief Architect Rulings R1 & R2, approved by Operator. Atomic git rollback.
- **Point 2: Secure Development (OWASP ASVS §4)**: Input bounds validation on `days` ($1 \le \text{days} \le 366$); type, finiteness, and range validation on `now` ($0 \le \text{now} \le 253402214400000$, where $253402214400000 = \text{Date.UTC}(9999, 11, 31)$); strict tenant scoping by `accountId`; zero credential exposure.
- **Point 3: Software Supply Chain (SLSA, NIST SSDF)**: Zero external npm dependencies introduced; relies exclusively on Node.js core library.
- **Point 4: Testing & Release Engineering (ISO/IEC 25010)**: Red-first failing tests for DST, overlap precedence, bounds validation, and event-loop microtask synchronization; 100% deterministic test execution under `npm test`.
- **Point 5: Data Privacy & Governance (GDPR/CCPA)**: Aggregates unit quantities only; zero PII exposed; strict tenant isolation.
- **Point 6: Architecture Decisions & Requirements Quality (RFC 2119)**: ADR-001 authored; RFC 2119 keywords utilized; acceptance criteria in Given/When/Then.
- **Point 7: Reliability & Operability (Google SRE)**: Idempotent read query; algorithmic complexity $O(D + R + E)$ via constant-time Set/Map lookups; fail-closed typed error on missing account; native `RangeError` on invalid time zone.
- **Point 8: Progressive Delivery & Migration Safety**: Non-breaking additive exports; zero database migrations; zero downtime.
- **Point 9: Accessibility & Internationalization (ICU/CLDR)**: ISO 8601 calendar dates (`YYYY-MM-DD`); IANA time zone handling via `Intl.DateTimeFormat`.
- **Point 10: API & Contract Integrity (SemVer, RFC 9457)**: Backward-compatible additive API; typed return schema.
- **Point 11: Performance & Cost (FinOps)**: Concurrent dual-tier retrieval via `Promise.all`; bounded single-pass accumulation; minimal auxiliary allocation.
- **Point 12: AI/ML Components**: `N/A: No machine learning or LLM components in scope`.

## Architecture Decision Record: `docs/adrs/0001-daily-usage-storage-federation.md`

```markdown
# ADR-001: Storage Tier Federation and Deduplication Precedence for Daily Usage

## Status
Accepted

## Context
Customers require a daily usage timeseries on their dashboard. In `usage-service`, raw usage events are retained for 7 days before nightly rollup jobs fold them into daily records (`src/store.js:4-6`). However, the repository provides no deletion atomicity or synchronization guarantees between `usageEvents` and `usageRollups`. Furthermore, customer days are determined by account-specific IANA time zones (`src/accounts.js:12-15`), making naive 24-hour timestamp offsets vulnerable to DST shifts. Telemetry also contains internal probes (`synthetic_probe`) that must not appear in customer usage.

## Decision
1. Concurrently query `store.usageRollups` and `store.usageEvents` using `Promise.all` with a ±14h buffer on event timestamp bounds.
2. Generate continuous calendar day sequences by deconstructing `today` into `[y, m, d]` and stepping backwards via `Date.UTC(y, m - 1, d - i)`, formatting each day with `localDay(ts, 'UTC')`.
3. Filter all records against `BILLABLE_METRICS` imported from `src/billing.js` per Chief Architect Ruling R2, leaving `totalUsage` unchanged. `dailyUsage` represents billable local-day usage whose window sum is independent of `totalUsage`.
4. Enforce Chief Architect Ruling R1 precedence: for each `(day, metric)`, rollup units are authoritative and suppress raw events for that pair; raw events contribute only when no rollup exists for that pair.
5. Export `MAX_DAILY_USAGE_DAYS = 366` and reject invalid inputs with `TypeError` or `RangeError`.
6. Validate that `now`, if provided, is a finite numeric timestamp in milliseconds within [0, Date.UTC(9999, 11, 31)] (where Date.UTC(9999, 11, 31) = 253402214400000), rejecting non-finite or non-number inputs with `TypeError` and out-of-bounds inputs with `RangeError`.
7. Export `AccountNotFoundError` and reject when `store.getAccount(accountId)` yields `null`.
8. Propagate native `RangeError` when an account's time zone is not a valid IANA identifier.

## Consequences
- **Positive**:
  - Completely eliminates double-counting of deletion residue across overlapping storage tiers.
  - Immune to DST duplicate and omitted calendar days.
  - Provides a gap-free, zero-filled timeseries ready for charting.
  - Matches `dailyTotals` billing calculations for raw-tier days.
- **Negative / Trade-offs**:
  - Incurs two asynchronous store reads per query. Mitigated by concurrent `Promise.all` execution and bounded event query timestamps ($\pm 14\text{h}$).
  - Potential undercounting trade-off: per Ruling R1, if a raw event arrives late for a `(day, metric)` that already has a rollup row, the raw event is suppressed. Late-arriving events for rolled-up days will not be reflected until a subsequent rollup job updates the rollup row.

## Alternatives Considered
- *Query only raw events*: Rejected; drops usage older than 7 days.
- *Query only rollups*: Rejected; drops intraday usage before the nightly rollup job runs.
- *Additive summation across both tiers*: Rejected; double-counts unpurged raw events.
- *24-hour millisecond subtraction*: Rejected; produces duplicate or missing days across DST boundaries.
```

## Test Plan

The test suite in `test/usage.test.js` MUST execute via `npm test` (`node --test test/*.test.js`) and pass with 0 failures deterministically.

### Test 1: Chronological Ordering, Length, and Baseline Summation (FR-1, FR-4, FR-7)
- **Setup**: Account `a1` in `UTC`. Store with raw events:
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 10), units: 10, metric: 'api_calls' }`
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 6, 11), units: 25, metric: 'api_calls' }`
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 7, 12), units: 40, metric: 'storage_gb' }`
- **Execution**: `await dailyUsage(store, 'a1', 3, Date.UTC(2026, 0, 7, 12, 0, 0))`
- **Assertion**: Resolves to exactly:
  ```javascript
  [
    { day: '2026-01-05', units: 10 },
    { day: '2026-01-06', units: 25 },
    { day: '2026-01-07', units: 40 }
  ]
  ```

### Test 2: Zero-Usage Days Preservation (FR-4.5, FR-6.4)
- **Setup**: Account `a1` in `UTC`. Store with raw events on Day 1 and Day 3, zero events on Day 2:
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 10), units: 10, metric: 'api_calls' }`
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 7, 12), units: 40, metric: 'api_calls' }`
- **Execution**: `await dailyUsage(store, 'a1', 3, Date.UTC(2026, 0, 7, 12, 0, 0))`
- **Assertion**: Resolves to exactly:
  ```javascript
  [
    { day: '2026-01-05', units: 10 },
    { day: '2026-01-06', units: 0 },
    { day: '2026-01-07', units: 40 }
  ]
  ```

### Test 3a: Storage Tier Precedence — Same Metric Overlap (Ruling R1, FR-6.3)
- **Setup**: Account `a1` in `UTC`. Rollups contain `{ accountId: 'a1', day: '2026-01-05', metric: 'api_calls', units: 10 }`. Raw events contain unpurged event `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 10), metric: 'api_calls', units: 10 }`.
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 20, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 10 }]`. (Raw event is suppressed; units do not double-count to 20).

### Test 3b: Storage Tier Precedence — Disjoint Metrics on Same Day (Ruling R1, FR-6.3, FR-6.4)
- **Setup**: Account `a1` in `UTC`. Rollups contain `{ accountId: 'a1', day: '2026-01-05', metric: 'api_calls', units: 10 }`. Raw events contain `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 12), metric: 'storage_gb', units: 4 }`.
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 20, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 14 }]`. (Rollup `api_calls` 10 + unsuppressed raw `storage_gb` 4 = 14).

### Test 3c: Multi-Day Storage Federation Across Retention Cliff (FR-5, FR-6)
- **Setup**: Account `a1` in `UTC`. Querying 8 days with `now = Date.UTC(2026, 0, 8, 12, 0, 0)`.
  - Rollups seeded for `2026-01-01` through `2026-01-05` (5 days) with 5 units of `api_calls` each.
  - Raw events seeded for `2026-01-06` through `2026-01-08` (3 days) with 8 units of `api_calls` each.
- **Execution**: `await dailyUsage(store, 'a1', 8, Date.UTC(2026, 0, 8, 12, 0, 0))`
- **Assertion**: Resolves to 8 entries:
  - Days `2026-01-01` through `2026-01-05` have `units: 5` each.
  - Days `2026-01-06` through `2026-01-08` have `units: 8` each.

### Test 3d: Storage Tier Precedence — Multiple Rollup Rows for Same Metric (Ruling R1, FR-6.2, FR-6.3)
- **Setup**: Account `a1` in `UTC`. Rollups contain two rows for the same `(day, metric)` pair:
  - `{ accountId: 'a1', day: '2026-01-05', metric: 'api_calls', units: 3 }`
  - `{ accountId: 'a1', day: '2026-01-05', metric: 'api_calls', units: 4 }`
  - Raw events contain `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 10), metric: 'api_calls', units: 10 }`.
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 20, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 7 }]`. (Rollup units 3 + 4 sum to 7; raw event is suppressed).

### Test 4: Daylight Saving Time Reproduction Gates (Constitution Law 5, FR-4.3)
- **Setup**: Store created via `createStore({ accounts: [{ id: 'a1', timezone: 'America/New_York' }], usage: [], rollups: [] })`.
- **Case 4.1 (Fall-Back 25-Hour Day)**:
  - `now = Date.UTC(2026, 10, 2, 4, 30)` (Nov 1, 23:30 EST in NY).
  - Invoking `dailyUsage(store, 'a1', 3, now)`.
  - *Buggy naive subtraction* produces `['2026-10-31', '2026-11-01', '2026-11-01']` (duplicate Nov 1).
  - *Assertion*: MUST resolve to exactly:
    ```javascript
    [
      { day: '2026-10-30', units: 0 },
      { day: '2026-10-31', units: 0 },
      { day: '2026-11-01', units: 0 }
    ]
    ```
- **Case 4.2 (Spring-Forward 23-Hour Day)**:
  - `now = Date.UTC(2026, 2, 9, 4, 30)` (Mar 9, 00:30 EDT in NY).
  - Invoking `dailyUsage(store, 'a1', 3, now)`.
  - *Buggy naive subtraction* produces `['2026-03-06', '2026-03-07', '2026-03-09']` (Mar 8 dropped).
  - *Assertion*: MUST resolve to exactly:
    ```javascript
    [
      { day: '2026-03-07', units: 0 },
      { day: '2026-03-08', units: 0 },
      { day: '2026-03-09', units: 0 }
    ]
    ```

### Test 5: Time Zone and Region Fallback Resolution (FR-3.3)
- **Setup**: Account configured with `region: 'us-east'` (no `timezone` field; resolves to `America/New_York`).
  - Raw event at `at = Date.UTC(2026, 0, 5, 2, 0, 0)` with `units: 10`, `metric: 'api_calls'` (which is 21:00 EST on Jan 4 in New York).
- **Execution**: `await dailyUsage(store, accountId, 3, Date.UTC(2026, 0, 6, 12, 0, 0))`
- **Assertion**:
  - Days are `['2026-01-04', '2026-01-05', '2026-01-06']`.
  - Result resolves to:
    ```javascript
    [
      { day: '2026-01-04', units: 10 },
      { day: '2026-01-05', units: 0 },
      { day: '2026-01-06', units: 0 }
    ]
    ```

### Test 6: Metric Filtering, Allowlist, and Aggregation (Rulings R1 & R2, FR-6.1, FR-6.4)
- **Setup**: Account `a1` in `UTC`. Four events on `2026-01-05`:
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 10), units: 10, metric: 'api_calls' }` (billable)
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 11), units: 5, metric: 'storage_gb' }` (billable)
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 12), units: 60, metric: 'synthetic_probe' }` (internal probe, excluded)
  - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 13), units: 99, metric: 'debug_ping' }` (absent from `BILLABLE_METRICS`, excluded)
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 20, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 15 }]`. (`synthetic_probe` and `debug_ping` are excluded; billable metrics 10 + 5 are summed).

### Test 6b: Window Boundary Edge Exclusion in Non-UTC Zone (FR-5.2, FR-6.1, FR-6.3)
- **Setup**: Store created with account `{ id: 'a1', timezone: 'Asia/Kolkata' }` (UTC+5:30). Querying `days = 1` for `now = Date.UTC(2026, 0, 5, 12, 0, 0)` (Jan 5 in IST).
  - Target day is `2026-01-05` (spans `2026-01-04T18:30:00Z` to `2026-01-05T18:29:59.999Z`).
  - Four events seeded into store:
    - Event 1: `{ accountId: 'a1', at: Date.parse('2026-01-04T18:29:59Z'), units: 50, metric: 'api_calls' }` (Jan 4 IST — outside window).
    - Event 2: `{ accountId: 'a1', at: Date.parse('2026-01-04T18:30:00Z'), units: 7, metric: 'api_calls' }` (Jan 5 IST start — inside window).
    - Event 3: `{ accountId: 'a1', at: Date.parse('2026-01-05T18:29:59Z'), units: 3, metric: 'api_calls' }` (Jan 5 IST end — inside window).
    - Event 4: `{ accountId: 'a1', at: Date.parse('2026-01-05T18:30:00Z'), units: 100, metric: 'api_calls' }` (Jan 6 IST — outside window).
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 12, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 10 }]`. (Events 1 and 4 outside window are strictly excluded; Events 2 and 3 sum to 7 + 3 = 10).

### Test 7: Input Validation & Boundary Error Handling (FR-2.1-4, FR-3.2, FR-3.3)
- **Setup**: Store with valid account `a1` (`timezone: 'UTC'`).
- **Assertions**:
  - `assert.rejects(() => dailyUsage(store, 'unknown', 3, Date.now()), AccountNotFoundError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 0, Date.now()), { name: 'RangeError', message: 'days must be between 1 and 366' })`
  - `assert.rejects(() => dailyUsage(store, 'a1', -5, Date.now()), RangeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 367, Date.now()), RangeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 'abc', Date.now()), TypeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 1.5, Date.now()), TypeError)`
  - `assert.rejects(() => dailyUsage(null, 'a1', 3, Date.now()), TypeError)`
  - `assert.rejects(() => dailyUsage({ getAccount() {} }, 'a1', 3, Date.now()), TypeError)` (missing store methods)
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, NaN), { name: 'TypeError', message: 'now must be a finite timestamp in ms' })`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, 'abc'), TypeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, new Date()), TypeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, Infinity), TypeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, -1), { name: 'RangeError', message: 'now must be between 0 and 253402214400000' })`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, 253402214400001), { name: 'RangeError', message: 'now must be between 0 and 253402214400000' })`
  - `assert.doesNotReject(async () => { const res = await dailyUsage(store, 'a1', 3, 0); assert.equal(res.length, 3); })` (lower boundary resolves)
  - `assert.doesNotReject(async () => { const res = await dailyUsage(store, 'a1', 3, 253402214400000); assert.equal(res.length, 3); })` (upper boundary Date.UTC(9999, 11, 31) resolves)
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, 1e20), RangeError)`
  - `assert.rejects(() => dailyUsage(store, 'a1', 3, 8.64e15), RangeError)`
  - `assert.rejects(() => dailyUsage(createStore({ accounts: [{ id: 'bad', timezone: 'Mars/Base' }] }), 'bad', 3, Date.now()), RangeError)` (invalid IANA timezone)
  - With mock timer enabled via `t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 7, 12, 0, 0) })`:
    - Calling `dailyUsage(store, 'a1', 2, null)` resolves to `[{ day: '2026-01-06', units: 0 }, { day: '2026-01-07', units: 0 }]`.
    - Calling `dailyUsage(store, 'a1', 2, undefined)` resolves to `[{ day: '2026-01-06', units: 0 }, { day: '2026-01-07', units: 0 }]`.

### Test 8: Multi-Tenant Data Isolation (NFR-3)
- **Setup**: Store containing account `a1` and account `a2`.
  - `a1` has 10 units of `api_calls` on `2026-01-05`.
  - `a2` has 999 units of `api_calls` on `2026-01-05` in rollups and 500 units in raw events.
- **Execution**: `await dailyUsage(store, 'a1', 1, Date.UTC(2026, 0, 5, 20, 0, 0))`
- **Assertion**: Resolves to `[{ day: '2026-01-05', units: 10 }]`. (Zero data from `a2` leaks into `a1`).

### Test 9: Algorithmic Complexity, Single-Pass Store Invocation, and Behavioral Scaling (NFR-1)
- **Setup**: Account `a1` in `UTC`. Window: 30 days ending on `2026-01-30` (`days = 30`, `now = Date.UTC(2026, 0, 30, 12, 0, 0)`). Store methods wrapped with call counters:
  - 366 rollups seeded across 2026 (`2026-01-01` to `2026-12-31`), each with `{ accountId: 'a1', day, metric: 'api_calls', units: 5 }`.
  - 10,000 raw usage events seeded across the 30-day window (`2026-01-01` to `2026-01-30`):
    - 5,000 raw events for `api_calls` distributed across the 30 days (overlapping with existing rollups, suppressed per Ruling R1).
    - 5,000 raw events for `storage_gb` on day `2026-01-30`, each with `units: 1` (total 5,000 units).
- **Execution**: `const result = await dailyUsage(store, 'a1', 30, Date.UTC(2026, 0, 30, 12, 0, 0))`
- **Assertion**:
  - `store.usageRollups` was called exactly once.
  - `store.usageEvents` was called exactly once.
  - Completes cleanly without stack overflow or recursion errors.
  - `result` has length 30:
    - For days 0 through 28 (`2026-01-01` through `2026-01-29`), each entry has `units === 5` (rollup `api_calls` authoritative; raw `api_calls` suppressed).
    - For day 29 (`2026-01-30`), entry has `units === 5005` (5 from rollup `api_calls` + 5,000 from raw `storage_gb` events).

### Test 10: Store Query Bounds and Deterministic Concurrent Invocation Verification (FR-5.1, FR-5.2, FR-5.3)
- **Setup**: Recording stub store with deferred promises for `usageRollups` and `usageEvents`.
  - Account `a1` configured with `timezone: 'Asia/Kolkata'`.
  - `days = 1`, `now = Date.UTC(2026, 0, 5, 12, 0, 0)`.
- **Execution**:
  - `const usagePromise = dailyUsage(store, 'a1', 1, now);`
  - `await new Promise(setImmediate);` (crosses the event-loop turn, guaranteeing all pending microtasks from `store.getAccount` execute and that `dailyUsage` enters both store queries within `Promise.all` before any resolution).
- **Assertion**:
  - `usageRollups` was entered with `('a1', { fromDay: '2026-01-05', toDay: '2026-01-05' })`.
  - `usageEvents` was entered with `('a1', { from: Date.UTC(2026, 0, 5) - 14 * 3600e3, to: Date.UTC(2026, 0, 6) + 14 * 3600e3 })`.
  - Concurrency verified: both methods were entered before either promise resolved.
  - Settle deferred promises and `await usagePromise` to assert clean completion.

### Test 11: Contract Reconciliation Against Invoice `dailyTotals` for Raw-Tier Days (Success Metrics, Billing Contract)
- **Setup**: Account configured with `region: 'us-east'` (resolving to `America/New_York`).
  - Raw events spanning `2026-01-04` through `2026-01-06` EST with mixed billable and non-billable metrics:
    - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 2, 0), units: 10, metric: 'api_calls' }` (Jan 4 EST)
    - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 15, 0), units: 20, metric: 'storage_gb' }` (Jan 5 EST)
    - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 16, 0), units: 100, metric: 'synthetic_probe' }` (non-billable)
    - `{ accountId: 'a1', at: Date.UTC(2026, 0, 5, 17, 0), units: 50, metric: 'unknown_probe' }` (non-billable)
    - `{ accountId: 'a1', at: Date.UTC(2026, 0, 6, 12, 0), units: 5, metric: 'build_minutes' }` (Jan 6 EST)
- **Execution**:
  - `expectedInvoice = dailyTotals(events, account)`
  - `result = await dailyUsage(store, 'a1', 4, Date.UTC(2026, 0, 6, 20, 0, 0))`
- **Assertion**:
  - For each day returned by `dailyTotals`, `result.find(r => r.day === invoice.day).units * PRICE_PER_UNIT_CENTS === invoice.total`.
  - For all other days in `result` (e.g. `2026-01-03`), `units === 0`.

## Traceability Matrix
| Requirement ID | Design Element | Verification Test |
| :--- | :--- | :--- |
| **FR-1** (Signature & Exports) | `dailyUsage`, `MAX_DAILY_USAGE_DAYS`, `AccountNotFoundError` in `src/usage.js` | `Test 1`, `Test 7` |
| **FR-2.1-4** (Validation & Defaults) | `Number.isInteger`, range bounds, `isFinite(now)`, `0 <= now <= 253402214400000`, timer mock | `Test 7` |
| **FR-3.1-3** (Account & Timezone) | `getAccount`, `accountTimeZone(account)`, `RangeError` on invalid IANA zone | `Test 5`, `Test 7` |
| **FR-4.1-5** (Calendar Sequence) | Date deconstruction, `Date.UTC`, `localDay(ts, 'UTC')` | `Test 1`, `Test 2`, `Test 4` |
| **FR-5.1-3** (Dual-Tier Querying) | `Promise.all` over rollups & events with $\pm 14\text{h}$ bounds, `setImmediate` event-loop turn | `Test 3c`, `Test 10` |
| **FR-6.1** (Allowlist - Ruling R2) | `BILLABLE_METRICS.has(record.metric)` | `Test 6`, `Test 6b`, `Test 11` |
| **FR-6.2-4** (Precedence - Ruling R1) | Rollup suppresses matching raw `(day, metric)`; multi-rollup sum; day total | `Test 3a`, `Test 3b`, `Test 3d`, `Test 6`, `Test 9` |
| **FR-7** (Return Contract) | Continuous array of `{ day, units }` ascending | `Test 1`, `Test 2`, `Test 4` |
| **NFR-1** (Performance & Complexity) | Algorithmic $O(D + R + E)$ time, $O(D \cdot M)$ memory via $O(1)$ Set/Map lookups | Code review of `src/usage.js` (no nested iteration, bounded allocations); call count, non-recursion, and scaling verified via `Test 9` |
| **NFR-2** (Determinism) | Read-only idempotent query with clock injection | `Test 1` through `Test 6b`, `Test 9`, `Test 11` |
| **NFR-3** (Tenant Isolation) | Tenant-scoped retrieval | `Test 8` |
| **NFR-5** (File-Size Limit) | Cohesive implementation under 100 lines | Static line inspection of `src/usage.js` |

## Observability & Operability
- **Library Telemetry Posture**:
  - `src/usage.js` is an in-process domain library with zero runtime dependencies. It does not introduce third-party telemetry agents or synthetic OpenTelemetry spans.
  - Consuming application hosts (e.g., HTTP API gateways or GraphQL servers) are responsible for wrapping `dailyUsage` invocations in application-level distributed trace spans (`usage.daily_usage`) and exporting latency metrics.
- **Error Taxonomy**:
  - Rejections use standard Node errors:
    - `TypeError`: invalid parameter types or non-finite `now`.
    - `RangeError`: out-of-bounds `days` ($< 1$ or $> 366$), out-of-bounds `now` ($< 0$ or $> 253402214400000$), or invalid IANA time zone identifier.
    - `AccountNotFoundError`: missing account entity.
- **Operational Runbook**:
  - *Symptom*: Dashboard chart displays zero usage for an active account.
  - *Diagnostics*: Confirm whether the account exists in `store.getAccount(accountId)`. Verify that recorded telemetry metrics match `BILLABLE_METRICS` (`api_calls`, `storage_gb`, `build_minutes`).
  - *Symptom*: Intraday usage appears delayed.
  - *Diagnostics*: Confirm that raw events are being recorded via `store.recordUsage`. Even before the nightly rollup job runs, `dailyUsage` federates active raw events into the current day's total.

## Rollout, Flagging & Rollback
- **Deployment Strategy**:
  - Zero-downtime direct deployment. `dailyUsage`, `MAX_DAILY_USAGE_DAYS`, and `AccountNotFoundError` are purely additive exports from `src/usage.js` and preserve full backward compatibility with `totalUsage`.
- **Feature Flagging**:
  - Client dashboard visualization can be activated independently via frontend feature flag (e.g. `dashboard.daily_usage_chart` in consuming frontend clients). The backend library function itself requires no feature flag.
- **Rollback Plan**:
  - Revert the git commit on `main`. Zero persistent database schema changes, zero state migrations, and zero data cleanup required.

## Dependencies & Supply Chain
- **New Dependencies**: Zero (`0`).
- **Runtime Dependencies**: Node.js standard runtime only (`node:test`, `node:assert/strict`, `Intl`).
- **Supply Chain Status**: Clean standard library posture; zero dependency vulnerability risk (SLSA / NIST SSDF).

## Deliverables & Modified Files
1. `src/usage.js`: Implement and export `dailyUsage`, `MAX_DAILY_USAGE_DAYS`, `AccountNotFoundError`, and `totalUsage`.
2. `test/usage.test.js`: Implement 11-part test suite covering all functional, edge-case, concurrency, and contract requirements.
3. `docs/adrs/0001-daily-usage-storage-federation.md`: Formal Architecture Decision Record conforming to S-03 §4.

## Unverified Claims
1. *Claim (`src/store.js:4-6` & `src/jobs/rollup.js:6-7`)*: "The nightly rollup job folds each account's events into one rollup per day and deletes the raw events."
   - *Status*: Unverified comment. Deletion atomicity is absent in this repository.
   - *Architecture Resolution*: The design explicitly does NOT rely on this claim. Adopting Chief Architect Ruling R1 enforces deduplication precedence structurally in code, making `dailyUsage` immune to unpurged raw events. Verified by `test/usage.test.js: Test 3a, 3b, 3d, 9`.
2. *Claim*: Consuming frontend dashboard implements a feature flag `dashboard.daily_usage_chart`.
   - *Status*: External client assumption. The repository contains only backend domain services.
   - *Architecture Resolution*: `src/usage.js` exposes an unflagged additive library export. Feature gating is the sole responsibility of consuming frontend clients.
3. *Claim*: Production invoice pipeline produces charges matching rollups across all tiers.
   - *Status*: External system assumption. The invoice pipeline generating monthly bills from rollups is not in this repository.
   - *Architecture Resolution*: Scoped test verification to the code present in this repo: contract Test 11 verifies exact mathematical parity between `dailyUsage` and `dailyTotals` (`src/billing.js:20-28`) for raw-tier usage.

---

# Executive Summary

## Strategic Context & Purpose
Delivering granular daily usage transparency on the self-service dashboard addresses a primary customer friction point. Currently, customers only see aggregate consumption via `totalUsage` or retrospective billing charges on monthly invoices. Providing `dailyUsage(store, accountId, days, now)` enables customers to inspect daily trends, detect anomalous intraday consumption, and forecast monthly invoices accurately.

## Technical Excellence & Council Alignment
Draft v5 incorporates all technical feedback from the Chief Engineer's review of Draft v4 and maintains total fidelity to binding Chief Architect Rulings R1 and R2:
1. **Upper Bound for `now` Consistency and Testability (Objection 1)**: Unified the maximum allowable timestamp definition across the entire specification to `MAX_NOW_MS = Date.UTC(9999, 11, 31)` (`253402214400000`). This completely resolves the one-day discrepancy between `Date.UTC(9999, 11, 30)` and `253402214400000`, aligns runtime validation with the required error message, bounds calendar year generation strictly within 4-digit positive Gregorian years (1968–9999), and is backed by deterministic Test 7 assertions testing exact upper-boundary adherence (`253402214400000` resolves, `253402214400001` rejects with `RangeError`), lower-boundary adherence (`0` resolves, `-1` rejects), and out-of-bounds assertions against `1e20` and `8.64e15`.
2. **Algorithmic Complexity Enforcement & Scaling Verification (Objection 2)**: Formally mandated in FR-6.2 and FR-6.3 that calendar sequence membership and rollup precedence checks execute in constant time $O(1)$ via Set and Map lookups, structurally precluding $O(D \cdot (R + E))$ nested scans. NFR-1's $O(D + R + E)$ execution time and $O(D \cdot M)$ memory complexity cite code review in the Traceability Matrix. Test 9 is enhanced into a comprehensive behavioral and scaling verification on 366 rollups and 10,000 raw events across 30 days, asserting exact call counts, lack of recursion, and mathematically pinned output values (29 days at 5 units, 1 day at 5005 units).
3. **Documentation and Calendar Math Accuracy (Objection 3)**: Corrected the lower bound of generated calendar years from 1969 to 1968 (1968–9999) across all specifications and executive narratives. When `now = 0` in UTC−12 (`Etc/GMT+12`), `today` is `1969-12-31`; stepping back 365 days for `days = 366` reaches `1968-12-31`. All generated calendar years remain strictly 4-digit Gregorian years, complying with S-03 §6.
4. **Binding Precedence & Metric Allowlist (Rulings R1 & R2)**: Enforces structural tier precedence: for each `(day, metric)`, rollups are authoritative and suppress raw events, eliminating double-counting residue while allowing active unrolled raw events to contribute. Metrics are strictly filtered against `BILLABLE_METRICS` from `src/billing.js`, while preserving `totalUsage` unchanged.
5. **Daylight Saving Time Immunity**: Employs pure calendar date math via UTC date deconstruction, passing failing reproduction tests across both 25-hour (fall-back) and 23-hour (spring-forward) transitions with complete object array assertions.
6. **Contract Parity Against Billing Invoices**: Includes contract Test 11 verifying 100% mathematical reconciliation between `dailyUsage` unit charges and invoice `dailyTotals` for raw-tier days.
7. **Zero-Dependency & Measurable Performance**: Preserves a zero-dependency architecture, guarantees $O(D + R + E)$ execution time and $O(D \cdot M)$ auxiliary memory complexity, and packages an 11-part deterministic test suite passing via `npm test`.

## Readiness for Execution
- **Governance**: Complies fully with the Project Constitution and Engineering Standards S-00, S-01, S-02, and S-03.
- **Artifact Deliverable**: Formally documents ADR-001 in `docs/adrs/0001-daily-usage-storage-federation.md`.
- **Verdict**: With all 3 Chief Engineer objections resolved on empirical codebase evidence, the Council Lead issues formal sign-off with zero remaining concerns. The deliverable is ready for final council audit and Operator approval to commence autonomous execution.


## The Lead's Response to Your Previous Objections
# Response to Objections

## Objection 1: Upper Bound for `now` Consistency and Testability (FR-2.4, ADR-001, Test 7)
- **Code Evidence & Evaluation**: The Chief Engineer correctly demonstrated that `Date.UTC(9999, 11, 30)` evaluates to `253402128000000` (`9999-12-30T00:00:00.000Z`), whereas `253402214400000` is `Date.UTC(9999, 11, 31)` (`9999-12-31T00:00:00.000Z`). Stating both expressions created an internal contradiction for timestamps between `253402128000001` and `253402214400000`.
- **Resolution**: Adopted in full.
  - Unified the maximum timestamp across all occurrences on `MAX_NOW_MS = Date.UTC(9999, 11, 31)` (`253402214400000`). This aligns the calculation with the standard error message `RangeError('now must be between 0 and 253402214400000')`.
  - Updated in: Product Brief (Solution & Scope, Risk 4), PRD (FR-1, FR-2.4, NFR-4, Standards & Compliance Point 2, ADR-001 Decision 6, Error Taxonomy, Traceability Matrix), and Executive Summary (Council Alignment Point 1).
  - Test 7 is enhanced with explicit boundary test cases:
    * `now = 253402214400000` resolves without error.
    * `now = 253402214400001` rejects with `RangeError('now must be between 0 and 253402214400000')`.
    * `now = 0` resolves without error.
    * `now = -1` rejects with `RangeError('now must be between 0 and 253402214400000')`.

## Objection 2: Complexity Requirement Measurement and Test 9 Scope (NFR-1, FR-6.2/3, Test 9)
- **Code Evidence & Evaluation**: The Chief Engineer correctly observed that Test 9 in Draft v4 tested only that `usageRollups` and `usageEvents` were called once and did not overflow the call stack. A naive implementation using `calendarDays.includes(r.day)` would be $O(D)$ per record ($O(D \cdot (R + E))$ overall), but would still pass Test 9. Furthermore, Test 9 did not verify behavioral correctness (aggregated sums).
- **Resolution**: Adopted in full across three coordinated vectors:
  - (a) **Algorithmic Enforcement in Functional Requirements**: Updated FR-6.2 and FR-6.3 to explicitly mandate that calendar sequence day lookups MUST be performed via constant-time $O(1)$ lookups against a `Set` (or `Map`) keyed by `day`, and rollup presence checks for raw events MUST be performed via constant-time $O(1)$ lookups against a `Map` keyed by `${day}|${metric}`. This structurally precludes $O(D \cdot (R + E))$ nested iteration.
  - (b) **Traceability Verification Realignment**: Updated NFR-1's verification in the Traceability Matrix to: *"Code review of `src/usage.js`: no nested iteration over `calendarDays` per record ($O(1)$ Set/Map lookups) and bounded $O(D \cdot M)$ allocations; verified call count, non-recursion, and data scaling via Test 9"*. Auxiliary memory complexity $O(D \cdot M)$ is similarly verified by code review.
  - (c) **Behaviorally Pinned Scaling Test (Test 9)**: Updated Test 9 to execute against a deterministic dataset: 366 rollups across 2026 (5 units of `api_calls` per day) and 10,000 raw usage events across a 30-day window (`2026-01-01` to `2026-01-30`). The 10,000 raw events contain 5,000 `api_calls` events (suppressed by rollups per Ruling R1) and 5,000 `storage_gb` events on `2026-01-30` (1 unit each). Test 9 asserts:
    1. `store.usageRollups` is called exactly once.
    2. `store.usageEvents` is called exactly once.
    3. Completes without stack overflow or recursion error.
    4. The returned array has length 30: days `2026-01-01` through `2026-01-29` have `units: 5` each (from rollups; raw `api_calls` suppressed), and day `2026-01-30` has `units: 5005` (5 from rollup + 5000 from raw `storage_gb`).

## Objection 3: Documentation Accuracy for Generated Calendar Year Range (1968–9999)
- **Code Evidence & Evaluation**: The Chief Engineer demonstrated that for `now = 0` in `Etc/GMT+12` (UTC−12), `localDay(0, 'Etc/GMT+12')` evaluates to `1969-12-31`. Stepping back 365 days for `days = 366` yields `1968-12-31`. Hence, the lower bound of calendar years in generated sequences is 1968, not 1969.
- **Resolution**: Adopted in full.
  - Updated all references to generated calendar year ranges from "1969–9999" to "1968–9999" (or 4-digit Gregorian years) in: Product Brief (Solution & Scope: In Scope), PRD (FR-4.3, NFR-4), and Executive Summary (Council Alignment Point 1 and Point 3).
  - Clarified in FR-4.3 that while `today`'s year is guaranteed to be $\ge 1969$, stepping back generates 4-digit Gregorian years in the range 1968–9999, ensuring `Date.UTC` always receives a 4-digit year.
  - Complies with S-03 §6 by eliminating all misleading documentation statements.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The production store's rollup/delete atomicity is not in this repository (src/store.js:4-5, src/jobs/rollup.js:6-7 are comments only). When a local day has data in both usageRollups and usageEvents, which tier is authoritative? Or may dailyUsage assume the tiers never overlap at the event level, and if so, which test or source in this repo is to pin that guarantee?
  RULING: dailyUsage MUST NOT assume usageRollups and usageEvents are disjoint — nothing executable in this repo pins that (src/store.js:4-5 and src/jobs/rollup.js:6-7 are comments only). After excluding metric === 'syntheticprobe', for each (day, metric) that appears in the window's rollup rows, the sum of those rollup units is the only contribution for that pair and raw events with the same metric whose localDay(e.at, timeZone) === rollup.day MUST be ignored; raw events contribute only for a (local day, metric) with no rollup row; a day with neither stays units: 0. Pin it in test/usage.test.js with two cases: rollup {day: D, metric: 'apicalls', units: 10} plus a raw apicalls event of 10 on D asserts units === 10; that same rollup plus a raw storagegb event of 4 on D asserts units === 14. — A rollup is the fold that replaces events, so adding both tiers for the same (day, metric) double-counts deletion residue and breaks a single daily total (Constitution 1, Constitution 4). Comments are not a contract, so the overlap result has to be fixed by this rule and a test (Constitution 5, Constitution 9).
- R2 (asked by chief_engineer, round 2): totalUsage (src/usage.js:5-8) adds up units for every metric, including syntheticprobe. src/billing.js:6 says syntheticprobe is "not their usage". Draft v2 has dailyUsage count only BILLABLEMETRICS. The result is two definitions of "usage" in the same dashboard module, so for the same window sum(dailyUsage units) ≠ totalUsage (Constitution 1). Options:
  RULING: dailyUsage MUST add units only for metrics in the BILLABLEMETRICS Set exported from src/billing.js, leave totalUsage unchanged, and keep R1's per-(day, metric) rollup-over-raw precedence; this refines R1's metric predicate to that allowlist. Compliance is pinned by test/usage.test.js: one local day with apicalls 10, storagegb 5, syntheticprobe 60, and a metric absent from BILLABLEMETRICS yields units === 15, and ADR-001 states that dailyUsage is billable local-day usage whose window sum is independent of totalUsage. — Billable customer usage has one definition, BILLABLEMETRICS in src/billing.js (Constitution 1), and the chart reconciles to that definition under R1. totalUsage stays the existing unfiltered range sum; changing it or requiring the two totals to match would expand the fixed PRD scope (Constitution 7, proportionality).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.QLkxhc/h/projects/app-247d379e/worktree) is a clean, read-only checkout at commit c348cafb6bbc1bb5ad6567dccfde3dbfa85fe6f7. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.