VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

Draft v6 fixes all three of my Round 5 objections. `validateOptions` now runs before the `renewDue` loop, the `then` handling sits inside the `try/catch`, and the wrapper contract is written down. I checked the baseline at `e0995f4`: `npm test` passes 4 of 4 on Node v26.10.0, and every file citation in the Verified Baseline matches the checkout. Three problems remain, and each one could let a wrong implementation pass or keep a promise the draft makes from holding.

1. **The guard on attaching the key misses some errors that still throw `TypeError` (Constitution Law 3, Structural Solutions Over Symptom Patching; Law 4; 02 Coding Practices §5).**
   - **Evidence:** FR-2 sets `err.idempotencyKey` whenever `Object.isExtensible(err)` is true. Every file starts with `'use strict'` (`src/billing.js:1`). Under strict mode, assigning to a property that can't be written throws, even when the object is extensible. The transport is injected and external (`src/gateway.js:6-7`), and `src/gateway.js:24` rethrows any error that isn't a timeout unchanged. So `chargeCustomer` can receive any object a transport throws.
   - **Reproduction:** I ran the FR-2 rule exactly as written with `node -e` on v26.10.0:
     - An own non-writable `idempotencyKey` gives `TypeError: Cannot assign to read only property 'idempotencyKey'`.
     - A getter-only `idempotencyKey` gives `TypeError: Cannot set property idempotencyKey ... which has only a getter`.
     - A Proxy error whose `set` trap returns false gives `TypeError: 'set' on proxy: trap returned falsish`.
     - A setter that discards the value does not throw, but `err.idempotencyKey` is then `undefined`. The caller silently gets no key.
   - **Impact:** In each case the original error is lost, and the caller gets a `TypeError` with no key. That is the exact failure the frozen-error handling exists to prevent. The draft says "Property attachment is guarded by `Object.isExtensible` ... to prevent spurious `TypeError` emissions" (Law 4 paragraph), and that is false for these inputs.
   - **Change required:** Replace the `isExtensible` check in FR-2, ADR-001 Decision 2 and the Risks section with a structural rule:
     - If `err` is a non-null object, try `err.idempotencyKey = idempotencyKey` inside a `try/catch`.
     - Then rethrow `err` only if `err.idempotencyKey === idempotencyKey` reads back true.
     - Otherwise, whether the assignment threw, the read threw, or the value didn't stick, throw `new Error('gateway call failed', { cause: err })` with the key attached.
   - **Tests:** Add a `fake-transport` outcome such as `'readonly_key_throw'`, which throws `Object.defineProperty(new Error('ro'), 'idempotencyKey', { value: 'old', writable: false })`. Add a test asserting the wrapper, `err.cause` identity and the key. Extend the documented rejection-contract change (Law 7, Checklist 8 and 10, ADR Consequences) to cover these cases.

2. **Test 19 doesn't check what its title says, and a wrong implementation passes it (Constitution Law 5, Fixed Means Tested).**
   - **Evidence:** FR-5 and Executive Summary §5 promise that reading `res.then`, including "throwing getters on `then`", is swallowed. Test 19 is titled "...thenable property access or invocation throws", but its only input is `{ then() { throw ... } }`, a plain method. Reading that property never throws.
   - **Reproduction:** I wrote an implementation that reads `res.then` *outside* the `try` and calls it inside. It passes Test 19's input, but it throws on `{ get then() { throw new Error('bad getter'); } }`.
   - **Change required:** Add a second case to Test 19: `onRetry: () => ({ get then() { throw new Error('bad getter'); } })` with the script `['timeout', 'ok']`. Assert that the charge resolves and that there are exactly 2 calls. Map it to FR-5 in the Traceability Matrix.

3. **`amountCents` is listed as a `validateOptions(options)` rule, but it isn't an option, and that conflicts with checking options up front in `renewDue` (02 Coding Practices §1.1 SRP; the requirement can't be tested as written).**
   - **Evidence:** In Scope item 5 and FR-4 both list "`amountCents` must be a positive integer" under the rules of `validateOptions(options = {})`. Yet the amount is a positional argument (`src/billing.js:7`), and FR-6 has `renewDue` call `validateOptions(options)` once, with no amount. An implementer who follows FR-4 literally would check `options.amountCents`. Then every `renewDue` call and every `chargeCustomer` call without an amount in options would be rejected.
   - **Change required:** In FR-4 and In Scope 5, say that `validateOptions(options)` checks only `maxRetries`, `idempotencyKey`, `sleepFn`, `randomFn` and `onRetry`. The positive-integer check on `amountCents` stays in `chargeCustomer`, unchanged from `src/billing.js:8`.
   - **Related, fix alongside:** FR-6 overrides any caller-supplied `idempotencyKey`, yet `{ idempotencyKey: '' }` passed to `renewDue` would still be rejected. State explicitly whether that rejection is intended, and add it to Test 22 if so.

Not checked:
- How the external checkout handler and dunning job behave: their timeouts, whether they reuse `err.idempotencyKey`, and their concurrency. None of that code is in this checkout (`src/billing.js:5`, `src/renewals.js:5-7`).
- What the real gateway does: the 24-hour dedup (accepted under R1), what a repeated key returns after a 402 or 5xx, and how it handles a reused key with a changed amount.
- How long the real transport takes to time out, so the worst-case latency bound can't be measured here.
- Node versions other than v26.10.0.
- Whether Test 21's `unhandledRejection` listener and the `node:test` runner's own unhandled-rejection handling interfere with each other. I didn't run that test because it is specified but not yet written.
- No linter, typecheck or static-analysis config exists in the repo (`package.json:5` defines only `test`), so none were run.