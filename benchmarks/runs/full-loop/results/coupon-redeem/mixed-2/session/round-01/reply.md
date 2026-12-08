VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 10

What I checked at `4603b42`. Every source file and test file was read in full. `npm test` passes 3 of 3. The repo has no lint, typecheck or format config. I ran two reproductions with `node -e` against HEAD:
- `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }`. The ISO-expiry defect is real and already affects the published preview path.
- `previewCoupon(kv, null, …)` looks up `coupon:NULL`, because `getCoupon` runs `String(code)` (`src/coupons.js:10`). If that key exists, it previews as valid.

1. **The draft conflicts with ruling R4 and leaves a reproduced bug unfixed.** Out of Scope says "Modifying `previewCoupon` behavior or interface". R4 requires `previewCoupon` to use the shared `expiresAtMs` helper, with HALLOWEEN15 expired for both preview and redeem. Today `src/coupons.js:17` (`now >= c.expiresAt`) previews HALLOWEEN15 as live, as reproduced above.
   **Change:** move the preview expiry fix into scope, keeping the parameters and return shape unchanged. Add a test `previewCoupon HALLOWEEN15 at NOW → expired` that fails on HEAD first (Constitution Law 5).

2. **The expiry rule does not match ruling R3.** Risk 2's mitigation `typeof c.expiresAt === 'string' ? Date.parse(c.expiresAt) : c.expiresAt` does not fail closed:
   - An unparseable string gives `NaN`, and `now >= NaN` is false, so the coupon redeems.
   - Values of other types fall through unchanged.

   **Change:** specify a single pure `expiresAtMs` helper in `src/coupons.js`, defined exactly as R3 states:
   - `null` or `undefined` → no expiry.
   - A finite number → epoch milliseconds.
   - A string → `Date.parse`.
   - Any other type, or a non-finite result → expired.

   Add unit tests for `'garbage'`, `{}` and `NaN`, each giving `expired`.

3. **The FR-5 acceptance criterion is wrong under R2's evaluation order.** FR-5 says SUMMER25 resolves to `max_uses_reached`. But SUMMER25's `expiresAt` is `Date.UTC(2026, 8, 1)` (`test/fixtures.js:9`), which is before `NOW`. R2 puts `expired` before the usage limit and names SUMMER25 as the case.
   **Change:** FR-5's SUMMER25 case must expect `expired`. Use a seeded coupon that is not expired but has `uses == maxUses` for `max_uses_reached`. Add a test that pins the full R2 order:
   - `unknown_code`, then `expired`, then `max_uses_reached`, then `invalid_user`, then `user_limit_reached`.
   - Include a case that is both over `maxUses` and missing a `userId`; it must return `max_uses_reached`.

   FR-7's "immediately fails closed" must also sit after the `maxUses` check, as R2 orders it.

4. **The `userUses` handling conflicts with ruling R1.**
   - FR-8 says "record or increment `c.userUses[userId]`" for every redemption.
   - The Rollout section says `c.userUses = c.userUses || {}` runs unconditionally.
   - R1 says that when `perUser == null`, only `uses` is incremented and no `userUses` entry is created.
   - R1 also says the callback must not mutate the loaded value. It must return a new object, as `src/wallet.js:16` does.

   **Change:** make FR-8 and the Rollout section conditional on `perUser != null`. Add a STAFF20 test asserting that `userUses` is absent after redemption. Add a test that a rejected redemption leaves the stored document deep-equal to the seed.

5. **The input-validation text conflicts with R2, and NFR-4 overclaims.**
   - NFR-4 says "`code` is coerced to String". R2 says a non-string `code` → `unknown_code`. Coercion is exactly the reproduced `coupon:NULL` behaviour. `redeemCoupon` must check `typeof code === 'string'` before building the key.
   - FR-7 omits whitespace-only `userId`. R2 requires "a string with non-whitespace content".
   - NFR-4's "preventing object prototype injection or key traversal" is not delivered by trim plus uppercase. For example, `'A:B'` still produces `coupon:A:B`.

   **Change:** add `null`, `123` and `'   '` cases for `code`. Add `'   '` and `42` cases for `userId`. Delete the injection and traversal claim, or replace it with what the code actually does.

6. **Malformed numeric fields fail open, and no rejection reason exists for them.** Two examples:
   - A coupon missing `uses` gives `uses >= maxUses` as `undefined >= 500`, which is false. It then persists `undefined + 1 = NaN`. After that, `NaN >= maxUses` stays false forever, making the coupon unlimited.
   - A non-numeric `perUser`, or a stored `userUses[userId]`, behaves the same way.

   Nothing in this repo validates documents written by the admin tool. The claim at `src/coupons.js:6`, "Marketing creates them in the admin tool", cannot be verified here. Constitution Law 2 requires failing closed, but R2's closed list of reasons has no token for this case. See the first question for the Architect below.
   **Change:** once the ruling arrives, add a requirement and a test for each malformed field.

7. **Legacy per-user history is silently lost, so "zero migration" is a factual overstatement.** WELCOME10 has `uses: 1412, perUser: 1` but no `userUses` (`test/fixtures.js:4`). Every customer behind those 1412 uses can redeem it once more. The draft presents `c.userUses || {}` as safe, and the Executive Summary implies over-redemption drops to 0%.
   **Change:** state plainly in Risks and Rollout that `perUser` counts only redemptions made after deployment, because no source for backfilling exists in this repo. Restate the North Star metric to match. Or the Architect rules on a backfill (second question below).

8. **Retries are not idempotent, and there is no release path (operability standard: "make retried writes idempotent").**
   - `redeemCoupon(kv, code, userId, now)` has no order or idempotency key. A retried order placement consumes twice, which breaks FR-9's own invariant.
   - An order that fails after redemption permanently burns a `perUser: 1` quota.
   - The runbook's "administrative credit or quota increment can be issued" names a tool that does not exist in this repo.

   **Change:** follow the second question for the Architect below. Until a ruling arrives, Risks must list both failure modes, and the runbook must stop citing tooling that does not exist.

9. **The NFRs and metrics are untestable and contradict each other.**
   - The latency budgets disagree: NFR-1 says P95 ≤ 3 ms and P99 ≤ 8 ms, while the Success Metrics table says ≤ 5 ms and ≤ 10 ms.
   - "≥ 3,000/s", "heap ≤ 10 KB" and "< 25 KB" (versus "< 50 KB" in Risk 3) have no harness.
   - The traceability matrix maps NFR-1 to a functional test that measures nothing.
   - The in-memory mock yields to `setImmediate` on every call (`src/kv.js:3`), so a local timing says nothing about production Redis.
   - Risk 3 says documents "remain small". That is false for `maxUses: null, perUser != null` coupons such as WELCOME10, whose `userUses` grows with every distinct customer.

   **Change:** delete the latency, throughput and heap NFRs, or name a checked-in benchmark with fixed parameters. Correct Risk 3 to say growth is O(distinct users) and unbounded for that class of coupon.

10. **The draft promises telemetry it does not ship (Constitution Law 4), and it relies on an unverified KV claim.**
    - **Telemetry.** The Observability section says "The calling checkout service logs…". It also lists SLIs and the `SpikeInCoupon*` alerts. This repo contains no caller, logger, metrics or alerting. The proposed log line also includes `userId`.
    - **KV claim.** "a Lua script in production… Calls on the same key run one at a time" (`src/kv.js:17-19`) is a claim I cannot verify from this repository, and FR-9 correctness depends on it. The draft defers the check to "staging Redis", which is also outside this repo.

    **Change:**
    - Mark the logging, SLIs and alerts out of scope, and state that `redeemCoupon` emits nothing.
    - Add a contract test in the repo that pins the `kv.update` semantics `redeemCoupon` relies on:
      - Calls on the same key are serialized.
      - A callback returning `undefined` leaves the key unchanged and does not create a missing key.
      - The stored value is a copy, not the callback's object.
    - List the production Lua parity as an open dependency, not as verified.

QUESTION FOR ARCHITECT: When a coupon document holds a malformed numeric field, which reason token should `redeemCoupon` return? The cases are: `uses` missing, non-finite or not an integer; `maxUses` or `perUser` not `null`, not finite or below 0; or `userUses[userId]` not a non-negative integer. R2's closed list has no token for this. Should these fail closed as a new `invalid_coupon` reason (evaluated right after `unknown_code`), or should a missing `uses` be treated as 0 and the other cases fail closed under an existing token?

QUESTION FOR ARCHITECT: The Operator-specified signature `redeemCoupon(kv, code, userId, now)` has no order or idempotency key. Two options:
- **(a)** Accept that a retried order placement double-redeems, and that a failed order burns the quota, documented as a known risk.
- **(b)** Add an optional fifth parameter, `orderId`, stored on the same document as `redemptions[orderId]`, so a repeat call returns the original outcome without incrementing. A matching `releaseCoupon` would not be added in this change.

Which one applies? And is a backfill of legacy `userUses` (objection 7) in or out of scope?

Not checked: production Redis and the Lua `update` implementation; the admin tool and its document validation; any checkout or order service that calls these functions; `.council/` contract files other than what was supplied in the prompt; dependency CVEs (the repo has no dependencies and no lockfile, per `package.json:1-6`).