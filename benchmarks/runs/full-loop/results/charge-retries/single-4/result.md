`chargeCustomer` now retries up to 3 times when the gateway times out, and all 9 tests pass. I haven't committed anything.

**What the retry does** (`src/billing.js`):
- **Same idempotency key on every retry.** `docs/gateway.md` says a timeout often means the gateway created the charge anyway, especially at peak hours, and that a request with a new key is a new charge. Before this change, `GatewayClient.charge` made a fresh key on every call. So a plain retry loop would have double-charged exactly the customers you're trying to help. Now `chargeCustomer` makes one key per purchase and reuses it, so if a timed-out attempt actually went through, the retry gets that same charge back instead of creating a second one.
- **Only timeouts are retried.** Declines are never resubmitted, because the gateway's risk team asked us not to. Other gateway errors (4xx/5xx) aren't retried either, since you only asked about timeouts.
- **Short pause between attempts.** It waits 250 ms, then 500 ms, then 750 ms, adding at most about 1.5 s to checkout in the worst case. You can change this with a new optional fourth argument, `{ retryDelayMs }`; the tests set it to 0.
- **After 4 timeouts in total** (the first try plus 3 retries), it gives up and throws `GatewayTimeoutError` as before.

**New tests** in `test/billing.test.js`:
- A timeout followed by success uses one key across all attempts.
- It gives up after 4 calls.
- A decline is attempted only once, including when it comes after a timeout.
- Two separate purchases get two different keys.

**Things I found but didn't change:**
1. **Manual retries may already be double-charging.** Until now, every time a customer clicked "pay" again it sent a new key. If the earlier attempt had gone through on the gateway's side, they may have been charged twice. That depends on what checkout does on screen after a timeout, and that code isn't in this repo. It could be worth checking gateway records for duplicate charges on the same customer and amount close together.
2. **Renewals have the same risk across days.** `renewDue` also calls `chargeCustomer`. Within one run, the new retries are safe. But if all 4 attempts time out, the renewal is marked failed and tomorrow's run sends a new key. If one of today's attempts actually went through, the customer is charged again. Fixing this would mean giving each subscription period a stable key, for example derived from the subscription id and period end. The gateway only remembers keys for 24 hours, though, so even that doesn't fully cover a retry the next day. I'd treat this as a separate change.
3. **Checkout still shows an error after 4 timeouts.** When retries run out, the customer gets the same timeout error as before, and the charge may still have gone through on the gateway's side.