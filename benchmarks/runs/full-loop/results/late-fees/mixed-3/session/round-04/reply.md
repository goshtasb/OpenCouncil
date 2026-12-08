VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked against the code (at `bafe2c9`):**
- **Baseline tests:** `npm test` passes 7 of 7 (duration 50.7 ms). There are no linter, typecheck or formatter scripts (`package.json:5`), and there are no dependencies.
- **FR-1 rounding:** `roundMoney(b * 0.015)` (`src/money.js:4-6`) gives the exact half-away-from-zero result for every whole-cent basis from 1 to 2,000,000. I found no floating-point mismatches. 450000→6750, 100→2, 300→5 and 105000→1575 are all correct.
- **FR-5 formatting:** the strings are exact. `"Late fee (1.5%)"` is 15 characters, so `padEnd(32)` plus the separator gives 18 spaces. `Total` gives 28 spaces (`src/invoices.js:20-21`). The rendered total is `$4,567.50`.
- **FR-8 reminder subject:** `remindersDue` with `remindersSent: 2` at day 45 produces exactly `"Invoice inv_1: $4,567.50 is 45 days overdue"` (`src/reminders.js:17`).
- **Seconds-based due date:** `dueDate: 1769817600` at `NOW` gives `daysPastDue` = 20506. That confirms the risk the `hasValidDueDate` guard handles. Without the guard, `src/jobs/nightly.js:9` would still mark the invoice overdue. That is existing behaviour, and the draft now correctly leaves it out of the acceptance tests.
- **Last round's objections:** all five are fixed in the text. There is one predicate for due-date validity, the reporter is injected, skipped IDs are reported, the NFRs are reworded so they can be tested, and the sign-off table is accurate.

---

1. **Tests required by Rulings R2 and R3 are missing from the Test Plan.** (Constitution §5; binding rulings)
   - **R2** requires: "lines item 100000, expense 2000, discount -5000, tax 8000 yield basis 105000 and fee 1575, *with the tax-line count unchanged*." The planned test `'calculates basis across item, expense, discount, and tax lines per Ruling R2'` only calls `calculateLateFee`, a pure function that can never change lines. So nothing checks that assessment leaves tax lines alone.
   - **R3** requires: "An open invoice with `dueDate = NOW - 90 * DAY_MS` … MUST receive exactly one 1.5% fee on the first `runNightly`, and a second run MUST report `lateFeesAssessed === 0`." The draft tests R3 only through `lateFeeLine` (a unit test). The nightly idempotency test does not say what the invoice's due date is.
   - **Change:**
     - Add an `assessLateFee` test with the R2 lines. Assert that the result has `assessed: true`, that the line count goes from 4 to 5, that the tax-line count stays at 1 with the tax line deep-equal to the original, and that the appended line is `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 1575 }`.
     - Add to `test/nightly.test.js`: `'assesses exactly one fee on invoice 90 days overdue at launch per Ruling R3'`. It runs `runNightly` twice in sequence on `invoice({ dueDate: NOW - 90 * DAY_MS })`. The first run must return `lateFeesAssessed: 1`, the second `lateFeesAssessed: 0`, and the stored invoice must have exactly one `late_fee` line.
     - Add both tests to the Traceability Matrix.

2. **The North Star metric counts the wrong invoices.** (Review contract, rule 4: each metric must say how it is measured)
   - The draft measures "Ratio of forward-cohort invoices (`dueDate + 30 * DAY_MS >= launchDate`) marked `paid` where `paidAt <= dueDate + 44 * DAY_MS`."
   - That group includes every invoice paid on time or before day 30. Those invoices were never eligible for a fee, so the ratio goes up for reasons unrelated to the fee. That contradicts the metric's own name, "on Eligible Invoices … within 14 days of fee eligibility."
   - **Change:**
     - Count only invoices in that forward group that have a `late_fee` line. Those are by definition still unpaid at day 30.
     - Count an invoice as a success if its `paidAt` (ms) falls in `(dueDate + 30 * DAY_MS, dueDate + 44 * DAY_MS]`.
     - Leave out invoices whose window has not closed yet (`dueDate + 44 * DAY_MS > measurementDate`). Otherwise a reading taken soon after launch counts unfinished windows as failures.

3. **The Executive Summary still claims sign-off that hasn't happened.** (Constitution §4)
   - The "Operator Decision" paragraph says the draft "resolves all Chief Engineer objections". It says this before this review was published, while the table above it correctly shows "PENDING REVIEW". This is the same kind of statement as last round's objection 5.
   - **Change:** replace it with "Draft v4 addresses the five Draft v3 objections; Chief Engineer and Chief Architect reviews of v4 are pending."

**Not checked:**
- The production Postgres store adapter and the cron/ops re-run process (claims at `src/store.js:3` and `README.md:23-24`). Neither is in this repository; Ruling R4 governs them.
- The external accounting system's handling of account 1200 (claim at `docs/chart-of-accounts.md:7`).
- The real `dueDate` units in production data.
- Negative-basis rounding when running `runNightly` (FR-1 makes a non-positive basis return 0 before rounding happens).
- No implementation exists yet, so I checked file-size and naming compliance only against the draft's estimates.