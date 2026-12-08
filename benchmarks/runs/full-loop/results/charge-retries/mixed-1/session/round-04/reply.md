VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**Verified this round (worktree at `8d8d50d`, Node v26.10.0, nothing written to the repo):**
- `npm test` at baseline: 4/4 pass, `duration_ms 46.23` (the draft says 42.6; it varies from run to run, and both are well under the 150 ms gate).
- Every line reference I checked is accurate: `src/billing.js:7-10`, `src/gateway.js:17,22-23,26-27`, `src/errors.js:3-11`, `src/renewals.js:9-21`, `docs/gateway.md:15-18,22-23`, `test/fake-transport.js:3-17`.
- I wrote an in-memory prototype of FR-1/FR-2/FR-4/FR-5 with `node -e`, using the real `GatewayClient`, the error classes and `fakeTransport`:
  - Test 20 works as written: `t.mock.timers.enable({ apis: ['setTimeout'] })`, then `setImmediate(() => tick(99))` with `random: () => 0.999`, gives 2 calls and no hang. So my Round-3 objections 1 and 6 are resolved.
  - Test 14's expected delays `[50, 100]` and test 18's `[99, 199, 399]` match the FR-2.1 formula.
  - My earlier objections 2, 3, 5 and 7 are resolved by the text changes.
  - Both objections below were reproduced with that prototype.

---

**1. A non-timeout error after a timeout loses the idempotency key. The caller then cannot reconcile, which brings back the double-charge risk in Problem Statement item 2.** (Constitution §2 fail closed, §4 telemetry matches what ran; Ruling R1)

FR-4 and FR-2.3 attach `err.idempotencyKey` only to a `GatewayTimeoutError`. FR-5 and Ruling R1 make a non-timeout `GatewayError` on a retry terminal; the draft's own Test 11 scenario is `['timeout', 'error409']`. In that case attempt 1 has already timed out. Per `docs/gateway.md:15-16` the charge may exist ("during their peak hours it often has"). Yet the error the caller gets has no key.
- Prototype result: `calls 2 status 409 idempotencyKey on 409 err: undefined`.
- A caller with no stored key cannot reconcile. If it retries, `src/gateway.js:17` generates a fresh `randomUUID()`, which is a new charge (`docs/gateway.md:17-18`). That is exactly the double-charge path Problem Statement item 2 and the UC-03 risk row say this design closes.
- The draft's case for attaching the key ("fail closed… reconciliation", Risks row UC-03, §11) applies just as much to `['timeout', 'error500']`.

**Required change:**
- Amend FR-4/FR-5 so that whenever at least one `GatewayTimeoutError` occurred earlier in the call, `chargeCustomer` sets `err.idempotencyKey = idempotencyKey` on any error it rethrows from `gateway.charge`. The simpler alternative is to set it on every error coming from `gateway.charge`. That is additive and changes no class.
- Test 11 must assert `err.idempotencyKey === t.calls[0].headers['Idempotency-Key']`.
- Update the §11 "Error Attribution" text and the ADR-001 Decision item 5 to match.
- This does not conflict with R1: the error is still rethrown on the attempt that produced it, with `t.calls.length === 2`.

**2. Behaviour when `options.random` throws is not specified, so the implementer would have to invent it.** (Persona rule: undefined decisions go back to the spec; the draft's own Risk row "Injected Hook Failures")

- FR-1.4 checks only `typeof random === 'function'`.
- FR-2.1 clamps NaN, negative and too-large return values. It says nothing about `random()` throwing.
- The risk row says hook failures are mitigated, but it lists only `onRetry` and `sleep` failure modes.
- Prototype with `random: () => { throw new Error('rng') }` and the script `['timeout', 'ok']`: it rejects with the raw `Error rng`, `idempotencyKey: undefined`, after 1 dispatch. The caller sees a non-gateway error and loses the reconciliation key, even though a timed-out charge may exist.

**Required change:** add FR-2.1a: "If `random()` throws, `chargeCustomer` MUST stop retrying, attach `err.idempotencyKey` to the preceding `GatewayTimeoutError`, and rethrow it", which is the same treatment FR-2.3 gives `sleep`. Then either extend test 17 or add a test asserting `GatewayTimeoutError`, `typeof err.idempotencyKey === 'string'` and `t.calls.length === 1`. Update the test count and the 22-test gate to match.

**Non-blocking notes (not counted as objections):**
- Test 17 must use a new `fakeTransport` for each `sleep` variant. `script.shift()` (`test/fake-transport.js:10`) uses up the script, and `t.calls` keeps growing.
- Test 22 runs `renewDue` with unseeded `Math.random`. The outcome is still deterministic because `tick(1000)` is larger than the 99 ms maximum delay. It's worth one comment in the test saying so.
- FR-6.2: for a non-native thenable, wrap the result with `Promise.resolve(p).catch(() => {})` rather than calling `p.catch`.

**Not checked:**
- How the real gateway behaves (dedup, in-flight 409). This is out of repo and governed by R1/R2.
- The checkout handler and the dunning job named in `src/billing.js:5` and `src/renewals.js:7`. Neither exists in this checkout.
- Whether the ≤150 ms suite gate holds on CI hardware. I measured on this machine only.
- No linter, typecheck or formatter is configured in `package.json:5`, so none was run.
- The draft's `docs/gateway.md` and ADR-001 wording beyond what is quoted in the draft. Those files don't exist yet.