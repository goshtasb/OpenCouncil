# Response to Objections

The Council Lead has reviewed the Chief Engineer's technical verdict (`SHIP WITH CHANGES`, 9 open objections) and the Chief Architect's binding rulings (**R1** and **R2**). All nine objections are adopted in full, grounded in codebase citations and empirical test executions in the clean worktree (`8d8d50d`).

### Objection 1: External Gateway Deduplication & Scope of Test Verification (Ruling R2)
- **Verdict**: **Adopted in full** per Binding Chief Architect Ruling **R2**.
- **Deliberation & Code Facts**:
  - The Chief Engineer is correct: no test in this repository can verify or guarantee the gateway's external deduplication SLA stated at `docs/gateway.md:16-18`. Asserting deduplication against an in-repo mock only verifies mock logic, not production gateway behavior.
  - Per Ruling R2, `chargeCustomer` may ship automatic retries that pin and reuse one idempotency key across all attempts for an invocation. However, the specification cannot claim that double-charging is structurally impossible; it must explicitly state that the "no second charge" safety guarantee depends strictly on the external, unverified claim at `docs/gateway.md:16-18`.
- **Changes Applied**:
  - Rewrote **UC-01** to state that "no second charge" depends on the unverified deduplication claim at `docs/gateway.md:16-18`. The in-repo verification gate is restricted to proving our side of the contract: asserting that the identical `Idempotency-Key` header value is forwarded across all dispatches in `t.calls`.
  - Replaced the former "UC-01 Boundary Test (Test 12)" with `'preserves caller-supplied idempotency key across retries'` and `'generates single UUID v4 and preserves it across retries when key omitted'`, both of which assert key forwarding without asserting gateway-side deduplication.
  - Recorded in **ADR-001 Consequences** under *Residual Risk* that retry safety rests on the unverified deduplication claim in `docs/gateway.md:16-18`. Confirmed that no out-of-scope named owner or gateway confirmation gate is required per Ruling R2.
  - Updated the **Risks & Mitigations** table and Product Brief accordingly.

### Objection 2: Unhandled Exceptions in Injected Dependencies (`onRetry` and `sleep`)
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - In Draft v2, if an injected `onRetry` callback threw an error on attempt 2 (after attempt 1 encountered a `GatewayTimeoutError`), the error would bubble up as an unhandled exception (e.g., `TypeError`), aborting the retry loop and masking the indeterminate charge state created by attempt 1 (`docs/gateway.md:15-16`). This violated Constitution §2 (fail closed) and Constitution §4 (telemetry must not corrupt execution).
  - Similarly, if `options.sleep` rejected, the rejection reason would overwrite the actual payment failure reason.
- **Changes Applied**:
  - Updated **FR-6**: `chargeCustomer` MUST catch and suppress any synchronous exception or promise rejection thrown by `options.onRetry`, allowing the scheduled retry to proceed unimpeded. Added test `'onRetry exception is suppressed and retry proceeds'` verifying that with `['timeout', 'ok']` and a throwing `onRetry`, the charge resolves after two transport calls (`t.calls.length === 2`).
  - Updated **FR-2**: If `options.sleep(delayMs)` rejects, `chargeCustomer` MUST catch the rejection, terminate the retry loop, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError`, and immediately rethrow that `GatewayTimeoutError`. Added test `'rethrows preceding GatewayTimeoutError if sleep rejects'` verifying rejection with `GatewayTimeoutError`, `t.calls.length === 1`, and `err.idempotencyKey` set.

### Objection 3: Untested Backoff Schedule, Unseeded Randomness, Default Sleep, and NFR-1 Bound
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - Testing only `delayMs >= 0` allowed a broken zero-delay backoff to pass silently. Furthermore, without dependency-injecting the random number generator, full-jitter backoff violated the engineering persona standard for deterministic testing.
  - While unit tests injected an instant resolver for `sleep`, the production default path (`setTimeout`) was never executed in tests, leaving default timer behavior unverified.
- **Changes Applied**:
  - Added injectable `options.random` parameter to `chargeCustomer`, defaulting to `Math.random`.
  - Specified the exact backoff formula in **FR-2**: `delayMs = Math.floor(random() * (100 * Math.pow(2, attempt - 1)))` where `attempt` is the 1-based retry index (1, 2, 3), yielding base delays of 100ms, 200ms, and 400ms.
  - Added test `'calculates exponential backoff with jitter and respects 700ms bound'` verifying that with `random: () => 0.999`, delays recorded are exactly `[99, 199, 399]` (summing to $697\text{ ms} \le 700\text{ ms}$), and with `random: () => 0`, delays are `[0, 0, 0]`.
  - Added test `'executes default sleep with mock timers without wall-clock delay'` that leaves `options.sleep` undefined and uses Node.js `t.mock.timers.enable({ apis: ['setTimeout'] })` with `setImmediate(() => t.mock.timers.tick(100))` to exercise the real `setTimeout` promise path with zero wall-clock delay.

### Objection 4: Unemitted Production Observability & Missing Caller Reconciliation Key
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - `src/renewals.js:14` calls `chargeCustomer` with 3 arguments, `onRetry` defaults to a no-op, and `src/renewals.js:18` logs only `err.name`. The repository contains no APM, metrics exporter, or log aggregation pipeline. Calling scripted recovery in unit tests a "Production North Star Metric" violated Constitution §4.
  - Furthermore, claiming callers can reconcile after exhaustion was impossible when `chargeCustomer` generated the key internally via `randomUUID()`, because callers had no visibility into that generated key.
- **Changes Applied**:
  - Relabeled the metric in **Success Metrics** from "North Star" to "Test Verification Gate (Reproduction & Fix Gate)", clearly stating that it measures test-suite verification rather than live production telemetry.
  - Stated explicitly in **Section 11 (Observability & Operability)** and the Product Brief that this change provides extensible runtime hooks (`options.onRetry`, `err.idempotencyKey`), but ships no active production telemetry sink or log-shipping pipeline in this scope.
  - Enhanced **FR-4** and **FR-1**: When `chargeCustomer` rethrows `GatewayTimeoutError` on exhaustion or sleep abort, it attaches `err.idempotencyKey = idempotencyKey` as an additive, non-breaking property (Constitution §7). Callers catching the error can inspect `err.idempotencyKey` for downstream reconciliation. Added verification in test `'fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey'`.

### Objection 5: Renewal Pipeline Timeout Recovery & Batch Latency Impact
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - In `test/renewals.test.js:15`, the script was `['ok', 'decline']`, meaning the renewal runner was never tested against a timeout. In production, `renewDue` executes a sequential `for` loop over all due subscriptions (`src/renewals.js:11`). Retrying up to 3 times per customer means that transient timeouts increase per-subscription execution time by up to $4 \times T_{\text{transport}} + 700\text{ ms}$.
- **Changes Applied**:
  - Added a dedicated renewal test in `test/renewals.test.js`: `'recovers from a transient timeout during renewal under mock timers'` using script `['timeout', 'ok']` under `mock.timers`, proving that `renewDue` recovers cleanly from a transient gateway timeout, updating `currentPeriodEnd` and recording `ok: true` across 2 calls.
  - Quantified the worst-case batch latency impact in **User Journey 2**, **Section 4 (NFR-1)**, and **Section 11**: For $M$ due subscriptions that time out, total batch run duration increases by up to $M \times (4 \times T_{\text{transport}} + 700\text{ ms})$.

### Objection 6: Synchronous Throw vs. Asynchronous Promise Rejection
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - `chargeCustomer` is an `async` function (`src/billing.js:7`). Throwing inside an `async` function returns a rejected Promise rather than throwing synchronously on the caller's call stack. The test suite uses `await assert.rejects(...)`.
- **Changes Applied**:
  - In **FR-1.1**, **FR-1.2**, and throughout the PRD, replaced "MUST throw … synchronously" with "MUST reject with `RangeError(...)` / `TypeError(...)` before any `gateway.charge` call (`t.calls.length === 0`)".

### Objection 7: R1 Test Coverage & Non-Timeout Status Codes
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - Ruling **R1** requires proving that `chargeCustomer` rethrows a non-timeout error on a retried key with "that same error". Testing only generic `GatewayError` on attempt 1 did not prove fail-fast behavior on a retried request or verify status codes 409 or 500.
- **Changes Applied**:
  - Updated `test/fake-transport.js` additively to support both `'error500'` (HTTP 500) and `'error409'` (HTTP 409 Conflict).
  - Updated test `'does not retry on generic gateway error (HTTP 500)'` to assert `err.status === 500` and `!(err instanceof GatewayTimeoutError)`.
  - Added dedicated test `'fails fast on non-timeout error (HTTP 409) following a retry (Ruling R1)'` using script `['timeout', 'error409', 'ok']`, verifying that `chargeCustomer` rejects with `GatewayError`, `err.status === 409`, `!(err instanceof GatewayTimeoutError)`, and halts immediately after `t.calls.length === 2` in strict compliance with Ruling R1.

### Objection 8: Complete and Exact Test Inventory
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - The previous test count was ambiguous due to renamed baseline tests and uncounted objection tests.
- **Changes Applied**:
  - Formally inventoried all 19 tests in the final suite across `test/billing.test.js` and `test/renewals.test.js`, marking each as `[KEPT]`, `[MODIFIED]`, or `[NEW]`:
    - **Baseline tests**: 4 total (2 kept: `'charges the customer'`, `'records each renewal'`; 2 modified: `'rejects a bad amount'`, `'a decline surfaces as CardDeclinedError'`).
    - **New tests**: 15 total (14 in `test/billing.test.js`, 1 in `test/renewals.test.js`).
    - **Final test suite gate**: Exactly **19 passing tests** verified to pass cleanly in $< 15\text{ ms}$ under Node.js native test runner.

### Objection 9: Relaxation of NFR-3 & Elimination of Untestable Clause
- **Verdict**: **Adopted in full**.
- **Deliberation & Code Facts**:
  - NFR-3 stated that only error names could be emitted, which contradicted FR-6 passing `{ attempt, error, delayMs }`. In `src/errors.js:7`, `GatewayTimeoutError` contains only a static string (`'gateway timed out'`) and numeric status 504, carrying zero PII.
  - The phrase "prototype-polluted string keys" was untestable because `typeof options.idempotencyKey === 'string'` already excludes objects.
- **Changes Applied**:
  - Relaxed **NFR-3** to permit passing the authentic `error` instance in `onRetry`, noting that `GatewayTimeoutError` carries zero PII, cardholder data, or dynamic parameters.
  - Deleted the untestable prototype-pollution clause from NFR-3.