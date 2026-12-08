# Response to Objections

### Objection 1: FR-2.4 accepts `now` values that break FR-4 and NFR-4
- **Verdict**: ADOPTED.
- **Analysis & Codebase Evidence**: The Chief Engineer's verification is incontrovertible. Passing unconstrained finite numbers such as `now = 1e20` causes `localDay` (`src/time.js:12`) to throw an unhandled `RangeError: Invalid time value` from `Intl.DateTimeFormat.prototype.format`, directly violating FR-2.4's contract. Furthermore, passing timestamps representing two-digit years (e.g. 68 AD yielding `'68-06-15'`) causes `Date.UTC(68, 5, 15)` in FR-4.3 to evaluate two-digit years as twentieth-century years (1968), corrupting the calendar timeseries, while BCE timestamps produce negative year strings violating ISO 8601 (NFR-4).
- **Specification Changes**:
  1. Updated **FR-2.4** to mandate a two-tier validation check:
     - Non-number and non-finite values (`typeof now !== 'number' || !Number.isFinite(now)`, including `NaN`, `±Infinity`, strings, and `Date` objects) MUST reject with `TypeError('now must be a finite timestamp in ms')`.
     - Out-of-bounds timestamps (`now < 0 || now > Date.UTC(9999, 11, 30)`, where `Date.UTC(9999, 11, 30) = 253402214400000`) MUST reject with `RangeError('now must be between 0 and 253402214400000')`.
     - This establishes an immutable lower bound of epoch (`1970-01-01T00:00:00Z`), ensuring that with maximum lookback of $D \le 366$ days, every generated calendar year is guaranteed to be a 4-digit Gregorian year (1969–9999).
  2. Updated **Observability & Operability (Error Taxonomy)** and **S-02 §5** to explicitly classify out-of-bounds `now` under `RangeError`.
  3. Updated **ADR-001 §Decision (Point 6)** to capture this exact validation invariant.
  4. Expanded **Test 7** to assert rejections for `now = -1`, `now = 1e20`, and `now = 8.64e15` against `RangeError`.

### Objection 2: Test 6b leaves out `metric` and `accountId`, causing silent drop under Ruling R2
- **Verdict**: ADOPTED.
- **Analysis & Codebase Evidence**: The Chief Engineer is entirely correct. `BILLABLE_METRICS.has(undefined) === false` (`src/billing.js:7,30`). Without `metric: 'api_calls'`, FR-6.1 drops all four events, yielding `units: 0` instead of the expected `10`. Furthermore, `store.usageEvents` explicitly filters on `u.accountId === accountId` (`src/store.js:18`). Omitting `accountId` causes `usageEvents` to return an empty array regardless of timestamps.
- **Specification Changes**:
  1. Updated **Test 6b** specification: explicitly specified `accountId: 'a1'` and `metric: 'api_calls'` for all four test events.
  2. Explicitly specified the store setup with `{ id: 'a1', timezone: 'Asia/Kolkata' }`.
  3. Verified the arithmetic: Event 2 (7 units at `2026-01-04T18:30:00Z`) and Event 3 (3 units at `2026-01-05T18:29:59Z`) strictly sum to 10 units, while boundary events 1 and 4 fall into Jan 4 and Jan 6 IST respectively and are excluded.

### Objection 3: Test 10's microtask synchronization mechanism is undefined
- **Verdict**: ADOPTED.
- **Analysis & Codebase Evidence**: Relying on vague instructions like "allow microtasks to execute" is non-deterministic and implementation-dependent. Because `dailyUsage` must first `await store.getAccount` (FR-3.1) before executing `Promise.all([store.usageRollups, store.usageEvents])`, an explicit event-loop turn is required to let all microtasks settle without using non-deterministic `setTimeout` timers.
- **Specification Changes**:
  1. Updated **Test 10** execution instructions to explicitly prescribe `await new Promise(setImmediate)` immediately following the invocation of `dailyUsage(store, 'a1', 1, now)` and prior to inspecting the store spy call states.
  2. Documented that crossing the event-loop boundary via `setImmediate` drains all pending microtask queues deterministically, guaranteeing that `store.getAccount` resolves and both `store.usageRollups` and `store.usageEvents` are entered concurrently before either deferred promise is resolved.