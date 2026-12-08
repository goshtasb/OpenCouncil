VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked at baseline `57f4d56`:**
- `npm test` passes: 7 tests, 0 suites, 7 pass, 0 fail, about 50ms.
- The cited lines match the code: `src/ledger.js:4-9` and `:18`, `src/jobs/nightly.js:7-13`, `src/money.js:4-6`, `src/invoices.js:6` and `:11-13`, `src/reminders.js:12-13`, `src/store.js:7-9`, `docs/chart-of-accounts.md:11`, `README.md:13-14` and `:23-24`, `test/helpers.js:3` and `:6-7`.
- The project has no linter, typecheck or formatter (`package.json:5` defines only `test`).
- I checked the rounding claims in Node:
  - `100*0.015` gives `1.5`, which `Math.round` turns into `2`.
  - `450000*0.015` gives `6750`.
  - `${0.015*100}` gives `"1.5"`.
  - For every cent value from 1 to 2,000,000, `Math.round(c*0.015)` matches exact decimal rounding at half-cent values (0 mismatches).
- FR-2, FR-6 and the derived description are correct as written. Objections 1–3 from round 2 are resolved.

1. **Two different definitions of which invoices get validated, and one of them can never throw on NaN (Constitution §1 Single Source of Truth; §5 Fixed Means Tested; 02 Coding Practices §1.1).**
   - **Pass 1 (FR-4):** validates any invoice that is open, not disputed and at least 30 days past due. It does not exclude invoices that already have a `late_fee` line.
   - **FR-2:** throws only for a "fee-eligible invoice". FR-3 defines that with six conditions. Two of them matter here: condition 4 (no existing `late_fee` line) and condition 5 (`invoiceTotal > 0`).
   - **Defect A, NaN can't throw:** `invoiceTotal` (`src/invoices.js:8`) sums the lines, so one NaN line makes the total NaN. `NaN > 0` is `false` (checked in Node), so the invoice fails condition 5 and is not fee-eligible. The FR-2 test "throws `InvalidInvoiceAmountError` … non-integer or NaN" therefore contradicts FR-3. Which result is correct depends on the order of checks, and the spec doesn't fix that order.
   - **Defect B, the two passes disagree:** take an invoice that already has a `late_fee` line plus one malformed line.
     - Pass 1 throws on every run, so `runNightly` never reaches the overdue-marking step for any invoice in the store.
     - The R1 applier, given the same record in Pass 2, would do nothing.
     - Two definitions of the same thing produce opposite results.
   - **Required change:**
     - Define one exported pure predicate, for example `isInLateFeeScope(invoice, now)` = `isOpen && status !== 'disputed' && daysPastDue >= 30 && !hasLateFee`.
     - State that line validation runs right after that predicate passes and before FR-3 conditions 5–6.
     - Require Pass 1 and the applier to call the same function.
     - Add two tests:
       - a NaN line on an in-scope invoice throws;
       - an invoice that already has a fee plus a malformed line does not abort the batch.

2. **The runbook depends on logging that this repository doesn't have (Claims Are Not Evidence; Constitution §4).**
   - Observability & Operability says "inspect `err.invoiceId` or the logged error message".
   - `runNightly` is specified to throw, and nothing in `src/` logs anything (I found no `console` or logger in `src/`).
   - The only caller described is the cron/ops wrapper in `README.md:23-24`: "runs once a day at 02:00 from cron… ops re-runs it by hand". The draft itself lists that as unverified.
   - **Required change:** pick one.
     - Reword the runbook so it relies only on the thrown error's `invoiceId` and message, and record "error is logged by the caller" as an unverified claim; or
     - specify logging inside `runNightly` and test it with an injected logger.

3. **NFR-1 states an allocation bound the design itself breaks.**
   - NFR-1 promises "O(1) auxiliary heap allocations per invoice".
   - FR-2 requires the applier to work on an invoice copy, which costs O(L).
   - Ruling R1 requires a `store.get(id)` per planned invoice. In the reference store, `get` does a `structuredClone` (`src/store.js:8`), which also costs O(L).
   - **Required change:** drop the allocation claim, or restate it as O(L) per invoice. Keep the O(N·L) time bound and the code-audit verification method.

Non-blocking notes:
- `changed` currently counts invoices flipped to overdue (`src/jobs/nightly.js:12`). Under FR-4 it will count every invoice saved, including fee-only saves. No consumer in this checkout reads it. I'd add one sentence to FR-4 saying this is the new meaning.
- The R1 concurrency test needs to change what the store actually holds, not just what `get` returns. Otherwise "persisted state remains `'paid'`" is true by construction and doesn't prove anything.

Not checked:
- The production Postgres store, the cron entry point and the mailer. None of them is in this checkout (`src/store.js:3`, `README.md:23`, `src/reminders.js:7`).
- The external accounting system (`docs/chart-of-accounts.md:7`).
- Node.js version behaviour beyond the locally installed runtime.
- Whether "Ask finance before adding a new one" (`docs/chart-of-accounts.md:3`) applies here. The 4100 row already exists, so I judged no new account is being added. I didn't verify finance sign-off for the `late_fee` kind name.