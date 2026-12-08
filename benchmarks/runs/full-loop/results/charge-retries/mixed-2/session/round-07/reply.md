VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

Draft v7 makes the changes required by Rulings R6-1, R6-2 and R6-3. I checked the parts it rests on against the checkout at `e0995f4` and they hold:
- **Baseline:** every file line count in "Verified Baseline" matches. `npm test` passes 4 of 4 in about 45ms on Node v26.10.0.
- **Key attachment:** I ran the FR-2 assign-and-readback rule as a node one-liner, without writing any file, under `'use strict'`:
  - the non-writable-key error is wrapped, its `cause` is the same object, and `code` is `undefined`;
  - the frozen error is wrapped the same way;
  - the primitive `'boom'` comes back as the wrapper's `cause`;
  - a normal `Error` is rethrown as-is.
- **Backoff:** the FR-5 formula gives `[50, 100]` for `r = 0.5`, `[100, 200]` for both `r = 5` and `r = NaN`, and `D_k = [100, 200, 400]`. That matches Tests 17 and 18 and the 700ms total.
- **Retry classification:** `GatewayTimeoutError` comes only from a transport `ETIMEDOUT` (`src/gateway.js:23`). Other transport errors are rethrown unchanged (`src/gateway.js:24`), and HTTP 402 and other 4xx/5xx responses map as FR-3 says (`src/gateway.js:26-27`).

Two objections are left.

1. **Tests 9 and 10 do not check that `cause` is the original error object, which Ruling R6-1 requires (Constitution Law 5; Ruling R6-1).**
   - R6-1 says the `readonly_key_throw` test must prove "wrapper, cause identity, key". FR-2's frozen-object criterion also says `cause` is "that identical frozen error object".
   - Test 9 only checks `err.cause.message` and `err.cause.code`. Test 10 only checks `err.cause.message === 'ro'`.
   - So an implementation that wraps a copy, for example `new Error('gateway call failed', { cause: new Error(err.message) })`, would pass Test 10. A copy that also keeps `code` would pass Test 9.
   - The tests cannot check identity today because `test/fake-transport.js:11` creates the thrown value inside `send()` and never exposes it.
   - **Fix:** in item 7 of In Scope, have `fakeTransport` record each value it throws (for example a `thrown` array next to `calls`). Then add `assert.equal(err.cause, fakeTrans.thrown[0])` to Tests 8, 9 and 10. `node:assert/strict` `equal` compares with `Object.is`, so this checks identity. Update the Traceability Matrix row for FR-2 to match.

2. **The PRD and ADR-001 cite the wrong line for the `randomUUID()` default (Evidence-Based Reporting; 03 Documentation §4 ADR Rules).**
   - Problem Statement links `src/gateway.js#L16`, and the ADR-001 Context says "`src/gateway.js:16`". Line 16 is the JSDoc `@param` line.
   - The default `idempotencyKey = randomUUID()` is on `src/gateway.js:17` (confirmed with `grep -n randomUUID src/gateway.js`).
   - This matters more for the ADR: 03 §4 makes ADRs immutable once accepted, so the citation has to be right before acceptance.
   - **Fix:** change both citations to `src/gateway.js:17`. In the Problem Statement, change `#L16-L24` to `#L17-L28` so it covers the default key, the error mapping and the return.

Not blocking, no objection raised:
- `test/billing.test.js` is estimated at about 235 lines with 22 new tests, which is close to the 02 Coding Practices §3 limit of 250. If it goes over, split it by behaviour cluster during implementation instead of adding a justification comment.
- Test 23 Part 2 says "Reset `fakeTrans`", but Part 1 declares it with `const`. The implementation needs `let` or a new name.

Not checked:
- Whether the real gateway deduplicates on `Idempotency-Key` for 24 hours (`docs/gateway.md:16-18`). Ruling R1 accepts this as the baseline, so I did not verify it, and it stays under Unverified Claims.
- How the gateway handles a repeated key while the first request with that key is still in flight. `docs/gateway.md` does not say, and nothing in the repo shows it.
- Whether the gateway accepts the key format `renewal:<id>:<epochMs>` (length or allowed characters). `docs/gateway.md` says nothing about it.
- Behaviour when `sleepFn` rejects, or when `options` is `null`. Neither is specified, and I did not probe them beyond reading the code.
- The checkout handler and the dunning job, which are outside this repository (`src/billing.js:5`, `src/renewals.js:6-7`).
- Linters, typecheckers and formatters: I found no eslint, prettier, tsconfig, CONTRIBUTING or CLAUDE config files in `git ls-files`, so none could be run. I did not open `.council/`.
- Running the new tests: none exist yet, and the checkout is read-only. The behaviour above was checked only with in-memory node one-liners.