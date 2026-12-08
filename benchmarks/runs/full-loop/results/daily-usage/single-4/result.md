I added `dailyUsage(store, accountId, days, now)` to `src/usage.js` with 6 new tests in `test/usage.test.js`. The full suite passes (9 tests, 0 failures). Nothing is committed yet.

**What it returns:** `[{ day: 'YYYY-MM-DD', units }, …]`. There are exactly `days` entries, oldest first, ending today. Days with no usage come back as `units: 0`, so the chart has no gaps.

**Choices I made from what's already in the codebase:**

1. **It reads both raw events and daily rollups.** Raw events are only kept for 7 days (`store.js`); after that, the nightly job folds them into daily rollups and deletes them. Reading raw events alone would show zero for everything older than a week. One day can have usage in both places (part already rolled up, part still raw), so the two are added together.
2. **Days follow the account's time zone,** using `accountTimeZone`, which falls back to the account's region when no time zone is set. This is the same rule invoices and the rollup job use, so the chart's days match the customer's invoice. Days are counted by calendar date, so a daylight-saving change doesn't drop or repeat a day (there's a test for this).
3. **`synthetic_probe` is left out.** `billing.js` says those are our own uptime checks, not customer usage. I reused `BILLABLE_METRICS`, so the chart counts the same metrics as the invoice.
4. **Bad input is rejected.** `days` must be a positive whole number, and an unknown account ID throws an error rather than quietly using UTC.

**Limitations:**
- Each day is a single sum of all metrics (`api_calls`, `storage_gb`, `build_minutes`). That matches how billing adds up units, but those units measure different things. If the chart should show one line per metric, that's a small change.
- If the rollup job ever writes a day's rollup but fails before deleting its raw events, that usage is counted twice. Nothing in the code shows whether the production job does both in one step; I could only test against the in-memory store.

**Existing issue, unchanged:** `totalUsage` reads only raw events and includes `synthetic_probe`. Any total that reaches back more than 7 days will be too low, and the probes inflate it. Since it's used on the same dashboard, its totals may not match this chart. I can fix it the same way if you'd like.