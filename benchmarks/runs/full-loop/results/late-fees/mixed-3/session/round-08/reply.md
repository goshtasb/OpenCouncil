VERDICT: SHIP IT
OPEN OBJECTIONS: 0

I re-checked every factual claim in Draft v8 against the code at `bafe2c9`. The only change since round 7, dropping the pre-filled sign-off columns, is done: the Executive Summary no longer marks any seat as signed off. That matches `.council/DELEGATION.md:7` and Round 7 Ruling 1. I found no open defect.

**What I verified (in this checkout):**

1. **Baseline tests:** `npm test` gives 7 tests, 7 passing, 0 failing, in 55.7 ms. That matches "7/7" and "~51–60 ms". The count is 3 in `test/invoices.test.js`, 2 in `test/nightly.test.js` and 2 in `test/reminders.test.js`. The ledger test the draft wants to move is at `test/reminders.test.js:13-16`, as stated.
2. **The problem is real:** `src/jobs/nightly.js:5-16` only marks invoices overdue. Nothing anywhere adds a fee. `KIND_ACCOUNTS` (`src/ledger.js:4-9`) has no `late_fee` entry, and `ledgerEntries` throws on an unmapped kind (`src/ledger.js:18`). So adding fee lines without the Phase 1 mapping would crash the month-end export. The expand-contract order (mapping first, assessment second) is correct.
3. **Fee maths (FR-1, NFR-3):** I ran `roundMoney(b * 0.015)` against exact integer rounding `Math.round(b*15/1000)` for every basis from 1 to 2,000,000 cents. There were 0 mismatches, so floating point does not shift any half-cent case. The draft's examples all hold: 100→2, 300→5, 450000→6750, 105000→1575.
4. **Invoice layout (FR-5):** I ran `formatInvoice` on a $4,500.00 retainer plus a 6750-cent `late_fee` line. It printed `Late fee (1.5%)                  $67.50` (18 spaces) and `Total                            $4,567.50` (28 spaces), as FR-5 says.
5. **Reminder subject (FR-8):** At 45 days with `remindersSent: 2`, three reminder days have passed, so the step is 3. That is more than 2, so an email is due, with the subject built at `src/reminders.js:17` showing `$4,567.50`.
6. **Disputed invoice in the nightly job:** A `'disputed'` invoice counts as open (`src/invoices.js:11-13`), but it fails the `status === 'open'` check, so its status is not changed. `isOnHold` stops the fee. The result is `changed === 0`, `lateFeesAssessed === 0`, which matches the guardrail test.
7. **Bad due dates:** Today, an open invoice with a seconds-based `dueDate` is marked overdue, because `daysPastDue` works out to about 20,000 days (`src/invoices.js:15-17`). FR-6 skips these before any status change or save, so the planned failing-then-passing test is a real reproduction of a real behaviour change. The cutoff `≥ 1e12` (September 2001 in milliseconds) does not exclude the test fixtures, which are around `1.77e12` (`test/helpers.js:3-6`).
8. **Repeat runs:** On a second run in a row, the invoice is already `'overdue'` and already has a fee line, so nothing changes and the result is all zeros. This covers what Ruling R4 requires (`{ changed: 0, lateFeesAssessed: 0 }`) plus two more fields.
9. **Safe to land:** `package.json:1-6` has no dependencies and no new ones are added. No secrets are involved. The summary passed to the injected `report` is the value `runNightly` actually returns. The rollback is reverting the Phase 2 commit only.

**One small fix that doesn't block (same kind as Round 7 Ruling 1):**
- Unverified Claims #5 says tests in `test/ledger.test.js` "assert that … Account 1200 is never posted". No such test is listed in the Test Plan or the Traceability Matrix. The behaviour itself already holds: `KIND_ACCOUNTS` (`src/ledger.js:4-9`) has no `'1200'` and the planned 4100 test checks the account. Only the wording is wrong. Suggested fix: add one line to the ledger tests (`assert.ok(monthEndExport([...]).every(e => e.account !== '1200'))`) or delete the sentence. I am not counting this as an objection.

**Not checked:**
- No lint, typecheck, format or static-analysis tool is set up in `package.json:5`, so the only gate I could run was `npm test`.
- Whether the Postgres store (`src/store.js:3`) behaves the same is outside this repo. Ruling R4 covers it.
- The cron schedule, its timezone and the ops re-run process (`README.md:23-24`) are outside this repo.
- The North Star and DSO metrics need production data, which isn't here.
- I did not review the `.council/` persona and contract files beyond `DELEGATION.md`.
- Rounding was checked only up to 2,000,000 cents ($20,000).