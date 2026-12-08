VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

**What I checked.** At commit 13bb8fe, `npm test` passes 3 of 3 on Node v26.10.0. The ISO-expiry bug is real: `NOW` is `1793534400000`, `NOW >= '2026-11-01T07:00:00.000Z'` gives `false`, and `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }` today (`src/coupons.js:17`). The draft's line references are correct, give or take a line (`kv.update` runs from `src/kv.js:21` to `:32`).

1. **The per-user limit can be bypassed with the userId `__proto__`, `constructor` or `toString` (Constitution §2, §9; NFR-02).**
   - FR-06 requires `c.userUses = c.userUses || {}` and `(c.userUses?.[userId] || 0) >= c.perUser`.
   - I ran that exact logic against `createKv` with `perUser: 1`. Each of those three userIds succeeded 3 times out of 3.
     - For `__proto__`, the write is silently dropped (`userUses: {}`).
     - For `toString`, the stored value became `"function toString() { [native code] }111"`. A string compared with a number gives `NaN`, so the check never trips.
   - NFR-02's `Object.create(null)` option does not help. `kv.get` and `kv.update` clone values with `structuredClone` (`src/kv.js:13,25,27`), and I confirmed that `structuredClone` drops the null prototype.
   - **Required:**
     - Read the count with `Object.hasOwn(c.userUses, key) ? c.userUses[key] : 0`.
     - Require it to be a non-negative safe integer. If it is not, fail closed with a defined reason.
     - Require `userId` to be a non-empty string. Otherwise return `user_required`.
     - Remove the `{}`/`Object.create(null)` either/or from NFR-02.
     - Add a test that redeems with each of the three userIds against `perUser: 1` and expects exactly one success each.

2. **The timestamp parser has no defined behaviour when parsing fails (Constitution §2).**
   - Risk 3 says "`Date.parse(val)` or `Number(val)`" but never says which one applies when.
   - I measured `Date.parse('not a date')` and `Date.parse('1793534400000')`: both give `NaN`. `now >= NaN` is `false`, so a malformed `expiresAt` would be treated as never expiring. That is the same defect class the draft is fixing.
   - **Required:** spell out `isExpired`:
     - a finite number is used as-is;
     - a string goes through `Date.parse`;
     - anything else, or a non-finite result, makes the coupon unusable (rejected with `'expired'` or a new `'invalid_coupon'`, chosen explicitly).
   - Test this in both `previewCoupon` and `redeemCoupon`.

3. **The order of the checks is undefined, and Journey 3 contradicts FR-03.**
   - `SUMMER25` expired on `Date.UTC(2026,8,1)` and has `uses: 200 / maxUses: 200` (`test/fixtures.js:9`). At `NOW` it fails both checks.
   - Journey 3 says it returns `max_uses_reached`. FR-03 and test #5 say `expired`.
   - **Required:** add an FR fixing the order: unknown → expired → max_uses → user_required → per_user. Correct Journey 3 to match, or use a fixture that is exhausted but not expired.

4. **The draft says previewCoupon does not change, but it does (Constitution §7, Guardrail 3).**
   - FR-03 deliberately changes what `previewCoupon` returns for `HALLOWEEN15` (from `ok:true` to `expired`).
   - Guardrail Metric 3 ("Zero breaking changes to `previewCoupon`") and Constitution compliance item 7 ("maintain signature and behavior") both say otherwise.
   - **Required:** rewrite both to say "signature unchanged; behaviour corrected for ISO `expiresAt` (bug fix, FR-03)". Make the red-first test #2 an explicit preview assertion on `HALLOWEEN15` at `NOW`.

5. **The race safety depends on a production claim this repository cannot verify.**
   - `src/kv.js:6` says "Same interface as the Redis-backed one in production". `src/kv.js:17` says "Atomic read-modify-write on one key (a Lua script in production)".
   - No Redis adapter is in this checkout. FR-07 and the Risk 1 mitigation are only correct if that claim holds, and the draft's "Unverified Claims" section does not list it.
   - **Required:**
     - List both claims as unverified.
     - Scope FR-07 to the `kv.update` contract.
     - Add a contract test that pins the serialization of `update` on one key, so any adapter has to pass it. For example, `test/kv.test.js` would run N concurrent `update`s that each increment a counter and expect exactly N.

6. **The telemetry described is not built anywhere (Constitution §4; Operability as Part of Done).**
   - The Observability section names `coupon_redemption_total{...}` and `coupon_redemption_duration_ms`. No FR implements them, and I found no metrics or logging facility anywhere under `src/`.
   - **Required:** either remove the metric names and say the structured `{ok, reason}` return is the only signal this change ships, or add an FR with an injected metrics sink and a test for it. Adding a sink must not add a dependency (NFR-04).

7. **The latency requirements cannot be tested and contradict each other.**
   - Guardrail 1 says p99 < 5 ms, or < 15 ms in a "Redis network simulation". No such harness exists in the repo. NFR-01 says < 2 ms.
   - A timing assertion in `node --test` would be flaky, which breaks the Deterministic Tests standard.
   - **Required:**
     - Drop the latency numbers, or name a non-gating benchmark with its exact command.
     - Keep "exactly one `kv.update` and zero `get`/`set` per redemption". Make it testable with a counting wrapper around `createKv` that is asserted in a test.
     - Add a traceability row for NFR-01, NFR-02 and NFR-06.

8. **Usage is recorded for every user on one key, and the draft does not acknowledge the cost.**
   - FR-06 adds `userUses[userId]` on every redemption, including coupons with `perUser == null` such as `STAFF20`.
   - For `WELCOME10` (1,412 uses, `test/fixtures.js:4`) the key grows by one entry per customer, and every redemption clones and rewrites all of it (`src/kv.js:25,27`).
   - **Required:**
     - Only write to `userUses` when `perUser != null`.
     - Record the growth of the single key as a known risk, with the trade-off against atomicity written down.
     - Correct Point 5 ("only opaque userId strings"): this still stores a list of which users redeemed which coupon.

9. **Two factual errors in the baseline.**
   - "License: N/A (Standard project MIT/ISC)": `package.json:1-6` has no `license` field. It is `"private": true`.
   - "Node.js v18+": there is no `engines` field. I verified on v26.10.0 only.
   - **Required:** state what the files actually contain.

QUESTION FOR ARCHITECT: The task fixes the signature at `redeemCoupon(kv, code, userId, now)`, which has no order or idempotency key. Our standard says retried writes must be idempotent. As specified, a retried order placement uses the coupon twice, and an order that fails after redemption permanently loses the user's `perUser` allowance. May the signature take an optional fifth `orderId` used to deduplicate on the coupon record? Or is non-idempotency accepted for now, with the caller's retry and compensation behaviour out of scope? And is a release/refund operation for cancelled orders in scope?

Not checked:
- Any production KV/Redis adapter or Lua script (not in this checkout).
- The checkout order-placement caller (not in this checkout), so I could not verify where `redeemCoupon` is invoked or how it is retried.
- Admin-tool serialization formats beyond the two fixture shapes.
- Behaviour on Node versions other than v26.10.0.
- Lint, typecheck and format rules: none are configured (`package.json:5` defines only `test`), so there was nothing to run.