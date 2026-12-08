# Response to Objections

### Objection 1: Draft Test 19 Hangs Under Default `t.mock.timers`
**Verdict**: Adopted.
**Evidence & Action**: Verified against Node.js v26.10.0 runtime behavior. Calling `t.mock.timers.enable()` with defaults intercepts `setImmediate`, which prevents asynchronous ticks scheduled via `setImmediate(() => t.mock.timers.tick(...))` from executing and causes `node --test` to hang until hitting the 2000ms test cancellation timeout. Test 22 (formerly test 19) in `test/renewals.test.js` has been explicitly updated to use `t.mock.timers.enable({ apis: ['setTimeout'] })`, leaving `setImmediate` unmocked. In addition, NFR-2 has been updated with a strict rule mandating that all tests using `t.mock.timers` MUST explicitly restrict mock APIs to `apis: ['setTimeout']` (or explicitly name target timer APIs) so that asynchronous advancement hooks remain unmocked and deterministic.

### Objection 2: Conflicting and Made-Up Timing Claims
**Verdict**: Adopted.
**Evidence & Action**: Adhering to Constitution Invariant 4 (Verifiable Telemetry) and evidence-based reporting standards, all unsupported references claiming test suite execution in "< 15 ms" have been deleted from the Executive Summary and deliberation records. The empirical baseline measured at commit `8d8d50d` on Node v26.10.0 is 42.6 ms (`npm test` `ℹ duration_ms 42.645125`). The PRD standardizes on exactly one test speed gate across Success Metrics, NFR-2, Section 7, and Section 9: total suite execution time MUST remain $\le 150\text{ ms}$ as measured by `duration_ms` under `npm test`.

### Objection 3: Overstated Gateway Deduplication Conflicting with Ruling R2
**Verdict**: Adopted.
**Evidence & Action**: Reworded ADR-001 Consequences, Executive Summary ROI item 2, and all related sections. The revised text removes claims that code on our side eliminates double charges, and explicitly adopts the formulation prescribed by Chief Architect Ruling R2: "reuses one `Idempotency-Key` per invocation; avoiding a second charge depends on the unverified gateway dedup claim (UC-01)".

### Objection 4: Injected Hook Failure Specification & Latency Bounds
**Verdict**: Adopted in full across parts (a), (b), (c), and (d).
**Evidence & Action**:
- **(a) `onRetry` Timing**: FR-6 now explicitly specifies that `options.onRetry` is invoked synchronously without awaiting (`p = onRetry(...)`), and any returned promise has `.catch(() => {})` attached. Telemetry hook execution cannot block the retry loop or violate the $4T_{\text{transport}} + 700\text{ ms}$ latency budget.
- **(b) Async `onRetry` Rejection Test**: Added test 16 (`onRetry async rejection is suppressed and retry proceeds`) where `onRetry: async () => { throw new Error('async telemetry failure'); }`, proving that async rejections are caught and swallowed without unhandled promise rejections.
- **(c) Pre-Flight Hook Validation & Throwing `sleep`**: FR-1 now mandates pre-flight validation of all injected hooks: if supplied, `options.sleep`, `options.random`, and `options.onRetry` must satisfy `typeof hook === 'function'`, rejecting with `TypeError` and zero transport dispatches (`t.calls.length === 0`) if invalid. Added test 5 (`rejects invalid hook options before calling gateway`). FR-2.3 and test 17 have been updated to cover `sleep` functions that throw synchronously as well as those that reject, attaching `err.idempotencyKey = idempotencyKey` and rethrowing the preceding `GatewayTimeoutError`.
- **(d) Out-of-Range `random` Clamping**: FR-2.1 now mandates mathematical clamping: `delayMs` is clamped to the closed interval $[0, \text{baseDelay} - 1]$ (handling negative, NaN, and $\ge 1.0$ returns). Added test 19 (`clamps out-of-range random values to valid backoff bounds`) verifying that `random: () => 5` clamps to 99ms (for base 100ms) and `random: () => -1` clamps to 0ms.

### Objection 5: Unverified Claim Regarding Checkout Caller Context
**Verdict**: Adopted.
**Evidence & Action**: `src/billing.js:5` states that `chargeCustomer` is "Called from the checkout handler", but no checkout handler or HTTP server route exists in this repository. Added **UC-05** to the Unverified Claims table in the PRD, added a corresponding operational risk row to the Risks & Mitigations table in the Product Brief, and documented caller integration requirements in `docs/gateway.md` and ADR-001 recommending that upstream callers configure request timeouts $\ge 4T_{\text{transport}} + 700\text{ ms}$ and pass a stable per-order `options.idempotencyKey`.

### Objection 6: Underspecified Test Scripts
**Verdict**: Adopted.
**Evidence & Action**:
- Test 18 (formerly 16): Explicitly specifies `fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])` and `sleep: (ms) => { delays.push(ms); return Promise.resolve(); }`.
- Test 8 (formerly 7): Explicitly specifies injecting `sleep: () => Promise.resolve()` to satisfy NFR-2 zero-delay requirements.
- Test 20 (formerly 17): Explicitly injects `random: () => 0.999`, fixing the calculated delay to $\lfloor 0.999 \times 100 \rfloor = 99\text{ ms}$, and asserts that the retry dispatch occurs after `t.mock.timers.tick(99)`.

### Objection 7: Unpinned Node.js Runtime Toolchain Claim
**Verdict**: Adopted.
**Evidence & Action**: Changed baseline runtime toolchain specification in PRD §1 from "Node.js v20+" to "verified on Node v26.10.0 using Node.js native test runner (`node --test test/*.test.js`), npm package manager. Zero runtime external dependencies (`package.json:1-6`)." Dropped the unpinned v20+ claim, preserving the clean zero-modification status of `package.json`.