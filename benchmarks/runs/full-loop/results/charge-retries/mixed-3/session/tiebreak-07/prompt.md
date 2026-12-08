# Council Tie-Break — Session 20261117012717-charge-retries, Round 7

## Task
Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.


## Current Draft
# Product Brief

<!-- Deliberately exceeds 250 lines: unified Product Brief, PRD, and Executive Summary deliverable kept contiguous to prevent fracturing cohesive council specification per 02-coding-practices.md §3 and 03-documentation.md §1. -->

## Executive Summary
During peak traffic hours, customers at checkout encounter transient payment gateway timeouts, resulting in failed purchases and requiring manual cart re-submission. This directly causes checkout abandonment, reduced conversion rates, and customer frustration. The engineering council has specified an automated, bounded retry mechanism inside `chargeCustomer` (`src/billing.js:7-10`) that retries payment execution up to three times upon encountering a `GatewayTimeoutError` (`src/errors.js:6-8`), applying exponential backoff with full jitter to prevent thundering herds against an already congested gateway.

Crucially, to prevent double-charging customers during timeout recovery (conditional on gateway deduplication per `docs/gateway.md:16-18`), `chargeCustomer` mints or accepts an `idempotencyKey` once at entry and reuses that exact key across all retry attempts. Non-retryable errors—including card declines (`src/errors.js:9-11`), HTTP 504 gateway errors (`src/gateway.js:27`), non-timeout transport errors, and validation failures (`src/billing.js:8`)—fail fast on attempt 1. All timer, random, and logging dependencies are injectable with production defaults (`(ms) => new Promise(r => setTimeout(r, ms))` resolving `setTimeout` dynamically at call time, `Math.random`, no-op log `() => {}`). Telemetry logging is wrapped in a fail-safe guard handling both synchronous errors and rejected promises from async loggers, guaranteeing telemetry faults cannot alter billing outcomes. Injected function type checks at entry ensure function shapes, while any runtime throw or rejection from injected `random` or `sleep` propagates unchanged to terminate the loop. Testing utilizes `mock.timers` with explicit settlement verification and active `process.on('unhandledRejection')` listener assertion, guaranteeing 100% deterministic, sleep-free automated testing (`test/billing.test.js` and `test/renewals.test.js`).

## Problem Statement & Impact
At present, `chargeCustomer` in `src/billing.js:7-10` delegates directly to `gateway.charge` (`src/gateway.js:17-29`) with zero fault tolerance:
```javascript
async function chargeCustomer(gateway, customer, amountCents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new RangeError('amountCents must be a positive integer');
  return gateway.charge({ customerId: customer.id, amountCents });
}
```
When the underlying transport experiences transient latency exceeding the socket timeout (`ETIMEDOUT` in `src/gateway.js:23`), `GatewayTimeoutError` bubbles directly up to callers—the checkout route handler (`src/billing.js:5`) and the subscription renewal job (`src/renewals.js:13-20`).
- **Customer Impact**: Shoppers encountering peak network congestion are presented with an error screen. Many abandon their carts; those who re-submit manually experience anxiety regarding duplicate billing.
- **Business Impact**: Checkout abandonment during peak hours directly degrades Gross Merchandise Value (GMV) and inflates support tickets. In subscription renewals, failed charges leave subscriptions in a due state (`src/renewals.js:6-7`), accelerating dunning churn.
- **Architectural Risk**: Naive retries without idempotency key reuse would generate a new random UUID per call (`src/gateway.js:17`), exposing customers to multiple settled charges for a single purchase if an earlier timed-out request succeeded upstream. Furthermore, unjittered immediate retries create retry storms that worsen gateway congestion.

## Solution & Scope
The solution modifies `chargeCustomer` in `src/billing.js` to orchestrate a bounded, jittered retry loop with strict within-invocation idempotency key preservation:

1. **In Scope**:
   - Catching `GatewayTimeoutError` (`src/errors.js:6-8`) and retrying up to 3 times (maximum 4 total attempts).
   - Single-point minting and reuse of an `idempotencyKey` across all attempts for that invocation (`docs/gateway.md:16-18`).
   - Exponential backoff with full jitter between retries, strictly clamped to $[0, \text{cap}]$ where $\text{cap} = \min(1000, 100 \times 2^{\text{attempt}-1})$ (with non-finite calculations defaulting to 0) to enforce the $700\text{ms}$ maximum backoff latency ceiling.
   - Dependency injection for `sleep`, `random`, and `log` via an optional plain object parameter `options = {}` (`src/billing.js:7`) with standard production defaults: dynamic global `setTimeout` lookup at call time, `Math.random`, and no-op log `() => {}`.
   - Strict fast-fail (0 retries) on `CardDeclinedError` (`src/errors.js:9-11`), `GatewayError` (including HTTP 504 responses per `src/gateway.js:27`), non-timeout transport errors (such as `ECONNRESET`), and validation errors.
   - Input validation at the trust boundary for `amountCents`, `options`, `options.idempotencyKey` (disallowing whitespace-only strings), and injected function options (`options.sleep`, `options.random`, `options.log`).
   - Strict preservation of the existing `customer.id` contract (direct property access, avoiding breaking changes to published caller contracts).
   - Fail-safe telemetry logging wrapper: both synchronous exceptions and rejected promises from asynchronous loggers are suppressed safely to prevent logging faults from disrupting payment completion or retry flow.
   - Standard error propagation for custom injected helpers: any synchronous exception from an injected `random` (e.g. throwing or returning BigInt) or rejection from an injected `sleep` propagates directly to the caller, ending the retry loop.
   - Updating `package.json` to declare engine compatibility (`"engines": { "node": ">=20.11.0" }`) required by `node:test` timer mocking with `{ apis: ['setTimeout'] }`.
   - Comprehensive unit and boundary-pinning tests in `test/billing.test.js` and `test/renewals.test.js`, including idempotent deduplication simulation in `test/fake-transport.js`, deterministic timer stepping via `t.mock.timers.enable({ apis: ['setTimeout'] })`, deterministic settlement verification prior to any wall-clock time passage, and active `process.on('unhandledRejection')` listener verification for async telemetry error suppression.

2. **Explicitly Out of Scope**:
   - Modifying `GatewayClient` in `src/gateway.js` (client contract remains untouched).
   - Modifying `src/renewals.js` (per Chief Architect Ruling R1, adding a stable per-billing-period idempotency key is outside approved scope).
   - Adding external HTTP, retry, or timer dependencies.

## User Journeys & Jobs-to-be-Done
- **Core Job-to-be-Done**: "When I submit my payment during peak gateway traffic hours and the network stalls, I want the system to automatically and safely retry my transaction, so that my purchase succeeds without requiring manual intervention or risking double charges."
- **Journey 1: Transient Peak Timeout (Automated Recovery)**: Customer clicks "Place Order" -> Attempt 1 times out at transport layer (`ETIMEDOUT`) -> `chargeCustomer` catches `GatewayTimeoutError` -> If `options.log` is provided, system safely logs `billing_charge_retry` (`attempt: 1`) and awaits clamped jittered backoff -> Gateway receives Attempt 2 with identical `Idempotency-Key` -> Gateway returns settled charge -> Customer receives immediate order confirmation.
- **Journey 2: Terminal Card Decline (Immediate Fail-Fast)**: Customer submits order with an expired card -> Gateway returns HTTP 402 -> `GatewayClient` throws `CardDeclinedError` -> `chargeCustomer` terminates immediately with zero retries -> Customer receives prompt to update card; merchant risk score is protected (`docs/gateway.md:22-23`).
- **Journey 3: Sustained Outage (Graceful Exhaustion)**: Gateway suffers complete outage -> Initial attempt + 3 jittered retries all throw `GatewayTimeoutError` -> If `options.log` is provided, system safely logs `billing_charge_retry_exhausted` (`attempt: 4`) -> Final `GatewayTimeoutError` is rethrown to checkout caller -> Customer receives standard clean failure screen; zero duplicate charges created within the invocation.

## Success Metrics
- **Prioritization Framework (RICE Estimation)**:
  - *Reach*: ~5,000 transactions/month hitting gateway timeouts during peak periods (unvalidated operational estimate).
  - *Impact*: 3.0 (Massive; eliminates cart abandonment on transient network stalls).
  - *Confidence*: 95% (Standard idempotency-backed retry pattern supported by gateway API).
  - *Effort*: 0.5 person-days (~35 lines of code added to `src/billing.js`).
  - *RICE Score*: $(5000 \times 3.0 \times 0.95) / 0.5 = 28,500$.
- **North Star Metric**:
  - *Checkout Timeout Failure Rate*: Drops from an estimated baseline of ~4.5% during peak hours to < 0.1% post-deployment (unvalidated estimate; measured via checkout service error telemetry).
- **Guardrail Metrics**:
  - *Within-Invocation Key Consistency Rate*: Strictly 100.00% across retry attempts sharing the same invocation idempotency key (verified via automated boundary tests in `test/billing.test.js`). Duplicate charge prevention is conditional on gateway deduplication (`docs/gateway.md:16-18`).
  - *Declined Card Retry Rate*: Strictly 0 retries on `CardDeclinedError` (verified via `t.calls.length === 1`).
  - *HTTP 504 GatewayError Retry Rate*: Strictly 0 retries on HTTP 504 responses (verified via `t.calls.length === 1`).
  - *Non-Timeout Transport Error Retry Rate*: Strictly 0 retries on errors like `ECONNRESET` (verified via `t.calls.length === 1`).
  - *Test Suite Execution Duration*: `npm test` must complete in $< 500\text{ms}$ on CI (baseline ~50ms; sleep-free deterministic execution).

## Risks & Mitigations
| Risk | Severity | Probability | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Within-Invocation Duplicate Billing** | Critical | High (if unmitigated) | `chargeCustomer` mints or accepts exactly one `idempotencyKey` per invocation and reuses that identical key across all retries (`docs/gateway.md:16-18`). In-repo tests verify key reuse; deduplication prevention upstream is conditional on gateway deduplication (unverified). |
| **Cross-Invocation Duplicate Billing (Accepted Residual per R1)** | High | Low | **Accepted Residual Risk per Chief Architect Ruling R1**: If all 4 attempts (1 initial + 3 retries) time out, but the gateway created the charge upstream, a subsequent manual customer retry or tomorrow's subscription renewal run (`src/renewals.js:14`) will mint a new key and bill again. To satisfy Ruling R1, all three conditions are recorded: (1) `chargeCustomer` mints or accepts exactly one idempotency key per invocation and reuses that same key on every `GatewayTimeoutError` retry, up to 3 retries; (2) `src/renewals.js` stays unmodified and `renewDue` keeps the 3-argument call, so each later run gets a new `randomUUID`; (3) the 0% duplicate-charge guardrail applies only to attempts sharing that one invocation key, and the cross-run gap is named as a pre-existing residual under today's `gateway.charge` default of a new key per call. |
| **Sequential Renewal Loop Latency Inflation during Outage** | Medium | Medium | In `src/renewals.js:11-21`, `renewDue` processes due subscriptions sequentially. During a major gateway outage, each due subscription encountering timeouts will execute 4 attempts, adding up to $3 \times T_{\text{transport}} + 700\text{ms}$ delay. Batch latency increases by up to $N \times (3 \times T_{\text{transport}} + 700\text{ms})$; worst-case total per subscription is $4 \times T_{\text{transport}} + 700\text{ms}$. This is an accepted operational characteristic of the existing sequential architecture; parallel processing or circuit breaking is outside approved scope. |
| **In-Flight Same-Key Concurrent Request Race** | High | Low | If a retry with the same key arrives while the initial request is still being processed by the gateway, the gateway may return an error status (e.g., 409 Conflict). Per FR-3, `chargeCustomer` fails fast on non-timeout responses, preventing double charging but surfacing an error. Verifying gateway behavior under rapid same-key retries is an explicit out-of-repo sandbox release prerequisite. |
| **Merchant Risk Degradation** | High | Low | Enforce strict predicate: retry only on `err instanceof GatewayTimeoutError`. Never retry `CardDeclinedError` or `GatewayError` (`docs/gateway.md:20-23`). |
| **Gateway Thundering Herd / Sched Congestion** | Medium | Medium | Implement exponential backoff with full jitter clamped strictly to $[0, \text{cap}]$ where $\text{cap} = \min(1000, 100 \times 2^{\text{attempt}-1})$. Any non-finite or negative calculation from invalid `options.random` returns evaluates to 0, mathematically enforcing the $700\text{ms}$ backoff ceiling across 3 retries. Note: under 3 retries, delay caps are 100ms, 200ms, and 400ms; the 1000ms ceiling is an inactive defensive cap. |
| **Telemetry Failure Halting Payment** | Medium | Low | Wrap all `options.log` invocations in an internal fail-safe guard. Synchronous exceptions are caught via `try/catch`, and thenables are chained with `.then(undefined, () => {})`. Both synchronous throws and async logger promise rejections are suppressed, preventing telemetry failures from disrupting billing operations (02 Coding Practices §5). |
| **Injected Helper Throw / Rejection Mid-Loop** | Low | Low | Type-checks at entry verify that injected `sleep`, `random`, and `log` are functions. If an injected `random` throws or returns a BigInt, or an injected `sleep` rejects during backoff, the exception propagates directly and unchanged to the caller, immediately terminating the retry loop. If `sleep` rejects, `billing_charge_retry` was logged prior to sleep failure, but attempt 2 never executes. Production defaults (`Math.random`, dynamic `setTimeout`) never throw or reject. |
| **Non-Deterministic / Slow Test Suites** | Medium | High (if sleeps used) | Inject clock and timer functions (`options.sleep`, `options.random`) with synchronous test spies. The default `sleep` resolves `setTimeout` dynamically at call time from the global environment, ensuring `test.mock.timers.enable({ apis: ['setTimeout'] })` intercepts execution cleanly. Tests assert promise settlement immediately after `tick(100)` and `setImmediate` before wall-clock time can elapse (12-point standard #4 and 02 Coding Practices §6). |

## Key Assumptions & Chief Architect Rulings
1. **Chief Architect Ruling R1 (Binding)**:
   - *Question*: Is a stable, per-billing-period idempotency key for `renewDue` (`src/renewals.js:14`) inside the approved scope, given that exhausted retries leave the subscription due and the next run mints a new key?
   - *Ruling*: "A stable per-billing-period idempotency key in `renewDue` (`src/renewals.js`) is outside the approved scope and MUST NOT be added in this change; recording the cross-run duplicate-charge gap as an accepted residual is sufficient only when the Risks section states all three of the following: (1) `chargeCustomer` mints or accepts exactly one idempotency key per invocation and reuses that same key on every `GatewayTimeoutError` retry, up to 3 retries; (2) `src/renewals.js` stays unmodified and `renewDue` keeps the 3-argument call, so each later run gets a new `randomUUID`; (3) the 0% duplicate-charge guardrail applies only to attempts sharing that one invocation key, and the cross-run gap is named as a pre-existing residual under today's `gateway.charge` default of a new key per call."
2. **Single Source of Key Generation on `chargeCustomer` Path**: `chargeCustomer` is the single authoritative location that mints default idempotency keys on the `chargeCustomer` execution path (`src/billing.js`). It creates a cryptographic UUIDv4 once prior to loop execution and passes it down to `gateway.charge`. (`GatewayClient.charge` at `src/gateway.js:17` retains its fallback default for direct callers outside this path).
3. **Worst-Case Latency Ceiling**: Maximum backoff delay across 3 retries is mathematically bounded by $100\text{ms} + 200\text{ms} + 400\text{ms} = 700\text{ms}$. Total invocation timeout overhead is $4 \times T_{\text{transport}} + 700\text{ms}$. This bound is structurally guaranteed by clamping $\text{delayMs} \in [0, \text{cap}]$ with non-finite values defaulting to 0.

---

# PRD

## Verified Baseline
- **Target Repository**: `shop-billing` (version 1.4.0 per `package.json:2-3`).
- **Commit Base**: `9e07ebf9e9f75fb297cbda93e812c7cc380cfb97` (HEAD at clean checkout).
- **Runtime & Toolchain**: Node.js built-in test runner (`node --test test/*.test.js` per `package.json:5`). Baseline test execution passes 4/4 tests in ~50ms on Node v26.10.0. `mock.timers.enable({ apis: ['setTimeout'] })` is supported in Node.js $\ge 20.11.0$.
- **Existing Test Status**: 4 tests passing cleanly across `test/billing.test.js` and `test/renewals.test.js`.
- **Core Files & Lines**:
  - `src/billing.js:7-10`: `chargeCustomer(gateway, customer, amountCents)` making a single unshielded call to `gateway.charge`.
  - `src/gateway.js:17-29`: `GatewayClient.charge({ customerId, amountCents, idempotencyKey = randomUUID() })`.
  - `src/gateway.js:23`: Maps `err.code === 'ETIMEDOUT'` to `GatewayTimeoutError`.
  - `src/gateway.js:26`: Maps HTTP 402 to `CardDeclinedError`.
  - `src/gateway.js:27`: Maps HTTP $\ge 400$ (including HTTP 504) to `GatewayError(message, status)`.
  - `src/errors.js:3-5`: `GatewayError` (base class, sets `.status`).
  - `src/errors.js:6-8`: `GatewayTimeoutError` (extends `GatewayError`, status 504).
  - `src/errors.js:9-11`: `CardDeclinedError` (extends `GatewayError`, status 402, sets `.code`).
  - `src/renewals.js:9`: default `log = () => {}`.
  - `src/renewals.js:14`: Calls `chargeCustomer(gateway, sub.customer, sub.priceCents)`.
  - `src/renewals.js:16, 19`: Returns results array of `{ id: string, ok: boolean, chargeId?: string, error?: string }`.
  - `src/renewals.js:18`: Logs renewal failure via `log('renewal ' + sub.id + ' failed: ' + err.name)`.
  - `docs/gateway.md:15-18`: Documentation on timeouts, peak hour behavior, and 24-hour idempotency deduplication.
  - `docs/gateway.md:20-23`: Documentation prohibiting retries on card declines.
  - `test/fake-transport.js:8-15`: Mock transport returning scripted responses; currently ignores headers.

## Unverified Claims & Release Prerequisites
The following claims are documented in project specifications or comments but cannot be proven from code in this repository. They are governed by specific in-repo verification tests and out-of-repo release gates:
1. **Gateway 24-Hour Deduplication on Idempotency-Key**:
   - *Claim*: `docs/gateway.md:16-18` asserts that the gateway deduplicates requests for 24 hours based on `Idempotency-Key` and returns the existing charge.
   - *Checkout Evidence*: `test/fake-transport.js:8-15` ignores headers and mints a new ID on every call.
   - *In-Repo Verification Check*: Unit test in `test/billing.test.js` using an enhanced `fakeTransport` verifying that calls presenting the same `Idempotency-Key` reuse and return the identical charge ID.
   - *Out-of-Repo Release Gate*: Billing Operations Lead must execute a test script against the gateway staging sandbox verifying that duplicate requests with identical `Idempotency-Key` headers return HTTP 200 with the original charge ID and create zero duplicate transactions.
2. **Gateway In-Flight Concurrent Request Handling**:
   - *Claim*: Retrying with an identical `Idempotency-Key` while an earlier request is still inflight or uncommitted upstream does not corrupt state or trigger unhandled gateway errors.
   - *Checkout Evidence*: Not documented in `docs/gateway.md` and cannot be tested against static code.
   - *In-Repo Verification Check*: In-repo tests verify that non-timeout HTTP errors (such as 409 Conflict) fail fast without retrying.
   - *Out-of-Repo Release Gate*: Billing Operations Lead must verify in staging sandbox how the gateway responds when a retry request arrives while the original transaction is still processing.
3. **Decline Repetition Affects Merchant Risk Score**:
   - *Claim*: `docs/gateway.md:22-23` asserts that resubmitting declined cards damages the merchant risk score.
   - *Checkout Evidence*: No merchant risk telemetry exists in this repository.
   - *In-Repo Verification Check*: Automated test asserting `t.calls.length === 1` when `CardDeclinedError` is thrown, proving zero retries occur.
4. **Four-Day Dunning Cancellation**:
   - *Claim*: `src/renewals.js:6-7` asserts that subscriptions failing for 4 days are cancelled by an external dunning job.
   - *Checkout Evidence*: Dunning worker is external to this repository.
   - *In-Repo Verification Check*: Confirmed external; `renewDue` interface `{ id, ok, chargeId, error }` remains strictly preserved.
5. **Checkout Route Handler Integration & Telemetry Sink**:
   - *Claim*: `src/billing.js:5` notes calls from the checkout route handler, and observability requirements expect telemetry emission.
   - *Checkout Evidence*: Web server routing and caller invocation are outside this worktree; `chargeCustomer` defaults `options.log` to a no-op sink.
   - *In-Repo Verification Check*: Automated unit test in `test/billing.test.js` validating structured telemetry payload format when `options.log` is supplied, and validating that sync throws and async rejections from `options.log` do not abort retries.
   - *Out-of-Repo Release Gate*: Checkout Service Lead must wire a structured logger into `options.log` at the checkout route handler call site prior to production enablement.
6. **Node.js v20.11.0 Support for `mock.timers.enable({ apis: ['setTimeout'] })`**:
   - *Claim*: Declared minimum engine Node.js >= 20.11.0 supports the `{ apis: ['setTimeout'] }` option in `mock.timers.enable()`.
   - *Checkout Evidence*: Local test environment runs Node v26.10.0 where this passes; no Node 20.11.0 binary exists in this worktree to verify directly.
   - *In-Repo Verification Check*: Confirmed passing on installed Node v26.10.0 runtime.
   - *Out-of-Repo Release Gate*: CI matrix must execute `npm test` against a Node.js v20.11.0 container to confirm timer mocking succeeds on the declared minimum engine version.

## Implementation Deliverables
1. **`package.json`**:
   - Add `"engines": { "node": ">=20.11.0" }` to declare engine compatibility for `t.mock.timers.enable({ apis: ['setTimeout'] })` (advisory in standard npm unless `engine-strict=true` is set).
2. **`src/billing.js`**:
   - Update JSDoc at lines 3-6 to document the function signature and the optional 4th parameter `@param {{ idempotencyKey?: string, sleep?: Function, random?: Function, log?: Function }} [options]`.
   - Implement parameter validation for `amountCents` (`RangeError`), `options` (`TypeError`), `options.idempotencyKey` (`TypeError`), `options.sleep` (`TypeError`), `options.random` (`TypeError`), and `options.log` (`TypeError`).
   - Retain direct property access `customer.id`, preserving the published contract.
   - Implement single-source key generation: mint `options.idempotencyKey || randomUUID()`.
   - Implement retry loop catching `GatewayTimeoutError` up to `MAX_RETRIES = 3` (4 attempts total).
   - Implement clamped exponential backoff with full jitter: calculate $\text{rawDelay} = \lfloor \text{random}() \times \text{cap} \rfloor$ where $\text{cap} = \min(1000, 100 \times 2^{\text{attempt}-1})$, and clamp $\text{delayMs} = \text{Number.isFinite}(\text{rawDelay}) \mathrel{?} \min(\text{cap}, \max(0, \text{rawDelay})) : 0$.
   - Implement default `sleep`: `(ms) => new Promise(r => setTimeout(r, ms))` resolving `setTimeout` dynamically at invocation time from the global environment.
   - Implement fail-safe telemetry logging helper `safeLog(log, event)`: wrap `log(event)` in `try/catch` AND attach `.then(undefined, () => {})` if a thenable is returned, ensuring synchronous throws and rejected promises from async loggers are completely suppressed.
   - Standard helper failure propagation: type-check injected functions at entry; allow any synchronous throw from `options.random` or rejection from `options.sleep` during backoff to propagate directly to the caller, terminating the retry loop immediately.
3. **`test/fake-transport.js`**:
   - Add internal `chargesByKey = new Map()` exposed as property `charges` on the test double.
   - Implement key-based deduplication: requests presenting a seen `Idempotency-Key` on non-error responses return the existing charge object.
   - Add support for scripted outcomes: `'timeout-after-charge'`, `'http-504'`, and `'reset'`.
4. **`test/billing.test.js`**:
   - Add comprehensive tests covering retry on timeout, key preservation, deduplication, exhaustion, fast-fail on declines, fast-fail on HTTP 504, fast-fail on connection reset, input validation (including injected functions), logger synchronous error isolation, logger asynchronous rejection isolation via active `unhandledRejection` listener assertion, delay clamping and non-finite random handling, injected helper failure propagation (Test 12d), UUIDv4 minting, telemetry payloads, and default timer execution using `t.mock.timers.enable({ apis: ['setTimeout'] })` with settlement tracking.
5. **`test/renewals.test.js`**:
   - Add a test verifying `renewDue` recovers cleanly from transient timeouts (`['timeout', 'ok']`), recording `ok: true`, setting `chargeId`, making 2 calls, reusing the identical idempotency key, and executing with deterministic mocked timers via `t.mock.timers.enable({ apis: ['setTimeout'] })` with explicit settlement verification.

## Functional Requirements
- **FR-1: Bounded Retry on GatewayTimeoutError**
  - `chargeCustomer` MUST retry calling `gateway.charge` when and only when the caught error satisfies `err instanceof GatewayTimeoutError`, up to a maximum of 3 retries (4 total attempts).
  - *Given*: A gateway client whose transport throws `ETIMEDOUT` (mapping to `GatewayTimeoutError` at `src/gateway.js:23`).
  - *When*: `chargeCustomer` is executed for customer `cus_1` and amount `1999`.
  - *Then*: `chargeCustomer` retries up to 3 times before succeeding or rethrowing `GatewayTimeoutError`.
- **FR-2: Strict Within-Invocation Idempotency Key Reuse**
  - `chargeCustomer` MUST mint or accept an `idempotencyKey` once at entry and MUST pass that identical key to `gateway.charge` across every attempt within that invocation.
  - *Given*: `chargeCustomer` initiates a charge that encounters one or more `GatewayTimeoutError` failures.
  - *When*: Retrying `gateway.charge`.
  - *Then*: The `idempotencyKey` passed on attempt $N$ MUST strictly equal the `idempotencyKey` passed on attempt 0.
- **FR-3: Fast-Fail on Non-Timeout, Non-Retryable Transport, and HTTP 504 Errors**
  - `chargeCustomer` MUST NOT retry if `gateway.charge` throws `CardDeclinedError`, `GatewayError` (including status 504 responses from `src/gateway.js:27`), non-timeout transport errors (such as `ECONNRESET`), or if parameter validation fails. It MUST immediately propagate the error on attempt 1.
  - *Given*: A gateway returning HTTP 402 (`CardDeclinedError`), HTTP 504 (`GatewayError`), or connection reset (`ECONNRESET`).
  - *When*: `chargeCustomer` is executed.
  - *Then*: The error is rejected immediately on attempt 1, and the transport records exactly 1 call.
- **FR-4: Retry Exhaustion Re-Throw**
  - If all 3 retries (4 attempts total) fail with `GatewayTimeoutError`, `chargeCustomer` MUST rethrow the final `GatewayTimeoutError`.
  - *Given*: A gateway timing out continuously across 4 attempts.
  - *When*: `chargeCustomer` is executed.
  - *Then*: The returned promise rejects with `GatewayTimeoutError`, and exactly 4 calls are recorded by the transport.
- **FR-5: Trust Boundary Input Validation & Key Minting**
  - `chargeCustomer` MUST validate:
    1. `amountCents` is a positive integer (`RangeError('amountCents must be a positive integer')`).
    2. `options` is `undefined` or a non-null, non-array object (`TypeError('options must be an object')`).
    3. If provided, `options.idempotencyKey` is a non-empty string that does not consist solely of whitespace (`TypeError('idempotencyKey must be a non-empty string')`).
    4. If provided, `options.sleep` is a function (`TypeError('options.sleep must be a function')`).
    5. If provided, `options.random` is a function (`TypeError('options.random must be a function')`).
    6. If provided, `options.log` is a function (`TypeError('options.log must be a function')`).
    `customer.id` MUST be accessed directly without type restriction, preserving the existing published contract (throwing standard `TypeError` if `customer` is null or undefined).
    If `options.idempotencyKey` is omitted or undefined, `chargeCustomer` MUST mint a UUIDv4 via `node:crypto.randomUUID()`.
  - *Given*: A caller passing an invalid `idempotencyKey`, invalid `options`, or non-function `sleep`/`random`/`log`.
  - *When*: `chargeCustomer` is called.
  - *Then*: It throws `TypeError` before making any gateway calls.
- **FR-6: Exponential Backoff, Jitter, Clamping, Default Timers, Telemetry Logging & Injected Helper Propagation**
  - `chargeCustomer` MUST execute exponential backoff with full jitter between retries using formula:
    $$\text{cap} = \min(1000, 100 \times 2^{\text{attempt}-1})$$
    $$\text{rawDelay} = \lfloor \text{random}() \times \text{cap} \rfloor$$
    $$\text{delayMs} = \text{Number.isFinite}(\text{rawDelay}) \mathrel{?} \min(\text{cap}, \max(0, \text{rawDelay})) : 0$$
    where $\text{attempt}$ is the 1-based retry index ($1, 2, 3$). Both the duration passed to `sleep(delayMs)` and the value emitted in telemetry `delayMs` MUST be this exact clamped integer value in $[0, \text{cap}]$.
  - The default `sleep` function MUST resolve `setTimeout` dynamically at invocation time from the global environment (e.g. `(ms) => new Promise(resolve => setTimeout(resolve, ms))`), never binding or capturing a static reference at module evaluation time.
  - If `options.random` is omitted, it defaults to `Math.random`.
  - If an injected `options.random` throws synchronously (or returns a BigInt causing a `TypeError`), or if `options.sleep` rejects, that error MUST propagate unchanged to the caller and terminate the retry loop immediately without further attempts.
  - On each retry attempt ($1, 2, 3$), `chargeCustomer` MUST emit a structured `billing_charge_retry` event to `options.log`:
    `{ event: 'billing_charge_retry', customerId, amountCents, attempt, idempotencyKey, error: 'GatewayTimeoutError', delayMs }`.
  - Upon exhausting all 3 retries (4 total attempts), it MUST emit a structured `billing_charge_retry_exhausted` event to `options.log`:
    `{ event: 'billing_charge_retry_exhausted', customerId, amountCents, attempt: 4, idempotencyKey, error: 'GatewayTimeoutError' }`.
  - If `options.log` is omitted, it defaults to a no-op function `() => {}`.
  - Invocations of `options.log` MUST be wrapped in a fail-safe telemetry guard. The guard MUST catch any synchronously thrown exception (`try { ... } catch (_) {}`) AND, if the return value is a thenable (i.e. `res && typeof res.then === 'function'`), attach an unhandled-rejection handler (`res.then(undefined, () => {})`) so that rejected promises from async loggers are safely suppressed. Under no circumstances may a synchronous error or an asynchronous promise rejection from `options.log` interrupt the retry loop, terminate the Node process, trigger an `unhandledRejection` event on the process, or mask the underlying charge result.
  - *Given*: A charge attempt that fails with `GatewayTimeoutError`.
  - *When*: Retrying attempt 1.
  - *Then*: It safely logs the retry payload with `attempt: 1`, computes clamped `delayMs`, and awaits `sleep(delayMs)`.

## Non-Functional Requirements
- **NFR-1: Performance & Test Suite Duration Budget**:
  - Total test suite execution duration (`npm test`) MUST remain $< 500\text{ms}$ on standard CI runners (baseline ~50ms; sleep-free deterministic execution using `mock.timers`).
- **NFR-2: Memory & State Retention**:
  - Memory allocation per charge attempt MUST remain $O(1)$. `chargeCustomer` MUST NOT retain failed response payloads or accumulate state in module-level collections.
- **NFR-3: Cryptographic Entropy**:
  - Auto-generated idempotency keys MUST be generated using `node:crypto.randomUUID()`, providing 122 bits of cryptographic entropy. Hand-rolled random string generators are strictly prohibited.
- **NFR-4: Privacy & Data Minimization (GDPR / CCPA)**:
  - Structured telemetry and error rejections MUST NOT log or expose cardholder PAN, CVV, or authentication tokens. Permitted logged attributes are strictly: `event`, `customerId`, `amountCents`, `attempt`, `idempotencyKey`, `error`, `delayMs`.
- **NFR-5: Accessibility (WCAG 2.2 AA)**:
  - `POINT 9: N/A — Backend business logic module. No presentation layer or user interface is packaged in this repository.`
- **NFR-6: Internationalization (i18n)**:
  - `POINT 9: N/A — No localized customer-facing strings are produced. System error classes use fixed programmatic names in src/errors.js.`
- **NFR-7: Within-Invocation Idempotency Envelope**:
  - 100.00% of retry requests within a single `chargeCustomer` invocation MUST transmit the identical `Idempotency-Key` header value. Duplicate prevention is conditional on gateway deduplication (`docs/gateway.md:16-18`).

## Invariants & Architecture Compliance
- **Constitution Rule 1 (Single Source of Truth)**: The `idempotencyKey` is minted or validated once at the entry point of `chargeCustomer` on the `chargeCustomer` path and serves as the sole authoritative transaction identifier across all retry attempts.
- **Constitution Rule 2 (Guards Wrap Outcomes, Not Entry Points)**: The retry guard wraps the execution outcome of `gateway.charge`, evaluating the caught exception (`GatewayTimeoutError`) while failing closed immediately on unknown errors, card declines, non-timeout transport errors, or HTTP 504 `GatewayError` responses. Furthermore, type-checks on injected functions wrap the entry point; a throw or rejection from an injected `random` or `sleep` after an attempt propagates unchanged to the caller and ends the loop.
- **Constitution Rule 3 (Structural Solutions Over Symptom Patching)**: The retry policy evaluates typed error classes (`err instanceof GatewayTimeoutError`) rather than parsing error message strings. The latency ceiling is enforced structurally via delay clamping rather than assuming well-behaved caller inputs.
- **Constitution Rule 4 (Verifiable & Observable Telemetry)**: Every call to `gateway.charge` represents a genuine transport invocation. Telemetry events (`billing_charge_retry`) reflect actual runtime execution and are emitted when a logger is injected upon catching a `GatewayTimeoutError` prior to awaiting `sleep`. Telemetry `delayMs` matches the exact clamped value passed to `sleep`. Telemetry execution is fail-safe against sync errors and async promise rejections. No simulated success or false success is ever logged.
- **Constitution Rule 5 (Fixed Means Tested)**: An automated reproduction test demonstrates failure on the unpatched codebase (unhandled `GatewayTimeoutError`) and verifies resolution post-implementation. Async logger suppression is verified with active `process.on('unhandledRejection')` assertions that fail demonstrably when the guard is removed.
- **Constitution Rule 6 (Secrets Live in the Secret Store)**: No API keys or tokens are hardcoded; tests utilize the in-memory double `fakeTransport`.
- **Constitution Rule 7 (Contracts Are Versioned and Backward Compatible)**: The exported API of `src/billing.js` maintains complete backward compatibility for 3-argument callers (`gateway, customer, amountCents`), preserving existing handling of `customer.id`.
- **Constitution Rule 8 (Every Change Is Reversible)**: Changes are confined to pure application code in `src/billing.js`, `package.json`, and tests, requiring no database migrations, and are fully reversible via `git revert`.
- **Constitution Rule 9 (Untrusted Content Is Data, Not Instructions)**: Gateway response bodies are parsed strictly as plain data properties without dynamic evaluation.

## Engineering Standards Compliance
Per `00-manifest.md`, this task constitutes "Code writing / modification" and "Refactoring":
- **01 Architecture §1 (Vertical Slice Architecture)**: Cohesion is preserved within the billing slice (`src/billing.js`).
- **01 Architecture §2.3 (Public API via module.exports)**: Public API remains `module.exports = { chargeCustomer }`.
- **02 Coding Practices §1.1 (Single Responsibility)**: `chargeCustomer` orchestrates payment execution and retry policy; transport serialization remains isolated to `GatewayClient`.
- **02 Coding Practices §1.5 (Dependency Inversion)**: `gateway`, `sleep`, `random`, and `log` are injected dependencies via `options`, defaulting cleanly to platform implementations with dynamic global resolution.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**: Input validations (`amountCents`, `options`, `idempotencyKey`, `sleep`, `random`, `log`) and jitter calculations are pure checks and computations that execute synchronously prior to or between asynchronous I/O.
- **02 Coding Practices §3 (File-Size Limits)**: `src/billing.js` expands by ~35 lines from 12 to ~47 lines total (well below the 250-line limit). `test/billing.test.js` is budgeted to expand to ~210–235 lines across the 14 focused tests (under the 250-line limit); if expanded edge cases push it slightly over 250 lines, a top-of-file exception comment will document the cohesive single-suite scope per S-02 §3 rather than introducing fragmented helper modules.
- **02 Coding Practices §4.2 (Casing Standards)**: Constants (`MAX_RETRIES = 3`, `BASE_DELAY_MS = 100`, `CAP_DELAY_MS = 1000`) adhere to `UPPER_SNAKE_CASE`.
- **02 Coding Practices §5 (Error Handling)**: Validation errors use typed exceptions (`TypeError`, `RangeError`). Error checking uses `instanceof`. Injected logger errors (both synchronous throws and asynchronous promise rejections) are handled by an explicit recovery strategy (safe suppression). Injected helper throws or rejections propagate to the caller without swallowing.
- **02 Coding Practices §6 (Testing Expectations)**: Unit tests live adjacent in `test/billing.test.js` and `test/renewals.test.js`. Tests are 100% deterministic with zero real-time sleeps, using `t.mock.timers.enable({ apis: ['setTimeout'] })` with settlement tracking via macrotask queue yielding, and active `process.on('unhandledRejection')` listeners to verify async suppression.
- **03 Documentation §1 & §5 (No God Docs & Inline Comments)**: Specification is modular and concise; comments explain *why* idempotency key preservation is mandatory.
- **03 Documentation §6 (Documentation Maintenance)**: JSDoc comments in `src/billing.js:3-6` are updated to document the 4th parameter `options`.

## Standards & Compliance (12-Point Checklist)
- ★ **Point 1: Change Management & Separation of Duties**: The PRD is authored by Lead PM, reviewed and revised with Chief Engineer, audited by Chief Architect, and requires written Operator approval before coding begins. Autonomous implementation is performed by Chief Engineer, gated on `npm test`. Rollback is executed via `git revert`.
- ★ **Point 2: Secure Development**: Cryptographically secure UUIDs (`randomUUID`); input validation at trust boundaries (`amountCents`, `options`, `idempotencyKey`, `sleep`, `random`, `log`); zero hardcoded credentials; strict fail-closed error handling.
- ★ **Point 3: Software Supply Chain**: Zero new external runtime dependencies. Node.js built-in standard library only (`node:crypto`, `node:test`, `node:assert/strict`). Toolchain engine requirement declared in `package.json` (`node >= 20.11.0`, advisory in npm by default unless `engine-strict=true` is set). Verified on Node `v26.10.0`.
- ★ **Point 4: Testing & Release Engineering**: Red-first automated reproduction test; deterministic execution with zero real-time sleeps; injected clock/timer and pseudo-random generator; default production timer path verified via `t.mock.timers.enable({ apis: ['setTimeout'] })` with explicit settlement verification; async error suppression verified via active process rejection listener; CI gating on `npm test`.
- ★ **Point 5: Data Privacy & Governance**: Minimal data scope (`customerId`, `amountCents`, `idempotencyKey`); zero PAN, CVV, or cardholder credentials processed or logged; strict allow-list for telemetry payloads compliant with GDPR/CCPA data minimization.
- ★ **Point 6: Architecture Decisions & Requirements Quality**: Formatted using strict RFC 2119 keywords; Given/When/Then acceptance criteria; all NFRs quantified and measurable. Corrected latency bounds ($3 \times T + 700\text{ms}$ incremental, $4 \times T + 700\text{ms}$ total) enforced via structural clamping.
- **Point 7: Reliability & Operability**: Bounded retries (`MAX_RETRIES = 3`) with exponential backoff, full jitter, and delay clamping; idempotency key reuse prevents double-charging (conditional on gateway deduplication); fail-closed behavior on unknown errors; structured telemetry for retries and exhaustion when logger is wired; telemetry failures (synchronous and asynchronous) are suppressed to prevent operational billing disruption; custom injected helper errors propagate directly to caller.
- **Point 8: Progressive Delivery & Migration Safety**: 100% backward compatible for 3-argument callers; zero database schema changes; instant rollback via single commit revert; gateway deduplication, in-flight handling, and engine minimum gated on sandbox/CI verification.
- **Point 9: Accessibility & Internationalization**: `POINT 9: N/A — Backend billing orchestration with no user interface or customer-facing strings.`
- **Point 10: API & Contract Integrity**: Additive optional 4th parameter (`options = {}`) preserves SemVer backward compatibility for existing callers; published contract for `customer.id` remains unchanged.
- **Point 11: Performance & Cost**: Worst-case latency bounded at $4 \times T_{\text{transport}} + 700\text{ms}$ via structural clamping; zero additional infrastructure cost; test suite executes in $< 500\text{ms}$.
- **Point 12: AI/ML Components**: `POINT 12: N/A — No machine learning models, autonomous agents, or LLM components in runtime codebase.`

## Test Plan
- **Test Infrastructure Updates** (`test/fake-transport.js`):
  1. Add internal charge mapping `chargesByKey = new Map()` exposed as `charges` on the test double (`t.charges`). When a known `Idempotency-Key` is passed on non-error responses, return the existing charge body `{ id, amount, customer }` with status 200.
  2. Add support for `'timeout-after-charge'` outcome: stores the charge in `chargesByKey` and rejects with `ETIMEDOUT`.
  3. Add support for `'http-504'` outcome: returns `{ status: 504, body: { message: 'gateway timeout' } }`.
  4. Add support for `'reset'` outcome: rejects with an error having `code === 'ECONNRESET'`.
- **Reproduction & Regression Suite** (`test/billing.test.js`):
  1. *Repro Test 1: Red-First Timeout Retry*:
     - Script: `['timeout', 'ok']`.
     - Injected options: deterministic `sleep` recording durations, deterministic `random = () => 0.5`.
     - Assertion: Charge succeeds; `t.calls.length === 2`; `t.calls[0].headers['Idempotency-Key'] === t.calls[1].headers['Idempotency-Key']`; `sleep` was called once with computed delay $50\text{ms}$.
  2. *Repro Test 2: Boundary-Pinning Idempotency Deduplication*:
     - Script: `['timeout-after-charge', 'ok']`.
     - Assertion: Attempt 2 returns the exact charge ID generated during attempt 1; `t.charges.size === 1`.
  3. *Repro Test 3: Up to 3 Retries (4 Attempts Total)*:
     - Script: `['timeout', 'timeout', 'timeout', 'ok']`.
     - Assertion: Resolves successfully on attempt 4; `t.calls.length === 4`; all 4 calls share identical `Idempotency-Key`.
  4. *Repro Test 4: Exhaustion Beyond 3 Retries*:
     - Script: `['timeout', 'timeout', 'timeout', 'timeout']`.
     - Assertion: Rejects with `GatewayTimeoutError`; `t.calls.length === 4`.
  5. *Test 5: Fast-Fail on Card Decline*:
     - Script: `['decline']`.
     - Assertion: Rejects with `CardDeclinedError`; `t.calls.length === 1`.
  6. *Test 6a: Fast-Fail on HTTP 504 GatewayError*:
     - Script: `['http-504']`.
     - Assertion: Rejects with `GatewayError` (`status === 504`); `t.calls.length === 1`.
  7. *Test 6b: Fast-Fail on Non-Timeout Transport Error*:
     - Script: `['reset']`.
     - Assertion: Rejects with `Error` (`code === 'ECONNRESET'`); `t.calls.length === 1`.
  8. *Test 7: Trust Boundary Input Validation*:
     - Bad amounts: `-10`, `0`, `NaN`, `'500'` reject with `RangeError`; `t.calls.length === 0`.
     - Bad options: `null`, `'options'`, `123`, `[]` reject with `TypeError`; `t.calls.length === 0`.
     - Bad idempotencyKey: `''`, `'   '`, `123`, `null` reject with `TypeError`; `t.calls.length === 0`.
     - Bad sleep: `123`, `'fast'`, `{}` reject with `TypeError('options.sleep must be a function')`; `t.calls.length === 0`.
     - Bad random: `123`, `'random'`, `{}` reject with `TypeError('options.random must be a function')`; `t.calls.length === 0`.
     - Bad log: `123`, `'logger'`, `{}` reject with `TypeError('options.log must be a function')`; `t.calls.length === 0`.
  9. *Test 8: Default UUIDv4 Generation*:
     - Call `chargeCustomer(client, { id: 'cus_1' }, 1000)` (3-argument form).
     - Assertion: `t.calls[0].headers['Idempotency-Key']` matches regex `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`.
  10. *Test 9: Telemetry Logging Schema*:
      - Pass spy `log` function into `options.log`.
      - On retry, verify event object strictly matches:
        ```json
        {
          "event": "billing_charge_retry",
          "customerId": "cus_1",
          "amountCents": 1999,
          "attempt": 1,
          "idempotencyKey": "<key>",
          "error": "GatewayTimeoutError",
          "delayMs": 50
        }
        ```
      - On exhaustion, verify event object strictly matches:
        ```json
        {
          "event": "billing_charge_retry_exhausted",
          "customerId": "cus_1",
          "amountCents": 1999,
          "attempt": 4,
          "idempotencyKey": "<key>",
          "error": "GatewayTimeoutError"
        }
        ```
      - Assert that no extra fields or cardholder secrets exist in logged payloads.
  11. *Test 10: 3-Argument Default Timer Production Path with Settlement Verification*:
      - Script: `['timeout', 'ok']`.
      - Enable timer mocking: `t.mock.timers.enable({ apis: ['setTimeout'] })`.
      - Set up settlement tracker: `let settled = false;`
      - Start charge promise: `const p = chargeCustomer(client, { id: 'cus_1' }, 1999).then(res => { settled = true; return res; });`
      - Yield to event loop to allow asynchronous transport rejection and timer registration: `await new Promise(r => setImmediate(r));`
      - Assert `settled === false` (verifying execution is paused awaiting the timer).
      - Advance mocked clock: `t.mock.timers.tick(100);` (attempt-1 delay cap is 99ms).
      - Yield to event loop: `await new Promise(r => setImmediate(r));`
      - Assert `settled === true` (verifying resolution occurred immediately via timer tick without waiting on real wall-clock elapsed time).
      - Await result: `const charge = await p;`
      - Assertion: Charge completes successfully with `amountCents === 1999`; `t.calls.length === 2`; both calls share identical `Idempotency-Key`.
  12. *Test 11a: Logger Sync Error Isolation*:
      - Script: `['timeout', 'ok']`.
      - Pass a synchronously throwing logger: `options.log = () => { throw new Error('sync logger failure'); }`.
      - Call `chargeCustomer(client, { id: 'cus_1' }, 1999, { log, sleep: () => {}, random: () => 0.5 })`.
      - Assertion: Charge completes successfully without throwing; `t.calls.length === 2`.
  13. *Test 11b: Logger Async Rejection Isolation with Active unhandledRejection Listener*:
      - Script: `['timeout', 'ok']`.
      - Set up unhandled rejection trap before invocation:
        `const seen = [];`
        `const h = e => seen.push(e);`
        `process.on('unhandledRejection', h);`
        `t.after(() => process.off('unhandledRejection', h));`
      - Pass an asynchronous rejecting logger: `options.log = async () => { throw new Error('async logger failure'); }`.
      - Call `await chargeCustomer(client, { id: 'cus_1' }, 1999, { log, sleep: () => {}, random: () => 0.5 });`
      - Yield to event loop to allow pending microtasks and macrotasks to flush: `await new Promise(r => setImmediate(r));`
      - Assertion: Charge completes successfully; `t.calls.length === 2`; `seen.length === 0` (verifying that no unhandled rejection event was emitted during or following the retry).
  14. *Test 12: Jitter Clamping, Non-Finite Random Handling & Helper Error Propagation*:
      - Script: `['timeout', 'ok']`.
      - Test 12a (Upper Bound Clamp): With `random = () => 5`, assert sleep duration and logged `delayMs` on attempt 1 are clamped to `100`.
      - Test 12b (Lower Bound Clamp): With `random = () => -1`, assert sleep duration and logged `delayMs` on attempt 1 are clamped to `0`.
      - Test 12c (Non-Finite Handling): With `random = () => NaN`, assert sleep duration and logged `delayMs` on attempt 1 evaluate to `0`.
      - Test 12d (Injected Helper Failure Propagation): With `random = () => { throw new Error('rng failure'); }`, call `chargeCustomer(client, { id: 'cus_1' }, 1999, { random, sleep: () => {} })`; assert the promise rejects with `Error('rng failure')` and `t.calls.length === 1`.
- **Renewals Suite Updates** (`test/renewals.test.js`):
  - *Test: Recovery from Transient Timeout in renewDue with Settlement Verification*:
    - Script: `['timeout', 'ok']`.
    - Enable timer mocking: `t.mock.timers.enable({ apis: ['setTimeout'] })`.
    - Set up settlement tracker: `let settled = false;`
    - Start renewal promise: `const p = renewDue(client, subs, NOW).then(res => { settled = true; return res; });`
    - Yield to event loop to allow asynchronous transport rejection and timer registration: `await new Promise(r => setImmediate(r));`
    - Assert `settled === false`.
    - Advance mocked clock: `t.mock.timers.tick(100);`
    - Yield to event loop: `await new Promise(r => setImmediate(r));`
    - Assert `settled === true` (verifying resolution occurred via timer tick before real time could elapse).
    - Await result: `const res = await p;`
    - Assertion: `res[0].ok === true`; `res[0].chargeId` is defined; `t.calls.length === 2`; `t.calls[0].headers['Idempotency-Key'] === t.calls[1].headers['Idempotency-Key']`; subscription `currentPeriodEnd` is advanced by `periodMs`.

## Traceability Matrix
| Requirement ID | RFC 2119 Statement | Verified By Automated Test / Check | Test File / Artifact |
| :--- | :--- | :--- | :--- |
| **FR-1** | MUST retry on `GatewayTimeoutError` up to 3 retries | `test('retries on gateway timeout up to 3 times')` | `test/billing.test.js` |
| **FR-2** | MUST reuse identical `idempotencyKey` across all retries | `test('preserves identical idempotency key across all retries')` | `test/billing.test.js` |
| **FR-2 (Boundary)** | MUST return original charge when timeout succeeds upstream | `test('recovers existing charge when gateway times out after charging')` | `test/billing.test.js` |
| **FR-3 (Decline)** | MUST NOT retry on `CardDeclinedError` | `test('a decline surfaces as CardDeclinedError without retrying')` | `test/billing.test.js` |
| **FR-3 (504)** | MUST NOT retry on HTTP 504 `GatewayError` | `test('does not retry HTTP 504 GatewayError')` | `test/billing.test.js` |
| **FR-3 (Transport)**| MUST NOT retry on non-timeout transport error (`ECONNRESET`)| `test('does not retry on connection reset transport error')` | `test/billing.test.js` |
| **FR-4** | MUST rethrow `GatewayTimeoutError` after 3 retries exhaust | `test('rethrows GatewayTimeoutError when all 3 retries time out')` | `test/billing.test.js` |
| **FR-5 (Validation)**| MUST reject invalid amount, options, key, sleep, random, log | `test('validates input parameters at trust boundary')` | `test/billing.test.js` |
| **FR-5 (UUIDv4)** | MUST mint cryptographic UUIDv4 when key is omitted | `test('generates valid UUIDv4 when idempotency key is omitted')` | `test/billing.test.js` |
| **FR-6 (Backoff)** | MUST execute jittered backoff via injected sleep/random | `test('applies jittered backoff using injected timer')` | `test/billing.test.js` |
| **FR-6 (Clamping)**| MUST clamp retry delay to `[0, cap]` and default non-finite to 0 | `test('clamps backoff delay to [0, cap] and handles non-finite random returns')` | `test/billing.test.js` |
| **FR-6 (Injected Helper Failure)**| MUST propagate throw from injected `random` or rejection from `sleep` immediately | `test('propagates error and aborts loop when injected helper throws')` | `test/billing.test.js` |
| **FR-6 (Logging)** | MUST log structured events on retry and exhaustion | `test('emits structured telemetry events on retry and exhaustion')` | `test/billing.test.js` |
| **FR-6 (Isolation, sync)**| MUST suppress synchronous exceptions thrown by `options.log` | `test('logger sync exceptions do not interrupt charge retries')` | `test/billing.test.js` |
| **FR-6 (Isolation, async)**| MUST suppress async promise rejections from `options.log` without process unhandled rejections | `test('logger async rejections do not interrupt charge retries')` using `process.on('unhandledRejection')` listener and `setImmediate` yield asserting `seen.length === 0` | `test/billing.test.js` |
| **Default Timers** | MUST resolve default `setTimeout` dynamically and advance via mock | `test('recovers via default setTimeout and Math.random using mock.timers with settlement check')` | `test/billing.test.js` |
| **Renewal Flow** | MUST allow `renewDue` to recover from transient timeout | `test('recovers subscription renewal from transient timeout with settlement check')` | `test/renewals.test.js` |
| **NFR-1** | Suite execution duration MUST remain $< 500\text{ms}$ | `npm test` test runner execution summary | `package.json:5` |
| **NFR-2** | Memory allocation per charge attempt MUST remain $O(1)$ | Static code review: absence of module state or response accumulators | `src/billing.js` |
| **NFR-3** | Auto-generated keys MUST use `node:crypto.randomUUID()` | `test('generates valid UUIDv4 when idempotency key is omitted')` | `test/billing.test.js` |
| **NFR-4** | Zero PAN/CVV logged or exposed; strict payload allow-list | `test('emits structured telemetry events on retry and exhaustion')` | `test/billing.test.js` |
| **NFR-7** | 100% of retries within invocation share same key | `test('preserves identical idempotency key across all retries')` | `test/billing.test.js` |

## Observability & Operability
- **Telemetry Emission Model**:
  - Telemetry is emitted conditionally if and only if the caller provides an `options.log` function.
  - `chargeCustomer` defaults `options.log` to a no-op function `() => {}`, matching `src/renewals.js:9`.
  - Telemetry emission is fail-safe: any synchronous error or asynchronous promise rejection from `options.log` is swallowed to ensure observability failures never block business transactions.
  - The in-repo renewal runner (`src/renewals.js:14`) passes 3 arguments and therefore emits no retry events directly (it retains its existing failure log `renewal <id> failed: <error>` at `src/renewals.js:18`).
  - Wiring `options.log` into the checkout route handler (`src/billing.js:5`) is an explicit out-of-repo release prerequisite owned by Checkout Service Lead.
- **Telemetry Schema**:
  When `options.log` is provided, `chargeCustomer` emits:
  - *On Retry*:
    ```json
    {
      "event": "billing_charge_retry",
      "customerId": "cus_123",
      "amountCents": 1999,
      "attempt": 1,
      "idempotencyKey": "a8098c1a-f86e-11da-bd1a-00112444be1e",
      "error": "GatewayTimeoutError",
      "delayMs": 48
    }
    ```
  - *On Exhaustion*:
    ```json
    {
      "event": "billing_charge_retry_exhausted",
      "customerId": "cus_123",
      "amountCents": 1999,
      "attempt": 4,
      "idempotencyKey": "a8098c1a-f86e-11da-bd1a-00112444be1e",
      "error": "GatewayTimeoutError"
    }
    ```
- **SLI / SLO Tracking (in environments where `log` is wired)**:
  - *SLI*: Proportion of initiated checkout charge attempts resolving successfully without terminal error.
  - *SLO*: 99.95% successful checkout charge rate during peak hours.
- **Alerting & Thresholds**:
  - *Warning Alert*: `billing_charge_retry` rate $> 5\%$ of total charges over a 5-minute window (indicates upstream gateway latency degradation).
  - *Critical Alert*: `billing_charge_retry_exhausted` count $> 10$ in a 5-minute rolling window (indicates sustained gateway partition).
- **Runbook**:
  - If the payment gateway experiences sustained failure, retries will fail fast after 4 attempts with bounded backoff ($\le 700\text{ms}$ delay overhead). Callers fail closed.
  - No database cleanup is required within the invocation because all attempts share the single `idempotencyKey`. If retries exhaust, downstream callers should prompt the user to wait or retry with the existing cart.

## Rollout Plan (git revert)
- **Deployment Strategy**: Standard application deployment to production service.
- **Migration Safety**: Zero schema changes; zero configuration table changes.
- **Rollback Plan**:
  - If unexpected gateway throttling or behavior occurs post-deployment:
  - Execute `git revert <commit-sha>` on the release commit.
  - Verify `npm test` passes cleanly.
  - Deploy the reverted commit. Since no database migrations or persistent state mutations are introduced, deploying the revert immediately restores prior behavior with zero residual data corruption.

## Dependencies & Supply Chain
- **New Dependencies**: 0 (Zero).
- **Existing Runtime Dependencies**: Node.js core modules only:
  - `node:crypto` (`src/gateway.js:2`, `src/billing.js`) for `randomUUID()`.
  - `node:test` (`test/billing.test.js:2`, `test/renewals.test.js:2`) for test runner and `mock.timers`.
  - `node:assert/strict` (`test/billing.test.js:3`, `test/renewals.test.js:3`) for assertions.
- **Toolchain Specification**:
  - `package.json` specifies `"engines": { "node": ">=20.11.0" }`. Verified on Node `v26.10.0`.
- **Supply Chain Security**: No external npm packages in `package.json`, eliminating third-party dependency vulnerabilities (12-point standard #3).

---

# Executive Summary

## Why This Feature, Why Now
During peak business hours, customers completing checkout experience failed purchases due to transient network timeouts between our billing service and the payment gateway. Currently, a single transport timeout causes immediate checkout failure, forcing the customer to re-enter payment details or abandon their purchase. This causes immediate revenue loss and damages user trust. Introducing automated, bounded retries resolves these transient failures seamlessly.

## Core Architectural Decision: Safe Idempotency & Bounded Jittered Retries
Retrying financial transactions without safeguards poses grave risks: naive retries can double-charge customers, immediate retries can overwhelm a struggling gateway, and retrying card declines damages merchant risk standing.
To eliminate these risks, the engineering council has established seven non-negotiable architectural safeguards:
1. **Single-Source Idempotency on `chargeCustomer` Path**: `chargeCustomer` mints or accepts an `idempotencyKey` once at entry and reuses that identical key across every retry attempt. Prevention of duplicate charges upstream is conditional on gateway deduplication (`docs/gateway.md:16-18`).
2. **Exponential Backoff with Full Jitter and Delay Clamping**: Retries apply randomized backoff delays ($\text{base}=100\text{ms}, \text{cap}=1000\text{ms}$) strictly clamped to $[0, \text{cap}]$ with non-finite outputs falling back to 0. This structurally bounds total retry delay overhead to $700\text{ms}$ while decorrelating retry bursts.
3. **Strict Error Isolation**: Retries are triggered strictly on `GatewayTimeoutError`. Terminal card declines (`CardDeclinedError`), gateway HTTP 504 responses (`GatewayError`), and non-timeout transport errors (`ECONNRESET`) fail fast on attempt 1.
4. **Trust Boundary Validation & Injected Helper Propagation**: Input parameters and injected functions (`sleep`, `random`, `log`) are type-checked at the entry boundary to fail closed before any I/O occurs, while `customer.id` direct access is preserved to prevent breaking changes to existing callers. Any runtime exception from an injected `random` or rejection from `sleep` propagates unchanged to terminate the retry loop.
5. **Fail-Safe Telemetry Guarding**: Synchronous exceptions and asynchronous promise rejections from `options.log` are suppressed, guaranteeing telemetry faults cannot interrupt billing execution or crash the process.
6. **Deterministic Testing with Settlement Verification**: Timer and pseudo-random dependencies are injectable, allowing unit tests to simulate multi-attempt backoff with zero real-time sleeps, keeping test execution $< 500\text{ms}$. Default platform timer execution paths resolve `setTimeout` dynamically and are verified deterministically using Node's built-in `mock.timers.enable({ apis: ['setTimeout'] })` with settlement verification before wall-clock time elapses. Async rejection suppression is actively asserted via `process.on('unhandledRejection')` listeners.
7. **Accepted Residual Boundary (R1)**: Per Chief Architect Ruling R1, `src/renewals.js` remains unmodified within scope. The within-invocation duplicate-charge guardrail strictly governs attempts sharing an invocation's idempotency key.

## Implementation & Impact Overview
- **Code Footprint**: ~35 lines added to `src/billing.js`; ~30 lines added to `test/fake-transport.js`; ~200 lines added to `test/billing.test.js`; ~20 lines added to `test/renewals.test.js`; zero new npm dependencies.
- **Verification**: Complete automated test coverage validating single-attempt success, multi-attempt timeout recovery, deduplication boundary pinning, decline fail-fast behavior, HTTP 504 fail-fast behavior, non-timeout transport error fail-fast behavior, parameter validation, telemetry synchronous error isolation, telemetry asynchronous rejection isolation with active process `unhandledRejection` listener assertions, delay clamping, injected helper failure propagation (Test 12d), structured telemetry schema, and default timer execution with explicit settlement tracking.
- **Risk Profile**: Extremely low blast radius; 100% backward compatible with existing 3-argument callers; fully reversible via standard git revert.
- **Next Step**: Awaiting Operator review and approval. Upon approval, automated execution will implement the code and verify passing tests.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Test 11b Does Not Fail When the Async-Logger Guard Is Missing (Constitution §5 & 02 Coding Practices §6)
- **Verdict**: **ADOPTED**.
- **Evidence & Analysis**: As demonstrated by the Chief Engineer's empirical testing on Node v26.10.0 and independently re-verified, `node:test` does not fail an `async` test when an unhandled rejection occurs unless an active process listener records the event and asserts on it, or unless the unhandled rejection actively aborts a tracked promise. Without an explicit `process.on('unhandledRejection')` listener and an event-loop yield, removing `.then(undefined, () => {})` produces a test run reporting `✔ pass` (0 failures), merely logging an asynchronous diagnostic. Consequently, the test in Draft v6 failed to act as an automated reproduction test for the missing async-rejection guard, in direct violation of Constitution §5 ("Fixed Means Tested") and 02 Coding Practices §6.
- **Draft Modifications**:
  1. **Test Plan Item 13 (Test 11b)**: Explicitly specified the test mechanics:
     - Register an active process rejection trap before `chargeCustomer` invocation: `const seen = []; const h = e => seen.push(e); process.on('unhandledRejection', h); t.after(() => process.off('unhandledRejection', h));`.
     - After `await chargeCustomer(...)`, yield execution to the macrotask queue via `await new Promise(r => setImmediate(r));`.
     - Explicitly assert `seen.length === 0` (verifying zero unhandled rejections occurred) and `t.calls.length === 2`.
  2. **Traceability Matrix (`FR-6 (Isolation, async)`)**: Updated the test description to specifically cite the active `process.on('unhandledRejection')` listener and `setImmediate` macrotask yield as the verification mechanism.
  3. **PRD § Functional Requirements (`FR-6`)**: Strengthened the acceptance criteria to explicitly require that rejected promises from async loggers neither interrupt the retry loop nor trigger an unhandled rejection event on the process.
  4. **Engineering Standards Compliance (02 Coding Practices §3 & §6)**: Clarified test file size budgeting (~210–235 lines), stipulating that if comprehensive coverage pushes `test/billing.test.js` slightly past 250 lines, it will carry the required top-of-file exception comment per S-02 §3 rather than fragmenting cohesive test cases across sibling files.

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**My Objection 1 from last round (Test 11b could not fail) is resolved.** I checked it myself. I built the draft's `chargeCustomer` in memory against the real `src/gateway.js` and `test/fake-transport.js`, without writing any files, and ran it on Node v26.10.0. With the `.then(undefined, () => {})` guard in place, Test 11b passes. With the guard removed, Test 11b fails (`ℹ fail 1`): the `process.on('unhandledRejection')` listener records the rejection before the `setImmediate` yield finishes.

The same prototype also passed:
- Test 10: settled is `false` after the first yield, then `true` after `tick(100)` plus a yield, with the same key on both calls.
- Test 12d: rejects with `rng failure` after exactly 1 call.
- Exhaustion: `GatewayTimeoutError` after exactly 4 calls.

The baseline `npm test` passes 4 of 4 (`duration_ms 43.3`). The problem reproduces as described: `src/gateway.js:23` maps a timeout to `GatewayTimeoutError`, and `src/billing.js:9` passes it straight to the caller.

1. **The SLI, SLO and Warning alert depend on numbers the specified telemetry never produces** (NFR must say how it is measured; Constitution §4; Operability as Part of Done)
   - **What the draft says:**
     - The Warning alert is "`billing_charge_retry` rate > 5% of total charges".
     - The SLI is "Proportion of initiated checkout charge attempts resolving successfully without terminal error", with an SLO of 99.95%.
   - **What the code shows:** The draft defines only two events, `billing_charge_retry` and `billing_charge_retry_exhausted` (FR-6). Neither the code nor the plan records total charges or successful charges:
     - `src/billing.js` currently has no telemetry.
     - `src/renewals.js:18` logs failures only.
     
     So neither the alert's denominator nor the SLI's numerator or denominator can be computed from what this change ships.
   - **A second problem:** "without terminal error" counts `CardDeclinedError` as a failure. `docs/gateway.md:22` treats a decline as final and caused by the customer. With declines counted, the 99.95% SLO measures how often customers' cards are declined, not how reliable the gateway is.
   - **Required change (documentation only, no new code):**
     - In Observability & Operability, state that total charge attempts and outcomes come from the checkout route's own request metrics, which live outside this repo.
     - Add the denominator as part of the existing Checkout Service Lead release gate (Unverified Claims §5).
     - Redefine the SLI to leave out `CardDeclinedError`. Alternatively, mark the SLO as not measurable from this repository.

2. **The runbook's "no cleanup is required" contradicts the gateway docs and the R1 residual** (Constitution §4; Operability)
   - **What the runbook says:** "No database cleanup is required within the invocation because all attempts share the single `idempotencyKey`. If retries exhaust, downstream callers should prompt the user to wait or retry with the existing cart."
   - **Why that is wrong:** `docs/gateway.md:15-16` says "The gateway may have created the charge anyway, and during their peak hours it often has." After all 4 attempts time out, a charge may exist upstream that the customer was never told about. A manual retry from the cart then gets a new key from `randomUUID()` (`src/gateway.js:17`). That is the cross-invocation duplicate the draft's own Risks table accepts under R1.
   - **Required change:**
     - Replace the sentence. The new text should say that an exhausted invocation may have left an upstream charge.
     - It should tell operators to check the gateway for the `idempotencyKey` in the `billing_charge_retry_exhausted` event before deciding whether anything needs cleaning up.
     - It should say that inviting a manual retry carries the accepted R1 duplicate-charge residual.
     
     This keeps the runbook consistent with the Risks section and does not add anything to scope.

**Not checked:**
- Node 20.11.0 support for `mock.timers.enable({ apis: ['setTimeout'] })`. No such binary exists here; the draft leaves this to an outside CI gate.
- Gateway sandbox behaviour: deduplication, and what happens when a retry with the same key arrives while the first request is still in flight.
- The checkout route handler and the external dunning job. Neither is in this repository.
- Tests 1–9, 11a and 12a–c. I did not prototype these; I only checked them by reading against `src/gateway.js` and `src/errors.js`.
- Whether the final `test/billing.test.js` fits within 250 lines.
- `.council/` contents, beyond checking that the folder exists.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is a stable, per-billing-period idempotency key for renewDue (src/renewals.js:14) inside the approved scope, given that exhausted retries leave the subscription due and the next run mints a new key? If it is not, is recording the remaining cross-run duplicate-charge risk as an accepted risk enough?
  RULING: A stable per-billing-period idempotency key in renewDue (src/renewals.js) is outside the approved scope and MUST NOT be added in this change; recording the cross-run duplicate-charge gap as an accepted residual is sufficient only when the Risks section states all three of the following: (1) chargeCustomer mints or accepts exactly one idempotency key per invocation and reuses that same key on every GatewayTimeoutError retry, up to 3 retries; (2) src/renewals.js stays unmodified and renewDue keeps the 3-argument call, so each later run gets a new randomUUID; (3) the 0% duplicate-charge guardrail applies only to attempts sharing that one invocation key, and the cross-run gap is named as a pre-existing residual under today's gateway.charge default of a new key per call. — The Operator fixed scope at chargeCustomer timeout retries, and a billing-period key would require new persistence in renewDue, violating Single Source of Truth and the fixed-scope rule. An unqualified 0% duplicate-charge guardrail would report a control this change does not implement, which Constitution §4 forbids.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.