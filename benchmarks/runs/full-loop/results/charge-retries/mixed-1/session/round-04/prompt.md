# Council Round 4 of at most 10 — Session 20261116190409-charge-retries

## Task (from the Operator)
Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.


## Draft v4 from the Council Lead
# Product Brief

## Problem Statement & Impact

During peak transaction windows, the payment gateway experiences elevated server load and latency spikes. Because the transport layer enforces a strict response timeout, checkout requests initiated via `chargeCustomer` fail prematurely with a `GatewayTimeoutError` when the gateway does not respond in time (`src/gateway.js:22-23`). In the baseline codebase (`src/billing.js:7-10` at commit `8d8d50d`), `chargeCustomer` executes exactly one attempt and immediately surfaces transport timeouts to the caller.

The resulting customer and operational impacts are:
1. **Checkout Abandonment & Friction**: End users experiencing a transient timeout receive an unhandled checkout error and must manually retry payment. Many abandon their cart, causing lost sales.
2. **Double-Charge Risk on Manual Retries**: As documented in `docs/gateway.md:15-18`, a timeout merely indicates the absence of a timely response; the gateway may have already created the charge. When a customer or upstream checkout caller triggers a second checkout manually, a fresh idempotency key is generated (`src/gateway.js:15-17`), creating a distinct, duplicate debit against the cardholder's account.
3. **Indeterminate Terminal State**: When all attempts are exhausted, the true charge state at the gateway remains unknown (`docs/gateway.md:15-16`). Re-attempting checkout with a new key carries an inherent double-charge risk unless caller-level reconciliation is performed.
4. **Subscription Renewal Degradation**: The subscription renewal engine `renewDue` (`src/renewals.js:14`) relies directly on `chargeCustomer`. A transient timeout causes a subscription renewal to fail for that billing cycle (`src/renewals.js:19`), delaying cash collection and incrementing the 4-day dunning counter toward premature cancellation.

By implementing an automated, bounded retry policy in `chargeCustomer` that reuses one idempotency key across all attempts and uses jittered exponential backoff, transient gateway timeouts are resolved transparently without customer intervention, while pinning identical idempotency keys on our side across all retry attempts.

## Solution & Scope

### In Scope
- **Bounded Retries with Backoff in `chargeCustomer`**: Automatically retry `gateway.charge` up to three (3) times upon encountering `GatewayTimeoutError` (maximum of 4 total dispatches: 1 initial attempt + up to 3 retries). Implement an exponential backoff schedule with full jitter and bounded clamping (base delays: 100ms, 200ms, 400ms; calculated as $\min(\max(0, \lfloor \text{random}() \times (100 \times 2^{\text{attempt}-1}) \rfloor), \text{baseDelay} - 1)$).
- **Injectable Sleep and Random Dependencies**: Allow injection of `sleep` and `random` via an options object (`options.sleep`, `options.random`). `sleep` defaults to a `setTimeout`-backed promise, and `random` defaults to `Math.random`. In unit tests, injecting `sleep: () => Promise.resolve()` and seeded `random` functions enables 100% deterministic, millisecond-fast test runs.
- **Strict Idempotency Key Preservation & Validation**: Accept an optional `idempotencyKey` in `options`. If omitted or `undefined`, generate a UUID v4 via `randomUUID()` once per `chargeCustomer` invocation and reuse the identical key across all attempts. Validate pre-flight that any caller-supplied key is a non-empty string (`typeof === 'string' && trim().length > 0`), rejecting with `TypeError` before any gateway call.
- **Pre-Flight Hook Type Validation**: Validate pre-flight that if supplied, `options.sleep`, `options.random`, and `options.onRetry` are functions (`typeof === 'function'`), rejecting with `TypeError` before any gateway call (`t.calls.length === 0`).
- **Selective Retry Differentiation**: Catch and retry ONLY `err instanceof GatewayTimeoutError`. Terminal failures—specifically `CardDeclinedError` (`src/errors.js:9-11`), non-timeout `GatewayError` (`src/errors.js:3-5`), and input validation errors (`RangeError`, `TypeError`)—MUST fail fast on the attempt that produced them without retrying.
- **Terminal Exhaustion Handling & Key Exposure**: If all three retries fail with `GatewayTimeoutError`, `chargeCustomer` MUST attach `err.idempotencyKey = idempotencyKey` to the final `GatewayTimeoutError` and rethrow it, giving upstream callers the exact key needed for ledger reconciliation.
- **Fault-Tolerant Telemetry Hook**: Provide an optional `onRetry({ attempt, error, delayMs })` callback in `options`. `onRetry` is invoked synchronously without awaiting, and any synchronous error or promise rejection from `onRetry` MUST be caught and suppressed, ensuring telemetry bugs never delay execution or abort payment processing.
- **Sleep Rejection and Throw Handling**: If `options.sleep(delayMs)` throws synchronously or rejects, `chargeCustomer` MUST catch the exception, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError`, and immediately rethrow that `GatewayTimeoutError`.
- **Additive Test Helper Updates**: Update `test/fake-transport.js` additively to support `'error500'` (HTTP 500) and `'error409'` (HTTP 409 Conflict) outcomes for non-timeout gateway error verification.
- **Documentation Deliverables**: Update `docs/gateway.md` with retry, caller timeout, and idempotency specifications, update JSDoc in `src/billing.js:3-6`, and deliver `/docs/adrs/ADR-001-charge-timeout-retries.md`.

### Explicitly Out of Scope
- **Modifying `GatewayClient` Core Logic**: `src/gateway.js` contracts remain unmodified. `GatewayClient.charge` already accepts an optional `idempotencyKey` parameter (`src/gateway.js:15-17`).
- **Modifying Subscription Renewal Business Logic**: `src/renewals.js` remains untouched in this scope; it benefits transparently from the improved resilience of `chargeCustomer`. A stable per-period idempotency key (e.g., `${sub.id}-${sub.currentPeriodEnd}`) is recommended as a named follow-up.
- **Modifying Checkout Handler or Upstream Services**: No checkout handler or web server exists in this repository (`src/billing.js:5`, UC-05). Modifying external upstream services is out of scope.
- **Production Telemetry Pipeline**: No APM, log aggregation, or metrics exporting infrastructure is added to the repository in this scope. `chargeCustomer` provides the runtime hooks (`options.onRetry`, `err.idempotencyKey`), but shipping an external monitoring daemon is out of scope.
- **UI / Frontend Modifications**: Presentation layer handling in checkout web forms is decoupled and out of scope for this backend billing service.

## User Journeys & Jobs-to-be-Done

### User Journey 1: Checkout Customer During Peak Gateway Load
- **Job-to-be-Done**: When purchasing an item during high-traffic sales, the customer wants their payment to complete smoothly without seeing an error or being forced to click "Pay" repeatedly.
- **Current Flow**: Customer clicks "Pay" $\rightarrow$ gateway takes longer than transport timeout $\rightarrow$ request throws `GatewayTimeoutError` $\rightarrow$ checkout page shows an error $\rightarrow$ customer retries manually (generating a new key and risking double billing) or leaves.
- **Target Flow**: Customer clicks "Pay" $\rightarrow$ attempt 1 times out $\rightarrow$ `chargeCustomer` waits backoff duration and retries with the identical idempotency key $\rightarrow$ gateway returns the created charge $\rightarrow$ checkout succeeds seamlessly on the initial customer interaction.

### User Journey 2: Automated Subscription Renewal Runner
- **Job-to-be-Done**: When renewing daily due subscriptions, `renewDue` requires resilient execution so transient transport hiccups do not trigger unnecessary dunning workflows.
- **Current Flow**: Batch renewal script runs `renewDue` $\rightarrow$ gateway times out on customer $A$ on attempt 1 $\rightarrow$ renewal fails, logs `GatewayTimeoutError`, and leaves subscription pending until the next daily run.
- **Target Flow**: Batch renewal script runs `renewDue` $\rightarrow$ gateway times out on customer $A$ on attempt 1 $\rightarrow$ `chargeCustomer` retries with backoff and the same idempotency key $\rightarrow$ charge succeeds $\rightarrow$ subscription advances period smoothly without manual operator intervention.
- **Operational Latency Note**: Because `renewDue` processes subscriptions sequentially (`src/renewals.js:11`), a batch containing $M$ subscriptions encountering repeated timeouts will experience an increased execution duration of up to $M \times (4 \times T_{\text{transport}} + 700\text{ ms})$.

## Success Metrics

| Metric | Type | Baseline (`8d8d50d`) | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **Transient Timeout Recovery Gate** | Test Gate | 0% (fails on attempt 1) | **100%** of scripted transient timeouts resolved within $\le 3$ retries | Automated unit test assertion in `test/billing.test.js` with `fakeTransport(['timeout', 'ok'])`. |
| **Retry Idempotency Key Stability** | Guardrail | Not applicable (no retries) | **100% key reuse** on our side across all retry attempts | Unit test assertion in `test/billing.test.js`: all dispatches in `t.calls` share identical `Idempotency-Key` (avoiding second charge depends on UC-01). |
| **Declined Card Resubmission Count** | Guardrail | 0 resubmissions | **0 resubmissions** (`CardDeclinedError` never retried) | Unit test assertion in `test/billing.test.js`: `t.calls.length === 1` on decline. |
| **Pre-Flight Input Validation Gate** | Guardrail | Validates only `amountCents` | **0 transport calls** on invalid amount, key, or hooks | Unit test assertions in `test/billing.test.js`: `t.calls.length === 0` on `RangeError` / `TypeError`. |
| **Test Suite Execution Latency** | Operational | $42.6\text{ ms}$ (`npm test` on Node v26.10.0) | $\le 150\text{ ms}$ | Native Node test runner output `ℹ duration_ms` under `npm test`. |

*Note on Production Observability*: This change ships runtime hooks (`options.onRetry` and `err.idempotencyKey`), but ships no active production telemetry sink or log-shipping pipeline in this scope.

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Unverified Gateway Deduplication (Ruling R2, UC-01)** | **HIGH** | Medium | Per Chief Architect Ruling R2, the guarantee that retries do not create duplicate charges depends entirely on the unverified gateway claim at `docs/gateway.md:16-18`. Our implementation strictly pins and forwards the identical `Idempotency-Key` across all retries. The dependency is documented in ADR-001 under Residual Risk. |
| **Indeterminate State on Exhaustion (UC-03)** | **HIGH** | Low | When all 4 attempts time out, the gateway state is unknown (`docs/gateway.md:15-16`). `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` to the rethrown `GatewayTimeoutError` to fail closed. Upstream callers can inspect this property to reconcile against gateway records. |
| **Violating Card Scheme Rules on Declines (UC-02)** | **HIGH** | Medium | Strictly catch only `GatewayTimeoutError`. Never catch or retry `CardDeclinedError`. `docs/gateway.md:22-23` forbids resubmitting declines to protect merchant standing. |
| **Aggravating Gateway Overload** | **HIGH** | Medium | Introduce exponential backoff with full jitter (base delays: 100ms, 200ms, 400ms) and mathematical clamping to spread retry load, bounded by a maximum sum of 700ms. |
| **Same-Key In-Flight Collision (Ruling R1)** | **MEDIUM** | Low | Per Chief Architect Ruling R1, if a retried request collides with an in-flight request and the gateway returns an undocumented non-timeout error (e.g., HTTP 409 Conflict), `chargeCustomer` treats it as terminal, rethrowing immediately to fail closed per Constitution §2. |
| **Upstream Checkout Timeout Under-Budgeted (UC-05)** | **MEDIUM** | Medium | If an upstream caller enforces a request timeout shorter than $4T_{\text{transport}} + 700\text{ ms}$, the client may abort and prompt the user to retry while retries are in flight. Mitigated by documenting caller timeout requirements in `docs/gateway.md` and ADR-001, recommending callers set request timeouts $\ge 4T_{\text{transport}} + 700\text{ ms}$ and pass a stable per-order `options.idempotencyKey`. |
| **Injected Hook Failures (`onRetry` / `sleep` / `random`)** | **MEDIUM** | Low | Pre-flight validation enforces that supplied hooks are functions. `onRetry` is called synchronously without awaiting, and any error or promise rejection is suppressed. If `sleep` throws synchronously or rejects, `chargeCustomer` attaches `err.idempotencyKey` and rethrows the preceding `GatewayTimeoutError`. Out-of-range `random` values are clamped. |
| **Flaky or Slow Test Suites (Mock Timers)** | **MEDIUM** | High (if unmocked) | Inject `sleep` and `random` as dependencies. In mock-timer tests, explicitly declare `apis: ['setTimeout']` (leaving `setImmediate` unmocked), ensuring 100% deterministic, zero-latency execution. |

## Key Assumptions & Chief Architect Rulings

1. **Attempt Bound**: "Up to 3 retries" is defined in standard systems engineering terms as 1 initial attempt followed by up to 3 retry attempts upon timeout (maximum 4 total attempts before terminal failure).
2. **Idempotency Lifetime**: Per `docs/gateway.md:16-17`, the gateway caches idempotency keys for 24 hours. Repeating requests with the same key within this window returns the original charge.
3. **Ruling R1 (Chief Architect)**: A non-timeout `GatewayError` on a retried idempotency key, including an undocumented in-flight response such as HTTP 409, is terminal: `chargeCustomer` rethrows that error on the attempt that produced it and makes no further `gateway.charge` call, shipping under FR-5 with the timeout-only allowlist. Compliance: the FR-5 tests assert that a non-timeout `GatewayError` (HTTP 500 on attempt 1, or HTTP 409 on attempt 2 after a timeout) halts execution immediately with `t.calls.length === 1` and `t.calls.length === 2` respectively, rejecting with that same error.
4. **Ruling R2 (Chief Architect)**: `chargeCustomer` may ship automatic retries that reuse one idempotency key per call, and the PRD is compliant only when ADR-001 Consequences and the UC-01 row both state that "no second charge" depends on the unverified dedup claim at `docs/gateway.md:16-18`, the billing test asserts identical `Idempotency-Key` values across `t.calls` and does not assert gateway dedup, and no named-owner or gateway-confirmation step is a ship gate.
5. **Deterministic Execution**: In accordance with Constitution Invariant 5 and S-02 §2, no unmocked wall-clock delays are introduced into automated test execution. All mock-timer tests explicitly declare `apis: ['setTimeout']`.

---

# PRD

## 1. Verified Baseline & Deliverables

- **Repository**: `shop-billing`
- **Target Git Commit**: `8d8d50d54cb250c31d7b905ffcd16b5126ffa831` (clean working tree).
- **Runtime & Toolchain**: Verified on Node v26.10.0 using Node.js native test runner (`node --test test/*.test.js`), npm package manager. Zero runtime external dependencies (`package.json:1-6`).
- **Active Files Analyzed**:
  - `src/billing.js` (12 lines): Current implementation of `chargeCustomer`.
  - `src/gateway.js` (32 lines): `GatewayClient.charge` with `idempotencyKey = randomUUID()`.
  - `src/errors.js` (13 lines): `GatewayError`, `GatewayTimeoutError`, `CardDeclinedError`.
  - `src/renewals.js` (25 lines): `renewDue` consumer of `chargeCustomer`.
  - `docs/gateway.md` (23 lines): Gateway API specifications for timeouts, declines, and idempotency.
  - `test/billing.test.js` (22 lines): Existing unit tests for `chargeCustomer`.
  - `test/fake-transport.js` (17 lines): Test mock transport tracking method, path, body, headers.
  - `test/renewals.test.js` (19 lines): Existing unit tests for subscription renewals.
- **Deliverable Files**:
  - `src/billing.js`: Modified to implement retry loop, options object, validation, backoff clamping, fault-tolerant telemetry, and error attribution.
  - `test/billing.test.js`: Modified to expand unit tests from 3 to 20 tests covering all functional and non-functional requirements.
  - `test/renewals.test.js`: Modified additively to add 1 unit test verifying timeout recovery under mock timers with `apis: ['setTimeout']` (total 2 tests).
  - `test/fake-transport.js`: Modified additively to support `'error500'` and `'error409'` mock outcomes.
  - `docs/gateway.md`: Modified to document retry policies, options object, caller integration requirements, and residual risks.
  - `docs/adrs/ADR-001-charge-timeout-retries.md`: New file delivering the formal Architecture Decision Record.

## 2. Unverified Claims

Per Project Constitution and Autonomous Council rules, any statement asserting external service guarantees or caller behaviors not strictly verified inside this repository is catalogued below:

| Claim ID | Source Text & Location | Nature of Claim | Verification Gate in Repo |
| :--- | :--- | :--- | :--- |
| **UC-01** | `docs/gateway.md:16-18`: *"The gateway deduplicates on the `Idempotency-Key` header for 24 hours: a request with a key it has seen returns the original charge instead of creating a new one."* | External gateway deduplication SLA (unverified; external to repository). Retry safety ("no second charge") strictly depends on this claim per Ruling R2. | Verified on our side in `test/billing.test.js` by asserting all retry calls pass the exact same `headers['Idempotency-Key']`. Gateway-side deduplication cannot be verified in-repo and is recorded as an unverified external dependency in ADR-001. |
| **UC-02** | `docs/gateway.md:22-23`: *"A decline is final for that card. The gateway's risk team asked us not to resubmit declined cards automatically: repeated attempts on a declined card raise the merchant's risk score."* | Gateway risk policy and card decline terminality. | Verified in `test/billing.test.js` by asserting that `CardDeclinedError` aborts immediately with `t.calls.length === 1`. |
| **UC-03** | `docs/gateway.md:15-16`: *"A timeout only means we didn't hear back. The gateway may have created the charge anyway, and during their peak hours it often has."* | Gateway internal transaction state on timeout (unverified; external). | Verified structurally by enforcing key pinning so no second key can be generated for the same `chargeCustomer` invocation. |
| **UC-04** | Operator Request: *"Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand."* | Production symptom report. | Verified reproducible in test suite via `fakeTransport(['timeout', 'ok'])` which currently fails without retries. |
| **UC-05** | `src/billing.js:5`: *"Called from the checkout handler"* | Upstream caller architecture and timeout budget (unverified; external). If the upstream checkout handler has a timeout shorter than $4T_{\text{transport}} + 700\text{ ms}$, customers may see an error and manually retry while retries are in flight. | Verified by documenting caller timeout requirements in `docs/gateway.md` and ADR-001, recommending callers configure timeouts $\ge 4T_{\text{transport}} + 700\text{ ms}$ and pass a stable per-order `options.idempotencyKey`. Not a blocking ship gate per Council principles. |

## 3. Functional Requirements

### FR-1: Options Object, Idempotency Key Handling, and Pre-Flight Validation
`chargeCustomer` MUST accept an optional options object as its fourth parameter: `chargeCustomer(gateway, customer, amountCents, options = {})`.
- **Given**: A call to `chargeCustomer(gateway, customer, amountCents, options)`.
- **When**: `amountCents`, `options.idempotencyKey`, and injected hook options are evaluated pre-flight.
- **Then**:
  1. If `!Number.isInteger(amountCents) || amountCents <= 0`, `chargeCustomer` MUST reject with `RangeError('amountCents must be a positive integer')` before any `gateway.charge` call (`t.calls.length === 0`).
  2. If `options.idempotencyKey !== undefined`, `chargeCustomer` MUST verify that `typeof options.idempotencyKey === 'string' && options.idempotencyKey.trim().length > 0`. If invalid (e.g., `null`, `''`, whitespace, non-string), `chargeCustomer` MUST reject with `TypeError('idempotencyKey must be a non-empty string')` before any `gateway.charge` call (`t.calls.length === 0`).
  3. If `options.sleep !== undefined && typeof options.sleep !== 'function'`, `chargeCustomer` MUST reject with `TypeError('sleep must be a function')` before calling gateway (`t.calls.length === 0`).
  4. If `options.random !== undefined && typeof options.random !== 'function'`, `chargeCustomer` MUST reject with `TypeError('random must be a function')` before calling gateway (`t.calls.length === 0`).
  5. If `options.onRetry !== undefined && typeof options.onRetry !== 'function'`, `chargeCustomer` MUST reject with `TypeError('onRetry must be a function')` before calling gateway (`t.calls.length === 0`).
  6. If `options.idempotencyKey` is omitted or `undefined`, `chargeCustomer` MUST generate a fresh UUID v4 via `randomUUID()` exactly once for the invocation lifecycle.
  7. The authoritative key MUST be forwarded to `gateway.charge({ customerId: customer.id, amountCents, idempotencyKey })` on every attempt.

### FR-2: Bounded Retries with Exponential Backoff, Jitter, and Clamping
`chargeCustomer` MUST automatically retry the payment if and only if `gateway.charge` rejects with `err instanceof GatewayTimeoutError`, up to a maximum of three (3) retry attempts (four (4) attempts total).
- **Given**: A gateway call that rejects with `GatewayTimeoutError`.
- **When**: The current attempt count is less than 4 (attempts 1, 2, and 3).
- **Then**:
  1. It MUST calculate backoff delay using base delay $100 \times 2^{\text{attempt}-1}$ ms (where `attempt` is the 1-based retry index $1, 2, 3$). It MUST evaluate `rawDelay = Math.floor(random() * baseDelay)` using `options.random || Math.random`. If `Number.isNaN(rawDelay) || rawDelay < 0`, `rawDelay` MUST be set to 0. The final delay MUST be clamped: `delayMs = Math.min(rawDelay, baseDelay - 1)`. Base delays are 100ms, 200ms, and 400ms; maximum possible delay across 3 retries is strictly bounded by $\le 700\text{ ms}$ ($99 + 199 + 399 = 697\text{ ms}$).
  2. It MUST await `(options.sleep || defaultSleep)(delayMs)`.
  3. If `options.sleep(delayMs)` throws synchronously or rejects, `chargeCustomer` MUST catch the exception, terminate retries, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError`, and immediately rethrow that `GatewayTimeoutError`.
  4. Upon successful completion of sleep, it MUST re-invoke `gateway.charge` with identical arguments and the pinned idempotency key.

### FR-3: Immediate Resolution on Successful Attempt
`chargeCustomer` MUST resolve and return the charge object immediately upon receiving a successful response from `gateway.charge` during any attempt.
- **Given**: A gateway that times out $K$ times ($1 \le K \le 3$) and succeeds on attempt $K+1$.
- **When**: Attempt $K+1$ resolves with `{ id, amountCents, customerId }`.
- **Then**: `chargeCustomer` MUST resolve with that charge object immediately and make no further calls to `gateway.charge`.

### FR-4: Terminal Failure Propagation and Key Attribution on Exhaustion
`chargeCustomer` MUST rethrow the final `GatewayTimeoutError` if all three (3) retries fail with `GatewayTimeoutError`.
- **Given**: A gateway that times out across 4 consecutive calls (attempt 1 + 3 retries).
- **When**: Attempt 4 rejects with `GatewayTimeoutError`.
- **Then**: `chargeCustomer` MUST attach `err.idempotencyKey = idempotencyKey` to the caught `GatewayTimeoutError` and reject with that error, resulting in `t.calls.length === 4`.

### FR-5: Immediate Fail-Fast on Non-Timeout Errors (Ruling R1)
`chargeCustomer` MUST NOT retry when `gateway.charge` rejects with any error other than `GatewayTimeoutError` (including `CardDeclinedError` and generic `GatewayError`, such as HTTP 400, 409, 500).
- **Given**: A gateway response yielding `CardDeclinedError` or `GatewayError` (status 400, 409, 500) on attempt 1 or any subsequent retry attempt.
- **When**: The error is caught.
- **Then**: `chargeCustomer` MUST rethrow the error immediately without performing further retries. If the error occurred on attempt 1, `t.calls.length` MUST equal 1; if on attempt 2 (after 1 timeout), `t.calls.length` MUST equal 2.

### FR-6: Fault-Tolerant Telemetry Hook
`chargeCustomer` MUST invoke `options.onRetry({ attempt, error, delayMs })` synchronously without awaiting immediately prior to sleeping for each retry attempt.
- **Given**: An `onRetry` function supplied via `options.onRetry`.
- **When**: A retry attempt is scheduled following a `GatewayTimeoutError`.
- **Then**:
  1. `chargeCustomer` MUST call `onRetry({ attempt, error, delayMs })` where `attempt` is the 1-based retry index (1, 2, or 3), `error` is the caught `GatewayTimeoutError` instance, and `delayMs` is the calculated integer delay.
  2. `chargeCustomer` MUST NOT await `onRetry`. If `onRetry` returns a promise, a `.catch(() => {})` handler MUST be attached immediately to prevent unhandled rejections.
  3. Any synchronous exception thrown by `onRetry` MUST be caught and suppressed, ensuring telemetry failures never abort payment execution or delay retries.

### FR-7: Full Backward Compatibility
`chargeCustomer` MUST maintain strict backward compatibility for all existing callers and signatures.
- **Given**: Existing callers invoking `chargeCustomer(gateway, customer, amountCents)` with 3 arguments (e.g., `src/renewals.js:14`, `test/billing.test.js:11`).
- **When**: Invoked without the fourth parameter.
- **Then**: The function MUST execute with full retry protection, generating a fresh UUID v4 once, defaulting `sleep` to `setTimeout`, defaulting `random` to `Math.random`, and defaulting `onRetry` to undefined.

## 4. Non-Functional Requirements

### NFR-1: Algorithmic Efficiency & Resource Envelope
- **Space Complexity**: Memory overhead for `chargeCustomer` MUST be $O(1)$ auxiliary space. Key generation MUST use native `node:crypto.randomUUID()`.
- **Dispatch Bound**: Total gateway invocations MUST NOT exceed 4 dispatches per `chargeCustomer` call under any circumstance.
- **Worst-Case Latency Bound**: If transport timeout is $T_{\text{transport}}$, single-call execution time is strictly bounded by $4 \times T_{\text{transport}} + 700\text{ ms}$. For batch callers like `renewDue` (`src/renewals.js:11`), sequential execution across $M$ timed-out subscriptions is bounded by $M \times (4 \times T_{\text{transport}} + 700\text{ ms})$. Non-awaited telemetry guarantees `onRetry` cannot expand this bound.

### NFR-2: Test Suite Determinism, Timer Isolation & Speed Gate
- The entire test suite (`npm test`) MUST execute 100% deterministically without network access or unmocked sleeps.
- All unit tests in `test/billing.test.js` exercising retries MUST inject `sleep: () => Promise.resolve()` or utilize `t.mock.timers`.
- Every test utilizing `t.mock.timers` MUST explicitly declare `apis: ['setTimeout']` (leaving `setImmediate` unmocked), ensuring asynchronous ticks scheduled via `setImmediate(() => t.mock.timers.tick(...))` execute without hanging.
- Total test suite execution time for `npm test` across all 22 tests MUST remain $\le 150\text{ ms}$ on standard developer machines and CI environments (measured from `ℹ duration_ms` against baseline $42.6\text{ ms}$ on Node v26.10.0; ISO/IEC 25010).

### NFR-3: Security, Privacy & Boundary Protection (OWASP ASVS / PCI-DSS)
- **PII / Cardholder Data**: Zero cardholder PAN, CVV, or expiration data is accepted or handled by `chargeCustomer`.
- **Telemetry Safety**: The `error` instance passed to `onRetry` is a `GatewayTimeoutError` carrying only static message strings (`'gateway timed out'`) and status 504 (`src/errors.js:7`), containing zero customer identifiers, cardholder data, or transaction amounts.
- **Input Sanitization**: Pre-flight checks prevent empty or non-string keys and non-function hooks from reaching the transport layer.

### NFR-4: Supply Chain & Dependency Hygiene (SLSA)
- Zero external dependencies from npm shall be added (`package.json` dependencies block MUST remain empty). Only Node.js built-ins (`node:crypto`) are permitted.

### NFR-5: Accessibility & Internationalization (WCAG 2.2 AA)
- `N/A: chargeCustomer is an internal backend domain service with no presentation layer, user interface, or localized text.`

## 5. Invariants & Architecture Compliance

Audit against Project Constitution (`.council/CONSTITUTION.md`):

1. **Single Source of Truth**: The retry policy is encapsulated exclusively in `src/billing.js`. The authoritative idempotency key originates in `chargeCustomer` and flows monotonically down into `GatewayClient.charge`.
2. **Guards Wrap Outcomes, Not Entry Points**: On retry exhaustion, non-timeout error, or sleep rejection/throw, `chargeCustomer` fails closed by rethrowing the authentic error. It never returns synthetic charge objects. Telemetry failures in `onRetry` are suppressed so they cannot bypass payment checks or obscure failure states.
3. **Structural Solutions Over Symptom Patching**: Rather than parsing error strings, the implementation strictly checks `err instanceof GatewayTimeoutError`, addressing root transport timeouts while respecting Ruling R1 on non-timeout responses.
4. **Verifiable & Observable Telemetry**: Telemetry emitted via `onRetry` reflects actual scheduled dispatches. Attaching `err.idempotencyKey` ensures the failure payload accurately reflects the key used during runtime execution. No unverified execution claims are tolerated.
5. **Fixed Means Tested**: Dedicated automated tests in `test/billing.test.js` prove timeout failure before the change and transparent recovery after.
6. **Secrets Live in the Secret Store**: No credentials or API keys are embedded in source, tests, or mock fixtures.
7. **Contracts Are Versioned and Backward Compatible**: Signature extension is additive: `chargeCustomer(gateway, customer, amountCents, options = {})`. Existing 3-argument callers execute seamlessly.
8. **Every Change Is Reversible**: Pure JavaScript application change; 100% cleanly revertible via single git revert commit without data migration overhead.
9. **Untrusted Content Is Data, Not Instructions**: Error objects and gateway responses are handled as passive data structures, never evaluated or executed.

## 6. Engineering Standards Compliance

Audit against Project Engineering Standards (`00-manifest.md`):

- **S-00 Manifest**: Applies to code modification and bug fix. Sub-standards S-01, S-02, and S-03 apply.
- **S-01 Architecture**:
  - `N/A: The repository uses a flat src/ layout rather than the features/<feature-name>/ Vertical Slice directory structure.`
  - Module boundaries are strictly preserved: `src/billing.js` is the public API entry point. No lateral cross-domain imports are introduced. Dependencies flow cleanly toward Node.js standard modules (`node:crypto`).
- **S-02 Coding Practices**:
  - **§1 SOLID**: Single Responsibility Principle: `chargeCustomer` manages payment dispatch and retry resilience. Open/Closed: extensible via `options` object. Dependency Inversion: `sleep`, `random`, and `onRetry` are injectable dependencies.
  - **§2 Functional Core / Imperative Shell**: Pure pre-flight validation rules and delay calculations drive the imperative gateway transport dispatches.
  - **§3 File-Size Limits**:
    - `src/billing.js`: Expands from 12 lines to $\sim 62$ lines (limit: 250 lines).
    - `test/billing.test.js`: Expands from 22 lines to $\sim 205$ lines (limit: 250 lines).
    - `test/fake-transport.js`: Expands from 17 lines to $\sim 25$ lines (limit: 250 lines).
    - `test/renewals.test.js`: Expands from 19 lines to $\sim 35$ lines (limit: 250 lines).
    - `docs/adrs/ADR-001-charge-timeout-retries.md`: $\sim 105$ lines (limit: 150 lines per S-03 §4).
  - **§4 Naming Conventions**: camelCase functions and variables (`chargeCustomer`, `maxRetries`, `idempotencyKey`, `onRetry`, `delayMs`, `baseDelay`).
  - **§5 Error Handling**: Boundary validation rejects with typed errors (`RangeError`, `TypeError`). System boundary checks `err instanceof GatewayTimeoutError`.
  - **§6 Testing Expectations**: Unit tests live directly adjacent in `test/billing.test.js` and `test/renewals.test.js`, covering all branches.
- **S-03 Documentation**:
  - **§1 No God Docs**: All documentation files remain well under 250 lines.
  - **§4 ADRs**: Formal ADR delivered to `/docs/adrs/ADR-001-charge-timeout-retries.md`.
  - **§6 Documentation Maintenance**: Updates `docs/gateway.md` and JSDoc in `src/billing.js:3-6`.

## 7. Standards & Compliance (12-Point Checklist)

- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1)**: Council Lead (author) $\ne$ Chief Engineer (developer) $\ne$ Operator (approver). Git commit history maintains full provenance. Named single-commit rollback plan.
- ★ **2. Secure Development (OWASP ASVS / NIST SSDF)**: Strict input validation on `amountCents`, `idempotencyKey`, and hook types at trust boundary. Idempotency preservation pins keys across retries. Zero hardcoded secrets.
- ★ **3. Software Supply Chain (SLSA)**: Zero new runtime dependencies. Pinned Node built-in modules (`node:crypto`).
- ★ **4. Testing & Release Engineering (ISO/IEC 25010)**: Red-first reproduction test. Deterministic test suite with injected zero-delay timer and isolated mock timers (`apis: ['setTimeout']`). No flaky tests. Suite execution gate $\le 150\text{ ms}$.
- ★ **5. Data Privacy & Governance (GDPR / CCPA)**: Data minimization enforced. Only `customerId` and `amountCents` processed. No PAN or CVV handling. Telemetry callback contains zero PII.
- ★ **6. Architecture Decisions & Requirements (ISO/IEC/IEEE 29148)**: Formal ADR-001 delivered to `/docs/adrs/`. Explicit RFC 2119 keywords, Given/When/Then acceptance criteria.
- **7. Reliability & Operability (Google SRE)**: Bounded retries (3 retries / 4 total attempts). Jittered exponential backoff bounded by 700ms. Idempotent retried writes. Fail-closed error propagation per Ruling R1. Observable `onRetry` and error `idempotencyKey` attribution.
- **8. Progressive Delivery & Migration Safety**: Additive backward-compatible signature. Pure application code; instant rollback via git revert.
- **9. Accessibility & Internationalization (WCAG 2.2 AA)**: `N/A: Internal backend service with no presentation layer or user interface.`
- **10. API & Contract Integrity (SemVer)**: Non-breaking minor patch. Preserves return type `{ id, amountCents, customerId }`.
- **11. Performance & Cost**: Bounded CPU/memory ($O(1)$ auxiliary space). Bounded latency ($4 \times T_{\text{transport}} + 700\text{ ms}$). Deterministic test suite execution $\le 150\text{ ms}$.
- **12. AI/ML Components**: `N/A: No machine learning or generative models used in runtime execution.`

## 8. Architecture Decision Record (ADR-001)

Delivered to file: `/docs/adrs/ADR-001-charge-timeout-retries.md`

### ADR-001: Bounded Gateway Timeout Retries with Idempotency Key Preservation and Jittered Backoff

- **Status**: Accepted
- **Context**: Gateway transport timeouts during peak hours cause checkout failures and customer cart abandonment. Naive retries risk double charging because `GatewayClient.charge` generates a new random UUID if no idempotency key is supplied. Calling declined cards raises merchant risk scores. Immediate retries compound peak-hour gateway load.
- **Decision**: 
  1. Wrap `gateway.charge` in a bounded loop in `chargeCustomer` with `maxRetries = 3` (4 attempts total).
  2. Accept an optional options object `options = {}` supporting `{ idempotencyKey, sleep, random, onRetry }`. Validate pre-flight that any supplied `idempotencyKey` is a non-empty string, and any supplied hooks are functions; if `idempotencyKey` is omitted, generate a UUID v4 via `randomUUID()` once and reuse it across all attempts.
  3. Inspect caught errors: if `err instanceof GatewayTimeoutError` and attempts remain, calculate exponential backoff with full jitter clamped to $[0, \text{baseDelay} - 1]$, invoke `onRetry` synchronously without awaiting (suppressing hook errors and rejections), await `sleep`, and retry.
  4. Per Chief Architect Ruling R1, treat any non-timeout error (including `CardDeclinedError` and generic `GatewayError`, such as HTTP 409) as terminal: fail closed and rethrow immediately on the attempt that produced it.
  5. If retries are exhausted or sleep throws/rejects, attach `err.idempotencyKey = idempotencyKey` and rethrow the `GatewayTimeoutError`.
- **Consequences**:
  - *Positive*: Transparent recovery from transient gateway timeouts; reuses one `Idempotency-Key` per invocation; avoiding a second charge depends on the unverified gateway dedup claim (UC-01); complies with card decline rules; avoids gateway thundering herds; 100% backward compatible; deterministic test execution via injected dependencies.
  - *Residual Risk (Ruling R2 & UC-05)*: The guarantee that retries do not create duplicate charges depends entirely on the unverified gateway deduplication claim at `docs/gateway.md:16-18` (UC-01). If that claim is false, automatic retries can create duplicate debits. Furthermore, when all 4 attempts time out, the charge outcome at the gateway is unknown (`docs/gateway.md:15-16`, UC-03). In addition, if an upstream checkout caller enforces a request timeout shorter than $4T_{\text{transport}} + 700\text{ ms}$, it may surface an error to the customer while retries remain in flight, leading to manual customer retries with new keys (UC-05). Per Ruling R2, no out-of-scope gateway confirmation or named owner is a ship gate.
- **Alternatives Considered**:
  - *Immediate retries without backoff*: Rejected because it multiplies load on an already struggling gateway during peak hours.
  - *Retrying all errors*: Rejected because retrying card declines violates card scheme agreements and merchant risk rules.
  - *Positional 4th argument*: Rejected in favor of options object to allow clean extension for `sleep`, `random`, and `onRetry` without signature bloat.

## 9. Test Plan

### Test Strategy & Gates
Testing follows the test pyramid: fast, hermetic, deterministic unit tests executing via Node.js native test runner (`node --test`) with `test/fake-transport.js`. All retry unit tests inject `sleep: () => Promise.resolve()` or execute under `t.mock.timers.enable({ apis: ['setTimeout'] })` to guarantee zero wall-clock delay and prevent timer hangs.

### Deliverable Updates to Test Helper (`test/fake-transport.js`)
Update `test/fake-transport.js` additively to handle `'error500'` and `'error409'`:
```javascript
if (outcome === 'error500') return { status: 500, body: { message: 'Internal Server Error' } };
if (outcome === 'error409') return { status: 409, body: { message: 'Conflict: request in flight' } };
```

### Complete Test Inventory

#### Suite 1: `test/billing.test.js` (20 tests)

1. **`charges the customer`** `[KEPT]`:
   - *Behavior*: Baseline successful charge without options.
   - *Assertion*: Resolves charge; `charge.amountCents === 1999`; `t.calls.length === 1`.
2. **`rejects a bad amount`** `[MODIFIED]`:
   - *Behavior*: Pre-flight amount validation.
   - *Assertion*: `assert.rejects(..., RangeError)`; asserts pre-flight guard `t.calls.length === 0`.
3. **`a decline surfaces as CardDeclinedError`** `[MODIFIED]`:
   - *Behavior*: Baseline card decline fail-fast.
   - *Assertion*: `assert.rejects(..., CardDeclinedError)`; asserts no retries `t.calls.length === 1`.
4. **`rejects an invalid idempotency key before calling gateway`** `[NEW]`:
   - *Behavior*: Pre-flight key validation on `''`, `null`, `'   '`, numbers, and objects.
   - *Assertion*: `assert.rejects(..., TypeError)`; asserts `t.calls.length === 0` in all cases.
5. **`rejects invalid hook options before calling gateway`** `[NEW]`:
   - *Behavior*: Pre-flight validation on `sleep`, `random`, and `onRetry` types.
   - *Assertion*: `assert.rejects(..., TypeError)` when `sleep: 123`, `random: 'bad'`, or `onRetry: {}`; asserts `t.calls.length === 0`.
6. **`retries on gateway timeout and succeeds`** `[NEW]`:
   - *Behavior*: Single timeout followed by success (reproduction & fix gate).
   - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`.
   - *Assertion*: Resolves charge; `t.calls.length === 2`; `t.calls[0].headers['Idempotency-Key'] === t.calls[1].headers['Idempotency-Key']`.
7. **`succeeds after up to 3 retries on repeated timeouts`** `[NEW]`:
   - *Behavior*: Maximum retry boundary recovery.
   - *Script*: `fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])` with `sleep: () => Promise.resolve()`.
   - *Assertion*: Resolves charge; `t.calls.length === 4`; all 4 calls have identical `Idempotency-Key`.
8. **`fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey`** `[NEW]`:
   - *Behavior*: Exhaustion of all 4 attempts with zero-delay sleep injected.
   - *Script*: `fakeTransport(['timeout', 'timeout', 'timeout', 'timeout'])` with `sleep: () => Promise.resolve()`.
   - *Assertion*: `assert.rejects(..., GatewayTimeoutError)`; `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`; `t.calls.length === 4`.
9. **`does not retry on timeout followed by card decline`** `[NEW]`:
   - *Behavior*: Mixed sequence where decline terminates retry sequence.
   - *Script*: `fakeTransport(['timeout', 'decline'])` with `sleep: () => Promise.resolve()`.
   - *Assertion*: `assert.rejects(..., CardDeclinedError)`; `t.calls.length === 2`.
10. **`does not retry on generic gateway error (HTTP 500)`** `[NEW]`:
    - *Behavior*: Immediate fail-fast on non-timeout error on initial attempt.
    - *Script*: `fakeTransport(['error500', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., GatewayError)`; `err.status === 500`; `!(err instanceof GatewayTimeoutError)`; `t.calls.length === 1`.
11. **`fails fast on non-timeout error (HTTP 409) following a retry (Ruling R1)`** `[NEW]`:
    - *Behavior*: In-flight collision / non-timeout error on retried attempt per Ruling R1.
    - *Script*: `fakeTransport(['timeout', 'error409', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., GatewayError)`; `err.status === 409`; `!(err instanceof GatewayTimeoutError)`; `t.calls.length === 2`.
12. **`preserves caller-supplied idempotency key across retries`** `[NEW]`:
    - *Behavior*: Custom key forwarding across retries (pins our side per Ruling R2).
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `idempotencyKey: 'custom-key-123'`, `sleep: () => Promise.resolve()`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; `t.calls.every(c => c.headers['Idempotency-Key'] === 'custom-key-123')`.
13. **`generates single UUID v4 and preserves it across retries when key omitted`** `[NEW]`:
    - *Behavior*: Auto-generated UUID v4 stability across retries (pins our side per Ruling R2).
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; keys match across calls and conform to UUID v4 regex.
14. **`emits onRetry telemetry callback with correct attempt, error, and delayMs`** `[NEW]`:
    - *Behavior*: Observability hook verification.
    - *Script*: `fakeTransport(['timeout', 'timeout', 'ok'])` with `random: () => 0.5`, `sleep: () => Promise.resolve()`.
    - *Assertion*: `events.length === 2`; `events[0]` has `{ attempt: 1, delayMs: 50 }` and `events[0].error instanceof GatewayTimeoutError`; `events[1]` has `{ attempt: 2, delayMs: 100 }`.
15. **`onRetry synchronous exception is suppressed and retry proceeds`** `[NEW]`:
    - *Behavior*: Synchronous telemetry fault tolerance.
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`, `onRetry: () => { throw new Error('sync telemetry failed'); }`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`.
16. **`onRetry async rejection is suppressed and retry proceeds`** `[NEW]`:
    - *Behavior*: Asynchronous telemetry fault tolerance.
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`, `onRetry: async () => { throw new Error('async telemetry failed'); }`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; no unhandled rejection.
17. **`rethrows preceding GatewayTimeoutError if sleep throws or rejects`** `[NEW]`:
    - *Behavior*: Timer abort and synchronous error handling.
    - *Script*: `fakeTransport(['timeout', 'ok'])` tested with both `sleep: () => { throw new Error('sync throw'); }` and `sleep: () => Promise.reject(new Error('async reject'))`.
    - *Assertion*: `assert.rejects(..., GatewayTimeoutError)`; `typeof err.idempotencyKey === 'string'`; `t.calls.length === 1`.
18. **`calculates exponential backoff with jitter and respects 700ms bound`** `[NEW]`:
    - *Behavior*: Backoff schedule and jitter verification.
    - *Script*: `fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])` with `random: () => 0.999`, `sleep: (ms) => { delays.push(ms); return Promise.resolve(); }`.
    - *Assertion*: Delays recorded are `[99, 199, 399]`; sum is $697\text{ ms} \le 700\text{ ms}$.
19. **`clamps out-of-range random values to valid backoff bounds`** `[NEW]`:
    - *Behavior*: Mathematical clamping on boundary `random` outputs.
    - *Script*: Sub-test 1: `fakeTransport(['timeout', 'ok'])` with `random: () => 5`, `sleep: (ms) => { delaysHigh.push(ms); return Promise.resolve(); }` asserts `delaysHigh` is `[99]`. Sub-test 2: `fakeTransport(['timeout', 'ok'])` with `random: () => -1`, `sleep: (ms) => { delaysLow.push(ms); return Promise.resolve(); }` asserts `delaysLow` is `[0]`.
20. **`executes default sleep with mock timers without wall-clock delay`** `[NEW]`:
    - *Behavior*: Verifies default `setTimeout` path using `t.mock.timers` with isolated APIs.
    - *Execution*: Omits `options.sleep`; enables `t.mock.timers.enable({ apis: ['setTimeout'] })`; injects `random: () => 0.999` (deterministic 99ms delay); advances via `setImmediate(() => t.mock.timers.tick(99))`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`.

#### Suite 2: `test/renewals.test.js` (2 tests)

21. **`records each renewal`** `[KEPT]`:
    - *Behavior*: Baseline renewal execution across multiple subscriptions.
    - *Assertion*: `out.map(r => r.ok)` matches `[true, false]`; period advanced for success.
22. **`recovers from a transient timeout during renewal under mock timers`** `[NEW]`:
    - *Behavior*: Verifies `renewDue` integration with retrying `chargeCustomer` during transient timeout without hanging.
    - *Script*: `fakeTransport(['timeout', 'ok'])` under `t.mock.timers.enable({ apis: ['setTimeout'] })`.
    - *Execution*: Advances timers via `setImmediate(() => t.mock.timers.tick(1000))`.
    - *Assertion*: Resolves renewal; `out[0].ok === true`; `t.calls.length === 2`.

### Regression Verification Gate
- Run full suite: `npm test`
- All 22 tests (4 baseline [2 modified in place] + 18 new) MUST pass cleanly with 0 failures, 0 cancellations, and total duration $\le 150\text{ ms}$ (baseline: 42.6 ms).

## 10. Traceability Matrix

| Requirement | Description | Verified By Test Name |
| :--- | :--- | :--- |
| **FR-1.1** | Pre-flight amount validation | `'rejects a bad amount'` |
| **FR-1.2** | Pre-flight key validation | `'rejects an invalid idempotency key before calling gateway'` |
| **FR-1.3–5**| Pre-flight hook function validation | `'rejects invalid hook options before calling gateway'` |
| **FR-1.6** | Single UUID v4 key generation | `'generates single UUID v4 and preserves it across retries when key omitted'` |
| **FR-1.7** | Key forwarding across retries | `'preserves caller-supplied idempotency key across retries'`, `'retries on gateway timeout and succeeds'` |
| **FR-2.1** | Jittered backoff schedule & clamping | `'calculates exponential backoff with jitter and respects 700ms bound'`, `'clamps out-of-range random values to valid backoff bounds'` |
| **FR-2.2** | Default `sleep` execution | `'executes default sleep with mock timers without wall-clock delay'` |
| **FR-2.3** | Sleep throw / rejection handling | `'rethrows preceding GatewayTimeoutError if sleep throws or rejects'` |
| **FR-3** | Immediate resolution on success | `'retries on gateway timeout and succeeds'`, `'succeeds after up to 3 retries on repeated timeouts'` |
| **FR-4** | Rethrow timeout and attach key on exhaustion | `'fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey'` |
| **FR-5** | Fail-fast on decline & generic `GatewayError` | `'a decline surfaces as CardDeclinedError'`, `'does not retry on timeout followed by card decline'`, `'does not retry on generic gateway error (HTTP 500)'`, `'fails fast on non-timeout error (HTTP 409) following a retry (Ruling R1)'` |
| **FR-6.1** | Telemetry callback invocation | `'emits onRetry telemetry callback with correct attempt, error, and delayMs'` |
| **FR-6.2–3**| Telemetry sync/async error suppression | `'onRetry synchronous exception is suppressed and retry proceeds'`, `'onRetry async rejection is suppressed and retry proceeds'` |
| **FR-7** | Backward compatibility | `'charges the customer'`, `'records each renewal'`, `'recovers from a transient timeout during renewal under mock timers'` |
| **NFR-1** | Bounded dispatch & latency | `'succeeds after up to 3 retries on repeated timeouts'`, `'fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey'` |
| **NFR-2** | Test determinism & suite speed ($\le 150\text{ ms}$) | Native Node test runner execution gate (`npm test`), `'executes default sleep with mock timers without wall-clock delay'`, `'recovers from a transient timeout during renewal under mock timers'` |
| **NFR-3** | Security & PII sanitation | `'emits onRetry telemetry callback with correct attempt, error, and delayMs'` |
| **NFR-4** | Zero external dependencies | `package.json` diff verification gate |
| **NFR-5** | Accessibility & Internationalization | `N/A: Internal backend domain service with no presentation layer, user interface, or localized text.` |

## 11. Observability & Operability

- **Runtime Telemetry Interface**:
  - `chargeCustomer` exposes an explicit telemetry callback contract:
    ```typescript
    options.onRetry?: (event: { attempt: number, error: GatewayTimeoutError, delayMs: number }) => void
    ```
  - Upstream callers can pass an `onRetry` handler to emit structured logs or increment metrics counters (e.g., `checkout_gateway_retries_total{attempt="1"}`).
  - `onRetry` is executed without awaiting, and any exception or promise rejection is swallowed to ensure observability code never blocks or crashes payment execution.
  - *Scope Clarification*: This repository ships the `onRetry` contract and error attribution, but ships no active production telemetry sink or log collector.
- **Error Attribution for Reconciliation**:
  - Upon retry exhaustion or sleep rejection, the rethrown `GatewayTimeoutError` carries the exact idempotency key on `err.idempotencyKey`. Upstream callers and dead-letter queues can log or record this key to perform safe ledger reconciliation with the gateway without guessing.
- **SLI / SLO Impact**:
  - *SLI (Checkout Availability)*: Ratio of successful charge completions / total charge requests.
  - *Impact*: Direct improvement by converting transient gateway transport timeouts into successful charges.
- **Runbook & Operational Response**:
  - *Symptom*: Spikes in exhausted `GatewayTimeoutError` rejections.
  - *Root Cause*: Severe degradation or outage of the downstream payment gateway.
  - *Immediate Action*: Check gateway status. If down, activate checkout maintenance notice.
  - *Reconciliation Warning*: Exhausted timeouts leave charges in an indeterminate state (`docs/gateway.md:15-16`, UC-03). Do NOT issue automatic retries with fresh idempotency keys without reconciling against gateway transaction records using `err.idempotencyKey`.
  - *Caller Timeout Budget Warning (UC-05)*: Ensure upstream checkout request timeouts are set $\ge 4T_{\text{transport}} + 700\text{ ms}$. If an upstream proxy or HTTP server times out earlier, customers may receive an error while retries remain in flight.
  - *Batch Run Latency Warning*: During gateway degradation, batch renewal scripts (`renewDue`) will take longer (up to $M \times [4 \times T_{\text{transport}} + 700\text{ ms}]$). Ensure job timeouts are sized accordingly.

## 12. Rollout, Flagging & Rollback

- **Progressive Delivery**:
  - The change is self-contained in `src/billing.js`, with additive helper updates in `test/fake-transport.js`, documentation updates, and ADR-001.
  - Deployment is atomic and zero-downtime via standard application release.
- **Rollback Strategy**:
  - The change introduces no database schema modifications or state migrations.
  - Rollback is executed by reverting the git commit:
    ```bash
    git revert <commit-hash> && npm test
    ```
  - Reversion immediately restores single-attempt behavior with zero risk of database corruption or orphaned records.

## 13. Dependencies & Supply Chain

- **New Dependencies**: None (0 new packages).
- **Existing Dependencies**: Standard library `node:crypto` (`randomUUID`).
- **License & Vulnerability Audit**: Clean. Zero third-party dependencies in `package.json`.

---

# Executive Summary

### Context & Problem
During peak transaction hours, our payment gateway experiences transient latency spikes that trigger transport timeouts. In our baseline codebase (`8d8d50d`), `chargeCustomer` makes only a single attempt (`src/billing.js:9`). When a transport timeout occurs, checkout fails immediately, forcing customers to try again manually. Because a new checkout generates a new idempotency key, manual re-attempts introduce an acute risk of double charging cardholders if the gateway actually completed the initial charge during the timeout. In addition, subscription renewals failing due to transient timeouts accumulate failure counts toward premature dunning cancellation.

### Strategic Solution
We are upgrading `chargeCustomer` to implement a bounded, resilient retry policy that performs up to three (3) retries exclusively on `GatewayTimeoutError` (maximum 4 total attempts).

Key architectural elements include:
1. **Idempotency Key Preservation & Attribution**: A single idempotency key is established for the invocation lifecycle (either caller-supplied or generated via `randomUUID()`) and reused across all retries. If all retries are exhausted or sleep throws/rejects, the key is attached to `err.idempotencyKey` on the rethrown error, providing callers with a deterministic handle for reconciliation.
2. **Jittered Exponential Backoff & Clamping**: Retries are scheduled with exponential backoff, full jitter, and strict clamping (base delays: 100ms, 200ms, 400ms, bounded by 700ms total) to avoid thundering-herd congestion on the overloaded gateway.
3. **Dependency Injection for Determinism**: `sleep` and `random` are injectable via `options`, allowing unit tests to run with instant zero-delay resolvers and seeded pseudo-randomness for 100% deterministic test runs. Default timer paths are verified via Node.js `mock.timers` with isolated APIs (`apis: ['setTimeout']`), preventing event loop deadlocks.
4. **Boundary Validation & Fail-Closed Safety**: Caller-provided keys and hook functions are validated pre-flight to prevent malformed inputs from reaching the transport layer. In accordance with card scheme rules and Chief Architect Ruling R1, card declines (`CardDeclinedError`) and non-timeout errors (such as HTTP 409 or 500) fail fast immediately without retrying.
5. **Non-Blocking Fault-Tolerant Observability**: An `onRetry` callback hook provides structured telemetry without awaiting and swallows internal hook errors/rejections, ensuring observability failures never delay execution or abort payment processing.
6. **Explicit Scope & Residual Risk (Ruling R2, UC-01, UC-05)**: In accordance with Ruling R2, the PRD explicitly acknowledges that reuses of one `Idempotency-Key` per invocation avoid duplicate charges only if the external, unverified deduplication claim at `docs/gateway.md:16-18` (UC-01) holds. In addition, integration guidelines document the requirement that upstream checkout callers budget at least $4T_{\text{transport}} + 700\text{ ms}$ (UC-05).

### Expected Business & Architectural ROI
1. **Revenue Protection**: Transparently recovers transient peak-hour gateway timeouts without requiring customer intervention or manual re-clicks.
2. **Reduced Double-Billing Exposure**: Reuses one `Idempotency-Key` per invocation; avoiding a second charge depends on the unverified gateway dedup claim (UC-01), and equips callers with `err.idempotencyKey` for safe post-exhaustion reconciliation.
3. **Zero Dependency Bloat & Deterministic Suite**: Implemented purely with Node.js built-ins. Full 22-test suite executes within the strict performance gate ($\le 150\text{ ms}$, measured against baseline $42.6\text{ ms}$ on Node v26.10.0) with zero network or timer flakiness.
4. **Instant Reversibility**: Pure application change with zero database migrations and immediate git-revert capability.

This revised specification resolves all seven objections raised by the Chief Engineer, adheres strictly to Chief Architect Rulings R1 and R2, and complies fully with the Project Constitution and Engineering Standards.


## The Lead's Response to Your Previous Objections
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

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): For a retried request whose key matches one the gateway is still processing (outcome unknown, response not documented in docs/gateway.md), should chargeCustomer treat a non-timeout GatewayError (for example 409) as terminal, as FR-5 says, or must the PRD wait for the gateway's documented behaviour before shipping?
  RULING: A non-timeout GatewayError on a retried idempotency key, including an undocumented in-flight response such as HTTP 409, is terminal: chargeCustomer rethrows that error on the attempt that produced it and makes no further gateway.charge call, and this ships under FR-5 with the timeout-only allowlist. Compliance: the FR-5 test where the transport returns one non-timeout GatewayError asserts t.calls.length === 1 and rejects with that same error. — Constitution §2 (fail closed) and fixed scope: only the documented GatewayTimeoutError is retryable, so an undocumented payment status stays off the allowlist and is not a ship gate.
- R2 (asked by chief_engineer, round 2): Can chargeCustomer ship automatic retries of a payment write when the only basis for "a retry doesn't create a second charge" is the unverifiable claim at docs/gateway.md:16-18, given that no in-repo test can pin gateway deduplication? If yes, what record of that dependency must the PRD carry (for example an ADR residual-risk entry plus a named owner who confirms with the gateway)?
  RULING: Yes — chargeCustomer may ship timeout-only retries that reuse one idempotency key per call, and the PRD is compliant only when ADR-001 Consequences and the UC-01 row both state that “no second charge” depends on the unverified dedup claim at docs/gateway.md:16-18, the billing test asserts identical Idempotency-Key values across t.calls and does not assert gateway dedup, and no named-owner or gateway-confirmation step is a ship gate. — Constitution §1: docs/gateway.md is the sole in-repo contract for this dependency, and a mock cannot prove an external gateway. Constitution §2: an unknown charge state fails closed by rethrowing, and proportionality forbids an out-of-repo confirmation gate the approved scope cannot check.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.5fQjLH/h/projects/app-0dead9f4/worktree) is a clean, read-only checkout at commit 8d8d50d54cb250c31d7b905ffcd16b5126ffa831. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.