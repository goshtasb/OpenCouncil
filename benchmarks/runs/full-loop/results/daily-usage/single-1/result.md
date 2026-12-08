I added `dailyUsage(store, accountId, days, now)` to `src/usage.js` with tests in `test/usage.test.js`. All 6 tests pass (3 existing, 3 new). I haven't committed anything.

**What it returns:** `[{ day: 'YYYY-MM-DD', units }, ...]`, exactly `days` entries, oldest first, with the last entry being today. Days with no usage are included with `units: 0`, so the chart doesn't skip dates. `now` is optional and defaults to the current time.

The codebase had a few things that affected how I wrote it:

1. **Days use the customer's time zone.** It uses `accountTimeZone(account)` (the account's own time zone, or one based on its region), the same as invoices in `billing.js`. That way a day on the chart matches the same day on the invoice. Using UTC would move evening usage onto the wrong day for US customers.
2. **It reads both kinds of stored data.** Per `store.js`, detailed usage records are only kept for 7 days. After that, a nightly job (`jobs/rollup.js`) merges them into daily totals and deletes the originals. Reading only the recent records would show zeros for everything older than a week. The function adds up both, which also handles a day that is partly merged and partly not. This is safe because the job deletes records once it has merged them.
3. **Uptime checks are left out.** `synthetic_probe` records are our own uptime checks, not customer usage (see the comment in `billing.js`). It counts the same metrics as invoices (`BILLABLE_METRICS`).
4. **Clock changes don't break the day list.** Dates are worked out by calendar day rather than by subtracting 24 hours, so no day is skipped or repeated when daylight saving starts or ends. There's a test for this using Berlin in October 2026.
5. **Bad input is rejected.** It throws an error if `days` isn't a positive whole number or if the account doesn't exist, rather than quietly falling back to UTC.

**Decisions for you:**
- **One total per day.** Each day's number adds API calls, storage GB and build minutes together, which is also what the existing `totalUsage` and `usageCharge` do. If the chart should show each metric separately, a per-metric breakdown is easy to add.
- **Possible issue in `totalUsage`.** I didn't change it, but it has two of the same problems I avoided above: it counts uptime checks, and it only reads the detailed records, so totals over more than 7 days will come out too low. You may want to fix it separately.