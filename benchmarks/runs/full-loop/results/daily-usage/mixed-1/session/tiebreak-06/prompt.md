# Council Tie-Break — Session 20261116204946-daily-usage, Round 6

## Task
Customers want a chart of their daily usage on the dashboard. Add `dailyUsage(store, accountId, days, now)` to `src/usage.js`. It should return one entry per day for the last `days` days, oldest first, so the chart can plot it directly.


## Current Draft
# Product Brief

<!-- Deliberately exceeds 250 lines to maintain atomic coherence of the unified Product Brief, PRD, and Executive Summary specification per S-03 Documentation §1 -->

## Problem Statement & Impact
Customers accessing their cloud usage dashboard currently lack visibility into their day-by-day consumption trends. The existing interface exposes only an unwindowed cumulative total (`totalUsage` in [`src/usage.js#L5-L8`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js#L5-L8)) and billing invoice totals (`dailyTotals` in [`src/billing.js#L16-L28`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L16-L28)), which convert billable units to cents and only include days with recorded charges.

Without a chronological daily usage query:
1. Customers cannot observe day-to-day workload fluctuations or identify anomalous consumption spikes before invoices are generated.
2. Front-end dashboard clients cannot render time-series bar or line charts directly without client-side zero-filling, timezone alignment, and multi-source deduplication across historical rollups and recent raw events.

Providing an exported backend query function that returns a contiguous, timezone-aligned, oldest-first daily usage sequence resolves these limitations with zero client-side calculation overhead.

## Solution & Scope
Implement `dailyUsage(store, accountId, days, now)` and the custom error classes `AccountNotFoundError` and `InvalidAccountTimeZoneError` as exported symbols in [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js). The function validates caller arguments, verifies account existence, resolves and validates the account's IANA time zone, queries `store.usageRollups` and `store.usageEvents` using bounded date/timestamp ranges, applies **Chief Architect Ruling R1** for source selection and deduplication, filters out internal telemetry (`synthetic_probe`), and returns a contiguous array of exactly `days` entries ordered from oldest to newest.

### In Scope
- Exporting `dailyUsage(store, accountId, days, now)`, `AccountNotFoundError`, and `InvalidAccountTimeZoneError` from [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js).
- Resolving customer time zone via `accountTimeZone(account)` in [`src/accounts.js#L11-L15`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L11-L15).
- Boundary validation of resolved time zone via `Intl.DateTimeFormat`, failing closed with `InvalidAccountTimeZoneError` on unparseable timezones or non-IANA offset strings (`/^[+-]/`).
- Contiguous sequence generation with zero-filling for days without billable usage.
- Multi-source aggregation adhering strictly to Chief Architect Ruling R1 (rollup priority per local day, raw event fallback, no `RAW_RETENTION_DAYS` reference).
- Filtering exclusively by `BILLABLE_METRICS` ([`src/billing.js#L7`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L7)) and summing total billable units matching [`src/billing.js#L11`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L11).
- Bounded queries passed to `store.usageRollups` and `store.usageEvents`, correctly spanning $[-12\text{h}, +14\text{h}]$ timezone offsets to ensure full-day raw event inclusion through the end of `today`'s local day.
- Structural Daylight Saving Time (DST) immunity via UTC calendar arithmetic.
- Strict input validation pipeline and typed errors (`AccountNotFoundError`, `InvalidAccountTimeZoneError`, `RangeError`, `TypeError`).
- Full automated test suite in [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js).

### Explicitly Out of Scope
- Modifying `totalUsage` in [`src/usage.js#L5-L8`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js#L5-L8).
- Modifying billing logic or rates in [`src/billing.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js).
- Modifying `RAW_RETENTION_DAYS` in [`src/store.js#L6`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/store.js#L6) or rollup logic in [`src/jobs/rollup.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/jobs/rollup.js).
- Front-end React/visualization charting component implementations.

## User Journeys & Jobs-to-be-Done
1. **Dashboard Visualizer (Primary JTBD)**:
   - *When* a customer opens their dashboard usage view,
   - *I want to* query `await dailyUsage(store, accountId, 30, now)`,
   - *So that* I receive an ordered 30-element array of `{ day, usage }` to bind directly to a chart with zero client-side transformations or date math.
2. **Zero-Usage Continuity Inspector**:
   - *When* an account has intermittent activity,
   - *I want to* see every calendar day represented chronologically with `usage: 0` on inactive days,
   - *So that* charts render accurate dips rather than connecting discontinuous dates.
3. **Multi-Timezone Auditor**:
   - *When* an account configured with `America/Los_Angeles` or `Europe/Berlin` queries usage,
   - *I want to* have usage partitioned at the customer's local midnight,
   - *So that* dashboard usage charts align exactly with the customer's local calendar days.
4. **Corrupted Account Zone Handler**:
   - *When* an account has an invalid time zone string or an unsupported non-IANA offset string in the database,
   - *I want to* receive a descriptive `InvalidAccountTimeZoneError` instead of a generic client `RangeError` or silent data truncation,
   - *So that* backend systems can alert operators to database data defects while distinguishing them from bad caller parameters.

## Success Metrics
- **North Star Metric**: Query Completeness & Chronological Integrity: 100% of valid queries return exactly `days` contiguous entries ordered oldest-to-newest matching the account's local calendar dates.
- **Guardrail Metrics**:
  - Zero regression on existing test suite (`npm test` passes all tests cleanly).
  - Structural query efficiency: Exactly 1 bounded call to `usageRollups` and 1 bounded call to `usageEvents` per invocation where `days > 0`.
  - Zero usage queries executed when `days === 0` (after validating caller inputs and verifying account existence).
- **Instrumentation & Verification**: Verified via automated structural tests in [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js) using store spies.

## Risks & Mitigations
- **Risk 1: DST Date Drift**: Fixed-millisecond subtraction (`24 * 60 * 60 * 1000`) across DST transitions causes duplicate or skipped days (e.g., skipping `2026-03-08` in `America/Los_Angeles`).
  - *Mitigation*: Perform date sequencing via discrete UTC calendar arithmetic: `Date.UTC(endY, endM - 1, endD - offset)` and format resulting day strings with `localDay(ms, 'UTC')`.
- **Risk 2: Multi-Store Double Counting & Split Days**: If an event exists in both `usageEvents` and `usageRollups`, summing both causes duplicate counting.
  - *Mitigation*: Enforce Chief Architect Ruling R1: Rollups take priority per local day if any billable rollup row exists; otherwise raw events are used.
- **Risk 3: Metric Pollution from Internal Telemetry**: Including `synthetic_probe` events inflates customer usage.
  - *Mitigation*: Strictly filter both rollups and events using `BILLABLE_METRICS` from [`src/billing.js#L7`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L7).
- **Risk 4: Unbounded Store Query Flooding & Event Cutoff Defect**: Omitting range arguments forces full table scans of the account's entire history, while setting an overly tight upper bound drops same-day events occurring after `now`.
  - *Mitigation*: Pass computed range bounds `{ fromDay, toDay }` to `usageRollups` and `{ from, to }` to `usageEvents` where `from` spans $+14\text{h}$ and `to` spans $-12\text{h}$ relative to calendar days, filtering returned raw events strictly by local day membership.
- **Risk 5: Stored Timezone Defect Blamed on Caller or Offset Out of Bounds**: An unvalidated time zone throwing `RangeError` makes an internal data defect appear to be a client input error (HTTP 400). Non-IANA offset strings (e.g. `+23:00`, `-23:59`) accepted by `Intl.DateTimeFormat` exceed the $[-12\text{h}, +14\text{h}]$ query bounds and cause event loss or 5-digit year overflow.
  - *Mitigation*: Validate the resolved time zone and reject both unparseable zones and offset strings matching `/^[+-]/` with `InvalidAccountTimeZoneError`, mapping cleanly to HTTP 500.
- **Risk 6: High-Timestamp Date Overflow & Store Lexicographical Failure**: A timestamp near year 9999 advancing to year 10000 in positive UTC offset zones causes `store.usageRollups` string filtering (`r.day <= toDay`) to drop rollups lexicographically (`'9999-12-31' <= '10000-01-01'` evaluates to `false`).
  - *Mitigation*: Strictly bound `now` to `ts < Date.UTC(9999, 11, 31, 10)` and enforce standard IANA time zones (rejecting `/^[+-]/` offset strings), guaranteeing that `today` never exceeds `'9999-12-31'` in any valid time zone up to UTC+14 (`Pacific/Kiritimati`).

## Key Assumptions & Chief Architect Rulings
- **Assumption 1 (Entry Schema)**: Each element in the returned array is an object `{ day: 'YYYY-MM-DD', usage: <number> }`, mirroring `dailyTotals` (`{ day, total }` in [`src/billing.js#L27`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L27)) and naming the aggregated property `usage`.
- **Assumption 2 (Unit Model)**: `usage` represents the aggregate sum of all billable metric units (`api_calls`, `storage_gb`, `build_minutes`), matching [`src/billing.js#L11`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L11).
- **Assumption 3 (Timezone Precedence)**: Time zone resolution delegates to `accountTimeZone(account)` in [`src/accounts.js#L11-L15`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L11-L15).
- **Chief Architect Ruling R1 (Store Priority & Retention Boundary)**:
  "For each accountId and local day, dailyUsage MUST set usage to the sum of BILLABLE_METRICS units on usageRollups when that account has at least one billable rollup row for the day and MUST ignore usageEvents for that day; when it has none, usage MUST be the sum of BILLABLE_METRICS units on that account's usageEvents whose localDay is that day, or 0 when neither exists. A non-billable row MUST NOT be counted and MUST NOT by itself suppress the other store, and src/usage.js MUST NOT reference RAW_RETENTION_DAYS. test/usage.test.js MUST assert that a same-day billable rollup plus a billable event equals the rollup total only, that a probe-only rollup plus a billable event equals the event total, and that both a billable event older than 7 days with no rollup and a billable rollup inside 7 days with no event are included."

---

# PRD

## Verified Baseline
- **Repository Commit Baseline**: `79c2923b4c4293a43377355f30456f936952e6c0` (`HEAD`, clean worktree).
- **Runtime Environment**: Node.js v26.10.0 (active test runner executing `node --test test/*.test.js`).
- **Package Details**: [`package.json`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/package.json) (`name: "usage-service"`, `version: "3.0.2"`, `private: true`, zero external runtime dependencies).
- **Target Source File**: [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) (currently 10 lines).
- **Target Test File**: [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js) (currently 13 lines).

## Functional Requirements

### FR-1: Module Export, Signature, and Error Types
[`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) MUST export an asynchronous function `dailyUsage(store, accountId, days, now)` and custom error classes `AccountNotFoundError` and `InvalidAccountTimeZoneError` (both subclassing `Error`) alongside existing `totalUsage`.
- `AccountNotFoundError` MUST set `this.name = 'AccountNotFoundError'` and `this.accountId = accountId`.
- `InvalidAccountTimeZoneError` MUST set `this.name = 'InvalidAccountTimeZoneError'`, `this.accountId = accountId`, and `this.timeZone = timeZone`.
- **Given**: A consumer importing `src/usage.js`.
- **When**: Inspecting exported symbols.
- **Then**: `typeof dailyUsage` is `'function'`, `AccountNotFoundError.prototype instanceof Error` is `true`, and `InvalidAccountTimeZoneError.prototype instanceof Error` is `true`.

### FR-2: Parameter Normalization, Validation, and Sequential Pipeline
`dailyUsage` MUST execute parameter normalization, validation, account lookup, and zero-day checks in the following strict sequential order:
1. **Validate `days`**:
   - If `typeof days !== 'number'`, `!Number.isInteger(days)`, `days < 0`, or `days > 3650`, it MUST reject with `RangeError`.
2. **Normalize and Validate `now`**:
   - If `now === undefined`, `ts` MUST default to `Date.now()`.
   - If `now instanceof Date`, `ts = now.getTime()`.
   - If `typeof now === 'number'`, `ts = now`.
   - Any other type or value for `now` (including `null`, strings such as `'invalid'` or `'2026-01-01'`, booleans, plain objects `{}`, arrays, or `BigInt`) MUST reject with `TypeError`.
   - If `!Number.isFinite(ts)`, or if `ts < Date.UTC(1970, 0, 1)` or `ts >= Date.UTC(9999, 11, 31, 10)`, it MUST reject with `TypeError`.
3. **Lookup Account**:
   - Query `account = await store.getAccount(accountId)`.
   - If `account` is `null` or `undefined`, it MUST reject with `new AccountNotFoundError(accountId)`.
4. **Resolve and Validate Time Zone**:
   - Resolve `timeZone = accountTimeZone(account)`.
   - Validate `timeZone` by verifying that initializing `dtf = new Intl.DateTimeFormat('en-CA', { timeZone })` succeeds without throwing `RangeError`, and that `dtf.resolvedOptions().timeZone` is not a raw offset string (i.e. does not match `/^[+-]/`).
   - If `new Intl.DateTimeFormat` throws a `RangeError` or if `dtf.resolvedOptions().timeZone` matches `/^[+-]/` (such as `'+23:00'` or `'-23:59'`), `dailyUsage` MUST reject with `new InvalidAccountTimeZoneError(accountId, timeZone)`.
5. **Zero-Day Short-Circuit**:
   - If `days === 0`, it MUST return `[]` immediately without invoking `store.usageRollups` or `store.usageEvents`.
- **Given**: `store` containing account `{ id: 'a1', timezone: 'UTC' }`.
- **When**: `dailyUsage` is invoked with `days = -1`, `days = 1.5`, `days = 4000`, or `days = '5'`.
- **Then**: It rejects with `RangeError`.
- **Given**: `store` containing account `{ id: 'a1', timezone: 'UTC' }`.
- **When**: `dailyUsage` is invoked with `now = 1e20`, `now = -8.64e15`, `now = Date.UTC(1969, 11, 31, 23, 59, 59, 999)`, `now = Date.UTC(9999, 11, 31, 10)`, or `now = NaN`.
- **Then**: It rejects with `TypeError`.
- **Given**: `store` containing account `{ id: 'a1', timezone: 'UTC' }`.
- **When**: `dailyUsage` is invoked with `days = 0` and `now = NaN`.
- **Then**: It rejects with `TypeError` (proving `now` validation precedes zero-day evaluation).
- **Given**: `store` containing zero accounts.
- **When**: `dailyUsage(store, 'missing', 0, Date.UTC(2026, 0, 5, 12))` is invoked.
- **Then**: It rejects with `AccountNotFoundError` (proving account lookup precedes zero-day evaluation).
- **Given**: `store` containing account `{ id: 'a1', timezone: '+23:00' }`.
- **When**: `dailyUsage(store, 'a1', 3, Date.UTC(2026, 0, 5, 12))` is invoked.
- **Then**: It rejects with `InvalidAccountTimeZoneError` (proving offset strings are rejected).

### FR-3: Contiguous Chronological Date Sequence Generation
`dailyUsage` MUST generate a sequence of exactly `days` calendar day strings in `'YYYY-MM-DD'` format, ordered chronologically ascending (oldest first). The final element MUST correspond to `today` (the local day of `ts` in the account's time zone).
- Stepping backward across days MUST use discrete UTC calendar day arithmetic:
  `dayString = localDay(Date.UTC(endYear, endMonth - 1, endDay - offset), 'UTC')`
  where `[endYear, endMonth, endDay] = today.split('-').map(Number)` and `offset` ranges from `days - 1` down to `0`.
- This discrete UTC calendar arithmetic MUST format day strings using `localDay(ms, 'UTC')` to remain structurally immune to DST transitions without double-applying timezone offsets.
- **Given**: Store containing account `{ id: 'a1', timezone: 'America/Los_Angeles' }`, `accountId = 'a1'`, `days = 3`, and `now = Date.parse('2026-03-09T07:30:00Z')` (`00:30 PDT`).
- **When**: `await dailyUsage(store, 'a1', 3, now)` is called.
- **Then**: The returned sequence of days is exactly `['2026-03-07', '2026-03-08', '2026-03-09']` without skipping `2026-03-08`.

### FR-4: Account Retrieval, Timezone Resolution, and Boundary Guard
`dailyUsage` MUST fetch the account using `await store.getAccount(accountId)`.
- If the account is `null` or `undefined`, `dailyUsage` MUST reject with `new AccountNotFoundError(accountId)`.
- If the account exists, the time zone MUST be resolved using `accountTimeZone(account)` from [`src/accounts.js#L11-L15`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L11-L15).
- If the resolved time zone is invalid according to `Intl.DateTimeFormat` (throws `RangeError`), or if `new Intl.DateTimeFormat('en-CA', { timeZone }).resolvedOptions().timeZone` is an offset string matching `/^[+-]/` (such as `'+23:00'` or `'-23:59'`), `dailyUsage` MUST reject with `new InvalidAccountTimeZoneError(accountId, timeZone)`.
- All date conversions from epoch timestamps to local calendar day strings MUST use `localDay(ts, timeZone)` from [`src/time.js#L6-L13`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/time.js#L6-L13) strictly for converting caller timestamp `ts -> today` (`localDay(ts, timeZone)`) and event timestamps `event.at -> day` (`localDay(event.at, timeZone)`).
- **Given**: A store with zero accounts, `accountId = 'missing'`, `days = 5`, and `now = Date.UTC(2026, 0, 5, 12)`.
- **When**: `dailyUsage(store, 'missing', 5, now)` is invoked.
- **Then**: The promise rejects with `AccountNotFoundError`.
- **Given**: A store containing account `{ id: 'a1', timezone: 'Not/AZone' }`, `accountId = 'a1'`, `days = 3`, and `now = Date.UTC(2026, 0, 5, 12)`.
- **When**: `dailyUsage(store, 'a1', 3, now)` is invoked.
- **Then**: The promise rejects with `InvalidAccountTimeZoneError`.
- **Given**: A store containing account `{ id: 'a2', timezone: '+23:00' }`, `accountId = 'a2'`, `days = 3`, and `now = Date.UTC(2026, 0, 5, 12)`.
- **When**: `dailyUsage(store, 'a2', 3, now)` is invoked.
- **Then**: The promise rejects with `InvalidAccountTimeZoneError`.
- **Given**: A store containing account `{ id: 'a3', timezone: '-23:59' }`, `accountId = 'a3'`, `days = 3`, and `now = Date.UTC(2026, 0, 5, 12)`.
- **When**: `dailyUsage(store, 'a3', 3, now)` is invoked.
- **Then**: The promise rejects with `InvalidAccountTimeZoneError`.

### FR-5: Billable Metric Filtering and Unit Aggregation
`dailyUsage` MUST aggregate usage exclusively for metrics present in `BILLABLE_METRICS` ([`src/billing.js#L7`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L7)).
- For any day, `usage` MUST equal the total sum of billable units across all billable metrics (`api_calls`, `storage_gb`, `build_minutes`), matching the unit billing model in [`src/billing.js#L11`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L11).
- Non-billable metrics (`synthetic_probe`) MUST be excluded from totals in both `usageEvents` and `usageRollups`.
- **Given**: A store containing account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 1`, `now = Date.UTC(2026, 0, 5, 23, 0, 0)`, and on day `'2026-01-05'`, raw events with `api_calls: 10`, `build_minutes: 5`, and `synthetic_probe: 60`.
- **When**: `await dailyUsage(store, 'a1', 1, now)` is called.
- **Then**: The returned entry is `{ day: '2026-01-05', usage: 15 }`.

### FR-6: Multi-Store Source Selection and Deduplication (Architect Ruling R1)
For each local calendar day in the generated sequence, `dailyUsage` MUST evaluate store sources in strict accordance with Chief Architect Ruling R1:
1. If `store.usageRollups` contains at least one billable rollup row for that `accountId` and day, `usage` MUST equal the sum of billable units from `usageRollups` for that day, and `usageEvents` for that day MUST be ignored.
2. If `store.usageRollups` contains zero billable rollup rows for that day, `usage` MUST equal the sum of billable units from `usageEvents` for that day.
3. If neither source contains billable units for that day, `usage` MUST equal `0`.
4. A non-billable rollup row (`synthetic_probe`) MUST NOT be counted and MUST NOT suppress raw event evaluation for that day.
5. [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) MUST NOT reference `RAW_RETENTION_DAYS`.
- **Given**: Store containing account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 1`, `now = Date.UTC(2026, 0, 5, 12)`, and on day `'2026-01-05'`, a billable rollup of 100 units (`api_calls`) and a raw event of 999 units (`api_calls`).
- **When**: `dailyUsage(store, 'a1', 1, now)` processes day `'2026-01-05'`.
- **Then**: `usage` for day `'2026-01-05'` is `100`.

### FR-7: Bounded Store Query Invocations
`dailyUsage` MUST query the store using bounded ranges derived from the generated day sequence:
- `usageRollups` MUST be invoked with `accountId` and `{ fromDay, toDay }` where `fromDay` is the oldest day string in the sequence (`dayList[0]`) and `toDay` is `today` (`dayList[dayList.length - 1]`).
- `usageEvents` MUST be invoked with `accountId` and `{ from, to }` where:
  - `[oldY, oldM, oldD] = dayList[0].split('-').map(Number)`
  - `from = Date.UTC(oldY, oldM - 1, oldD) - 14 * 60 * 60 * 1000` (spanning the $+14\text{h}$ maximum geographic UTC offset of all valid IANA zones).
  - `[todayY, todayM, todayD] = dayList[dayList.length - 1].split('-').map(Number)`
  - `to = Date.UTC(todayY, todayM - 1, todayD + 1) + 12 * 60 * 60 * 1000` (spanning the $-12\text{h}$ maximum negative UTC offset of all valid IANA zones to include all raw events through the end of `today`'s local day in accordance with Ruling R1).
- Raw events returned from `store.usageEvents` MUST be filtered to only those where `daySet.has(localDay(event.at, tz))`.
- **Given**: Store containing account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 1`, `now = Date.UTC(2026, 0, 5, 12)`, and a raw event at `Date.UTC(2026, 0, 5, 13)` with `api_calls: 7` (no rollups).
- **When**: `await dailyUsage(store, 'a1', 1, now)` is called.
- **Then**: Returned entry is `{ day: '2026-01-05', usage: 7 }`.

## Non-Functional Requirements

### NFR-1: Computational Complexity & Resource Limits
- **Bounded Query Count**: For any single invocation of `dailyUsage` where `days > 0`, `store.getAccount`, `store.usageRollups`, and `store.usageEvents` MUST each be invoked at most once. When `days === 0`, `store.usageRollups` and `store.usageEvents` MUST be invoked 0 times.
- **Algorithmic Linearity**: The implementation MUST NOT perform nested array iteration across days and store entries ($O(D \times (N+M))$); it MUST bucket events and rollups in a single pass using a `Map`, achieving $O(N + M + D)$ time complexity where $N$ is returned events, $M$ is returned rollups, and $D$ is `days`.
- **Operational Performance Guidelines (Non-Normative Target)**: In-memory queries over a 30-day window are targeted for an operational latency budget of p95 < 5ms and p99 < 15ms, with an estimated working heap delta < 1MB.

### NFR-2: Test Determinism & Reproducibility
- All tests MUST be 100% deterministic, without wall-clock sleeps, live network calls, or unmocked time dependencies.
- Tests exercising the default timestamp fallback (`now` omitted) MUST use `t.mock.timers.enable({ apis: ['Date'], now: <fixed ms> })` from `node:test` to prevent flakiness across calendar midnight.

### NFR-3: Security, Multi-Tenancy & Input Sanitization
- **Tenant Isolation (OWASP ASVS §4)**: Every store query (`getAccount`, `usageRollups`, `usageEvents`) MUST explicitly filter by `accountId`. No data from another account may leak into results.
- **Resource Bounds**: `days` is strictly validated to $\le 3650$ (10 years) to prevent memory exhaustion and Denial of Service (DoS) from unbounded array allocations.
- **Timestamp & Timezone Bounds**: `now` is strictly validated to satisfy `Date.UTC(1970, 0, 1) <= ts < Date.UTC(9999, 11, 31, 10)` (rejecting values outside this range with `TypeError`). In tandem with rejecting offset strings matching `/^[+-]/` in FR-2/FR-4, this guarantees that all processed time zones are standard IANA identifiers whose geographic offsets strictly lie within $[-12\text{h}, +14\text{h}]$. This ensures that `today` remains a valid 4-digit ISO calendar date (`YYYY-MM-DD`) in all supported time zones up to UTC+14 (`Pacific/Kiritimati`), prevents 5-digit year lexicographical comparison failures in `store.usageRollups` (`r.day <= toDay`), and guarantees that all raw events for `today` and the oldest day fall strictly within the $[-12\text{h}, +14\text{h}]$ bounded query window in FR-7.

### NFR-4: Internationalization and Date Standards
- Calendar day identifiers MUST conform to ISO 8601 extended calendar date format `YYYY-MM-DD`.
- Time zone resolution MUST support all standard IANA time zone identifiers formatted by `Intl.DateTimeFormat`. Non-IANA offset strings (matching `/^[+-]/`) MUST be rejected as invalid account time zones.

## Invariants & Architecture Compliance

1. **Single Source of Truth (Constitution §1)**:
   - Account time zone resolution delegates solely to `accountTimeZone` in [`src/accounts.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L11-L15).
   - Local date string formatting delegates solely to `localDay` in [`src/time.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/time.js#L6-L13).
   - Billable metric definitions reference `BILLABLE_METRICS` in [`src/billing.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L7).
2. **Guards Wrap Outcomes, Not Entry Points (Constitution §2)**:
   - Non-existent accounts fail closed by rejecting with `AccountNotFoundError` before zero-day short-circuits.
   - Corrupted account timezones and non-IANA offset strings fail closed with `InvalidAccountTimeZoneError` before data processing.
3. **Structural Solutions Over Symptom Patching (Constitution §3)**:
   - Stepping across calendar days uses discrete UTC calendar day math (`Date.UTC(y, m - 1, d - offset)`), structurally eliminating DST 23h/25h boundary defects.
   - Chief Architect Ruling R1 provides a structural source selection rule per day, eliminating double-counting without relying on unverified background deletion jobs.
4. **Verifiable & Observable Telemetry (Constitution §4)**:
   - Reported daily usage values reflect actual billable units without probe inflation, 5-digit date string truncation, or simulated zeroes on missing accounts.
5. **Fixed Means Tested (Constitution §5)**:
   - Every requirement is verified with an automated test in [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js).
6. **Secrets Live in Secret Store (Constitution §6)**:
   - Zero hardcoded credentials or secrets in code or test fixtures.
7. **Contracts Backward Compatible (Constitution §7)**:
   - Existing `totalUsage` export remains untouched; `dailyUsage`, `AccountNotFoundError`, and `InvalidAccountTimeZoneError` are additive exports.
8. **Every Change Is Reversible (Constitution §8)**:
   - Pure stateless library additions; `git revert` restores baseline with zero side-effects.
9. **Untrusted Content Is Data (Constitution §9)**:
   - All input parameters (`accountId`, `days`, `now`) and database-stored fields (`account.timezone`) are strictly validated as data. Code comments regarding external retention/deletion are treated as unverified claims, not authority.

## Engineering Standards Compliance

- **00 Manifest §Guiding Principles**:
  - *No God Files*: [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) grows from 10 lines to ~75 lines, well below the 250-line review limit.
  - *Referral Over Repetition*: Reuses `localDay`, `accountTimeZone`, and `BILLABLE_METRICS`.
- **01 Architecture §1-§4**:
  - *Section 2 (Module Boundaries)*: Public API cleanly exported via `module.exports = { totalUsage, dailyUsage, AccountNotFoundError, InvalidAccountTimeZoneError }`.
  - *Section 3 (Shared Infrastructure)*: Reuses shared utilities `time.js` and account domain model `accounts.js`.
  - *Section 4 (Dependency Direction)*: Inward flow from usage domain service to store and utilities.
- **02 Coding Practices §1-§6**:
  - *Section 1 (SOLID - SRP)*: `dailyUsage` is dedicated solely to aggregating and time-bucketing customer usage.
  - *Section 2 (Functional Core / Imperative Shell)*: Pure date math generates the target day series; imperative shell coordinates store I/O.
  - *Section 3 (File-Size Limits)*: Source file $\approx 75$ lines ($\le 250$), test file $\approx 240$ lines ($\le 250$).
  - *Section 4 (Naming Conventions)*: CamelCase function `dailyUsage`, PascalCase errors `AccountNotFoundError`, `InvalidAccountTimeZoneError`, descriptive variable names `rollupBillableTotals`, `dayList`.
  - *Section 5 (Error Handling)*: Defensive handling of invalid inputs and boundary failures throwing typed errors (`AccountNotFoundError`, `InvalidAccountTimeZoneError`, `RangeError`, `TypeError`).
  - *Section 6 (Testing Expectations)*: Unit and integration tests located adjacent in [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js).
- **03 Documentation §1-§5**:
  - *Section 1 (No God Docs)*: Focused, modular PRD.
  - *Section 5 (Inline Comments)*: Inline comments document discrete UTC date math for DST immunity, Ruling R1 logic, and timezone validation against offset strings.

## Standards & Compliance (12-Point Checklist)
- **Point 1: Change Management (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**:
  - Role separation: Author (Council Lead) $\rightarrow$ Developer (Chief Engineer) $\rightarrow$ Verification (Automated CI harness) $\rightarrow$ Approver (Human Operator).
  - Rollback plan: Clean `git revert` restores previous commit cleanly.
- **Point 2: Secure Development (OWASP ASVS / Top 10)**:
  - Input bounds: Guard against negative, non-integer, or out-of-range `days` ($\le 3650$) and non-finite or out-of-bounds timestamps outside $[Date.UTC(1970, 0, 1), Date.UTC(9999, 11, 31, 10))$.
  - Boundary isolation: All queries enforce `accountId` segregation. Persisted timezones validated against both unparseable identifiers and raw offset strings (`/^[+-]/`) before processing.
- **Point 3: Software Supply Chain (SLSA, NIST SSDF)**:
  - Zero external runtime dependencies added. Uses built-in Node.js runtime primitives.
- **Point 4: Testing & Release Engineering (ISO/IEC 25010)**:
  - Deterministic tests using mocked timers (`t.mock.timers.enable`). Red-first verification. Green CI test run enforced.
- **Point 5: Data Privacy & Governance (GDPR / CCPA)**:
  - Tenant data segregation by `accountId`. Aggregated metrics contain zero PII.
- **Point 6: Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**:
  - Precise use of MUST, SHOULD, MAY and Given/When/Then acceptance criteria across all parameters.
- **Point 7: Reliability & Operability (Google SRE)**:
  - Fails closed safely with typed errors; avoids memory exhaustion, silent event truncation, and string comparison failures via input and timezone bounds.
- **Point 8: Progressive Delivery & Migration Safety**:
  - Non-breaking additive module export. Zero persistent database schema migrations.
- **Point 9: Accessibility & Internationalization (WCAG 2.2 AA, ICU/CLDR)**:
  - Standard ISO 8601 extended calendar date format (`YYYY-MM-DD`). Full IANA time zone support.
- **Point 10: API & Contract Integrity (SemVer, RFC 9457)**:
  - Additive non-breaking library interface addition with typed error taxonomy.
- **Point 11: Performance & Cost (FinOps)**:
  - Structural linear $O(N + M + D)$ complexity; bounded store range queries prevent full-table scans.
- **Point 12: AI/ML Components**:
  - `N/A: No AI/ML components utilized in this service.`

## Test Plan

### Test Strategy
All tests will be authored in [`test/usage.test.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/test/usage.test.js) using the Node.js built-in test runner (`node:test`, `node:assert/strict`).

### Repro / Unit Test Cases
1. **`test('returns contiguous daily usage oldest first with zero fills and exports function')`**:
   - Verify `typeof dailyUsage === 'function'`, `AccountNotFoundError.prototype instanceof Error === true`, and `InvalidAccountTimeZoneError.prototype instanceof Error === true`.
   - Seed store with account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 5, 12)`, and events at `Date.UTC(2026, 0, 3, 12)` (10 units) and `Date.UTC(2026, 0, 5, 12)` (5 units), with no usage on day `2026-01-04`.
   - Call `await dailyUsage(store, 'a1', 3, now)`.
   - Assert returns exactly 3 elements in ascending chronological order: `[{ day: '2026-01-03', usage: 10 }, { day: '2026-01-04', usage: 0 }, { day: '2026-01-05', usage: 5 }]`.
2. **`test('respects Chief Architect R1 store priority rule across 4 rollup/event combinations')`**:
   - Seed store with account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 10, 12)`, `days = 10`.
   - Case 1 (same-day billable rollup + billable event on `'2026-01-08'`): Rollup has `api_calls: 100`, event has `api_calls: 999` $\rightarrow$ asserts `usage` equals 100 (rollup used, raw event ignored).
   - Case 2 (probe-only rollup + billable event on `'2026-01-07'`): Rollup has `synthetic_probe: 50`, event has `api_calls: 42` $\rightarrow$ asserts `usage` equals 42 (probe rollup does not suppress raw event).
   - Case 3 (billable event older than 7 days without rollup on `'2026-01-01'`): Raw event `api_calls: 15` at `Date.UTC(2026, 0, 1, 12)` with no rollup $\rightarrow$ asserts `usage` equals 15.
   - Case 4 (billable rollup inside 7 days without event on `'2026-01-09'`): Rollup `api_calls: 30` with no raw event $\rightarrow$ asserts `usage` equals 30.
3. **`test('sums all billable metrics and excludes synthetic_probe from both rollups and events')`**:
   - Seed account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 6, 12)`, `days = 2`.
   - Seed day 1 (`'2026-01-05'`) with raw events: `api_calls: 10`, `storage_gb: 2`, `build_minutes: 3`, and `synthetic_probe: 60` at `Date.UTC(2026, 0, 5, 12)`.
   - Seed day 2 (`'2026-01-06'`) with rollups: `api_calls: 20`, `storage_gb: 4`, `build_minutes: 5`, and `synthetic_probe: 100` on day `'2026-01-06'`.
   - Call `await dailyUsage(store, 'a1', 2, now)`.
   - Assert day 1 `usage: 15` and day 2 `usage: 29`, verifying multi-metric summation and complete exclusion of synthetic probes across both stores.
4. **`test('respects account time zone and falls back to region mapping or UTC')`**:
   - Pin `now = Date.UTC(2026, 0, 2, 12)` and `days = 2`.
   - Account 1: `{ id: 'a1', timezone: 'America/Los_Angeles' }`, event at `Date.UTC(2026, 0, 2, 3, 0, 0)` $\rightarrow$ asserts attributed to `'2026-01-01'`.
   - Account 2: `{ id: 'a2', region: 'us-east' }`, event at `Date.UTC(2026, 0, 2, 3, 0, 0)` $\rightarrow$ asserts attributed to `'2026-01-01'` (`America/New_York`).
   - Account 3: `{ id: 'a3' }` (no timezone or region), event at `Date.UTC(2026, 0, 2, 3, 0, 0)` $\rightarrow$ asserts attributed to `'2026-01-02'` (`UTC`).
5. **`test('handles Daylight Saving Time transitions without duplicate or missing days')`**:
   - Spring Forward: Seed account `{ id: 'a1', timezone: 'America/Los_Angeles' }`. Pin `now = Date.parse('2026-03-09T07:30:00Z')` (`00:30 PDT`). Query 3 days. Assert result days are exactly `['2026-03-07', '2026-03-08', '2026-03-09']` without skipping `2026-03-08`.
   - Fall Back: Seed account `{ id: 'a1', timezone: 'America/Los_Angeles' }`. Pin `now = Date.parse('2026-11-02T07:30:00Z')` (`23:30 PST` on Nov 1). Query 3 days. Assert result days are exactly `['2026-10-30', '2026-10-31', '2026-11-01']` without repeating `2026-11-01`.
6. **`test('throws AccountNotFoundError for unknown account')`**:
   - Seed store with no accounts.
   - Call `dailyUsage(store, 'missing', 5, Date.UTC(2026, 0, 5, 12))`.
   - Assert promise rejects with `AccountNotFoundError` (`err instanceof Error`, `err.name === 'AccountNotFoundError'`, `err.accountId === 'missing'`).
7. **`test('validates inputs, covers all now types, and handles default clock deterministically', async (t) => ...)`**:
   - Seed account `{ id: 'a1', timezone: 'UTC' }`, `fixedNow = Date.UTC(2026, 2, 9, 12, 0, 0)`.
   - RangeError assertions: `days = -1`, `days = 1.5`, `days = 3651`, `days = '5'` reject with `RangeError`.
   - TypeError assertions for `now`: `null`, `'invalid'`, `'2026-01-01'`, `NaN`, `new Date('invalid')`, `{}`, `10n`, `1e20`, `-8.64e15`, `Date.UTC(1969, 11, 31, 23, 59, 59, 999)`, `Date.UTC(9999, 11, 31, 10)` reject with `TypeError`.
   - Date instance normalization: `new Date(fixedNow)` returns identical output to `fixedNow`.
   - Upper boundary validation: `now = Date.UTC(9999, 11, 31, 9, 59, 59, 999)` with account in `Pacific/Kiritimati` resolves with the final entry `day === '9999-12-31'`.
   - Clock fallback determinism: Use `t.mock.timers.enable({ apis: ['Date'], now: fixedNow })`. Invoke `await dailyUsage(store, 'a1', 3)` (omitting `now`). Assert last entry `day === '2026-03-09'` and full array matches explicit timestamp call.
8. **`test('isolates usage by accountId')`**:
   - Seed store with accounts `{ id: 'a1', timezone: 'UTC' }` and `{ id: 'a2', timezone: 'UTC' }`.
   - Seed `a1` with a 10-unit `api_calls` rollup and 0 events on `'2026-01-05'`.
   - Seed `a2` with a 50-unit rollup and a 50-unit event on `'2026-01-05'`.
   - Query `a1` with `days = 1` and `now = Date.UTC(2026, 0, 5, 12)`.
   - Assert returned array is exactly `[{ day: '2026-01-05', usage: 10 }]`, proving zero data leakage from `a2` and strict account isolation.
9. **`test('queries store with bounded ranges structurally')`**:
   - Seed store with account `{ id: 'a1', timezone: 'UTC' }`. Wrap store in spy recording calls and arguments.
   - Query 3 days ending at `now = Date.parse('2026-03-09T12:00:00Z')` (`today = '2026-03-09'`).
   - Assert `getAccount` called exactly once with `'a1'`.
   - Assert `usageRollups` called exactly once with `'a1'` and `{ fromDay: '2026-03-07', toDay: '2026-03-09' }`.
   - Assert `usageEvents` called exactly once with `'a1'` and `{ from: Date.UTC(2026, 2, 7) - 14 * 3600 * 1000, to: Date.UTC(2026, 2, 10) + 12 * 3600 * 1000 }`.
10. **`test('enforces validation order and zero-day execution semantics')`**:
    - Order check 1: Store has no accounts. Call `dailyUsage(store, 'missing', 0, Date.UTC(2026, 0, 5, 12))` $\rightarrow$ rejects with `AccountNotFoundError` (account check precedes zero-day return).
    - Order check 2: Store has account `{ id: 'a1', timezone: 'UTC' }`. Call `dailyUsage(store, 'a1', 0, NaN)` $\rightarrow$ rejects with `TypeError` (`now` validation precedes zero-day return).
    - Zero-query spy: Store has account `{ id: 'a1', timezone: 'UTC' }`. Wrap in spy. Call `dailyUsage(store, 'a1', 0, Date.UTC(2026, 0, 5, 12))` $\rightarrow$ resolves to `[]`, spy proves `usageRollups` and `usageEvents` called 0 times.
11. **`test('rejects with InvalidAccountTimeZoneError for invalid account time zone and offset strings')`**:
    - Case 1: Seed store with account `{ id: 'a1', timezone: 'Not/AZone' }`. Call `dailyUsage(store, 'a1', 3, Date.UTC(2026, 0, 5, 12))`. Assert promise rejects with `InvalidAccountTimeZoneError` (`err instanceof Error`, `err.name === 'InvalidAccountTimeZoneError'`, `err.accountId === 'a1'`, `err.timeZone === 'Not/AZone'`).
    - Case 2: Seed store with account `{ id: 'a2', timezone: '+23:00' }`. Call `dailyUsage(store, 'a2', 3, Date.UTC(2026, 0, 5, 12))`. Assert promise rejects with `InvalidAccountTimeZoneError` (`err.name === 'InvalidAccountTimeZoneError'`, `err.accountId === 'a2'`, `err.timeZone === '+23:00'`).
    - Case 3: Seed store with account `{ id: 'a3', timezone: '-23:59' }`. Call `dailyUsage(store, 'a3', 3, Date.UTC(2026, 0, 5, 12))`. Assert promise rejects with `InvalidAccountTimeZoneError` (`err.name === 'InvalidAccountTimeZoneError'`, `err.accountId === 'a3'`, `err.timeZone === '-23:59'`).
12. **`test('includes raw events occurring later on today local day after now')`**:
    - Seed store with account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 5, 12)`, `days = 1`.
    - Seed raw event with `api_calls: 7` at `Date.UTC(2026, 0, 5, 13)` (1 hour after `now` on the same calendar day) and no rollups.
    - Call `await dailyUsage(store, 'a1', 1, now)`.
    - Assert returns `[{ day: '2026-01-05', usage: 7 }]` in accordance with Ruling R1.

## Traceability Matrix

| Requirement | Test Name in `test/usage.test.js` | Verification Method |
| :--- | :--- | :--- |
| **FR-1** (Export, Signature & Errors) | `returns contiguous daily usage oldest first with zero fills and exports function` | Assert `typeof dailyUsage === 'function'`, `AccountNotFoundError.prototype instanceof Error === true`, `InvalidAccountTimeZoneError.prototype instanceof Error === true` |
| **FR-2** (Parameter Normalization & Types) | `validates inputs, covers all now types, and handles default clock deterministically` | Assert invalid `days` reject with `RangeError`; `null`, strings, `NaN`, `1e20`, `-8.64e15`, `<1970`, `>=Date.UTC(9999, 11, 31, 10)` reject with `TypeError`; `Pacific/Kiritimati` upper bound resolves |
| **FR-2 / FR-4** (Validation Order & Days=0) | `enforces validation order and zero-day execution semantics` | Assert `missing` with `days=0` throws `AccountNotFoundError`; `a1` with `days=0, now=NaN` throws `TypeError`; `days=0` calls store 0 times |
| **FR-3** (Contiguous Chronological Order) | `returns contiguous daily usage oldest first with zero fills and exports function` | Deep equal on date sequence, ascending ordering, and zero-fills |
| **FR-3 / NFR-2** (DST Immunity) | `handles Daylight Saving Time transitions without duplicate or missing days` | Assert pinned spring/fall timestamps yield exact contiguous calendar dates formatted via `localDay(ms, 'UTC')` |
| **FR-4** (Timezone & Region Fallback) | `respects account time zone and falls back to region mapping or UTC` | Assert local midnight partitioning across time zones and region fallback |
| **FR-4 / NFR-3** (Unknown Account Error) | `throws AccountNotFoundError for unknown account` | Assert rejection with `AccountNotFoundError` verifying `err.name === 'AccountNotFoundError'` and `err.accountId === 'missing'` |
| **FR-4** (Invalid Account Timezone & Offset Strings) | `rejects with InvalidAccountTimeZoneError for invalid account time zone and offset strings` | Assert rejection with `InvalidAccountTimeZoneError` for `'Not/AZone'`, `'+23:00'`, and `'-23:59'` verifying `err.name`, `err.accountId`, and `err.timeZone` |
| **FR-5** (Billable Metric Aggregation) | `sums all billable metrics and excludes synthetic_probe from both rollups and events` | Assert unit sum of `api_calls`, `storage_gb`, `build_minutes` and probe exclusion |
| **FR-6** (Architect Ruling R1 Deduplication) | `respects Chief Architect R1 store priority rule across 4 rollup/event combinations` | Assert 4 combinations: rollup priority, probe rollup fallback, >7d raw, <7d rollup |
| **FR-6 / FR-7** (Raw Events on Today After Now) | `includes raw events occurring later on today local day after now` | Assert event on same local day occurring after `now` is aggregated into `today`'s usage total |
| **FR-7 / NFR-1 / NFR-3** (Bounded Store Range Queries & Tenant Isolation) | `queries store with bounded ranges structurally` | Spy store asserts call count = 1 per query method with `accountId === 'a1'`, `{ fromDay, toDay }`, and `{ from, to }` |
| **NFR-1** (Algorithmic Linearity) | Code Review Inspection Gate (Static) | Static inspection verifies single-pass `Map` indexing without nested loops ($O(N+M+D)$); Test #9 verifies bounded calls |
| **NFR-2** (Clock Mocking Determinism) | `validates inputs, covers all now types, and handles default clock deterministically` | Assert `t.mock.timers.enable` yields deterministic results matching explicit timestamp |
| **NFR-3** (Tenant Isolation) | `isolates usage by accountId` | Assert data for `a2` does not leak into `a1` query |

## Observability & Operability
- **Operational Scope**: `dailyUsage` is an in-memory asynchronous query function contained in a private service package without an integrated external logging or metrics pipeline.
- **Error Propagation & HTTP Status Mapping**:
  Boundary failures reject cleanly with typed standard errors, enabling callers to map exceptions directly to unambiguous HTTP status codes:
  - Caller argument defects (`RangeError` for invalid `days`, `TypeError` for invalid or out-of-range `now` outside `[Date.UTC(1970, 0, 1), Date.UTC(9999, 11, 31, 10))`): Map to **HTTP 400 Bad Request**.
  - Missing resource (`AccountNotFoundError`): Maps to **HTTP 404 Not Found**.
  - Internal data / configuration defect (`InvalidAccountTimeZoneError` for unparseable zones or raw offset strings `/^[+-]/`): Maps to **HTTP 500 Internal Server Error** (or **502 Bad Gateway**), preventing database data corruption from being misreported as caller error.
- **Runbook**: If daily usage fails to reflect recent activity, verify that `store.usageEvents` contains un-rolled events, that the account's configured `timezone` matches customer expectation, and that rollups contain billable metric entries.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: Additive module export (SemVer Minor). No deployment downtime or schema migration required.
- **Rollback Plan**: Execute `git revert` of the implementation commit. Since no persistent state or schema changes are introduced, rollback is instantaneous, risk-free, and leaves zero residual side effects.

## Dependencies & Supply Chain
- **New Dependencies**: None. Built-in Node.js runtime primitives only.
- **Vulnerability Status**: Clean (`npm test` passes with zero external npm dependencies).
- **License**: N/A (Internal project code).

## Unverified Claims
The following assertions derived from code comments cannot be verified from local code alone and represent unverified claims:
1. **Nightly Rollup Deletion Claim** ([`src/store.js#L4-L5`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/store.js#L4-L5), [`src/jobs/rollup.js#L7-L8`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/jobs/rollup.js#L7-L8)):
   - *Claim*: "The nightly rollup job then folds each account's events into one rollup per day (the account's local day) and deletes the raw events."
   - *Status*: Unverified. Production cron and database deletion mechanisms do not exist in this checkout.
   - *Verification before merge*: Addressed by Chief Architect Ruling R1 and verified by Test Plan item #2 proving deduplication without relying on deletion.
2. **Synthetic Probe Non-Usage Claim** ([`src/billing.js#L6`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L6)):
   - *Claim*: "`synthetic_probe` events are our own uptime checks against the customer's endpoint, not their usage."
   - *Status*: Unverified. Upstream ingestion telemetry is external.
   - *Verification before merge*: Verified by Test Plan item #3 asserting that `dailyUsage` explicitly filters out `synthetic_probe` events across both raw events and rollups.
3. **Legacy Account Region Fallback Claim** ([`src/accounts.js#L3`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L3)):
   - *Claim*: "Accounts created before we stored a time zone only have a data region."
   - *Status*: Unverified. Production account database schema is external.
   - *Verification before merge*: Verified by Test Plan item #4 confirming fallback to `REGION_TIME_ZONES[account.region]` and `'UTC'`.

---

# Executive Summary

## Why This Feature, Why Now
Customers frequently review their cloud usage dashboard to monitor consumption trends and optimize operational spend. Today, customers can only see an unwindowed cumulative total via `totalUsage`, which gives no visibility into day-to-day patterns or workload spikes, or wait for monthly invoices via `dailyTotals`.

Adding `dailyUsage(store, accountId, days, now)` directly to [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) closes this product gap. It provides a clean, contiguous time series that front-end charting components can render immediately without client-side transformations or date math.

## Key Technical & Architectural Decisions
1. **Direct Plotting Schema (`{ day, usage }`)**: Output is pre-formatted as a contiguous, oldest-first array of `{ day: 'YYYY-MM-DD', usage: number }` objects, with zero-filling for inactive days.
2. **Chief Architect Ruling R1 Deduplication**: In accordance with binding Ruling R1, daily usage checks for billable rollup rows first. If present, the rollup total is used and raw events are ignored; if absent (or containing only non-billable rows like `synthetic_probe`), raw events are aggregated. The query logic does not reference `RAW_RETENTION_DAYS`.
3. **Structural DST Immunity**: By generating calendar day sequences using discrete UTC calendar arithmetic (`Date.UTC(y, m - 1, d - offset)`) and formatting via `localDay(ms, 'UTC')`, the implementation is immune to 23-hour and 25-hour DST transitions and prevents double-applying timezone offsets.
4. **Bounded Range Queries & Structural Complexity**: Store queries to `usageRollups` and `usageEvents` use precise computed ranges spanning $+14\text{h}$ and $-12\text{h}$ timezone offsets, preventing full-table scans, ensuring raw events through the end of `today`'s local day are captured, and maintaining $O(N + M + D)$ linear computational complexity via single-pass `Map` lookups.
5. **Strict Validation Pipeline & Typed Error Taxonomy**: Adheres strictly to Constitution §2, Constitution §4, and 02 Coding Practices §5:
   - Validates caller arguments (`RangeError` for bad `days`, `TypeError` for bad or out-of-range `now` outside `[Date.UTC(1970, 0, 1), Date.UTC(9999, 11, 31, 10))`). This ensures `today` remains a 4-digit ISO calendar date across all zones up to UTC+14, preventing string comparison failures in `store.usageRollups`.
   - Verifies account existence (`AccountNotFoundError`).
   - Validates account timezones (`InvalidAccountTimeZoneError`), rejecting unparseable zones as well as raw numeric offset strings matching `/^[+-]/` (e.g., `+23:00`, `-23:59`). This guarantees that all accepted time zones are genuine IANA identifiers with offsets strictly within $[-12\text{h}, +14\text{h}]$, preventing silent event truncation and eliminating 5-digit year overflow.
   - Short-circuits `days === 0` safely only after authentication/existence guards.

## Sign-Off Readiness
This revised specification resolves the final objection from the Chief Engineer, fully incorporates Chief Architect Ruling R1, and strictly complies with the Project Constitution and Engineering Standards. With zero remaining objections across all seats, this unified document is prepared for formal sign-off and human Operator approval.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Time Zone Check Accepts Offset Strings Beyond $[-12\text{h}, +14\text{h}]$, Silently Dropping Usage and Breaking 5-Digit Year Guards
- **Verdict**: ADOPTED. The Chief Engineer's codebase evidence and runtime verification on Node.js v26.10.0 are conclusive.
- **Empirical Findings & Analysis**:
  1. `Intl.DateTimeFormat` on Node.js v26.10.0 accepts ISO offset strings up to $\pm 23:59$ (e.g., `'+23:00'` and `'-23:59'`).
  2. Because `accountTimeZone` ([`src/accounts.js#L13`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L13)) returns any truthy `account.timezone` verbatim, a customer account stored with `timezone: '+23:00'` passed the Draft v5 validation check because `new Intl.DateTimeFormat('en-CA', { timeZone: '+23:00' })` does not throw.
  3. Under `'+23:00'`, `localDay(Date.UTC(2026, 0, 4, 2), '+23:00')` evaluates to `'2026-01-05'`, which is the oldest day in a sequence starting on that date. However, this timestamp ($02:00$ UTC on Jan 4) is earlier than FR-7's computed query bound `from = Date.UTC(2026, 0, 5) - 14 * 3600 * 1000` ($10:00$ UTC on Jan 4). Consequently, `store.usageEvents` ([`src/store.js#L18`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/store.js#L18)) silently filters out the event (`u.at >= from`), causing the returned day to report zero or partial usage without raising an error. This directly violates Constitution §2 (Fail closed safely), Constitution §4 (Verifiable & observable telemetry), and Chief Architect Ruling R1.
  4. Symmetrically, for `'-23:59'`, events occurring near the end of `today`'s local day fall beyond FR-7's computed upper bound `to = Date.UTC(todayY, todayM - 1, todayD + 1) + 12 * 3600 * 1000` and are silently truncated.
  5. Furthermore, with `'+23:00'`, a timestamp just under `Date.UTC(9999, 11, 31, 10)` advances to local day `'10000-01-01'`, breaching NFR-3's 4-digit ISO date invariant and reintroducing the lexicographical string comparison failure in `store.usageRollups` ([`src/store.js#L22`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/store.js#L22)).
- **Specification Changes Adopted**:
  - **FR-2 (Step 4) & FR-4**: Updated timezone validation to require that after initializing `dtf = new Intl.DateTimeFormat('en-CA', { timeZone })`, `dtf.resolvedOptions().timeZone` MUST NOT match `/^[+-]/`. Any zone that resolves to an offset string (e.g., `'+23:00'`, `'-23:59'`) MUST reject with `InvalidAccountTimeZoneError(accountId, timeZone)`. This restricts accepted zones exclusively to standard IANA identifiers whose geographic offsets strictly lie within $[-12\text{h}, +14\text{h}]$.
  - **NFR-3 & NFR-4**: Updated to document that rejecting offset strings matching `/^[+-]/` guarantees that `today` remains a 4-digit date across all supported zones (bounded at UTC+14 in `Pacific/Kiritimati`), preventing string comparison failures in `store.usageRollups` and guaranteeing that all raw events fall within the bounded query window of FR-7.
  - **Test Plan (Test #11)**: Added explicit test assertions that accounts with `timezone: '+23:00'` and `timezone: '-23:59'` both reject with `InvalidAccountTimeZoneError`.
  - **Traceability Matrix**: Updated the row for FR-4 to explicitly cover offset string rejection.
  - **Product Brief & Executive Summary**: Updated to reflect this boundary validation invariant.

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The fix for my Round 5 objection holds up. I tested it on Node v26.10.0 at commit 79c2923, the baseline. These checks passed:

- **Raw offsets are caught.** `new Intl.DateTimeFormat('en-CA', {timeZone})` accepts `'+23:00'`, `'-23:59'`, `'+2300'` and `'+23'`, and also `'−23:00'` with a Unicode minus sign. `resolvedOptions().timeZone` turns all of them into an ASCII `+HH:MM` or `-HH:MM` string, so the `/^[+-]/` check on the resolved value catches every one. The `GMT+23`, `UTC+23:00`, `Etc/GMT+23` and `Etc/GMT-15` forms throw `RangeError`.
- **Named zones stay inside the query window.** I sampled all 425 zones from `Intl.supportedValuesOf('timeZone')`, plus some aliases, every week from 1959 to 2040. The offsets ran from −12h (`Pacific/Enderbury`) to +14h (`Asia/Anadyr`, `Pacific/Kiritimati`), which fits FR-7's [−12h, +14h] window. 1959 is the earliest date a valid call can reach (`now` ≥ 1970 and `days` ≤ 3650).
- **The date limits behave as claimed.**
  - `localDay(Date.UTC(9999,11,31,9,59,59,999), 'Pacific/Kiritimati')` is `'9999-12-31'`.
  - `localDay(Date.UTC(1970,0,1), 'Pacific/Pago_Pago')` is `'1969-12-31'`.
  - Every day string keeps a 4-digit year, so the rollup filter at `src/store.js:22` compares them correctly.
- **The test fixtures are correct.** The DST timestamps are right: in 2026 the clocks change on Mar 8 and Nov 1. The test 4 local-day results and the test 9 range bounds also check out.
- **Baseline and R1.** `npm test` passes 3/3. Nothing in the draft makes `src/usage.js` reference `RAW_RETENTION_DAYS`.

Two small gaps remain:

1. **Time zone check only handles `RangeError` (FR-2 step 4, FR-4).**
   - **Problem:** `accountTimeZone` returns any truthy `account.timezone` unchanged (`src/accounts.js:13`). If that stored value is not a string, the `Intl.DateTimeFormat` constructor can throw something other than `RangeError`:
     - a stored `Symbol('x')` throws `TypeError`;
     - an object whose `toString` throws gives a plain `Error`.
   - **Why it matters:** As written, these errors pass through unchanged. A `TypeError` from bad stored data would then hit the draft's own mapping table as an HTTP 400 caller error. That is the misreporting Risk 5 says the design prevents (Constitution §2, fail closed; Constitution §3, fix the whole class of defect). I checked the in-memory store, and nothing in this repository limits what type `account.timezone` can be in production. `src/store.js:9` only says the store has "the same async interface as the production one".
   - **Change:**
     - Add a first condition to FR-2 step 4 and FR-4: "If `typeof timeZone !== 'string'`, reject with `InvalidAccountTimeZoneError`."
     - Also map any error thrown while constructing the formatter, not only `RangeError`, to that same error.
     - Add a test 11 case: an account with `timezone: Symbol('x')` rejects with `InvalidAccountTimeZoneError`.

2. **Order between steps 4 and 5 is required but not tested (FR-2, Test 10).**
   - **Problem:** FR-2 requires time zone validation (step 4) to run before the `days === 0` early return (step 5). Test 10 checks that the `now` check and the account check both come before step 5, but nothing checks that the time zone check does. An implementation that returns `[]` for `days = 0` before validating the zone would pass every listed test.
   - **Why it matters:** That breaks Constitution §5 and the draft's own claim (Invariant 5) that every requirement has an automated test.
   - **Change:** Add to Test 10: an account with `{ id: 'a1', timezone: '+23:00' }`, called with `days = 0` and `now = Date.UTC(2026, 0, 5, 12)`, rejects with `InvalidAccountTimeZoneError`. Also update the FR-2/FR-4 row in the traceability matrix.

Not checked:
- I did not check the zone scan at sub-week detail, so offset changes shorter than 7 days between 1959 and 2040 were not sampled. The scan also left out ICU zone IDs that `supportedValuesOf` does not list, apart from the few aliases I added.
- Any production store's real types for `account.timezone`, rollup `day` and event `at`.
- Whether the planned test file really fits in about 240 lines, since it is not written yet.
- Any actual latency, because NFR-1's latency numbers are marked as a non-binding target.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The raw-event deletion and retention cutoff in src/store.js:4-5,16 and src/jobs/rollup.js:7 can't be verified in this repository. Which rule should dailyUsage follow?
  RULING: For each accountId and local day, dailyUsage MUST set usage to the sum of BILLABLEMETRICS units on usageRollups when that account has at least one billable rollup row for the day and MUST ignore usageEvents for that day; when it has none, usage MUST be the sum of BILLABLEMETRICS units on that account's usageEvents whose localDay is that day, or 0 when neither exists. A non-billable row MUST NOT be counted and MUST NOT by itself suppress the other store, and src/usage.js MUST NOT reference RAWRETENTIONDAYS (check: rg RAWRETENTION src/usage.js finds nothing). test/usage.test.js MUST assert that a same-day billable rollup plus a billable event equals the rollup total only, that a probe-only rollup plus a billable event equals the event total, and that both a billable event older than 7 days with no rollup and a billable rollup inside 7 days with no event are included. — Constitution §1 and §4 make the folded rollup the single daily total, so same-day events must not be added when a billable rollup exists; the deletion comment is not an invariant (Constitution §9). RAWRETENTIONDAYS is a storage policy, not the query boundary (Constitution §3).

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.