VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

**What I checked (verified at 4603b42):** `npm test` passes 3 of 3. I confirmed in the Node runtime that `Date.UTC(2026,10,1,12) === 1793534400000` and `Date.parse('2026-11-01T07:00:00.000Z') === 1793516400000`. The v3 constants are now correct. I reproduced the HEAD defects: `src/coupons.js:17` compares a number with the ISO string from `test/fixtures.js:8`, and `src/coupons.js` has no redeem path at all. I also checked that `{ ...u, ['__proto__']: 1 }` creates an own property, and that the property survives `structuredClone` (`src/kv.js:27`) and a second spread. The draft's prototype design for FR-8/FR-9 holds. Objections 1–8 from round 2 are resolved as written.

1. **Test Plan §6 "object with custom prototype" (and the R5 null-prototype branch) cannot be built through `createKv`, so as written the test cannot pass.**
   - **Evidence:** `src/kv.js:10` clones seeds and `src/kv.js:25` clones `cur` before calling `fn`, both with `structuredClone`. I checked this in the runtime: an object made with `Object.create({x:1})` and seeded through `createKv` comes back from `kv.get` with `Object.getPrototypeOf(...) === Object.prototype`. The same happens to `Object.create(null)`.
   - **Effect:** The R5 "non-plain prototype" guard never sees a foreign prototype through the real KV mock. A test that seeds through `createKv` would redeem successfully and fail its `invalid_coupon` assertion. If someone weakens the assertion to make it pass, the guard is left untested.
   - **Second gap:** The Test Plan §6 `userUses` cases (array, string, custom-prototype) and the `userUses[userId]: "1"` case don't say to seed `perUser != null`. FR-4 conditions 5 and 6 only apply when `perUser != null`.
   - **Required change:**
     - Specify that the custom-prototype case uses a stub `kv` (`{ update: async (k, fn) => fn(doc) }`) that hands the raw object to the callback, and asserts `invalid_coupon` with the callback returning `undefined`.
     - State that every `userUses` and `userUses[userId]` seed uses `perUser: 1`, with all other fields valid.
     - Add one sentence to FR-4 noting that `structuredClone` normalises prototypes, so the prototype branch is defence in depth against non-mock clients.

2. **The `kv.update` callback must be synchronous. The draft never says so, and its contract test describes the opposite.**
   - **Evidence:** `src/kv.js:26-27` runs `const next = fn(cur); if (next !== undefined) data.set(key, structuredClone(next));`. There is no `await`. In the runtime, `kv.update('k', async v => ({a:1}))` rejects with `DataCloneError` and the key is never written.
   - **Problems in the draft:**
     - The Test Plan for `test/kv-contract.test.js` says "two **asynchronous** mutation functions queued on the same key execute serially". That test would throw.
     - FR-9 and R1 don't forbid an `async` callback. An implementer who made it async would get a rejected promise on every redemption, not `{ ok, reason }`. That breaks NFR-4 ("without throwing uncaught exceptions").
   - **Required change:**
     - Add to FR-9 (and NFR-3): "The `kv.update` callback MUST be a synchronous function that returns the next document or `undefined`. All `await`s happen outside it."
     - Reword the kv-contract serialization test to use two synchronous callbacks issued concurrently via `Promise.all`. Assert the second callback observes the first's write (e.g. counter goes 0→1→2).

3. **The "External Pre-Deployment Precondition" cannot be run as specified.**
   - **The claims:** `src/kv.js:6-7` says "Same interface as the Redis-backed one in production". `src/kv.js:17` says "Atomic read-modify-write on one key (a Lua script in production)". Neither can be verified from this repository.
   - **Why it matters:** `redeemCoupon`'s quota guarantee (FR-10, North Star metric) is only true if these claims hold. A Lua script also cannot run a JS closure, so how production actually implements `update(key, fn)` cannot be verified here.
   - **The gap:** The draft says production must "pass the contract suite defined in `test/kv-contract.test.js`". But as specified, that suite runs only against `createKv`, so it pins the mock, not the boundary.
   - **Required change:** Specify `test/kv-contract.test.js` as a factory-parameterised suite (an exported `runKvContract(makeKv)`, invoked locally with `createKv`) so the same assertions can run against any client with the same interface. Keep the Risks section's statement that production parity is unverified until that suite runs against the real client. The gate stays external, but it becomes executable instead of aspirational.

4. **Some statements in the document are not factually backed.**
   - **Executive Summary §"Final Readiness":** It says "All three council seats have resolved every concern" and that the spec is "ready for final sign-off". That is false while this round is open. Replace it with a neutral status line.
   - **Success Metrics, "Prototype Injection Protection Rate":** The baseline is "Vulnerable (`constructor`/`__proto__`)". HEAD has no `userUses` read or write path (`src/coupons.js:1-21`), so there is nothing vulnerable to measure. Change the baseline to "N/A — no redemption path at HEAD".

**Not checked:**
- Production Redis client and Lua script (not in this repository).
- Behaviour of `Date.parse` on string formats other than ISO-8601-with-offset. R3 binds `Date.parse`, and the tests use only `Z`-suffixed strings.
- Whether `test/coupons.test.js` stays under 250 lines once all listed tests are written. The draft estimates about 190 lines; I could not measure it because the file doesn't exist yet. If it goes over, split it per S-02 §3.
- `.council/` process files, except the standards.