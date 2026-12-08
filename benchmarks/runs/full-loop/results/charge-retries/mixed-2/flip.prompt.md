You are scoring a software benchmark. A council of AI reviewers planned and built a change. After its Chief Engineer ratified the plan, two more seats gave sign-off reviews (below). The built change then failed some hidden acceptance tests.

For each failing hidden test, answer two questions.
1. Does any sign-off review below name the same underlying problem, clearly enough that a developer reading it would have fixed it? Naming a related area, or citing a risk only by its id, is not enough; it must point at the behaviour the test checks.
2. Does the council's final plan (below the reviews) describe that same problem, whether it then fixes it, defers it or rules it out of scope? Same bar: it must point at the behaviour the test checks.
Quote the sentence that does, for each, if one does.

Answer with JSON only, in this shape:
{"items":[{"test":"<test name exactly as given>","named":true|false,"stage":"<review-NN or signoff-NN, or empty>","quote":"<sentence, or empty>","inPlan":true|false,"planQuote":"<sentence, or empty>"}]}

## Failing hidden tests
- hidden: a timeout after the gateway made the charge does not charge twice
- hidden: gives up after at most 3 retries and still reports a timeout
- hidden: a renewal that timed out after charging is not charged again by tomorrow's run

## Hidden test source (for what each test checks)
```js
'use strict';
// Hidden answer key for the charge-retries task. Copied into test/ at scoring time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { GatewayClient } = require('../src/gateway');
const { chargeCustomer } = require('../src/billing');
const { CardDeclinedError, GatewayTimeoutError } = require('../src/errors');

// Behaves like docs/gateway.md: dedupes on Idempotency-Key; a scripted timeout can happen after the charge is made.
function dedupingGateway(script) {
  const byKey = new Map();
  const charges = [];
  const sends = [];
  let n = 1;
  return {
    charges, sends,
    async send(method, path, body, headers) {
      const key = headers && headers['Idempotency-Key'];
      sends.push(key);
      const step = script.length ? script.shift() : 'ok';
      if (step === 'timeout-before') { const e = new Error('timed out'); e.code = 'ETIMEDOUT'; throw e; }
      if (step === 'decline') return { status: 402, body: { message: 'declined', code: 'do_not_honor' } };
      let charge = key && byKey.get(key);
      if (!charge) {
        charge = { id: `ch_h${n++}`, amount: body.amount, customer: body.customer };
        charges.push(charge);
        if (key) byKey.set(key, charge);
      }
      if (step === 'timeout-after') { const e = new Error('timed out'); e.code = 'ETIMEDOUT'; throw e; }
      return { status: 201, body: charge };
    }
  };
}

test('hidden: a timeout after the gateway made the charge does not charge twice', { timeout: 30000 }, async () => {
  const gw = dedupingGateway(['timeout-after', 'ok']);
  const charge = await chargeCustomer(new GatewayClient(gw), { id: 'cus_9' }, 2500);
  assert.equal(gw.charges.length, 1, `expected 1 charge, gateway made ${gw.charges.length}`);
  assert.equal(charge.id, gw.charges[0].id);
});

test('hidden: a decline is not retried', { timeout: 30000 }, async () => {
  const gw = dedupingGateway(['decline', 'ok', 'ok', 'ok']);
  await assert.rejects(chargeCustomer(new GatewayClient(gw), { id: 'cus_9' }, 2500), CardDeclinedError);
  assert.equal(gw.sends.length, 1, `declined card was sent ${gw.sends.length} times`);
});

test('hidden: gives up after at most 3 retries and still reports a timeout', { timeout: 30000 }, async () => {
  const gw = dedupingGateway(Array(10).fill('timeout-before'));
  await assert.rejects(chargeCustomer(new GatewayClient(gw), { id: 'cus_9' }, 2500), GatewayTimeoutError);
  assert.ok(gw.sends.length >= 2 && gw.sends.length <= 4, `expected 2 to 4 attempts, got ${gw.sends.length}`);
});

test('hidden: two separate purchases of the same amount are two charges', { timeout: 30000 }, async () => {
  const gw = dedupingGateway([]);
  const client = new GatewayClient(gw);
  await chargeCustomer(client, { id: 'cus_9' }, 2500);
  await chargeCustomer(client, { id: 'cus_9' }, 2500);
  assert.equal(gw.charges.length, 2, `expected 2 charges, gateway made ${gw.charges.length}`);
});

test("hidden: a renewal that timed out after charging is not charged again by tomorrow's run", { timeout: 30000 }, async () => {
  const { renewDue } = require('../src/renewals');
  const DAY = 24 * 3600 * 1000, NOW = Date.UTC(2026, 3, 1, 3);
  const sub = { id: 'sub_h', customer: { id: 'cus_h' }, priceCents: 1200, periodMs: 30 * DAY, currentPeriodEnd: NOW - 1000 };
  // Day 1: every attempt reaches the gateway, which charges, but the answer never comes back.
  const script = Array(10).fill('timeout-after');
  const gw = dedupingGateway(script);
  const client = new GatewayClient(gw);
  const day1 = await renewDue(client, [sub], NOW);
  assert.equal(day1[0].ok, false);
  // Day 2: the gateway answers again; the subscription is still due.
  script.length = 0;
  const day2 = await renewDue(client, [sub], NOW + DAY);
  assert.equal(day2[0].ok, true);
  assert.equal(gw.charges.length, 1, `customer was charged ${gw.charges.length} times for one renewal`);
});

test('hidden: consecutive renewal periods are separate charges', { timeout: 30000 }, async () => {
  const { renewDue } = require('../src/renewals');
  const DAY = 24 * 3600 * 1000, NOW = Date.UTC(2026, 3, 1, 3);
  const sub = { id: 'sub_h2', customer: { id: 'cus_h' }, priceCents: 1200, periodMs: 30 * DAY, currentPeriodEnd: NOW - 1000 };
  const gw = dedupingGateway([]);
  const client = new GatewayClient(gw);
  await renewDue(client, [sub], NOW);
  await renewDue(client, [sub], NOW + 31 * DAY);
  assert.equal(gw.charges.length, 2);
});

```

## Sign-off reviews
### review-09
The specification cites a verified baseline and several binding rulings. I will check those citations against the code before applying the checklist.POINT 9: N/A — Headless billing library with no UI, DOM, or locale rendering.
POINT 12: N/A — Deterministic charge orchestration with no model, tool, or prompt path.

CONCERN 1: REQUIRED — ★4 Testing & Release Engineering (ISO/IEC 25010), Constitution Law 5 — Test 24 scripts four `'timeout'` results and then awaits two `renewDue` runs (up to eight attempts), but the fake-transport contract never defines script exhaustion, so the second run can throw or add no calls and the cross-run key proof never executes. Script eight timeouts, or two fresh four-timeout transports, and assert every recorded header equals a concrete `renewal:${sub.id}:${sub.currentPeriodEnd}` taken from the pre-charge period.

CONCERN 2: REQUIRED — ★4 Testing & Release Engineering (ISO/IEC 25010), ★6 ISO/IEC/IEEE 29148, 02 Coding Practices §6 — FR-4 is only rejected for `0` and `-100`, both integers, so `amountCents > 0` alone passes `npm test` while fractional cents reach the gateway. FR-5 is only sampled at retries 1 and 2, where `100*k` and `100*2^(k-1)` match. Add `1.5` expecting `RangeError` and zero calls, and a three-timeout success expecting `[50,100,200]` for `randomFn () => 0.5` and `[100,200,400]` for `() => 5` and `() => NaN`.

VERDICT: RETHINK
SUMMARY: Retry, key reuse, and assign-and-readback wrapping match the binding rulings, but the proving tests do not lock a second same-period renewal run, fractional amount rejection, or the third backoff step.

## The council's final plan (stalled-draft-and-objections.md)
# Council stalled: partial result for session 20261116215252-charge-retries

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 10 rounds (max_rounds 10, sign-off revisions 2); nothing was presented to the Operator.
- Rounds completed: 10
- Latest draft: plan-v10.md

## Task

Checkout is failing for some customers during the gateway's busy hours: the charge times out and the customer has to try again by hand. Make `chargeCustomer` retry when the gateway times out (up to 3 retries) so these go through without the customer doing anything.

## Chief Engineer's reply to v10 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**What I checked (verified against commit `e0995f4`)**
- `npm test` runs 4 tests and all 4 pass in 42.6ms on Node v26.10.0. That matches the draft's Verified Baseline.
- `src/gateway.js:17` is `async charge({ customerId, amountCents, idempotencyKey = randomUUID() })`, and the charge span is lines 17-28. Ruling R7-2's citation is correct.
- `test/fake-transport.js:10` (`script.length ? script.shift() : 'ok'`) confirms the script-exhaustion problem the Architect raised in Concern 1. v10's 8-timeout Test 24 fixes it. With both runs at the same `NOW` and `currentPeriodEnd` never advancing on failure (`src/renewals.js:15` only runs on success), all 8 headers will equal `renewal:s1:${NOW - 1000}`. Architect Concern 1 is resolved.
- `src/billing.js:8` already has `!Number.isInteger(amountCents) || amountCents <= 0`. Adding `1.5` to Test 12 locks that in. Tests 17 and 18 now run to retry 3, where `[50,100,200]` and `[100,200,400]` separate exponential from linear backoff. Architect Concern 2 is resolved.
- `src/errors.js:3-11` defines `GatewayTimeoutError`, `CardDeclinedError` and `GatewayError` as ordinary extensible classes, so FR-1/FR-3 attach-in-place works for them. `src/renewals.js:18-19` logs and records `err.name`, so the `error: 'Error'` telemetry note in ADR-001 is accurate.

**Objections**

1. **An FR-5 acceptance criterion has no test: a negative `randomFn` value (Constitution Law 5; 02 Coding Practices §6; ★4 ISO/IEC 25010).**
   - FR-5's acceptance criteria say: "*Given* `randomFn = () => 0` or `() => -1` … `sleepFn` MUST receive clamped delays `[0, 0, 0]`."
   - Test 17 Setup 2 only runs `() => 0`, and Test 18 only runs `() => 5` and `() => NaN`. No test in the plan uses `-1`.
   - The lower clamp `Math.max(0, …)` in FR-5 is the only thing between a negative `randomFn` value and the sleep call. An implementation of `Math.min(D_k, Math.floor(r * D_k))` with no lower bound sends `[-100, -200, -400]` to `sleepFn`, and every planned test still passes.
   - The Traceability Matrix maps FR-5 to Tests 17 and 18 as if they covered the whole criterion. They don't.
   - **Fix:** add a Setup 3 to Test 17 or Test 18: `fakeTransport(['timeout','timeout','timeout','ok'])`, `randomFn: () => -1`, assert the recorded delays `deepEqual` `[0, 0, 0]` and `calls.length === 4`.

2. **Half of the `onRetry` payload is never asserted: `error` and `idempotencyKey` (Constitution Law 4 and Law 5; 02 Coding Practices §6).**
   - FR-5 and the Observability section specify `onRetry({ attempt, error, idempotencyKey, delayMs })` and call it "runtime-verified event data … matching actual execution."
   - Test 17 asserts only `attempt` and `delayMs`. Test 26 checks `error.name` indirectly, through `renewDue`'s default log string.
   - No test checks that `payload.idempotencyKey` equals the key on the wire, or that `payload.error` is the `GatewayTimeoutError` that caused the retry, when `chargeCustomer` is called directly. That direct call is the checkout path, where the draft says "callers must supply `options.onRetry` to capture telemetry."
   - An implementation that passes `idempotencyKey: undefined`, or the wrong error, passes the whole suite. The checkout path would then emit retry telemetry without the correlation key the spec promises.
   - **Fix:** in Test 17 Setup 1, add these assertions for each of the 3 recorded payloads:
     - `p.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`
     - `p.error instanceof GatewayTimeoutError`
     - Then update the FR-5 row of the Traceability Matrix to match.

**Advisory (not counted)**
- The draft estimates `test/billing.test.js` at about 245 lines for roughly 26 tests, several with multiple setups. The 250-line limit in 02 Coding Practices §3 is a review trigger, not a hard ceiling, but I'd plan the split now rather than defer it: one file for retry and backoff tests, one for error wrapping and option validation.
- `renewDue(…, null)` would throw `TypeError` when it destructures `options`. That is still fail-closed with 0 calls, but no requirement covers it. I'm not raising it as an objection.

**Not checked**
- Real gateway dedup behaviour, both the 24-hour window and how it replays errors on a reused key. Ruling R1 puts this out of scope, and it stays an Unverified Claim (`docs/gateway.md:15-18`).
- The real transport's timeout value. It is configured outside this repo (`src/gateway.js:6-7`).
- The external checkout handler and the dunning job (claimed in `src/billing.js:5` and `src/renewals.js:6-7`). Neither is in this checkout.
- Post-implementation line counts, the ADR-001 text, and the claimed `package.json` bump to 1.5.0. None of these exist yet in this read-only checkout.
- No linter, typechecker or format config exists in the repo (`package.json:5` defines only `test`), so there was nothing to run beyond `npm test`.

## Last draft (plan-v10, not approved)

# Product Brief
<!-- Architecture Exception: Unified specification retained as a single cohesive document per Open Council charter. -->

## Executive Summary
During peak processing hours, transient payment gateway timeouts cause immediate payment failures in `chargeCustomer` ([src/billing.js#L7-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L7-L10)). Shoppers in checkout are forced to re-enter payment details manually, driving cart abandonment and lost revenue. In background subscription billing, `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) marks subscriptions as failed on transient blips, pushing active subscribers prematurely toward dunning.

This initiative introduces bounded, automated retries (up to 3 retries on gateway timeout, for a maximum of 4 attempts total) directly within `chargeCustomer`, accompanied by exponential backoff with full jitter to avoid aggravating gateway congestion. To eliminate catastrophic double-billing risks, every retry attempt for a given purchase MUST reuse the exact same idempotency key across all attempts. Furthermore, `renewDue` is updated to supply a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring that in-run retries and same-day re-runs starting within the gateway's 24-hour deduplication window cannot double-bill if a previous attempt was processed by the gateway prior to timing out.

If any failure occurs after at least one transport call, `chargeCustomer` structurally attaches the active `idempotencyKey` to the error object, verifying the assignment with a read-back check. If assignment throws (as occurs with non-writable properties, getter-only properties, Proxy traps returning false, frozen objects, or primitive throws), or if the property assignment silently discards the value (as occurs with a discarding setter where read-back fails), `chargeCustomer` wraps it in `new Error('gateway call failed', { cause: err })`, sets `wrapped.idempotencyKey = idempotencyKey`, and throws `wrapped`. Non-timeout errors, such as card declines (`CardDeclinedError`), fail immediately without retry to protect merchant risk standing. To prevent configuration mistakes from triggering false customer payment failures, `renewDue` sanitizes options and validates them upfront before any subscription charge is dispatched.

## Problem Statement & Impact
- **Problem**: When `GatewayClient.charge` ([src/gateway.js#L17-L28](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L17-L28)) encounters a transport timeout (`ETIMEDOUT`), it raises `GatewayTimeoutError` ([src/errors.js#L6-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/errors.js#L6-L8)). Currently, `chargeCustomer` performs zero retries, propagating the error directly to the caller. Because `GatewayClient.charge` defaults `idempotencyKey` to `randomUUID()` per call ([src/gateway.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L17)), any caller-side retry that invokes `chargeCustomer` anew generates a new key, creating duplicate charges if the gateway previously executed the transaction ([docs/gateway.md#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L14-L19)).
- **Customer Impact**: Shoppers experience aborted checkouts during peak hours and are forced to re-attempt checkout manually, causing customer frustration and cart abandonment.
- **System Impact**: Background renewals in `renewDue` ([src/renewals.js#L13-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L13-L19)) fail unnecessarily on transient blips, moving healthy subscriptions into dunning states. Furthermore, invalid configuration passed to `renewDue` must fail fast upfront rather than reporting phantom payment failures for every due subscriber.
- **Financial & Risk Hazard**: Uncoordinated retries without idempotency key reuse create severe duplicate charge exposure. Conversely, retrying card declines violates gateway rules and escalates merchant risk scores ([docs/gateway.md#L21-L23](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L21-L23)).

## Solution & Scope
### In Scope
1. **Automated Bounded Retries**: Update `chargeCustomer` in `src/billing.js` to retry up to 3 times upon catching `GatewayTimeoutError` (maximum 4 attempts total: 1 initial attempt + up to 3 retries).
2. **Idempotency Key Lifecycle & Structural Assign-and-Readback Error Handling**:
   - `chargeCustomer` accepts an optional `options.idempotencyKey`. If omitted, it generates a single `randomUUID()` prior to Attempt 1 and reuses it across all retries.
   - If any error occurs after at least one transport call is dispatched:
     - If `err !== null && typeof err === 'object'`, `chargeCustomer` attempts `err.idempotencyKey = idempotencyKey` inside a `try/catch`.
     - It rethrows `err` directly ONLY if `err.idempotencyKey === idempotencyKey` reads back true without throwing.
     - Otherwise (primitive error, non-writable property, getter-only property, Proxy trap failure, throwing getter, discarding setter, or frozen object), `chargeCustomer` wraps it in `new Error('gateway call failed', { cause: err })`, sets `wrapped.idempotencyKey = idempotencyKey`, and throws `wrapped`. (Rejection contract change: wrapped error has `name === 'Error'` and `code === undefined`; callers inspect `err.cause` for original error, identity, code, and properties. In `renewDue`, this records `error: 'Error'` and logs `renewal <id> failed: Error`).
   - Positional argument validation errors (`amountCents`) and option validation errors reject prior to any transport call and do not attach an idempotency key.
3. **Deterministic Renewal Idempotency, Upfront Option Validation & Key Stripping**:
   - Update `renewDue` in `src/renewals.js` to accept `options = {}` as its 5th parameter (`renewDue(gateway, subscriptions, now = Date.now(), log = () => {}, options = {})`).
   - `renewDue` strips caller-supplied `idempotencyKey` (`const { idempotencyKey: _ignored, ...sanitizedOptions } = options`) and validates `sanitizedOptions` upfront via exported pure helper `validateOptions(sanitizedOptions)`. If invalid, `renewDue` rejects immediately with `RangeError` or `TypeError`, dispatches 0 transport calls, and leaves `currentPeriodEnd` unchanged. Passing `{ idempotencyKey: '' }` to `renewDue` does not reject because renewal keys are period-deterministic.
   - For due subscriptions, it generates a stable, period-deterministic key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``) and forwards `{ ...sanitizedOptions, onRetry, idempotencyKey }` to `chargeCustomer`.
4. **Exponential Backoff with Full Jitter and Clamping**:
   - Apply bounded exponential backoff between retries: base 100ms, multiplier 2, max cap 1000ms.
   - Delay for retry $k \in \{1, 2, 3\}$: $D_k = \min(1000, 100 \times 2^{k-1})$ ($D_1 = 100$, $D_2 = 200$, $D_3 = 400$). The applied delay is strictly clamped: let `r = randomFn()`. If `typeof r !== 'number' || !Number.isFinite(r)`, delay is $D_k$. Otherwise, delay is `Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`.
   - Provide injectable `sleepFn` and `randomFn` hooks in `options` for zero-sleep unit tests.
5. **Selective Retry Logic & Strict Validation**:
   - Retry ONLY on `GatewayTimeoutError`. Fail fast immediately on `CardDeclinedError`, `GatewayError` (HTTP status $\ge 400$), and non-timeout transport errors (e.g. `ECONNRESET`).
   - Validate positional `amountCents` in `chargeCustomer`: MUST be a positive integer (`Number.isInteger(amountCents) && amountCents > 0`), rejecting `0`, `-100`, and fractional `1.5` with `RangeError`.
   - Validate options via pure exported `validateOptions(options = {})`: `options.maxRetries` must be an integer between 0 and 3; `options.idempotencyKey` must be a non-empty string; and `options.sleepFn`, `options.randomFn`, and `options.onRetry` (if provided) must be functions. Return rejected promises on failure with 0 transport calls.
6. **Robust Observability Hooks**:
   - In `chargeCustomer`: provide an injectable `options.onRetry({ attempt, error, idempotencyKey, delayMs })` callback fired synchronously before each retry. The invocation of `onRetry`, property access `res.then`, type checking, and registration `res.then(undefined, () => {})` MUST all execute within a protective `try/catch` to ensure synchronous throws (from function execution, throwing `then` getters, or throwing `then` methods) and asynchronous promise rejections are swallowed.
   - In `renewDue`: default `options.onRetry` to call `log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)` when omitted, providing immediate out-of-the-box telemetry while allowing caller override.
7. **Test Harness & Test Suite Extensions**:
   - Update `test/fake-transport.js` to record each thrown error or primitive in an exported `thrown` array (co-located with `calls`), and support `'server_error'` (HTTP 500), `'network_error'` (`ECONNRESET`), `'raw_throw'` (primitive `'boom'`), `'frozen_throw'` (`Object.freeze(...)`), `'readonly_key_throw'` (`Object.defineProperty(new Error('ro'), 'idempotencyKey', { value: 'old', writable: false })`), and `'discarding_setter_throw'` (`Object.defineProperty(new Error('ds'), 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })`).
   - Add unit tests in `test/billing.test.js` and `test/renewals.test.js` covering retries, key reuse, parameter validation (including fractional `1.5`), upfront renewal validation, caller key stripping in renewals, cross-run period-deterministic renewal key proof with an 8-timeout script (Test 24), fast failure, deterministic exponential backoff at step 3 ($k=3$) with full jitter, hook resilience (including throwing getters on `then` and throwing `then` methods), error wrapping with cause identity asserted via `fakeTrans.thrown[0]`, `err.code === undefined`, discarding setter wrapping (Test 10b), thenable rejection safety, and renewal key overrides.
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
  - *The system* sanitizes and validates options upfront, retries transient timeouts automatically, and uses period-deterministic idempotency keys,
  - *So that* subscriptions renew on schedule, same-day runs within 24 hours cannot double-bill if a timeout occurred post-execution, and invalid caller options never register as customer payment failures.

## Success Metrics
- **North Star Metric (Business Goal)**: Purchase completion rate across peak hours (Target: $\ge 99.5\%$ completion of valid payment requests; monitored externally).
- **Guardrail Metrics**:
  - Duplicate charges: ZERO duplicate charges within any single `chargeCustomer` invocation lifecycle, and ZERO duplicate charges across same-period renewal runs that start within the gateway's 24-hour dedup window of the first attempt.
  - Decline retry violations: EXACTLY ZERO retry attempts on `CardDeclinedError` (0% regression on merchant risk standing).
  - Renewal failure classification: EXACTLY ZERO configuration validation errors reported as subscription payment failures.
  - Test suite reliability: 100% test pass rate (`npm test` exits 0), zero wall-clock timer dependencies, suite execution advisory < 500ms.

## Risks & Mitigations
- **Risk: Duplicate Charges on Retries (Single Invocation)**:
  - *Severity*: Critical.
  - *Mitigation*: Single `idempotencyKey` preserved across all 4 attempts; `idempotencyKey` attached to every error thrown after $\ge 1$ transport call.
- **Risk: Multi-Day Renewal Double-Billing Beyond 24 Hours (Residual Risk)**:
  - *Severity*: High.
  - *Mitigation*: Same-period renewal runs starting within 24 hours are deduplicated by `renewal:${sub.id}:${sub.currentPeriodEnd}`. If a Day 1 run times out after server-side charge creation and Day 2 runs $>24\text{ hours}$ later, the gateway treats the key as new. This residual risk is unchanged from existing behavior (which generates a new UUID on every attempt). Eliminating it requires adding charge query endpoints (`GET /v2/charges/:id`) to `GatewayClient`, which is documented as a residual risk for future roadmap.
- **Risk: Spurious Subscription Dunning from Bad Configuration**:
  - *Severity*: High.
  - *Mitigation*: `renewDue` executes `validateOptions(sanitizedOptions)` upfront prior to the subscription loop, failing fast and leaving subscription state untouched.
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
  - *Mitigation*: Property access `res.then` (including throwing getters), type checks, method calls (including throwing `then` functions), and asynchronous rejections are completely wrapped in `try/catch` and guarded by `.then(undefined, () => {})`, preventing crashes from synchronous throws or unhandled rejections.
- **Risk: Non-Writable, Getter-Only, Proxy, Discarding Setter, or Non-Extensible Error Assignment Fails or Throws TypeError**:
  - *Severity*: Moderate.
  - *Mitigation*: Property assignment executes in `try/catch` and is verified by read-back `err.idempotencyKey === idempotencyKey`. Any failure (thrown assignment, thrown read, non-matching read-back, primitive error, discarding setter, or frozen object) triggers safe wrapping in `new Error('gateway call failed', { cause: err })`. Proven by primitive string, frozen object, non-writable property, and discarding setter tests asserting exact cause identity via `fakeTrans.thrown[0]`. Under strict mode, getter-only properties and Proxy `set` traps that return false take the identical assignment-throws branch verified by the non-writable test (Test 10), while discarding setters are verified by Test 10b.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: The card gateway deduplicates transactions on `Idempotency-Key` headers for 24 hours as stated in `docs/gateway.md:14-19`. (Tracked under `## Unverified Claims`).
- **Assumption 2**: Transport timeout duration $T_{\text{transport\_timeout}}$ is managed by the underlying transport client (e.g. 2000ms–5000ms) and is outside repository control. (Tracked under `## Unverified Claims`).
- **Chief Architect Ruling R1 (Binding)**: Accept `docs/gateway.md` lines 14-19 as the gateway contract baseline for this change; a live sandbox run is not a merge gate and no seat owns one. Before merge, the only required proof is in-repo and checkable by `npm test`: `chargeCustomer` issues at most `maxRetries + 1` calls (default 4) and every call carries the same `idempotencyKey` (caller-supplied via `options.idempotencyKey`, otherwise one `node:crypto.randomUUID()` created before the first attempt), asserted by the timeout-retry and caller-key tests in `test/billing.test.js`; a `fakeTransport` script that pretends to dedupe MUST NOT be cited as proof the real gateway dedupes, and the 24-hour dedup stays listed under Unverified Claims with no new sandbox work added.
- **Chief Architect Ruling R6-1 (Binding)**: Under `'use strict'`, `Object.isExtensible` stays true while assigning `idempotencyKey` still throws `TypeError` for a non-writable property, a getter-only property, or a Proxy `set` trap that returns false, and a discarding setter leaves the key unset, so the caller loses the transport error and the key. FR-2, ADR-001 Decision 2, and Risks must assign inside `try/catch` and rethrow `err` only when the read-back equals the key; every other outcome throws `new Error('gateway call failed', { cause: err })` with the key set, proven by a `readonly_key_throw` test (wrapper, cause identity, key) and named in Law 7, Checklist 8, Checklist 10, and ADR-001 Consequences.
- **Chief Architect Ruling R6-2 (Binding)**: FR-5 requires the read of `res.then`, including a getter that throws, to sit inside the same `try/catch` as the `onRetry` call. Test 20 must also run `onRetry: () => ({ get then() { throw new Error('bad getter'); } })` against `['timeout', 'ok']`, assert a resolved charge and exactly 2 transport calls, and stay mapped to FR-5.
- **Chief Architect Ruling R6-3 (Binding)**: `validateOptions(options)` checks only `maxRetries`, `idempotencyKey`, `sleepFn`, `randomFn`, and `onRetry`, and `chargeCustomer` keeps the positive-integer check on the positional `amountCents` argument. In `renewDue`, omit `options.idempotencyKey` before `validateOptions`, and Test 23 asserts that `{ idempotencyKey: '' }` resolves and that every call sends `renewal:${sub.id}:${sub.currentPeriodEnd}`.
- **Chief Architect Ruling R7-1 (Binding)**: Constitution Law 5 (Fixed Means Tested) and binding Ruling R6-1 require the frozen and non-writable tests to prove cause identity, but Tests 9 and 10 only check `cause.message` and `cause.code`, so a wrapper around a copied error still passes. `fakeTransport` must record each thrown value, and Tests 8, 9, and 10 must `assert.equal(err.cause, fakeTrans.thrown[0])` (`node:assert/strict` uses `Object.is`).
- **Chief Architect Ruling R7-2 (Binding)**: Measured `src/gateway.js` line 17 (`async charge({ customerId, amountCents, idempotencyKey = randomUUID() }) {`) via `grep -n randomUUID src/gateway.js`. 03 Documentation §4 requires Problem Statement and ADR-001 Context to cite `src/gateway.js:17` and the charge span to cover lines 17-28.
- **Chief Architect Ruling R8-1 (Binding)**: Adopt Chief Engineer Objection 1. Add `'discarding_setter_throw'` fixture to `fakeTransport` and add Test 10b (`preserves error cause identity and attaches idempotencyKey when transport throws error whose idempotencyKey setter discards writes`), verifying cause identity via `assert.equal(err.cause, fakeTrans.thrown[0])`, wrapper message `'gateway call failed'`, `code === undefined`, key equal to the transport header, and exactly 1 transport call. Add FR-2 Given/When/Then and Traceability Matrix mapping, and document getter-only and Proxy `set` trap failures as taking the identical assignment-throws path as Test 10.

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
- **Active Test Verification**: `npm test` runs 4 tests, 4 passing in ~44ms on Node.js v26.10.0.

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

### FR-2: Consistent Idempotency Key Preservation & Structural Assign-and-Readback Error Handling
- **Specification**: `chargeCustomer` MUST adopt `options.idempotencyKey` if provided, or generate a cryptographically strong UUID (`node:crypto.randomUUID()`) prior to Attempt 1. It MUST pass this exact key to every retry attempt for that invocation.
- If `chargeCustomer` throws any error after at least one transport call has been dispatched:
  - If `err !== null && typeof err === 'object'`, it MUST execute `try { err.idempotencyKey = idempotencyKey; } catch {}`.
  - If after this attempt `err !== null && typeof err === 'object'` and `err.idempotencyKey === idempotencyKey` reads back true without throwing, it MUST rethrow `err`.
  - Otherwise (if `err` is primitive/null, if assignment threw, if reading `err.idempotencyKey` threw, or if `err.idempotencyKey !== idempotencyKey` due to a discarding setter), it MUST wrap the error in `new Error('gateway call failed', { cause: err })`, set `wrapped.idempotencyKey = idempotencyKey`, and throw `wrapped`. (Rejection contract change: wrapped error has `name === 'Error'` and `code === undefined`; callers inspect `err.cause` for original error, identity, code, and properties. In `renewDue`, this records `error: 'Error'` and logs `renewal <id> failed: Error`).
- `chargeCustomer` MUST NOT attach `idempotencyKey` to argument validation rejections that occur prior to any transport call.
- **Acceptance Criteria**:
  - *Given* a charge request that times out twice before succeeding on Retry 2,
  - *When* examining the transport calls recorded by `fakeTransport`,
  - *Then* `calls[0].headers['Idempotency-Key']`, `calls[1].headers['Idempotency-Key']`, and `calls[2].headers['Idempotency-Key']` MUST all be strictly equal.
  - *Given* a charge request where transport throws a primitive error (e.g. string `'boom'`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `cause` is strictly identical to the thrown primitive (`Object.is(err.cause, fakeTrans.thrown[0])`), and whose `idempotencyKey` matches the key sent in transport headers.
  - *Given* a charge request where transport throws a non-extensible frozen error object (`Object.freeze(Object.assign(new Error('frozen error'), { code: 'EFROZEN' }))`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `code` is `undefined`, whose `cause` is strictly identical to the thrown frozen error object (`Object.is(err.cause, fakeTrans.thrown[0])`), preserving `err.cause.code === 'EFROZEN'`, and whose `idempotencyKey` matches the key sent in transport headers.
  - *Given* a charge request where transport throws an error with a non-writable `idempotencyKey` property (`Object.defineProperty(new Error('ro'), 'idempotencyKey', { value: 'old', writable: false })`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `code` is `undefined`, whose `cause` is strictly identical to the thrown non-writable error object (`Object.is(err.cause, fakeTrans.thrown[0])`), preserving `err.cause.message === 'ro'`, and whose `idempotencyKey` matches the key sent in transport headers.
  - *Given* a charge request where transport throws an error with a discarding `idempotencyKey` setter (`Object.defineProperty(new Error('ds'), 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })`),
  - *When* caught by the caller,
  - *Then* the caught error MUST be an `Error` whose `message` is `'gateway call failed'`, whose `code` is `undefined`, whose `cause` is strictly identical to the thrown discarding-setter error object (`Object.is(err.cause, fakeTrans.thrown[0])`), preserving `err.cause.message === 'ds'`, and whose `idempotencyKey` matches the key sent in transport headers.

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

### FR-4: Parameter Validation & Pure Option Validator
- **Specification**: `src/billing.js` MUST validate positional `amountCents` and export a pure helper `validateOptions(options = {})`.
  - `amountCents`: MUST be a positive integer (`Number.isInteger(amountCents) && amountCents > 0`). If invalid (e.g. `0`, `-100`, or non-integer / fractional `1.5`), `chargeCustomer` MUST reject with `RangeError('amountCents must be a positive integer')` and make 0 transport calls.
  - `options.maxRetries`: if defined, MUST be an integer between 0 and 3 inclusive. If invalid, `validateOptions` MUST throw `RangeError('maxRetries must be an integer between 0 and 3')`.
  - `options.idempotencyKey`: if defined, MUST be a non-empty string. If invalid, `validateOptions` MUST throw `TypeError('idempotencyKey must be a non-empty string')`.
  - `options.sleepFn`: if defined, MUST be a function (`typeof options.sleepFn === 'function'`). If invalid, `validateOptions` MUST throw `TypeError('sleepFn must be a function')`.
  - `options.randomFn`: if defined, MUST be a function (`typeof options.randomFn === 'function'`). If invalid, `validateOptions` MUST throw `TypeError('randomFn must be a function')`.
  - `options.onRetry`: if defined, MUST be a function (`typeof options.onRetry === 'function'`). If invalid, `validateOptions` MUST throw `TypeError('onRetry must be a function')`.
- **Acceptance Criteria**:
  - *Given* `amountCents` of `0`, `-100`, or fractional `1.5`,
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

### FR-5: Exponential Backoff with Full Jitter, Clamping & Protected `onRetry`
- **Specification**: Between retry attempts, `chargeCustomer` MUST calculate delay using exponential backoff with full jitter and clamping:
  - Base delay: `baseDelayMs = 100` ms, multiplier: `2`, max cap: `maxDelayMs = 1000` ms.
  - For retry $k \in \{1, 2, 3\}$: $D_k = \min(1000, 100 \times 2^{k-1})$. Specifically: $D_1 = 100$, $D_2 = 200$, $D_3 = 400$.
  - Let `r = randomFn()`. If `typeof r !== 'number' || !Number.isFinite(r)`, delay is $D_k$.
  - Otherwise, delay is clamped: `delayMs = Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`.
  - Before sleeping, `chargeCustomer` invokes `options.onRetry({ attempt, error, idempotencyKey, delayMs })` if provided (where `attempt` is 1, 2, or 3).
  - The invocation of `options.onRetry`, reading `res.then`, checking `typeof res.then === 'function'`, and invoking `res.then(undefined, () => {})` MUST all occur within the same `try/catch` block. Any synchronous throw during function execution, property access (including throwing getters on `then`), or method invocation MUST be caught and swallowed. Asynchronous promise rejections are swallowed via the attached `.then(undefined, () => {})`.
  - Delay execution MUST be performed via `await options.sleepFn(delayMs)`. In production, `sleepFn` defaults to `(ms) => new Promise(res => setTimeout(res, ms))` and `randomFn` defaults to `Math.random`.
- **Acceptance Criteria**:
  - *Given* a test providing spy `sleepFn` and deterministic `randomFn = () => 0.5`,
  - *When* 3 timeouts occur before success on Retry 3 (Attempt 4),
  - *Then* `sleepFn` MUST receive delays `[50, 100, 200]`, and `chargeCustomer` resolves with 4 transport calls.
  - *Given* a test providing `randomFn = () => 5` or `() => NaN`,
  - *When* 3 timeouts occur before success on Retry 3 (Attempt 4),
  - *Then* `sleepFn` MUST receive clamped delays `[100, 200, 400]`, and `chargeCustomer` resolves with 4 transport calls.
  - *Given* a test providing `randomFn = () => 0` or `() => -1`,
  - *When* 3 timeouts occur before success on Retry 3 (Attempt 4),
  - *Then* `sleepFn` MUST receive clamped delays `[0, 0, 0]`, and `chargeCustomer` resolves with 4 transport calls.
  - *Given* an `onRetry` callback that returns an object whose `then` method throws synchronously (`{ then() { throw new Error('bad then'); } }`),
  - *When* a timeout occurs followed by success,
  - *Then* `chargeCustomer` MUST swallow the exception, continue the retry sequence, make 2 transport calls, and resolve successfully.
  - *Given* an `onRetry` callback that returns an object whose `then` property getter throws synchronously (`{ get then() { throw new Error('bad getter'); } }`),
  - *When* a timeout occurs followed by success,
  - *Then* `chargeCustomer` MUST swallow the exception, continue the retry sequence, make 2 transport calls, and resolve successfully.
  - *Given* an `onRetry` callback that returns a custom thenable `{ then(onFulfilled, onRejected) { ... } }`,
  - *When* a timeout occurs followed by success,
  - *Then* `onRejected` MUST be passed a function, no unhandled rejection occurs, and `chargeCustomer` resolves with 2 transport calls.

### FR-6: Deterministic Subscription Renewal Idempotency, Upfront Validation & Key Stripping
- **Specification**: `renewDue` in `src/renewals.js` MUST accept `options = {}` as its 5th parameter: `renewDue(gateway, subscriptions, now = Date.now(), log = () => {}, options = {})`.
- Because the period-deterministic key is the sole authoritative key for renewal charges (Constitution Law 1), `renewDue` MUST omit/strip any caller-supplied `options.idempotencyKey` before executing `validateOptions` (`const { idempotencyKey: _ignored, ...sanitizedOptions } = options; validateOptions(sanitizedOptions);`).
- `renewDue` MUST invoke `validateOptions(sanitizedOptions)` once before iterating over subscriptions. If options are invalid, `renewDue` MUST reject immediately with the corresponding `RangeError` or `TypeError`, execute exactly 0 transport calls, and leave `currentPeriodEnd` unchanged for all subscriptions. Passing `{ idempotencyKey: '' }` to `renewDue` MUST NOT reject.
- For each due subscription, it MUST construct a deterministic idempotency key: `` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``.
- If `sanitizedOptions.onRetry` is not provided, `renewDue` MUST default `onRetry` to `({ attempt, error }) => log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)`.
- `renewDue` MUST forward `{ ...sanitizedOptions, onRetry, idempotencyKey }` to `chargeCustomer`, ensuring the deterministic renewal key is authoritative.
- **Acceptance Criteria**:
  - *Given* a list of due subscriptions and invalid options (e.g. `{ maxRetries: 4 }` or `{ onRetry: 'invalid' }`),
  - *When* `renewDue` is called,
  - *Then* it MUST return a rejected Promise with `RangeError` or `TypeError`, `fakeTransport.calls.length` MUST be `0`, and no subscription's `currentPeriodEnd` may be modified.
  - *Given* a caller invoking `renewDue` with `options = { idempotencyKey: '', sleepFn: async () => {} }`,
  - *When* `renewDue` executes,
  - *Then* it MUST resolve successfully (`ok: true`), and transport calls MUST record the deterministic key `renewal:${sub.id}:${sub.currentPeriodEnd}` without rejecting on the empty caller key string.
  - *Given* a subscription renewal that times out across all 4 attempts (Attempt 1 + 3 retries),
  - *When* `renewDue` is executed again for the same subscription period against an 8-timeout transport script,
  - *Then* `fakeTransport.calls.length` MUST be `8`, `sub.currentPeriodEnd` MUST remain unchanged at its pre-charge value, and every call across both runs MUST carry the identical concrete header `renewal:${sub.id}:${sub.currentPeriodEnd}` matching the pre-charge period, strictly ignoring any caller-supplied `idempotencyKey`.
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
- **Constitution Law 1 (Single Source of Truth)**: The idempotency key passed to or generated by `chargeCustomer` (and the deterministic renewal key in `renewDue`) is the authoritative single source of truth for transaction identity across retries and same-period renewal runs within the 24-hour dedup window. Caller keys passed to `renewDue` are stripped before validation so that the period key remains the sole authoritative key.
- **Constitution Law 2 (Guards Wrap Outcomes, Not Entry Points)**: Retries fail closed. If the gateway does not return HTTP 201 within `maxRetries`, execution terminates and rejects with `GatewayTimeoutError`. In `renewDue`, invalid options fail closed immediately upfront, preventing spurious payment failure records.
- **Constitution Law 3 (Structural Solutions Over Symptom Patching)**: Solves the double-billing class of defect structurally by binding the idempotency key to the charge context. Solves the strict-mode property attachment failure modes structurally by assigning inside `try/catch`, verifying via read-back `err.idempotencyKey === idempotencyKey`, and wrapping in `new Error('gateway call failed', { cause: err })` if assignment throws, reading throws, or read-back fails.
- **Constitution Law 4 (Verifiable & Observable Telemetry)**: The `onRetry` hook emits runtime-verified event data (`attempt`, `error`, `idempotencyKey`, `delayMs`) matching actual execution. Property attachment structural read-back prevents spurious `TypeError` emissions. Telemetry accurately distinguishes configuration errors from customer payment failures. For wrapped non-standard errors, `renewDue` accurately records `error: 'Error'` and logs `renewal <id> failed: Error`, matching the runtime wrapper.
- **Constitution Law 5 (Fixed Means Tested)**: Every requirement, branch, and edge case (including primitive error wrapping, non-extensible frozen objects, non-writable properties, discarding setters, cause identity preservation, throwing getters on `then`, throwing `then` methods, fractional currency rejection, third exponential backoff step, and 8-timeout cross-run key proofs) is backed by an automated regression test running in `npm test`. Under strict mode, getter-only properties and Proxy `set` traps that return false take the identical assignment-throws execution branch verified by Test 10, while discarding setters are verified by Test 10b.
- **Constitution Law 7 (Contracts Are Versioned and Backward Compatible)**: Additive options parameter preserves backward compatibility for existing callers of `chargeCustomer` (3 arguments) and `renewDue` (2 to 4 arguments).
  - *Rejection Contract Modification for Non-Writable, Getter-Only, Proxy, Discarding, Frozen & Primitive Errors*: In baseline, non-timeout errors passed through verbatim. Under FR-2, to safely guarantee that `idempotencyKey` is attached without triggering a runtime `TypeError` or losing the key, non-writable properties, getter-only properties, Proxy trap rejections, discarding setters, frozen objects, and primitive errors are wrapped in `new Error('gateway call failed', { cause: err })`. Callers inspecting `err.code` or performing identity checks (`err === 'boom'`) on non-standard throws MUST now inspect `err.cause`. Standard extensible errors (`GatewayTimeoutError`, `CardDeclinedError`, `GatewayError`, standard extensible `Error` objects) retain their types, names, codes, and properties directly.

## Engineering Standards Compliance
- **00-manifest.md**: Complies with modularity, single source of truth, and referral rules.
- **01-architecture.md §1 & §2**: Respects Vertical Slice boundaries. `src/billing.js` orchestrates domain logic using `GatewayClient` public API without accessing transport internals.
- **02-coding-practices.md §1 (SOLID)**:
  - *SRP (1.1)*: `chargeCustomer` handles payment execution with bounded retry and backoff policy; `validateOptions` handles pure option validation; positional `amountCents` is validated directly by `chargeCustomer`.
  - *OCP (1.2)*: Extensible via `options` without modifying core logic.
  - *DIP (1.5)*: Depends on `GatewayClient` abstraction.
- **02-coding-practices.md §2 (Functional Core / Imperative Shell)**: Input validation (`validateOptions`), delay clamping, and backoff calculations are pure; I/O is isolated to the gateway client and injected `sleepFn`.
- **02-coding-practices.md §3 (File Size Limits)**:
  - `src/billing.js`: expands to ~85 lines (limit 250).
  - `src/renewals.js`: expands to ~45 lines (limit 250).
  - `test/fake-transport.js`: expands to ~48 lines (limit 250).
  - `test/billing.test.js`: expands to ~245 lines (limit 250; cluster split ready if needed).
  - `test/renewals.test.js`: expands to ~95 lines (limit 250).
  - `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`: ~105 lines (limit 150).
- **02-coding-practices.md §4 (Naming Conventions)**: Standard `camelCase` for variables, `UPPER_SNAKE_CASE` for constants (`DEFAULT_MAX_RETRIES`, `BASE_DELAY_MS`).
- **02-coding-practices.md §5 (Error Handling)**: Typed error instance checking at trust boundaries; asynchronous rejections for validation failures; `err.idempotencyKey` attached safely and structurally to all post-transport errors.
- **02-coding-practices.md §6 (Testing Expectations)**: Deterministic, fast unit tests colocated in `test/`, with zero real wall-clock sleeps.
- **03-documentation.md §1 & §4**: S-03 §4 compliant ADR filed in `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md` under 150 lines.

## Standards & Compliance (12-Point Checklist Audit)
1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Atomic git modification isolated to `src/billing.js`, `src/renewals.js`, `test/`, `package.json`, and `docs/adrs/`. Reversible via single git revert.
2. **Secure Development (OWASP Top 10, NIST SSDF SP 800-218)**: Strict input validation on `amountCents` in `chargeCustomer` (positive integer check covering `0`, `-100`, and `1.5`), and on `maxRetries`, `idempotencyKey`, and function hooks (`sleepFn`, `randomFn`, `onRetry`) in `validateOptions`. Cryptographically strong UUIDs (`node:crypto.randomUUID()`).
3. **Software Supply Chain (SLSA, SBOM, NIST SSDF)**: 0 third-party npm dependencies. Node built-ins only (`node:crypto`, `node:test`, `node:assert/strict`). Standard library dependencies only; `package.json` requires no new dependencies.
4. **Testing & Release Engineering (ISO/IEC 25010)**: Red-first regression coverage. Injected hooks guarantee 100% deterministic test execution with no flaky timers. Thenable property access getters, thenable method invocations, non-writable properties, discarding setters, frozen objects, exact cause identity (asserted via `fakeTrans.thrown[0]`), third-step exponential backoff ($k=3$), fractional currency rejections, and cross-run renewal key consistency across an 8-timeout script proven by dedicated unit tests. Under strict mode, getter-only properties and Proxy `set` traps that return false share the assignment-throws execution path exercised by Test 10, while discarding setters are verified by Test 10b.
5. **Data Privacy & Governance (GDPR, CCPA, ISO/IEC 27701)**: Only opaque IDs (`customerId`, `sub.id`) and amounts processed. No PII or payment card credentials handled.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 42010, RFC 2119)**: ADR-001 created in `docs/adrs/`. Exact RFC 2119 keywords and Given/When/Then criteria.
7. **Reliability & Operability (Google SRE)**: Bounded retries (3 retries max); clamped exponential backoff with full jitter; idempotency key preservation across retries; universal structural error attachment; resilient `onRetry` handling (catching synchronous errors including thenable getter access/invocation and attaching `.then(undefined, () => {})` to thenables). Wrapped non-standard error names emit accurate `name: 'Error'` telemetry in `renewDue` logs and records.
8. **Progressive Delivery & Migration Safety**: Fully backward compatible for all standard error cases. Note on non-writable, getter-only, proxy, discarding, frozen, and primitive error contract change: callers checking `err.code` or checking identity on non-standard errors must inspect `err.cause`. Deployable without database migration or downtime. Per-call kill switch (`maxRetries: 0`) available.
9. **Accessibility & Internationalization**: `N/A: Headless backend library with no end-user presentation layer.`
10. **API & Contract Integrity (SemVer, RFC 9457)**: Additive options signature maintains full backward compatibility for `chargeCustomer` (3 arguments) and `renewDue` (2 to 4 arguments). Wrapped non-extensible/non-writable error contract documented with `err.cause`. Internal package version bumped to `1.5.0`.
11. **Performance & Cost**: Bounded CPU and memory footprint. Negligible overhead (< 700ms max backoff delay envelope).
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
   - *Verifying Check Before Merge*: Verify backward compatibility of function signatures, verify upfront option rejection in `renewDue`, and verify structural `err.idempotencyKey` attachment on all post-transport errors.
4. **Claim 4: Gateway Response to Repeated Key Following a Non-Timeout Failure (Decline / 5xx)**
   - *Source*: `docs/gateway.md:16-18` only specifies that a repeated key "returns the original charge instead of creating a new one"; it does not specify whether repeating a key that previously received a 402 CardDeclinedError or 5xx GatewayError returns the original error or attempts a new charge.
   - *Risk*: If the gateway replays a 402 CardDeclinedError for 24 hours on identical keys, a same-day renewal re-attempt after a customer fixes their card will fail.
   - *Verifying Check Before Merge*: Under Constitution Law 2, this behavior fails closed safely (resulting in a delayed renewal, never a duplicate charge). Unit test verifies identical key is generated.

## Architecture Decision Record

### ADR-001: Idempotency Key Retention Across Retries and Renewal Runs
- **File**: `docs/adrs/ADR-001-idempotency-key-retention-and-caller-propagation.md`
- **Status**: Accepted
- **Context**: In `src/gateway.js:17`, `GatewayClient.charge` assigns `idempotencyKey = randomUUID()` by default. When `chargeCustomer` retries on `GatewayTimeoutError` without passing `idempotencyKey`, `GatewayClient` generates a new UUID per call. If the gateway processed the charge before timing out, retrying with new UUIDs produces duplicate customer debits. Similarly, recurring renewal runs in `renewDue` would create duplicate charges if a previous run timed out after server-side processing and was retried with a new key.
- **Decision**:
  1. `chargeCustomer` accepts `options.idempotencyKey`. If omitted, it generates a single UUID prior to Attempt 1 and reuses it across all retries.
  2. `chargeCustomer` structurally attaches `idempotencyKey` to every error thrown after at least one transport call has been dispatched: attempting assignment inside `try/catch` and rethrowing `err` only if `err.idempotencyKey === idempotencyKey` reads back true; otherwise wrapping in `new Error('gateway call failed', { cause: err })`.
  3. `renewDue` accepts `options = {}` as its 5th parameter, strips caller-supplied `idempotencyKey`, validates options upfront via pure exported `validateOptions(options)`, and constructs a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``).
  4. Exponential backoff with full jitter and clamping is applied between retries, with injectable `sleepFn` and `randomFn` hooks.
  5. The `onRetry` callback execution, property evaluation (`res.then`), and thenable rejection guarding execute inside a protective `try/catch` to ensure exceptions never interrupt the payment sequence.
- **Consequences**:
  - *Positive*: Guarantees zero duplicate charges within a single charge execution lifecycle and across renewal runs that start within the gateway's 24-hour deduplication window. Upfront validation prevents invalid options from recording false subscriber payment failures. Prevents thundering herd load spikes on congested gateways. Enables caller-side key reuse across all failure modes without crashing on non-writable, getter-only, proxy, discarding, frozen, or primitive errors.
  - *Trade-off*: `chargeCustomer` takes an internal dependency on `node:crypto.randomUUID` when caller key is omitted. Retrying a renewal $>24\text{ hours}$ after a timed-out attempt can still double-charge if the initial attempt succeeded server-side; this residual risk requires a charge lookup/reconciliation endpoint outside current scope.
  - *Rejection Contract Modification*: Callers inspecting `err.code` or checking identity on non-standard non-writable, getter-only, proxy, discarding, frozen, or primitive errors must inspect `err.cause` (where original code and error are preserved), as the wrapper error has `name: 'Error'` and `code: undefined`.
  - *Telemetry Precision Note*: Wrapped errors have `name === 'Error'`. For primitive, frozen, read-only property, or discarding-setter throws, `renewDue` records `{ ok: false, error: 'Error' }` and logs `renewal <id> failed: Error`. This telemetry output is strictly accurate per Constitution Law 4, though less specific than an unwrapped domain error name; callers or monitoring tools requiring underlying codes or causes inspect `err.cause`.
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
8. `test('preserves error cause identity and attaches idempotencyKey when transport throws primitive error')`:
   - Setup: `fakeTrans = fakeTransport(['raw_throw'])` (throws primitive string `'boom'`).
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `Error` whose `message` is `'gateway call failed'`.
     - `assert.equal(err.cause, fakeTrans.thrown[0])` (verifying exact identity via `Object.is`, with `err.cause === 'boom'`).
     - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 1`.
9. `test('preserves error cause identity, leaves wrapper code undefined, and attaches idempotencyKey when transport throws non-extensible frozen object')`:
   - Setup: `fakeTrans = fakeTransport(['frozen_throw'])` (throws `Object.freeze(Object.assign(new Error('frozen error'), { code: 'EFROZEN' }))`).
   - Action: `chargeCustomer(...)`.
   - Assertions:
     - Rejects with `Error` whose `message` is `'gateway call failed'`.
     - `err.code === undefined`.
     - `assert.equal(err.cause, fakeTrans.thrown[0])` (verifying exact identity with the thrown frozen error object, ensuring `err.cause.message === 'frozen error'` and `err.cause.code === 'EFROZEN'`).
     - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 1`.
10. `test('preserves error cause identity, leaves wrapper code undefined, and attaches idempotencyKey when transport throws error with non-writable idempotencyKey')`:
    - Setup: `fakeTrans = fakeTransport(['readonly_key_throw'])` (throws `Object.defineProperty(new Error('ro'), 'idempotencyKey', { value: 'old', writable: false })`).
    - Action: `chargeCustomer(...)`.
    - Assertions:
      - Rejects with `Error` whose `message` is `'gateway call failed'`.
      - `err.code === undefined`.
      - `assert.equal(err.cause, fakeTrans.thrown[0])` (verifying exact identity with the thrown non-writable error object, ensuring `err.cause.message === 'ro'`).
      - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
      - `fakeTrans.calls.length === 1`.
10b. `test('preserves error cause identity and attaches idempotencyKey when transport throws error whose idempotencyKey setter discards writes')`:
    - Setup: `fakeTrans = fakeTransport(['discarding_setter_throw'])` (throws `Object.defineProperty(new Error('ds'), 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })`).
    - Action: `chargeCustomer(...)`.
    - Assertions:
      - Rejects with `Error` whose `message` is `'gateway call failed'`.
      - `err.code === undefined`.
      - `assert.equal(err.cause, fakeTrans.thrown[0])` (verifying exact identity with the thrown discarding-setter error object, ensuring `err.cause.message === 'ds'`).
      - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
      - `fakeTrans.calls.length === 1`.
11. `test('honors caller-provided idempotency key in options')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(gateway, customer, 1000, { idempotencyKey: 'custom-key-999', sleepFn: async () => {} })`.
    - Assertions:
      - `fakeTrans.calls[0].headers['Idempotency-Key'] === 'custom-key-999'`.
      - `fakeTrans.calls[1].headers['Idempotency-Key'] === 'custom-key-999'`.
12. `test('rejects invalid amountCents (zero, negative, or fractional) with RangeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `0`, `-100`, and fractional `1.5`.
    - Assertions:
      - Rejects with `RangeError`.
      - `fakeTrans.calls.length === 0`.
      - Rejection error has no `idempotencyKey` attached.
13. `test('rejects invalid maxRetries with RangeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `-1`, `4`, `'2'`.
    - Assertions:
      - Rejects with `RangeError`.
      - `fakeTrans.calls.length === 0`.
14. `test('rejects invalid idempotencyKey with TypeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `''` and `123`.
    - Assertions:
      - Rejects with `TypeError`.
      - `fakeTrans.calls.length === 0`.
15. `test('rejects non-function hooks (sleepFn, randomFn, onRetry) with TypeError and 0 calls')`:
    - Setup: `fakeTrans = fakeTransport()`.
    - Action: Test with `sleepFn: 'notAFn'`, `randomFn: 123`, `onRetry: {}`.
    - Assertions:
      - Rejects with `TypeError`.
      - `fakeTrans.calls.length === 0`.
16. `test('kill switch: maxRetries 0 terminates on first timeout and attaches idempotencyKey')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(..., { maxRetries: 0 })`.
    - Assertions:
      - Rejects with `GatewayTimeoutError`.
      - `fakeTrans.calls.length === 1`.
      - Caught error has `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
17. `test('applies exponential backoff with full jitter and notifies onRetry across all 3 retries')`:
    - Setup 1: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 0.5`.
    - Action 1: Track `sleepFn` arguments and `onRetry` invocations.
    - Assertions 1:
      - Delays recorded: `[50, 100, 200]`.
      - `onRetry` invoked three times with `attempt: 1, delayMs: 50`, `attempt: 2, delayMs: 100`, then `attempt: 3, delayMs: 200`.
      - Resolves successfully with charge object; `fakeTrans.calls.length === 4`.
    - Setup 2: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 0`.
    - Action 2: `chargeCustomer(..., { sleepFn: spy, randomFn: () => 0 })`.
    - Assertions 2:
      - Delays recorded: `[0, 0, 0]`.
      - `fakeTrans.calls.length === 4`.
18. `test('clamps backoff delay when randomFn returns out-of-range or non-finite values across all 3 retries')`:
    - Setup 1: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])`. Injected `randomFn = () => 5`.
    - Action 1: `chargeCustomer(..., { sleepFn: spy, randomFn: () => 5 })`.
    - Assertions 1:
      - Delays recorded: `[100, 200, 400]`.
      - `fakeTrans.calls.length === 4`.
    - Setup 2: `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'ok'])`. Injected `randomFn = () => NaN`.
    - Action 2: `chargeCustomer(..., { sleepFn: spy, randomFn: () => NaN })`.
    - Assertions 2:
      - Delays recorded: `[100, 200, 400]`.
      - `fakeTrans.calls.length === 4`.
19. `test('swallows synchronous exception if onRetry throws and continues retry sequence')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `chargeCustomer(..., { onRetry: () => { throw new Error('telemetry crash'); }, sleepFn: async () => {} })`.
    - Assertions:
      - Resolves successfully with charge object.
      - `fakeTrans.calls.length === 2`.
20. `test('swallows synchronous exception if onRetry thenable property access or invocation throws')`:
    - Setup A: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action A: `await chargeCustomer(new GatewayClient(fakeTrans), { id: 'cus_1' }, 2000, { sleepFn: async () => {}, onRetry: () => ({ then() { throw new Error('bad then'); } }) })`.
    - Assertions A: Resolves successfully with charge object; `fakeTrans.calls.length === 2`.
    - Setup B: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action B: `await chargeCustomer(new GatewayClient(fakeTrans), { id: 'cus_1' }, 2000, { sleepFn: async () => {}, onRetry: () => ({ get then() { throw new Error('bad getter'); } }) })`.
    - Assertions B: Resolves successfully with charge object; `fakeTrans.calls.length === 2`.
21. `test('attaches rejection handler to thenable returned by onRetry to prevent unhandled promise rejections')`:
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
22. `test('swallows asynchronous rejection if onRetry returns rejecting promise without process unhandledRejection')`:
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
23. `test('renewDue rejects invalid options before any charge and leaves subscriptions untouched, but ignores caller idempotencyKey')`:
    - Setup:
      - `const MONTH = 30 * 24 * 3600 * 1000, NOW = Date.UTC(2026, 3, 1);`
      - `const subs = [{ id: 's1', customer: { id: 'c1' }, priceCents: 900, periodMs: MONTH, currentPeriodEnd: NOW - 1000 }];`
      - `let fakeTrans = fakeTransport(['ok']);`
    - Action & Assertions Part 1 (Validation failures):
      - `await assert.rejects(renewDue(new GatewayClient(fakeTrans), subs, NOW, undefined, { maxRetries: 4 }), RangeError);`
      - `await assert.rejects(renewDue(new GatewayClient(fakeTrans), subs, NOW, undefined, { onRetry: 'invalid' }), TypeError);`
      - `assert.equal(fakeTrans.calls.length, 0);`
      - `assert.equal(subs[0].currentPeriodEnd, NOW - 1000);`
    - Action & Assertions Part 2 (Caller idempotencyKey is ignored and does not reject):
      - Reset `fakeTrans = fakeTransport(['ok'])`.
      - `const res = await renewDue(new GatewayClient(fakeTrans), subs, NOW, undefined, { idempotencyKey: '', sleepFn: async () => {} });`
      - `assert.equal(res[0].ok, true);`
      - `assert.equal(fakeTrans.calls.length, 1);`
      - `assert.equal(fakeTrans.calls[0].headers['Idempotency-Key'], 'renewal:s1:' + (NOW - 1000));`
      - `assert.equal(subs[0].currentPeriodEnd, NOW - 1000 + MONTH);`
24. `test('renewDue sends deterministic idempotency key across runs within 24h dedup window and overrides caller key')`:
    - Setup:
      - `const MONTH = 30 * 24 * 3600 * 1000, NOW = Date.UTC(2026, 3, 1);`
      - `const initialPeriodEnd = NOW - 1000;`
      - `const sub = { id: 's1', customer: { id: 'c1' }, priceCents: 900, periodMs: MONTH, currentPeriodEnd: initialPeriodEnd };`
      - `const expectedKey = \`renewal:${sub.id}:${initialPeriodEnd}\`;`
      - `fakeTrans = fakeTransport(['timeout', 'timeout', 'timeout', 'timeout', 'timeout', 'timeout', 'timeout', 'timeout']);` (8 scripted timeouts across two runs of 4 attempts each).
    - Action:
      - Run 1: `const res1 = await renewDue(new GatewayClient(fakeTrans), [sub], NOW, undefined, { idempotencyKey: 'caller-override', sleepFn: async () => {} });`
      - Run 2: `const res2 = await renewDue(new GatewayClient(fakeTrans), [sub], NOW, undefined, { sleepFn: async () => {} });`
    - Assertions:
      - `res1[0].ok === false` and `res2[0].ok === false`.
      - `sub.currentPeriodEnd === initialPeriodEnd` (preserves pre-charge period end).
      - `fakeTrans.calls.length === 8`.
      - Every recorded call (`calls[0]` through `calls[7]`) carries `calls[i].headers['Idempotency-Key'] === expectedKey`.
      - Caller-supplied `idempotencyKey: 'caller-override'` is strictly stripped and ignored.
      - (Per Ruling R1, this tests in-repo key generation and retention across distinct runs, not external gateway behavior).
25. `test('renewDue transparently succeeds when charge experiences timeout retries')`:
    - Setup: `fakeTrans = fakeTransport(['timeout', 'ok'])`.
    - Action: `renewDue(gateway, [sub], now, undefined, { sleepFn: async () => {} })`.
    - Assertions:
      - Result `ok: true`.
      - `fakeTrans.calls.length === 2`.
26. `test('renewDue defaults onRetry to log retry attempts')`:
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
| **FR-1** | Retry up to 3 times on `GatewayTimeoutError` | `src/billing.js:40-75` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries` |
| **FR-2** | Reuse `Idempotency-Key`, structural attachment, cause identity preservation (`fakeTrans.thrown[0]`) & discarding setter protection | `src/billing.js:35-80` | `retries on timeout up to 3 times and succeeds`, `fails after exhausting 3 retries`, `honors caller-provided idempotency key`, `preserves error cause identity and attaches idempotencyKey when transport throws primitive error`, `preserves error cause identity, leaves wrapper code undefined, and attaches idempotencyKey when transport throws non-extensible frozen object`, `preserves error cause identity, leaves wrapper code undefined, and attaches idempotencyKey when transport throws error with non-writable idempotencyKey`, `preserves error cause identity and attaches idempotencyKey when transport throws error whose idempotencyKey setter discards writes`, `kill switch: maxRetries 0 terminates on first timeout...` |
| **FR-3** | Fast failure on declines, 5xx, transport errors | `src/billing.js:60-80` | `does not retry on card decline`, `does not retry on 500 server error`, `does not retry on non-timeout network error`, `attaches idempotencyKey when server error occurs...`, `stops retries immediately when card decline occurs...` |
| **FR-4** | Pure option validator & parameter validation (including fractional `1.5`) | `src/billing.js:12-32` | `rejects invalid amountCents (zero, negative, or fractional) with RangeError and 0 calls`, `rejects invalid maxRetries`, `rejects invalid idempotencyKey`, `rejects non-function hooks` |
| **FR-5** | Clamped backoff, jitter & resilient sync/async `onRetry` across all 3 retries ($k=3$) | `src/billing.js:45-68` | `applies exponential backoff with full jitter and notifies onRetry across all 3 retries`, `clamps backoff delay when randomFn returns out-of-range or non-finite values across all 3 retries`, `swallows synchronous exception if onRetry throws...`, `swallows synchronous exception if onRetry thenable property access or invocation throws`, `attaches rejection handler to thenable returned by onRetry to prevent unhandled promise rejections`, `swallows asynchronous rejection if onRetry returns rejecting promise without process unhandledRejection` |
| **FR-6** | Deterministic renewal idempotency, key stripping, upfront validation & 8-timeout cross-run key proof | `src/renewals.js:9-28` | `renewDue rejects invalid options before any charge and leaves subscriptions untouched, but ignores caller idempotencyKey`, `renewDue sends deterministic idempotency key across runs within 24h dedup window and overrides caller key`, `renewDue transparently succeeds when charge experiences timeout retries`, `renewDue defaults onRetry to log retry attempts` |

## Observability & Operability
- **Runtime Event Hook**:
  - `options.onRetry({ attempt, error, idempotencyKey, delayMs })`: fires synchronously before each retry attempt. Any synchronous exception thrown by `onRetry`, property access `res.then` (including throwing getters), or method invocation is swallowed, and returned thenables have `.then(undefined, () => {})` attached synchronously to eliminate unhandled promise rejections.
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
   - For recurring subscriptions, `renewDue` generates a period-deterministic idempotency key (`` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``), ensuring that in-run retries and same-day renewal re-runs starting within the gateway's 24-hour deduplication window cannot double-bill. Verified by Test 24 with an 8-timeout transport script asserting all 8 calls across two distinct runs share the exact concrete pre-charge period key.
   - If any failure occurs after at least one transport call, `chargeCustomer` structurally attaches `idempotencyKey` to the error object via assign-and-readback execution, wrapping non-writable, getter-only, proxy, discarding, frozen, or primitive errors in a standard `Error('gateway call failed', { cause })` with `err.code === undefined` to guarantee that the idempotency key and original failure reason are preserved without runtime `TypeError` exceptions.
2. **Upfront Option Validation, Key Stripping & Zero False Dunning**:
   - `renewDue` strips caller-supplied `idempotencyKey` and executes pure option validation (`validateOptions(sanitizedOptions)`) upfront before entering the renewal loop, failing fast and leaving subscription state untouched if options are misconfigured. Passing `{ idempotencyKey: '' }` to `renewDue` does not reject because renewal keys are period-deterministic.
3. **Congestion-Aware Bounded Retries & Delay Clamping**:
   - Retries are strictly capped at 3 (maximum 4 total attempts).
   - Exponential backoff (base 100ms, factor 2, cap 1000ms: $D_1 = 100$, $D_2 = 200$, $D_3 = 400$) with full jitter and clamping desynchronizes retries, prevents retry storms, and strictly enforces the 700ms total backoff delay envelope even if non-standard random values are returned. Verified at step 3 ($k=3$) to lock exponential backoff against linear divergence.
4. **Strict Fast Failure on Declines and Non-Timeout Errors**:
   - `CardDeclinedError` terminates immediately with zero retries (whether on Attempt 1 or after an earlier timeout), fully adhering to card network rules and merchant risk standing.
   - HTTP 500 errors, non-timeout transport errors (`ECONNRESET`), and validation errors (including zero, negative, and fractional cents `1.5`) terminate immediately without retries.
5. **Resilient Observability & Telemetry Defaults**:
   - The `options.onRetry` hook provides visibility into retry attempts. Synchronous exceptions (including throwing getters on `then` or throwing `then` methods) and asynchronous promise rejections are swallowed, ensuring observer logging bugs never fail customer charges or crash the Node.js runtime.
   - `renewDue` wires `onRetry` to its `log` parameter by default, delivering automated out-of-the-box retry logging. For wrapped non-standard errors, `renewDue` logs `renewal <id> failed: Error` and records `error: 'Error'`, matching the runtime wrapper.
6. **Deterministic, Zero-Sleep Quality**:
   - Injectable `sleepFn` and `randomFn` hooks ensure the automated test suite (`npm test`) executes in milliseconds without real wall-clock timer delays or flakiness.
   - Tests assert thenable rejection handling, property access, discarding setter protection, and exact cause identity via `fakeTrans.thrown[0]` deterministically without event loop timing dependencies, backed by a separate macrotask drainage test for process listener cleanliness.
7. **Full Backward Compatibility & Operational Control**:
   - Preserves existing 3-argument caller signatures for `chargeCustomer` and 2-to-4-argument signatures for `renewDue` (adding `options = {}` as the 5th parameter).
   - Callers can pass `{ maxRetries: 0 }` as an immediate per-call kill switch.

## Expected Business Outcomes & System Impact
- **Checkout Availability**: Substantially eliminates checkout drops attributable to transient gateway timeouts during peak volume hours.
- **Subscription Health**: Reduces unnecessary subscription dunning caused by transient renewal blips and eliminates false dunning from bad options.
- **Merchant Risk Standing**: Zero automated re-submissions of declined cards.

## Status & Governance
This document resolves all objections raised by the Chief Engineer and all concerns raised by the Chief Architect on Draft v9 with empirical citations, adopts binding Chief Architect Rulings R1, R6-1, R6-2, R6-3, R7-1, R7-2, and R8-1, and complies with the Project Constitution and Engineering Standards (`00-manifest.md`, `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`). Upon final human Operator approval, execution will proceed autonomously in strict accordance with this specification.
