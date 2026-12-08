VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

I checked Draft v4 against the baseline at `e0995f4`. I read every source, test, doc and config file. `npm test` passes: 4 tests, 0 failures, about 50ms, on Node v26.10.0. The problem is real. `src/billing.js:9` makes one `gateway.charge` call and passes no `idempotencyKey`, so `src/gateway.js:17` creates a new `randomUUID()` on every call. All five of my v3 objections are resolved in the text. The draft's backoff arithmetic (FR-5: 50/100 for r=0.5; 100/200 for r=5 or NaN) and the call counts in Tests 2 and 19 match how `test/fake-transport.js:10` behaves (it returns `'ok'` once the script runs out). Three new defects remain.

1. **Test 18 cannot fail before the fix, so it breaks Constitution §5 (Fixed Means Tested) and the "Deterministic Tests" standard.** I ran this experiment (verified):
   - **Timing, `node -e`:** an `async` hook that rejects and is never swallowed did not fire `unhandledRejection` after `await null` (`seen = 0`). It only fired after a `setImmediate` (`seen = 1`). Node delivers the event after the microtask queue drains. With `sleepFn: async () => {}`, the whole `chargeCustomer` chain finishes inside microtasks, so the planned assertion "spy was called 0 times" runs before the event could ever fire.
   - **Same pattern under `node:test`:** the test reported `pass 1 / fail 0` and the run exited 0. The runner only printed an `ℹ` note: "generated asynchronous activity after the test ended… triggered an unhandledRejection event". So a build without the `.then(undefined, () => {})` guard would pass Test 18 and the whole suite.
   - **Name clash:** the Test Plan uses `t` for the `fakeTransport` everywhere (`t.calls`). Test 18 also says "cleaned up in `t.after`", which is a `TestContext` method. As written, `t.after` is `undefined` on the transport.
   - **Required change:** rewrite Test 18 so it does not depend on the event loop:
     - Have `onRetry` return a hand-written thenable, `{ then(onFulfilled, onRejected) { captured.push(onRejected); } }`.
     - Assert that `captured.length === 1` and `typeof captured[0] === 'function'`, and that the charge resolves with 2 calls.
     - Optionally keep the listener check too, but `await new Promise(r => setImmediate(r))` before asserting.
     - Name the test context something other than `t`, e.g. `test('…', async (ctx) => …)` with `ctx.after(...)`.

2. **The `engines` floor is presented as verified when it isn't.**
   - **What the draft says:** the Dependencies section says `"engines": { "node": ">=18.0.0" }` is added "to enforce support for `node:test`, `node:crypto.randomUUID`, and ES2022 `Error` `{ cause }`".
   - **It doesn't enforce anything:** npm only warns about `engines` unless `engine-strict` is set. The package is `"private": true` (`package.json:4`), and nothing in this checkout sets `engine-strict` (I found no `.npmrc`).
   - **The floor was never tested:** the only runtime used was v26.10.0. The planned test suite uses `TestContext.after` (Test 18), which I believe was added after 18.0.0. I can't confirm that from this checkout, so the `>=18.0.0` claim is unverified either way.
   - **Standards:** this breaks the Evidence-Based Reporting standard and Checklist item 3 ("Node engine floor explicitly declared"), which cites the field as a supply-chain control.
   - **Required change:** pick one:
     - (a) Drop the `engines` addition from this change (it is outside the Operator's task), or
     - (b) Keep it, describe it as advisory rather than enforced, and either set the floor to a version the suite has actually been run on, or list the floor under Unverified Claims.

3. **The frozen-object branch of FR-2 has no test, which breaks Constitution §5 and the draft's own claim that "every requirement and edge case is backed by an automated regression test".**
   - **What's covered:** FR-2 has two failure branches. One is for non-objects; Test 8's string `'boom'` covers it. The other is for an object where `Object.isExtensible(err) === false`; nothing covers it.
   - **Why it matters:** if the implementation replaced `Object.isExtensible(err)` with `true`, Tests 1–21 would all still pass. In production, a frozen error would then throw a `TypeError` in strict mode and lose both the original failure and the key. That is exactly the hazard Risk "Non-Extensible Error Assignment" says is mitigated.
   - **Required change:** add a `'frozen_throw'` outcome to `test/fake-transport.js` that throws `Object.freeze(Object.assign(new Error('frozen'), { code: 'EFROZEN' }))`. Add a test asserting:
     - the rejection is `Error('gateway call failed')`;
     - `err.cause` is that same frozen error;
     - `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`;
     - `t.calls.length === 1`.

   Then update the traceability row for FR-2.

Not checked:
- I did not run the suite on any Node version other than v26.10.0, so I can't confirm a minimum version.
- I did not check how the real gateway handles a same-key retry that arrives while the original request is still in flight (e.g. a 409 reply). `docs/gateway.md:16-18` only covers keys it has already seen. Ruling R1 accepts that document as the baseline, so I'm noting this as a residual risk, not an objection.
- I did not check whether the gateway accepts the `renewal:<id>:<periodEnd>` key format, or what it does when a reused key arrives with a different amount (e.g. a price change within one period). The repository doesn't specify either.
- The checkout handler and dunning job are outside this repository (`src/billing.js:5`, `src/renewals.js:6-7`), so I couldn't check whether callers reuse the attached `err.idempotencyKey`.
- Retrying declined renewals on later days already happens today, against `docs/gateway.md:22-23`. This draft doesn't change that, and I didn't evaluate it further.
- I did not read `.council/` contract files beyond what was given in context.