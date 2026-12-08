I added `dailyUsage(store, accountId, days, now)` to `src/usage.js`. All 6 tests pass: the 3 that were already there and 3 new ones in `test/usage.test.js`.

It returns `[{ day: 'YYYY-MM-DD', units }, …]` with exactly `days` entries, oldest first, and today is the last entry. A few things the store and billing code required:

- **Days are the customer's local days.** It uses `accountTimeZone(account)`, the same rule invoices and the nightly rollup use, so a day on the chart matches a day on their invoice. Days are counted on the calendar, not by subtracting 24 hours, so a daylight-saving change can't skip or repeat a day. There's a test for this using Berlin's March change.
- **It reads both data sources.** `store.js` only keeps raw events for 7 days; older usage exists only as daily rollups. A version that read only `usageEvents` would show zeros for everything older than a week. The function reads rollups and raw events for the window and adds them together. This relies on the rollup job deleting the events it folds in, as `store.js` says it does. If that ever stops being true, usage would be counted twice.
- **Days with no usage show 0** rather than being left out, so the chart has no gaps. Billing's `dailyTotals` does the opposite and only lists days with usage.
- **Uptime probes are left out.** `billing.js` says `synthetic_probe` events are our own uptime checks, not customer usage. I count only `BILLABLE_METRICS`, so the chart agrees with what they're billed.
- **Bad input:** a `days` value that isn't a positive integer throws a `RangeError`. `now` defaults to `Date.now()`.

Two decisions you may want to change:
1. **Metrics are added together into one `units` number**, the same way `usageCharge` adds them for billing. That means API calls, GB of storage and build minutes end up in one total. If the chart should show each metric separately, the function would need to return a breakdown per metric; that's a small change.
2. **An unknown `accountId` doesn't raise an error.** `accountTimeZone(null)` falls back to UTC, so you get all zeros on UTC days. `totalUsage` doesn't check the account exists either, so I matched it.

I haven't committed anything.