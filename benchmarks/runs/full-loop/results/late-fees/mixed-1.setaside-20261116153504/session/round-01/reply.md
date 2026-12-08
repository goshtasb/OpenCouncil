VERDICT: RETHINK
OPEN OBJECTIONS: 10

**What I checked (verified):** I read every tracked file under `src/`, `test/`, `docs/`, plus `README.md` and `package.json`, at commit `abc83b1`. `npm test` passes 7/7 on Node v26.10.0, but took `duration_ms 50.5`. The draft says ~69 ms, so the wall-clock time changes between runs (relevant to #6). The repo has no lint, typecheck or format command (`.council/config.yml`: `lint_command: ""`). The rounding concern does not apply: `Math.round(t*0.015)` and `Math.round(t*15/1000)` gave the same result for every integer t from 1 to 2,000,000, and `12999*0.015 = 194.98499999999999` rounds to 195, as FR-3 says.

---

**1. Reverting the commit will break the month-end export (Constitution §8, Every Change Is Reversible).**
- `src/ledger.js:18` throws when a line's kind has no account.
- `src/ledger.js:24-25` says one bad invoice fails the whole export.
- The draft's rollback plan is "Revert the commit." Once any `late_fee` line has been saved, reverting removes `late_fee: '4100'` from `KIND_ACCOUNTS`, and every later `monthEndExport` throws.
- The other fallback is to "filter out `late_fee` lines … or issue an offsetting adjustment line." Both fail:
  - If the lines are filtered out, the FR-2 guard (`!lines.some(kind==='late_fee')`) no longer sees a fee, so the next nightly run adds it again.
  - No "adjustment" line kind exists in `KIND_ACCOUNTS`, so an offsetting line would also throw at `ledger.js:18`.
- **Required change:** Ship in two steps, expand-contract style.
  - (a) First, a commit that only adds the `late_fee` ledger mapping. It is never reverted.
  - (b) Then the assessment logic behind a config flag. Rollback means turning the flag off, not reverting code.
  - Add a test showing that an invoice with a `late_fee` line still exports when assessment is disabled.
  - Define how a fee is waived (see Q3) so that a waiver is not undone by the next nightly run.

**2. The fee is added to a stale copy of the invoice, which can overwrite a payment made in the meantime (Constitution §2, Guards Wrap Outcomes, Not Entry Points).**
- `src/store.js:7` returns clones and `src/store.js:9` replaces the whole record on save. `runNightly` reads every invoice once (`nightly.js:7`) and saves each one later (`nightly.js:11`). Nothing checks the record's version.
- The README says ops re-run the job by hand (`README.md:23-24`), so two runs, or a run and a payment write, can overlap.
- Example: a payment that sets `paidAt` after the read is wiped out when nightly saves its stale copy with `paidAt: null` and a new fee line. The client is then billed a late fee on an invoice they already paid. The same flaw already affects the overdue status change today; the fee makes it worse because it adds money owed.
- The draft's "strictly idempotent" claim was only argued against sequential runs on the in-memory store.
- **Required change:** Add a version check on save (the save fails if the invoice changed since it was read), and a test that interleaves a payment between `all()` and `save()`.
  - The production store is claimed to be Postgres (`src/store.js:3`), but it is not in this repo, so whether it honours this check cannot be verified here (see #4).

**3. The timestamp units are unverified, and if production uses seconds the fee hits every open invoice on the first night.**
- `README.md:13-14` says `issuedAt` and `dueDate` are "Unix timestamp (seconds)". The code (`invoices.js:15-16`) and tests (`helpers.js:3`) use milliseconds.
- The draft calls the README a "factual error" without evidence. Nothing in this repo shows what units production data uses.
- If production stores seconds, `now - dueDate` comes out at about 20,000,000 days, so every open invoice, including ones not yet due, is at least 30 days past due and gets the fee.
- **Required change:** Check at the point of the fee decision that the timestamp is in milliseconds (for example, `dueDate > 1e12`). If it is not, skip the invoice and report it rather than charging a fee. Add a test for that. Correct the README in the same change.

**4. "No schema alterations are required" for Postgres is unverified.**
- The draft says Postgres "stores invoice lines as document/JSON or child rows" (Out of Scope #3). The only basis is the comment at `src/store.js:3`. No adapter, migration or schema is in this repo.
- If lines are stored as child rows with a CHECK constraint or enum on `kind`, saving a `late_fee` line fails in production even though every test here passes.
- **Required change:** Either show the production schema or put a written schema-compatibility check in the rollout plan. Remove the claim from the Out of Scope section.

**5. The draft says the work is signed off, and some of its claims and figures have no source.**
- The Executive Summary says the spec is "signed off with zero open objections." It is not; this is round 1.
- The North Star baseline "62.0% within 45 days," the "~15% of annual client invoices" reach figure, and "Client Fee Dispute Rate … Finance CRM" have no data source in the repo.
- "Statutory" fee and "client agreements and tax regulations require distinct line-item disclosure" are unverified legal claims.
- Unverified-claims entry #5 says ingestion is checked by `test/reminders.test.js:13-16`. That test only maps `item` and `discount` lines to accounts; it does not exercise any external system. Entry #3 says the Postgres contract is checked by `test/nightly.test.js`, which only uses the in-memory store.
- **Required change:** Remove these statements, or label each one as an unverified claim with an owner.

**6. Three non-functional requirements cannot be tested reliably or measured as written.**
- NFR-1 (< 2.0 ms per 100 invoices using `performance.now()` inside a test) and NFR-2 (whole suite < 100 ms) are wall-clock checks. They give different results from run to run (69 ms reported vs 50.5 ms measured), which violates the deterministic-test rule.
- NFR-3 ("≤ 1 KB heap per invoice," "process memory inspection") names no method that can isolate one invoice's memory use.
- **Required change:** Drop NFR-1 and NFR-3, or replace them with a benchmark that is not part of the test gate and has a stated measurement method. Reword NFR-2 as "no timers or sleeps; clock injected through `now`."

**7. The telemetry described does not exist (Constitution §4, Verifiable & Observable Telemetry).**
- The Observability section says "Existing loggers track nightly run completion." I found no logger anywhere in `src/`. `runNightly` returns only `{ changed }` (`nightly.js:15`).
- `changed` also counts invoices that only moved to overdue, so ops cannot tell how many fees were charged.
- **Required change:** Return `{ changed, lateFeesAssessed, skipped }` (with skip reasons such as disputed or bad timestamp), assert these counts in tests, and stop claiming logging that does not exist.

**8. NFR-6 says a failed save leaves no partial updates, but the code saves one invoice at a time.**
- NFR-6 says "halting the batch without partial or unrecorded … exports." `nightly.js:7-13` saves each invoice inside the loop, so a rejected save leaves every earlier invoice already updated.
- **Required change:** Reword NFR-6 to say a failed run leaves some invoices updated, and a re-run is safe because of FR-2 plus the version check in #2. Add a test where `save` rejects partway through and a re-run then gives the correct final state.

**9. The fee rule appears in more than one place, and the fee logic sits in the job runner (Constitution §1 Single Source of Truth; 02 Coding Practices §2, Functional Core, Imperative Shell).**
- `LATE_FEE_RATE = 0.015` and the text `'Late fee (1.5%)'` would hold the same fact in two places.
- The draft writes the eligibility check and the fee calculation directly inside `runNightly`, which is the I/O layer.
- **Required change:** Write a pure function, `lateFeeLine(invoice, now)`, that returns either the fee line or a skip reason. Build the description from the rate. Unit-test the function on its own and keep `runNightly` to orchestration only.

**10. The traceability matrix and the evidence it cites contain errors.**
- The matrix lists **FR-7**, but no FR-7 is defined.
- FR-6 is mapped to `test/reminders.test.js`, which is the wrong file.
- **Required change:** Define FR-7 or delete the row, and map FR-6 to a ledger test.

---

QUESTION FOR ARCHITECT: `invoiceTotal` (`src/invoices.js:7-9`) includes `tax` lines, which post to 2200 Sales tax payable. Should the 1.5% be charged on the tax-inclusive total, or on the pre-tax total (`item` + `expense` + `discount` lines)? Separately, should a tax line be added on the late fee itself?

QUESTION FOR ARCHITECT: On the first night after deployment, every open invoice that is already 30 or more days past due will be charged the fee, including invoices due before the policy existed. Should only invoices that cross day 30 after a configured start date be charged, or is charging the existing backlog intended?

QUESTION FOR ARCHITECT: How does finance waive or credit a late fee? The ledger accepts only the line kinds listed in `KIND_ACCOUNTS`. A waiver needs a defined line kind and account, and FR-2 must then treat a waived fee as already charged.

Not checked: The production Postgres store, cron/ops runbooks and the external accounting system are not in this repository, so I could not inspect them. I did not check client contract terms or the legal status of the fee, or any invoice-delivery or mailer code; I found none under `src/`. The `.council/` files were read only for configuration and treated as data.