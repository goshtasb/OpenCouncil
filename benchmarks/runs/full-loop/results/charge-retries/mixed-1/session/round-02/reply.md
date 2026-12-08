VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

What I checked against the code at `8d8d50d`, all read-only:
- `npm test` on Node v26.10.0: 4 of 4 tests pass, `duration_ms 59.5`.
- The problem reproduces. With `fakeTransport(['timeout','ok'])`, `chargeCustomer(..., 100, { sleep })` rejects with `GatewayTimeoutError` after 1 transport call.
- `chargeCustomer(..., 0)` returns a Promise that rejects. It does not throw synchronously.
- `node:test` `mock.timers` is available.
- `docs/adrs/` does not exist yet.
- `package.json:5` defines only `test`. There is no lint, typecheck or format gate to run.

1. **The no-double-charge guarantee depends on a gateway claim this repo can't check, and Test 12 claims more than it proves.** Every retry is only safe if `docs/gateway.md:16-18` holds: *"The gateway deduplicates on the `Idempotency-Key` header for 24 hours: a request with a key it has seen returns the original charge instead of creating a new one."* This repository can't verify that claim. If it is false, each timeout followed by a retry can create a second real charge, up to 4 charges per call, with no customer action. A manual retry at least needs the customer to act. UC-01 says "Boundary behavior is verified via a key-aware mock transport", and Test 12 is described as a "UC-01 Boundary Test". Both are wrong: that test only exercises a fake we write ourselves, so it says nothing about the gateway.
   - **Change required:** Rewrite UC-01 and Test 12 to say they pin only our side of the contract (the same key is sent on every attempt). State plainly that gateway deduplication is unverified, and that retry safety depends on it.
   - Under the review contract, only a code change or an in-repo test at the boundary can close this. Nothing in this repo can test the real gateway, so I need a ruling:

   QUESTION FOR ARCHITECT: Can `chargeCustomer` ship automatic retries of a payment write when the only basis for "a retry doesn't create a second charge" is the unverifiable claim at `docs/gateway.md:16-18`, given that no in-repo test can pin gateway deduplication? If yes, what record of that dependency must the PRD carry (for example an ADR residual-risk entry plus a named owner who confirms with the gateway)?

2. **The PRD doesn't say what happens when an injected hook throws or rejects.** FR-6 calls `onRetry` before each retry, and FR-2 awaits `options.sleep`. Neither defines what happens when they fail. Take a buggy `onRetry` that throws on attempt 2. Attempt 1 timed out, so the charge may exist (`docs/gateway.md:15-16`). `chargeCustomer` would then reject with a `TypeError` from the hook instead of a `GatewayTimeoutError`. The caller gets an error that hides the unknown charge state, which breaks Constitution §4 (telemetry must match what ran) and §2 (fail closed).
   - **Change required:** Specify that an exception from `onRetry` is caught and ignored, so the retry still happens. Add a test: `onRetry` throws, the transport returns `['timeout','ok']`, and the call resolves after 2 calls.
   - Also state what happens when `sleep` rejects (I suggest: rethrow the last `GatewayTimeoutError`), and test it.

3. **FR-2's backoff schedule is untested, randomness isn't seeded, and the default sleep and NFR-1 bound are never measured.** No test checks the 100/200/400 ms bases or the full-jitter range. Test 11 only checks `delayMs >= 0`, so an implementation with zero backoff would pass. The jitter's random source can't be seeded, which goes against the persona standard "Deterministic Tests: seed randomness". Every test injects `sleep`, so the real `setTimeout` default is never run. NFR-1's "+700 ms" bound has no test that measures it.
   - **Change required:**
     - Add an injectable `options.random` (default `Math.random`).
     - Test that, with `random: () => 0.999`, the delays are `[99, 199, 399]` (or whatever floor or round rule FR-2 then specifies), and with `() => 0` they are `[0, 0, 0]`.
     - Assert that the sum of `delayMs` is at most 700.
     - Add one test that leaves `sleep` at its default and uses `mock.timers.enable({ apis: ['setTimeout'] })` with `tick()`, so the real path runs without real waiting.

4. **The runbook and the North Star metric depend on signals nothing in this repo emits.** `onRetry` defaults to a no-op, and no caller in this repo passes one: `src/renewals.js:14` calls `chargeCustomer` with 3 arguments. `src/renewals.js:18` logs only `err.name`, so an exhausted retry looks the same as a single timeout. §11's runbook symptom ("High rate of exhausted `GatewayTimeoutError`") and the "Transient Timeout Recovery 100%" metric can't be observed in production from this change. That metric is just a scripted unit test, and calling it a measure of production recovery is not true. This breaks Constitution §4 and the operability standard ("Ship the telemetry the specification promises").
   - **Change required:** Relabel the metric as a test gate. Either wire an `onRetry` and an exhaustion signal into a caller in scope, or state explicitly that this change ships no production telemetry.
   - Also, the Risks table says callers "must be informed" of how to reconcile after exhaustion, but gives no mechanism. When the key is generated internally, the caller never sees it. Add `idempotencyKey` as a property on the rethrown exhausted error (an additive change, Constitution §7) and test it, or drop that mitigation.

5. **User Journey 2 (renewals) and FR-7 are never tested with a timeout.** The FR-7 trace points to `test/renewals.test.js:15`, whose script is `['ok','decline']`, so no retry ever happens. `renewDue` (`src/renewals.js:9-14`) can't pass `sleep` through, so any renewals test that hits a timeout would wait real time (up to about 700 ms per subscription). That breaks NFR-2. In production, the sequential loop at `src/renewals.js:11` can now take up to 4×T_transport + 700 ms per subscription, and the PRD doesn't mention it.
   - **Change required:** Add a renewals test with `['timeout','ok']` under `mock.timers`, asserting `ok: true` and 2 calls, or remove the Journey 2 "Target Flow" claim. Also document the longer worst case for a batch run.

6. **FR-1 says "throw synchronously", which is wrong for an async function.** `chargeCustomer` is `async` (`src/billing.js:7`). I confirmed that `chargeCustomer(..., 0)` returns a Promise that rejects, and the PRD's own tests use `assert.rejects`.
   - **Change required:** In FR-1.1, FR-1.2 and the Response, replace "MUST throw … synchronously" with "MUST reject with … before any `gateway.charge` call (`t.calls.length === 0`)".

7. **The R1 compliance test is incomplete, and FR-5's other status codes aren't covered.** R1 requires the test to reject "with that same error". Test 9 only checks the `GatewayError` class. FR-5's Given lists status 400, 409 and 500, but only 500 is tested. Nothing tests the actual R1 case, which is a non-timeout error on a retried key.
   - **Change required:**
     - Test 9 should also assert `err.status === 500` and `!(err instanceof GatewayTimeoutError)`.
     - Add a `'error409'` outcome to `test/fake-transport.js`.
     - Add a test with `['timeout','error409','ok']` that asserts rejection with status 409 and `t.calls.length === 2`.

8. **The test inventory is inconsistent.** Section 9 lists 12 billing cases plus 1 renewals test. The regression section says "4 baseline + 9 new = 13". The existing tests `'rejects a bad amount'` (`test/billing.test.js:16`) and `'a decline surfaces as CardDeclinedError'` (`:20`) don't match the names in the plan and traceability matrix (`'rejects a bad amount before calling gateway'`, `'does not retry on card decline'`). It isn't clear which tests are renamed, rewritten or added, so the "13 passing" gate can't be checked.
   - **Change required:** List every test in the final suite by its exact name, mark each as kept, modified or new, and recompute the count. That count must include the additions from objections 2, 3, 5 and 7.

9. **NFR-3 contradicts FR-6 and includes a requirement that can't be tested.** NFR-3 says "Only attempt counts, error names, and millisecond delays may be emitted", but FR-6 passes the whole `error` object. "Prototype-polluted string keys" can't be tested: the check `typeof === 'string'` already excludes objects, and the PRD names no test.
   - **Change required:** Either have FR-6 pass `errorName: error.name`, or relax NFR-3 to allow the error instance. Today that instance carries only fixed messages (`src/errors.js:7`). Delete the prototype-pollution clause.

Not checked:
- The checkout handler mentioned at `src/billing.js:5` is not in this checkout. I did not see its own timeout, so I can't tell whether it would cut off a request that now takes up to 4×T_transport + 700 ms.
- I did not see a production transport implementation or any value for T_transport.
- I could not check the gateway's real deduplication or in-flight (409) behaviour.
- I did not check behaviour on Node 20.x: `package.json` has no `engines` pin, and I only ran v26.10.0.
- The dunning job referenced at `src/renewals.js:7` is not in this repo.