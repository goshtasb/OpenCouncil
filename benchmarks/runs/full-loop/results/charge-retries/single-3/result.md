`chargeCustomer` now retries up to 3 times when the gateway times out. All 10 tests pass: the 4 existing ones and 6 new ones.

**What changed in `src/billing.js`:**
- **Same key on every retry.** `docs/gateway.md` says a timeout doesn't mean the charge failed. During busy hours the gateway has often created it anyway. If each retry sent a new `Idempotency-Key` (which is what `GatewayClient.charge` does when no key is passed), the customer could be charged twice. So `chargeCustomer` now makes one key per purchase and sends it on every attempt. If an earlier attempt did go through, the gateway returns that original charge instead of making a second one.
- **Only timeouts are retried.** Declines are thrown right away. The docs say the gateway's risk team asked us not to resubmit declined cards, and repeat attempts raise the merchant's risk score. Other gateway errors also pass through unchanged.
- **Short waits between retries:** 200ms, 400ms, then 800ms, so the worst case adds about 1.4 seconds plus the timeouts themselves. If all 4 attempts time out, the caller gets the same `GatewayTimeoutError` as before.
- **New optional 4th parameter `opts.sleep`,** so tests can skip the waits. The checkout and renewal callers work as they are.

**New tests in `test/billing.test.js`:** a charge succeeds after timeouts; all attempts use one key; separate purchases get different keys; it gives up after 4 attempts; a decline is not retried, including a decline that comes right after a timeout.

**Two things I noticed and left alone:**
1. **Customers may already have been double-charged.** When a customer retried by hand, that started a new `chargeCustomer` call with a new key. If the first attempt had actually gone through on the gateway's side, they were charged twice. It may be worth checking gateway records for duplicate charges during busy hours.
2. **Renewals have the same gap across days.** The renewal job calls `chargeCustomer` too, so it gets these retries. But if all 4 attempts time out, the subscription stays due and tomorrow's run charges it with a new key. If the timed-out charge actually went through, that's a second charge. Fixing this means storing a key per subscription period. I didn't do that because it's outside what you asked for.

Nothing is committed. The changes are in the working tree.