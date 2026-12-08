The nightly job now adds a one-time 1.5% late fee to any invoice still unpaid 30 or more days after its due date. The fee is its own line on the invoice, `Late fee (1.5%)`. All 13 tests pass: the 7 that were already there and 6 new ones. I haven't run it against real data or the Postgres store.

**How it works**
- **New file `src/lateFees.js`:** works out the fee, which is 1.5% of the invoice total rounded to the cent. On a $4,500.00 invoice that's $67.50. The fee starts on day 30 past due.
- **`src/jobs/nightly.js`:** adds the fee line during the nightly run.
- **Safe to re-run:** ops sometimes re-runs the job by hand, so it skips any invoice that already has a fee. Repeated runs never charge twice; there's a test for this.
- **Disputed invoices are skipped,** following the existing rule that they get "no reminders, no late charges". Paid and void invoices are skipped too.
- **Month-end export:** I mapped the new line kind to account 4100 (Other income), which finance's chart of accounts already lists for late fees. Without this, the month-end export would throw an error on the first invoice with a fee and fail completely. I didn't add a new account.
- **Small fix in `src/invoices.js`:** a code comment said line amounts are in dollars. They are in cents (450000 shows as $4,500.00), so I corrected the comment.

**Decisions for you to confirm**
1. **One-time or monthly?** I read your request as a single fee. If you want 1.5% charged again every 30 days, that's a small change.
2. **Fee base:** it's 1.5% of the full invoice total, including any tax or discount lines. If it should apply to only some lines, tell me which.
3. **Ending disputes:** if a dispute is resolved and the invoice is still unpaid after 30+ days past due, it gets the fee on the next nightly run.

**Check this before deploying**
- **Timestamp units:** the README says `dueDate` is in seconds, but the code and tests use milliseconds. If the real database stores seconds, every open invoice would look decades overdue and would get a late fee on the first run. If so, the current job is already wrongly marking every open invoice overdue. I couldn't check this because only the in-memory store is in the repo.
- **Simultaneous runs:** the store has no locking, so if two runs ever overlapped exactly, one invoice could get two fees. Runs one after another are safe.
- **Contracts and law:** whether you can charge late fees at all depends on your client agreements and local law. That's worth confirming with whoever handles contracts.