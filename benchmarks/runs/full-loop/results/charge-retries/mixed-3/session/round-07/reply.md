VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**My Objection 1 from last round (Test 11b could not fail) is resolved.** I checked it myself. I built the draft's `chargeCustomer` in memory against the real `src/gateway.js` and `test/fake-transport.js`, without writing any files, and ran it on Node v26.10.0. With the `.then(undefined, () => {})` guard in place, Test 11b passes. With the guard removed, Test 11b fails (`ℹ fail 1`): the `process.on('unhandledRejection')` listener records the rejection before the `setImmediate` yield finishes.

The same prototype also passed:
- Test 10: settled is `false` after the first yield, then `true` after `tick(100)` plus a yield, with the same key on both calls.
- Test 12d: rejects with `rng failure` after exactly 1 call.
- Exhaustion: `GatewayTimeoutError` after exactly 4 calls.

The baseline `npm test` passes 4 of 4 (`duration_ms 43.3`). The problem reproduces as described: `src/gateway.js:23` maps a timeout to `GatewayTimeoutError`, and `src/billing.js:9` passes it straight to the caller.

1. **The SLI, SLO and Warning alert depend on numbers the specified telemetry never produces** (NFR must say how it is measured; Constitution §4; Operability as Part of Done)
   - **What the draft says:**
     - The Warning alert is "`billing_charge_retry` rate > 5% of total charges".
     - The SLI is "Proportion of initiated checkout charge attempts resolving successfully without terminal error", with an SLO of 99.95%.
   - **What the code shows:** The draft defines only two events, `billing_charge_retry` and `billing_charge_retry_exhausted` (FR-6). Neither the code nor the plan records total charges or successful charges:
     - `src/billing.js` currently has no telemetry.
     - `src/renewals.js:18` logs failures only.
     
     So neither the alert's denominator nor the SLI's numerator or denominator can be computed from what this change ships.
   - **A second problem:** "without terminal error" counts `CardDeclinedError` as a failure. `docs/gateway.md:22` treats a decline as final and caused by the customer. With declines counted, the 99.95% SLO measures how often customers' cards are declined, not how reliable the gateway is.
   - **Required change (documentation only, no new code):**
     - In Observability & Operability, state that total charge attempts and outcomes come from the checkout route's own request metrics, which live outside this repo.
     - Add the denominator as part of the existing Checkout Service Lead release gate (Unverified Claims §5).
     - Redefine the SLI to leave out `CardDeclinedError`. Alternatively, mark the SLO as not measurable from this repository.

2. **The runbook's "no cleanup is required" contradicts the gateway docs and the R1 residual** (Constitution §4; Operability)
   - **What the runbook says:** "No database cleanup is required within the invocation because all attempts share the single `idempotencyKey`. If retries exhaust, downstream callers should prompt the user to wait or retry with the existing cart."
   - **Why that is wrong:** `docs/gateway.md:15-16` says "The gateway may have created the charge anyway, and during their peak hours it often has." After all 4 attempts time out, a charge may exist upstream that the customer was never told about. A manual retry from the cart then gets a new key from `randomUUID()` (`src/gateway.js:17`). That is the cross-invocation duplicate the draft's own Risks table accepts under R1.
   - **Required change:**
     - Replace the sentence. The new text should say that an exhausted invocation may have left an upstream charge.
     - It should tell operators to check the gateway for the `idempotencyKey` in the `billing_charge_retry_exhausted` event before deciding whether anything needs cleaning up.
     - It should say that inviting a manual retry carries the accepted R1 duplicate-charge residual.
     
     This keeps the runbook consistent with the Risks section and does not add anything to scope.

**Not checked:**
- Node 20.11.0 support for `mock.timers.enable({ apis: ['setTimeout'] })`. No such binary exists here; the draft leaves this to an outside CI gate.
- Gateway sandbox behaviour: deduplication, and what happens when a retry with the same key arrives while the first request is still in flight.
- The checkout route handler and the external dunning job. Neither is in this repository.
- Tests 1–9, 11a and 12a–c. I did not prototype these; I only checked them by reading against `src/gateway.js` and `src/errors.js`.
- Whether the final `test/billing.test.js` fits within 250 lines.
- `.council/` contents, beyond checking that the folder exists.