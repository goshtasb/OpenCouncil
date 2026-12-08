VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

Verified baseline: I ran `npm test` at commit `e0995f4` and got 4 tests, 4 passing, 51ms, Node v26.10.0. I found no lint or format config at the repo root (`.eslintrc*` and `.prettierrc*` match nothing). Draft v2 now handles all of my round-1 objections. The objections below are new, or come from changes made in v2.

1. **The "zero duplicate charges across renewal runs" promise is false under the gateway contract the Architect accepted (R1).**
   - The contract says the gateway deduplicates on `Idempotency-Key` "for 24 hours" (`docs/gateway.md:16`). The same file says "A request with a new key is a new charge" (`docs/gateway.md:17-18`).
   - `renewDue` retries a failed renewal on "tomorrow's run" and keeps going until "after 4 failed days" (`src/renewals.js:6-7`). Those retries come about 24h, 48h and 72h after the first attempt.
   - Scenario: on day 1 all 4 attempts time out, but the gateway created the charge (`docs/gateway.md:15-16`: "during their peak hours it often has"). Then:
     - If day 2's run starts more than 24h after day 1's, the gateway treats `renewal:s1:<periodEnd>` as a new key and creates a second charge.
     - Days 3 and 4 always fall outside the window.
   - The fixed key only protects runs that start within 24h of the first attempt. The draft states the guarantee with no time limit in the Executive Summary, the Guardrail Metrics, Risks, ADR-001 Consequences, and "Core Architectural Guarantees §1".
   - Required change:
     - Narrow every such claim to "same-period renewal runs that start within the gateway's 24-hour dedup window of the first attempt".
     - List "renewal retries more than 24h after a timed-out attempt can double-charge" as a residual risk. This needs either a charge lookup or reconciliation, which `src/gateway.js:10-30` does not provide, so it is out of scope as a follow-up.
     - Add the same limit to the Unverified Claim 1 entry.

2. **The key is only attached to the error in one failure path, which breaks the "caller can reuse the key" promise (FR-2, Core Guarantees §1).**
   - FR-2 attaches `err.idempotencyKey` only "upon exhausting retries" on a `GatewayTimeoutError`.
   - Scenario: attempt 1 times out (and the gateway may have charged), then attempt 2 returns a 500 or `ECONNRESET`. FR-3 says to rethrow right away. A 500 becomes a `GatewayError` (`src/gateway.js:27`) and `ECONNRESET` is rethrown as-is (`src/gateway.js:24`). Neither error carries the key, so the checkout handler cannot reuse it and may double-charge on a manual retry.
   - Required change:
     - Attach `err.idempotencyKey` to every error that `chargeCustomer` throws after at least one transport call. Do not attach it to the 0-call validation rejections.
     - Add tests:
       - `['timeout','server_error']`: exactly 2 calls, `err.status === 500`, and `err.idempotencyKey` equals the header value.
       - `['timeout','decline']`: exactly 2 calls, `CardDeclinedError`, and no third call. This pins that a decline still stops retries after an earlier timeout.

3. **What happens when `onRetry` throws is not specified (FR-5).**
   - The draft says it "fires synchronously before each retry". If a caller's logging hook throws, an unguarded implementation either aborts the retry and rejects with the hook's error, or leaves it unhandled. In that case the customer's charge fails for a logging bug, and Constitution Law 4 is broken because the hook reported a retry that never ran.
   - Nothing says whether a Promise returned by the hook is awaited.
   - Required change:
     - State that `onRetry` is called synchronously and its return value is ignored.
     - State that an exception it throws is caught and does not change the retry sequence or the final result.
     - State that `onRetry`, `sleepFn` and `randomFn`, if given, must be functions; otherwise reject with `TypeError` and make 0 calls. Add this to FR-4.
     - Add a test: `onRetry` throws, `['timeout','ok']` still succeeds with 2 calls.

4. **Tests 12 and 13 would wait on real timers, and the position of `renewDue`'s new options parameter is not specified.**
   - Test 13 is written as `renewDue(gateway, [sub], now)` and test 12 passes no options. Both go through the production defaults: `setTimeout` with a `Math.random` delay, up to 697ms of real sleep per run. That breaks the draft's own "Determinism Mandate" and the project's deterministic-tests standard.
   - FR-6 says `renewDue` "MUST also accept `options = {}`" but not where. The current signature is `renewDue(gateway, subscriptions, now = Date.now(), log = () => {})` (`src/renewals.js:9`).
   - Required change:
     - Make `options` the 5th parameter, after `log`, so existing 2–4-argument calls (`test/renewals.test.js:15`) still work.
     - Have tests 12 and 13 pass `{ sleepFn: async () => {} }`.
     - Have test 12 also check that a caller-supplied `options.idempotencyKey` is overridden by the renewal key. The draft's `{ ...options, idempotencyKey }` does override it, but no test checks that.

5. **The backoff test uses a value production can never produce, and two edge cases have no test.**
   - Test 11 sets `randomFn = () => 1.0`. `Math.random` returns values in [0, 1), so 1.0 never happens in production. The real maximum delays are 99, 199 and 399ms, so the 700ms NFR bound holds, but the test pins an impossible case.
   - Required change:
     - Use `randomFn = () => 0.5` and expect delays `[50, 100]`.
     - Add a `randomFn = () => 0` case and expect `[0, 0]`.
     - State that `maxDelayMs = 1000` is never reached while `maxRetries ≤ 3`, since D₃ = 400.
     - Have test 10 (`maxRetries: 0`) also check `err.idempotencyKey`, which objection 2 requires.

Smaller points (no objection):
- The Traceability Matrix cites line ranges in files that don't exist yet (`src/billing.js:25-50`). Label them "approximate, post-implementation".
- Worst-case renewal job time grows to roughly (4 × T_transport_timeout + 0.7s) per due subscription, because `renewDue` processes subscriptions one at a time (`src/renewals.js:11-14`). Mention this under Risks.

Not checked:
- How the gateway really deduplicates, and the real transport timeout. Both are outside the repo; R1 accepts the docs as the baseline.
- The external checkout handler and dunning job. They are not in this checkout, so I could not verify that they will read `err.idempotencyKey`.
- The `.council/` process files beyond the standards given in this prompt.
- Linting and type checks: no tool is configured in `package.json:5` or at the repo root, so none could be run.