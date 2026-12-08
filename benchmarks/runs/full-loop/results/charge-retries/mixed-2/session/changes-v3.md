# Response to Objections

### Objection 1: 24-Hour Gateway Deduplication Window & Multi-Day Renewal Double-Charge Hazard
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: `docs/gateway.md:16` explicitly specifies: *"The gateway deduplicates on the `Idempotency-Key` header for 24 hours: a request with a new key is a new charge."* Concurrently, `src/renewals.js:6-7` documents that a failed renewal is retried on *"tomorrow's run"* and continues until cancelled after 4 days. If an initial renewal attempt on Day 1 times out but was executed by the gateway, a Day 2 attempt dispatched $>24\text{ hours}$ later will be treated by the gateway as a brand-new charge despite carrying the identical `renewal:<sub.id>:<periodEnd>` key.
- **Changes Made**:
  1. Narrowed every renewal deduplication guarantee across the Executive Summary, Guardrail Metrics, Risks, ADR-001, Invariants, and Core Architectural Guarantees to explicitly state: *"same-period renewal runs that start within the gateway's 24-hour dedup window of the first attempt"*.
  2. Documented as a residual risk under **Risks & Mitigations**: multi-day renewal double-billing if a timed-out attempt succeeded server-side and tomorrow's run starts $>24\text{ hours}$ later. Preventing double-charges beyond 24 hours requires a transaction lookup or reconciliation endpoint (`GET /v2/charges/:id` or query by key), which `src/gateway.js` does not currently expose. This is formally flagged as out-of-scope and slated for a follow-up reconciliation task.
  3. Updated Unverified Claim 1 in the PRD with this exact 24-hour temporal boundary and residual risk.

---

### Objection 2: Universal Post-Call Attachment of `err.idempotencyKey` Across All Failure Paths
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: In Draft v2, FR-2 attached `err.idempotencyKey` only upon exhausting retries with `GatewayTimeoutError`. However, if Attempt 1 times out (where the gateway may have processed the payment) and Attempt 2 fails immediately on an unretryable error—such as an HTTP 500 `GatewayError` (`src/gateway.js:27`), an unhandled transport failure like `ECONNRESET` (`src/gateway.js:24`), or a `CardDeclinedError` (`src/gateway.js:26`)—the caller received a bare error without the idempotency key. Without that key, external checkout handlers cannot determine or reuse the key on manual retries, defeating double-billing prevention.
- **Changes Made**:
  1. Updated FR-2 and FR-3: `chargeCustomer` MUST attach `err.idempotencyKey = idempotencyKey` to *every* error thrown after at least one transport call has been dispatched (including `GatewayTimeoutError`, `GatewayError`, `CardDeclinedError`, or transport failures). It MUST NOT attach `idempotencyKey` to 0-call argument validation rejections (`RangeError`, `TypeError`).
  2. Added test `['timeout', 'server_error']`: asserts exactly 2 calls, rejection with `GatewayError` (`status === 500`), and `err.idempotencyKey` strictly matching the transport header.
  3. Added test `['timeout', 'decline']`: asserts exactly 2 calls, rejection with `CardDeclinedError`, immediate abort with no third call, and `err.idempotencyKey` strictly matching the transport header.
  4. Updated Test 10 (`maxRetries: 0` kill-switch): asserts `err.idempotencyKey` is attached to the 1-call timeout rejection.

---

### Objection 3: Robust Exception Handling and Validation for `onRetry` and Hook Parameters
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: If `options.onRetry` is invoked synchronously and throws an unhandled error, an unguarded retry loop aborts prematurely, converting a transient network retry into a fatal payment failure due to a logging bug. This violates Constitution Law 4 (Verifiable Telemetry) and degrades checkout reliability. Furthermore, asynchronous return values from `onRetry` must not stall backoff execution.
- **Changes Made**:
  1. Updated FR-5: Specified that `options.onRetry` is called synchronously and its return value is ignored (not awaited). Any error thrown by `onRetry` is caught and swallowed internally, ensuring observer errors never alter retry flow or reject the charge.
  2. Updated FR-4: Added strict parameter validation for injected hooks: if provided, `options.sleepFn`, `options.randomFn`, and `options.onRetry` MUST be functions. Any non-function value rejects immediately with `TypeError` and 0 transport calls.
  3. Added test: `onRetry` throws `Error('logger failure')`; asserts retry sequence completes successfully with 2 calls.
  4. Added test: non-function hooks reject with `TypeError` and 0 transport calls.

---

### Objection 4: Renewal Test Determinism and Explicit Signature Position for `options` in `renewDue`
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: In `src/renewals.js:9`, the current function signature is `renewDue(gateway, subscriptions, now = Date.now(), log = () => {})`. If `options` is not placed as the 5th parameter, existing callers (such as `test/renewals.test.js:15`) would break. Furthermore, tests executing `renewDue` without passing `{ sleepFn: async () => {} }` trigger real `setTimeout` delays with `Math.random` backoff, violating the Determinism Mandate and ISO/IEC 25010 testing standards. Additionally, `renewDue` must ensure its period-deterministic key strictly overrides any caller-supplied `options.idempotencyKey`.
- **Changes Made**:
  1. Updated FR-6: Defined the signature as `renewDue(gateway, subscriptions, now = Date.now(), log = () => {}, options = {})`. `options` is strictly the 5th parameter.
  2. Updated FR-6: `renewDue` constructs `{ ...options, idempotencyKey: `renewal:${sub.id}:${sub.currentPeriodEnd}` }`, ensuring the deterministic renewal key strictly overrides any `options.idempotencyKey`.
  3. Updated Tests 12 and 13: Both tests explicitly pass `{ sleepFn: async () => {} }` to eliminate all real-time delay.
  4. Updated Test 12: Asserts that passing `{ idempotencyKey: 'caller-override', sleepFn: async () => {} }` into `renewDue` is overridden, and the transport calls record the deterministic renewal key.

---

### Objection 5: Realistic Backoff Jitter Tests & Boundary Clarifications
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: `Math.random()` returns values in $[0, 1)$, meaning $1.0$ is mathematically impossible in production. Using `randomFn = () => 1.0` tests an unreachable boundary. Additionally, for `maxRetries <= 3`, the maximum base delay is $D_3 = 100 \times 2^2 = 400\text{ms} < 1000\text{ms}$, meaning the $1000\text{ms}$ cap is an architectural safety ceiling rather than an active clamp.
- **Changes Made**:
  1. Updated FR-5 and Test 11: Shifted deterministic test verification to `randomFn = () => 0.5` (yielding exact integer delays $[50, 100]$) and `randomFn = () => 0` (yielding exact delays $[0, 0]$).
  2. Clarified in FR-5 and NFR: Documented that `maxDelayMs = 1000` is an upper safety guardrail that is never reached while `maxRetries <= 3` ($D_k \le 400\text{ms}$).
  3. Updated Test 10 (`maxRetries: 0`): Asserts `err.idempotencyKey` matches `calls[0].headers['Idempotency-Key']`.

---

### Smaller Points & Traceability Adjustments
- **Traceability Matrix**: Explicitly labeled target line numbers as *"approximate, post-implementation"*.
- **Sequential Renewal Job Latency Impact**: Documented under **Risks & Mitigations**: because `renewDue` processes subscriptions sequentially via `for (const sub of subscriptions)` (`src/renewals.js:11-14`), $N$ due subscriptions experiencing persistent timeouts incur an aggregate renewal job latency bounded by $N \times (4 \times T_{\text{transport\_timeout}} + 0.7\text{s})$.