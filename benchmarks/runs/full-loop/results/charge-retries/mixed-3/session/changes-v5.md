# Response to Objections

### Item 1: Async Logger Promise Rejections Break Telemetry Isolation
- **Chief Engineer Objection**: FR-6 only required a synchronous `try { log(event); } catch (_) {}` wrapper around `options.log`. If an injected logger is an `async` function or returns a promise that rejects, the error escapes the `try/catch` block as an unhandled promise rejection. In Node.js (with default `--unhandled-rejections=throw`), this crashes the runtime process during checkout or causes test runners to fail the test suite, directly violating the guarantee that telemetry failures never disrupt billing outcomes (Constitution Rule 4, 02 Coding Practices §5).
- **Council Lead Verdict & Changes Adopted**:
  - **Adopted**. Empirical probe confirmed: `try { (async () => { throw new Error('x') })(); } catch {}` fails to capture asynchronous rejection, creating an unhandled rejection event.
  - **FR-6 Updated**: Specified that invocations of `options.log` MUST be wrapped in a fail-safe telemetry guard that handles both synchronous throws and returned thenables:
    ```javascript
    try {
      const res = log(event);
      if (res && typeof res.then === 'function') {
        res.then(undefined, () => {});
      }
    } catch (_) {}
    ```
  - **Risks Table Updated**: Row "Telemetry Failure Halting Payment" updated to explicitly document that both synchronous throws and asynchronous promise rejections from `options.log` are swallowed safely.
  - **Implementation Deliverables Updated**: Updated `src/billing.js` deliverable specification to mandate async-safe telemetry execution.
  - **Test Plan & Traceability Updated**: Split Test 11 into Test 11a (`Logger Sync Error Isolation`) and Test 11b (`Logger Async Rejection Isolation`), testing `log = async () => { throw new Error('logger failure'); }`, verifying charge success, 2 transport calls, and zero unhandled rejections. Added corresponding row to the Traceability Matrix for `FR-6 (Isolation, async)`.

---

### Item 2: Test 10 and Renewals Timer Tests Must Pin Dynamic Timer Lookup
- **Chief Engineer Objection**: Deliverable 2 stated defaults are "`setTimeout`". If the implementation binds or captures `setTimeout` statically at module initialization (e.g. `const { setTimeout } = globalThis`), `t.mock.timers.enable({ apis: ['setTimeout'] })` enabled during tests will fail to intercept the timer. Consequently, the test would silently wait in real wall-clock time and pass anyway, masking a failure to mock timers and violating NFR-1 and 02 Coding Practices §6.
- **Council Lead Verdict & Changes Adopted**:
  - **Adopted**. Empirical probe confirmed: capturing `setTimeout` at module load causes `t.mock.timers.tick(...)` to have no effect; real time elapses while the test runner waits. Dynamic resolution at call time (`new Promise(r => setTimeout(r, ms))`) correctly intercepts mocked timers.
  - **FR-6 & Implementation Deliverables Updated**: Mandated that the default `sleep` implementation MUST resolve `setTimeout` dynamically at invocation time from the global environment (e.g. `(ms) => new Promise(resolve => setTimeout(resolve, ms))`), never binding or caching a static reference at module evaluation time.
  - **Test 10 & Renewals Suite Tests Updated**: Updated both Test 10 and the renewals timer test to track settlement deterministically:
    - Attach a completion tracker: `let settled = false; const p = chargeCustomer(...).then(res => { settled = true; return res; });`
    - Yield to macrotask queue via `await new Promise(r => setImmediate(r))` to allow transport rejection and timer registration.
    - Assert `settled === false` (proving execution is paused waiting on the timer).
    - Advance mocked clock: `t.mock.timers.tick(100)`.
    - Yield to macrotask queue via `await new Promise(r => setImmediate(r))`.
    - Assert `settled === true` (proving the charge settled immediately upon timer advancement without relying on wall-clock elapsed time).
    - Await `p` and verify return values and transport call counts.

---

### Item 3: Clamping Delay Calculations and Handling Non-Finite `random()` Returns
- **Chief Engineer Objection**: Key Assumption 3 and Point 11 state that the latency ceiling across 3 retries is mathematically bounded by 700ms ($100\text{ms} + 200\text{ms} + 400\text{ms}$). However, FR-5 only checked that `options.random` is a function. If an injected `random` returns values outside $[0, 1)$ (such as `5` or `-1`) or non-finite values (`NaN`), the delay could exceed the attempt cap, be negative, or result in `delayMs: NaN` in telemetry while Node executes `setTimeout(..., NaN)` at ~1ms, creating a discrepancy between logged telemetry and actual runtime execution (Constitution Rule 4).
- **Council Lead Verdict & Changes Adopted**:
  - **Adopted**. The 700ms ceiling must be an enforced structural guarantee rather than an assumption conditional on caller behavior.
  - **FR-6 Updated**: Specified the exact mathematical clamping and fallback formula:
    $$\text{cap} = \min(1000, 100 \times 2^{\text{attempt}-1})$$
    $$\text{rawDelay} = \lfloor \text{random}() \times \text{cap} \rfloor$$
    $$\text{delayMs} = \text{Number.isFinite}(\text{rawDelay}) \mathrel{?} \min(\text{cap}, \max(0, \text{rawDelay})) : 0$$
    Both the duration passed to `sleep(delayMs)` and the value emitted in `billing_charge_retry` telemetry MUST use this exact clamped integer value in $[0, \text{cap}]$.
  - **Key Assumption 3, Point 11, and Risks Table Updated**: Formally documented that the 700ms ceiling is enforced by structural clamping.
  - **Test Plan & Traceability Updated**: Added Test 12 (`Jitter Clamping and Non-Finite Random Handling`) covering `random = () => 5` (clamped to 100ms at attempt 1), `random = () => -1` (clamped to 0ms), and `random = () => NaN` (evaluates to 0ms) in both `sleep` duration and telemetry payloads. Added corresponding row to the Traceability Matrix for `FR-6 (Clamping)`.