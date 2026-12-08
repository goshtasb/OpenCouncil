# Council Round 5 of at most 10 — Session 20261116215252-charge-retries

## Task (from the Operator)
Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.


## Draft v5 from the Council Lead
# Product Brief
<!-- Architecture Exception: Unified specification retained as a single cohesive document per Open Council charter. -->

## Executive Summary
During peak processing hours, transient payment gateway timeouts cause immediate payment failures in `chargeCustomer` ([src/billing.js#L7-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L7-L10)). Shoppers in checkout are forced to re-enter payment details manually, driving cart abandonment and lost revenue. In background subscription billing, `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) marks subscriptions as failed on transient blips, pushing active subscribers prematurely toward dunning.

This initiative introduces bounded, automated retries (up to 3 retries on gateway timeout, for a maximum of 4 attempts total) directly within `chargeCustomer`, accompanied by exponential backoff with full jitter to avoid aggravating gateway congestion. To eliminate catastrophic double-billing risks, every retry attempt for a given purchase MUST reuse the exact same idempotency key across all attempts. Furthermore, `renewDue` is updated to supply a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring that in-run retries and same-day re-runs starting within the gateway's 24-hour deduplication window cannot double-bill if a previous attempt was processed by the gateway prior to timing out. If any failure occurs after at least one transport call, the active `idempotencyKey` is safely attached to the error object (or to a standard wrapper if the thrown error is primitive or non-extensible) so external callers can inspect or reuse it. Non-timeout errors, such as card declines (`CardDeclinedError`), fail immediately without retry to protect merchant risk standing.

## Problem Statement & Impact
- **Problem**: When `GatewayClient.charge` ([src/gateway.js#L16-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L16-L24)) encounters a transport timeout (`ETIMEDOUT`), it raises `GatewayTimeoutError` ([src/errors.js#L6-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/errors.js#L6-L8)). Currently, `chargeCustomer` performs zero retries, propagating the error directly to the caller. Because `GatewayClient.charge` defaults `idempotencyKey` to `randomUUID()` per call ([src/gateway.js#L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L16)), any caller-side retry that invokes `chargeCustomer` anew generates a new key, creating duplicate charges if the gateway previously executed the transaction ([docs/gateway.md#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L14-L19)).
- **Customer Impact**: Shoppers experience aborted checkouts during peak hours and are forced to re-attempt checkout manually, causing customer frustration and cart abandonment.
- **System Impact**: Background renewals in `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) fail unnecessarily on transient blips, moving healthy subscriptions into dunning states.
- **Financial & Risk Hazard**: Uncoordinated retries without idempotency key reuse create severe duplicate charge exposure. Conversely, retrying card declines violates gateway rules and escalates merchant risk scores ([docs/gateway.md#L21-L23](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L21-L23)).

## Solution & Scope
### In Scope
1. **Automated Bounded Retries**: Update `chargeCustomer` in `src/billing.js` to retry up to 3 times upon catching `GatewayTimeoutError` (maximum 4 attempts total: 1 initial attempt + up to 3 retries).
2. **Idempotency Key Lifecycle & Safe Error Attachment**:
   - `chargeCustomer` accepts an optional `options.idempotencyKey`. If omitted, it generates a single `randomUUID()` prior to Attempt 1 and reuses it across all retries.
   - If any error occurs after at least one transport call is dispatched:
     - If the error is a non-null object and `Object.isExtensible(err)` is true, `chargeCustomer` assigns `err.idempotencyKey = idempotencyKey` directly.
     - If the error is not a non-null extensible object (e.g. primitive string, frozen object), `chargeCustomer` wraps it in `new Error('gateway call failed', { cause: err })`, sets `wrapped.idempotencyKey = idempotencyKey`, and throws `wrapped`.
   - Argument validation errors reject prior to any transport call and do not attach an idempotency key.
3. **Deterministic Renewal Idempotency**: Update `renewDue` in `src/renewals.js` to accept `options = {}` as its 5th parameter (`renewDue(gateway, subscriptions, now = Date.now(), log = () => {}, options = {})`). It generates a stable, period-deterministic key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``) and forwards `{ ...options, idempotencyKey }` to `chargeCustomer`, overriding any caller-supplied key.
4. **Exponential Backoff with Full Jitter and Clamping**:
   - Apply bounded exponential backoff between retries: base 100ms, multiplier 2, max cap 1000ms.
   - Delay for retry $k \in \{1, 2, 3\}$: $D_k = \min(1000, 100 \times 2^{k-1})$. The applied delay is strictly clamped: let `r = randomFn()`. If `typeof r !== 'number' || !Number.isFinite(r)`, delay is $D_k$. Otherwise, delay is `Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`.
   - Provide injectable `sleepFn` and `randomFn` hooks in `options` for zero-sleep unit tests.
5. **Selective Retry Logic & Strict Validation**:
   - Retry ONLY on `GatewayTimeoutError`. Fail fast immediately on `CardDeclinedError`, `GatewayError` (HTTP status $\ge 400$), and non-timeout transport errors (e.g. `ECONNRESET`).
   - Validate input: `amountCents` must be a positive integer; `options.maxRetries` must be an integer between 0 and 3; `options.idempotencyKey` must be a non-empty string; and `options.sleepFn`, `options.randomFn`, and `options.onRetry` (if provided) must be functions. Return rejected promises on failure with 0 transport calls.
6. **Robust Observability Hooks**:
   - In `chargeCustomer`: provide an injectable `options.onRetry({ attempt, error, idempotencyKey, delayMs })` callback fired synchronously before each retry. Synchronous throws are caught and swallowed. If `onRetry` returns a thenable, `res.then(undefined, () => {})` is attached to prevent unhandled promise rejections without awaiting it.
   - In `renewDue`: default `options.onRetry` to call `log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)` when omitted, providing immediate out-of-the-box telemetry while allowing caller override.
7. **Test Harness & Test Suite Extensions**:
   - Update `test/fake-transport.js` to support `'server_error'` (HTTP 500), `'network_error'` (`ECONNRESET`), `'raw_throw'` (throwing primitive `'boom'`), and `'frozen_throw'` (throwing frozen `Object.freeze(Object.assign(new Error('frozen error'), { code: 'EFROZEN' }))`).
   - Add unit tests in `test/billing.test.js` and `test/renewals.test.js` covering retries, key reuse, parameter validation, fast failure, deterministic backoff, hook resilience, error wrapping, thenable rejection safety, and renewal key overrides.
8. **Documentation & Versioning**:
   - Add Architecture Decision Record `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` (< 150 lines).
   - Update `package.json`: bump `version` to `1.5.0`.

### Out of Scope
1. Altering the external HTTP transport interface or modifying `src/gateway.js` / `src/errors.js`.
2. Automatic retries for `CardDeclinedError` (explicitly forbidden by gateway risk policy).
3. Modifying external checkout handler code or persistence layers not present in this repository.
4. Centralized production logging, OpenTelemetry collector export, or external alerting rules.
5. Multi-day renewal reconciliation beyond 24 hours (residual risk; requires adding `GET /v2/charges/:id` or query by key to `GatewayClient`).
6. Adding or declaring package `engines` constraints (untested across Node versions and non-enforced in private packages).

## User Journeys & Jobs-to-be-Done
- **Shopper Checkout**:
  - *When* a shopper submits payment during gateway peak hours and the gateway network connection times out,
  - *The system* transparently retries the charge with the identical idempotency key and jittered backoff,
  - *So that* the purchase succeeds transparently without user intervention or double-billing.
- **Subscription Renewal Worker**:
  - *When* `renewDue` processes scheduled subscription renewals,
  - *The system* retries transient timeouts automatically and uses period-deterministic idempotency keys,
  - *So that* subscriptions renew on schedule and same-day runs within 24 hours cannot double-bill if a timeout occurred post-execution.

## Success Metrics
- **North Star Metric (Business Goal)**: Purchase completion rate across peak hours (Target: $\ge 99.5\%$ completion of valid payment requests; monitored externally).
- **Guardrail Metrics**:
  - Duplicate charges: ZERO duplicate charges within any single `chargeCustomer` invocation lifecycle, and ZERO duplicate charges across same-period renewal runs that start within the gateway's 24-hour dedup window of the first attempt.
  - Decline retry violations: EXACTLY ZERO retry attempts on `CardDeclinedError` (0% regression on merchant risk standing).
  - Test suite reliability: 100% test pass rate (`npm test` exits 0), zero wall-clock timer dependencies, suite execution advisory < 500ms.

## Risks & Mitigations
- **Risk: Duplicate Charges on Retries (Single Invocation)**:
  - *Severity*: Critical.
  - *Mitigation*: Single `idempotencyKey` preserved across all 4 attempts; `idempotencyKey` attached to every error thrown after $\ge 1$ transport call.
- **Risk: Multi-Day Renewal Double-Billing Beyond 24 Hours (Residual Risk)**:
  - *Severity*: High.
  - *Mitigation*: Same-period renewal runs starting within 24 hours are deduplicated by `renewal:${sub.id}:${sub.currentPeriodEnd}`. If a Day 1 run times out after server-side charge creation and Day 2 runs $>24\text{ hours}$ later, the gateway treats the key as new. This residual risk is unchanged from existing behavior (which generates a new UUID on every attempt). Eliminating it requires adding charge query endpoints (`GET /v2/charges/:id`) to `GatewayClient`, which is documented as a residual risk for future roadmap.
- **Risk: Gateway Replay of Prior Non-Timeout Failures on Key Reuse (Fail-Closed)**:
  - *Severity*: Low.
  - *Mitigation*: If the gateway replays a prior 402 CardDeclinedError or 5xx on a repeated key within 24 hours, a customer who corrects their card details and is re-attempted on the same day will fail. Under Constitution Law 2, this fails closed safely: it results in a delayed renewal, never a duplicate charge.
- **Risk: Sequential Renewal Job Latency Impact**:
  - *Severity*: Moderate.
  - *Mitigation*: Because `renewDue` processes subscriptions sequentially (`for (const sub of subscriptions)` in [src/renewals.js#L11-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L11-L14)), $N$ due subscriptions experiencing persistent timeouts incur an aggregate renewal job latency bounded by $N \times (4 \times T_{\text{transport\_timeout}} + 0.7\text{s})$. Mitigated by the hard cap on retries (`maxRetries: 3`) and optional caller kill switch (`{ maxRetries: 0 }`).
- **Risk: Gateway Load Amplification (Retry Storms)**:
  - *Severity*: High.
  - *Mitigation*: Retries strictly capped at 3 (`maxRetries: 3`); exponential backoff with full jitter and clamping applied between attempts; max backoff capped at 1000ms.
- **Risk: Merchant Risk Penalty from Retrying Declines**:
  - *Severity*: High.
  - *Mitigation*: Strict instance check on caught errors. `CardDeclinedError` aborts immediately with 0 retries.
- **Risk: Observer Hook Exception Aborting Payment Flow or Crashing Process**:
  - *Severity*: Moderate.
  - *Mitigation*: `onRetry` synchronous throws are swallowed via `try/catch`. Asynchronous rejections are swallowed by attaching `.then(undefined, () => {})` to returned thenables, preventing unhandled promise rejections.
- **Risk: Non-Extensible Error Assignment Throwing TypeError**:
  - *Severity*: Moderate.
  - *Mitigation*: Property attachment is guarded by `Object.isExtensible(err)`. Non-extensible or primitive errors are wrapped in `new Error('gateway call failed', { cause: err })`. Proven by both primitive string and frozen error tests.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: The card gateway deduplicates transactions on `Idempotency-Key` headers for 24 hours as stated in `docs/gateway.md:14-19`. (Tracked under `## Unverified Claims`).
- **Assumption 2**: Transport timeout duration $T_{\text{transport\_timeout}}$ is managed by the underlying transport client (e.g. 2000ms–5000ms) and is outside repository control. (Tracked under `## Unverified Claims`).
- **Chief Architect Ruling R1 (Binding)**: Accept `docs/gateway.md` lines 14-19 as the gateway contract baseline for this change; a live sandbox run is not a merge gate and no seat owns one. Before merge, the only required proof is in-repo and checkable by `npm test`: `chargeCustomer` issues at most `maxRetries + 1` calls (default 4) and every call carries the same `idempotencyKey` (caller-supplied via `options.idempotencyKey`, otherwise one `node:crypto.randomUUID()` created before the first attempt), asserted by the timeout-retry and caller-key tests in `test/billing.test.js`; a `fakeTransport` script that pretends to dedupe MUST NOT be cited as proof the real gateway dedupes, and the 24-hour dedup stays listed under Unverified Claims with no new sandbox work added.

---

# PRD

## Verified Baseline
- **Repository Commit**: `e0995f4fb4860bf73899f0804e0aebedbb7d0310`
- **Component File Baseline**:
  - `src/billing.js` ([src/billing.js#L1-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L1-L12)): 12 lines. Exports `chargeCustomer(gateway, customer, amountCents)`.
  - `src/gateway.js` ([src/gateway.js#L1-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L1-L32)): 32 lines. Exports `GatewayClient` with `charge({ customerId, amountCents, idempotencyKey = randomUUID() })`.
  - `src/errors.js` ([src/errors.js#L1-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/errors.js#L1-L13)): 13 lines. Exports `GatewayError`, `GatewayTimeoutError`, `CardDeclinedError`.
  - `src/renewals.js` ([src/renewals.js#L1-L25](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L1-L25)): 25 lines. Exports `renewDue(gateway, subscriptions, now = Date.now(), log = () => {})`.
  - `test/fake-transport.js` ([test/fake-transport.js#L1-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/fake-transport.js#L1-L17)): 17 lines. In-memory transport mock.
  - `test/billing.test.js` ([test/billing.test.js#L1-L22](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/billing.test.js#L1-L22)): 22 lines. 3 tests.
  - `test/renewals.test.js` ([test/renewals.test.js#L1-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/test/renewals.test.js#L1-L19)): 19 lines. 1 test.
  - `package.json` ([package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/package.json#L1-L6)): `shop-billing` v1.4.0 (`"private": true`).
- **Active Test Verification**: `npm test` runs 4 tests, 4 passing in ~49ms on Node.js v26.10.0.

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

### FR-2: Consistent Idempotency Key Preservation & Safe Error Attachment
- **Specification**: `chargeCustomer` MUST adopt `options.idempotencyKey` if provided, or generate a cryptographically strong UUID (`node:crypto.randomUUID()`) prior to Attempt 1. It MUST pass this exact key to every retry attempt for that invocation.
- If `chargeCustomer` throws any error after at least one transport call has been dispatched:
  - If `err !== null && typeof err === 'object' && Object.isExtensible(err)`, it MUST set `err.idempotencyKey = idempotencyKey` and rethrow `err`.
  - Otherwise, it MUST wrap the error in `new Error('gateway call failed', { cause: err })`, set `wrapped.idempotencyKey = idempotencyKey`, and throw `wrapped`.
- `chargeCustomer` MUST NOT attach `idempotencyKey` to argument validation rejections that occur prior to any transport call.
- **Acceptance Criteria**:
  - *Given* a charge request that times out twice before succeeding on Retry 2,
  - *When* examining the transport calls recorded by `fakeTransport`,
  - *Then* `calls[0].headers['Idempotency-Key']`, `calls[1].headers['Idempotency-Key']`, and `calls[2].headers['Idempotency-Key']` MUST all be strictly equal.
  - *Given* a charge request where transport throws a primitive error (e.g. string `'boom'`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `cause` is `'boom'`, and whose `idempotencyKey` matches the key sent in transport headers.
  - *Given* a charge request where transport throws a non-extensible frozen error object (`Object.freeze(Object.assign(new Error('frozen error'), { code: 'EFROZEN' }))`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `cause` is that identical frozen error object, and whose `idempotencyKey` matches the key sent in transport headers.

### FR-3: Fast Failure & Immediate Termination on Non-Timeout Errors
- **Specification**: `chargeCustomer` MUST NOT retry when encountering `CardDeclinedError`, `GatewayError` (HTTP 4xx/5xx), or non-timeout network errors (e.g. `ECONNRESET`). It MUST terminate immediately, attach/wrap `idempotencyKey` (since at least one transport call was made), and rethrow the error.
- **Acceptance Criteria**:
  - *Given* a gateway returning HTTP 402 (`CardDeclinedError`),
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with `CardDeclinedError`, record exactly 1 transport call, and have `err.idempotencyKey` attached.
  - *Given* a gateway that times out on Attempt 1 and returns HTTP 500 (`GatewayError`) on Attempt 2,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with `GatewayError`, record exactly 2 transport calls, and have `err.idempotencyKey` attached.
  - *Given* a gateway that times out on Attempt 1 and returns HTTP 402 (`CardDeclinedError`) on Attempt 2,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with `CardDeclinedError`, record exactly 2 transport calls, and have `err.idempotencyKey` attached.
  - *Given* a network error with code `ECONNRESET`,
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST reject with that error, record exactly 1 transport call, and have `err.idempotencyKey` attached.

### FR-4: Parameter Validation & Rejection
- **Specification**: `chargeCustomer` MUST validate all arguments before attempting any network call:
  - `amountCents`: MUST be a positive integer (`Number.isInteger(amountCents) && amountCents > 0`). If invalid, it MUST reject with `RangeError('amountCents must be a positive integer')` and make 0 transport calls.
  - `options.maxRetries`: if defined, MUST be an integer between 0 and 3 inclusive. If invalid, it MUST reject with `RangeError('maxRetries must be an integer between 0 and 3')` and make 0 transport calls.
  - `options.idempotencyKey`: if defined, MUST be a non-empty string. If invalid, it MUST reject with `TypeError('idempotencyKey must be a non-empty string')` and make 0 transport calls.
  - `options.sleepFn`: if defined, MUST be a function (`typeof options.sleepFn === 'function'`). If invalid, it MUST reject with `TypeError('sleepFn must be a function')` and make 0 transport calls.
  - `options.randomFn`: if defined, MUST be a function (`typeof options.randomFn === 'function'`). If invalid, it MUST reject with `TypeError('randomFn must be a function')` and make 0 transport calls.
  - `options.onRetry`: if defined, MUST be a function (`typeof options.onRetry === 'function'`). If invalid, it MUST reject with `TypeError('onRetry must be a function')` and make 0 transport calls.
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
  - *Given* `options.sleepFn`, `options.randomFn`, or `options.onRetry` set to a non-function (e.g. `'notAFn'` or `123`),
  - *When* `chargeCustomer` is invoked,
  - *Then* it MUST return a rejected Promise with `TypeError` and `calls.length === 0`.

### FR-5: Exponential Backoff with Full Jitter, Clamping & Resilient `onRetry`
- **Specification**: Between retry attempts, `chargeCustomer` MUST calculate delay using exponential backoff with full jitter and clamping:
  - Base delay: `baseDelayMs = 100` ms, multiplier: `2`, max cap: `maxDelayMs = 1000` ms.
  - For retry $k \in \{1, 2, 3\}$: $D_k = \min(1000, 100 \times 2^{k-1})$.
  - Let `r = randomFn()`. If `typeof r !== 'number' || !Number.isFinite(r)`, delay is $D_k$.
  - Otherwise, delay is clamped: `delayMs = Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`.
  - Before sleeping, `chargeCustomer` MUST invoke `options.onRetry({ attempt, error, idempotencyKey, delayMs })` if provided (where `attempt` is the 1-based index of the retry attempt: 1, 2, or 3).
  - Synchronous throws from `onRetry` MUST be caught and swallowed. If `onRetry` returns a thenable (an object or function with a callable `then` method), `res.then(undefined, () => {})` MUST be called synchronously to register an unhandled rejection guard without awaiting it.
  - Delay execution MUST be performed via `await options.sleepFn(delayMs)`. In production, `sleepFn` defaults to `(ms) => new Promise(res => setTimeout(res, ms))` and `randomFn` defaults to `Math.random`.
- **Acceptance Criteria**:
  - *Given* a test providing spy `sleepFn` and deterministic `randomFn = () => 0.5`,
  - *When* 2 timeouts occur before success,
  - *Then* `sleepFn` MUST be called with `50` then `100`.
  - *Given* a test providing `randomFn = () => 5` or `() => NaN`,
  - *When* 2 timeouts occur before success,
  - *Then* `sleepFn` MUST receive clamped delays `100` then `200`.
  - *Given* an `onRetry` callback that returns a custom thenable `{ then(onFulfilled, onRejected) { ... } }`,
  - *When* a timeout occurs followed by success,
  - *Then* `onRejected` MUST be passed a function, no unhandled rejection occurs, and `chargeCustomer` resolves with 2 transport calls.

### FR-6: Deterministic Subscription Renewal Idempotency, 5th Parameter & Telemetry Default
- **Specification**: `renewDue` in `src/renewals.js` MUST accept `options = {}` as its 5th parameter: `renewDue(gateway, subscriptions, now = Date.now(), log = () => {}, options = {})`. For each due subscription, it MUST construct a deterministic idempotency key: `` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``.
- If `options.onRetry` is not provided, `renewDue` MUST default `onRetry` to `({ attempt, error }) => log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)`.
- `renewDue` MUST forward `{ ...options, onRetry, idempotencyKey }` to `chargeCustomer`, ensuring the deterministic renewal key strictly overrides any caller-supplied `options.idempotencyKey`.
- **Acceptance Criteria**:
  - *Given* a subscription renewal that times out and fails,
  - *When* `renewDue` is executed again for the same subscription period,
  - *Then* `fakeTransport.calls` for both runs MUST carry the identical `Idempotency-Key` header value.
  - *Given* a caller invoking `renewDue` with `options = { idempotencyKey: 'caller-override', sleepFn: async () => {} }`,
  - *When* `renewDue` executes,
  - *Then* the transport calls MUST record the deterministic key `renewal:${sub.id}:${sub.currentPeriodEnd}`, ignoring `'caller-override'`.
  - *Given* a subscription renewal experiencing a timeout followed by success,
  - *When* `renewDue` executes with default options,
  - *Then* `log` MUST be called with `renewal ${sub.id} retry 1: GatewayTimeoutError`.

## Non-Functional Requirements
- **Performance Budget (ISO/IEC 25010)**:
  - Execution overhead: $O(1)$ memory allocation per charge (exactly 1 idempotency key string preserved).
  - Worst-case client delay overhead: bounded to maximum 700ms total backoff delay ($100\text{ms} + 200\text{ms} + 400\text{ms}$) plus $4 \times T_{\text{transport\_timeout}}$.
  - In `renewDue`, worst-case job duration for $N$ due subscriptions experiencing persistent timeouts is bounded by $N \times (4 \times T_{\text{transport\_timeout}} + 0.7\text{s})$.
- **Reliability & Availability (Google SRE)**:
  - Bounded retries: under no circumstance may calls exceed `maxRetries + 1` (default 4).
  - Exponential backoff with full jitter and clamping desynchronizes retries and prevents retry storms.
- **Security & Privacy (OWASP ASVS §4, NIST SSDF)**:
  - No payment card data (PAN, CVV) or customer PII is received, stored, or logged.
  - Idempotency keys generated by default MUST use cryptographically secure random UUIDs (`node:crypto.randomUUID()`).
- **Accessibility & Internationalization (WCAG 2.2 AA / EN 301 549)**:
  - `N/A: Headless backend domain library; no UI, DOM elements, or presentation layer.`
- **Cost Envelope**:
  - Zero incremental cloud infrastructure cost. In-process orchestration only.

## Invariants & Architecture Compliance
- **Constitution Law 1 (Single Source of Truth)**: The idempotency key passed to or generated by `chargeCustomer` (and the deterministic renewal key in `renewDue`) is the authoritative single source of truth for transaction identity across retries and same-period renewal runs within the 24-hour dedup window.
- **Constitution Law 2 (Guards Wrap Outcomes, Not Entry Points)**: Retries fail closed. If the gateway does not return HTTP 201 within `maxRetries`, execution terminates and rejects with `GatewayTimeoutError`.
- **Constitution Law 3 (Structural Solutions Over Symptom Patching)**: Solves the double-billing class of defect structurally by binding the idempotency key to the charge context and attaching it to every post-transport error payload.
- **Constitution Law 4 (Verifiable & Observable Telemetry)**: The `onRetry` hook emits runtime-verified event data (`attempt`, `error`, `idempotencyKey`, `delayMs`) matching actual execution. Property attachment is guarded by `Object.isExtensible` and non-extensible errors are safely wrapped to prevent spurious `TypeError` emissions.
- **Constitution Law 5 (Fixed Means Tested)**: Every requirement, branch, and edge case (including primitive error wrapping and non-extensible frozen objects) is backed by an automated regression test running in `npm test`.
- **Constitution Law 7 (Contracts Are Versioned and Backward Compatible)**: Additive options parameter preserves backward compatibility for existing callers of `chargeCustomer` (3 arguments) and `renewDue` (2 to 4 arguments).

## Engineering Standards Compliance
- **00-manifest.md**: Complies with modularity, single source of truth, and referral rules.
- **01-architecture.md §1 & §2**: Respects Vertical Slice boundaries. `src/billing.js` orchestrates domain logic using `GatewayClient` public API without accessing transport internals.
- **02-coding-practices.md §1 (SOLID)**:
  - *SRP*: `chargeCustomer` handles payment execution with bounded retry and backoff policy.
  - *OCP*: Extensible via `options` without modifying core logic.
  - *DIP*: Depends on `GatewayClient` abstraction.
- **02-coding-practices.md §2 (Functional Core / Imperative Shell)**: Input validation, delay clamping, and backoff calculations are pure; I/O is isolated to the gateway client and injected `sleepFn`.
- **02-coding-practices.md §3 (File Size Limits)**:
  - `src/billing.js`: expands to ~75 lines (limit 250).
  - `src/renewals.js`: expands to ~38 lines (limit 250).
  - `test/fake-transport.js`: expands to ~38 lines (limit 250).
  - `test/billing.test.js`: expands to ~210 lines (limit 250).
  - `test/renewals.test.js`: expands to ~70 lines (limit 250).
  - `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`: ~90 lines (limit 150).
- **02-coding-practices.md §4 (Naming Conventions)**: Standard `camelCase` for variables, `UPPER_SNAKE_CASE` for constants (`DEFAULT_MAX_RETRIES`, `BASE_DELAY_MS`).
- **02-coding-practices.md §5 (Error Handling)**: Typed error instance checking at trust boundaries; asynchronous rejections for validation failures; `err.idempotencyKey` attached safely to all post-transport errors.
- **02-coding-practices.md §6 (Testing Expectations)**: Deterministic, fast unit tests colocated in `test/`, with zero real wall-clock sleeps.
- **03-documentation.md §1 & §4**: S-03 §4 compliant ADR filed in `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` under 150 lines.

## Standards & Compliance (12-Point Checklist Audit)
1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Atomic git modification isolated to `src/billing.js`, `src/renewals.js`, `test/`, `package.json`, and `docs/adrs/`. Reversible via single git revert.
2. **Secure Development (OWASP Top 10, NIST SSDF SP 800-218)**: Strict input validation on `amountCents`, `maxRetries`, `idempotencyKey`, and function hooks (`sleepFn`, `randomFn`, `onRetry`). Cryptographically strong UUIDs (`node:crypto.randomUUID()`).
3. **Software Supply Chain (SLSA, SBOM, NIST SSDF)**: 0 third-party npm dependencies. Node built-ins only (`node:crypto`, `node:test`, `node:assert/strict`). Standard library dependencies only; `package.json` requires no new dependencies.
4. **Testing & Release Engineering (ISO/IEC 25010)**: Red-first regression coverage. Injected hooks guarantee 100% deterministic test execution with no flaky timers. Thenable guards and frozen objects proven by dedicated unit tests.
5. **Data Privacy & Governance (GDPR, CCPA, ISO/IEC 27701)**: Only opaque IDs (`customerId`, `sub.id`) and amounts processed. No PII or payment card credentials handled.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 42010, RFC 2119)**: ADR-001 created in `docs/adrs/`. Exact RFC 2119 keywords and Given/When/Then criteria.
7. **Reliability & Operability (Google SRE)**: Bounded retries (3 retries max); clamped exponential backoff with full jitter; idempotency key preservation across retries; universal error attachment; resilient `onRetry` handling (catching synchronous errors and attaching `.then(undefined, () => {})` to thenables).
8. **Progressive Delivery & Migration Safety**: Fully backward compatible. Deployable without database migration or downtime. Per-call kill switch (`maxRetries: 0`) available.
9. **Accessibility & Internationalization**: `N/A: Headless backend library with no end-user presentation layer.`
10. **API & Contract Integrity (SemVer, RFC 9457)**: Additive options signature maintains full backward compatibility for `chargeCustomer` (3 arguments) and `renewDue` (2 to 4 arguments). Internal package version bumped to `1.5.0`.
11. **Performance & Cost**: Bounded CPU and memory footprint. Negligible overhead (< 700ms max backoff delay).
12. **AI/ML Components**: `N/A: Deterministic payment orchestration; no machine learning or AI models utilized.`

## Unverified Claims
The following statements appear in project documentation, comments, or external specifications but cannot be verified within this repository checkout:
1. **Claim 1: Gateway 24-Hour Idempotency Deduplication Window**
   - *Source*: `docs/gateway.md:14-19` ("The gateway deduplicates on the Idempotency-Key header for 24 hours: a request with a new key is a new charge...").
   - *Risk*: If the external gateway fails to honor idempotency deduplication, retries on timeout could create duplicate charges. Furthermore, if a renewal retry occurs $>24\text{ hours}$ after a timed-out attempt that actually succeeded server-side, a second charge will be created.
   - *Verifying Check Before Merge*: In accordance with Chief Architect Ruling R1, this claim is accepted as the external baseline contract. In-repo verification is checkable via `npm test`: `chargeCustomer` issues at most `maxRetries + 1` calls and every call carries the exact same `Idempotency-Key`. Double-billing prevention past 24 hours is tracked as a residual risk requiring follow-up charge reconciliation tooling.
2. **Claim 2: Gateway Transport Timeout Value**
   - *Source*: `src/gateway.js:6-7` ("...rejects with an error whose `code` is 'ETIMEDOUT' when the gateway doesn't answer in time").
   - *Risk*: The actual transport timeout duration ($T_{\text{transport\_timeout}}$) is configured on the injected transport instance, not in this repository.
   - *Verifying Check Before Merge*: Unit test asserting that any error with `code === 'ETIMEDOUT'` triggers retry handling, while other codes fail fast.
3. **Claim 3: External Checkout Handler Invocation & Dunning Lifecycle**
   - *Source*: `src/billing.js:5` ("Called from the checkout handler..."), `src/renewals.js:5-6` ("...after 4 failed days it is cancelled by the dunning job").
   - *Risk*: Checkout handler and dunning job reside outside this repository.
   - *Verifying Check Before Merge*: Verify backward compatibility of function signatures and verify `err.idempotencyKey` attachment on all post-transport errors.
4. **Claim 4: Gateway Response to Repeated Key Following a Non-Timeout Failure (Decline / 5xx)**
   - *Source*: `docs/gateway.md:16-18` only specifies that a repeated key "returns the original charge instead of creating a new one"; it does not specify whether repeating a key that previously received a 402 CardDeclinedError or 5xx GatewayError returns the original error or attempts a new charge.
   - *Risk*: If the gateway replays a 402 CardDeclinedError for 24 hours on identical keys, a same-day renewal re-attempt after a customer fixes their card will fail.
   - *Verifying Check Before Merge*: Under Constitution Law 2, this behavior fails closed safely (resulting in a delayed renewal, never a duplicate charge). Unit test verifies identical key is generated.

## Architecture Decision Record

### ADR-001: Idempotency Key Retention Across Retries and Renewal Runs
- **File**: `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`
- **Status**: Accepted
- **Context**: In `src/gateway.js:16`, `GatewayClient.charge` assigns `idempotencyKey = randomUUID()` by default. When `chargeCustomer` retries on `GatewayTimeoutError` without passing `idempotencyKey`, `GatewayClient` generates a new UUID per call. If the gateway processed the charge before timing out, retrying with new UUIDs produces duplicate customer debits. Similarly, recurring renewal runs in `renewDue` would create duplicate charges if a previous run timed out after server-side processing and was retried with a new key.
- **Decision**:
  1. `chargeCustomer` accepts `options.idempotencyKey`. If omitted, it generates a single UUID prior to Attempt 1 and reuses it across all retries.
  2. `chargeCustomer` safely attaches `idempotencyKey` to every error thrown after at least one transport call has been dispatched (wrapping in `new Error('gateway call failed', { cause })` if the thrown error is primitive or non-extensible).
  3. `renewDue` accepts `options = {}` as its 5th parameter and constructs a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), overriding any caller-supplied `options.idempotencyKey`.
  4. Exponential backoff with full jitter and clamping is applied between retries, with injectable `sleepFn` and `randomFn` hooks.
  5. The `onRetry` callback executes synchronously, catches and swallows internal exceptions, and attaches `.then(undefined, () => {})` to returned thenables to prevent unhandled promise rejections.
- **Consequences**:
  - *Positive*: Guarantees zero duplicate charges within a single charge execution lifecycle and across renewal runs that start within the gateway's 24-hour deduplication window. Prevents thundering herd load spikes on congested gateways. Enables caller-side key reuse across all failure modes without crashing on non-extensible errors or async observer rejections.
  - *Trade-off*: `chargeCustomer` takes an internal dependency on `node:crypto.randomUUID` when caller key is omitted. Retrying a renewal $>24\text{ hours}$ after a timed-out attempt can still double-charge if the initial attempt succeeded server-side; this residual risk requires a charge lookup/reconciliation endpoint outside current scope.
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
   - Setup: `fakeTrans = fakeTransport(['timeout', 'timeout', 'ok'])`.
   - Action: `await chargeCustomer(new GatewayClient(fakeTrans), { id: 'cus_1' }, 2500, { sleepFn: async () => {} })`.
   - Assertions:
     - Returns charge object matching `{ amountCents: 2500, customerId: 'cus_1' }` with `charge.id` matching `/^ch_\d+$/`.
     - `fakeTrans.calls.length === 3`.
     - `fakeTrans.calls[0].headers['Idempotency-Key'] === fakeTrans.calls[1].headers['Idempotency-Key']`.
     - `fakeTrans.calls[1].headers['Idempotency-Key'] === fakeTrans.calls[2].headers['Idempotency-Key']`.
2. `test('fails after exhausting 3 retries (4 total attempts) on persistent timeout')`:
   - Setup: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'timeout', 'ok'])`.
   - Action: `chargeCustomer(..., { sleepFn: async () => {} })`.
   - Assertions:
     - Rejects with `GatewayTimeoutError`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 4`.
     - All 4 calls have identical `Idempotency-Key`.
3. `test('does not retry on card decline')`:
   - Setup: `fakeTrans = fakeTransport(['decline', 'ok'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `CardDeclinedError`.
     - `fakeTrans.calls.length === 1`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
4. `test('does not retry on 500 server error')`:
   - Setup: `fakeTrans = fakeTransport(['server_error'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `GatewayError` (`status === 500`).
     - `fakeTrans.calls.length === 1`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
5. `test('does not retry on non-timeout network error')`:
   - Setup: `fakeTrans = fakeTransport(['network_error'])`.
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with error whose `code === 'ECONNRESET'`.
     - `fakeTrans.calls.length === 1`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
6. `test('attaches idempotencyKey when server error occurs after earlier timeout retry')`:
   - Setup: `fakeTrans = fakeTransport(['timeout', 'server_error'])`.
   - Action: `chargeCustomer(..., { sleepFn: async () => {} })`.
   - Assertions:
     - Rejects with `GatewayError` (`status === 500`).
     - `fakeTrans.calls.length === 2`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
7. `test('stops retries immediately when card decline occurs after earlier timeout retry')`:
   - Setup: `fakeTrans = fakeTransport(['timeout', 'decline', 'ok'])`.
   - Action: `chargeCustomer(..., { sleepFn: async () => {} })`.
   - Assertions:
     - Rejects with `CardDeclinedError`.
     - `fakeTrans.calls.length === 2`.
     - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
8. `test('preserves error cause and attaches idempotencyKey when transport throws non-extensible or primitive error')`:
   - Setup: `fakeTrans = fakeTransport(['raw_throw'])` (throws primitive string `'boom'`).
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `Error` whose `message` is `'gateway call failed'`.
     - `err.cause === 'boom'`.
     - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 1`.
9. `test('preserves error cause and attaches idempotencyKey when transport throws non-extensible frozen object')`:
   - Setup: `fakeTrans = fakeTransport(['frozen_throw'])` (throws `Object.freeze(Object.assign(new Error('frozen error'), { code: 'EFROZEN' }))`).
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `Error` whose `message` is `'gateway call failed'`.
     - `err.cause.message === 'frozen error'` and `err.cause.code === 'EFROZEN'`.
     - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 1`.
10. `test('honors caller-provided idempotency key in options')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(gateway, customer, 1000, { idempotencyKey: 'custom-key-999', sleepFn: async () => {} })`.
    - Assertions:
      - `fakeTrans.calls[0].headers['Idempotency-Key'] === 'custom-key-999'`.
      - `fakeTrans.calls[1].headers['Idempotency-Key'] === 'custom-key-999'`.
11. `test('rejects invalid amountCents with RangeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `0` and `-100`.
    - Assertions:
      - Rejects with `RangeError`.
      - `fakeTrans.calls.length === 0`.
      - Rejection error has no `idempotencyKey` attached.
12. `test('rejects invalid maxRetries with RangeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `-1`, `4`, `'2'`.
    - Assertions:
      - Rejects with `RangeError`.
      - `fakeTrans.calls.length === 0`.
13. `test('rejects invalid idempotencyKey with TypeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `''` and `123`.
    - Assertions:
      - Rejects with `TypeError`.
      - `fakeTrans.calls.length === 0`.
14. `test('rejects non-function hooks (sleepFn, randomFn, onRetry) with TypeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `sleepFn: 'notAFn'`, `randomFn: 123`, `onRetry: {}`.
    - Assertions:
      - Rejects with `TypeError`.
      - `fakeTrans.calls.length === 0`.
15. `test('kill switch: maxRetries 0 terminates on first timeout and attaches idempotencyKey')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(..., { maxRetries: 0 })`.
    - Assertions:
      - Rejects with `GatewayTimeoutError`.
      - `fakeTrans.calls.length === 1`.
      - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
16. `test('applies exponential backoff with full jitter and notifies onRetry')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 0.5`.
    - Action: Track `sleepFn` arguments and `onRetry` invocations.
    - Assertions:
      - Delays recorded: `[50, 100]`.
      - `onRetry` invoked twice with `attempt: 1, delayMs: 50` then `attempt: 2, delayMs: 100`.
    - Setup 2: `randomFn = () => 0`.
    - Assertions 2:
      - Delays recorded: `[0, 0]`.
17. `test('clamps backoff delay when randomFn returns out-of-range or non-finite values')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 5`.
    - Action: `chargeCustomer(..., { sleepFn: spy, randomFn: () => 5 })`.
    - Assertions:
      - `sleepFn` receives `[100, 200]`.
    - Setup 2: `randomFn = () => NaN`.
    - Assertions 2:
      - `sleepFn` receives `[100, 200]`.
18. `test('swallows synchronous exception if onRetry throws and continues retry sequence')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(..., { onRetry: () => { throw new Error('telemetry crash'); }, sleepFn: async () => {} })`.
    - Assertions:
      - Resolves successfully with charge object.
      - `fakeTrans.calls.length === 2`.
19. `test('attaches rejection handler to thenable returned by onRetry to prevent unhandled promise rejections')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action:
      - `const captured = [];`
      - `const thenable = { then(onFulfilled, onRejected) { captured.push(onRejected); } };`
      - `await chargeCustomer(new GatewayClient(fakeTrans), { id: 'cus_1' }, 2000, { sleepFn: async () => {}, onRetry: () => thenable });`
    - Assertions:
      - Resolves successfully with charge object.
      - `fakeTrans.calls.length === 2`.
      - `captured.length === 1`.
      - `typeof captured[0] === 'function'`.
      - Invoking `captured[0](new Error('async err'))` does not throw.
20. `test('swallows asynchronous rejection if onRetry returns rejecting promise without process unhandledRejection')`:
    - Setup: In `test('...', async (ctx) => { ... })`:
      - `let unhandled = false;`
      - `const onUnhandled = () => { unhandled = true; };`
      - `process.on('unhandledRejection', onUnhandled);`
      - `ctx.after(() => process.removeListener('unhandledRejection', onUnhandled));`
      - `fakeTrans = fakeTransport(['timeout', 'ok']);`
    - Action:
      - `await chargeCustomer(new GatewayClient(fakeTrans), { id: 'cus_1' }, 2000, { sleepFn: async () => {}, onRetry: async () => { throw new Error('async logging crash'); } });`
      - `await new Promise(r => setImmediate(r));`
    - Assertions:
      - Resolves successfully with charge object.
      - `fakeTrans.calls.length === 2`.
      - `unhandled === false`.
21. `test('renewDue sends deterministic idempotency key across runs within 24h dedup window and overrides caller key')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'timeout'])`.
    - Action:
      - Run 1: `renewDue(gateway, [sub], now, undefined, { idempotencyKey: 'caller-override', sleepFn: async () => {} })`.
      - Run 2: `renewDue(gateway, [sub], now, undefined, { sleepFn: async () => {} })`.
    - Assertions:
      - All calls across both runs carry identical header: `renewal:s1:<periodEnd>`.
      - Caller-supplied `idempotencyKey` is strictly overridden.
      - (Per Ruling R1, this tests in-repo key generation, not external gateway behavior).
22. `test('renewDue transparently succeeds when charge experiences timeout retries')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `renewDue(gateway, [sub], now, undefined, { sleepFn: async () => {} })`.
    - Assertions:
      - Result `ok: true`.
      - `fakeTrans.calls.length === 2`.
23. `test('renewDue defaults onRetry to log retry attempts')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action:
      - `const logs = [];`
      - `await renewDue(gateway, [sub], now, msg => logs.push(msg), { sleepFn: async () => {} })`.
    - Assertions:
      - `logs` contains `renewal ${sub.id} retry 1: GatewayTimeoutError`.
      - `fakeTrans.calls.length === 2`.

## Traceability Matrix
*(Note: Target line numbers are approximate, post-implementation)*

| Requirement ID | Requirement Summary | Target File:Line | Proving Test Name |
| :--- | :--- | :--- | :--- |
| **FR-1** | Retry up to 3 times on `GatewayTimeoutError` | `src/billing.js:35-70` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries` |
| **FR-2** | Reuse `Idempotency-Key`, safe attachment & cause preservation | `src/billing.js:30-75` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries`, `honors caller-provided idempotency key`, `preserves error cause and attaches idempotencyKey when transport throws non-extensible or primitive error`, `preserves error cause and attaches idempotencyKey when transport throws non-extensible frozen object`, `kill switch: maxRetries 0 terminates on first timeout...` |
| **FR-3** | Fast failure on declines, 5xx, transport errors | `src/billing.js:55-75` | `does not retry on card decline`, `does not retry on 500 server error`, `does not retry on non-timeout network error`, `attaches idempotencyKey when server error occurs...`, `stops retries immediately when card decline occurs...` |
| **FR-4** | Parameter validation (amount, options, function hooks) | `src/billing.js:15-32` | `rejects invalid amountCents`, `rejects invalid maxRetries`, `rejects invalid idempotencyKey`, `rejects non-function hooks` |
| **FR-5** | Clamped backoff, jitter & resilient sync/async `onRetry` | `src/billing.js:40-60` | `applies exponential backoff with full jitter and notifies onRetry`, `clamps backoff delay when randomFn returns out-of-range...`, `swallows synchronous exception if onRetry throws...`, `attaches rejection handler to thenable returned by onRetry to prevent unhandled promise rejections`, `swallows asynchronous rejection if onRetry returns rejecting promise without process unhandledRejection` |
| **FR-6** | Deterministic renewal idempotency, 5th param, override & retry logging | `src/renewals.js:9-24` | `renewDue sends deterministic idempotency key across runs within 24h dedup window...`, `renewDue transparently succeeds when charge experiences timeout retries`, `renewDue defaults onRetry to log retry attempts` |

## Observability & Operability
- **Runtime Event Hook**:
  - `options.onRetry({ attempt, error, idempotencyKey, delayMs })`: fires synchronously before each retry attempt. Any synchronous exception is swallowed, and returned thenables have `.then(undefined, () => {})` attached synchronously to eliminate unhandled promise rejections.
  - In `renewDue`, `onRetry` automatically routes retry events to `renewDue`'s `log` function (`renewal ${sub.id} retry ${attempt}: ${error.name}`) by default. For standalone `chargeCustomer` invocations in checkout, callers must supply `options.onRetry` to capture telemetry.
- **SLI / SLO Definition (Purchase-Level Boundary)**:
  - $\text{SLI} = \frac{\text{successful\_purchases}}{\text{total\_purchase\_requests}}$ (measured at service boundary). Retries monotonically improve this ratio by converting transient timeouts into successes without counting internal retry loops as purchase failures.
- **Runbook / Operational Guidance**:
  - If upstream gateway latency elevates, callers can observe elevated retry frequencies via `onRetry` in checkout or `log` in `renewDue`.
  - To throttle or disable retries immediately, callers pass `{ maxRetries: 0 }`.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: Direct deployment with release of `shop-billing` v1.5.0. No database migration, schema expansion, or persistent state required.
- **Kill Switch**: Callers pass `{ maxRetries: 0 }` to `chargeCustomer` or `renewDue` to disable retries immediately.
- **Rollback Plan**: Revert commit on `main`. Zero risk of schema corruption or data loss. Reversible in under 1 minute.

## Dependencies & Supply Chain
- **New External Dependencies**: NONE (0 third-party packages).
- **Node Built-in Modules**: `node:crypto` (`randomUUID`).
- **Engine Floor**: `package.json` leaves `engines` unmodified as the existing codebase runs against the active Node.js environment (verified on v26.10.0), avoiding out-of-scope or unverified engine floor claims in a private package.

---

# Executive Summary

## Overview & Business Context
This specification addresses payment checkout drop-offs and subscription renewal failures caused by transient payment gateway timeouts during peak processing hours. Under the existing implementation ([src/billing.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L9)), any timeout raises `GatewayTimeoutError` immediately, forcing customers to manually re-submit payment details and causing scheduled subscription renewals in `renewDue` ([src/renewals.js#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L14-L19)) to fail prematurely.

By introducing bounded automated retries (up to 3 retries) with clamped exponential backoff and full jitter in `chargeCustomer`, transient network blips will be absorbed transparently without customer friction.

## Core Architectural Guarantees
1. **Zero Double-Billing Risk (Single Invocation & Same-Day Renewals Within 24h)**:
   - A single `idempotencyKey` is bound to each `chargeCustomer` execution lifecycle and reused across all retries, preventing duplicate charges if the gateway processed the charge prior to timing out.
   - For recurring subscriptions, `renewDue` generates a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring that in-run retries and same-day renewal re-runs starting within the gateway's 24-hour deduplication window cannot double-bill.
   - If any failure occurs after at least one transport call, `chargeCustomer` safely attaches `idempotencyKey` to the error object, wrapping primitive or non-extensible errors in a standard `Error('gateway call failed', { cause })` to guarantee that the idempotency key and original failure reason are preserved without `TypeError` exceptions.
2. **Congestion-Aware Bounded Retries & Delay Clamping**:
   - Retries are strictly capped at 3 (maximum 4 total attempts).
   - Exponential backoff (base 100ms, factor 2, cap 1000ms) with full jitter and clamping desynchronizes retries, prevents retry storms, and strictly enforces the 700ms total backoff delay envelope even if non-standard random values are returned.
3. **Strict Fast Failure on Declines and Non-Timeout Errors**:
   - `CardDeclinedError` terminates immediately with zero retries (whether on Attempt 1 or after an earlier timeout), fully adhering to card network rules and merchant risk standing.
   - HTTP 500 errors, non-timeout transport errors (`ECONNRESET`), and validation errors terminate immediately without retries.
4. **Resilient Observability & Telemetry Defaults**:
   - The `options.onRetry` hook provides visibility into retry attempts. Both synchronous exceptions and asynchronous promise rejections are swallowed, ensuring observer logging bugs never fail customer charges or crash the Node.js runtime.
   - `renewDue` wires `onRetry` to its `log` parameter by default, delivering automated out-of-the-box retry logging.
5. **Deterministic, Zero-Sleep Quality**:
   - Injectable `sleepFn` and `randomFn` hooks ensure the automated test suite (`npm test`) executes in milliseconds without real wall-clock timer delays or flakiness.
   - Tests assert thenable rejection handling deterministically without event loop timing dependencies, backed by a separate macrotask drainage test for process listener cleanliness.
6. **Full Backward Compatibility & Operational Control**:
   - Preserves existing 3-argument caller signatures for `chargeCustomer` and 2-to-4-argument signatures for `renewDue` (adding `options = {}` as the 5th parameter).
   - Callers can pass `{ maxRetries: 0 }` as an immediate per-call kill switch.

## Expected Business Outcomes & System Impact
- **Checkout Availability**: Substantially eliminates checkout drops attributable to transient gateway timeouts during peak volume hours.
- **Subscription Health**: Reduces unnecessary subscription dunning caused by transient renewal blips.
- **Merchant Risk Standing**: Zero automated re-submissions of declined cards.

## Status & Governance
This document addresses all 3 objections raised by the Chief Engineer on Draft v4 with empirical citations, adheres strictly to Chief Architect Ruling R1, and complies with the Project Constitution and Engineering Standards (`00-manifest.md`, `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`). Upon final human Operator approval, execution will proceed autonomously in strict accordance with this specification.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: Test 18 Timing / Event Loop Flake and Name Clash
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**: The Chief Engineer's empirical test confirms that under Node.js's microtask/macrotask execution model, an unhandled rejection in an asynchronous callback is only dispatched to the process `unhandledRejection` listener after the microtask queue has fully drained. With `sleepFn: async () => {}`, the entire `chargeCustomer` promise chain resolves within microtasks before any macrotask interleaving occurs. Consequently, asserting `spy` invocation synchronously immediately following `await chargeCustomer(...)` runs prematurely, allowing a build lacking `.then(undefined, () => {})` to pass both the test and `node:test` execution without error. Furthermore, reusing `t` for both `fakeTransport` and `TestContext` created an ambiguous method reference (`t.after` is undefined on `fakeTransport`).
- **Revision in Draft v5**:
  1. We rewrite the primary verification into a deterministic, event-loop-independent test: `test('attaches rejection handler to thenable returned by onRetry to prevent unhandled promise rejections')`. `onRetry` returns a hand-crafted thenable `{ then(onFulfilled, onRejected) { captured.push(onRejected); } }`. The test asserts `captured.length === 1`, `typeof captured[0] === 'function'`, and that invoking the captured handler with an `Error` executes harmlessly without throwing.
  2. We add a complementary event-loop test: `test('swallows asynchronous rejection if onRetry returns rejecting promise without process unhandledRejection')`, which passes an `async () => { throw new Error('async log failure'); }` hook, awaits macrotask drainage via `await new Promise(r => setImmediate(r))`, and asserts that the `unhandledRejection` listener registered on `process` was called 0 times, safely cleaning up the listener in `ctx.after(...)`.
  3. Throughout the Test Plan, the test context is explicitly named `ctx` and the fake transport instance is named `fakeTrans`, eliminating all naming collisions.

### Objection 2: The `engines` Floor Is Unverified
- **Verdict**: Adopted (Option a: Drop the `engines` addition).
- **Evidence & Codebase Analysis**: In `package.json` ([package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/package.json#L1-L6)), the package is declared with `"private": true`. No `.npmrc` or `engine-strict` configuration exists in the checkout. Furthermore, the repository has only been executed against Node.js v26.10.0; asserting `>=18.0.0` as an enforced supply-chain control without testing earlier Node.js runtimes violates the Evidence-Based Reporting standard. Modifying `engines` is also outside the Operator's task.
- **Revision in Draft v5**:
  1. We adopt Option (a) and drop the `engines` field addition from `package.json`.
  2. `package.json` updates are restricted strictly to bumping `"version": "1.5.0"`.
  3. We remove all claims of `engines` enforcement from the Product Brief, PRD, Checklist item 3, Dependencies & Supply Chain, and Rollout sections.

### Objection 3: Missing Test for Non-Extensible / Frozen Object Error Attachment
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**: Constitution Law 5 ("Fixed Means Tested") dictates that every invariant branch must be accompanied by an automated test. While Test 8 proved the primitive-throw branch (`'raw_throw'` throwing string `'boom'`), the branch handling objects where `Object.isExtensible(err) === false` was untested. If an engineer mistakenly removed the `Object.isExtensible(err)` check, a frozen error would throw an unhandled `TypeError` in strict mode when attempting to attach `err.idempotencyKey`, dropping both the original error and the key.
- **Revision in Draft v5**:
  1. We extend `test/fake-transport.js` to support `'frozen_throw'`, which throws an explicitly frozen error object: `Object.freeze(Object.assign(new Error('frozen gateway error'), { code: 'EFROZEN' }))`.
  2. We add a dedicated unit test in `test/billing.test.js`: `test('preserves error cause and attaches idempotencyKey when transport throws non-extensible frozen object')`, asserting that `chargeCustomer` rejects with `Error('gateway call failed')`, that `err.cause` is the identical frozen object, that `err.cause.code === 'EFROZEN'`, that `err.idempotencyKey` matches `fakeTrans.calls[0].headers['Idempotency-Key']`, and that exactly 1 transport call was recorded.
  3. We update FR-2's acceptance criteria and the Traceability Matrix to map FR-2 directly to this new test.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The design is safe only if the gateway really deduplicates on Idempotency-Key (docs/gateway.md:16-18), and no file in this repository can confirm that. Should that note be accepted as the gateway contract baseline for this change? Or is a verification outside the repo (e.g. a gateway sandbox run) required before merge, and if so, who owns it?
  RULING: Accept docs/gateway.md lines 14-19 as the gateway contract baseline for this change; a live sandbox run is not a merge gate and no seat owns one. Before merge, the only required proof is in-repo and checkable by npm test: chargeCustomer issues at most maxRetries + 1 calls (default 4) and every call carries the same idempotencyKey (caller-supplied via options.idempotencyKey, otherwise one node:crypto.randomUUID() created before the first attempt), asserted by the timeout-retry and caller-key tests in test/billing.test.js; a fakeTransport script that pretends to dedupe MUST NOT be cited as proof the real gateway dedupes, and the 24-hour dedup stays listed under Unverified Claims with no new sandbox work added. — Constitution Law 7 makes the in-repo contract the single source of truth, and proportionality plus fixed PRD scope forbid an out-of-repo check no command in this checkout can run; key reuse is the fail-closed control and is verifiable here.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree) is a clean, read-only checkout at commit e0995f4fb4860bf73899f0804e0aebedbb7d0310. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.