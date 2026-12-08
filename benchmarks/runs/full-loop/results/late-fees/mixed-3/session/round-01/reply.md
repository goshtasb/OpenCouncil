VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 13

I checked the draft against the code at `bafe2c9`. Baseline: `npm test` passes, 7 of 7 tests, duration_ms 62.6. `package.json:5` defines only a `test` script, so the project enforces no linter, typecheck or formatter. There is no lockfile. Git history is one code commit (`74a95f4`) plus `.council`. The core design is sound: a pure fee calculation, a once-only `late_fee` line, the 4100 mapping and the dispute guard. The objections below cover fabricated evidence, an unsafe rollback, unverified assumptions and acceptance criteria that would fail as written.

1. **The draft invents sign-offs, baselines and audit results (Constitution §4).**
   - The Executive Summary says "Chief Engineer & Developer (Claude Code): SIGN-OFF … All file citations, line numbers … confirmed." I have not signed off. It also records a Chief Architect "SIGN-OFF" that has not happened.
   - "56 ms (suite benchmark)" has no source. The suite takes about 62 ms, and that figure is for the whole test runner, not `runNightly`.
   - The DSO "64 days" and the "12%" baseline have no data source in this repo.
   - "`npm audit` returns 0 vulnerabilities" and "SLSA hermetic" are unverified, since there is no lockfile.
   - **Change:** delete all sign-off claims. Mark each baseline "unknown, to be measured from <named source>" or remove it. Replace the audit claim with "no dependencies declared (`package.json:1-6`), no lockfile."

2. **The rollback breaks month-end export (Constitution §8).**
   - `ledgerEntries` throws on any line kind it has no account for (`src/ledger.js:17-18`), and one bad invoice fails the whole export (`src/ledger.js:23-26`).
   - Running `git revert <commit-sha>` on a commit that includes `late_fee: '4100'` leaves the stored `late_fee` lines in place but removes their mapping. Every month-end export after that fails.
   - The draft's claim "Existing late fee lines remain valid ledger line items" is only true if the mapping survives the revert.
   - **Change:** land the `KIND_ACCOUNTS` mapping and its test as a separate commit first. State that rollback reverts only the assessment commit, and that the mapping is never removed while any `late_fee` line exists. Add a test that `monthEndExport` succeeds on `late_fee` lines with no dependency on the assessment code.

3. **Timestamp units are not settled, and the plan does not fail closed (Constitution §2).**
   - `README.md:13-14` says `issuedAt` and `dueDate` are "Unix timestamp (seconds)". Production uses a Postgres store that is not in this repo (`src/store.js:3`, unverified). The draft calls the README false based only on test fixtures (`test/helpers.js:3-6`), and fixtures do not pin production data.
   - I computed that a seconds-based `dueDate` of `1769817600` gives `daysPastDue` = **20,506** at the fixture NOW. Every open invoice would get a fee on the first run.
   - The existing overdue marking has the same exposure, but a fee is direct monetary harm to clients.
   - **Change:**
     - `assessLateFee` must refuse to assess unless `dueDate` is a finite integer ≥ 1e12 (milliseconds), with a red-first test.
     - Correct the README to milliseconds (03 Documentation §6).
     - Correct the stale comment "Line amounts are in dollars." at `src/invoices.js:6`.

4. **Idempotency depends on store behaviour this repo cannot show.**
   - The only guard is the in-memory check `lines.some(l => l.kind === 'late_fee')`. It holds with `createStore`, because `save` replaces the whole document (`src/store.js:9`).
   - README.md:23-24 says ops re-runs the job by hand, so a cron run and a manual run can overlap. Production uses an unseen Postgres store (`src/store.js:3`), and the draft's own runbook queries an `invoice_lines` table. If that store's `save` appends lines instead of replacing them, or if two runs read and write the same invoice at once, an invoice can get two fees. That cannot be ruled out from here.
   - **Change:**
     - Give the fee line a deterministic id: `id: \`${invoice.id}:late_fee\``.
     - Add an in-repo store contract test that any store must pass: `save` replaces `lines`, and saving the same fee line twice still leaves one.
     - Add a test that runs `runNightly` twice in parallel (`Promise.all`) on one store.

5. **"Pure" `assessLateFee` is not pure (02 Coding Practices §2).**
   - FR-2 has it change `invoice.lines` in place.
   - The rollout section has the kill switch read `DISABLE_LATE_FEES` inside it, which ties the function to the process environment.
   - **Change:** add a pure `lateFeeLine(invoice, now)` in `src/invoices.js` that returns a line or `null`. The `runNightly` shell adds the line and saves the invoice. Read any switch in the shell and pass it in.

6. **The kill switch has no requirement or test.** `DISABLE_LATE_FEES=true` appears only under Rollout. It has no FR, no test and no row in the traceability matrix, and it adds new configuration. **Change:** either specify it as an FR (read in `runNightly`, tests for both states, traced) or remove it.

7. **Promised telemetry cannot be built, and the return shape is defined twice (Constitution §1 and §4).**
   - FR-4 says `runNightly` returns `{ changed, lateFeesAssessed }`. The Observability section says `{ scanned, overdueMarked, lateFeesAssessed, changed }`.
   - The `[NIGHTLY-JOB]` log line and the two alerts have no home. `src/` contains no logger or alerting code; `runNightly` returns only `{ changed }` (`src/jobs/nightly.js:15`).
   - **Change:**
     - Define one return shape.
     - Define `changed` as the number of distinct invoices saved, so an invoice that is both marked overdue and given a fee counts once, and test it.
     - Either specify where logging and alerts live, or mark them out of scope.

8. **The FR-3 acceptance text does not match real output.** I ran `formatInvoice` on the example invoice:
   - It prints `"Late fee (1.5%)"` followed by **18** spaces, then `$67.50`. The draft has 17.
   - It prints `"Total"` followed by **28** spaces. The draft has 27.
   - A test that checks for those exact strings fails.
   - **Change:** use the regex form already in the Test Plan, or correct the strings.

9. **Some NFRs are not testable as written, or would make the suite flaky.**
   - NFR-1 sets a 0.05 ms p99 timing check inside `node:test`, which is a wall-clock test with a random outcome.
   - NFR-2's heap difference of "~64 bytes" is not reliably measurable.
   - NFR-6's screen-reader compatibility claim has no measurement method.
   - **Change:** remove these from `npm test`. If a benchmark is wanted, make it a separate script that does not gate the build. Drop NFR-2 and NFR-6, or say how each is measured.

10. **The dispute rule would exist in two places, and part of it is unspecified (Constitution §1).**
    - The disputed hold is currently written inline in `src/reminders.js:12-13`, and the draft adds a second copy.
    - **Change:** extract `isOnHold(invoice)` into `src/invoices.js` and use it in both places, with a test.
    - The rule says "no late charges", but the draft does not say what happens to a fee already charged when an invoice later becomes disputed.
    - QUESTION FOR ARCHITECT: If an invoice is disputed after its late fee was charged, is the fee kept, reversed with a credit line, or removed? If a dispute is resolved after day 30, is the fee charged at the next run?

11. **The fee basis includes sales tax and rebilled expenses, and the draft decides this alone.**
    - Assumption 1 sums every line that is not a late fee. That includes `tax` lines, which post to account 2200 "Sales tax payable" (`docs/chart-of-accounts.md:8`), and `expense` rebills (`docs/chart-of-accounts.md:10`).
    - Charging 1.5% on collected sales tax is a policy and legal decision, and so is whether the fee itself is taxable.
    - QUESTION FOR ARCHITECT: Which line kinds form the 1.5% basis (`item`, `expense`, `discount`, `tax`), and does the late fee line attract tax?

12. **The draft does not say what happens to invoices already more than 30 days overdue at launch.**
    - On the first production run, every open invoice past day 30, including ones months late, gets a fee at once. That run would also trip the draft's own 20% volume alert.
    - QUESTION FOR ARCHITECT: Does the fee apply to invoices whose 30th overdue day fell before launch, or only to invoices that cross day 30 after launch?

13. **The runbook does not work and there is no safe way to undo fees (Constitution §8).**
    - The command `node -e "require('./src/jobs/nightly').runNightly(store)"` fails with a ReferenceError because `store` is not defined, and this repo has no production store to plug in.
    - The SQL query assumes an `invoice_lines` table that cannot be verified here.
    - The "emergency migration script" to strip fee lines does not exist. Deleting lines after a month-end export has already posted them to 4100 would put the accounting system out of sync.
    - **Change:**
      - Specify a real entry point, or point to the ops tooling that owns it.
      - Specify undoing a fee as a reversing credit line rather than deletion; this needs a kind and account ruling. Alternatively, mark data rollback out of scope and say so explicitly.

Not checked:
- The production Postgres store, cron configuration and mailer, which are not in this repo.
- Whether `remindersDue` is actually called by any job: no caller found in `src/` (`src/reminders.js:7` claims "sent by the nightly job's mailer", unverified).
- The contents of `.council/` beyond the standards and constitution supplied in the prompt, including whether those files contain embedded instructions.
- Fee rounding was checked only for bases from 1 to 2,000,000 cents: `roundMoney(b*0.015)` matched exact integer rounding for every value, with no mismatches. Larger bases and negative bases were not checked.
- Licence and vulnerability scanning: nothing to scan, since there are no dependencies and no lockfile.