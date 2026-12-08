VERDICT: SHIP IT
OPEN OBJECTIONS: 0

Draft v9 resolves my Round 8 objection and adopts binding Ruling R8-1. I checked everything below in the read-only worktree at commit `e0995f4`. The only file I wrote was the plan-mode notes file outside the repo.

**Baseline and citations (checked against the code)**
- `npm test` runs 4 tests and all 4 pass (~48ms, Node v26.10.0). This matches the draft's Verified Baseline.
- Every file-and-line reference in the draft matches the code:
  - `src/billing.js:7-10`: the function has no retry and the key is not passed through.
  - `src/gateway.js:17`: `grep -n randomUUID` puts the default `idempotencyKey = randomUUID()` on this line, as Ruling R7-2 requires.
  - `src/gateway.js:17-28`: the charge span.
  - `src/gateway.js:23`: only `ETIMEDOUT` becomes `GatewayTimeoutError`; every other throw passes through unchanged. So the `raw_throw`, `frozen_throw`, `readonly_key_throw` and `discarding_setter_throw` fixtures do reach `chargeCustomer`'s error-handling path as written.
  - `src/errors.js:6-8`, `src/renewals.js:9-19`, `docs/gateway.md:14-19` and `docs/gateway.md:21-23` also match. `package.json` is version 1.4.0, `private`, with no dependencies.

**The key-attach-and-check step (FR-2, Rulings R6-1 and R8-1), run under strict mode with `node -e`**
- It rethrows only the plain extensible `Error`.
- It wraps all six edge cases, and `wrapped.cause === err` holds for each: primitive `'boom'`, frozen object, non-writable property, discarding setter, getter-only property, and a Proxy whose `set` trap returns false.
- Tests 8–10 would still pass if the read-back check were removed, because assignment throws in those cases. The discarding setter is the only case where the key silently goes missing, so Test 10b is the only test that fails when the check is skipped. The objection is properly locked by a test, and the draft now says plainly that getter-only and Proxy failures take the same path as Test 10.

**Backoff (FR-5, Tests 17–18), from running the formula**

| `randomFn` returns | Delays (ms) |
| --- | --- |
| 0.5 | 50, 100, 200 |
| 5 | 100, 200, 400 |
| NaN | 100, 200, 400 |
| 0 | 0, 0, 0 |
| −1 | 0, 0, 0 |

These match the acceptance criteria, and the total backoff stays within the stated 700ms.

**Other checks**
- **Renewals:** Test 24 works as described. Run 1 uses up all four timeouts, so `currentPeriodEnd` doesn't change and Run 2 sends the same `renewal:s1:<periodEnd>` key. Test 23's `{ idempotencyKey: '' }` case is consistent with Ruling R6-3: the caller's key is removed before `validateOptions` runs.
- **Thenable from `onRetry` (Tests 21–22):** calling `res.then(undefined, () => {})` means `captured[0]` is a function, and a rejected promise from an `async` `onRetry` is handled.
- **Landing safety:** no new dependencies (`node:crypto` is built in), no schema or migration, rollback is a single commit revert, no secrets. The telemetry promised (`onRetry`, and the default `renewDue` log line) is specified and has tests.

**Non-blocking note (not an objection):** a wrapped error has `name === 'Error'`. For a primitive, frozen, read-only or discarding-setter throw, `renewDue` will therefore record `error: 'Error'` and log `renewal <id> failed: Error`. That output is accurate, so Constitution Law 4 holds, but it is less specific than the original error. If it's cheap, the Lead could add a note to ADR-001 Consequences.

Not checked:
- Whether the real gateway honours the 24-hour `Idempotency-Key` dedup, or what it returns when a key is reused after a 402 or 5xx. Ruling R1 accepted this as the contract, and it stays under Unverified Claims.
- The transport timeout value, which is set on the injected transport outside this repository.
- The checkout handler and dunning job, which are not in this checkout.
- Post-implementation file lengths, including whether `test/billing.test.js` lands under 250 lines. These can only be measured after execution.
- No linter, typechecker or formatter is configured in `package.json`, so none were run.
- Node versions other than v26.10.0.