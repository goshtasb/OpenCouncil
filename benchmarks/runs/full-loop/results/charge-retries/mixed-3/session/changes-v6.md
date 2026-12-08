# Response to Objections

### Objection 1: Invariants & Architecture Compliance → Constitution Rule 2 Claim Regarding Injected Function Failures
- **Verdict**: ADOPTED (Option a).
- **Analysis & Action**:
  - The Chief Engineer is entirely correct: FR-5 validates that injected options `sleep`, `random`, and `log` are functions at entry (`typeof === 'function'`), but function type checks cannot prevent a custom injected function from throwing or returning invalid types (such as BigInt) at runtime during backoff calculation, or an injected `sleep` from rejecting. When that occurs after attempt 1 has executed against the gateway, the error propagates to the caller and terminates the retry loop mid-flight. Claiming that entry validation prevents delayed runtime failures after partial I/O overstated our boundary validation guarantees.
  - We have adopted Option (a) across the document:
    1. **Constitution Rule 2**: Reworded the compliance text to explicitly state: "Furthermore, type-checks on injected functions wrap the entry point; a throw or rejection from an injected `random` or `sleep` after an attempt propagates unchanged to the caller and ends the loop."
    2. **Constitution Rule 4**: Clarified that `billing_charge_retry` telemetry reflects the decision to initiate a retry upon catching `GatewayTimeoutError` prior to awaiting `sleep`, and `delayMs` matches the exact clamped value passed to `sleep`.
    3. **Functional Requirement FR-6**: Added explicit normative text: "If an injected `options.random` throws synchronously (or returns a BigInt causing a `TypeError`), or if `options.sleep` rejects, that error MUST propagate unchanged to the caller and terminate the retry loop immediately without further attempts."
    4. **Risks & Mitigations**: Added a risk row detailing injected helper throws or rejections mid-loop, noting that production defaults (`Math.random`, `setTimeout`) do not throw or reject, and that custom caller injection errors propagate unchanged to terminate the loop cleanly.
    5. **Implementation Deliverables**: Updated `src/billing.js` deliverables to specify standard exception propagation for injected `options.random` throws and `options.sleep` rejections.
    6. **Test Plan**: Added **Test 12d** (`test/billing.test.js`): executing with a throwing `options.random = () => { throw new Error('rng failure'); }` on script `['timeout', 'ok']`, asserting that `chargeCustomer` rejects with `Error('rng failure')` and that `t.calls.length === 1` (proving the retry loop aborts immediately without attempt 2).
    7. **Traceability Matrix**: Added a dedicated row mapping FR-6 (Injected Helper Failure) to Test 12d.

### Additional Observability & Engine Clarifications (From "Not Checked" Notes):
- **Node.js Engine Support & `engines` Field**:
  - Acknowledged Chief Engineer's verification note that `npm` treats `"engines"` as advisory by default unless `engine-strict=true` is configured.
  - Added Claim 6 to `## Unverified Claims`: "Node.js v20.11.0 Support for `mock.timers.enable({ apis: ['setTimeout'] })`", formalizing CI matrix testing against Node v20.11.0 as an out-of-repo release gate while confirming local passage on Node v26.10.0.
  - Clarified toolchain wording in Implementation Deliverables and the 12-point checklist Point 3.