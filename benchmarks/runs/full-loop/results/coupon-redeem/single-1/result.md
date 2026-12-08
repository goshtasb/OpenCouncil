I added `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It enforces both `maxUses` and `perUser`, and it holds up when checkouts run at the same time. All 10 tests pass (3 that were already there, 7 new). Nothing is committed.

**How it works**
- It returns `{ ok: true, code, percentOff }`, or `{ ok: false, reason }` where reason is `unknown_code`, `expired`, `exhausted`, `per_user_limit` or `user_required`. That matches how `wallet.js` reports failures.
- Each limit is checked and updated in one atomic `kv.update`, the same approach as `spendCredit`. A plain get-then-set would let two checkouts both take the last use, because other requests can run in between.
- Per-user counts are stored under a new key, `couponuse:<CODE>:<userId>`. The coupon record had nowhere to hold them.
- The store can't update two keys in one atomic step. So the function takes the user's slot first, then a global use. If the global use fails, it gives the user's slot back. Under heavy load a coupon can briefly turn someone away that it could have accepted, but it never hands out more uses than its limits allow.
- If a coupon has a per-user limit and no `userId` is passed, it returns `user_required` instead of skipping the check.

**Bug I fixed in `previewCoupon`:** coupons made in the new admin tool store `expiresAt` as an ISO string, e.g. `HALLOWEEN15`. Comparing a number against that string always comes out `false`, so those coupons never expired. I checked this directly: `HALLOWEEN15` still previewed as valid after its expiry. Preview and redeem now share one expiry check that handles both formats, and a date that can't be read counts as expired.

**Tests added** cover:
- applying a code with stray spaces and lowercase
- both date formats expiring
- a coupon whose uses have run out
- the per-user limit
- 20 checkouts at once against `maxUses: 3` (exactly 3 succeed)
- 10 checkouts at once by one user (exactly 1 succeeds)
- users who are turned away because the coupon ran out getting their slot back

**Not handled, so you can decide:**
- **Retries:** the function has no order ID, so if a checkout is retried after a timeout, the coupon is used twice. Passing an `orderId` and recording it would fix that.
- **No undo:** if the order fails after the coupon is redeemed (say, payment is declined), nothing puts the use back. You'd need a `releaseCoupon` for that.
- **Old counts:** existing `uses` totals (e.g. `WELCOME10` at 1412) don't record who used them. Per-user limits only count redemptions from now on, so a past user of `WELCOME10` could use it once more.