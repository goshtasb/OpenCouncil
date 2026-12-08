VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

Baseline checked: commit `e0995f4`. `npm test` runs 4 tests and all 4 pass in 43.7ms on Node v26.10.0. The project has no linter, typecheck or format script; `package.json:5` defines only `test`. The problem reproduces: `src/billing.js:9` makes one `gateway.charge` call with no key, so `src/gateway.js:17` creates a new `randomUUID()` on every call. I checked all three fixes for my round-4 objections and they hold: Test 19 and Test 20 now catch a build without the guard, the `engines` addition is gone, and Test 9 covers the frozen-error branch. I checked the backoff numbers by hand: `r=0.5` gives `[50,100]`, `r=5` or `NaN` gives `[100,200]`, `r=0` gives `[0,0]`, and the worst case adds up to 700ms. All three objections below are new.

1. **A bad `renewDue` option is recorded as a payment failure for every due subscriber, and those subscribers move toward cancellation (Constitution Law 2, Law 4; 02 Coding Practices §5).**
   - **Evidence (verified):** FR-6 passes `{ ...options, onRetry, idempotencyKey }` straight to `chargeCustomer`. FR-4 rejects a bad `maxRetries`, `sleepFn`, `randomFn` or `onRetry` with `RangeError` or `TypeError`. The rejection lands in the general `catch` at `src/renewals.js:17-19`, which records it as a failed renewal and leaves `currentPeriodEnd` unchanged, so the subscription stays due.
   - **Reproduced:** I made the gateway throw the FR-4 `RangeError` inside `renewDue`. The output was `[{"id":"s1","ok":false,"error":"RangeError"}]`, the log said `renewal s1 failed: RangeError`, and `currentPeriodEnd` did not move.
   - **Consequence:** One config mistake (for example `maxRetries: 5`, or `onRetry: 'x'`) produces a "failed renewal" for every due subscriber, even though no charge was attempted. `src/renewals.js:6-7` says that after 4 failed days the dunning job cancels the subscription. That job is outside this repo, so the claim is unverified. Even within this repo, the results report customer payment failures that never happened. The safe outcome is to reject the whole run.
   - **Change required:**
     - Move the option checks into a pure exported validator in `src/billing.js`.
     - Call it once at the top of `renewDue`, before the loop.
     - On bad options, reject the whole `renewDue` promise with the same `RangeError`/`TypeError`, make 0 transport calls, and leave every subscription's `currentPeriodEnd` unchanged.
     - Add a test to `test/renewals.test.js`, e.g. `renewDue rejects invalid options before any charge`, using `{ maxRetries: 4 }` and `{ onRetry: 'x' }`. It should assert the rejection, `calls.length === 0`, and no state change.
     - Add an FR-6 acceptance criterion and a traceability row for it.

2. **The promise that a broken `onRetry` can never fail a charge is not fully specified, and the untested case is the one that matters most (Constitution Law 5; Executive Summary §4 "observer logging bugs never fail customer charges").**
   - **Evidence:** FR-5 requires catching synchronous throws from the `onRetry` call. It then says `res.then(undefined, () => {})` "MUST be called synchronously", but it does not say that reading `res.then` and calling it happen inside the same protected block. I ran a thenable whose `then` throws, and `res.then(undefined, ()=>{})` threw `bad then` synchronously.
   - **Consequence:** An implementation that follows FR-5 to the letter, with the `then` call outside the `try`, will abort the retry loop after a timeout. At that point the gateway may already have created the charge (`docs/gateway.md:15-16`). Tests 18-20 all pass against that implementation.
   - **Change required:**
     - Amend FR-5: reading the `then` property, checking its type and calling it MUST all happen inside the same `try/catch` that wraps the `onRetry` call.
     - Add a test with `onRetry: () => ({ then() { throw new Error('bad then'); } })` and script `['timeout','ok']`. It should assert the call resolves and `calls.length === 2`.
     - Map the test to FR-5 in the traceability matrix.

3. **Wrapping primitive or frozen errors changes what callers receive, but the draft says the change is fully backward compatible (Constitution Law 7; 03 Documentation §4).**
   - **Evidence (verified):** Today a non-timeout transport error passes through unchanged (`src/gateway.js:24`, then `src/billing.js:9`). Under FR-2, a primitive or non-extensible error is replaced by `new Error('gateway call failed', { cause })`. I checked the wrapper: it has `code === undefined` and `name === 'Error'`. So a caller that branches on `err.code` (e.g. `'EFROZEN'`), or on identity (`err === 'boom'`), stops matching without any error. `renewDue` will also record `error: 'Error'` instead of the original name (`src/renewals.js:19`).
   - **Claims this contradicts:** "Fully backward compatible" (Checklist 8), "Additive options parameter preserves backward compatibility" (Invariants, Law 7), and Checklist 10.
   - **Change required (pick one):**
     - (a) Keep the wrapping, but list it as a changed rejection contract in the Law 7 section, Checklist 8/10 and ADR-001 Consequences, so readers know to check `err.cause` for the original error. Extend Test 9 to assert `err.code === undefined` and `err.cause.code === 'EFROZEN'`, so the documented contract is tested.
     - (b) Copy `name` and `code` from `cause` onto the wrapper, and test that.

   I recommend (a): it is the smallest change and stays within the Operator's task.

Not checked:
- Gateway deduplication (`docs/gateway.md:16-18`) and how the gateway answers a reused key after a 402/5xx. Ruling R1 accepts the first as the baseline, and both stay under Unverified Claims.
- The actual transport timeout value, which is configured outside this repository.
- How the external checkout handler and dunning job consume the result: `src/billing.js:5` and `src/renewals.js:6-7` are claims only.
- Whether a daily renewal run actually starts within 24h of the previous one. No scheduler is in this repo.
- The line counts given under 02 Coding Practices §3. These are estimates and cannot be checked until the code is written.
- Node versions other than v26.10.0.