VERDICT: SHIP IT
OPEN OBJECTIONS: 0

Both objections from Round 7 are fixed in Draft v8. I checked each fix against the repository and found no new defects.

**Round 7 Objection 1 (SLI, SLO and warning alert can't be computed from emitted telemetry): resolved.**
- FR-6 emits only `billing_charge_retry` and `billing_charge_retry_exhausted`. The Observability section now says that directly.
- The SLI now leaves out `CardDeclinedError`. That matches `docs/gateway.md:22-23`, where a decline is final for the card, and `src/errors.js:9-11`. The draft now states that this repository can't measure either the numerator or the denominator.
- The warning alert is split in two. The in-repo signal is a count: more than 50 `billing_charge_retry` events in 5 minutes. The percentage alert depends on external counters and is tied to the release gate owned by the Checkout Service Lead (Unverified Claims #5). No new telemetry code is added, as Ruling 1 requires.

**Round 7 Objection 2 (the runbook contradicted the gateway docs and R1): resolved.**
- The "no cleanup is required" and "prompt a manual retry" sentences are gone.
- The runbook now cites `docs/gateway.md:15-16`. It requires a gateway lookup with the `idempotencyKey` from `billing_charge_retry_exhausted` before any void, refund or re-bill. It also says a manual cart retry or a later `renewDue` run gets a new key from the `randomUUID()` default at `src/gateway.js:17`, and names that as the accepted R1 residual. This meets Ruling 2.

**Ruling R1: all three required statements are present** in the Risks row "Cross-Invocation Duplicate Billing".

**What I verified against the codebase**
1. **Baseline:** `npm test` passes 4/4 in 47ms on Node v26.10.0 at commit 9e07ebf. Every line citation for `src/billing.js`, `src/gateway.js`, `src/errors.js`, `src/renewals.js`, `test/fake-transport.js` and `docs/gateway.md` matches the files.
2. **The problem is real:** `src/billing.js:9` makes one call with no key. Each call to `gateway.charge` mints a new key by default (`src/gateway.js:17`). `ETIMEDOUT` becomes `GatewayTimeoutError` at `src/gateway.js:23`. An HTTP 504 becomes a plain `GatewayError` at `:27`, so the fast-fail rule for 504 in FR-3 can be implemented with `instanceof`.
3. **The planned tests work:** I wrote an in-memory prototype of the specified algorithm and ran it with `node -e`, writing no files:
   - **Test 10:** with `t.mock.timers.enable({ apis: ['setTimeout'] })` and a default `sleep` that looks up `setTimeout` at call time, `settled` is false after `setImmediate`, true after `tick(100)` plus `setImmediate`, and there are 2 calls. It passes.
   - **Test 11b:** with the guard, `seen.length === 0` and the test passes. With the guard removed, the same test fails. So it fails without the fix, as Constitution §5 requires.
   - **BigInt from `random`:** a `random` that returns BigInt causes a `TypeError`, which propagates with `calls.length === 1`, as FR-6 says.
4. **Linters and formatters:** none are configured. `package.json:5` defines only `test`, and I found no lint or format config files in the repository.
5. **Every requirement can be tested as written:**
   - FR-1 to FR-6 each map to a named test in the Traceability Matrix.
   - NFR-1 is measured by the `duration_ms` that the test runner reports.
   - NFR-2 is checked by code review.
   - NFR-3 and NFR-4 are checked by the UUID regex test and the exact-payload test.
   - The jitter arithmetic is right: with `random = () => 0.5`, the first retry sleeps 50ms. The caps are 100, 200 and 400ms, so total backoff is at most 700ms.
6. **Safe to land:**
   - **New dependencies:** none. The only `package.json` change is the advisory `engines` field.
   - **Schema changes:** none. Rollback is `git revert`.
   - **Secrets:** none in the code or the fixtures.
   - **Callers:** the 3-argument call at `src/renewals.js:14` keeps working.
   - **Gates outside this repository:** gateway deduplication, same-key requests that arrive while the first is still running, checkout logger wiring, and a Node 20.11.0 CI run. Each is listed as an explicit release gate with an owner. Test 2 pins the deduplication assumption at the fake-transport boundary.
7. **File size:** `test/billing.test.js` is budgeted at about 210–235 lines, with a fallback justification comment if it goes over, which follows 02 Coding Practices §3.

Not checked:
- I did not run anything on Node 20.11.0 because no such binary is in this environment. The draft covers this with a CI release gate (Unverified Claims #6).
- The real gateway's deduplication and its handling of a same-key request while the first is still running. Neither can be verified from this repository; both are out-of-repo release gates.
- The checkout route handler, the dunning job, and any external metrics or logging pipeline. None of them are in this checkout.
- The `.council/` process files, apart from the standards and constitution quoted in this round.
- The RICE and baseline figures in Success Metrics (5,000 transactions a month, a 4.5% timeout rate). The draft labels both as unvalidated estimates, and nothing in this repository supports or contradicts them.