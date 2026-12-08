# Response to Objections

The Council Lead has reviewed the Chief Engineer's eight objections against the active repository (`8d8d50d`), the test runtime, and the binding Chief Architect Ruling R1. Every objection is adopted in full with verified codebase citations.

### Objection 1: Duplicate Charge Risk Overstatement & Terminal Exhaustion
- **Adopted**: Withdrew all absolute claims of "zero risk of duplicate billing", "absolute immunity", and "mathematically eliminates double billing".
- **Evidence & Refinement**: The Chief Engineer is correct: per `docs/gateway.md:15-16`, a transport timeout leaves the transaction outcome indeterminate at the gateway. While reusing an idempotency key guarantees deduplication across the attempts within a single `chargeCustomer` invocation, rethrowing `GatewayTimeoutError` on exhaustion (after 4 attempts) returns an unknown state to the caller. If the caller (or customer) subsequently initiates a separate `chargeCustomer` call without a stable caller-supplied key, a new `randomUUID()` is generated, creating a duplicate charge risk.
- **Action**: Stated the residual risk explicitly in Problem Statement, Risks & Mitigations, ADR-001, and Executive Summary. Updated the Duplicate Charge Rate metric to "Reduced during bounded retry execution; residual risk remains only upon 4-attempt exhaustion". Formally recorded a stable per-period idempotency key for `renewDue` (`src/renewals.js:14`) as a recommended architectural follow-up outside the current task scope.

### Objection 2: Unverified Gateway Deduplication & In-Flight Collisions
- **Adopted**: Relabeled UC-01 and UC-03 in `## 2. Unverified Claims` as unverified external claims pinned only on our side by sending identical `Idempotency-Key` headers.
- **Evidence & Refinement**: The gateway deduplication SLA (`docs/gateway.md:16-18`) cannot be verified inside this repository because `test/fake-transport.js:13` allocates a new `ch_${next++}` on every call. Furthermore, in-flight retries arriving while the initial attempt is still processing may yield non-timeout errors (e.g., HTTP 409 Conflict).
- **Action**: Incorporated Chief Architect Ruling R1: any non-timeout `GatewayError` on a retried key is treated as terminal and fails closed per Constitution §2. Added a unit test with a key-aware fake transport confirming that when the gateway deduplicates, a single charge object is returned across a timeout and retry. Documented same-key-in-flight behavior as an open operational risk.

### Objection 3: Overloaded Gateway & Backoff Schedule with Injectable Delay
- **Adopted Path A**: Specified a bounded exponential backoff schedule with jitter (base delays: 100ms, 200ms, 400ms with jitter), executed via an injectable `sleep` dependency (`options.sleep`).
- **Evidence & Refinement**: Immediate retries during peak hours risk compounding gateway saturation. To maintain zero test flakiness and adhere to S-02 §2 (Functional Core / Imperative Shell) and Industry Standard 4 (deterministic suites without unmocked wall-clock delays), `chargeCustomer` accepts an injectable `sleep` function defaulting to `(ms) => new Promise(resolve => setTimeout(resolve, ms))`. Test suites inject `sleep: () => Promise.resolve()`, keeping test execution under $1\text{ ms}$ per test.
- **Action**: Added backoff specification to FR-2, documented total worst-case latency bound ($4 \times T_{\text{transport}} + 700\text{ ms}$), and added `options.sleep` to the public API contract.

### Objection 4: Idempotency Key Boundary Validation & Options Object Pattern
- **Adopted**: Replaced the 4th positional parameter with an options object `chargeCustomer(gateway, customer, amountCents, options = {})` accepting `{ idempotencyKey, sleep, onRetry }`.
- **Evidence & Refinement**: Verified that passing `null`, `''`, or non-string values to `GatewayClient.charge` sends malformed headers (e.g., `{"Idempotency-Key":null}`), which would cause unrelated requests to collide under the gateway's 24-hour cache.
- **Action**: Added strict boundary validation in FR-1: if `options.idempotencyKey` is provided, it MUST be a non-empty string (`typeof === 'string' && idempotencyKey.trim().length > 0`), otherwise `chargeCustomer` throws `TypeError` before dispatching to the transport. Added test asserting `TypeError` and `t.calls.length === 0`.

### Objection 5: Unverifiable Telemetry & OpenTelemetry Claims
- **Adopted**: Removed speculative references to OpenTelemetry, unmeasured baseline metrics, and external gateway audit logs.
- **Evidence & Refinement**: Constitution §4 requires telemetry to match runtime reality. Because this repository lacks an HTTP transport or APM instrumentation, operability must be provided via an explicit in-process contract, mirroring the `log` callback in `src/renewals.js:9`.
- **Action**: Introduced `options.onRetry({ attempt, error, delayMs })` callback hook (defaulting to a no-op). Added test asserting that `onRetry` is called with exact attempt counts, error instances, and scheduled delay. Aligned §11 strictly to this verifiable interface.

### Objection 6: Test Helper Scope, Pre-Flight Validation, and Error Differentiation
- **Adopted**: Brought `test/fake-transport.js` into scope for an additive `'error500'` outcome.
- **Evidence & Refinement**: Restated FR-5 to clarify that `RangeError` on invalid amount (`src/billing.js:8`) and `TypeError` on invalid idempotency key are thrown synchronously by `chargeCustomer` prior to any gateway call. Committed strictly to `err instanceof GatewayTimeoutError` (`src/errors.js:6`) across all specifications.
- **Action**: Added test verifying bad amount asserts `t.calls.length === 0`. Added test verifying timeout followed by card decline rejects with `CardDeclinedError` and asserts `t.calls.length === 2`. Added test for non-timeout gateway error (`'error500'`) rejecting with `GatewayError` and asserting `t.calls.length === 1`.

### Objection 7: Unmeasurable NFRs & Suite Timing Reconciliation
- **Adopted**: Replaced unverifiable memory and execution time micro-budgets with verifiable algorithmic complexity: $O(1)$ auxiliary space and bounded dispatch count (maximum 4 dispatches).
- **Evidence & Refinement**: Reconciled the test suite execution budget to a single verifiable number: $\le 150\text{ ms}$ on `npm test` (baseline measured at 45–65 ms across Node v20+ / Node v26). Downgraded branch coverage from an unenforced hard CI gate to a quality signal verified by explicit test case assertions across all branches in `test/billing.test.js`.
- **Action**: Updated NFR-1, NFR-2, and Success Metrics table to reflect these empirical bounds.

### Objection 8: Documentation Deliverables & S-01 Architecture Applicability
- **Adopted**: Added `/docs/adrs/ADR-001-charge-timeout-retries.md`, `docs/gateway.md`, and JSDoc in `src/billing.js:3-6` to explicit deliverables.
- **Evidence & Refinement**: Clarified that Project Engineering Standard S-01's `features/` directory layout is `N/A` for this repository's flat `src/` layout, while module boundary rules are strictly enforced at the module export interface (`src/billing.js`).
- **Action**: Updated §6 Architecture Compliance, §8 ADR deliverable path, and documentation sections.