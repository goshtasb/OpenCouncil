I added `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It enforces the coupon's expiry, its `maxUses` and its `perUser` limit, and it holds up when several checkouts happen at once. All 11 tests pass: the 3 that were already there plus 8 new ones in `test/coupons.test.js`. I haven't committed anything.

**What it returns**
- On success: `{ ok: true, code, percentOff }`.
- On failure: `{ ok: false, reason }`, where the reason is `unknown_code`, `expired`, `exhausted` or `per_user_limit`. This follows the same pattern as `wallet.js`.
- The code is trimmed and uppercased the same way `getCoupon` does it.
- A missing `userId` throws an error.

**How the limits are enforced**
- **Total uses:** the check against `maxUses` and the `uses + 1` happen in one atomic `kv.update`, so two orders can't both take the last slot. A test with 20 checkouts racing for 3 remaining slots ends with exactly 3 successes and `uses` at 500.
- **Uses per customer:** each customer's count is stored in a new key, `couponuse:<CODE>:<userId>`, and is also updated atomically. A test with 10 simultaneous checkouts by the same customer on `WELCOME10` (limit 1) ends with exactly 1 success.
- **Order of steps:** the store can't update both keys in one atomic step, so the function reserves the customer's slot first, then increments the total. If the second step fails, the customer's slot is given back. The downside: while that's happening, a second checkout by the same customer can be refused. That only happens when the first checkout is failing for a coupon-wide reason, such as the coupon being used up.

**Bug fixed in the existing code: ISO-string expiry dates never expired.** Coupons made in the new admin tool store `expiresAt` as a string like `'2026-11-01T07:00:00.000Z'`. Comparing a number to that string is always `false`; I ran it to confirm. So `HALLOWEEN15` was still accepted after its expiry date. Both `previewCoupon` and `redeemCoupon` now use a shared check that handles numbers and ISO strings. If the date can't be read at all, the coupon is treated as expired rather than as never expiring.

**Things to decide**
1. **Orders that fail after the coupon is redeemed:** if payment or order creation fails after `redeemCoupon` succeeds, the use is still counted. There's no function to give it back yet. I can add one, or you can call `redeemCoupon` as the last step before the order is committed.
2. **Preview doesn't check limits:** `previewCoupon` still doesn't check `maxUses` or `perUser`. A coupon that's used up can show a discount on the cart page and then be refused at checkout.
3. **Admin edits can erase use counts:** if the admin tool saves a whole coupon record over an existing one, it would overwrite `uses`. I can't see the admin tool from this repo.