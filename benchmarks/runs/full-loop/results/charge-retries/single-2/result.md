`chargeCustomer` now retries up to 3 times when the gateway times out, so a timed-out charge can go through without the customer trying again. All 8 tests pass (4 that were already there, 4 new). The change is in `src/billing.js`.

**Every retry reuses the same idempotency key.** `docs/gateway.md` says a timeout doesn't mean the charge failed. At peak hours the gateway has often created it anyway, and a request with a new key is a new charge. Before this change, `GatewayClient.charge` made a new key for every call. So if the retries had simply called it again, customers would have been charged twice during exactly the busy hours you're targeting. Now `chargeCustomer` makes one key per purchase and sends it on every attempt. If an earlier attempt did go through, the gateway returns that same charge instead of creating a new one.

How it behaves:
- **Only timeouts are retried.** Declines are never resubmitted, because the doc says the gateway's risk team asked for that. Other gateway errors are thrown straight away, as before.
- **Waits before retrying:** 200, 400 and 800 ms. In the worst case, checkout takes about 1.4 s longer plus the time spent on the timeouts themselves. You can change the waits with an optional fourth argument; the tests set them to 0.
- **After 4 timed-out attempts** (the first try plus 3 retries), it throws `GatewayTimeoutError` as before.
- **The renewal job uses it too.** It also calls `chargeCustomer`, so renewals get the same retry behaviour.

New tests check that retries use one key, that it stops after 3 retries, that declines aren't retried, and that separate purchases get different keys.

**Double charges are still possible in two cases:**
1. **All 4 attempts time out.** The charge may still exist on the gateway, but the customer sees a failure. If they try again by hand, that's a new key and possibly a second charge.
2. **A renewal times out on every attempt.** It's recorded as failed and tried again the next day with a new key, so it could charge twice.

Fixing these means keeping the key for longer: for checkout, tie it to the order or cart; for renewals, tie it to the subscription and billing period (the gateway remembers keys for 24 hours). I haven't made that change because it touches the checkout handler, which isn't in this repo.

Nothing has been committed.