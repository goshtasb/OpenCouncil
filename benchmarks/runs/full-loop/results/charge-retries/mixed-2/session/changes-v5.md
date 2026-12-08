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