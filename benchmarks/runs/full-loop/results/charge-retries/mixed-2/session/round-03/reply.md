VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

**What I checked at `e0995f4`:** I read `src/billing.js`, `src/gateway.js`, `src/errors.js`, `src/renewals.js`, all three test files, `package.json` and `docs/gateway.md`. `npm test` gives 4 tests, 4 pass, about 46ms, on Node v26.10.0. The problem is real as stated: `src/billing.js:9` makes one `gateway.charge` call, passes no key, and does not retry, and `src/gateway.js:17` creates a new `randomUUID()` on every call. The draft addresses all five of my Round 2 objections. The objections below are new, and two of them I proved by running Node.

1. **Attaching `err.idempotencyKey` can hide the real gateway error (FR-2, FR-3; Constitution Law 4; 02 Coding Practices §5).**
   - **The gap:** `src/gateway.js:24` passes through whatever the transport throws (`throw err;`). The guard at `src/gateway.js:23` (`if (err && err.code === …)`) shows the code already expects a thrown value that may be falsy or not an object.
   - **Proof:** in this repo's strict mode, assigning a property to such a value throws. I ran `'use strict'; const e='boom'; e.k=1` and got `TypeError: Cannot create property 'k' on string 'boom'`. A frozen `Error` also threw `TypeError`.
   - **Consequence:** as written, FR-2 ("MUST attach `err.idempotencyKey`") turns a gateway failure into an unrelated `TypeError`. The original cause is lost, and so is the key, which FR-2 exists to deliver.
   - **Change required:**
     - Attach the key only when `err` is a non-null object and `Object.isExtensible(err)`.
     - Otherwise, wrap it in a typed error that carries `cause: err` and `idempotencyKey`, and say which error type that is. This needs no change to `src/errors.js`: you could use `new Error('gateway call failed', { cause })`, or a class local to billing.
   - **Test to add:** a `fakeTransport` outcome that throws a non-Error value. Assert that the rejection still carries `idempotencyKey` and keeps the original value.

2. **A rejected promise from `onRetry` crashes the process (FR-5; Risk "Observer Hook Exception").**
   - **The gap:** FR-5 says `onRetry` is "called synchronously and its return value is ignored", and a try/catch swallows errors. That only catches synchronous throws. An `async` logger that rejects returns a promise that nobody handles.
   - **Proof:** on this repo's Node v26.10.0, `const f=()=>Promise.reject(new Error('async hook')); try{f()}catch{}` ended the process with exit code 1 before a 20ms timer could fire.
   - **Consequence:** a logging bug in the checkout handler would kill the server process. That is worse than the failure the draft says it prevents.
   - **Change required:**
     - If the return value of `onRetry` is a thenable, call `.then(undefined, () => {})` on it. Still do not await it.
     - Add a test with `onRetry: async () => { throw new Error('x') }`. Use a test-scoped `process.on('unhandledRejection')` spy, removed in `after`, and assert it was never called and that the charge succeeds with 2 calls.

3. **The renewal key's limits are stated wrongly or left out (FR-6; Risks; Unverified Claims).**
   - **(a) The operational advice is wrong.** The draft says: "Schedule renewal cron jobs to execute at consistent <24-hour intervals (e.g. daily at fixed UTC hours)". A daily job at a fixed hour runs about 24h apart, which sits right on the dedup limit in `docs/gateway.md:16`, not inside it.
     - The renewal job's own comment says retries continue for 4 days (`src/renewals.js:6-7`: "tomorrow's run tries it again; after 4 failed days it is cancelled"). Days 3 and 4 are always more than 24h after day 1.
     - **Change required:** say plainly that only in-run retries, and same-day re-runs within 24h, are deduplicated. Each later dunning day is not covered, and that residual risk is unchanged from today's behaviour.
     - The draft is right that this is never worse than today, because today's code sends a random key on every run. Delete the "<24-hour intervals" advice.
   - **(b) An undocumented assumption.** The renewal key stays the same for every dunning day, because `currentPeriodEnd` only moves forward on success (`src/renewals.js:15`). `docs/gateway.md:17` only says a repeated key "returns the original charge". It does not say what happens when the first request with that key was a 402 decline or a 5xx.
     - If the gateway replays the decline within 24h, a customer who has fixed their card still fails that day's renewal. This fails safe: a missed renewal, not a double charge. But it is not mentioned anywhere.
     - **Change required:** add it as Unverified Claim 4 and to Risks, marked as fail-closed under Law 2.
   - **(c) Test 16 is under-specified.** It does not say what `options` the second `renewDue` run gets.
     - **Change required:** pass `{ sleepFn: async () => {} }` to both runs. State that the test only proves the same key is sent. Under Ruling R1, it must not be cited as proof of the 24h behaviour.

4. **The delay limits depend on an unchecked hook (FR-5; NFR "max 700ms").**
   - **The gap:** the applied delay is `⌊randomFn() × D_k⌋`, with no clamp. Validation in FR-4 only checks that `randomFn` is a function. `randomFn = () => 5` produces 2000ms, which breaks both the "1000ms cap" and the 700ms total budget. `() => NaN` or a negative value is passed straight to `sleepFn`.
   - **Change required:**
     - Clamp the delay: `Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`. If `r` is not a finite number, use `D_k`.
     - Add a test asserting `randomFn = () => 5` gives `[100, 200]`.

5. **Two statements in the draft don't match the repository (Evidence-Based Reporting).**
   - **(a) "Pinned Node toolchain".** This appears under Dependencies & Supply Chain. `package.json:1-6` has no `engines` field, and there is no `.nvmrc` or `.node-version` (I checked with `ls`).
     - **Change required:** either add `"engines": { "node": ">=<version>" }` as a listed change, or remove the claim. The version should be the floor needed for `randomUUID` and `node:test`; the suite runs on 26.10.0. A config change counts as a change, so it must be listed, not implied.
   - **(b) FR-3 contradicts itself.** It lists "validation errors" among the cases that "attach `err.idempotencyKey` (since at least one transport call was made)". FR-2 says validation rejections happen with 0 calls and get no key.
     - **Change required:** remove validation errors from FR-3's list.
     - Also, the runbook says operators can watch "elevated `onRetry` frequencies". In this repo, nothing sets `onRetry`: `renewDue` does not wire its `log` (`src/renewals.js:9,18`) into it. Either default `renewDue`'s `onRetry` to call `log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)` with a test, or state that retry telemetry exists only when a caller supplies the hook.

**Already right in the draft (no change needed):**
- The backoff arithmetic is correct: `⌊0.5×100⌋=50` and `⌊0.5×200⌋=100`.
- Existing callers are unaffected: the 3-argument `chargeCustomer` and the existing call `renewDue(..., NOW)` at `test/renewals.test.js:15`.
- The current `RangeError` message (`src/billing.js:8`) is kept.
- No dependencies are added.

Not checked:
- `.council/` contract and persona files beyond the standards quoted in this round.
- How the real gateway behaves for any repeated key. Under R1 this is out of scope and cannot be verified from this checkout.
- The external checkout handler and dunning job, which are not in the repo.
- Line counts after implementation, which can only be checked once the code exists.
- Behaviour on Node versions other than v26.10.0.