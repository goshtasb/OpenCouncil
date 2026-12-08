# Council Round 2 of at most 10 — Session 20261116215252-charge-retries

## Task (from the Operator)
Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.


## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
During peak processing hours, transient card gateway timeouts cause immediate payment failures in `chargeCustomer` ([src/billing.js#L7-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L7-L10)). Customers in checkout are forced to re-enter payment details manually, driving cart abandonment and lost revenue. In background subscription billing, `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) marks subscriptions as failed on transient blips, pushing active subscribers prematurely toward dunning.

This initiative introduces bounded, automated retries (up to 3 retries on gateway timeout, for a maximum of 4 attempts total) directly within `chargeCustomer`, accompanied by exponential backoff with full jitter to avoid aggravating gateway congestion. To eliminate catastrophic double-billing risks, every retry attempt for a given purchase MUST reuse the exact same idempotency key across all attempts. Furthermore, `renewDue` is updated to supply a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring subsequent runs cannot double-bill if a previous attempt was processed by the gateway prior to timing out. Non-timeout errors, such as card declines (`CardDeclinedError`), fail immediately without retry to protect merchant risk standing.

## Problem Statement & Impact
- **Problem**: When `GatewayClient.charge` ([src/gateway.js#L16-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L16-L24)) encounters a transport timeout (`ETIMEDOUT`), it raises `GatewayTimeoutError` ([src/errors.js#L6-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/errors.js#L6-L8)). Currently, `chargeCustomer` performs zero retries, propagating the error directly to the caller. Because `GatewayClient.charge` defaults `idempotencyKey` to `randomUUID()` per call ([src/gateway.js#L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L16)), any caller-side retry that invokes `chargeCustomer` anew generates a new key, creating duplicate charges if the gateway previously executed the transaction ([docs/gateway.md#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L14-L19)).
- **Customer Impact**: Shoppers experience aborted checkouts during peak hours and are forced to re-attempt checkout manually, causing customer frustration and cart abandonment.
- **System Impact**: Background renewals in `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) fail unnecessarily on transient blips, and tomorrow's renewal run runs the risk of double-charging if yesterday's timed-out request actually succeeded server-side.
- **Financial & Risk Hazard**: Uncoordinated retries without idempotency key reuse create severe duplicate charge exposure. Conversely, retrying card declines violates gateway rules and escalates merchant risk scores ([docs/gateway.md#L21-L23](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L21-L23)).

## Solution & Scope
### In Scope
1. **Automated Bounded Retries**: Update `chargeCustomer` in `src/billing.js` to retry up to 3 times upon catching `GatewayTimeoutError` (maximum 4 attempts total: 1 initial attempt + up to 3 retries).
2. **Idempotency Key Lifecycle & Propagation**:
   - `chargeCustomer` accepts an optional `options.idempotencyKey`. If omitted, it generates a single `randomUUID()` prior to Attempt 1 and reuses it across all retries.
   - If retries exhaust, `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` to the thrown `GatewayTimeoutError` so upstream callers can access the key used.
3. **Deterministic Renewal Idempotency**: Update `renewDue` in `src/renewals.js` to generate a stable, period-deterministic key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``) and pass it into `chargeCustomer`, preventing multi-day renewal double-billing. Also pass through `options` to allow kill-switch control.
4. **Exponential Backoff with Full Jitter**:
   - Apply bounded exponential backoff between retries: base 100ms, multiplier 2, cap 1000ms, full jitter ($\lfloor \text{randomFn}() \times D_k \rfloor$).
   - Provide injectable `sleepFn` and `randomFn` hooks in `options` so unit tests execute deterministically without real wall-clock sleeps.
5. **Selective Retry Logic & Strict Validation**:
   - Retry ONLY on `GatewayTimeoutError`. Fail fast immediately on `CardDeclinedError`, `GatewayError` (HTTP status $\ge 400$), and non-timeout transport errors (e.g. `ECONNRESET`).
   - Validate input: `amountCents` must be a positive integer; `options.maxRetries` must be an integer between 0 and 3; `options.idempotencyKey` must be a non-empty string. Return rejected promises on failure with 0 transport calls.
6. **Observability Hook**: Provide an injectable `options.onRetry({ attempt, error, idempotencyKey, delayMs })` callback fired before each retry delay and call.
7. **Test Harness & Test Suite Extensions**:
   - Update `test/fake-transport.js` to support `'server_error'` (HTTP 500) and `'network_error'` (`ECONNRESET`), throwing on unknown outcomes.
   - Add unit tests in `test/billing.test.js` and `test/renewals.test.js` covering retries, key reuse, parameter validation, fast failure, deterministic backoff, and observable hooks.
8. **Documentation & Versioning**:
   - Add Architecture Decision Record `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` (< 150 lines).
   - Bump `version` in `package.json` to `1.5.0` for internal release tracking (`"private": true`).

### Out of Scope
1. Altering the external HTTP transport interface or modifying `src/gateway.js` / `src/errors.js`.
2. Automatic retries for `CardDeclinedError` (explicitly forbidden by gateway risk policy).
3. Modifying external checkout handler code or persistence layers not present in this repository.
4. Centralized production logging, OpenTelemetry collector export, or external alerting rules (e.g. Datadog/Prometheus).

## User Journeys & Jobs-to-be-Done
- **Shopper Checkout**:
  - *When* a shopper submits payment during gateway peak hours and the gateway network connection times out,
  - *The system* transparently retries the charge with the identical idempotency key and jittered backoff,
  - *So that* the purchase succeeds transparently without user intervention or double-billing.
- **Subscription Renewal Worker**:
  - *When* `renewDue` processes scheduled subscription renewals,
  - *The system* retries transient timeouts automatically and uses period-deterministic idempotency keys,
  - *So that* subscriptions renew on schedule and tomorrow's run cannot double-bill if a timeout occurred post-execution.

## Success Metrics
- **North Star Metric (Business Goal)**: Purchase completion rate across peak hours (Target: $\ge 99.5\%$ completion of valid payment requests; monitored externally).
- **Guardrail Metrics**:
  - Duplicate charges: ZERO duplicate charges within any single `chargeCustomer` invocation lifecycle, and ZERO duplicate charges across renewal runs for the same period.
  - Decline retry violations: EXACTLY ZERO retry attempts on `CardDeclinedError` (0% regression on merchant risk standing).
  - Test suite reliability: 100% test pass rate (`npm test` exits 0), zero wall-clock timer dependencies, suite execution advisory < 500ms.

## Risks & Mitigations
- **Risk: Duplicate Charges on Retries**:
  - *Severity*: Critical.
  - *Mitigation*: Single `idempotencyKey` preserved across all 4 attempts; period-deterministic keys in `renewDue`; `idempotencyKey` attached to `GatewayTimeoutError` for caller inspection.
- **Risk: Gateway Load Amplification (Retry Storms)**:
  - *Severity*: High.
  - *Mitigation*: Retries strictly capped at 3 (`maxRetries: 3`); exponential backoff with full jitter applied between attempts; max backoff capped at 1000ms.
- **Risk: Merchant Risk Penalty from Retrying Declines**:
  - *Severity*: High.
  - *Mitigation*: Strict instance check on caught errors. `CardDeclinedError` aborts immediately with 0 retries.
- **Risk: Test Suite Flakiness / CI Latency Bloat**:
  - *Severity*: Moderate.
  - *Mitigation*: Injected `sleepFn` and `randomFn` hooks ensure in-memory unit tests run with 0ms real sleep.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: The card gateway deduplicates transactions on `Idempotency-Key` headers for 24 hours as stated in `docs/gateway.md:14-19`. (Tracked under `## Unverified Claims`).
- **Assumption 2**: Transport timeout duration $T_{\text{transport\_timeout}}$ is managed by the underlying transport client (e.g. 2000ms–5000ms) and is outside repository control. (Tracked under `## Unverified Claims`).
- **Design Choice 1**: Idempotency keys must be generated prior to Attempt 1 if not passed in options, and must be passed explicitly into `gateway.charge`, ensuring that `src/gateway.js:16` does not generate random keys per retry.
- **Chief Architect Ruling R1 (Binding)**: Accept `docs/gateway.md` lines 14-19 as the gateway contract baseline for this change; a live sandbox run is not a merge gate and no seat owns one. Before merge, the only required proof is in-repo and checkable by `npm test`: `chargeCustomer` issues at most `maxRetries + 1` calls (default 4) and every call carries the same `idempotencyKey` (caller-supplied via `options.idempotencyKey`, otherwise one `node:crypto.randomUUID()` created before the first attempt), asserted by the timeout-retry and caller-key tests in `test/billing.test.js`; a `fakeTransport` script that pretends to dedupe MUST NOT be cited as proof the real gateway dedupes, and the 24-hour dedup stays listed under Unverified Claims with no new sandbox work added.

---

# PRD

## Verified Baseline
- **Repository Commit**: `e0995f4fb4860bf73899f0804e0aebedbb7d0310`
- **Component File Baseline**:
  - `src/billing.js` ([src/billing.js#L1-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L1-L12)): 12 lines. Exports `chargeCustomer(gateway, customer, amountCents)`.
  - `src/gateway.js` ([src/gateway.js#L1-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L1-L32)): 32 lines. Exports `GatewayClient` with `charge({ customerId, amountCents, idempotencyKey = randomUUID() })`.
  - `src/errors.js` ([src/errors.js#L1-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/errors.js#L1-L13)): 13 lines. Exports `GatewayError`, `GatewayTimeoutError`, `CardDeclinedError`.
  - `src/renewals.js` ([src/renewals.js#L1-L25](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L1-L25)): 25 lines. Exports `renewDue(gateway, subscriptions, now, log)`.
  - `test/fake-transport.js` ([test/fake-transport.js#L1-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/fake-transport.js#L1-L17)): 17 lines. In-memory transport mock.
  - `test/billing.test.js` ([test/billing.test.js#L1-L22](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/billing.test.js#L1-L22)): 22 lines. 3 tests.
  - `test/renewals.test.js` ([test/renewals.test.js#L1-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/renewals.test.js#L1-L19)): 19 lines. 1 test.
  - `package.json` ([package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/package.json#L1-L6)): `shop-billing` v1.4.0 (`"private": true`).
- **Active Test Verification**: `npm test` runs 4 tests, 4 passing in ~46ms.

## Functional Requirements

### FR-1: Bounded Gateway Timeout Retries
- **Specification**: `chargeCustomer` MUST retry calling `gateway.charge` when it catches `GatewayTimeoutError`, up to `maxRetries` times (default 3 retries, maximum 4 total attempts).
- **Acceptance Criteria**:
  - *Given* a valid charge request,
  - *When* the gateway times out on Attempt 1 and Attempt 2, but returns HTTP 201 on Attempt 3 (Retry 2),
  - *Then* `chargeCustomer` MUST return the successful charge object and record exactly 3 transport calls.
  - *Given* a gateway that times out on all 4 attempts (Attempt 1 + 3 retries),
  - *When* `chargeCustomer` executes,
  - *Then* it MUST make exactly 4 calls, stop retrying, attach `err.idempotencyKey = idempotencyKey`, and reject with `GatewayTimeoutError`.

### FR-2: Consistent Idempotency Key Preservation & Error Attachment
- **Specification**: `chargeCustomer` MUST adopt `options.idempotencyKey` if provided, or generate a cryptographically strong UUID (`node:crypto.randomUUID()`) prior to Attempt 1. It MUST pass this exact key to every retry attempt for that invocation. Upon exhausting retries, it MUST attach `idempotencyKey` onto the thrown `GatewayTimeoutError`.
- **Acceptance Criteria**:
  - *Given* a charge request that times out twice before succeeding on Retry 2,
  - *When* examining the transport calls recorded by `fakeTransport`,
  - *Then* `calls[0].headers['Idempotency-Key']`, `calls[1].headers['Idempotency-Key']`, and `calls[2].headers['Idempotency-Key']` MUST all be strictly equal.
  - *Given* a charge request that exhausts all retries,
  - *When* the caught error is examined,
  - *Then* `err.idempotencyKey` MUST be strictly equal to the key sent in transport call headers.

### FR-3: Fast Failure & Immediate Termination on Non-Timeout Errors
- **Specification**: `chargeCustomer` MUST NOT retry when encountering `CardDeclinedError`, `GatewayError` (HTTP 4xx/5xx), non-timeout network errors (e.g. `ECONNRESET`), or validation errors. It MUST terminate immediately and rethrow the error.
- **Acceptance Criteria**:
  - *Given* a gateway returning HTTP 402 (`CardDeclinedError`),
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with `CardDeclinedError` and record exactly 1 transport call.
  - *Given* a gateway returning HTTP 500 (`GatewayError`),
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with `GatewayError` and record exactly 1 transport call.
  - *Given* a network error with code `ECONNRESET`,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with that error and record exactly 1 transport call.

### FR-4: Parameter Validation & Rejection
- **Specification**: `chargeCustomer` MUST validate all arguments before attempting any network call:
  - `amountCents`: MUST be a positive integer. If invalid, it MUST reject with `RangeError('amountCents must be a positive integer')` and make 0 transport calls.
  - `options.maxRetries`: if defined, MUST be an integer between 0 and 3 inclusive. If invalid, it MUST reject with `RangeError('maxRetries must be an integer between 0 and 3')` and make 0 transport calls.
  - `options.idempotencyKey`: if defined, MUST be a non-empty string. If invalid, it MUST reject with `TypeError('idempotencyKey must be a non-empty string')` and make 0 transport calls.
- **Acceptance Criteria**:
  - *Given* `amountCents` of `0` or `-100`,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST return a rejected Promise with `RangeError` and `calls.length === 0`.
  - *Given* `options.maxRetries` of `-1`, `4`, or `'2'`,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST return a rejected Promise with `RangeError` and `calls.length === 0`.
  - *Given* `options.idempotencyKey` of `''` or `123`,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST return a rejected Promise with `TypeError` and `calls.length === 0`.

### FR-5: Exponential Backoff with Full Jitter & Observability Hook
- **Specification**: Between retry attempts, `chargeCustomer` MUST calculate delay using exponential backoff with full jitter:
  - Base delay: `baseDelayMs = 100` ms, multiplier: `2`, max cap: `maxDelayMs = 1000` ms.
  - For retry $k \in \{1, 2, 3\}$: $D_k = \min(1000, 100 \times 2^{k-1})$. Applied delay is $\lfloor \text{randomFn}() \times D_k \rfloor$.
  - Before waiting and dispatching retry $k$, `chargeCustomer` MUST invoke `options.onRetry({ attempt, error, idempotencyKey, delayMs })` if provided (where `attempt` is the 1-based index of the retry attempt: 1, 2, or 3).
  - Delay execution MUST be performed via `options.sleepFn(delayMs)`. In production, `sleepFn` defaults to `(ms) => new Promise(res => setTimeout(res, ms))` and `randomFn` defaults to `Math.random`. In test environments, injected hooks MUST be used.
- **Acceptance Criteria**:
  - *Given* a test providing spy `sleepFn` and deterministic `randomFn = () => 1.0`,
  - *When* 2 timeouts occur before success,
  - *Then* `sleepFn` MUST be called with `100` then `200`, and `onRetry` MUST be called twice with matching attempt metadata.

### FR-6: Deterministic Subscription Renewal Idempotency & Pass-Through
- **Specification**: `renewDue` in `src/renewals.js` MUST construct a deterministic idempotency key for each due subscription: `` `renewal:${sub.id}:${sub.currentPeriodEnd}` `` and pass it into `chargeCustomer`. `renewDue` MUST also accept `options = {}` and forward it to `chargeCustomer` to permit kill-switch (`maxRetries: 0`) and hook configuration.
- **Acceptance Criteria**:
  - *Given* a subscription renewal that times out and fails today,
  - *When* `renewDue` is executed again for the same subscription period,
  - *Then* `fakeTransport.calls` for both runs MUST carry the identical `Idempotency-Key` header value.

## Non-Functional Requirements
- **Performance Budget (ISO/IEC 25010)**:
  - Execution overhead: $O(1)$ memory allocation per charge (exactly 1 idempotency key string preserved).
  - Worst-case client delay overhead: bounded to maximum 700ms total backoff delay ($100\text{ms} + 200\text{ms} + 400\text{ms}$) plus $4 \times T_{\text{transport\_timeout}}$.
- **Reliability & Availability (Google SRE)**:
  - Theoretical error budget reduction: under independent failure assumptions with a 10% timeout rate, 3 retries reduce timeout failures by 99.9% ($0.1^4 = 0.0001$). Under correlated peak-hour congestion, exponential backoff with full jitter desynchronizes retries to prevent thundering herd spikes.
  - Hard retry bounds: under no circumstance may calls exceed `maxRetries + 1` (default 4).
- **Security & Privacy (OWASP ASVS §4, NIST SSDF)**:
  - No payment card data (PAN, CVV) or customer PII is received, stored, or logged.
  - Idempotency keys generated by default MUST use cryptographically secure random UUIDs (`node:crypto.randomUUID()`).
- **Accessibility & Internationalization (WCAG 2.2 AA / EN 301 549)**:
  - `N/A: Headless backend domain library; no UI, DOM elements, or presentation layer.`
- **Cost Envelope**:
  - Zero incremental cloud infrastructure cost. In-process orchestration only.

## Invariants & Architecture Compliance
- **Constitution Law 1 (Single Source of Truth)**: The idempotency key passed to or generated by `chargeCustomer` (and the deterministic renewal key in `renewDue`) is the authoritative single source of truth for transaction identity.
- **Constitution Law 2 (Guards Wrap Outcomes, Not Entry Points)**: Retries fail closed. If the gateway does not return HTTP 201 within `maxRetries`, execution terminates and rejects with `GatewayTimeoutError`.
- **Constitution Law 3 (Structural Solutions Over Symptom Patching)**: Solves the double-billing class of defect structurally by binding the idempotency key to the charge context and attaching it to the exhausted error payload.
- **Constitution Law 4 (Verifiable & Observable Telemetry)**: The `onRetry` hook emits runtime-verified event data (`attempt`, `error`, `idempotencyKey`, `delayMs`) matching actual execution.
- **Constitution Law 5 (Fixed Means Tested)**: Every requirement and edge case is backed by an automated regression test running in `npm test`.
- **Constitution Law 7 (Contracts Are Versioned and Backward Compatible)**: Additive options parameter preserves backward compatibility for existing 3-argument callers.

## Engineering Standards Compliance
- **00-manifest.md**: Complies with modularity, single source of truth, and referral rules.
- **01-architecture.md §1 & §2**: Respects Vertical Slice boundaries. `src/billing.js` orchestrates domain logic using `GatewayClient` public API without accessing transport internals.
- **02-coding-practices.md §1 (SOLID)**:
  - *SRP*: `chargeCustomer` handles payment execution with bounded retry and backoff policy.
  - *OCP*: Extensible via `options` without modifying core logic.
  - *DIP*: Depends on `GatewayClient` abstraction.
- **02-coding-practices.md §2 (Functional Core / Imperative Shell)**: Input validation and backoff calculations are pure; I/O is isolated to the gateway client and injected `sleepFn`.
- **02-coding-practices.md §3 (File Size Limits)**:
  - `src/billing.js`: expands to ~55 lines (limit 250).
  - `src/renewals.js`: expands to ~30 lines (limit 250).
  - `test/fake-transport.js`: expands to ~30 lines (limit 250).
  - `test/billing.test.js`: expands to ~140 lines (limit 250).
  - `test/renewals.test.js`: expands to ~45 lines (limit 250).
  - `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`: ~65 lines (limit 150).
- **02-coding-practices.md §4 (Naming Conventions)**: Standard `camelCase` for variables, `UPPER_SNAKE_CASE` for constants (`DEFAULT_MAX_RETRIES`, `BASE_DELAY_MS`).
- **02-coding-practices.md §5 (Error Handling)**: Typed error instance checking at trust boundaries; asynchronous rejections for validation failures.
- **02-coding-practices.md §6 (Testing Expectations)**: Deterministic, fast unit tests colocated in `test/`, with zero real wall-clock sleeps.
- **03-documentation.md §1 & §4**: S-03 §4 compliant ADR filed in `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` under 150 lines.

## Standards & Compliance (12-Point Checklist Audit)
1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Atomic git modification isolated to `src/billing.js`, `src/renewals.js`, `test/`, and `docs/adrs/`. Reversible via single git revert.
2. **Secure Development (OWASP Top 10, NIST SSDF SP 800-218)**: Strict input validation on `amountCents`, `maxRetries`, and `idempotencyKey`. Cryptographically strong UUIDs (`node:crypto.randomUUID()`).
3. **Software Supply Chain (SLSA, SBOM, NIST SSDF)**: 0 third-party npm dependencies. Node built-ins only (`node:crypto`, `node:test`, `node:assert/strict`).
4. **Testing & Release Engineering (ISO/IEC 25010)**: Red-first regression coverage. Injected hooks guarantee 100% deterministic test execution with no flaky timers.
5. **Data Privacy & Governance (GDPR, CCPA, ISO/IEC 27701)**: Only opaque IDs (`customerId`, `sub.id`) and amounts processed. No PII or payment card credentials handled.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 42010, RFC 2119)**: ADR-001 created in `docs/adrs/`. Exact RFC 2119 keywords and Given/When/Then criteria.
7. **Reliability & Operability (Google SRE)**: Bounded retries (3 retries max); full jitter exponential backoff; idempotency key preservation across retries and renewal runs; observable `onRetry` callback.
8. **Progressive Delivery & Migration Safety**: Fully backward compatible. Deployable without database migration or downtime. Per-call kill switch (`maxRetries: 0`) available.
9. **Accessibility & Internationalization**: `N/A: Headless backend library with no end-user presentation layer.`
10. **API & Contract Integrity (SemVer, RFC 9457)**: Additive options signature maintains full backward compatibility for `chargeCustomer` and `renewDue`. Internal package version bumped to `1.5.0`.
11. **Performance & Cost**: Bounded CPU and memory footprint. Negligible overhead (< 700ms max backoff delay).
12. **AI/ML Components**: `N/A: Deterministic payment orchestration; no machine learning or AI models utilized.`

## Unverified Claims
The following statements appear in project documentation, comments, or external specifications but cannot be verified within this repository checkout:
1. **Claim 1: Gateway 24-Hour Idempotency Deduplication**
   - *Source*: `docs/gateway.md:14-19` ("The gateway deduplicates on the Idempotency-Key header for 24 hours...").
   - *Risk*: If the external gateway fails to honor idempotency deduplication, retries on timeout could create duplicate charges.
   - *Verifying Check Before Merge*: In accordance with Chief Architect Ruling R1, this claim is accepted as the external baseline contract. In-repo verification is checkable via `npm test`: `chargeCustomer` issues at most `maxRetries + 1` calls and every call carries the exact same `Idempotency-Key`.
2. **Claim 2: Gateway Transport Timeout Value**
   - *Source*: `src/gateway.js:6-7` ("...rejects with an error whose `code` is 'ETIMEDOUT' when the gateway doesn't answer in time").
   - *Risk*: The actual transport timeout duration ($T_{\text{transport\_timeout}}$) is configured on the injected transport instance, not in this repository.
   - *Verifying Check Before Merge*: Unit test asserting that any error with `code === 'ETIMEDOUT'` triggers retry handling, while other codes fail fast.
3. **Claim 3: External Checkout Handler Invocation & Dunning Lifecycle**
   - *Source*: `src/billing.js:5` ("Called from the checkout handler..."), `src/renewals.js:5-6` ("...after 4 failed days it is cancelled by the dunning job").
   - *Risk*: Checkout handler and dunning job reside outside this repository.
   - *Verifying Check Before Merge*: Verify 3-argument signature backward compatibility and verify `err.idempotencyKey` attachment on timeout error.

## Architecture Decision Record

### ADR-001: Idempotency Key Retention Across Retries and Renewal Runs
- **File**: `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`
- **Status**: Accepted
- **Context**: In `src/gateway.js:16`, `GatewayClient.charge` assigns `idempotencyKey = randomUUID()` by default. When `chargeCustomer` retries on `GatewayTimeoutError` without passing `idempotencyKey`, `GatewayClient` generates a new UUID per call. If the gateway processed the charge before timing out, retrying with new UUIDs produces duplicate customer debits. Similarly, recurring renewal runs in `renewDue` would create duplicate charges if a previous day's run timed out after server-side processing.
- **Decision**:
  1. `chargeCustomer` accepts `options.idempotencyKey`. If omitted, it generates a single UUID prior to Attempt 1 and reuses it across all retries.
  2. `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` to the thrown `GatewayTimeoutError` when retries exhaust.
  3. `renewDue` constructs a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``) and forwards it to `chargeCustomer`.
  4. Exponential backoff with full jitter is applied between retries, with injectable `sleepFn` and `randomFn` hooks.
- **Consequences**:
  - *Positive*: Guarantees zero duplicate charges within a charge execution lifecycle and across renewal runs. Prevents thundering herd load spikes on congested gateways. Enables caller-side key reuse.
  - *Trade-off*: `chargeCustomer` takes an internal dependency on `node:crypto.randomUUID` when caller key is omitted.
- **Alternatives Considered**:
  - *Alternative A: Retrying inside GatewayClient*: Rejected because `GatewayClient` is a thin HTTP wrapper ([src/gateway.js#L6-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L6-L10)) and the task specifically commands: "Make `chargeCustomer` retry when the gateway times out".
  - *Alternative B: No backoff delay (immediate retries)*: Rejected because burst retries amplify gateway congestion during peak hours.

## Test Plan

### Test Strategy & Regression Gates
- **Framework**: Built-in Node.js test runner (`node:test`, `node:assert/strict`).
- **Determinism Mandate**: All unit tests MUST run synchronously or via resolved promises without real `setTimeout` or wall-clock delays.
- **Gate Command**: `npm test` MUST exit with code 0 (100% passing tests).

### Required Test Cases
1. `test('retries on timeout up to 3 times and succeeds')`:
   - Setup: `fakeTransport(['timeout', 'timeout', 'ok'])`.
   - Action: `await chargeCustomer(new GatewayClient(t), { id: 'cus_1' }, 2500, { sleepFn: async () => {} })`.
   - Assertions:
     - Returns charge object matching `{ amountCents: 2500, customerId: 'cus_1' }` with `charge.id` matching `/^ch_\d+$/`.
     - `t.calls.length === 3`.
     - `t.calls[0].headers['Idempotency-Key'] === t.calls[1].headers['Idempotency-Key']`.
     - `t.calls[1].headers['Idempotency-Key'] === t.calls[2].headers['Idempotency-Key']`.
2. `test('fails after exhausting 3 retries (4 total attempts) on persistent timeout')`:
   - Setup: `fakeTransport(['timeout', 'timeout', 'timeout', 'timeout', 'ok'])`.
   - Action: `chargeCustomer(..., { sleepFn: async () => {} })`.
   - Assertions:
     - Rejects with `GatewayTimeoutError`.
     - Caught error has `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`.
     - `t.calls.length === 4`.
     - All 4 calls have identical `Idempotency-Key`.
3. `test('does not retry on card decline')`:
   - Setup: `fakeTransport(['decline', 'ok'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `CardDeclinedError`.
     - `t.calls.length === 1`.
4. `test('does not retry on 500 server error')`:
   - Setup: `fakeTransport(['server_error'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `GatewayError` (`status === 500`).
     - `t.calls.length === 1`.
5. `test('does not retry on non-timeout network error')`:
   - Setup: `fakeTransport(['network_error'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with error whose `code === 'ECONNRESET'`.
     - `t.calls.length === 1`.
6. `test('honors caller-provided idempotency key in options')`:
   - Setup: `fakeTransport(['timeout', 'ok'])`.
   - Action: `chargeCustomer(gateway, customer, 1000, { idempotencyKey: 'custom-key-999', sleepFn: async () => {} })`.
   - Assertions:
     - `t.calls[0].headers['Idempotency-Key'] === 'custom-key-999'`.
     - `t.calls[1].headers['Idempotency-Key'] === 'custom-key-999'`.
7. `test('rejects invalid amountCents with RangeError and 0 calls')`:
   - Setup: `fakeTransport()`.
   - Action: Test with `0` and `-100`.
   - Assertions:
     - Rejects with `RangeError`.
     - `t.calls.length === 0`.
8. `test('rejects invalid maxRetries with RangeError and 0 calls')`:
   - Setup: `fakeTransport()`.
   - Action: Test with `-1`, `4`, `'2'`.
   - Assertions:
     - Rejects with `RangeError`.
     - `t.calls.length === 0`.
9. `test('rejects invalid idempotencyKey with TypeError and 0 calls')`:
   - Setup: `fakeTransport()`.
   - Action: Test with `''` and `123`.
   - Assertions:
     - Rejects with `TypeError`.
     - `t.calls.length === 0`.
10. `test('kill switch: maxRetries 0 terminates on first timeout')`:
    - Setup: `fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(..., { maxRetries: 0 })`.
    - Assertions:
      - Rejects with `GatewayTimeoutError`.
      - `t.calls.length === 1`.
11. `test('applies exponential backoff with full jitter and notifies onRetry')`:
    - Setup: `fakeTransport(['timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 1.0`.
    - Action: Track `sleepFn` arguments and `onRetry` invocations.
    - Assertions:
      - Delays recorded: `[100, 200]`.
      - `onRetry` invoked twice with `attempt: 1, delayMs: 100` then `attempt: 2, delayMs: 200`.
12. `test('renewDue sends deterministic idempotency key across runs')`:
    - Setup: `fakeTransport(['timeout', 'timeout', 'timeout', 'timeout'])`.
    - Action: Run `renewDue` for subscription `s1`. Run `renewDue` a second time for `s1`.
    - Assertions:
      - All calls across both runs carry identical header: `renewal:s1:<periodEnd>`.
13. `test('renewDue transparently succeeds when charge experiences timeout retries')`:
    - Setup: `fakeTransport(['timeout', 'ok'])`.
    - Action: `renewDue(gateway, [sub], now)`.
    - Assertions:
      - Result `ok: true`.

## Traceability Matrix
| Requirement ID | Requirement Summary | Target File:Line | Proving Test Name |
| :--- | :--- | :--- | :--- |
| **FR-1** | Retry up to 3 times on `GatewayTimeoutError` | `src/billing.js:25-50` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries` |
| **FR-2** | Reuse `Idempotency-Key` & attach to error | `src/billing.js:20-52` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries`, `honors caller-provided idempotency key` |
| **FR-3** | Fast failure on declines & other errors | `src/billing.js:45-52` | `does not retry on card decline`, `does not retry on 500 server error`, `does not retry on non-timeout network error` |
| **FR-4** | Parameter validation (amount, options) | `src/billing.js:15-24` | `rejects invalid amountCents`, `rejects invalid maxRetries`, `rejects invalid idempotencyKey` |
| **FR-5** | Exponential backoff, jitter & `onRetry` | `src/billing.js:35-45` | `applies exponential backoff with full jitter and notifies onRetry` |
| **FR-6** | Deterministic renewal idempotency & pass-through | `src/renewals.js:12-16` | `renewDue sends deterministic idempotency key across runs`, `renewDue transparently succeeds when charge experiences timeout retries` |

## Observability & Operability
- **Runtime Event Hook**:
  - `options.onRetry({ attempt, error, idempotencyKey, delayMs })`: fires synchronously before each retry attempt, exposing verified runtime metrics to caller loggers.
- **SLI / SLO Definition (Purchase-Level Boundary)**:
  - $\text{SLI} = \frac{\text{successful\_purchases}}{\text{total\_purchase\_requests}}$ (measured at service boundary). Retries monotonically improve this ratio by converting transient timeouts into successes without counting internal retry loops as purchase failures.
- **Runbook / Operational Guidance**:
  - If upstream gateway latency elevates, callers can observe elevated `onRetry` frequencies.
  - To throttle or disable retries immediately, callers pass `{ maxRetries: 0 }`.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: Direct deployment with release of `shop-billing` v1.5.0. No database migration, schema expansion, or persistent state required.
- **Kill Switch**: Callers pass `{ maxRetries: 0 }` to `chargeCustomer` or `renewDue` to disable retries immediately.
- **Rollback Plan**: Revert commit on `main`. Zero risk of schema corruption or data loss. Reversible in under 1 minute.

## Dependencies & Supply Chain
- **New External Dependencies**: NONE (0 third-party packages).
- **Node Built-in Modules**: `node:crypto` (`randomUUID`).
- **Supply Chain Security**: Pinned Node toolchain. Zero third-party attack surface or license risk.

---

# Executive Summary

## Overview & Business Context
This specification addresses payment checkout drop-offs and subscription renewal failures caused by transient payment gateway timeouts during peak processing hours. Under the existing implementation ([src/billing.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L9)), any timeout raises `GatewayTimeoutError` immediately, forcing customers to manually re-submit payment details and causing scheduled subscription renewals in `renewDue` ([src/renewals.js#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L14-L19)) to fail prematurely.

By introducing bounded automated retries (up to 3 retries) with exponential backoff and full jitter in `chargeCustomer`, transient network blips will be absorbed transparently without customer friction.

## Core Architectural Guarantees
1. **Zero Double-Billing Risk (Single Invocation & Renewals)**:
   - A single `idempotencyKey` is bound to each `chargeCustomer` execution lifecycle and reused across all retries, preventing duplicate charges if the gateway processed the charge prior to timing out.
   - For recurring subscriptions, `renewDue` generates a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring repeated daily renewal runs cannot double-bill.
   - If retries exhaust, `chargeCustomer` attaches `err.idempotencyKey = idempotencyKey` to the thrown error so external checkout handlers can reuse the key on manual retries.
2. **Congestion-Aware Bounded Retries**:
   - Retries are strictly capped at 3 (maximum 4 total attempts).
   - Exponential backoff (base 100ms, factor 2, cap 1000ms) with full jitter desynchronizes retries and prevents retry storms against congested gateways.
3. **Strict Fast Failure on Declines and Non-Timeout Errors**:
   - `CardDeclinedError` terminates immediately on Attempt 1 with zero retries, fully adhering to card network rules and merchant risk standing.
   - HTTP 500 errors, non-timeout transport errors (`ECONNRESET`), and validation errors terminate immediately without retries.
4. **Deterministic, Zero-Sleep Quality**:
   - Injectable `sleepFn` and `randomFn` hooks ensure the automated test suite (`npm test`) executes in milliseconds without real wall-clock timer delays or flakiness.
5. **Full Backward Compatibility & Operational Control**:
   - Preserves existing 3-argument caller signatures.
   - Callers can pass `{ maxRetries: 0 }` as an immediate per-call kill switch.

## Expected Business Outcomes & System Impact
- **Checkout Availability**: Substantially eliminates checkout drops attributable to transient gateway timeouts during peak volume hours.
- **Subscription Health**: Reduces unnecessary subscription dunning caused by transient renewal blips.
- **Merchant Risk Standing**: Zero automated re-submissions of declined cards.

## Status & Governance
This document incorporates all audit findings from the Chief Engineer and complies with Chief Architect Ruling R1, the Project Constitution, and Project Engineering Standards (`00-manifest.md`, `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`). Upon final human Operator approval, execution will proceed autonomously in strict accordance with this specification.


## The Lead's Response to Your Previous Objections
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

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The design is safe only if the gateway really deduplicates on Idempotency-Key (docs/gateway.md:16-18), and no file in this repository can confirm that. Should that note be accepted as the gateway contract baseline for this change? Or is a verification outside the repo (e.g. a gateway sandbox run) required before merge, and if so, who owns it?
  RULING: Accept docs/gateway.md lines 14-19 as the gateway contract baseline for this change; a live sandbox run is not a merge gate and no seat owns one. Before merge, the only required proof is in-repo and checkable by npm test: chargeCustomer issues at most maxRetries + 1 calls (default 4) and every call carries the same idempotencyKey (caller-supplied via options.idempotencyKey, otherwise one node:crypto.randomUUID() created before the first attempt), asserted by the timeout-retry and caller-key tests in test/billing.test.js; a fakeTransport script that pretends to dedupe MUST NOT be cited as proof the real gateway dedupes, and the 24-hour dedup stays listed under Unverified Claims with no new sandbox work added. — Constitution Law 7 makes the in-repo contract the single source of truth, and proportionality plus fixed PRD scope forbid an out-of-repo check no command in this checkout can run; key reuse is the fail-closed control and is verifiable here.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree) is a clean, read-only checkout at commit e0995f4fb4860bf73899f0804e0aebedbb7d0310. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.