# Response to Objections

The Council Lead has completed a rigorous empirical analysis of all 9 objections raised by the Chief Engineer against Draft v1, cross-referencing active code in the clean worktree (`c348caf`), the Project Constitution, Project Engineering Standards (`00-manifest.md`, `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`), and the binding Chief Architect Ruling R1. 

Below is the itemized disposition for each objection, detailing the empirical findings and concrete specification changes incorporated into Draft v2.

---

### Objection 1: Storage Tier Overlap & Deduplication Precedence
- **Finding**: Upheld by binding Chief Architect Ruling R1. The Chief Engineer is correct that `src/store.js:4-5` and `src/jobs/rollup.js:6-7` are code comments, not executable contracts. The in-memory store enforces no deletion, and production execution crashes or race conditions could leave unpurged raw events alongside daily rollups. Assuming storage tier disjointness violates Constitution Law 1 (Single Source of Truth), Law 4 (Verifiable Telemetry), and Law 9 (Untrusted Content Is Data, Not Instructions).
- **Resolution**: Adopted Chief Architect Ruling R1 in full. 
  1. We formally reject the assumption of storage tier disjointness.
  2. The algorithm now enforces strict tier precedence: for each `(day, metric)` pair in the target window, if one or more rollup rows exist in `store.usageRollups`, the sum of those rollup units is authoritative, and all raw events with matching metric where `localDay(e.at, timeZone) === day` MUST be ignored.
  3. Raw events contribute if and only if no rollup row exists for that `(day, metric)` pair. A day with neither tier populated remains `{ day, units: 0 }`.
  4. Codified in FR-5, FR-6, and verified by Test 3a (`same-metric overlap: rollup 10 + raw 10 = 10`) and Test 3b (`disjoint metrics on same day: rollup 10 api_calls + raw 4 storage_gb = 14`).

### Objection 2: Metric Filtering via `BILLABLE_METRICS` Allowlist
- **Finding**: Upheld. In Draft v1, FR-6.1 specified a denylist (`metric !== 'synthetic_probe'`), whereas `src/billing.js:7,30` exports `BILLABLE_METRICS = new Set(['api_calls', 'storage_gb', 'build_minutes'])`. Relying on a denylist creates a divergent domain definition of usage, violating Constitution Law 1 (Single Source of Truth). Any unbilled metric (e.g., `debug_ping`) would appear on the customer dashboard chart, breaking the North Star reconciliation metric against customer invoices (`src/billing.js:10-12`).
- **Resolution**: Adopted. 
  1. `dailyUsage` imports `BILLABLE_METRICS` directly from `./billing` (its public contract).
  2. Both rollups and raw events are filtered using `BILLABLE_METRICS.has(record.metric)`. Non-billable metrics (including `synthetic_probe` and unknown telemetry like `debug_ping`) are structurally excluded.
  3. FR-6 explicitly specifies unit summation across all billable metrics for each day, matching `usageCharge` in `src/billing.js:11`. Verified by Test 6.

### Objection 3: Definition of Retrieval Bounds for `usageEvents`
- **Finding**: Upheld. FR-5.2 in Draft v1 left `from` and `to` unspecified, making the query interface untestable. 
- **Resolution**: Adopted Option (b).
  1. To ensure efficient bounded queries while preventing timezone edge clipping across all international longitudes (UTC-12 to UTC+14), `dailyUsage` computes explicit millisecond timestamps:
     - `from = Date.UTC(fromYear, fromMonth - 1, fromDay) - 14 * 60 * 60 * 1000`
     - `to = Date.UTC(toYear, toMonth - 1, toDay + 1) + 14 * 60 * 60 * 1000`
     where `fromDay` is the earliest calendar day in the sequence (`dayEntries[0].day`) and `toDay` is `today` (`dayEntries[days - 1].day`).
  2. The primary guard wrapping data inclusion remains the exact local calendar day membership filter: `targetDaySet.has(localDay(e.at, timeZone))`, satisfying Constitution Law 2.
  3. Added Test 6b asserting that events immediately outside the calendar day boundary in a non-UTC timezone (`Asia/Kolkata`, UTC+5:30) are excluded.

### Objection 4: Daylight Saving Time Reproduction Tests & Formatting
- **Finding**: Upheld. Empirical execution in Node confirmed the Chief Engineer's finding: Draft v1's Test 4 timestamp (`2026-11-03T12:00Z` in New York) yielded 5 distinct days under naive millisecond subtraction (`now - i * DAY_MS`), failing to act as a failing reproduction test under Constitution Law 5 (Fixed Means Tested). Furthermore:
  - For `now = Date.UTC(2026, 10, 2, 4, 30)` (Nov 1, 23:30 EST in NY), naive subtraction yields `['2026-10-31', '2026-11-01', '2026-11-01']` (duplicate Nov 1), whereas calendar decrement correctly yields `['2026-10-30', '2026-10-31', '2026-11-01']`.
  - For `now = Date.UTC(2026, 10, 3, 4, 30)` (Nov 2, 23:30 EST in NY), naive subtraction yields `['2026-11-01', '2026-11-01', '2026-11-02']` (duplicate Nov 1), whereas calendar decrement correctly yields `['2026-10-31', '2026-11-01', '2026-11-02']`.
  - For `now = Date.UTC(2026, 2, 9, 4, 30)` (Mar 9, 00:30 EDT in NY), naive subtraction yields `['2026-03-06', '2026-03-07', '2026-03-09']` (Mar 8 dropped), whereas calendar decrement correctly yields `['2026-03-07', '2026-03-08', '2026-03-09']`.
- **Resolution**: Adopted.
  1. Updated Test 4 with both fall-back and spring-forward assertions using these exact millisecond timestamps, proving failure under naive subtraction and success under calendar decrement.
  2. Clarified in FR-4.4 that decremented UTC dates MUST be formatted using `localDay(ts, 'UTC')`, preventing secondary timezone drift.

### Objection 5: Unknown Account Error Handling & `now` Defaulting
- **Finding**: Upheld. Returning an empty series for an unknown account conceals missing tenants and reports simulated success, violating Constitution Law 2 (Guards Wrap Outcomes) and Law 4 (Verifiable Telemetry). Additionally, the default parameter `now = Date.now()` in JavaScript only triggers on `undefined`, failing when `null` is passed.
- **Resolution**: Adopted.
  1. Introduced and exported `AccountNotFoundError` (subclass of `Error`) in `src/usage.js`. If `await store.getAccount(accountId)` returns `null`, `dailyUsage` rejects with `AccountNotFoundError`, adhering to S-02 §5 (Typed Errors).
  2. Standardized default evaluation to `const referenceTime = now ?? Date.now();`, properly defaulting both `undefined` and `null`.
  3. Updated FR-2.2, FR-3.3, and Test 7.

### Objection 6: `days` Upper Bound & Strict Input Validation
- **Finding**: Upheld. Unbounded `days` creates an unmitigated denial-of-service vector where allocations like `days = 1e9` crash the Node process with an out-of-memory error. Silently returning `[]` for non-integer inputs hides caller integration bugs.
- **Resolution**: Adopted.
  1. Exported named constant `MAX_DAILY_USAGE_DAYS = 366` from `src/usage.js`.
  2. Enforced strict validation:
     - If `typeof days !== 'number' || !Number.isInteger(days)`, reject with `TypeError('days must be an integer')`.
     - If `days < 1 || days > MAX_DAILY_USAGE_DAYS`, reject with `RangeError('days must be between 1 and 366')`.
  3. Updated FR-2.1 and Test 7.

### Objection 7: Unverifiable Telemetry & Phantom Dependencies
- **Finding**: Upheld. `package.json:1-6` contains zero external dependencies. Specifying OpenTelemetry spans and multi-nines availability SLOs without an injected tracer or monitoring infrastructure violates Constitution Law 4 (Verifiable Telemetry) and Checklist Point 3 (Supply Chain Hygiene).
- **Resolution**: Adopted.
  1. Removed speculative OpenTelemetry span and SLO claims from this in-process library PRD.
  2. Documented under Observability & Operability that telemetry instrumentation, distributed tracing, and production SLO tracking belong to the HTTP gateway / application server that invokes `dailyUsage`, while this library maintains zero external dependencies.

### Objection 8: Unmeasurable NFRs & Test Alignments
- **Finding**: Upheld. Latency percentiles cannot be verified without a standardized benchmark harness; WCAG 2.2 AA applies to user interfaces, not in-memory backend functions; and multi-tenant isolation lacked an automated test in the plan.
- **Resolution**: Adopted.
  1. Downgraded NFR-1 to an algorithmic complexity bound: $O(D + R + E)$ time and $O(D)$ memory. Added Test 9 to `test/usage.test.js`, executing a deterministic synchronous performance benchmark (10,000 raw events and 366 rollups processed under 50ms via `performance.now()`).
  2. Added Test 8 to `test/usage.test.js` verifying strict multi-tenant isolation (events and rollups from account `a2` are never leaked into `a1` results).
  3. Marked WCAG 2.2 AA under NFR-4 as `N/A: Backend library returning raw data; UI rendering is explicitly out of scope`. Replaced generic prototype pollution claims with strict type validation.

### Objection 9: Exact Test Inputs and ADR Artifact Path
- **Finding**: Upheld. Tests in Draft v1 lacked deterministic timestamps (`now`) and exact expected return arrays. Furthermore, S-03 §4 mandates that Architecture Decision Records reside in `/docs/adrs/`.
- **Resolution**: Adopted.
  1. Every test in the Test Plan now defines exact inputs (`store`, `accountId`, `days`, `now`) and exact expected return arrays down to individual units.
  2. Formally designated `docs/adrs/0001-daily-usage-storage-federation.md` as an explicit deliverable file, included its complete text within the PRD, and aligned with S-03 §4.

---