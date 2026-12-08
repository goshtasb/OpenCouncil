I've added the late fee. When the nightly job finds an invoice still unpaid 30 or more days after its due date, it adds a 1.5% fee as its own line, labelled "Late fee (1.5%)". All 14 tests pass: the 7 that were already there and 7 new ones in `test/lateFees.test.js`. I haven't run it against real data.

**What changed:**
- **`src/lateFees.js`** (new): decides when the fee is due and works it out. It's 1.5% of the invoice's balance, rounded to the cent. For example, a $4,500.00 invoice gets a $67.50 fee.
- **`src/jobs/nightly.js`**: after marking invoices overdue, the job now adds the fee where it's due.
- **`src/ledger.js`**: fee lines now go to account 4100 (Other income). Finance's chart of accounts already lists late fees under that account, so this isn't a new account. Without this, the month-end export would have stopped with an error the first time it reached an invoice with a fee.
- **`README.md`**: notes the new step. I also fixed a comment in `src/invoices.js` that said amounts are in dollars; they're in cents.

**Built in from rules already in the code:**
- **No double charging:** the README says ops sometimes re-run the nightly job by hand, so an invoice that already has a fee line never gets another. A test runs the job three times to check this.
- **Disputed invoices are skipped**, as the existing rule says: no reminders and no late charges while finance reviews them. Paid and void invoices are skipped too.
- **Reminder emails** quote the invoice total, so once a fee is added, the amount in them includes it.

**Choices for you to confirm:**
1. **The fee is charged once.** "1.5% late fee" can also mean 1.5% every month the invoice stays unpaid, which is common. That would be a small change, but it's a business and legal decision, so I didn't assume it.
2. **The fee is worked out on the whole balance, including tax and after discounts.** If it should be on the pre-tax amount only, that's a one-line change.
3. **It applies to every unpaid invoice that is 30+ days overdue, including ones that were already that late before this change.** On the first run, everything past the 30-day mark gets a fee at once. If you only want it on invoices issued from now on, or want to warn clients first, it needs a start date. Some places also cap late fees or require them in the contract.

**One thing to check before deploying:** the README says due dates are stored in seconds, but the existing code and tests treat them as milliseconds. If production really stores seconds, every open invoice would look decades overdue. That would mark them all overdue (already a risk with the existing code) and now also add a fee to every one on the first run. Please check one real invoice record from the production database first.

I haven't committed anything.