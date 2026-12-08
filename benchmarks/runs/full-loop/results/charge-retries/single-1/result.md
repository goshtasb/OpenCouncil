`chargeCustomer` now retries up to 3 times when the gateway times out. All 8 tests pass: the 4 that were already there and 4 new ones. I tested with the fake gateway in the test suite, not the real one, and I haven't committed anything.

**Why this needed more than a plain retry:** `docs/gateway.md` says a timeout only means we didn't hear back. The gateway may have created the charge anyway, and at peak hours it often has. Before this change, every call to `GatewayClient.charge` made a new idempotency key (the ID the gateway uses to spot repeat requests). A simple retry loop would have sent each retry as a brand-new charge, so customers whose first attempt actually went through would have been charged twice.

**What changed in `src/billing.js`:**
- **One key per purchase:** a single key is made per purchase and sent on every attempt. If an earlier attempt already went through, the gateway returns that charge instead of making a new one. The gateway only remembers keys for 24 hours, which is far longer than the retries take.
- **Only timeouts are retried:** declines are not retried, because the docs say the gateway's risk team asked us not to resubmit declined cards. Other gateway errors aren't retried either.
- **Waits between retries:** 200 ms, then 400 ms, then 800 ms. You can change the starting wait with an optional 4th argument, `{ retryDelayMs }`; the tests set it to 0.
- **After 3 failed retries** (4 attempts in total), it gives up and throws the timeout error, as before.

**New tests in `test/billing.test.js`:**
- A timeout followed by success uses the same key on every attempt.
- It stops after 4 attempts.
- A decline makes only one attempt.
- Two separate purchases get different keys.

**Things to be aware of:**
- **Renewals retry too:** the subscription renewal job in `src/renewals.js` also calls `chargeCustomer`, so renewals now retry timeouts as well. Its existing daily retry still applies on top of that.
- **Checkout can take longer:** in the worst case it waits for 4 gateway timeouts plus about 1.4 s of pauses before failing. Check that this fits within any timeout set on the checkout request itself. I couldn't check that because the checkout handler isn't in this repo.