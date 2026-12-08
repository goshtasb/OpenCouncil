# Response to Objections

### 1. Bad `renewDue` options recorded as subscription payment failures (Constitution Law 2, Law 4; 02 Coding Practices §5)
- **Evaluation & Evidence**: Concur completely with the Chief Engineer's empirical reproduction. Under Draft v5, passing invalid options (e.g. `maxRetries: 4` or `onRetry: 'invalid'`) forwarded those options directly to `chargeCustomer` inside the `for (const sub of subscriptions)` loop. The resulting `RangeError` or `TypeError` was caught at `src/renewals.js:17-19`, logging false payment failure entries and recording spurious `ok: false` results. This falsely advanced subscribers toward dunning cancellation without any payment attempt ever reaching the transport.
- **Resolution**:
  - Factored options validation into a pure exported helper in `src/billing.js`: `validateOptions(options = {})`.
  - Updated `renewDue` in `src/renewals.js` to call `validateOptions(options)` once at the top of the function before entering the subscription iteration loop.
  - If validation fails, `renewDue` rejects immediately with the appropriate `RangeError` or `TypeError`, issues exactly 0 transport calls, and leaves all subscriptions' `currentPeriodEnd` unchanged.
  - Added an explicit acceptance criterion to FR-6.
  - Added test `test('renewDue rejects invalid options before any charge and leaves subscriptions untouched')` to `test/renewals.test.js`.
  - Added a corresponding row to the Traceability Matrix for FR-6.

### 2. Unhandled exception when `onRetry` thenable property access or invocation throws (Constitution Law 5; Executive Summary §4)
- **Evaluation & Evidence**: Concur completely. If an implementation placed the evaluation of `res.then` or the invocation `res.then(undefined, () => {})` outside the protective `try/catch` wrapping `onRetry`, any getter that throws or custom `then` method that throws synchronously would abort the retry loop mid-flight. At that point, the gateway may have already created the charge, exposing the customer to duplicate billing or an unhandled timeout failure.
- **Resolution**:
  - Amended FR-5: Reading `res.then`, checking `typeof res.then === 'function'`, and invoking `res.then(undefined, () => {})` MUST all occur within the same `try/catch` block wrapping `onRetry`. Any synchronous throw encountered during property access, type evaluation, or method invocation MUST be caught and swallowed.
  - Added test `test('swallows synchronous exception if onRetry thenable property access or invocation throws')` to `test/billing.test.js` using `onRetry: () => ({ then() { throw new Error('bad then'); } })` with script `['timeout', 'ok']`, asserting successful charge resolution and exactly 2 transport calls.
  - Mapped the new test to FR-5 in the Traceability Matrix.

### 3. Rejection contract modification when wrapping primitive or frozen errors (Constitution Law 7; 03 Documentation §4)
- **Evaluation & Evidence**: Concur with the Chief Engineer's finding and adopt Recommendation (a). In the baseline codebase, non-timeout transport errors were re-thrown verbatim. Under FR-2, non-extensible frozen errors and primitive errors are wrapped in `new Error('gateway call failed', { cause: err })` to safely attach `err.idempotencyKey` without triggering a runtime `TypeError`. This wrapper has `name === 'Error'` and `code === undefined`. Callers relying on `err.code` or identity comparison on non-standard errors must inspect `err.cause`.
- **Resolution**:
  - Adopted Recommendation (a): Retained wrapping and explicitly documented this rejection contract modification in Constitution Law 7, Checklist 8, Checklist 10, and ADR-001 Consequences. Standard extensible errors (`GatewayTimeoutError`, `CardDeclinedError`, `GatewayError`, standard `Error` instances) retain their exact prototypes, names, and properties.
  - Extended Test 9 assertions to explicitly prove that the outer error has `err.code === undefined` while preserving `err.cause.code === 'EFROZEN'`.