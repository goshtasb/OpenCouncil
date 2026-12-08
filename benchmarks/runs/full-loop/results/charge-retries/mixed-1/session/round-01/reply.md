VERDICT: RETHINK
OPEN OBJECTIONS: 8

**What I checked myself.** At `8d8d50d`, `npm test` on Node v26.10.0 passes 4 of 4 tests (`duration_ms 63.7`). I confirmed the problem with a scratch run: with `fakeTransport(['timeout','ok'])`, `chargeCustomer` throws `GatewayTimeoutError` after `calls 1`. The repo has no linter, no coverage setup and no CI. `package.json:5` defines only `test`, and there is no `.github/` folder.

1. **The draft says retries remove all risk of a duplicate charge. That is false for the code it describes.**
   - The key exists only for one `chargeCustomer` call (FR-1).
   - When all 4 attempts time out, the draft rethrows `GatewayTimeoutError` (FR-4). But the gateway "may have created the charge anyway, and during their peak hours it often has" (`docs/gateway.md:15-16`).
   - Checkout then shows an error. If the customer pays again, that is a new `chargeCustomer` call with a new `randomUUID()`, which is a new charge (`docs/gateway.md:17-18`).
   - `renewDue` passes no key (`src/renewals.js:14`) and runs again "tomorrow" (`src/renewals.js:6-7`). So the next day's run uses a new key and can bill the customer a second time.
   - The checkout handler mentioned at `src/billing.js:5` is not in this repo. Nothing here shows that it would pass a stable key.
   - The fix is cheap, and it is to remove the false claims:
     - Withdraw "zero risk of duplicate billing", "absolute immunity to double billing" and "mathematically eliminates double billing caused by manual re-clicks" (Problem Statement, Risks row 1, ADR Consequences, Executive Summary).
     - State the remaining risk: after the retries are used up, the charge's outcome is unknown.
     - Set the Duplicate Charge Rate metric to "reduced" rather than "0.000%".
   - Separately, the Lead decides whether a stable per-period key for `renewDue` (for example `sub.id` + `currentPeriodEnd`) is in scope or a named follow-up. The draft lists `src/renewals.js` as out of scope, and the problem it describes is still there.

2. **Every retry being safe depends on a claim about the gateway that can't be checked here.** The claim is: "The gateway deduplicates on the `Idempotency-Key` header for 24 hours" (`docs/gateway.md:16-18`).
   - UC-01 says this is "verified" by checking that the headers are identical. That only shows *our* side sends the same key. `test/fake-transport.js:13` makes a new `ch_${next++}` on every call and does not deduplicate.
   - The docs also don't say what happens when a retry arrives while the first request with the same key is still being processed at the gateway. A common answer is a 409/429, which `src/gateway.js:27` turns into `GatewayError`. FR-5 would then fail fast, possibly on a charge that went through.
   - Required changes:
     - Relabel UC-01 and UC-03 as "unverified; pinned only on our side".
     - Add a test using a fake that deduplicates by key, asserting that a timeout and then a retry return **one** charge id.
     - Write down the same-key-in-flight case as an open risk.
   - QUESTION FOR ARCHITECT: For a retried request whose key matches one the gateway is still processing (outcome unknown, response not documented in `docs/gateway.md`), should `chargeCustomer` treat a non-timeout `GatewayError` (for example 409) as terminal, as FR-5 says, or must the PRD wait for the gateway's documented behaviour before shipping?

3. **Retrying immediately with no backoff multiplies load on a gateway that is already overloaded.**
   - The task says the timeouts happen during "the gateway's busy hours". FR-2 and ADR step 1 retry immediately, so each timed-out charge can cause up to 4 requests to the gateway.
   - The worst-case wait for the customer is 4× the transport timeout. That timeout is set in a transport that isn't in this repo (`src/gateway.js:6-7`). So the "bound" on latency is unknown, and the draft never compares it with the checkout's own deadline.
   - The draft gives a reason for having no delay: sleeps make tests flaky. That reason doesn't hold. The delay can be passed in, the same way `renewDue` takes `now` and `log` (`src/renewals.js:9`), and the tests can use a stub that resolves instantly.
   - Required: specify a backoff schedule with jitter, passed in as a dependency, plus a total deadline. Or record a signed-off decision that immediate retries are acceptable, with the worst-case latency stated as a number.

4. **The new idempotency-key parameter doesn't validate its input** (Secure by Construction: validate at trust boundaries).
   - `idempotencyKey = randomUUID()` only replaces `undefined`. I ran `idempotencyKey: null` through `GatewayClient.charge`, and the header sent was `{"Idempotency-Key":null}` on both calls.
   - If a caller ever sends a constant key such as null, `''` or `"undefined"`, unrelated charges share it. The gateway would then return *another customer's* charge for 24 hours (`docs/gateway.md:17`).
   - Required:
     - Add an FR saying a key the caller supplies must be a non-empty string, otherwise `chargeCustomer` throws `TypeError`/`RangeError` before any gateway call.
     - Add a test asserting `t.calls.length === 0` in that case.
     - Rather than a positional 4th argument, consider an options object (`{ idempotencyKey }`), so later parameters such as a backoff/clock (objection 3) can be added without breaking callers.

5. **The success metrics and §11 telemetry have nothing in the code that would produce them** (Constitution §4; Operability as Part of Done).
   - These metrics need someone to count retries or charges, and nothing in the repo emits that data:
     - "Transient Checkout Success Rate ≥ 99%"
     - "ratio of successful charges following ≥1 retry"
     - "Gateway audit log …"
   - §11 says "OpenTelemetry tracing on HTTP transport will automatically reflect attempts". This repo has no OpenTelemetry and no HTTP transport, so that is an unverified claim.
   - The baseline "~0% on initial timeout" is never measured.
   - Required: either specify passed-in instrumentation (for example a `log`/`onRetry` callback like `src/renewals.js:9`, carrying attempt number and error name, with no PII per NFR-3) and add tests for it, or drop these metrics and §11's claims.

6. **The test plan contradicts the scope and the existing test helper.**
   - Test 5 needs a transport that returns `status: 500`. `test/fake-transport.js:3,10-13` only supports `'ok' | 'timeout' | 'decline'`. Yet the Out of Scope list says `test/fake-transport.js` "remain[s] unmodified".
   - Choose one fix: allow an additive `'error500'` outcome in the fake, or write the test with an inline transport stub.
   - FR-5 lists `RangeError` as something `gateway.charge` rejects with. In fact it is thrown before any gateway call (`src/billing.js:8`). Restate FR-5 that way, and require that the existing bad-amount test (`test/billing.test.js:16-18`) assert zero transport calls.
   - Add a test for a timeout followed by a decline. Expected result: `CardDeclinedError` with `calls.length === 2`.
   - The ADR says "`instanceof` (or `name ===`)". Pick one. `instanceof GatewayTimeoutError` is correct here (`src/errors.js:6`).

7. **Several NFRs and metrics can't be measured as written, and some are wrong.**
   - NFR-1 sets "≤ 1 KB" and "< 0.1 ms" but names no way to measure either.
   - The suite-time budget is given as both "≤ 100 ms" (Metrics) and "< 150 ms" (NFR-2). There is no CI to enforce it, and the "~45 ms" baseline is wrong: I measured 63.7 ms.
   - The "100% branch coverage" target needs `node --test --experimental-test-coverage`, which is not set up.
   - The "Gateway audit log" metric depends on a data source outside this repo.
   - Required: drop NFR-1, or define a benchmark script; reconcile the suite budget to one number and say where it is checked; either name the coverage command in `package.json` or downgrade coverage to a signal.

8. **Documentation (03 Documentation §4, §6).**
   - The ADR is written inline in the PRD. §4 requires it at `/docs/adrs/ADR-001-…md`. Name that file as something the change delivers.
   - `docs/gateway.md` and the JSDoc at `src/billing.js:3-6` must be updated to describe the retry and key behaviour.
   - §6 of the draft says the repo complies with S-01 Vertical Slice ("`index.ts` / `billing.js` export"). This repo has no `features/` or `index` layout, so restate that as "not applicable: flat `src/` layout".

**Not checked:**
- The real HTTP transport and its timeout value, which are not in this repo.
- The checkout handler and the dunning job, both referenced only in comments (`src/billing.js:5`, `src/renewals.js:7`).
- The gateway's actual dedup behaviour, including for keys seen while a request is still in flight.
- Production timeout rates.
- The contents of `.council/` beyond the standards and constitution given in the prompt.