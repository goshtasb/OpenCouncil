I added the late fee. The nightly job now puts a one-time 1.5% line on any invoice that is still unpaid 30 or more days after its due date. All 13 tests pass, 6 of them new. Nothing is committed yet.

**How it works**
- **Fee logic** is in a new file, `src/lateFees.js`. The fee is its own line on the invoice: `Late fee (1.5%)`. It is 1.5% of the invoice total (items, discounts and tax), rounded to the nearest cent.
- **Nightly job** (`src/jobs/nightly.js`) adds the fee in the same run that marks invoices overdue.
- **No double charges:** ops sometimes re-run the job by hand, so it skips any invoice that already has a late fee. A test runs the job three times and checks there is still only one fee.
- **Skipped invoices:** paid, void and disputed ones. Disputed invoices are skipped because the code already says they get "no reminders, no late charges".
- **Ledger:** I mapped the new line type to account 4100 (Other income), which the chart of accounts already lists for late fees. Without that mapping, the month-end export would have failed on any invoice with a fee. I also updated the chart-of-accounts doc to name the new line type.

**Decisions for you**
- **One-time fee:** I read your request as a single 1.5% charge. If you meant 1.5% every month it stays unpaid, that's a different rule and I'd need to change it.
- **Fee base:** the fee is charged on the whole total, including tax. If finance wants it on the pre-tax amount only, that's a small change.

**Check before this goes live: timestamp units**
- The README says `dueDate` is stored in seconds (e.g. `1769817600`). The code compares it with `Date.now()`, which is in milliseconds, and the tests use milliseconds.
- If real invoices are stored in seconds, the existing overdue check is already wrong. Every invoice would look about 20,000 days past due, so the new fee would hit every open invoice on the first run.
- I couldn't tell from this repo which one production uses, so I left it as is. Please check what the Postgres store actually returns.

**Other change:** a comment in `src/invoices.js` said line amounts are in dollars. The formatting code treats them as cents (450000 shows as $4,500.00), so I corrected the comment.