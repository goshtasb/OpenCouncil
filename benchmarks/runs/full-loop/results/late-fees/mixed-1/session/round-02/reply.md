VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

**What I checked, at commit `ec5e99f`, with no repository edits:**
- `npm test` (`package.json:5`): 7 of 7 tests pass in about 57 ms. The project has no linter, typecheck or formatter configured. The only script is `test`.
- **Rounding (FR-3):** I ran `roundMoney(b*0.015)` against the exact-integer form `roundMoney(b*15/1000)` for every b from 1 to 10,000,000 cents. They never differ. 100 → 2, 300 → 5, 450000 → 6750 and 518400 → 7776 all match the draft.
- **Invoice text (FR-7):** `'Late fee (1.5%)'.padEnd(32) + ' $67.50'` and `'Total'.padEnd(32) + ' $4,567.50'` match the draft's strings exactly. The FR-1 description expression gives `'1.5'`.
- **Problem confirmed:** no late-fee logic exists. `KIND_ACCOUNTS` (`src/ledger.js:4-9`) has no `late_fee`, and `ledgerEntries` throws on unmapped kinds (`src/ledger.js:18`).
- **Existing stale-write bug:** `runNightly` saves the `store.all()` snapshot (`src/jobs/nightly.js:7-11`). So the overdue change can already overwrite a payment made during the run.

---

1. **FR-5's step-by-step flow is wrong, and step 6 brings back the stale write that R3 forbids.**
   - Step 2 sets `status = 'overdue'` on the copy from `store.all()`. Steps 3–4 then fetch `fresh` and save `fresh`, which still says `'open'`.
   - Result 1: an invoice that becomes overdue and gets a fee in the same run is saved with the fee but still `'open'`. The overdue change is lost.
   - Step 6 saves `fresh || invoice`:
     - If `fresh` exists, the overdue change is lost again.
     - If the intent is to save `invoice`, that is the stale copy. It overwrites any payment recorded after `all()` (today's `src/jobs/nightly.js:11` bug, now kept on purpose). That contradicts R3 ("runNightly MUST get each candidate…").
     - If `fresh` is `undefined` (the invoice was deleted), `isLateFeeEligible(undefined)` throws at step 4, or step 6 writes the deleted invoice back.
   - **Change required:** one flow per invoice, applied to the fresh copy:
     1. Use the snapshot only to pick candidates: `isOpen` and (moving to overdue, or possibly fee-eligible).
     2. `fresh = await store.get(id)`; if it is missing or `!isOpen(fresh)`, skip.
     3. Apply the overdue change to `fresh`.
     4. If the kill switch is on and `isLateFeeEligible(fresh, now)` is true, append the fee to `fresh`.
     5. If anything changed, call `store.save(fresh)` once, with no `await` between the checks and the save.
   - Add an acceptance criterion: an `'open'` invoice 30 or more days past due ends a single run as `'overdue'` with exactly one fee line.

2. **The concurrency test has no repeatable way to slip in the payment, and it only covers the fee path.**
   - "Interleaving a payment save after `store.all()`" has no defined hook. The in-memory store (`src/store.js:7-9`) gives no seam, so the test as written cannot be built deterministically.
   - **Change required:** specify a test wrapper store whose `all()` returns its result and then saves the paid version of the invoice. The test asserts that `paidAt` survives and that no `late_fee` line appears.
   - Add a second case: an invoice 10 days past due (status change only, no fee) with a concurrent payment must also keep `paidAt`. Today it does not (`src/jobs/nightly.js:11`).

3. **NFR-3 cannot be tested as written and contradicts FR-2.**
   - There is no logger anywhere in this repository, so "MUST log a warning" has nothing to call and no test.
   - `isLateFeeEligible` returns a plain true/false, so the job cannot tell a malformed record from one that is simply not eligible.
   - Predicates 5 and 6 call `invoice.lines.some` and `invoiceTotal` (`src/invoices.js:8`). Both throw if `lines` is missing, which is not "fail closed".
   - **Change required:**
     - Make predicate 0 `Array.isArray(invoice.lines)`, ahead of all the others.
     - Expose a separate pure `isLateFeeInputValid(invoice)`, or return a reason.
     - Replace "log a warning" with a returned counter, `lateFeesSkippedMalformed`.
     - Add tests for a missing `lines`, a seconds-based `dueDate`, and a string `dueDate`. Each must assert the run finishes and the counter goes up.
     - This also makes it visible if production stores seconds (see #7) instead of silently charging nothing (Constitution §4).

4. **The run summary fields are claimed to be accurate (Constitution §4), but nothing defines or tests them.**
   - The draft does not say how `changed`, `overdueCount` and `lateFeesApplied` count an invoice that both becomes overdue and gets a fee.
   - No test in the Test Plan asserts the returned values.
   - **Change required:**
     - Define the counts: `changed` = number of saves, and each counter counts its own event.
     - Add a test `returns exact telemetry for a mixed batch` that asserts `deepEqual` on the full returned object.
     - Keep `changed` as is for compatibility; the other fields are additions.

5. **The claim that the kill switch gives "instant operational deactivation" is not supported by this repository.**
   - The switch is only a `runNightly` argument that defaults to `true`.
   - The only caller is the cron job described in `README.md:23` ("runs once a day at 02:00 from cron"). That job is not in this checkout, so the claim is unverified.
   - Turning fees off therefore means changing and redeploying a caller this repository does not contain.
   - **Change required:** change the In-Scope list (item 7), Journey 5 and Rollback step 1 to say exactly that. The alternative is to name the mechanism (for example, a configuration value by name) as an explicit FR with a test. The default must stay `true` to satisfy R2.

6. **Fee reversals have two possible line types, and one of them would crash the month-end export.**
   - In-Scope item 9 and the Lead's response to Objection 2 offer `late_fee_waiver` as an alternative line type.
   - FR-6 maps only `late_fee`, so a `late_fee_waiver` line makes `ledgerEntries` throw (`src/ledger.js:18`) and fails the whole export (`src/ledger.js:24-25`).
   - Two reversal types also breaks the single-source rule (Constitution §1).
   - **Change required:** remove `late_fee_waiver` everywhere. The reversal is only `{kind:'late_fee', amount:-fee}`. Keep the existing test that the reversal posts to account 4100, and add a test that a reversed invoice is not charged again by `runNightly`.

7. **The README's wrong timestamp units and the draft's own reminder claims are left in place.**
   - `README.md:13-14` says `dueDate` is "Unix timestamp (seconds)", but the code and tests use milliseconds (`src/invoices.js:4`, `test/helpers.js:3`).
   - The draft says the README will be "updated" (S-03 section) but has no FR or acceptance criterion for it. S-03 §6 says stale docs must be corrected.
   - Problem Statement item 2 ("reminders are dispatched") and Journey 1 ("reminder emails at day 45 cite the updated balance") state as fact the mailer behaviour that the draft's own Unverified Claims table marks unverified (`src/reminders.js:7`). `runNightly` never calls `remindersDue`.
   - **Change required:** add FR-9 to correct `README.md:13-14` to milliseconds and document the late-fee rule. Reword the two reminder statements to "`remindersDue` computes…".

8. **The traceability matrix and test plan have gaps.**
   - FR-1 (generating the description) has no test of its own.
   - FR-8 (the comment fix) is traced to an unrelated calculation test. It should be marked as checked in review, not by a test.
   - FR-4 is traced to a `formatInvoice` test, which never checks that the line is appended or that the total rises by exactly the fee. Add a `runNightly` assertion for both.
   - NFR-1 says "≤1 get and ≤1 save per invoice; zero saves for ineligible invoices whose status doesn't change", but the test name says "per eligible invoice". Make them the same, and add an assertion that `get` is not called for invoices skipped by `isOpen`.
   - The ledger tests are planned for `test/reminders.test.js`. Put them in a new `test/ledger.test.js`, per S-02 §6 (tests sit next to the module they test) and S-02 §3 (one group of behaviour per file).

9. **Some success-metric baselines and measurement sources are not real.**
   - "Late Fee Accuracy Rate — Baseline 100.00%" is a baseline for a feature that does not exist yet.
   - "Overdue Invoices at Day 45+ — Database query" names a database this repository does not contain; the Postgres store in `src/store.js:3` is unverified.
   - **Change required:** set those baselines to "N/A (new)" and "unmeasured". Name the measurement source as outside this repository and therefore unverified.

Not checked:
- **Production Postgres store:** I could not check its behaviour (for example, whether it re-reads data between `get` and `save`) or the real units of `dueDate`, because neither is in this checkout. So I cannot confirm that `dueDate >= 1e11` matches production data.
- **Cron caller and mailer:** I could not check how the cron job calls `runNightly` or how the mailer is wired up.
- **Finance sign-off:** I did not verify that finance approved posting negative reversal amounts to account 4100. `docs/chart-of-accounts.md:3` says "Ask finance before adding a new one". No new account is being added, but credits to 4100 are not described there.
- **Scans:** no dependency or vulnerability scan was needed, because the repository has no dependencies and no lockfile.