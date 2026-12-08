# Response to Objections

The Council Lead has reviewed the Chief Engineer's technical verdict and audit findings against commit `e0995f4fb4860bf73899f0804e0aebedbb7d0310`. The Chief Engineer's empirical findings are rigorous, accurate, and supported by codebase citations. All 10 objections and smaller points are accepted in full and incorporated into Council Draft v2 below.

### 1. Zero Duplicate Charges Scope & Renewal Deduplication
- **Finding Accepted**: Generating the idempotency key solely inside `chargeCustomer` without caller persistence prevents duplicates within one function invocation, but does not prevent duplicate charges if checkout is retried by hand after 4 timeouts, or when `renewDue` ([src/renewals.js#L6-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L6-L14)) retries tomorrow.
- **Adopted Changes**:
  1. Updated `chargeCustomer` to accept `options.idempotencyKey`. If provided, it is reused across all retries; if omitted, a single UUID is generated prior to attempt 1.
  2. Updated `chargeCustomer` to attach the active `idempotencyKey` onto the thrown `GatewayTimeoutError` (`err.idempotencyKey = idempotencyKey`) when retries exhaust, enabling upstream callers (such as the external checkout handler referenced at [src/billing.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L5)) to capture and reuse the key on manual or background retries.
  3. Expanded scope to include `src/renewals.js` and updated `renewDue` to pass a deterministic idempotency key per subscription period: `` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``. When a renewal times out, `sub.currentPeriodEnd` is not advanced, ensuring tomorrow's run submits the exact same key.
  4. Added a dedicated test in `test/renewals.test.js` proving two sequential `renewDue` runs on a failed renewal period pass the exact same `Idempotency-Key` header.
  5. Reframed the guarantee from a blanket claim to: *"Zero duplicate charges within a single `chargeCustomer` invocation lifecycle, zero duplicate charges across recurring renewal runs via period-deterministic keys, and caller-enabled deduplication for external checkout flows via `err.idempotencyKey`."*

### 2. Backoff, Jitter, and In-Process Delay Specification
- **Finding Accepted**: Defaulting `sleepFn` to null creates back-to-back POST storms against an already congested gateway during peak hours. Worst-case latency and delay algorithms were unspecified.
- **Adopted Changes**:
  1. Specified the exact production exponential backoff with full jitter:
     - Base delay: `baseDelayMs = 100` ms.
     - Backoff factor: 2.
     - Cap: `maxDelayMs = 1000` ms.
     - For retry attempt $k \in \{1, 2, 3\}$: $D_k = \min(\text{maxDelayMs}, \text{baseDelayMs} \times 2^{k-1})$. The delay applied is $\lfloor \text{randomFn}() \times D_k \rfloor$ (full jitter).
  2. Made `randomFn` (`() => number`, defaulting to `Math.random`) and `sleepFn` (`(ms) => Promise<void>`) injectable in `options`.
  3. In unit tests, `sleepFn` is injected as a synchronous spy `(ms) => { delays.push(ms); return Promise.resolve(); }` with deterministic `randomFn: () => 1.0`, ensuring 0ms wall-clock test latency and 100% determinism.
  4. Explicitly stated worst-case checkout wait time: $4 \times T_{\text{transport\_timeout}} + 700\text{ ms}$ (maximum theoretical delay sum: $100 + 200 + 400 = 700\text{ ms}$). Noted that $T_{\text{transport\_timeout}}$ is unconfigured in this repository and owned by the external transport.
  5. Added a test in `test/billing.test.js` asserting the exact delay sequence with injected spy hooks.

### 3. Test Case 1 Order-Dependent ID Assertion
- **Finding Accepted**: Asserting `id: 'ch_1'` fails because `test/fake-transport.js:2` holds a mutable module-level counter `let next = 1` that is not reset across tests in `test/billing.test.js`.
- **Adopted Changes**: Removed hardcoded `ch_1` assertions. Test case 1 now asserts on `charge.amountCents === 2500`, `charge.customerId === 'cus_1'`, and verifies `charge.id` matches the transport's last returned charge payload (`/^ch_\d+$/`).

### 4. Fake Transport Scope & HTTP 500 Handling
- **Finding Accepted**: `test/fake-transport.js` only handled `'timeout'` and `'decline'`, falling through to HTTP 201 for any other string. HTTP 500 or transport error tests could not execute without modifying `test/fake-transport.js`.
- **Adopted Changes**:
  1. Added `test/fake-transport.js` to In Scope.
  2. Extended `fakeTransport` to support `'server_error'` (returning `{ status: 500, body: { message: 'Internal Server Error' } }`) and `'network_error'` (throwing `Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })`).
  3. Added an explicit guard throwing on unrecognized script outcomes (`Unknown fakeTransport script outcome: ${outcome}`) to prevent silent passes on typos.
  4. Added test cases in `test/billing.test.js` proving HTTP 500 and non-`ETIMEDOUT` network errors (`ECONNRESET`) fail immediately with 0 retries (exactly 1 call).

### 5. RangeError Asynchronous Rejection & Parameter Validation
- **Finding Accepted**: `chargeCustomer` is declared `async` ([src/billing.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L7)), returning a rejected promise rather than throwing synchronously. Parameter validation for `options` was missing.
- **Adopted Changes**:
  1. Reworded FR-3 to state: *"MUST reject with `RangeError` (as a rejected Promise) and dispatch 0 transport calls"*.
  2. Added assertion `assert.equal(t.calls.length, 0)` for invalid `amountCents` (`0`, `-100`).
  3. Added parameter validation in `chargeCustomer`:
     - `options.maxRetries`: must be an integer between 0 and 3 inclusive; rejects with `RangeError` otherwise.
     - `options.idempotencyKey`: if supplied, must be a non-empty string; rejects with `TypeError` otherwise.
  4. Added unit tests proving parameter validation rejections make 0 transport calls.

### 6. Bounded `maxRetries` & Renewal Kill Switch
- **Finding Accepted**: `maxRetries` had no upper or lower boundary check, permitting unbounded retries. `renewDue` lacked options pass-through for kill-switch activation.
- **Adopted Changes**:
  1. Enforced strict bounds: `maxRetries` must satisfy `Number.isInteger(maxRetries) && maxRetries >= 0 && maxRetries <= 3`. Values outside this range reject with `RangeError`.
  2. Updated `renewDue` signature to accept `options = {}` and pass it down to `chargeCustomer` (`{ ...options, idempotencyKey }`), allowing operators to pass `{ maxRetries: 0 }` as an immediate kill switch for renewal runs.
  3. Explicitly documented that no centralized environment-variable switch exists in this codebase; kill switching is caller-driven via options. Added test verifying `{ maxRetries: 0 }` stops immediately on timeout after 1 attempt.

### 7. Observability Reality, Injectable `onRetry`, and SLI Correction
- **Finding Accepted**: Draft v1 promised logger statements, SLIs, and P2 alerts that had no backing implementation in the repository (violating Constitution Law 4). Furthermore, the per-attempt SLI ratio degraded under retry.
- **Adopted Changes**:
  1. Added Functional Requirement FR-5: Added an injectable `options.onRetry({ attempt, error, idempotencyKey, delayMs })` callback to `chargeCustomer`, fired before each retry delay and call.
  2. Added a test in `test/billing.test.js` verifying that `onRetry` is invoked with exact attempt metadata.
  3. Relegated production log aggregators, OpenTelemetry exporters, and P2 alerts to external system scope.
  4. Redefined the SLI at the business/purchase boundary: $\text{SLI} = \frac{\text{successful\_purchases}}{\text{total\_purchase\_requests}}$, which monotonically improves when transient retries succeed.

### 8. NFR Measurability, Corrected Math, and Correlated Congestion
- **Finding Accepted**: "≥ 99.5% checkout completion" had no repo telemetry; `< 0.5ms overhead` had no measurement tool; the 200ms suite gate was prone to CI jitter; $0.1^4 = 0.0001$ represents a 99.9% reduction (not 90%); and timeouts during peak congestion are correlated rather than independent.
- **Adopted Changes**:
  1. Corrected reliability calculation: $0.1^4 = 0.0001$ is a 99.9% theoretical reduction under independent failure models.
  2. Formally noted that peak-hour gateway timeouts are correlated due to queue buildup, invalidating independence assumptions.
  3. Reclassified checkout conversion and latency overhead to "Expected Business Outcomes & Design Characteristics", keeping binding NFRs strictly to in-repo verifiable metrics ($O(1)$ memory allocation, deterministic zero-sleep test execution).
  4. Set the test suite gate strictly to exit code 0 (`npm test` passes 100%), with test duration advisory (< 500ms).

### 9. Relabeling Decisions, Architect Ruling R1, and ADR Placement
- **Finding Accepted**: Draft v1 erroneously labeled an internal design choice as "Architect Ruling 1". S-03 §4 mandates ADRs reside in `/docs/adrs/`.
- **Adopted Changes**:
  1. Relabeled the design choice as "Design Choice 1".
  2. Recorded the binding **Chief Architect Ruling R1** on the external contract baseline.
  3. Specified the creation of `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` under 150 lines, adhering to S-03 §4, and included it in the scope and traceability matrix.

### 10. External Contract Boundary vs Circular Verification
- **Finding Accepted**: Simulating deduplication inside `fakeTransport` is circular and cannot verify the behavior of the external gateway.
- **Adopted Changes**:
  1. In compliance with Chief Architect Ruling R1, dropped fake deduplication as a verification gate.
  2. Pinned the verification boundary strictly to what this repository controls: asserting that `chargeCustomer` transmits identical `Idempotency-Key` headers across all attempts and that `renewDue` passes deterministic renewal keys.
  3. Kept external 24-hour gateway deduplication cataloged under `## Unverified Claims`.

### Smaller Points
- **Version & Private Package**: Included `package.json` in scope to bump `version` to `1.5.0` for internal workspace change tracking, explicitly noting `"private": true`.
- **Attempt Terminology**: Clarified attempt indexing: Attempt 1 is the initial call; Attempts 2, 3, and 4 are Retries 1, 2, and 3. Total attempts $\le \text{maxRetries} + 1$.