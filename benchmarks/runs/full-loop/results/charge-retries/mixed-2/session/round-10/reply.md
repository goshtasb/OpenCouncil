VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**What I checked (verified against commit `e0995f4`)**
- `npm test` runs 4 tests and all 4 pass in 42.6ms on Node v26.10.0. That matches the draft's Verified Baseline.
- `src/gateway.js:17` is `async charge({ customerId, amountCents, idempotencyKey = randomUUID() })`, and the charge span is lines 17-28. Ruling R7-2's citation is correct.
- `test/fake-transport.js:10` (`script.length ? script.shift() : 'ok'`) confirms the script-exhaustion problem the Architect raised in Concern 1. v10's 8-timeout Test 24 fixes it. With both runs at the same `NOW` and `currentPeriodEnd` never advancing on failure (`src/renewals.js:15` only runs on success), all 8 headers will equal `renewal:s1:${NOW - 1000}`. Architect Concern 1 is resolved.
- `src/billing.js:8` already has `!Number.isInteger(amountCents) || amountCents <= 0`. Adding `1.5` to Test 12 locks that in. Tests 17 and 18 now run to retry 3, where `[50,100,200]` and `[100,200,400]` separate exponential from linear backoff. Architect Concern 2 is resolved.
- `src/errors.js:3-11` defines `GatewayTimeoutError`, `CardDeclinedError` and `GatewayError` as ordinary extensible classes, so FR-1/FR-3 attach-in-place works for them. `src/renewals.js:18-19` logs and records `err.name`, so the `error: 'Error'` telemetry note in ADR-001 is accurate.

**Objections**

1. **An FR-5 acceptance criterion has no test: a negative `randomFn` value (Constitution Law 5; 02 Coding Practices §6; ★4 ISO/IEC 25010).**
   - FR-5's acceptance criteria say: "*Given* `randomFn = () => 0` or `() => -1` … `sleepFn` MUST receive clamped delays `[0, 0, 0]`."
   - Test 17 Setup 2 only runs `() => 0`, and Test 18 only runs `() => 5` and `() => NaN`. No test in the plan uses `-1`.
   - The lower clamp `Math.max(0, …)` in FR-5 is the only thing between a negative `randomFn` value and the sleep call. An implementation of `Math.min(D_k, Math.floor(r * D_k))` with no lower bound sends `[-100, -200, -400]` to `sleepFn`, and every planned test still passes.
   - The Traceability Matrix maps FR-5 to Tests 17 and 18 as if they covered the whole criterion. They don't.
   - **Fix:** add a Setup 3 to Test 17 or Test 18: `fakeTransport(['timeout','timeout','timeout','ok'])`, `randomFn: () => -1`, assert the recorded delays `deepEqual` `[0, 0, 0]` and `calls.length === 4`.

2. **Half of the `onRetry` payload is never asserted: `error` and `idempotencyKey` (Constitution Law 4 and Law 5; 02 Coding Practices §6).**
   - FR-5 and the Observability section specify `onRetry({ attempt, error, idempotencyKey, delayMs })` and call it "runtime-verified event data … matching actual execution."
   - Test 17 asserts only `attempt` and `delayMs`. Test 26 checks `error.name` indirectly, through `renewDue`'s default log string.
   - No test checks that `payload.idempotencyKey` equals the key on the wire, or that `payload.error` is the `GatewayTimeoutError` that caused the retry, when `chargeCustomer` is called directly. That direct call is the checkout path, where the draft says "callers must supply `options.onRetry` to capture telemetry."
   - An implementation that passes `idempotencyKey: undefined`, or the wrong error, passes the whole suite. The checkout path would then emit retry telemetry without the correlation key the spec promises.
   - **Fix:** in Test 17 Setup 1, add these assertions for each of the 3 recorded payloads:
     - `p.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`
     - `p.error instanceof GatewayTimeoutError`
     - Then update the FR-5 row of the Traceability Matrix to match.

**Advisory (not counted)**
- The draft estimates `test/billing.test.js` at about 245 lines for roughly 26 tests, several with multiple setups. The 250-line limit in 02 Coding Practices §3 is a review trigger, not a hard ceiling, but I'd plan the split now rather than defer it: one file for retry and backoff tests, one for error wrapping and option validation.
- `renewDue(…, null)` would throw `TypeError` when it destructures `options`. That is still fail-closed with 0 calls, but no requirement covers it. I'm not raising it as an objection.

**Not checked**
- Real gateway dedup behaviour, both the 24-hour window and how it replays errors on a reused key. Ruling R1 puts this out of scope, and it stays an Unverified Claim (`docs/gateway.md:15-18`).
- The real transport's timeout value. It is configured outside this repo (`src/gateway.js:6-7`).
- The external checkout handler and the dunning job (claimed in `src/billing.js:5` and `src/renewals.js:6-7`). Neither is in this checkout.
- Post-implementation line counts, the ADR-001 text, and the claimed `package.json` bump to 1.5.0. None of these exist yet in this read-only checkout.
- No linter, typechecker or format config exists in the repo (`package.json:5` defines only `test`), so there was nothing to run beyond `npm test`.