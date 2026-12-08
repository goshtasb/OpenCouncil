VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 12

What I checked, at commit `6ab10ff` without editing anything: `npm test` passes 3/3 (≈39 ms). I ran `node -e` probes against `src/kv.js`, `src/coupons.js` and `test/fixtures.js`; results are quoted in the objections. There is no lint, typecheck or format gate: `.council/config.yml:7` sets `lint_command: ""`, and the only gate is `npm test` (`config.yml:36-38`).

1. **Ruling R3 requires a shared expiry helper, and the draft keeps `previewCoupon` broken.** R3 says one helper must be used by both `redeemCoupon` and `previewCoupon`. The draft lists cart calculation as out of scope and never changes `src/coupons.js:17`.
   - I confirmed the bug: `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{"ok":true,"discountCents":750}`. The coupon expired at `1793516400000` and `NOW` is `1793534400000`.
   - The draft's own Repro Test 2 needs a preview fix, but no FR asks for one.
   - **Change:** add an FR for a single helper (e.g. `isExpired(expiresAt, now)`) that follows R3 exactly. Use it at `coupons.js:17` and in `redeemCoupon`. Add a failing-first test: `previewCoupon` on `HALLOWEEN15` at `NOW` must return `reason: 'expired'` (Constitution §5, §1).

2. **The draft's expiry rule fails open, against R3.** Risk 3 uses `typeof === 'number' ? … : Date.parse(...)`. FR-003 never says that an unparseable value counts as expired. I confirmed `NOW >= Date.parse('garbage')` is `false`, so a garbage date would be treated as "not expired".
   - **Change:** FR-003 must follow R3 word for word. `null`/`undefined` means not expired. A finite number is epoch ms. A string goes through `Date.parse`. Any other value, or a non-finite result, means expired. Add tests for a garbage string and for a non-number, non-string value (Constitution §2, fail closed).

3. **A `userId` of `'__proto__'` gets around `perUser` (security).** NFR-004 allows "standard object indexing or `Object.hasOwn`". I confirmed the risk:
   - With plain indexing, `userUses['__proto__']` reads `Object.prototype`. Under R2's `Number.isFinite` base that becomes 0.
   - Assigning `userUses['__proto__'] = 1` hits the prototype setter and stores nothing.
   - Result: 3 redemptions on `perUser: 1`, `uses = 3`, and `Object.keys(userUses) = []`. Keys like `constructor` and `toString` also read inherited values.
   - **Change:** require reads through `Object.hasOwn(userUses, id) ? userUses[id] : undefined`. Require writes through a fresh object built with a computed key (`{ ...rest, [id]: n }`), which I confirmed stores an own `__proto__` key through `kv.update`, or through `Object.defineProperty`.
   - Add tests for `'__proto__'`, `'constructor'` and `'toString'`, each with `perUser: 1`. The second call must return `user_limit_reached` (Secure by Construction: validate at the trust boundary).

4. **Limit checks in the draft don't match R1/R2.** FR-004 and FR-005 use `!== null`. FR-006 and Unverified Claim #2 use `c.uses || 0`.
   - R2 says only a finite `maxUses`/`perUser` sets a cap, and counters start from `Number.isFinite(n) ? n : 0`.
   - With `uses: "200"`, the draft's `"200" || 0` gives `"200"`, and `+ 1` gives `"2001"`, which corrupts the counter.
   - R1 also fixes the order of checks inside the closure: unknown → expired → usage → user → missing_user_id. The draft never states an order.
   - Unverified Claim #1 says "falsy", but R1 says `null`/`undefined`/`''` only. Under "falsy" a userId of `0` would be rejected.
   - **Change:** rewrite FR-004/005/006 in R1/R2 terms. Add tests for a string `uses` and for `perUser: undefined`. Add one test showing that the first failing check, in R1 order, is the reason returned.

5. **Code normalization differs from `getCoupon`, against R2 and §1.** FR-002 uses `String(code ?? '')`. `getCoupon` (`coupons.js:10`) uses `String(code)`. I confirmed `null` maps to key `coupon:NULL` in one and `coupon:` in the other.
   - **Change:** pull out one key builder (e.g. `couponKey(code)`) that both `getCoupon` and `redeemCoupon` use. Drop the `?? ''` variant.

6. **The FR-001 arity test can't pass as written.** `async function(a,b,c,d=Date.now()){}.length` is `3`, which I confirmed, not 4.
   - **Change:** either assert `typeof redeemCoupon === 'function'` plus behaviour, or assert `length === 3`. Fix the traceability row too: right now FR-001 maps to a test that doesn't check the export.

7. **Production atomicity rests on a claim I can't verify here.** `src/kv.js:17` says "Atomic read-modify-write on one key (a Lua script in production)". The draft's Risk 1 and ADR-001 repeat that as fact. No Redis client is in this repository.
   - A Lua script can't run the JS closure `fn`. So production most likely uses an optimistic WATCH/retry approach, where `fn` may run more than once.
   - **Change:** list this under Unverified Claims. Add a requirement that the closure is pure: its only side effect is assigning `outcome`, and the last run wins, as in `wallet.js:11-18`.
   - Add a test with a stub kv whose `update` runs `fn` twice and keeps the second result. It must show one increment and a matching outcome. Only the in-memory behaviour can be pinned in this repo.

8. **Retried requests aren't idempotent.** If the order call times out after the commit and checkout retries, the coupon is used twice. A `perUser: 1` customer would also get `user_limit_reached` on their own order. The fixed signature `(kv, code, userId, now)` has no idempotency key. Per Operability, retried writes must be idempotent. See Q2.

9. **Out-of-scope claims hide an unhandled failure.** The draft says compensation for cancelled orders is "handled by post-order saga workflows outside this task". I could not find any order, saga or un-redeem code in this checkout (`git ls-files`: `src/{coupons,kv,wallet}.js` only).
   - Taken at face value, a checkout where payment fails after `redeemCoupon` uses up a single-use coupon for good.
   - The feature flag `ENABLE_COUPON_REDEMPTION` and the "callers log `coupon_redeemed`" telemetry also live in callers that don't exist here.
   - **Change:** move all three into Unverified Claims, and state that this change ships no telemetry (Constitution §4). See Q2 for whether a release function is in scope.

10. **Old usage has no per-user history, and there is no backfill plan.** `WELCOME10` has `uses: 1412, perUser: 1` but no `userUses` (`fixtures.js:4`). Every customer who already used it can redeem it once more after launch.
    - The rollback section claims "zero risk" but says nothing about this gap.
    - Nothing in this repo increments `uses` today. Where the existing counts come from is unknown, so another writer could double count.
    - **Change:** add a backfill plan, or an Architect-ruled accepted risk (Constitution §8). See Q3.

11. **Some metrics and targets can't be measured.**
    - NFR-001 ("≤1.0 ms in-memory, ≤5.0 ms p99 over network") has no benchmark tool or production metric source in this repo. Network p99 also depends on infrastructure, not this function.
    - The North Star "0% over-allocation across 100% of campaign lifecycles" and "50 concurrent checkouts" (Success Metrics) don't match NFR-002's 20.
    - **Change:** keep only what a test can check: exactly one `kv.update` call per invocation and zero `kv.get` calls, asserted with a counting kv wrapper; and the 20-way race tests. Drop the latency figures or move them to a follow-up that names a measurement source.

12. **The concurrency tests are underspecified, and the matrix is incomplete.**
    - No fixture has exactly 1 remaining `maxUses` slot.
    - The `maxUses` race must use 20 distinct userIds, or `perUser: null`; otherwise per-user checks hide the result.
    - The traceability matrix leaves out the per-user race, FR-002 trim/case, the `null`-expiry and uncapped paths, and the `kv.get` read-back that R1 requires after each rejection.
    - Labelling the fixture comment as "Verified" (Unverified Claim #3) is wrong: a comment is a claim, not evidence.
    - **Change:** define the race fixtures inside each test. Add a read-back assertion for every reason. Finish the matrix.

QUESTION FOR ARCHITECT: When `perUser` is not a finite number and `userId` is `null`/`undefined`/`''`, or not a string (e.g. an object turned into `"[object Object]"`), should `redeemCoupon` still increment `userUses[String(userId)]` as R2's "increment both counters" suggests, skip the per-user increment, or reject? Should whitespace-only and non-string userIds be treated as missing?

QUESTION FOR ARCHITECT: With the Operator-fixed signature `(kv, code, userId, now)` and no order or idempotency key, is a retried call after a commit allowed to use the coupon twice? And is a matching `releaseCoupon` (compensation for failed or cancelled orders) in scope, or must the PRD record that a failed order permanently uses up the coupon?

QUESTION FOR ARCHITECT: Coupons that already have `uses > 0` have no `userUses` history (e.g. `WELCOME10`, `uses: 1412, perUser: 1`). Is a backfill required before launch, or is letting earlier redeemers redeem once more an accepted risk under Constitution §8?

QUESTION FOR ARCHITECT: R1 requires `percentOff` to be "the finite number on the coupon document". If the stored `percentOff` is missing or not finite, should `redeemCoupon` reject, and with which reason (the taxonomy has none), or commit and return it as is?

Not checked:
- The production Redis-backed kv client and any Lua or WATCH implementation (not in this checkout).
- Any checkout or order-placement caller, payment or wallet ordering, and compensation flows (none found).
- The admin tool's real `expiresAt` formats beyond the fixtures.
- Redis document size limits for a growing `userUses`.
- The persona, contract and standards files beyond the parts quoted in the prompt.
- Dependency and licence scanning: there are no dependencies, so there was nothing to scan.