Unpaid invoices now get a one-time 1.5% late fee, added as its own line, once they're 30 or more days past due. All 14 tests pass: the 7 existing ones and 7 new ones in `test/late-fee.test.js`. Nothing is committed yet.

**How it works**
- The nightly job checks every invoice and adds the fee to any that are still unpaid 30 or more days after the due date. The rule itself is `applyLateFee` in `src/invoices.js`.
- The fee shows on the invoice as `Late fee (1.5%)` and is included in the total. For example, a $4,500.00 invoice gets a $67.50 line and a new total of $4,567.50.
- The fee is 1.5% of the invoice total at that point, after discounts and including tax, rounded to the nearest cent.

**Things I handled that weren't in the request**
- **No double charging.** The README says the nightly job can run more than once a day, so an invoice that already has a late fee line never gets another. The tests run the job twice on the same day and again 40 days later, and the fee is still charged once.
- **Disputed invoices are skipped.** The code already says disputed invoices get "no late charges" while finance reviews them. Paid and void invoices are skipped too.
- **Month-end accounting export.** The export stops with an error on any line type it doesn't recognise. Without a fix, the first late fee would have broken the whole export. I mapped late fees to account 4100 "Other income", which finance's chart of accounts already lists for late fees, so no new account was needed (`src/ledger.js`).

**Decisions for you to check**
1. **One fee, not a monthly charge.** The fee is charged once. If you want 1.5% every 30 days the invoice stays unpaid, that's a small change.
2. **Fee base.** The fee is calculated on the full total, including tax. If it should be on pre-tax amounts only, tell me.
3. **Units the docs get wrong.** The code stores amounts in cents (450000 means $4,500.00), but a code comment said dollars; I corrected the comment. The README says dates are in seconds, but all the code and tests use milliseconds. I followed the code and didn't change the README. If the production database really stores seconds, the existing overdue logic would already be wrong, and the 30-day check would be too. That's worth confirming.
4. **Fee wording.** The new line is shown on invoices but isn't in the reminder emails, which show only the total. The line reads "Late fee (1.5%)"; change it if you want different wording.

**Files changed:** `src/invoices.js`, `src/jobs/nightly.js` (the job's result now also reports `lateFees`), `src/ledger.js`, and the new test file `test/late-fee.test.js`.

Before turning this on, check that your client contracts or terms allow a late fee and that 1.5% is within any legal limit where your clients are.