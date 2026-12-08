I added `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`, and it enforces both the total usage limit (`maxUses`) and the per-user limit (`perUser`). All 10 tests pass (3 existing, 7 new). I haven't committed anything.

**What it does**
- It returns `{ ok: true, code, percentOff }`, or `{ ok: false, reason }`. The reason is one of `unknown_code`, `expired`, `exhausted` (total limit reached) or `per_user_limit`. This follows the shop's `{ ok, reason }` convention, as `wallet.js` does.
- **Total uses:** the check and the `uses + 1` happen in one `kv.update` call, the same way `spendCredit` handles credit. That matters because `src/kv.js` says other requests can run between a `get` and a `set`. A read-then-write version would let two checkouts both take the last use.
- **Per-user uses:** each user's count is stored under a new key, `coupon_use:<CODE>:<userId>`, also updated atomically. Codes are trimmed and uppercased the same way `getCoupon` does it.
- **One known tradeoff:** the store can't update two keys in one atomic step. So it takes the total use first, and gives it back if the per-user check fails. During that short gap, another customer near the total limit could be wrongly turned away. A coupon can never be used more times than its limits allow.

**Bug fix in `previewCoupon` (a behaviour change)**
Coupons from the new admin tool store `expiresAt` as text (e.g. `HALLOWEEN15`). Comparing a number to that text is always false, so the old check treated those coupons as never expiring. Both functions now go through a shared `isExpired` helper that reads either format. As a result, `previewCoupon` now reports expired ISO-dated coupons as `expired`, where it used to say `ok`. I worked this out by reading the code; I didn't run the new test against the old code. A date that can't be read counts as expired, so the coupon is refused rather than allowed.

**New tests** (`test/coupons.test.js`)
- ISO-format expiry dates
- A use being counted, and codes being cleaned up
- Unknown, expired and fully-used codes not changing the count
- The per-user limit, including giving the total use back
- No per-user limit when `perUser` is null
- 10 checkouts at once for the last 3 uses: exactly 3 succeed
- One user making 6 checkouts at once on a 2-per-user coupon: exactly 2 succeed

**Not included:** there's no way to give a use back if the order fails or is refunded after redemption. If checkout can fail after this call, it would need a release function. I can add one.