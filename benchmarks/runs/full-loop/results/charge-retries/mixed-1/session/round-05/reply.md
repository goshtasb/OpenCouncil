VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**What I checked at `8d8d50d`, on Node v26.10.0.**

- **Baseline suite.** `npm test` passes 4 tests with 0 failures and `duration_ms` 43.2. That is consistent with the draft's "~46 ms".
- **Baseline claims in the draft.** All of these match the code:
  - `src/billing.js:7-10` makes a single attempt with no key.
  - `src/gateway.js:17` defaults the key to `randomUUID()`.
  - `src/gateway.js:23` maps `ETIMEDOUT` to `GatewayTimeoutError`.
  - `src/errors.js:3-11` defines the error class hierarchy.
  - `src/renewals.js:11,14,19` matches what the draft cites.
  - `docs/gateway.md:15-18,22-23` matches the quoted text.
  - `package.json` has no dependencies.
- **Inline prototype of the FR-2 algorithm** (run with `node -e`; nothing written to disk):
  - `random: () => 0.5` gives delays 50 and 100, matching Test 14.
  - Out-of-range `random` returns are handled: `Infinity` gives 99, and `NaN`, `undefined` and `-1` all give 0.
  - The Test 21 pattern passes without hanging: `t.mock.timers.enable({ apis: ['setTimeout'] })` plus `setImmediate(() => tick(99))`. The retry's `setTimeout` is registered in microtasks before the `setImmediate` callback runs.
- **Round 4 objections.** Both are resolved by the FR-5 rewrite, FR-2.1a, and Tests 3, 9, 10, 11 and 18.

---

**1. "Universal" key attribution can't be implemented for some rejections, and the most common unknown-outcome case besides a timeout is untested (Constitution §2, §3, §4; 02 Coding Practices §5).**

The draft requires that every `gateway.charge` rejection carry the key:
- In Scope: "Whenever `gateway.charge` rejects with an error … MUST attach `err.idempotencyKey`".
- Metric: "**100%** of errors originating from gateway calls carry `err.idempotencyKey`".

But the client passes through any non-timeout transport rejection unchanged (`src/gateway.js:24`, `throw err`). The transport contract (`src/gateway.js:6-7`) only defines the shape of the `ETIMEDOUT` rejection; nothing constrains the others. Two gaps follow:

- **(a) Not implementable as written.** `src/billing.js:1` is `'use strict'`. In strict mode the assignment `err.idempotencyKey = key` itself throws when the rejection isn't an extensible object. I ran this and got:
  - `TypeError: Cannot create property 'idempotencyKey' on string 'ECONNRESET'`
  - `TypeError: Cannot add property idempotencyKey, object is not extensible` (a frozen `Error`)
  - `TypeError: Cannot set properties of null`

  In each case the caller gets a `TypeError` instead of the gateway's error, and no key. The 100% metric is false for these inputs, so the requirement is untestable as written.
- **(b) No test for a raw transport error.** A plain `Error` such as `code: 'ECONNRESET'` (connection reset after the request was sent) is the most likely unknown-outcome case after a timeout. It is not a `GatewayError`. FR-5 only lists `CardDeclinedError` and `GatewayError` (400/409/500), and `test/fake-transport.js` cannot produce this kind of rejection. So nothing pins that such an error is not retried (Ruling R1: only timeouts are retryable) and still carries the key.

**Change required:**
1. Add an FR-5 clause for rejections that cannot hold the key. If `gateway.charge` rejects with a non-object or a non-extensible object (check `err === null || typeof err !== 'object' || !Object.isExtensible(err)`), `chargeCustomer` MUST reject with a new `GatewayError('gateway call failed')` that has `cause: err` and `idempotencyKey` set, and make no further calls. If the Lead wants another wrapping shape, any concrete, testable rule is acceptable.
2. Add a `'reset'` outcome to `test/fake-transport.js`, additively, which rejects with an `Error` whose `code` is `'ECONNRESET'`.
3. Add two tests to `test/billing.test.js`:
   - `['timeout', 'reset']`: rejects with that same `Error`, `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`, and `t.calls.length === 2`.
   - A transport that rejects with a primitive or frozen value: rejects with `GatewayError`, `err.cause` is the original value, `err.idempotencyKey` is a string, and `t.calls.length === 1`.
4. Update the Traceability Matrix, the test counts (23 → 25), and the claims that cite 23 tests (NFR-2 and the Regression gate).

---

**Not checked:**
- The ADR-001 and `docs/gateway.md` deliverables don't exist yet. I only reviewed the draft's description of them, not their final text or line counts.
- I prototyped Test 23 (renewal under mock timers, `tick(1000)`) only by reasoning; I ran the same mechanism in the Test 21 prototype.
- I did not measure the ≤150 ms suite gate against a 23–25 test suite.
- I could not check from this repository whether any upstream checkout handler or real transport exists, or how its rejections are shaped (UC-05).
- I did not search for an ESLint, typecheck or format configuration (`ls -a` at the root shows only `.council`, `docs`, `src`, `test` and `package.json`).