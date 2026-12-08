# Council Round 6 of at most 10 — Session 20261116190409-charge-retries

## Task (from the Operator)
Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.


## Draft v6 from the Council Lead
# Product Brief

## Problem Statement & Impact

During peak transaction windows, the payment gateway experiences elevated server load and latency spikes. Because the transport layer enforces a strict response timeout, checkout requests initiated via `chargeCustomer` fail prematurely with a `GatewayTimeoutError` when the gateway does not respond in time (`src/gateway.js:22-23`). In the baseline codebase (`src/billing.js:7-10` at commit `8d8d50d`), `chargeCustomer` executes exactly one attempt and immediately surfaces transport timeouts to the caller.

The resulting customer and operational impacts are:
1. **Checkout Abandonment & Friction**: End users experiencing a transient timeout receive an unhandled checkout error and must manually retry payment. Many abandon their cart, causing lost sales.
2. **Double-Charge Risk on Manual Retries**: As documented in `docs/gateway.md:15-18`, a timeout merely indicates the absence of a timely response; the gateway may have already created the charge. When a customer or upstream checkout caller triggers a second checkout manually, a fresh idempotency key is generated (`src/gateway.js:15-17`), creating a distinct, duplicate debit against the cardholder's account.
3. **Indeterminate Terminal State & Key Attribution Loss**: When all attempts are exhausted, or when a retry produces a non-timeout error (e.g. HTTP 409 Conflict, `ECONNRESET`, or raw transport failure), the true charge state at the gateway remains unknown (`docs/gateway.md:15-16`). Re-attempting checkout with a new key carries an inherent double-charge risk unless the caller has access to the exact idempotency key dispatched to the gateway for ledger reconciliation.
4. **Subscription Renewal Degradation**: The subscription renewal engine `renewDue` (`src/renewals.js:14`) relies directly on `chargeCustomer`. A transient timeout causes a subscription renewal to fail for that billing cycle (`src/renewals.js:19`), delaying cash collection and incrementing the 4-day dunning counter toward premature cancellation.

By implementing an automated, bounded retry policy in `chargeCustomer` that reuses one idempotency key across all attempts, employs jittered exponential backoff, fails fast on non-timeout responses, and pins `err.idempotencyKey` on all gateway error outcomes (safely wrapping non-extensible rejections in `GatewayError` with `cause` and `idempotencyKey`), transient gateway timeouts are resolved transparently without customer intervention while guaranteeing deterministic handles for ledger reconciliation.

## Solution & Scope

### In Scope
- **Bounded Retries with Backoff in `chargeCustomer`**: Automatically retry `gateway.charge` up to three (3) times upon encountering `GatewayTimeoutError` (maximum of 4 total dispatches: 1 initial attempt + up to 3 retries). Implement an exponential backoff schedule with full jitter and bounded clamping (base delays: 100ms, 200ms, 400ms; calculated as $\min(\max(0, \lfloor \text{random}() \times (100 \times 2^{\text{attempt}-1}) \rfloor), \text{baseDelay} - 1)$).
- **Injectable Sleep and Random Dependencies**: Allow injection of `sleep` and `random` via an options object (`options.sleep`, `options.random`). `sleep` defaults to a `setTimeout`-backed promise, and `random` defaults to `Math.random`. In unit tests, injecting `sleep: () => Promise.resolve()` and seeded `random` functions enables 100% deterministic, millisecond-fast test runs.
- **Strict Idempotency Key Preservation & Validation**: Accept an optional `idempotencyKey` in `options`. If omitted or `undefined`, generate a UUID v4 via `randomUUID()` once per `chargeCustomer` invocation and reuse the identical key across all attempts. Validate pre-flight that any caller-supplied key is a non-empty string (`typeof === 'string' && trim().length > 0`), rejecting with `TypeError` before any gateway call.
- **Pre-Flight Hook Type Validation**: Validate pre-flight that if supplied, `options.sleep`, `options.random`, and `options.onRetry` are functions (`typeof === 'function'`), rejecting with `TypeError` before any gateway call (`t.calls.length === 0`).
- **Selective Retry Differentiation & Fail-Fast (Ruling R1)**: Catch and retry ONLY `err instanceof GatewayTimeoutError`. Terminal failures—specifically `CardDeclinedError` (`src/errors.js:9-11`), non-timeout `GatewayError` (`src/errors.js:3-5`, e.g., HTTP 400, 409, 500), raw transport errors (e.g., `Error` with `code: 'ECONNRESET'`), non-extensible/primitive rejections, and input validation errors (`RangeError`, `TypeError`)—MUST fail fast on the attempt that produced them without retrying.
- **Universal Gateway Error Attribution & Non-Extensible Error Wrapping (Objection 1)**: Whenever `gateway.charge` rejects with an error (whether on attempt 1 or any subsequent retry attempt, and whether `GatewayTimeoutError`, `CardDeclinedError`, non-timeout `GatewayError`, or raw transport error), `chargeCustomer` MUST ensure the error returned to the caller carries `err.idempotencyKey = idempotencyKey`. If the caught rejection is an extensible object (`err !== null && typeof err === 'object' && Object.isExtensible(err)`), `chargeCustomer` assigns `err.idempotencyKey = idempotencyKey` directly. If the caught rejection is not an extensible object (`err === null || typeof err !== 'object' || !Object.isExtensible(err)`), `chargeCustomer` MUST reject with a new `GatewayError('gateway call failed')` that has `cause: err` and `idempotencyKey = idempotencyKey` set, and make no further calls. This ensures callers possess the exact key needed for ledger reconciliation, even when a retry encounters an undocumented response (e.g., HTTP 409) or transport disconnect after a preceding timeout.
- **Fault-Tolerant Telemetry Hook**: Provide an optional `onRetry({ attempt, error, delayMs })` callback in `options`. `onRetry` is invoked synchronously without awaiting, and any return value is safely wrapped via `Promise.resolve(ret).catch(() => {})`. Synchronous exceptions thrown by `onRetry` are caught and suppressed, ensuring telemetry bugs never delay execution or abort payment processing.
- **Hook Failure Handling (`sleep` & `random`)**: If `options.random()` throws synchronously, or if `options.sleep(delayMs)` throws synchronously or rejects, `chargeCustomer` MUST catch the exception, stop retrying, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError` (wrapping if non-extensible), and immediately rethrow that `GatewayTimeoutError`.
- **Additive Test Helper Updates**: Update `test/fake-transport.js` additively to support `'reset'` (`ECONNRESET`), `'error500'` (HTTP 500), and `'error409'` (HTTP 409 Conflict) outcomes for non-timeout gateway and transport error verification.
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
| **Universal Error Key Attribution Gate** | Guardrail | 0% (no key attached to errors) | **100%** of errors originating from gateway calls carry `err.idempotencyKey` (wrapped in `GatewayError` with `cause` if non-extensible) | Unit test assertions in `test/billing.test.js` across timeout exhaustion, 409, 500, `ECONNRESET`, non-extensible/frozen errors, decline, and hook failures. |
| **Test Suite Execution Latency** | Operational | $\sim 46\text{ ms}$ (`npm test` on Node v26.10.0) | $\le 150\text{ ms}$ | Native Node test runner output `ℹ duration_ms` under `npm test` across all 25 tests. |

*Note on Production Observability*: This change ships runtime hooks (`options.onRetry` and `err.idempotencyKey`), but ships no active production telemetry sink or log-shipping pipeline in this scope.

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Unverified Gateway Deduplication (Ruling R2, UC-01)** | **HIGH** | Medium | Per Chief Architect Ruling R2, the guarantee that retries do not create duplicate charges depends entirely on the unverified gateway claim at `docs/gateway.md:16-18`. Our implementation strictly pins and forwards the identical `Idempotency-Key` across all retries. The dependency is documented in ADR-001 under Residual Risk. |
| **Indeterminate State on Exhaustion or Non-Timeout Error (UC-03)** | **HIGH** | Low | When all 4 attempts time out, or when a non-timeout error occurs following a timeout (e.g. HTTP 409, `ECONNRESET`; `docs/gateway.md:15-16`), the gateway state is unknown. `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` (wrapping non-extensible errors in `GatewayError` with `cause`) to all rethrown errors to fail closed. Upstream callers can inspect this property to reconcile against gateway records. |
| **Violating Card Scheme Rules on Declines (UC-02)** | **HIGH** | Medium | Strictly catch only `GatewayTimeoutError`. Never catch or retry `CardDeclinedError`. `docs/gateway.md:22-23` forbids resubmitting declines to protect merchant standing. |
| **Aggravating Gateway Overload** | **HIGH** | Medium | Introduce exponential backoff with full jitter (base delays: 100ms, 200ms, 400ms) and mathematical clamping to spread retry load, bounded by a maximum sum of 700ms. |
| **Same-Key In-Flight Collision or Transport Reset (Ruling R1 & Objection 1)** | **MEDIUM** | Low | Per Chief Architect Ruling R1, if a retried request collides with an in-flight request or suffers a transport disconnect and the gateway/transport returns a non-timeout error (e.g., HTTP 409 Conflict, `ECONNRESET`), `chargeCustomer` treats it as terminal, attaching `err.idempotencyKey` (wrapping if non-extensible) and rethrowing immediately to fail closed per Constitution §2. |
| **Upstream Checkout Timeout Under-Budgeted (UC-05)** | **MEDIUM** | Medium | If an upstream caller enforces a request timeout shorter than $4T_{\text{transport}} + 700\text{ ms}$, the client may abort and prompt the user to retry while retries are in flight. Mitigated by documenting caller timeout requirements in `docs/gateway.md` and ADR-001, recommending callers set request timeouts $\ge 4T_{\text{transport}} + 700\text{ ms}$ and pass a stable per-order `options.idempotencyKey`. |
| **Injected Hook Failures (`onRetry` / `sleep` / `random`)** | **MEDIUM** | Low | Pre-flight validation enforces that supplied hooks are functions. `onRetry` is called synchronously without awaiting, wrapped with `Promise.resolve(ret).catch(() => {})`, and synchronous throws are caught and suppressed. If `random()` throws synchronously or `sleep` throws/rejects, `chargeCustomer` attaches `err.idempotencyKey` and rethrows the preceding `GatewayTimeoutError`. Out-of-range `random` values are clamped. |
| **Flaky or Slow Test Suites (Mock Timers)** | **MEDIUM** | High (if unmocked) | Inject `sleep` and `random` as dependencies. In mock-timer tests, explicitly declare `apis: ['setTimeout']` (leaving `setImmediate` unmocked), ensuring 100% deterministic, zero-latency execution. |

## Key Assumptions & Chief Architect Rulings

1. **Attempt Bound**: "Up to 3 retries" is defined in standard systems engineering terms as 1 initial attempt followed by up to 3 retry attempts upon timeout (maximum 4 total attempts before terminal failure).
2. **Idempotency Lifetime**: Per `docs/gateway.md:16-17`, the gateway caches idempotency keys for 24 hours. Repeating requests with the same key within this window returns the original charge.
3. **Ruling R1 (Chief Architect)**: A non-timeout `GatewayError` on a retried idempotency key, including an undocumented in-flight response such as HTTP 409, is terminal: `chargeCustomer` rethrows that error on the attempt that produced it and makes no further `gateway.charge` call, shipping under FR-5 with the timeout-only allowlist. Compliance: the FR-5 tests assert that a non-timeout `GatewayError` (HTTP 500 on attempt 1, or HTTP 409 on attempt 2 after a timeout, or `ECONNRESET` on attempt 2) halts execution immediately with `t.calls.length === 1` and `t.calls.length === 2` respectively, rejecting with that same error and preserving `err.idempotencyKey`.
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
  - `src/billing.js`: Modified to implement retry loop, options object, validation, backoff clamping, fault-tolerant telemetry, and universal error key attribution with safe wrapping for non-extensible rejections (~75 lines, well within S-02 §3 250-line limit).
  - `test/billing.test.js`: Modified to expand unit tests from 3 to 23 tests covering all functional and non-functional requirements (~240 lines, within S-02 §3 250-line limit).
  - `test/renewals.test.js`: Modified additively to add 1 unit test verifying timeout recovery under mock timers with `apis: ['setTimeout']` (total 2 tests, ~35 lines, within S-02 §3 250-line limit).
  - `test/fake-transport.js`: Modified additively to support `'reset'`, `'error500'`, and `'error409'` mock outcomes (~28 lines, within S-02 §3 250-line limit).
  - `docs/gateway.md`: Modified to document retry policies, options object, caller integration requirements, and residual risks (~48 lines, within S-03 §1 250-line limit).
  - `docs/adrs/ADR-001-charge-timeout-retries.md`: New file delivering the formal Architecture Decision Record (~120 lines, within S-03 §4 150-line limit).

## 2. Unverified Claims

Per Project Constitution and Autonomous Council rules, any statement asserting external service guarantees or caller behaviors not strictly verified inside this repository is catalogued below:

| Claim ID | Source Text & Location | Nature of Claim | Verification Gate in Repo |
| :--- | :--- | :--- | :--- |
| **UC-01** | `docs/gateway.md:16-18`: *"The gateway deduplicates on the `Idempotency-Key` header for 24 hours: a request with a key it has seen returns the original charge instead of creating a new one."* | External gateway deduplication SLA (unverified; external to repository). Retry safety ("no second charge") strictly depends on this claim per Ruling R2. | Verified on our side in `test/billing.test.js` by asserting all retry calls pass the exact same `headers['Idempotency-Key']`. Gateway-side deduplication cannot be verified in-repo and is recorded as an unverified external dependency in ADR-001. |
| **UC-02** | `docs/gateway.md:22-23`: *"A decline is final for that card. The gateway's risk team asked us not to resubmit declined cards automatically: repeated attempts on a declined card raise the merchant's risk score."* | Gateway risk policy and card decline terminality. | Verified in `test/billing.test.js` by asserting that `CardDeclinedError` aborts immediately with `t.calls.length === 1`. |
| **UC-03** | `docs/gateway.md:15-16`: *"A timeout only means we didn't hear back. The gateway may have created the charge anyway, and during their peak hours it often has."* | Gateway internal transaction state on timeout (unverified; external). | Verified structurally by enforcing key pinning so no second key can be generated for the same `chargeCustomer` invocation, and attaching `err.idempotencyKey` to all rethrown errors. |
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

### FR-2: Bounded Retries with Exponential Backoff, Jitter, Clamping, and Hook Safety
`chargeCustomer` MUST automatically retry the payment if and only if `gateway.charge` rejects with `err instanceof GatewayTimeoutError`, up to a maximum of three (3) retry attempts (four (4) attempts total).
- **Given**: A gateway call that rejects with `GatewayTimeoutError`.
- **When**: The current attempt count is less than 4 (attempts 1, 2, and 3).
- **Then**:
  1. It MUST calculate backoff delay using base delay $100 \times 2^{\text{attempt}-1}$ ms (where `attempt` is the 1-based retry index $1, 2, 3$). It MUST evaluate `rawDelay = Math.floor(random() * baseDelay)` using `options.random || Math.random`. If `Number.isNaN(rawDelay) || rawDelay < 0`, `rawDelay` MUST be set to 0. The final delay MUST be clamped: `delayMs = Math.min(rawDelay, baseDelay - 1)`. Base delays are 100ms, 200ms, and 400ms; maximum possible delay across 3 retries is strictly bounded by $\le 700\text{ ms}$ ($99 + 199 + 399 = 697\text{ ms}$).
  2. **FR-2.1a (RNG Throw Handling)**: If `options.random()` throws synchronously during delay calculation, `chargeCustomer` MUST stop retrying, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError` (wrapping if non-extensible), and immediately rethrow that `GatewayTimeoutError`.
  3. It MUST await `(options.sleep || defaultSleep)(delayMs)`.
  4. **FR-2.3 (Sleep Throw/Rejection Handling)**: If `options.sleep(delayMs)` throws synchronously or rejects, `chargeCustomer` MUST catch the exception, stop retrying, attach `err.idempotencyKey = idempotencyKey` to the preceding `GatewayTimeoutError` (wrapping if non-extensible), and immediately rethrow that `GatewayTimeoutError`.
  5. Upon successful completion of sleep, it MUST re-invoke `gateway.charge` with identical arguments and the pinned idempotency key.

### FR-3: Immediate Resolution on Successful Attempt
`chargeCustomer` MUST resolve and return the charge object immediately upon receiving a successful response from `gateway.charge` during any attempt.
- **Given**: A gateway that times out $K$ times ($1 \le K \le 3$) and succeeds on attempt $K+1$.
- **When**: Attempt $K+1$ resolves with `{ id, amountCents, customerId }`.
- **Then**: `chargeCustomer` MUST resolve with that charge object immediately and make no further calls to `gateway.charge`.

### FR-4: Terminal Failure Propagation and Universal Error Key Attribution on Exhaustion
`chargeCustomer` MUST rethrow the final `GatewayTimeoutError` if all three (3) retries fail with `GatewayTimeoutError`.
- **Given**: A gateway that times out across 4 consecutive calls (attempt 1 + 3 retries).
- **When**: Attempt 4 rejects with `GatewayTimeoutError`.
- **Then**: `chargeCustomer` MUST attach `err.idempotencyKey = idempotencyKey` to the caught `GatewayTimeoutError` (or wrap if non-extensible) and reject with that error, resulting in `t.calls.length === 4`.

### FR-5: Immediate Fail-Fast, Key Attribution, and Non-Extensible Error Wrapping on Non-Timeout Errors (Ruling R1 & CE Objection 1)
`chargeCustomer` MUST NOT retry when `gateway.charge` rejects with any error other than `GatewayTimeoutError` (including `CardDeclinedError`, generic `GatewayError` such as HTTP 400/409/500, raw transport errors such as `ECONNRESET`, or non-object / non-extensible rejections).
- **Given**: A gateway response yielding a non-timeout rejection on attempt 1 or any subsequent retry attempt (e.g. following a timeout).
- **When**: The error is caught from `gateway.charge`.
- **Then**:
  1. `chargeCustomer` MUST halt further retries immediately. If the error occurred on attempt 1, `t.calls.length` MUST equal 1; if on attempt 2 (after 1 timeout), `t.calls.length` MUST equal 2.
  2. If the caught rejection is an extensible object (`err !== null && typeof err === 'object' && Object.isExtensible(err)`):
     `chargeCustomer` MUST attach `err.idempotencyKey = idempotencyKey` and rethrow `err` directly.
  3. If the caught rejection is a non-object or non-extensible object (`err === null || typeof err !== 'object' || !Object.isExtensible(err)`):
     `chargeCustomer` MUST reject with a new `GatewayError('gateway call failed')` that has `cause: err` and `idempotencyKey = idempotencyKey` set, and make no further calls.
  4. In all cases, the error rejected to the caller MUST carry `err.idempotencyKey` matching the key dispatched to the gateway.

### FR-6: Fault-Tolerant Telemetry Hook
`chargeCustomer` MUST invoke `options.onRetry({ attempt, error, delayMs })` synchronously without awaiting immediately prior to sleeping for each retry attempt.
- **Given**: An `onRetry` function supplied via `options.onRetry`.
- **When**: A retry attempt is scheduled following a `GatewayTimeoutError`.
- **Then**:
  1. `chargeCustomer` MUST call `onRetry({ attempt, error, delayMs })` where `attempt` is the 1-based retry index (1, 2, or 3), `error` is the caught `GatewayTimeoutError` instance, and `delayMs` is the calculated integer delay.
  2. `chargeCustomer` MUST NOT await `onRetry`. The return value of `onRetry` MUST be safely handled via `Promise.resolve(ret).catch(() => {})` to catch asynchronous rejections from native promises and arbitrary thenables without generating unhandled rejection events.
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
- Total test suite execution time for `npm test` across all 25 tests MUST remain $\le 150\text{ ms}$ on standard developer machines and CI environments (measured from `ℹ duration_ms` against baseline $\sim 46\text{ ms}$ on Node v26.10.0; ISO/IEC 25010).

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
2. **Guards Wrap Outcomes, Not Entry Points**: On retry exhaustion, non-timeout error, raw transport error, or hook failure (`sleep` or `random`), `chargeCustomer` fails closed by attaching `err.idempotencyKey` and rethrowing the authentic error. If the rejection is non-extensible or a primitive, it safely wraps the error into `GatewayError('gateway call failed')` with `cause: err` and `idempotencyKey` attached. It never returns synthetic charge objects. Telemetry failures in `onRetry` are suppressed so they cannot bypass payment checks or obscure failure states.
3. **Structural Solutions Over Symptom Patching**: Rather than parsing error strings, the implementation strictly checks `err instanceof GatewayTimeoutError`, addressing root transport timeouts while respecting Ruling R1 on non-timeout responses. Non-extensible rejections are systematically wrapped via a structural helper (`attachKeyOrWrap`), resolving strict-mode property assignment failures across the entire failure surface.
4. **Verifiable & Observable Telemetry**: Telemetry emitted via `onRetry` reflects actual scheduled dispatches. Attaching `err.idempotencyKey` ensures every error outcome carries the exact key dispatched to the gateway runtime. No unverified execution claims are tolerated.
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
  - Module boundaries are strictly preserved: `src/billing.js` is the public API entry point. No lateral cross-domain imports are introduced. Dependencies flow cleanly toward Node.js standard modules (`node:crypto`) and adjacent domain errors (`src/errors.js`).
- **S-02 Coding Practices**:
  - **§1 SOLID**: Single Responsibility Principle: `chargeCustomer` manages payment dispatch and retry resilience. Open/Closed: extensible via `options` object. Dependency Inversion: `sleep`, `random`, and `onRetry` are injectable dependencies.
  - **§2 Functional Core / Imperative Shell**: Pure pre-flight validation rules, non-extensible wrapping, and delay calculations drive the imperative gateway transport dispatches.
  - **§3 File-Size Limits**:
    - `src/billing.js`: Expands from 12 lines to $\sim 75$ lines (limit: 250 lines).
    - `test/billing.test.js`: Expands from 22 lines to $\sim 240$ lines (limit: 250 lines).
    - `test/fake-transport.js`: Expands from 17 lines to $\sim 28$ lines (limit: 250 lines).
    - `test/renewals.test.js`: Expands from 19 lines to $\sim 35$ lines (limit: 250 lines).
    - `docs/adrs/ADR-001-charge-timeout-retries.md`: $\sim 120$ lines (limit: 150 lines per S-03 §4).
    - `docs/gateway.md`: Expands from 23 lines to $\sim 48$ lines (limit: 250 lines per S-03 §1).
  - **§4 Naming Conventions**: camelCase functions and variables (`chargeCustomer`, `attachKeyOrWrap`, `maxRetries`, `idempotencyKey`, `onRetry`, `delayMs`, `baseDelay`).
  - **§5 Error Handling**: Boundary validation rejects with typed errors (`RangeError`, `TypeError`). System boundary checks `err instanceof GatewayTimeoutError`. Non-extensible rejections wrapped with typed `GatewayError` preserving original error in `cause`.
  - **§6 Testing Expectations**: Unit tests live directly adjacent in `test/billing.test.js` and `test/renewals.test.js`, covering all branches.
- **S-03 Documentation**:
  - **§1 No God Docs**: All documentation files remain well under 250 lines.
  - **§4 ADRs**: Formal ADR delivered to `/docs/adrs/ADR-001-charge-timeout-retries.md`.
  - **§6 Documentation Maintenance**: Updates `docs/gateway.md` and JSDoc in `src/billing.js:3-6`.

## 7. Standards & Compliance (12-Point Checklist)

- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1)**: Council Lead (author) $\ne$ Chief Engineer (developer) $\ne$ Operator (approver). Git commit history maintains full provenance. Named single-commit rollback plan.
- ★ **2. Secure Development (OWASP ASVS / NIST SSDF)**: Strict input validation on `amountCents`, `idempotencyKey`, and hook types at trust boundary. Idempotency preservation pins keys across retries. Zero hardcoded secrets.
- ★ **3. Software Supply Chain (SLSA)**: Zero new runtime dependencies. Pinned Node built-in modules (`node:crypto`).
- ★ **4. Testing & Release Engineering (ISO/IEC 25010)**: Red-first reproduction test. Deterministic test suite with injected zero-delay timer and isolated mock timers (`apis: ['setTimeout']`). No flaky tests. Suite execution gate across all 25 tests $\le 150\text{ ms}$.
- ★ **5. Data Privacy & Governance (GDPR / CCPA)**: Data minimization enforced. Only `customerId` and `amountCents` processed. No PAN or CVV handling. Telemetry callback contains zero PII.
- ★ **6. Architecture Decisions & Requirements (ISO/IEC/IEEE 29148)**: Formal ADR-001 delivered to `/docs/adrs/`. Explicit RFC 2119 keywords, Given/When/Then acceptance criteria.
- **7. Reliability & Operability (Google SRE)**: Bounded retries (3 retries / 4 total attempts). Jittered exponential backoff bounded by 700ms. Idempotent retried writes. Fail-closed error propagation per Ruling R1. Observable `onRetry` and universal error `idempotencyKey` attribution with safe non-extensible wrapping.
- **8. Progressive Delivery & Migration Safety**: Additive backward-compatible signature. Pure application code; instant rollback via git revert.
- **9. Accessibility & Internationalization (WCAG 2.2 AA)**: `N/A: Internal backend service with no presentation layer or user interface.`
- **10. API & Contract Integrity (SemVer)**: Non-breaking minor patch. Preserves return type `{ id, amountCents, customerId }`.
- **11. Performance & Cost**: Bounded CPU/memory ($O(1)$ auxiliary space). Bounded latency ($4 \times T_{\text{transport}} + 700\text{ ms}$). Deterministic test suite execution $\le 150\text{ ms}$ for 25 tests.
- **12. AI/ML Components**: `N/A: No machine learning or generative models used in runtime execution.`

## 8. Architecture Decision Record (ADR-001)

Delivered to file: `/docs/adrs/ADR-001-charge-timeout-retries.md`

### ADR-001: Bounded Gateway Timeout Retries with Idempotency Key Preservation, Jittered Backoff, and Universal Error Attribution

- **Status**: Accepted
- **Context**: Gateway transport timeouts during peak hours cause checkout failures and customer cart abandonment. Naive retries risk double charging because `GatewayClient.charge` generates a new random UUID if no idempotency key is supplied. Calling declined cards raises merchant risk scores. Immediate retries compound peak-hour gateway load. Retrying non-timeout errors, suffering raw transport disconnects (`ECONNRESET`), or losing idempotency keys upon retry abort leaves callers unable to reconcile against the gateway. Furthermore, in strict mode, assigning `idempotencyKey` to non-extensible objects or primitives throws `TypeError`, masking the true error.
- **Decision**: 
  1. Wrap `gateway.charge` in a bounded loop in `chargeCustomer` with `maxRetries = 3` (4 attempts total).
  2. Accept an optional options object `options = {}` supporting `{ idempotencyKey, sleep, random, onRetry }`. Validate pre-flight that any supplied `idempotencyKey` is a non-empty string, and any supplied hooks are functions; if `idempotencyKey` is omitted, generate a UUID v4 via `randomUUID()` once and reuse it across all attempts.
  3. Inspect caught errors: if `err instanceof GatewayTimeoutError` and attempts remain, calculate exponential backoff with full jitter clamped to $[0, \text{baseDelay} - 1]$, invoke `onRetry` synchronously without awaiting (wrapping return values via `Promise.resolve(ret).catch(() => {})` and suppressing synchronous throws), await `sleep`, and retry.
  4. Per Chief Architect Ruling R1, treat any non-timeout error (including `CardDeclinedError`, generic `GatewayError` such as HTTP 409, and raw transport errors such as `ECONNRESET`) as terminal: fail closed and rethrow immediately on the attempt that produced it.
  5. Whenever `gateway.charge` rejects (due to exhaustion, decline, non-timeout `GatewayError`, or raw transport error), or when retries terminate due to hook failure (`options.random` or `options.sleep` throwing/rejecting), attach `err.idempotencyKey = idempotencyKey`. If the caught error is non-extensible, null, or a primitive, wrap it in a new `GatewayError('gateway call failed')` with `cause: err` and `idempotencyKey` set before rethrowing.
- **Consequences**:
  - *Positive*: Transparent recovery from transient gateway timeouts; reuses one `Idempotency-Key` per invocation; avoiding a second charge depends on the unverified gateway dedup claim (UC-01); complies with card decline rules; avoids gateway thundering herds; 100% backward compatible; deterministic test execution via injected dependencies; callers always receive `err.idempotencyKey` for reconciliation upon any failure, without strict-mode property assignment crashes.
  - *Residual Risk (Ruling R2 & UC-05)*: The guarantee that retries do not create duplicate charges depends entirely on the unverified gateway deduplication claim at `docs/gateway.md:16-18` (UC-01). If that claim is false, automatic retries can create duplicate debits. Furthermore, when all 4 attempts time out, the charge outcome at the gateway is unknown (`docs/gateway.md:15-16`, UC-03). In addition, if an upstream checkout caller enforces a request timeout shorter than $4T_{\text{transport}} + 700\text{ ms}$, it may surface an error to the customer while retries remain in flight, leading to manual customer retries with new keys (UC-05). Per Ruling R2, no out-of-scope gateway confirmation or named owner is a ship gate.
- **Alternatives Considered**:
  - *Immediate retries without backoff*: Rejected because it multiplies load on an already struggling gateway during peak hours.
  - *Retrying all errors*: Rejected because retrying card declines violates card scheme agreements and merchant risk rules.
  - *Attaching idempotencyKey only on timeout exhaustion*: Rejected (Chief Engineer Objection 1) because non-timeout errors following a timeout (e.g., HTTP 409, `ECONNRESET`) would leave callers with no key, preventing reconciliation and reintroducing double charges.
  - *Failing on non-extensible rejections*: Rejected because strict mode assignment crashes with `TypeError`, obscuring underlying transport/gateway errors from the caller. Wrapping with `GatewayError` and `cause` cleanly preserves debugging context while fulfilling universal error key attribution.

## 9. Test Plan

### Test Strategy & Gates
Testing follows the test pyramid: fast, hermetic, deterministic unit tests executing via Node.js native test runner (`node --test`) with `test/fake-transport.js`. All retry unit tests inject `sleep: () => Promise.resolve()` or execute under `t.mock.timers.enable({ apis: ['setTimeout'] })` to guarantee zero wall-clock delay and prevent timer hangs.

### Deliverable Updates to Test Helper (`test/fake-transport.js`)
Update `test/fake-transport.js` additively to handle `'reset'`, `'error500'`, and `'error409'`:
```javascript
if (outcome === 'reset') { const e = new Error('connection reset'); e.code = 'ECONNRESET'; throw e; }
if (outcome === 'error500') return { status: 500, body: { message: 'Internal Server Error' } };
if (outcome === 'error409') return { status: 409, body: { message: 'Conflict: request in flight' } };
```

### Complete Test Inventory

#### Suite 1: `test/billing.test.js` (23 tests)

1. **`charges the customer`** `[KEPT]`:
   - *Behavior*: Baseline successful charge without options.
   - *Assertion*: Resolves charge; `charge.amountCents === 1999`; `t.calls.length === 1`.
2. **`rejects a bad amount`** `[MODIFIED]`:
   - *Behavior*: Pre-flight amount validation.
   - *Assertion*: `assert.rejects(..., RangeError)`; asserts pre-flight guard `t.calls.length === 0`.
3. **`a decline surfaces as CardDeclinedError and attaches idempotencyKey`** `[MODIFIED]`:
   - *Behavior*: Baseline card decline fail-fast with error key attribution.
   - *Assertion*: `assert.rejects(..., CardDeclinedError)`; asserts `t.calls.length === 1`; asserts `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`.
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
9. **`does not retry on timeout followed by card decline and attaches idempotencyKey`** `[NEW]`:
   - *Behavior*: Mixed sequence where decline terminates retry sequence; verifies key attribution.
   - *Script*: `fakeTransport(['timeout', 'decline'])` with `sleep: () => Promise.resolve()`.
   - *Assertion*: `assert.rejects(..., CardDeclinedError)`; `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`; `t.calls.length === 2`.
10. **`does not retry on generic gateway error (HTTP 500) and attaches idempotencyKey`** `[NEW]`:
    - *Behavior*: Immediate fail-fast on non-timeout error on initial attempt; verifies key attribution.
    - *Script*: `fakeTransport(['error500', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., GatewayError)`; `err.status === 500`; `!(err instanceof GatewayTimeoutError)`; `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`; `t.calls.length === 1`.
11. **`fails fast on non-timeout error (HTTP 409) following a retry and attaches idempotencyKey (Ruling R1 & Objection 1)`** `[NEW]`:
    - *Behavior*: In-flight collision / non-timeout error on retried attempt per Ruling R1 with reconciliation key attribution.
    - *Script*: `fakeTransport(['timeout', 'error409', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., GatewayError)`; `err.status === 409`; `!(err instanceof GatewayTimeoutError)`; `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`; `t.calls.length === 2`.
12. **`does not retry on raw transport error (ECONNRESET) following a timeout and attaches idempotencyKey (Objection 1)`** `[NEW]`:
    - *Behavior*: Raw non-timeout transport disconnect following a timeout; verifies immediate termination without further retries and key attribution.
    - *Script*: `fakeTransport(['timeout', 'reset'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., (err) => err.code === 'ECONNRESET' && err.idempotencyKey === t.calls[0].headers['Idempotency-Key'])`; `t.calls.length === 2`.
13. **`wraps non-extensible rejection in GatewayError with cause and attaches idempotencyKey (Objection 1)`** `[NEW]`:
    - *Behavior*: Rejection with a non-extensible object (or primitive) is wrapped safely in strict mode without `TypeError`.
    - *Execution*: Custom transport rejecting with `Object.freeze(new Error('frozen error'))`.
    - *Assertion*: `assert.rejects(..., (err) => err instanceof GatewayError && err.message === 'gateway call failed' && err.cause.message === 'frozen error' && typeof err.idempotencyKey === 'string')`; `t.calls.length === 1`.
14. **`preserves caller-supplied idempotency key across retries`** `[NEW]`:
    - *Behavior*: Custom key forwarding across retries (pins our side per Ruling R2).
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `idempotencyKey: 'custom-key-123'`, `sleep: () => Promise.resolve()`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; `t.calls.every(c => c.headers['Idempotency-Key'] === 'custom-key-123')`.
15. **`generates single UUID v4 and preserves it across retries when key omitted`** `[NEW]`:
    - *Behavior*: Auto-generated UUID v4 stability across retries (pins our side per Ruling R2).
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; keys match across calls and conform to UUID v4 regex.
16. **`emits onRetry telemetry callback with correct attempt, error, and delayMs`** `[NEW]`:
    - *Behavior*: Observability hook verification.
    - *Script*: `fakeTransport(['timeout', 'timeout', 'ok'])` with `random: () => 0.5`, `sleep: () => Promise.resolve()`.
    - *Assertion*: `events.length === 2`; `events[0]` has `{ attempt: 1, delayMs: 50 }` and `events[0].error instanceof GatewayTimeoutError`; `events[1]` has `{ attempt: 2, delayMs: 100 }`.
17. **`onRetry synchronous exception is suppressed and retry proceeds`** `[NEW]`:
    - *Behavior*: Synchronous telemetry fault tolerance.
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`, `onRetry: () => { throw new Error('sync telemetry failed'); }`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`.
18. **`onRetry async rejection is suppressed and retry proceeds`** `[NEW]`:
    - *Behavior*: Asynchronous telemetry fault tolerance with `Promise.resolve(ret).catch(() => {})`.
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.resolve()`, `onRetry: async () => { throw new Error('async telemetry failed'); }`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`; zero unhandled rejection.
19. **`rethrows preceding GatewayTimeoutError if sleep throws or rejects`** `[NEW]`:
    - *Behavior*: Timer abort and error handling. Note: uses distinct `fakeTransport(['timeout', 'ok'])` instances for synchronous throw and asynchronous rejection to avoid script exhaustion.
    - *Script*: Sub-test 1: `fakeTransport(['timeout', 'ok'])` with `sleep: () => { throw new Error('sync throw'); }`. Sub-test 2: `fakeTransport(['timeout', 'ok'])` with `sleep: () => Promise.reject(new Error('async reject'))`.
    - *Assertion*: `assert.rejects(..., GatewayTimeoutError)`; `typeof err.idempotencyKey === 'string'`; `t.calls.length === 1` in each case.
20. **`rethrows preceding GatewayTimeoutError if random throws (FR-2.1a & Objection 2)`** `[NEW]`:
    - *Behavior*: RNG failure abort handling during delay calculation.
    - *Script*: `fakeTransport(['timeout', 'ok'])` with `random: () => { throw new Error('rng failed'); }`, `sleep: () => Promise.resolve()`.
    - *Assertion*: `assert.rejects(..., GatewayTimeoutError)`; `typeof err.idempotencyKey === 'string'`; `t.calls.length === 1`.
21. **`calculates exponential backoff with jitter and respects 700ms bound`** `[NEW]`:
    - *Behavior*: Backoff schedule and jitter verification.
    - *Script*: `fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])` with `random: () => 0.999`, `sleep: (ms) => { delays.push(ms); return Promise.resolve(); }`.
    - *Assertion*: Delays recorded are `[99, 199, 399]`; sum is $697\text{ ms} \le 700\text{ ms}$.
22. **`clamps out-of-range random values to valid backoff bounds`** `[NEW]`:
    - *Behavior*: Mathematical clamping on boundary `random` outputs.
    - *Script*: Sub-test 1: `fakeTransport(['timeout', 'ok'])` with `random: () => 5`, `sleep: (ms) => { delaysHigh.push(ms); return Promise.resolve(); }` asserts `delaysHigh` is `[99]`. Sub-test 2: `fakeTransport(['timeout', 'ok'])` with `random: () => -1`, `sleep: (ms) => { delaysLow.push(ms); return Promise.resolve(); }` asserts `delaysLow` is `[0]`.
23. **`executes default sleep with mock timers without wall-clock delay`** `[NEW]`:
    - *Behavior*: Verifies default `setTimeout` path using `t.mock.timers` with isolated APIs.
    - *Execution*: Omits `options.sleep`; enables `t.mock.timers.enable({ apis: ['setTimeout'] })`; injects `random: () => 0.999` (deterministic 99ms delay); advances via `setImmediate(() => t.mock.timers.tick(99))`.
    - *Assertion*: Resolves charge; `t.calls.length === 2`.

#### Suite 2: `test/renewals.test.js` (2 tests)

24. **`records each renewal`** `[KEPT]`:
    - *Behavior*: Baseline renewal execution across multiple subscriptions.
    - *Assertion*: `out.map(r => r.ok)` matches `[true, false]`; period advanced for success.
25. **`recovers from a transient timeout during renewal under mock timers`** `[NEW]`:
    - *Behavior*: Verifies `renewDue` integration with retrying `chargeCustomer` during transient timeout without hanging.
    - *Execution*: `fakeTransport(['timeout', 'ok'])` under `t.mock.timers.enable({ apis: ['setTimeout'] })`; unseeded `Math.random` is 100% deterministic because advancing timers via `setImmediate(() => t.mock.timers.tick(1000))` strictly exceeds the 99 ms maximum possible initial retry delay.
    - *Assertion*: Resolves renewal; `out[0].ok === true`; `t.calls.length === 2`.

### Regression Verification Gate
- Run full suite: `npm test`
- All 25 tests (4 baseline [2 modified in place] + 21 new) MUST pass cleanly with 0 failures, 0 cancellations, and total duration $\le 150\text{ ms}$ (baseline: $\sim 46\text{ ms}$).

## 10. Traceability Matrix

| Requirement | Description | Verified By Test Name |
| :--- | :--- | :--- |
| **FR-1.1** | Pre-flight amount validation | `'rejects a bad amount'` (Test 2) |
| **FR-1.2** | Pre-flight key validation | `'rejects an invalid idempotency key before calling gateway'` (Test 4) |
| **FR-1.3–5**| Pre-flight hook function validation | `'rejects invalid hook options before calling gateway'` (Test 5) |
| **FR-1.6** | Single UUID v4 key generation | `'generates single UUID v4 and preserves it across retries when key omitted'` (Test 15) |
| **FR-1.7** | Key forwarding across retries | `'preserves caller-supplied idempotency key across retries'` (Test 14), `'retries on gateway timeout and succeeds'` (Test 6) |
| **FR-2.1** | Jittered backoff schedule & clamping | `'calculates exponential backoff with jitter and respects 700ms bound'` (Test 21), `'clamps out-of-range random values to valid backoff bounds'` (Test 22) |
| **FR-2.1a**| RNG throw handling (Objection 2) | `'rethrows preceding GatewayTimeoutError if random throws'` (Test 20) |
| **FR-2.2** | Default `sleep` execution | `'executes default sleep with mock timers without wall-clock delay'` (Test 23) |
| **FR-2.3** | Sleep throw / rejection handling | `'rethrows preceding GatewayTimeoutError if sleep throws or rejects'` (Test 19) |
| **FR-3** | Immediate resolution on success | `'retries on gateway timeout and succeeds'` (Test 6), `'succeeds after up to 3 retries on repeated timeouts'` (Test 7) |
| **FR-4** | Rethrow timeout and attach key on exhaustion | `'fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey'` (Test 8) |
| **FR-5.1–2**| Immediate fail-fast & key attribution on declines and 500 | `'a decline surfaces as CardDeclinedError and attaches idempotencyKey'` (Test 3), `'does not retry on timeout followed by card decline and attaches idempotencyKey'` (Test 9), `'does not retry on generic gateway error (HTTP 500) and attaches idempotencyKey'` (Test 10) |
| **FR-5.1–2**| Immediate fail-fast & key attribution on in-flight collision (R1) | `'fails fast on non-timeout error (HTTP 409) following a retry and attaches idempotencyKey (Ruling R1 & Objection 1)'` (Test 11) |
| **FR-5.1–2**| Immediate fail-fast & key attribution on raw transport disconnect | `'does not retry on raw transport error (ECONNRESET) following a timeout and attaches idempotencyKey (Objection 1)'` (Test 12) |
| **FR-5.3** | Safe wrapping of non-extensible rejections | `'wraps non-extensible rejection in GatewayError with cause and attaches idempotencyKey (Objection 1)'` (Test 13) |
| **FR-6.1** | Telemetry callback invocation | `'emits onRetry telemetry callback with correct attempt, error, and delayMs'` (Test 16) |
| **FR-6.2–3**| Telemetry sync/async error suppression | `'onRetry synchronous exception is suppressed and retry proceeds'` (Test 17), `'onRetry async rejection is suppressed and retry proceeds'` (Test 18) |
| **FR-7** | Backward compatibility | `'charges the customer'` (Test 1), `'records each renewal'` (Test 24), `'recovers from a transient timeout during renewal under mock timers'` (Test 25) |
| **NFR-1** | Bounded dispatch & latency | `'succeeds after up to 3 retries on repeated timeouts'` (Test 7), `'fails with GatewayTimeoutError when all 3 retries are exhausted and attaches idempotencyKey'` (Test 8) |
| **NFR-2** | Test determinism & suite speed ($\le 150\text{ ms}$) | Native Node test runner execution gate (`npm test`), `'executes default sleep with mock timers without wall-clock delay'` (Test 23), `'recovers from a transient timeout during renewal under mock timers'` (Test 25) |
| **NFR-3** | Security & PII sanitation | `'emits onRetry telemetry callback with correct attempt, error, and delayMs'` (Test 16) |
| **NFR-4** | Zero external dependencies | `package.json` diff verification gate |
| **NFR-5** | Accessibility & Internationalization | `N/A: Internal backend domain service with no presentation layer, user interface, or localized text.` |

## 11. Observability & Operability

- **Runtime Telemetry Interface**:
  - `chargeCustomer` exposes an explicit telemetry callback contract:
    ```typescript
    options.onRetry?: (event: { attempt: number, error: GatewayTimeoutError, delayMs: number }) => void
    ```
  - Upstream callers can pass an `onRetry` handler to emit structured logs or increment metrics counters (e.g., `checkout_gateway_retries_total{attempt="1"}`).
  - `onRetry` is executed without awaiting, wrapped via `Promise.resolve(ret).catch(() => {})`, and any exception is swallowed to ensure observability code never blocks or crashes payment execution.
  - *Scope Clarification*: This repository ships the `onRetry` contract and error attribution, but ships no active production telemetry sink or log collector.
- **Universal Error Attribution for Reconciliation**:
  - Whenever `gateway.charge` rejects (timeout exhaustion, card decline, HTTP 409, HTTP 500, raw `ECONNRESET`), or when retries terminate due to hook failure (`sleep` or `random`), the error returned to the caller carries the exact idempotency key on `err.idempotencyKey`.
  - If the rejection is non-extensible, null, or a primitive, it is wrapped in a `GatewayError('gateway call failed')` with `cause: err` and `err.idempotencyKey` attached.
  - Upstream callers and dead-letter queues can inspect `err.idempotencyKey` to perform safe ledger reconciliation with the gateway without guessing or risking double charges.
- **SLI / SLO Impact**:
  - *SLI (Checkout Availability)*: Ratio of successful charge completions / total charge requests.
  - *Impact*: Direct improvement by converting transient gateway transport timeouts into successful charges.
- **Runbook & Operational Response**:
  - *Symptom*: Spikes in exhausted `GatewayTimeoutError` rejections or non-timeout `GatewayError` rejections.
  - *Root Cause*: Severe degradation, outage, or in-flight congestion of the downstream payment gateway.
  - *Immediate Action*: Check gateway status. If down, activate checkout maintenance notice.
  - *Reconciliation Protocol*: Exhausted timeouts and non-timeout errors on retries leave charges in an indeterminate state (`docs/gateway.md:15-16`, UC-03). Do NOT issue automatic retries with fresh idempotency keys without reconciling against gateway transaction records using `err.idempotencyKey`.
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
1. **Idempotency Key Preservation & Universal Error Attribution**: A single idempotency key is established for the invocation lifecycle (either caller-supplied or generated via `randomUUID()`) and reused across all retries. Every error resulting from gateway interaction—including timeout exhaustion, card declines, HTTP 409/500, raw `ECONNRESET` transport failures, or hook failures (`sleep` or `random`)—carries `err.idempotencyKey = idempotencyKey`. If a caught rejection is non-extensible, null, or a primitive, it is safely wrapped in `GatewayError('gateway call failed')` with `cause: err` and `idempotencyKey` set, preventing strict-mode `TypeError` crashes and equipping callers with a deterministic handle for ledger reconciliation.
2. **Jittered Exponential Backoff & Clamping**: Retries are scheduled with exponential backoff, full jitter, and strict clamping (base delays: 100ms, 200ms, 400ms, bounded by 700ms total) to avoid thundering-herd congestion on the overloaded gateway.
3. **Dependency Injection for Determinism**: `sleep` and `random` are injectable via `options`, allowing unit tests to run with instant zero-delay resolvers and seeded pseudo-randomness for 100% deterministic test runs. Default timer paths are verified via Node.js `mock.timers` with isolated APIs (`apis: ['setTimeout']`), preventing event loop deadlocks.
4. **Boundary Validation & Fail-Closed Safety**: Caller-provided keys and hook functions are validated pre-flight to prevent malformed inputs from reaching the transport layer. In accordance with card scheme rules and Chief Architect Ruling R1, card declines (`CardDeclinedError`), generic `GatewayError` (such as HTTP 400, 409, 500), and raw transport disconnects (`ECONNRESET`) fail fast immediately on the attempt that produced them without retrying.
5. **Robust Hook Error Handling**: If `options.random()` throws synchronously during backoff calculation, or if `options.sleep()` throws or rejects, `chargeCustomer` stops retrying, attaches `err.idempotencyKey`, and rethrows the preceding `GatewayTimeoutError`. Telemetry callbacks via `onRetry` are executed synchronously without awaiting, wrapped via `Promise.resolve(ret).catch(() => {})`, and synchronous throws are suppressed so observability issues never block payment execution.
6. **Explicit Scope & Residual Risk (Ruling R2, UC-01, UC-05)**: In accordance with Ruling R2, the PRD explicitly acknowledges that reuse of one `Idempotency-Key` per invocation avoids duplicate charges only if the external, unverified deduplication claim at `docs/gateway.md:16-18` (UC-01) holds. In addition, integration guidelines document the requirement that upstream checkout callers budget at least $4T_{\text{transport}} + 700\text{ ms}$ (UC-05).

### Expected Business & Architectural ROI
1. **Revenue Protection**: Transparently recovers transient peak-hour gateway timeouts without requiring customer intervention or manual re-clicks.
2. **Elimination of Double-Billing Exposure**: Reuses one `Idempotency-Key` per invocation; avoiding a second charge depends on the unverified gateway dedup claim (UC-01), and equips callers with `err.idempotencyKey` on all gateway error outcomes for post-failure reconciliation.
3. **Zero Dependency Bloat & Deterministic Suite**: Implemented purely with Node.js built-ins. Full 25-test suite executes within the strict performance gate ($\le 150\text{ ms}$, measured against baseline $\sim 46\text{ ms}$ on Node v26.10.0) with zero network or timer flakiness.
4. **Instant Reversibility**: Pure application change with zero database migrations and immediate git-revert capability.

This revised specification resolves all objections raised by the Chief Engineer, adheres strictly to Chief Architect Rulings R1 and R2, and complies fully with the Project Constitution and Engineering Standards.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: "Universal" key attribution can't be implemented for some rejections, and the most common unknown-outcome case besides a timeout is untested (Constitution §2, §3, §4; 02 Coding Practices §5).
**Status**: Adopted in full; draft updated.
- **Analysis & Codebase Verification**: 
  - The Chief Engineer is empirically correct. In `src/billing.js:1`, `'use strict'` is declared. Under JavaScript strict mode, direct property assignment (`err.idempotencyKey = idempotencyKey`) throws a synchronous `TypeError` if `err` is a primitive value (e.g. string `'ECONNRESET'`), `null`, `undefined`, or a non-extensible object (`Object.freeze(...)`).
  - Furthermore, `src/gateway.js:24` executes `throw err;` on any non-ETIMEDOUT rejection without wrapping it in a `GatewayError`. A raw transport failure such as a connection reset (`code: 'ECONNRESET'`) is a standard `Error` instance passed through directly. While standard `Error` objects are extensible, raw transport errors represent the most critical unknown-outcome state following a transport timeout. Under Chief Architect Ruling R1, only `GatewayTimeoutError` is retryable; all other errors must fail fast on the attempt that produced them while ensuring the caller receives the idempotency key for ledger reconciliation.
- **Adopted Changes**:
  1. **FR-5 Safe Key Attribution & Non-Extensible Error Wrapping**: Updated FR-5 to mandate that if `gateway.charge` rejects with an extensible object (`err !== null && typeof err === 'object' && Object.isExtensible(err)`), `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` and rethrows `err`. If the caught rejection is a non-object or non-extensible object (`err === null || typeof err !== 'object' || !Object.isExtensible(err)`), `chargeCustomer` MUST reject with a new `GatewayError('gateway call failed')` that has `cause: err` and `idempotencyKey = idempotencyKey` set, halting all further retries.
  2. **Additive Test Helper Update (`test/fake-transport.js`)**: Added a `'reset'` outcome to `test/fake-transport.js` that throws `new Error('connection reset')` with `code: 'ECONNRESET'`.
  3. **Two New Unit Tests in `test/billing.test.js`**:
     - **Test 12**: `does not retry on raw transport error (ECONNRESET) following a timeout and attaches idempotencyKey` (`fakeTransport(['timeout', 'reset'])` asserts immediate termination with `t.calls.length === 2`, error code `'ECONNRESET'`, and `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`).
     - **Test 13**: `wraps non-extensible rejection in GatewayError with cause and attaches idempotencyKey` (transport rejecting with a frozen error asserts rejection with `GatewayError('gateway call failed')`, `err.cause` set to the frozen error, `err.idempotencyKey` set, and `t.calls.length === 1`).
  4. **Test Counts & Traceability Update**: Updated all test counts across the PRD from 23 to 25 (23 in `test/billing.test.js` + 2 in `test/renewals.test.js`), updating the Success Metrics table, Deliverables, NFR-2, the Regression Verification Gate, the 12-Point Checklist, and the Traceability Matrix.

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