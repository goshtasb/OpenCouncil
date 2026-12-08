I added `dailyUsage(store, accountId, days, now = Date.now())` to `src/usage.js`, plus two tests in `test/usage.test.js`. All 5 tests pass (the 3 existing ones and the 2 new ones). I haven't committed anything.

**What it returns:** a list of exactly `days` entries shaped `{ day: 'YYYY-MM-DD', units }`, oldest first, ending with today (which is only partly over). Days with no usage are included as `units: 0`, so the chart can plot the list as-is.

Four choices worth checking:

1. **Days follow the account's own time zone** (the same rule invoices use, which falls back to the data region and then UTC). Counting in UTC instead would put a Los Angeles customer's 11 pm usage on the next day, so the chart wouldn't match their invoice.
2. **Older days come from the daily rollups, not raw events.** The store only keeps raw events for 7 days; after that the nightly job folds them into one row per day and deletes them. Reading raw events alone would show zeros for anything more than a week back, so the function adds both sources together for each day.
3. **`synthetic_probe` is left out.** The billing code describes those as our own uptime checks, not the customer's usage, so only the three billable metrics count. The existing `totalUsage` does include them, so the two functions won't agree for accounts that have probes.
4. **`days` must be a positive whole number.** Anything else (like `0` or `2.5`) throws a `RangeError`.

Two things for you to decide:

- **Mixed units are added together.** `units` sums API calls, storage GB and build minutes into one number. Billing does the same, but on a chart it's not a meaningful quantity. A per-metric breakdown would be a small change if you want one.
- **Possible double counting.** Adding rollups and raw events assumes the job always deletes events after folding them, as `src/store.js` describes. If a run ever folded events but failed to delete them, those events would be counted twice. I couldn't test this because the production job isn't in this repo.