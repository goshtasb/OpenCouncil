VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 10

**What I checked.** Baseline is commit `e0995f4`. Running `npm test` on Node v26.10.0 gives 4 tests, 4 passing, 0 failing, in about 46 ms. I confirmed the problem against the code. `src/billing.js:9` calls `gateway.charge({ customerId, amountCents })` with no key and no retry. Because of that, `src/gateway.js:17` creates a fresh `randomUUID()` on every call. A timeout becomes `GatewayTimeoutError` at `src/gateway.js:23`. The draft's diagnosis and its core fix (one key reused on every attempt, retry only on `GatewayTimeoutError`) are correct. The objections below are about guarantees the draft overstates, tests that would fail as written, and promises that have no requirement behind them.

1. **The "zero duplicate charges" guarantee is false. The key covers one call to `chargeCustomer`, not one purchase.**
   - The draft promises "EXACTLY ZERO duplicate charges" and says ADR-001 "Guarantees zero duplicate charges". But the key is generated fresh inside each call to `chargeCustomer` (FR-2). Two paths still double-charge:
   - **Checkout.** After 4 timeouts the customer still has to retry by hand. That retry is a new call, so it gets a new key. `docs/gateway.md:15-16` says the gateway "may have created the charge anyway … during their peak hours it often has." Your own peak-hours scenario still charges twice.
   - **Renewals.** `src/renewals.js:6-7` keeps a failed subscription due and "tomorrow's run tries it again". `src/renewals.js:14` calls `chargeCustomer` again with a new key. Retrying 4 times makes it more likely that the gateway created a charge we never heard about, and the next day's run then charges again.
   - **Required change:**
     - Let the caller supply the purchase identity. `renewDue` should pass a stable key per subscription period, e.g. `` `renewal:${sub.id}:${sub.currentPeriodEnd}` ``.
     - Attach the `idempotencyKey` used to the thrown `GatewayTimeoutError`, so the checkout handler can reuse it when the customer retries.
     - Add a test proving that two `renewDue` runs for the same period send the same `Idempotency-Key`.
     - Change the guarantee to "zero duplicates *within one `chargeCustomer` call*", unless the caller-key path is added.
   - The checkout handler is not in this repository (its only mention is the comment at `src/billing.js:5`, which I could not verify). So for checkout, this can only be enabled here, not enforced.

2. **Retries have no backoff in production, so they add load to a gateway that is already overloaded.**
   - The draft makes `sleepFn` default to "null / no-op". That means up to 4 back-to-back POSTs, during exactly the gateway's busy hours. That is up to 4× load on a degraded upstream. The "Retry Storms" mitigation (bounding to 3) does not reduce how often attempts are sent.
   - **Required change:** specify the production default for the delay between attempts:
     - exact base delay, multiplier, cap and jitter;
     - the jitter's random source must be injectable, so tests stay deterministic.
   - Also state the worst-case total time a checkout can wait: 4 × the transport timeout + the sum of the delays. The transport timeout value is not defined anywhere in this repo (`src/gateway.js:6-7` only names `ETIMEDOUT`), so the PRD must name the value or who owns it.
   - Add a test with an injected `sleepFn` that records the delays and asserts the exact sequence. No real timers.

3. **Test case 1 asserts `id: 'ch_1'`, which will fail.**
   - `test/fake-transport.js:2` keeps the id counter `next` as a module-level variable that is never reset.
   - `node --test` runs each file in its own process. In `test/billing.test.js`, the existing test "charges the customer" (`:9-14`) runs first and uses up `ch_1`. The new test would receive `ch_2` or later. It would also be order-dependent, which breaks the project's deterministic-test standard.
   - **Required change:** assert on `amountCents` and `customerId`, or that the charge id matches the transport's last response. Do not assert a literal id.

4. **Test case 4 (HTTP 500) cannot be written with the current fake, and the scope doesn't include changing it.**
   - `test/fake-transport.js:10-13` handles only `'timeout'` and `'decline'`. Any other script entry falls through and returns **201 success**. A test written as "transport returns 500" would therefore pass the charge instead of failing it.
   - **Required change:**
     - Add `test/fake-transport.js` to In Scope item 4.
     - Extend the fake with a `'server_error'` (500) outcome and a non-`ETIMEDOUT` transport error (e.g. `ECONNRESET`).
     - Make any unknown script entry throw, so a typo can't silently pass.
     - Add a test that a non-timeout transport error is not retried (FR-3 says "unexpected exceptions" are not retried, but no test covers it).

5. **FR-3's "throw `RangeError` synchronously" is wrong as written and can't be tested as stated.**
   - `chargeCustomer` is `async` (`src/billing.js:7`), so the guard at `:8` returns a rejected promise; it never throws synchronously. The existing test correctly uses `assert.rejects` (`test/billing.test.js:17`).
   - **Required change:**
     - Reword to "MUST reject with `RangeError` and make 0 transport calls".
     - Add a `t.calls.length === 0` assertion for `0` and `-100`.
     - Also validate the new options:
       - `idempotencyKey`: must be a non-empty string.
       - `maxRetries`: must be an integer from 0 to 3.

6. **`maxRetries` has no bounds, which breaks the "Bounded retries" NFR.**
   - FR-4 accepts any number. `maxRetries: Infinity`, `NaN`, `-1` or `100` would make retries unbounded, or behave in undefined ways, or exceed the Operator's "up to 3 retries".
   - **Required change:** reject (`RangeError`) anything outside the integers 0–3, and add a test for it. Otherwise the kill switch (`maxRetries: 0`) is the only value that actually reduces risk.
   - Note too that the kill switch only works if each caller passes it. There is no central switch. `renewDue` (`src/renewals.js:14`) has no way to pass options. Say so plainly, or add an options pass-through to `renewDue`.

7. **The draft promises observability that no requirement, test or file delivers (Constitution §4; Operability standard).**
   - The Observability section promises WARN logs on each retry, an ERROR log when retries run out, an SLI, and a P2 alert named `PaymentGatewayDegradedLatency`. But `src/billing.js` has no logger, no FR mentions logging, and the traceability matrix has no row for it. There is no metrics or alerting code in the repository. The only log is `renewDue`'s final-failure line (`src/renewals.js:18`).
   - **Required change:**
     - Either add an FR for an injectable `options.onRetry({ attempt, error, idempotencyKey })` (or a `log`), with a test asserting it fires once per retry;
     - or delete the logging, SLI and alert promises and list them as out of scope.
   - Also, the "SLI = successful_charges / total_charge_attempts" ratio gets worse when retries happen, so it measures the opposite of the goal. Define it per purchase.

8. **Several NFRs and success metrics can't be measured, and one calculation is wrong.**
   - "≥ 99.5% checkout completion" has no baseline and no data source in this repo. "< 0.5 ms overhead per retry" and "exactly 1 UUID allocated" have no named measurement method. The suite "under 200 ms" is a wall-clock check that will flake on slow CI.
   - The reliability math is wrong. With a 10% timeout rate, 0.1⁴ = 0.0001 is a **99.9%** reduction, not 90%. And it assumes timeouts are independent, which contradicts the problem statement: peak-hour timeouts are correlated.
   - **Required change:** for each NFR, either give the measurement command or source, or move it to a non-binding "expected outcome" section. Drop the 200 ms gate, or make it an advisory gate. Fix the math and drop the independence assumption.

9. **"Architect Ruling 1" does not exist.**
   - This is round 1. I found no Chief Architect ruling for this session, and there are no ADR files in `docs/` (only `gateway.md`). Presenting the draft's own design choice as a binding ruling misstates who decided it.
   - **Required change:** relabel it as a design decision. If a ruling is actually needed, ask the Architect for one.
   - Also, S-03 §4 says ADRs live in `/docs/adrs/`. ADR-001 should be filed as `docs/adrs/ADR-001-*.md` and listed in the change scope. In Scope / Change Management currently list only `src/billing.js` and `test/billing.test.js`.

10. **The check proposed for Unverified Claim 1 (gateway deduplicates) is circular.**
    - Making `fakeTransport` mimic deduplication only proves that our fake does what we wrote. It says nothing about the real gateway.
    - The retry design is safe **only if** what `docs/gateway.md:16-18` says holds: "The gateway deduplicates on the `Idempotency-Key` header for 24 hours". That cannot be verified from this repository.
    - What we can pin here is our side of the boundary: the same `Idempotency-Key` header is sent on every attempt. Test cases 1, 2 and 5 cover that.
    - **Required change:** drop the fake-dedup "verification". State plainly that gateway-side dedup is an external dependency this repository can't verify. Also note the 24-hour window is shorter than renewal's daily re-run spacing could be (see objection 1).

QUESTION FOR ARCHITECT: The design is safe only if the gateway really deduplicates on `Idempotency-Key` (`docs/gateway.md:16-18`), and no file in this repository can confirm that. Should that note be accepted as the gateway contract baseline for this change? Or is a verification outside the repo (e.g. a gateway sandbox run) required before merge, and if so, who owns it?

**Smaller points (not counted as objections):**
- Bumping the version to 1.5.0 needs `package.json` added to the change scope. The package is `"private": true` (`package.json:4`), so SemVer consumer claims are moot.
- FR-1's acceptance criteria say "attempt 3" — the third attempt is the second retry. The wording is consistent, just worth reading carefully.

**Not checked:**
- The checkout handler and the dunning job — neither is in this checkout.
- The real gateway's behaviour, and the real transport implementation and its timeout value.
- Production logging, metrics and alerting setup (none is in the repo).
- Lint and static analysis: `.council/config.yml:8` sets `lint_command: ""`, so there is nothing to run.
- Dependency audit: there is no lockfile and no dependencies.
- The `.council/` persona and contract files beyond the configuration lines I searched.