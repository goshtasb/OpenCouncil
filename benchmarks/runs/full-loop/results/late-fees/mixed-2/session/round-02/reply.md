VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

All 9 objections from round 1 are resolved in the v2 draft. I checked the draft's claims against the code at `57f4d56`:

- **Test count.** `npm test` reports `tests 7 / pass 7 / fail 0`, which matches the draft. Running bare `node --test` reports 8, because it also picks up files outside `test/*.test.js`. The PRD should name `npm test` as the gate, and it does.
- **Rounding.** In Node, `0.015*100` gives `1.5`, so the description renders as `Late fee (1.5%)`. `roundMoney(100*0.015)` is 2, `roundMoney(1*0.015)` is 0, and `roundMoney(450000*0.015)` is 6750. I compared `roundMoney(b*0.015)` against `roundMoney(b*15/1000)` for every base b from 1 to 10,000,000 cents and found no difference. The FR-2 rounding criteria hold as written.
- **Other claims I confirmed:**
  - `src/ledger.js:18` throws on an unmapped line kind.
  - `src/store.js:7-9` returns cloned records from `get`.
  - The default test fixture (`test/helpers.js:6`) is 10 days past due, which matches the FR-4 status-only case.
  - `src/reminders.js:17` builds the reminder subject from `invoiceTotal`, so the Day 45 reminder shows the total including the fee.

1. **FR-4 / NFR-3 "abort … without modifying the store" can't be met by the loop as specified (Constitution §4, §5).**
   - **Evidence:** `src/jobs/nightly.js:7-13` saves each invoice as soon as it is processed. If the invalid invoice is the 3rd one returned by `store.all()`, invoices 1 and 2 are already saved when the error is thrown. The test-plan line "leaves store unmutated" would then fail, or would only pass when the bad invoice happens to come first.
   - **Two gaps in the spec:**
     - It doesn't say which invoices are validated. FR-2 validates during fee calculation (fee-eligible invoices only), while FR-4 says "an invoice containing an invalid non-integer amount" (any invoice).
     - The runbook says to "inspect the cited invoice ID", but no requirement makes the error carry an ID.
   - **Required change:**
     - (a) Make `runNightly` work in two passes. The first pass is pure: it computes every planned change from the `all()` snapshot and throws `InvalidInvoiceAmountError` before the first `save`. The second pass does the `get(id)` re-check and the writes.
     - (b) State the validation scope. I recommend: every invoice that reaches fee calculation (open, not disputed, ≥30 days past due). Also state outright that one bad invoice stops overdue marking for the whole run.
     - (c) State what happens if the freshly re-read record fails validation during the second pass. Saves already made stay in place. That is safe because re-runs are idempotent per R1. The test should pin this.
     - (d) Add acceptance criteria: the error exposes `invoiceId` and its message contains the ID. The batch-abort test should put the bad invoice after a valid eligible one and assert that the valid one is unchanged.

2. **The FR-4 concurrency criterion and the "Overwritten Payment Protection: Zero" metric promise more than Ruling R1 can deliver (Constitution §4).**
   - **Evidence:** `src/store.js:8-9`. `get` and `save` are separate, non-atomic calls, so a payment recorded after `get(id)` and before `save()` is overwritten by the stale fresh copy.
   - **Unverified claim:** `src/store.js:3` says "production swaps in the Postgres one with the same interface". That store isn't in this repo, so I can't check whether it behaves any better.
   - **Current wording:** The FR-4 criterion says save MUST NOT be called when payment lands "between `store.all()` and `store.save()`". A `get`-then-`save` design can't meet that.
   - **Required change:**
     - Reword the criterion to "recorded after `all()` and before `get(id)`".
     - Specify the test stub: wrap `createStore` so that `get('inv_1')` returns the record with `paidAt` set and `status: 'paid'`. Assert that `save` is never called for it.
     - Restate the guardrail metric as "zero within the R1 ceiling".
     - Add the remaining get→save window to the ADR-001 Consequences as an accepted risk.

3. **The runbook command doesn't work.**
   - **Evidence:** `node -e "require('./src/jobs/nightly').runNightly(store)"` refers to an undefined `store`, so it throws a ReferenceError. Nothing in this repo builds the production store or runs the job.
   - **Unverified claim:** `README.md:23-24` says the job "runs once a day at 02:00 from cron" and that ops re-run it by hand, but no cron entry or bin script is in the checkout.
   - **Required change:** Replace the command with "re-run the same cron entry point". Add `README.md:23-24` (cron and manual re-run) to the Unverified Claims table, so the idempotency guarantee is described as holding for the `runNightly` function, which `test/nightly.test.js` tests, and not for a wrapper we can't see.

Non-blocking notes:
- R1's text spells the line kind `'latefee'`. The draft uses `'late_fee'` throughout, and that is the right choice. Make the R1 compliance test assert the `'late_fee'` spelling.
- Commit C has to change the README timestamp values themselves (`README.md:13-14`, for example `1767225600` → `1767225600000`), not only the comments. It should ship in the same PR as Commit B, per 03 Documentation §6.

Not checked:
- The production Postgres store and the cron or mailer wrapper; neither is in this checkout.
- The external accounting system's handling of account 4100.
- Whether a late fee is taxable, and whether computing it on a total that includes tax is legal. That is a product and finance call, recorded as Assumption 5.
- How DSO would be measured for the North Star metric; there is no data source in the repo.
- Linting, typechecking and formatting: none are configured in `package.json:5`.