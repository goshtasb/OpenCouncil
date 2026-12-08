VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

1. **Test 11b, as written, does not fail when the async-logger guard is missing.** This breaks Constitution §5 (Fixed Means Tested) and 02 Coding Practices §6.
   - **What the draft says.** The Test Plan item 13 (Test 11b) and the FR-6 (Isolation, async) row in the Traceability Matrix both claim the test shows "no unhandled rejection event is emitted." Neither says how the test would detect such an event.
   - **What I verified.** I loaded the real `src/gateway.js`, `src/errors.js` and `test/fake-transport.js` and ran the spec'd `chargeCustomer` in memory on Node v26.10.0. No repo files were written.
     - With `safeLog` removed (calling `log(event)` directly) and `log = async () => { throw new Error('async logger failure') }`, the draft's Test 11b reported **✔ pass**, with `fail 0`.
     - The runner only printed a diagnostic: *"generated asynchronous activity after the test ended … triggered an unhandledRejection event."*
     - So the test also passes on the defect it is meant to catch.
   - **Required change.** Make the assertion explicit in Test 11b:
     - Before the call, register `const seen = []; const h = e => seen.push(e); process.on('unhandledRejection', h); t.after(() => process.off('unhandledRejection', h));`.
     - After `await chargeCustomer(...)`, yield once with `await new Promise(r => setImmediate(r))`.
     - Then assert `seen.length === 0` and `t.calls.length === 2`.
     - I ran this version against both implementations. It fails without the guard (✖, `fail 1`) and passes with the `.then(undefined, () => {})` guard (✔).
     - Update the FR-6 (Isolation, async) row in the Traceability Matrix to name this listener check as how it is measured.

**Verified, no objection:**
- Baseline `npm test` passes 4/4 in about 56 ms on Node v26.10.0.
- Draft citations match the code: `src/billing.js:7-10`, `src/gateway.js:17,23,24,26,27`, `src/errors.js:3-11`, `src/renewals.js:9,14,18`, `docs/gateway.md:15-18,20-23`, `test/fake-transport.js:8-15`, `package.json:2-5`.
- Prototyping the FR-6 formula and loop gave the specified results:
  - **Test 10** (`mock.timers` with `{ apis: ['setTimeout'] }`, `setImmediate` yield, `tick(100)`): still pending before the tick, settled after it, 2 calls, same key.
  - **Timer boundary:** with `random = () => 0.999` the delay is 99 ms, so `tick(98)` leaves it pending and the next tick settles it.
  - **Test 12d:** a throwing `random` rejects with `rng failure` after 1 call.
  - **BigInt `random`:** rejects with `TypeError`.
  - **Test 11b with the guard in place:** passes.
- `GatewayClient` rethrows non-`ETIMEDOUT` transport errors unchanged (`src/gateway.js:24`), so Test 6b (`ECONNRESET`) can't be caught by the `instanceof GatewayTimeoutError` check.
- The Risks row covers all three R1 conditions.

**Not checked:**
- Node 20.11.0 behaviour (no such binary here; the draft lists it as a CI release gate).
- How the gateway actually deduplicates or handles a retry while the first request is still in flight (outside this repo; listed as release gates).
- The checkout route handler and the dunning job (not in this checkout).
- I prototyped Tests 1–9, 11a and 12a–c only through the shared loop logic, not each one as written. The final line count of `test/billing.test.js` is not verified against the 250-line default in 02 Coding Practices §3.
- `.council/` process files beyond the standards already provided.