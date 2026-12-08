# Response to Objections

1. **Telemetry Sink & Caller Verification (Constitution §4; 12-pt #7)**:
   - **Resolution: Adopted (Recommendation a).** We keep the injected no-op default sink (`log = () => {}`) in `chargeCustomer` (`src/billing.js`), exactly matching the established pattern in `src/renewals.js:9`.
   - We updated the Observability & Operability section, PRD, and Unverified Claims to explicitly state:
     - Structured telemetry events (`billing_charge_retry`, `billing_charge_retry_exhausted`) are emitted conditionally if and only if the caller injects an `options.log` sink.
     - Per Chief Architect Ruling R1, `src/renewals.js:14` remains unmodified and passes no options; therefore, the renewal path emits no retry telemetry events (it continues emitting only its existing failure log at `src/renewals.js:18`).
     - Wiring `options.log` at the checkout route handler (`src/billing.js:5`) is classified as an out-of-repo release prerequisite owned by the Checkout Service Lead. Observability alerts and SLIs are documented as applicable to environments where this logger is wired.

2. **Telemetry Schema Inconsistency & Test 9 Payloads (12-pt #6)**:
   - **Resolution: Adopted.** We standardized on the single property name `attempt` across all occurrences: FR-6, NFR-4, Journey 3, Observability examples, and Test 9.
   - In `billing_charge_retry`, `attempt` represents the retry count ($1, 2, 3$). In `billing_charge_retry_exhausted`, `attempt: 4` represents the final failed attempt number.
   - NFR-4's allow-list strictly specifies `attempt` (and not `attempts`).
   - Both full JSON payloads are explicitly written out in Test 9, enabling exact schema and payload assertions.

3. **Production Path Testing with Defaults & Toolchain (02 Coding Practices §6; 12-pt #4)**:
   - **Resolution: Adopted.**
     - Added **Test 10** to `test/billing.test.js`: exercises the 3-argument signature `chargeCustomer(client, customer, amount)` with a `['timeout', 'ok']` script using Node's built-in `test.mock.timers` (`node:test`), verifying that default `setTimeout` and `Math.random` execute properly without sleeping real-world time.
     - Added a new test to `test/renewals.test.js`: exercises `renewDue` with `['timeout', 'ok']` to verify the behavioral shift (a timeout that previously yielded `ok: false` now recovers to `ok: true` with a valid `chargeId`), asserting `t.calls.length === 2` and matching `Idempotency-Key` headers on both calls.
     - Added `"engines": { "node": ">=20.4.0" }` as an explicit deliverable for `package.json` and documented the Node.js toolchain baseline.
     - Documented the sequential renewal latency inflation risk in the Risks table: during an outage, each due subscription encountering timeouts in `renewDue` (`src/renewals.js:11-21`) adds up to $3 \times T_{\text{transport}} + 700\text{ms}$ delay.

4. **Missing Tests, Benchmark Scoping & Accessor Naming (12-pt #6)**:
   - **Resolution: Adopted.**
     - Removed the unmeasured microbenchmark claim from NFR-1; NFR-1 is now scoped strictly to the test suite duration budget ($< 500\text{ms}$ on CI via `npm test`).
     - Added NFR-2 and NFR-3 to the Traceability Matrix: NFR-3 is mapped to Test 8 (UUIDv4 regex verification); NFR-2 ($O(1)$ memory, zero accumulator state) is mapped to a named static review check of `src/billing.js`.
     - Added support for the `'reset'` outcome (`code: 'ECONNRESET'`) in `test/fake-transport.js`, and added **Test 6b** to `test/billing.test.js` asserting immediate rejection on non-timeout transport errors after exactly 1 call.
     - Explicitly named the test double's storage accessor: `t.charges` exposes `chargesByKey` (`Map`), enabling the assertion `t.charges.size === 1` in Test 2.

5. **4th-Parameter Contract, Validation & JSDoc (01 Architecture §2.3; Constitution §7)**:
   - **Resolution: Adopted.**
     - Fixed the exact signature to `chargeCustomer(gateway, customer, amountCents, options = {})`.
     - Validated `options`: if `options !== undefined` and `(typeof options !== 'object' || options === null || Array.isArray(options))`, throws `TypeError('options must be an object')`.
     - Dropped string shorthand completely.
     - Enforced that if `options.idempotencyKey` is supplied, it must be a non-empty string that is not solely whitespace (`typeof options.idempotencyKey === 'string' && options.idempotencyKey.trim().length > 0`); otherwise, throws `TypeError('idempotencyKey must be a non-empty string')`.
     - Added updating the JSDoc at `src/billing.js:3-6` to the explicit deliverables list.

6. **Gateway Deduplication Qualification & In-Flight Races (docs/gateway.md:16-18)**:
   - **Resolution: Adopted.**
     - Reworded guarantees in the Executive Summary, Risks table, and Guardrail Metrics to state that duplicate charge prevention is *conditional on gateway deduplication (unverified, `docs/gateway.md:16-18`)*.
     - Explicitly stated that in-repo automated tests verify key reuse and transport contract adherence only (`t.calls[0].headers['Idempotency-Key'] === t.calls[n].headers['Idempotency-Key']`).
     - Added the in-flight concurrent same-key request behavior to the Billing Operations sandbox testing prerequisite under Unverified Claims and Release Gates.

7. **Factual & Citation Corrections**:
   - **Resolution: Adopted.**
     - Corrected scope: "`chargeCustomer` is the single authoritative location that mints default idempotency keys on the `chargeCustomer` execution path (`src/billing.js`)".
     - Corrected `renewDue` interface citation: `{ id: string, ok: boolean, chargeId?: string, error?: string }` (`src/renewals.js:16, 19`).
     - Standardized code size estimates: ~26 lines added to `src/billing.js`, expanding it from 12 lines to ~38 lines total.
     - Renamed section to "Rollback Plan (git revert)" and dropped the unmeasured "< 2 minutes" estimate, documenting the `git revert` mechanism.
     - Clarified that `CAP_DELAY_MS = 1000` is an inactive defensive ceiling under 3 retries (since $100 \times 2^{3-1} = 400\text{ms} < 1000\text{ms}$).