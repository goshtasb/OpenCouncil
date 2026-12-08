VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**What I checked, and what held up**
- Every `file:line` citation in the Verified Baseline matches HEAD `9e07ebf`: `src/billing.js:7-10`, `src/gateway.js:17,23,26,27`, `src/errors.js:3-11`, `src/renewals.js:9,14,16,18,19`, `test/fake-transport.js:8-15` and `docs/gateway.md:15-18,20-23`.
- I ran `npm test` on Node v26.10.0: 4 of 4 pass, `duration_ms 58.1`. The draft's "~45ms" is an approximation and is fine against the <500ms NFR-1 budget.
- I confirmed the problem exists. `chargeCustomer` (`src/billing.js:9`) calls `gateway.charge` once with no `idempotencyKey`, so `src/gateway.js:17` mints a new `randomUUID()` on every call.
- I checked the error-class logic. HTTP 504 becomes a plain `GatewayError(…, 504)` at `src/gateway.js:27` and is not `instanceof GatewayTimeoutError`. The FR-3 504 fast-fail is therefore correct as specified with `instanceof`.
- **Probe of the R4 Item 2 fix:** I ran an inline `node:test` copy of the FR-6 loop with these settings:
  - default `(ms) => new Promise(r => setTimeout(r, ms))`
  - default `Math.random`
  - `t.mock.timers.enable({ apis: ['setTimeout'] })`
  - one `setImmediate` yield, then `settled === false`, then `tick(100)`, another yield, then `settled === true`

  It passed, with 2 transport calls and `amountCents === 1999`. The Test 10 and renewals settlement plan works as written.
- **Probe of the R4 Item 1 fix:** an unguarded `async` logger rejection makes `node:test` fail the test with `Error: async logger failure`. Test 11b can therefore fail before the fix exists, and the "no unhandled rejection" assertion can be checked by the runner itself.
- **Clamping:** cap values are 100, 200 and 400. Raw delay is at most cap−1 when `random ∈ [0,1)`, and at most cap once clamped. The 700ms total holds for any number-returning `random`, including `NaN` and `±Infinity`, which fall back to 0.
- **R1:** all three required conditions appear word for word in the Risks row "Cross-Invocation Duplicate Billing". `src/renewals.js` is listed as unmodified.

**Objections**

1. **The "Invariants & Architecture Compliance → Constitution Rule 2" claim is false for the injected functions (Constitution Rule 4, 02 Coding Practices §5).**
   - **The claim:** the draft says "injected dependency validations wrap the entry point to prevent delayed runtime failures after partial I/O."
   - **Why it's false:** FR-5 items 4–6 only check `typeof === 'function'`. After attempt 1 has already gone to the gateway (which may have created the charge, per `docs/gateway.md:15-16`), three things can still go wrong:
     - an injected `random` throws;
     - an injected `random` returns a BigInt, so `Math.floor(1n * 100)` throws `TypeError` (verified with `node -e`);
     - an injected `sleep` rejects.

     In each case `chargeCustomer` rejects with a non-gateway error mid-loop. In the `sleep` case, the `billing_charge_retry` event has already been logged for a retry that never ran. That breaks the Rule 4 claim that "telemetry `delayMs` matches the exact … value passed to `sleep`" and that every event reflects what actually ran. No FR, test or Risks row defines this behaviour.
   - **Required change:** pick one of these.
     - **(a) Recommended, smallest:** reword the Rule 2 bullet to "type-checks injected functions at entry; a throw or rejection from an injected `random` or `sleep` after an attempt propagates unchanged to the caller and ends the loop." Add FR-6 text saying so. Add Test 12d: `random = () => { throw new Error('rng') }` with script `['timeout','ok']`; assert the call rejects with that error and `t.calls.length === 1`. Add a matching Traceability row.
     - **(b)** Wrap the `random()` call in a guard that falls back to `delayMs = 0`, matching the existing non-finite fallback. Then specify and test what happens when `sleep` rejects.

     Either way, the spec must stop claiming something the code does not do.

**Not checked:**
- I did not confirm on a real Node 20.11.0 that the object form `mock.timers.enable({ apis: [...] })` is supported. Only v26.10.0 is installed here, so the `engines: >=20.11.0` minimum is the Lead's claim, not verified. Also, `engines` is advisory unless `engine-strict` is set, so "ensure toolchain compatibility" overstates what it enforces.
- The gateway's real dedup and in-flight same-key behaviour (`docs/gateway.md:16-18`) can't be checked from this repo. The draft correctly makes this an out-of-repo release gate, and pins the in-repo side with the planned `test/fake-transport.js` dedup test.
- The checkout route handler (`src/billing.js:5`) and the dunning job (`src/renewals.js:6-7`) are not in this checkout.
- The RICE and North Star figures are marked as unvalidated estimates. I did not assess them.
- No linter, typecheck or formatter is configured in `package.json`, so there were none to run.