# Response to Objections

The Council Lead has reviewed each of the Chief Engineer's 9 objections against the codebase, test suites, architecture standards, and the binding ruling issued by the Chief Architect. All 9 objections are adopted with code-verified revisions, as detailed below.

### Objection 1: Cross-Invocation Duplicate Charges & Accepted Residual
- **Verdict**: **Adopted**. The Chief Engineer correctly identified that the claim of "zero duplicate charges" was untrue across distinct invocations. In `src/renewals.js:14`, `renewDue` invokes `chargeCustomer(gateway, sub.customer, sub.priceCents)` with no caller-supplied idempotency key. Under `src/gateway.js:17`, each invocation generates a new `randomUUID()`. Per `src/renewals.js:6-7, 18-19`, a failed renewal leaves the subscription due for tomorrow's run (~24 hours later). If an attempt timed out on the gateway after creating a charge (`docs/gateway.md:15-16`), tomorrow's run will submit a new key and double-charge the subscriber. A checkout customer manually resubmitting after retries exhaust presents an identical risk.
- **Resolution**: In strict accordance with Chief Architect Ruling R1, the draft removes all unqualified claims of cross-run zero duplicate charges (formerly in Journey 3, Runbook, and NFR-7). Under "Risks & Mitigations", the cross-invocation gap is explicitly documented as an accepted pre-existing residual with all three required stipulations:
  1. `chargeCustomer` mints or accepts exactly one `idempotencyKey` per invocation and reuses that key across all `GatewayTimeoutError` retries (up to 3 retries).
  2. `src/renewals.js` remains unmodified within approved scope, continuing the 3-argument call where subsequent daily runs mint a new `randomUUID()`.
  3. The 0.00% duplicate-charge guardrail is strictly scoped to attempts sharing that single invocation key.

### Objection 2: Gateway Deduplication Verification & Boundary Pinning
- **Verdict**: **Adopted**. The 24-hour deduplication behavior in `docs/gateway.md:16-18` is an unverified claim outside the repository. Furthermore, `test/fake-transport.js:8-15` previously ignored the `Idempotency-Key` header entirely, and external sandbox tests cannot gate repository merge.
- **Resolution**:
  1. Extended `test/fake-transport.js` specification to maintain an internal charge store keyed by `headers['Idempotency-Key']`. When a known key is presented, `fakeTransport` returns the existing charge object instead of minting a new one.
  2. Added a new transport outcome `'timeout-after-charge'` to `fakeTransport` that registers the charge under the idempotency key and subsequently throws an `ETIMEDOUT` error.
  3. Added a boundary-pinning unit test in `test/billing.test.js` using script `['timeout-after-charge', 'ok']`. The test asserts that attempt 2 returns the charge ID created on attempt 1, that `fakeTransport` holds exactly one charge, and that all requests transmitted the identical `Idempotency-Key`.
  4. Moved external sandbox verification out of pre-merge gating into an operational release prerequisite with a named owner (Billing Operations Lead).

### Objection 3: Backoff, Jitter & Latency Budget
- **Verdict**: **Adopted**. Immediate back-to-back retries during peak traffic exacerbate gateway congestion and violate 12-point standard #7 ("bounded retries with jitter"). 12-point standard #4 ("deterministic suites: injected clock, seeded randomness, no sleeps") is satisfied through dependency injection rather than dropping delay.
- **Resolution**:
  1. Specified exponential backoff with full jitter: for retry attempt $a \in \{1, 2, 3\}$, delay is calculated as $\text{delayMs} = \lfloor \text{random}() \times \min(\text{capMs}, \text{baseMs} \times 2^{a-1}) \rfloor$, with defaults $\text{baseMs} = 100$, $\text{capMs} = 1000$.
  2. Injected `sleep` (defaulting to `(ms) => new Promise(res => setTimeout(res, ms))`) and `random` (defaulting to `Math.random`) via an options parameter on `chargeCustomer`.
  3. In automated tests, injected a mock `sleep` that records requested delays and resolves synchronously, and an injected deterministic `random`, ensuring zero real-time test execution delay.
  4. Added explicit calculation of worst-case charge latency: $4 \times T_{\text{transport}} + 700\text{ms}$ (where backoff delays across 3 retries sum to at most $100\text{ms} + 200\text{ms} + 400\text{ms} = 700\text{ms}$).

### Objection 4: Ambiguity Around HTTP 504 GatewayError vs GatewayTimeoutError
- **Verdict**: **Adopted**. In `src/gateway.js:22-27`, network transport timeouts trigger `GatewayTimeoutError` (via `err.code === 'ETIMEDOUT'`), whereas an HTTP 504 response received over the wire triggers `GatewayError("gateway returned 504", 504)`.
- **Resolution**:
  1. Updated FR-1 and FR-3 to state unambiguously that the retry predicate is strictly `err instanceof GatewayTimeoutError`.
  2. Specified that `GatewayError` (including HTTP 504 responses), `CardDeclinedError` (HTTP 402), validation errors (`RangeError`, `TypeError`), and raw non-timeout transport errors (`err.code !== 'ETIMEDOUT'`) MUST NOT be retried and must fail fast on attempt 1.
  3. Added an `'http-504'` outcome to `test/fake-transport.js` and an automated test in `test/billing.test.js` asserting that an HTTP 504 `GatewayError` rejects immediately with `calls.length === 1`.

### Objection 5: Telemetry Requirements & Verification
- **Verdict**: **Adopted**. Promising telemetry events (`billing_charge_retry`, `billing_charge_retry_exhausted`) without functional requirements, implementation mechanisms, or test assertions violated Constitution Rule 4 ("Verifiable & Observable Telemetry").
- **Resolution**:
  1. Added an optional `log` function to `chargeCustomer` options (defaulting to `() => {}`).
  2. Defined FR-6 requiring `chargeCustomer` to emit structured log objects on retry attempts and retry exhaustion with explicit fields: `event`, `customerId`, `amountCents`, `attempt`, `idempotencyKey`, `error`, and `delayMs`.
  3. Added automated test coverage in `test/billing.test.js` asserting that the mock logger receives the exact structured event payloads.

### Objection 6: Measurable NFRs & Test Traceability Alignment
- **Verdict**: **Adopted**. NFR-1 ("<1ms overhead", dual suite duration budgets) and NFR-2 ("O(1) memory") lacked empirical measurement criteria, and the Traceability Matrix referenced tests that did not assert key format or privacy invariants.
- **Resolution**:
  1. Replaced unmeasurable latency statements with testable performance criteria: computational retry loop logic executes in $< 100\mu\text{s}$ CPU overhead per retry (measured via microbenchmark), and total test suite execution MUST remain $< 500\text{ms}$ on CI without brittle millisecond gating.
  2. Defined memory footprint concretely as zero persistent module-level retention or unbounded state accumulation.
  3. Scoped NFR-7 strictly to within-invocation idempotency key header matching ($100.00\%$).
  4. Updated the Traceability Matrix so every requirement links to a specific test that directly asserts its contract, including regex verification for UUIDv4 generation (`/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`) and verification that logged payloads contain zero cardholder PAN or CVV fields.

### Objection 7: Impact Metric Attribution & Source Labeling
- **Verdict**: **Adopted**. The metrics cited in Draft v1 (~4.5% baseline, 5,000 req/mo, 99.95% SLO, RICE score) were external estimates not evidenced in the repository checkout.
- **Resolution**: Explicitly labeled all business reach, baseline timeout rates, and RICE calculations as **unvalidated operational estimates** derived from Operator problem context. Clarified that production metrics are monitored via external checkout instrumentation, while within-repository success is gated on code-enforced guardrails (0 retries on decline, 100% key reuse).

### Objection 8: Trust Boundary Validation & Key Minting Single Source of Truth
- **Verdict**: **Adopted**. In accordance with 02 Coding Practices §5 and 12-point standard #2, input parameters at trust boundaries must be validated. Furthermore, minting keys in multiple places violates Single Source of Truth (Constitution Rule 1).
- **Resolution**:
  1. Added boundary validation: if `options.idempotencyKey` is supplied by the caller, it MUST be a non-empty string (`typeof key === 'string' && key.trim().length > 0`), otherwise throw `TypeError('idempotencyKey must be a non-empty string')`. Added validation for `customer.id`.
  2. Established `chargeCustomer` as the authoritative Single Source of Truth for transaction key minting: if omitted, `chargeCustomer` mints the UUID once via `randomUUID()` at function entry and passes it explicitly to `gateway.charge`.
  3. Transitioned the 4th parameter to an options object `options = {}` supporting `{ idempotencyKey, sleep, random, log }`, while allowing a string shorthand `options = 'key'` for backward ergonomics.
  4. Updated JSDoc at `src/billing.js:3-6` to document the new options schema.

### Objection 9: Factual Corrections & Repository-Relative Paths
- **Verdict**: **Adopted**.
- **Resolution**:
  1. Corrected Point 1 in Standards & Compliance: clarified that Operator approval occurs solely on the PRD prior to implementation; council seats complete verification autonomously.
  2. Converted all absolute `file:///var/folders/...` links to clean repository-relative paths (e.g. `src/billing.js:7-10`, `docs/gateway.md:13-18`).
  3. Maintained valid citations to the 12-point checklist per `.council/references/review-contract.md:19-31`.

### Binding Chief Architect Ruling R1 Compliance
Chief Architect Ruling R1 ruled that modifying `src/renewals.js` to add a stable per-billing-period idempotency key is **OUT OF SCOPE**. This ruling is binding on all seats. The residual risk is recorded in full compliance with the three stipulations in R1 under "Risks & Mitigations" and "Key Assumptions & Chief Architect Rulings".