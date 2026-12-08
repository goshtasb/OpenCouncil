VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

Baseline I checked myself: commit `9e07ebf`, Node v26.10.0. `npm test` shows 4 tests passing, 0 failing, duration_ms 42.87 on my run (the draft says 50.2ms). The problem is real in the code. `src/billing.js:9` makes one call to `gateway.charge` and does nothing else. `src/gateway.js:23` turns `ETIMEDOUT` into `GatewayTimeoutError`, and that error reaches the caller unhandled. I did not run the draft's Test 1. That it fails today is my reading of those two lines.

1. **The claims of zero duplicate charges are false outside a single invocation.** The draft says "zero duplicate charges" (Journey 3), "No manual database cleanup is required since all attempts were linked by the single idempotencyKey" (Runbook) and "Duplicate charge probability … MUST equal 0.000%" (NFR-7). Here is what the code actually does:
   - `src/renewals.js:14` calls `chargeCustomer` without a key, so every run creates a new key.
   - After a failure the subscription stays due (`src/renewals.js:6-7`, `:18-19`), so the next day's run charges again with a new key.
   - `docs/gateway.md:15-16` says a timed-out request "may have created the charge anyway, and during their peak hours it often has", and "A request with a new key is a new charge" (`:18`).
   - So if any of the 4 timed-out attempts created a charge, the next renewal run bills the customer a second time. A customer who retries checkout by hand after the retries run out has the same problem.
   - Even a stable key would not cover this. The renewal job reruns about 24h later, and the claimed dedup window is 24h (`:16`).
   - The retries reduce this risk but do not remove it. Required change: either (a) remove the three claims and record the remaining cross-invocation risk under Risks, or (b) scope a stable renewal key and say how it handles the 24h window. Option (b) touches `src/renewals.js`, which the draft lists as out of scope. That is why I am asking the Architect below.

2. **Gateway deduplication is an unverified claim, and the test plan does not pin the behaviour this repository can pin.** The claim is `docs/gateway.md:16-18`. The draft admits that `test/fake-transport.js:8-15` ignores `Idempotency-Key`. The proposed "end-to-end integration test against the external gateway sandbox" is not in this repository and cannot gate the merge. Required change:
   - Extend `test/fake-transport.js` so it stores charges by `Idempotency-Key` and returns the original charge when a key repeats.
   - Add an outcome such as `'timeout-after-charge'` that records the charge and then throws `ETIMEDOUT`.
   - Add a test with script `['timeout-after-charge','ok']`. It asserts that the returned `id` equals the charge created on attempt 1, that the fake holds exactly one charge, and that every call sent the same `Idempotency-Key`.
   - This pins the assumed contract at our boundary. The sandbox check stays a release prerequisite with a named owner, not a pre-merge check.

3. **Retries fire back-to-back with no backoff or jitter, during the gateway's busy hours.**
   - 12-point #7 requires "bounded retries with jitter". The draft drops delay on the grounds that tests must be deterministic. 12-point #4 handles that by injecting the clock, not by removing the delay.
   - Timeouts at peak are correlated. Four immediate attempts send up to 4× the load to a gateway that is already saturated, and that makes success less likely.
   - Worst-case latency is 4 × the transport timeout, and that value is not defined anywhere in this checkout (`src/gateway.js:7` only mentions it). That cost lands on the checkout customer and stretches the sequential renewal loop (`src/renewals.js:11-21`) by up to 4×.
   - Required change: specify the backoff (base, cap, full jitter) through an injected `sleep` and `random` with real defaults. Tests inject a recorder and assert the computed delays. The PRD must also state the worst-case latency per charge.

4. **How an HTTP 504 response is handled is not decided.**
   - `src/gateway.js:27` maps a gateway HTTP 504 *response* to plain `GatewayError(status 504)`.
   - `GatewayTimeoutError` also has `status = 504` (`src/errors.js:7`).
   - FR-3 says "GatewayError (status ≥ 400 other than 504)", which leaves the 504 `GatewayError` case unspecified. It also invites a status-based predicate, which would retry that case too.
   - Required change: FR-1/FR-3 must state that the predicate is `err instanceof GatewayTimeoutError` only. They must say explicitly whether an HTTP 504 `GatewayError` and raw non-ETIMEDOUT transport errors (`src/gateway.js:24`) are retried. Add a fake-transport status outcome and a test that pins the decision.

5. **The draft promises telemetry that no requirement builds.** "Observability" promises `billing_charge_retry` and `billing_charge_retry_exhausted` events and alerts on them. But `chargeCustomer` has no logger (`src/billing.js:7`), and `renewDue`'s `log` (`src/renewals.js:9`) is never passed in. No FR and no test covers these events. This breaks Constitution §4 and the "operability is part of done" standard. Required change: either add an injected logger to `chargeCustomer` with an FR plus tests for the retry and exhaustion events and their exact fields, or delete the events, alerts and SLO section.

6. **Several NFRs cannot be tested or contradict each other, and the traceability matrix points at the wrong tests (12-point #6):**
   - NFR-1 "<1ms overhead" names no way to measure it.
   - "Suite < 150ms" and "≤ +20ms over 50.2ms" are two different budgets. A wall-clock gate on the test suite is also nondeterministic: my run took 42.87ms against the draft's 50.2ms.
   - NFR-2 "O(1) memory" and NFR-7 "0.000%" cannot be measured.
   - FR-5 and NFR-3 are traced to tests that never assert key generation. NFR-4 is traced to an "assertion on error message and payload contents" that the Test Plan does not contain.
   - Required change: remove these NFRs or give each a measurement. Every matrix row must name a test that asserts it, for example a 3-argument call whose `Idempotency-Key` header matches a UUID regex.

7. **The impact metrics have no source.** "~4.5% baseline", "5,000 requests/month", "99.95%", "reducing error budget burn by >85%" and the RICE score cite nothing. I found no data for any of them in this checkout, and "checkout service error logs" are not here either. Required change: cite a source for each number, or label it as an unvalidated estimate.

8. **The new `idempotencyKey` parameter is not validated at the trust boundary (02 Coding Practices §5; 12-point #2).** A caller passing `null`, `''` or a non-string would send a bad header. The draft also mints a key in `billing.js` while `src/gateway.js:17` already has its own default. Required change:
   - Specify that the key must be a non-empty string, otherwise `TypeError`, with a test.
   - Pick one place that mints the default key. I recommend `chargeCustomer`, because the key has to exist before the loop starts.
   - Update the JSDoc at `src/billing.js:3-6`.
   - Consider an options object instead of a 4th positional argument.

9. **Factual and documentation errors:**
   - Point 1 says the change "requires written Operator approval before merge". The Operator only approves the PRD before coding starts.
   - Every citation is a `file:///var/folders/...` link into a temporary worktree. These break once the document is committed; use paths relative to the repository root.
   - Correction to my own first check: the "12-point" references are valid. I confirmed they exist in `.council/references/review-contract.md:19-31`.

QUESTION FOR ARCHITECT: Is a stable, per-billing-period idempotency key for `renewDue` (`src/renewals.js:14`) inside the approved scope, given that exhausted retries leave the subscription due and the next run mints a new key? If it is not, is recording the remaining cross-run duplicate-charge risk as an accepted risk enough?

Not checked:
- The real gateway's dedup behaviour and the real transport timeout value. Neither is in this repository.
- The checkout handler, which is not in this checkout.
- The dunning job.
- Lint and typecheck: none is configured (`.council/config.yml` has `lint_command: ""`).
- No dependency audit was needed: `package.json` lists no dependencies.
- I did not execute any of the draft's proposed tests.