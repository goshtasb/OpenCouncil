# Response to Objections

### Concern 1: Unverified Gateway Deduplication vs. In-Repo Test Double Replay (Traceability FR-2 Boundary)
- **Status**: Adopted.
- **Evidence & Action**:
  - The repository's test transport (`test/fake-transport.js:8-15`) currently generates a new ID on every call and ignores headers. In-repo merge coverage can only prove that `chargeCustomer` preserves the `Idempotency-Key` header across retries and returns the stored charge object when the test double replays an existing charge body upon seeing that key.
  - Upstream gateway deduplication for 24 hours (`docs/gateway.md:16-18`) cannot be proven within this checkout and is an unverified external claim.
  - Rewrote the RFC 2119 statement in the Traceability Matrix for `FR-2 (Boundary)` to:
    `MUST return replayed charge body when transport double replays existing charge body on matching Idempotency-Key (in-repo merge coverage for test double replay; upstream gateway deduplication per docs/gateway.md:16-18 remains an unverified external residual)`.
  - Updated Test Plan Repro Test 2, Implementation Deliverables, Solution & Scope, Success Metrics, Risks & Mitigations, and Executive Summary to explicitly distinguish in-repo test double replay merge coverage from the unverified external gateway deduplication residual.

### Concern 2: Injected Sleep Rejection Propagation (FR-6 & Test 12d/e)
- **Status**: Adopted.
- **Evidence & Action**:
  - In Draft v8, Test 12d only asserted that a synchronous throw from injected `random` propagated to the caller and stopped further attempts. A flawed implementation that wrapped `await sleep` in a `try/catch` and ignored or swallowed rejections would still have satisfied Test 12d.
  - Extended Test 12 in the Test Plan (`test/billing.test.js`) into two distinct test cases:
    - `Test 12d` covers synchronous throws from injected `random` (e.g. `() => { throw new Error('rng failure'); }`), asserting immediate rejection with `calls.length === 1`.
    - `Test 12e` explicitly asserts rejection from injected `sleep`: with script `['timeout', 'ok']`, injected `sleep = async () => { throw new Error('sleep rejection'); }`, and `random = () => 0.5`, executing `chargeCustomer` asserts that the returned promise rejects with `Error('sleep rejection')` unchanged, and `t.calls.length === 1` (verifying attempt 2 is never dispatched).
  - Updated FR-6, Implementation Deliverables, and the Traceability Matrix row `FR-6 (Injected Helper Failure)` to explicitly cite both Test 12d and Test 12e, guaranteeing that neither `random` throws nor `sleep` rejections can be swallowed.

### Concern 3: Runbook Idempotency-Key Gateway Lookup Scope & Renewal Key Discard
- **Status**: Adopted.
- **Evidence & Action**:
  - Per Chief Architect Ruling R1, `src/renewals.js` remains unmodified. At `src/renewals.js:14`, `renewDue` invokes `chargeCustomer(gateway, sub.customer, sub.priceCents)` using the 3-argument signature without passing `options.log`.
  - Consequently, `chargeCustomer` defaults `options.log` to a no-op sink, emitting no events. When retries exhaust, `chargeCustomer` rethrows `GatewayTimeoutError`, which carries only standard gateway error properties (`name`, `status`, `message`). The minted `idempotencyKey` is local to the function frame and is discarded from memory upon rejection.
  - Furthermore, `src/renewals.js:18` logs only `log('renewal ' + sub.id + ' failed: ' + err.name)`. No idempotency key is ever recorded or exposed on the renewal path.
  - Updated Observability & Operability -> Runbook to:
    1. Restrict the operator investigation procedure requiring an `idempotencyKey` gateway lookup strictly to invocations where the caller passed `options.log` and the `billing_charge_retry_exhausted` event was emitted (such as the checkout route handler once wired per Unverified Claims #5).
    2. Explicitly state that on the renewal path (`src/renewals.js:14`), because `renewDue` uses the 3-argument signature without `options.log`, no event is emitted, `GatewayTimeoutError` carries only standard gateway error fields, and the minted `idempotencyKey` is discarded from memory upon rejection.
    3. Explicitly state that operators cannot query the gateway by idempotency key for failed renewals; any duplicate-charge risk on a subsequent run (such as tomorrow's renewal run) is governed by Chief Architect Ruling R1 as an accepted pre-existing residual under `gateway.charge`'s `randomUUID()` default (`src/gateway.js:17`).
  - Aligned Checklist Point 7, Executive Summary Safeguard 7, Telemetry Emission Model, and Risks & Mitigations accordingly.