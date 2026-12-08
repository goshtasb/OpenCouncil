# Response to Objections

The Council Lead has reviewed the Chief Engineer's evaluation of Draft v3 and conducted verification against the codebase and runtime environment (`v26.10.0`). All four objections are adopted in full, with corresponding updates integrated into Draft v4 below.

### 1. Test 10 and Renewals Test Determinism, Explicit Ordering, and Engine Floor
- **Findings & Concurrence**: The Chief Engineer's in-memory probe on Node `v26.10.0` correctly demonstrates two critical timing issues in the v3 specification:
  1. Calling `t.mock.timers.enable()` without arguments mocks `setImmediate`, which prevents flushing asynchronous microtasks/macrotasks and causes `tick()` calls to run before `setTimeout` is registered, hanging the test.
  2. Executing `renewDue` against `['timeout', 'ok']` with unmocked timers invokes real `setTimeout` with a randomized delay of 0–99ms, directly violating the "zero real-time sleeps" determinism standard (02 Coding Practices §6, 12-point standard #4).
  3. The `enable({ apis: [...] })` options object syntax was introduced in Node.js `v20.11.0` / `v21.2.0`; setting the engine floor to `v20.4.0` in `package.json` created an invalid toolchain contract.
- **Adopted Changes**:
  - Updated `package.json` engine constraint from `>=20.4.0` to `"engines": { "node": ">=20.11.0" }`. Verified runtime is Node `v26.10.0`.
  - Configured mock timers explicitly for both Test 10 and the renewals timeout recovery test: `t.mock.timers.enable({ apis: ['setTimeout'] })`.
  - Defined explicit event-loop driving sequence in the Test Plan for both tests: (a) initiate charge or renewal promise, (b) yield to the macrotask queue via `await new Promise(r => setImmediate(r))` (safe because `setImmediate` is unmocked), (c) advance the timer via `t.mock.timers.tick(100)` (covering the 0–99ms attempt 1 backoff), and (d) await the resolved promise.

### 2. Validation of Injected Options (`sleep`, `random`, `log`) and Guarded Telemetry Logging
- **Findings & Concurrence**: Per Constitution Rule 2 ("Guards Wrap Outcomes, Not Entry Points") and 02 Coding Practices §5 ("Error Handling"), all inputs and injected dependencies must be validated at the trust boundary prior to any I/O or transport dispatch to fail closed safely with zero network requests. Passing a non-function `sleep`, `random`, or `log` must not fail midway through retries after a charge may have already been processed upstream. Furthermore, telemetry emission must be strictly decoupled from payment execution so that a throwing `options.log` sink cannot abort retries, change retry behavior, or mask the billing result.
- **Adopted Changes**:
  - Updated **FR-5** and **Test 7**: If provided (i.e. not `undefined`), `options.sleep`, `options.random`, and `options.log` MUST each be of type `'function'`, otherwise `chargeCustomer` immediately throws `TypeError('options.<field> must be a function')` prior to any gateway calls.
  - Updated **FR-6**: Added an architectural requirement that invocations of `options.log` MUST be wrapped in a fail-safe execution guard (e.g. `try { log(event); } catch (_) {}`). Telemetry emission errors are caught and swallowed, ensuring that a throwing logger never aborts retries, alters retry flow, or surfaces an exception to the caller.
  - Added **Test 11** to the Test Plan and Traceability Matrix to verify that a throwing `options.log` during `['timeout', 'ok']` allows the charge to succeed after 2 calls.

### 3. Preservation of Published Contract for `customer.id`
- **Findings & Concurrence**: Per Constitution Rule 7 ("Contracts Are Versioned and Backward Compatible") and S-01 Architecture §2.3 ("Public API via index.ts / module.exports"), published contracts must not tighten input types without notice or deprecation. Existing `src/billing.js:9` passes `customer.id` through to `gateway.charge` without type validation. Introducing a new strict non-empty string check would reject callers passing numeric IDs (e.g. `{ id: 123 }`) that execute today, violating the commitment to 100% backward compatibility for existing 3-argument callers.
- **Adopted Changes**:
  - Adopted the Chief Engineer's recommended change: dropped the `customer.id` type check from FR-5 and Test 7.
  - Preserved existing contract behavior: `customer.id` is accessed directly as `customer.id` on entry, which naturally throws `TypeError` if `customer` is `null` or `undefined` (matching baseline behavior), while allowing any id payload accepted by the gateway transport.
  - Updated FR-5, Test 7, Traceability Matrix, and Standards & Compliance Point 10.

### 4. Reconciliation of Latency Calculations in Risks Table
- **Findings & Concurrence**: In Draft v3, the "Sequential Renewal Loop Latency Inflation during Outage" row stated that each subscription adds "up to 3×T + 700ms" while the batch "expands by N × (4×T + 700ms)". Baseline single-attempt latency is $1 \times T_{\text{transport}}$. With retries, a failing subscription takes up to $4 \times T_{\text{transport}} + 700\text{ms}$ total. The incremental delay added above baseline is $3 \times T_{\text{transport}} + 700\text{ms}$ per subscription.
- **Adopted Changes**:
  - Corrected the wording in the Risks table to: "batch latency increases by up to $N \times (3 \times T_{\text{transport}} + 700\text{ms})$; worst-case total per subscription is $4 \times T_{\text{transport}} + 700\text{ms}$."