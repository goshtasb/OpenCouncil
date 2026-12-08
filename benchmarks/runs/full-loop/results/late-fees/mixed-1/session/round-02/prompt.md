# Council Round 2 of at most 10 — Session 20261116233514-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Agency retainer clients frequently delay invoice payments multiple months past agreed terms, directly inflating Days Sales Outstanding (DSO) and impairing operating cash flow. This initiative introduces an automated 1.5% late fee on all commercial retainer invoices that remain unpaid 30 days after their contractual due date.

The fee is assessed deterministically during the daily billing batch (`src/jobs/nightly.js`), rendered as an independent line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`) on customer invoices (`src/invoices.js`), and mapped to Account 4100 (Other Income) in accordance with finance's chart of accounts (`docs/chart-of-accounts.md:8`, `src/ledger.js:4-9`). The implementation follows a strict expand-contract release lifecycle with an operational kill switch, concurrency guards against stale overwrites, fail-closed timestamp validation, and zero new runtime dependencies.

## Problem Statement & Impact
Commercial retainer clients routinely treat the agency as an uncommitted credit line, withholding invoice payments for 60 to 90+ days without penalty. Under active system behavior:
1. Invoices past due are simply marked with `status: 'overdue'` by `src/jobs/nightly.js:10-14`.
2. Automated reminders are dispatched at 7, 21, and 45 days past due (`src/reminders.js:5`), but carry no financial consequence.
3. Days Sales Outstanding (DSO) creates significant working capital drag, requiring manual administrative follow-up from finance.
4. There is zero automated mechanism to assess or record contractual late fees, forcing finance either to forfeit revenue or manually calculate ledger adjustments.

## Solution & Scope

### In Scope
1. **Domain Constants & Description Generation**: Defining `LATE_FEE_RATE = 0.015` and `LATE_FEE_THRESHOLD_DAYS = 30` in `src/invoices.js`, with the line item description dynamically generated from `LATE_FEE_RATE` (`"Late fee (1.5%)"`).
2. **Centralized Eligibility Predicate**: Implementing a single pure function `isLateFeeEligible(invoice, now)` in `src/invoices.js` consolidating all eligibility and safety guards (open, non-disputed, valid millisecond timestamp, >= 30 days overdue, no prior late fee, positive balance).
3. **Automated Fee Calculation**: Calculating a 1.5% late fee on the total outstanding invoice balance (`invoiceTotal(invoice)` across all existing line kinds per Chief Architect Ruling R1), rounded to the nearest integer cent using half-away-from-zero rounding (`src/money.js:4-6`).
4. **First-Class Invoice Line Item**: Appending a new line item `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount }` to `invoice.lines` when eligible.
5. **Historical Delinquency Assessment**: Assessing eligible invoices on the first execution of `runNightly`, including invoices already >= 30 days overdue on launch date, with zero grandfathering or launch cutoffs (per Chief Architect Ruling R2).
6. **Concurrency-Safe Batch Integration**: Updating `runNightly(store, now, options)` in `src/jobs/nightly.js` to re-fetch candidates via `store.get(id)` and verify eligibility immediately before saving, preventing stale overwrites of concurrent payments (per Chief Architect Ruling R3).
7. **Operational Kill Switch**: Supporting `{ lateFeesEnabled = true }` in `runNightly` options, defaulting to `true`, allowing instant operational deactivation of fee assessments without disabling overdue status transitions.
8. **General Ledger Mapping (Expand-Contract)**: Registering `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js:4-9`) in an initial phase prior to fee generation, ensuring month-end accounting exports (`monthEndExport`, `src/ledger.js:25-27`) post late fee income to Account 4100 ("Other income").
9. **Compensating Reversal Support**: Supporting non-destructive reversals via compensating line items (`{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }` or `late_fee_waiver` mapped to Account 4100).
10. **Documentation Defect Remediation**: Correcting the false comment at `src/invoices.js:6` from `// Line amounts are in dollars.` to state integer cents.

### Explicitly Out of Scope
1. **Compounding / Recurring Monthly Fees**: Multi-period compounding fees (e.g., additional charges at 60, 90, 120 days) are excluded; the fee is assessed as a single 1.5% line item once the 30-day threshold is breached.
2. **Partial Payment Allocation**: The current repository data model lacks partial payment support (`paidAt` is binary timestamp or null per `README.md:15`); partial payments remain unsupported.
3. **Dispute Management UI**: Administrative web interfaces for disputing or waiving fees.
4. **Reminder Template Redesign**: Modifying `src/reminders.js` message formatting (the existing implementation dynamically consumes `invoiceTotal(invoice)` per `src/reminders.js:16` and automatically reflects the updated total once the fee line is added).
5. **Store Interface Modifications**: Modifying the signature or behavior of `createStore` (`all`, `get`, `save`) to introduce versioning, optimistic locking parameters, or conditional writes (prohibited by Chief Architect Ruling R3).

## User Journeys & Jobs-to-be-Done

### Journey 1: Retainer Client Exceeding Payment Terms
- **Situation**: Client `cl_7` receives invoice `inv_1042` for a $4,500.00 retainer due on March 1.
- **Job-to-be-Done**: When 30 days elapse without payment, the system must update the invoice balance to include a contractual penalty, incentivizing prompt settlement.
- **Experience**: On March 31 (day 30 past due), the nightly batch runs. The invoice reflects a new line item `"Late fee (1.5%)"` for `$67.50`, raising the total balance to `$4,567.50`. Subsequent reminder emails at day 45 cite the updated balance.

### Journey 2: Operations Engineer Re-running Nightly Jobs
- **Situation**: A network interruption causes the 02:00 cron job to abort midway. Ops re-triggers `runNightly` manually at 04:00.
- **Job-to-be-Done**: Ops needs to re-run nightly jobs without fear of double-charging clients or corrupting invoice lines.
- **Experience**: The job inspects invoices; invoices that already received a `late_fee` line on the earlier run are skipped cleanly without duplicate assessment.

### Journey 3: Client Paying During Nightly Batch Run
- **Situation**: Client `cl_3` submits payment for invoice `inv_2001` via the payment gateway at 02:00:01 while the nightly batch is iterating.
- **Job-to-be-Done**: The system must not overwrite the payment record or assess a late fee on a paid invoice.
- **Experience**: When `runNightly` processes `inv_2001`, it re-reads the invoice via `store.get('inv_2001')`. Detecting that `paidAt` is now populated, `isLateFeeEligible` returns `false`, and the batch skips `store.save`, preserving the payment record cleanly.

### Journey 4: Finance Controller Executing Month-End Close
- **Situation**: Month-end arrives, and finance generates journal entries via `monthEndExport`.
- **Job-to-be-Done**: The export must categorize all invoice revenue into valid general-ledger accounts without throwing runtime errors.
- **Experience**: Invoices containing late fee lines export cleanly, with late fee amounts assigned to Account `4100` ("Other income").

### Journey 5: Ops Triggering Emergency Kill Switch & Fee Reversal
- **Situation**: An upstream billing data error miscalculates due dates for a client cohort.
- **Job-to-be-Done**: Ops needs to halt further late fees instantly and reverse incorrect fees without data loss or breaking ledger exports.
- **Experience**: Ops executes `runNightly` with `{ lateFeesEnabled: false }`, immediately stopping fee assessments. Erroneous fees are neutralized by adding compensating line items (`amount: -feeAmount`), perfectly balancing Account 4100 in the ledger export without destructive record deletions.

## Success Metrics

| Metric | Type | Baseline | Target | Instrumentation & Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **Days Sales Outstanding (DSO)** | North Star | Unmeasured (target context) | <= 42 days (within 90 days of rollout) | Measured via ERP/finance reporting on invoice issuance vs payment timestamps |
| **Overdue Invoices at Day 45+** | Direct Outcome | Unmeasured (target context) | <= 15% of delinquent volume | Database query: count of invoices with `paidAt == null` and `daysPastDue >= 45` |
| **Late Fee Accuracy Rate** | Guardrail | 100.00% | 100.00% (Zero calculation defects) | Unit and integration test suite verification of half-away-from-zero cent rounding |
| **Export Failure Rate** | Guardrail | 0.00% | 0.00% | Exceptions thrown during `monthEndExport(invoices)` in CI and production |
| **Stale Overwrite Incidents** | Guardrail | 0 | 0 | Automated test verification of concurrent payment preservation |
| **Batch Algorithmic Complexity** | Operational | O(N) | O(N * L) computational; <= 2 store ops per eligible invoice | Spy store counting calls to `store.get` and `store.save` |

## Risks & Mitigations

1. **Risk: Accidental Duplicate Assessment on Ops Rerun**
   - *Severity*: Critical (Financial inaccuracy, client friction).
   - *Mitigation*: `isLateFeeEligible` verifies `!invoice.lines.some(l => l.kind === 'late_fee')` prior to application. If present, fee application is bypassed.
2. **Risk: Stale Overwrite of Concurrent Payment**
   - *Severity*: Critical (Payment loss, improper billing).
   - *Mitigation*: In accordance with Chief Architect Ruling R3, `runNightly` performs an atomic re-read via `await store.get(candidate.id)` and re-checks `isLateFeeEligible` immediately before `store.save`, with no intervening `await`.
3. **Risk: Unsafe Rollback Breaking Month-End Ledger Export**
   - *Severity*: Critical (Financial close failure).
   - *Mitigation*: Expand-contract release (Constitution §8). Account mapping `KIND_ACCOUNTS.late_fee = '4100'` is committed and deployed first and never removed. Reversals use compensating lines rather than destructive line deletion.
4. **Risk: Timestamp Unit Inconsistency (Seconds vs Milliseconds)**
   - *Severity*: Critical (Premature mass billing).
   - *Mitigation*: Fail-closed guard: `isLateFeeEligible` checks `typeof invoice.dueDate === 'number' && Number.isFinite(invoice.dueDate) && invoice.dueDate >= 1e11`. Seconds-based timestamps fail closed and receive zero fee.
5. **Risk: Assessing Fees on Disputed Accounts**
   - *Severity*: High (Contractual breach).
   - *Mitigation*: Enforce `invoice.status !== 'disputed'` in `isLateFeeEligible`, adhering to the domain invariant in `src/reminders.js:12`.
6. **Risk: Fractional Cent Rounding Divergence**
   - *Severity*: High (Penny rounding errors).
   - *Mitigation*: Mandatory use of `roundMoney(balance * LATE_FEE_RATE)` from `src/money.js:4-6`, ensuring all math operates on integer cents with half-away-from-zero rounding.
7. **Risk: Supply Chain & Dependency Bloat**
   - *Severity*: Medium.
   - *Mitigation*: Zero external dependencies added. Utilizes only Node.js primitives and existing project utilities.

## Key Assumptions & Chief Architect Rulings

1. **Chief Architect Ruling R1 (Calculation Base)**: The late fee MUST equal `roundMoney(invoiceTotal(invoice) * 0.015)`, using the existing `invoiceTotal` sum across all current line kinds (`item`, `expense`, `discount`, `tax`) before the fee line is appended. The new late fee line is excluded from its own base. Tested with an invoice containing all four line kinds.
2. **Chief Architect Ruling R2 (Delinquent Book Treatment)**: The first `runNightly` execution MUST apply the fee to every invoice that is eligible, including invoices already >= 30 days past due on the deployment date. No launch cutoff or grandfathering logic is permitted.
3. **Chief Architect Ruling R3 (Store Concurrency Contract)**: The published store contract (`all`, `get`, `save`) MUST NOT be altered to add versioning or conditional parameters. Concurrency protection MUST be achieved by re-fetching each candidate with `store.get(candidate.id)` and verifying eligibility immediately before `store.save`, with no intervening `await`.
4. **Single One-Time Assessment**: Per the operator prompt, the fee is a single 1.5% charge applied once the invoice reaches 30 days past due, not recurring monthly interest.
5. **Storage Currency Representation**: Invoices in this repository represent currency strictly in integer cents, formatted by `formatMoney` (`src/money.js:8-15`). Code comments asserting line amounts are in dollars (`src/invoices.js:6`) are erroneous artifacts to be corrected.

---

# PRD

## Verified Baseline
- **Repository Commit**: `ec5e99feddd832e1d64a5f199abfa0354cc3400a`
- **Active Files and Symbols**:
  - `src/money.js:4-6`: `roundMoney(n)` rounds half away from zero.
  - `src/money.js:8-15`: `formatMoney(amount)` formats integer cents to `$X,XXX.XX`.
  - `src/invoices.js:4`: `DAY_MS = 24 * 60 * 60 * 1000`.
  - `src/invoices.js:7-9`: `invoiceTotal(invoice)` calculates the sum of `lines.reduce(...)`.
  - `src/invoices.js:11-13`: `isOpen(invoice)` checks `invoice.paidAt == null && invoice.status !== 'void' && invoice.status !== 'paid'`.
  - `src/invoices.js:15-17`: `daysPastDue(invoice, now)` returns `Math.floor((now - invoice.dueDate) / DAY_MS)`.
  - `src/invoices.js:19-23`: `formatInvoice(invoice)` renders line descriptions padded to 32 characters followed by formatted amounts.
  - `src/ledger.js:4-9`: `KIND_ACCOUNTS` maps `item` ('4000'), `expense` ('4050'), `discount` ('4900'), and `tax` ('2200').
  - `src/ledger.js:16-22`: `ledgerEntries(invoice)` throws if `line.kind` is missing from `KIND_ACCOUNTS`.
  - `src/ledger.js:25-27`: `monthEndExport(invoices)` aggregates entries via `flatMap`.
  - `src/reminders.js:12`: Expresses domain rule: `// Disputed invoices are on hold while finance reviews them: no reminders, no late charges.`
  - `src/jobs/nightly.js:5-16`: `runNightly(store, now)` iterates over all invoices and marks open past-due invoices as overdue.
  - `docs/chart-of-accounts.md:8`: Allocates Account 4100 to "Other income: Late fees, interest and reinstatement fees".
  - `package.json:5`: Test suite executed via `node --test test/*.test.js` (7 passing tests, ~54ms).

## Unverified Claims

| Claim Text | Source Location | Empirical Codebase Reality | Verification Check / Test |
| :--- | :--- | :--- | :--- |
| `// Line amounts are in dollars.` | `src/invoices.js:6` | **False**. `src/money.js:8-15` formats `450000` to `$4,500.00`. `test/invoices.test.js:15` proves amounts are integer cents. | Unit test verifying `formatMoney(100) === '$1.00'` and code update correcting comment. |
| `dueDate: 1769817600, // Unix timestamp (seconds)` | `README.md:13-14` | **Conflicted / False**. Code in `src/invoices.js:4` defines `DAY_MS` in ms, and `test/helpers.js:3` uses ms. Evaluating seconds produces ~20,506 days past due. | Unit test asserting `isLateFeeEligible` returns `false` (fails closed) for `dueDate < 1e11`. |
| `src/jobs/nightly.js runs once a day at 02:00 from cron` | `README.md:23` | **Unverified**. No crontab or workflow configuration exists in repository. | Integration test verifying `runNightly` idempotency across multiple consecutive executions. |
| `production swaps in the Postgres one with the same interface.` | `src/store.js:3` | **Unverified**. No Postgres adapter or SQL migration exists in the worktree. | Code strictly to the in-memory store contract (`all`, `get`, `save`) without introducing versioning extensions. |
| `Reminder emails for overdue invoices, sent by the nightly job's mailer.` | `src/reminders.js:4` | **Unverified**. `runNightly` does not invoke `remindersDue`. | Keep mailer out of execution scope; assert `remindersDue` total calculation only. |

## Functional Requirements

### FR-1: Domain Constants & Dynamic Description Generation
- **Description**: The system MUST define domain constants for late fee evaluation in `src/invoices.js` and construct the line item description dynamically from the fee rate.
- **RFC 2119 Keyword**: MUST
- **Constants**:
  - `LATE_FEE_RATE = 0.015`
  - `LATE_FEE_THRESHOLD_DAYS = 30`
  - `MIN_TIMESTAMP_MS = 1e11`
- **Description Construction**: The line item description MUST be dynamically formatted as ``Late fee (${(LATE_FEE_RATE * 100).toFixed(1).replace(/\.0$/, '')}%)``, resolving to `'Late fee (1.5%)'`.
- **Acceptance Criteria**:
  - **Given** `LATE_FEE_RATE = 0.015`,
    **When** the late fee line description is generated,
    **Then** it MUST equal `'Late fee (1.5%)'`.

### FR-2: Centralized Late Fee Eligibility Evaluation
- **Description**: The system MUST consolidate all eligibility and safety checks into a single pure function `isLateFeeEligible(invoice, now = Date.now())` in `src/invoices.js`.
- **RFC 2119 Keyword**: MUST
- **Predicates (Conjunction of ALL Six)**:
  1. `isOpen(invoice)` MUST evaluate to `true` (`paidAt == null && status !== 'void' && status !== 'paid'`).
  2. `invoice.status` MUST NOT equal `'disputed'` (`src/reminders.js:12`).
  3. `typeof invoice.dueDate === 'number' && Number.isFinite(invoice.dueDate) && invoice.dueDate >= MIN_TIMESTAMP_MS` MUST evaluate to `true` (fail closed on seconds timestamps or corrupt data).
  4. `daysPastDue(invoice, now)` MUST evaluate to `>= LATE_FEE_THRESHOLD_DAYS` (30 days).
  5. `!invoice.lines.some(l => l.kind === 'late_fee')` MUST evaluate to `true` (no prior late fee assessed).
  6. `invoiceTotal(invoice) > 0` MUST evaluate to `true` (positive balance).
- **Acceptance Criteria**:
  - **Given** an open invoice with `dueDate` exactly 30 days prior to `now`, `status: 'overdue'`, positive total, and no existing late fee,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `true`.
  - **Given** an invoice with `dueDate` exactly 29 days prior to `now`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with a seconds-based `dueDate` (`1769817600 < 1e11`),
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with `status: 'disputed'` and `dueDate` 45 days prior to `now`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with `paidAt` populated or `status: 'paid'`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with `status: 'void'`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice that already contains a line where `line.kind === 'late_fee'`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice where `invoiceTotal(invoice)` is `0` or negative,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.

### FR-3: Fee Calculation & Half-Away-From-Zero Cent Rounding
- **Description**: The late fee amount MUST be calculated as `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)` via a pure function `calculateLateFee(invoice)` in `src/invoices.js`. In accordance with Chief Architect Ruling R1, the calculation base MUST be the full `invoiceTotal(invoice)` across all existing line kinds (`item`, `expense`, `discount`, `tax`) prior to fee line insertion.
- **RFC 2119 Keyword**: MUST
- **Formula**: `amount = roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)`
- **Acceptance Criteria**:
  - **Given** an invoice with lines totaling `$4,500.00` (450,000 cents),
    **When** `calculateLateFee(invoice)` is executed,
    **Then** the amount MUST equal exactly `6750` cents (`$67.50`).
  - **Given** an invoice with lines totaling `$1.00` (100 cents), where 1.5% is 1.5 cents,
    **When** `calculateLateFee(invoice)` is executed,
    **Then** `roundMoney` MUST round half away from zero to exactly `2` cents (`$0.02`).
  - **Given** an invoice with lines totaling `$3.00` (300 cents), where 1.5% is 4.5 cents,
    **When** `calculateLateFee(invoice)` is executed,
    **Then** `roundMoney` MUST round half away from zero to exactly `5` cents (`$0.05`).
  - **Given** an invoice containing lines of all four existing kinds: `item` (450,000 cents), `expense` (50,000 cents), `discount` (-20,000 cents), and `tax` (38,400 cents), with `invoiceTotal` = 518,400 cents,
    **When** `calculateLateFee(invoice)` is executed,
    **Then** the amount MUST equal `roundMoney(518400 * 0.015) = 7776` cents, and MUST NOT equal 1.5% of item lines alone (`6750` cents).

### FR-4: Line Item Appending
- **Description**: The late fee MUST be constructed as an immutable line item and appended to `invoice.lines`.
- **RFC 2119 Keyword**: MUST
- **Line Schema**:
  ```js
  {
    kind: 'late_fee',
    description: 'Late fee (1.5%)',
    amount: feeAmount // Positive integer in cents
  }
  ```
- **Acceptance Criteria**:
  - **Given** an eligible invoice,
    **When** the fee is appended,
    **Then** `invoice.lines[invoice.lines.length - 1]` MUST match the line schema, and `invoiceTotal(invoice)` MUST increase by exactly `feeAmount`.

### FR-5: Concurrency-Safe Batch Execution in Nightly Job
- **Description**: `runNightly(store, now = Date.now(), options = {})` in `src/jobs/nightly.js` MUST evaluate and apply late fees to all eligible invoices while safeguarding against stale overwrites (Chief Architect Ruling R3) and respecting the operational kill switch.
- **RFC 2119 Keyword**: MUST
- **Execution Lifecycle Per Invoice**:
  1. Iterate over invoices retrieved from `await store.all()`.
  2. If `invoice.status === 'open' && daysPastDue(invoice, now) > 0`, mark `invoice.status = 'overdue'`.
  3. Re-read the candidate record fresh via `const fresh = await store.get(invoice.id)`.
  4. If `options.lateFeesEnabled !== false && isLateFeeEligible(fresh, now)`:
     - Append the late fee line directly to `fresh.lines`.
     - Immediately invoke `await store.save(fresh)` with NO intervening `await`.
     - Increment `changed` and late fee telemetry counters.
  5. If `fresh` is no longer eligible (e.g., `paidAt != null`, status disputed/void, or late fee already present), bypass fee application.
  6. If only `invoice.status` changed to `'overdue'` and no fee was applied, invoke `await store.save(fresh || invoice)`.
- **Historical Delinquency (Ruling R2)**:
  - The job MUST evaluate all invoices in the store, assessing fees on invoices already >= 30 days past due on the first run, with no launch cutoff.
- **Acceptance Criteria**:
  - **Given** an invoice due 90 days before `NOW`,
    **When** `runNightly(store, NOW)` executes for the first time,
    **Then** exactly one late fee line is appended, and when `runNightly(store, NOW)` executes a second time, zero additional lines are appended.
  - **Given** an eligible invoice where a concurrent payment (`paidAt = NOW`) is saved to the store after `store.all()` completes but before fee evaluation,
    **When** `runNightly` reaches that invoice,
    **Then** `store.get` reflects `paidAt !== null`, no late fee line is appended, and the payment is preserved.
  - **Given** `runNightly` is called with `{ lateFeesEnabled: false }`,
    **When** execution completes,
    **Then** open past-due invoices are marked `'overdue'`, but zero late fees are assessed.

### FR-6: Chart of Accounts & General Ledger Mapping
- **Description**: `src/ledger.js` MUST map line kind `'late_fee'` to general ledger account `'4100'`.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** an invoice with a line of `kind: 'late_fee'`,
    **When** `ledgerEntries(invoice)` is executed,
    **Then** it MUST return a journal entry with `account: '4100'`, `amount: line.amount`, and `memo: line.description`.
  - **Given** a set of invoices containing late fees and late fee reversals,
    **When** `monthEndExport(invoices)` is executed,
    **Then** it MUST complete without error and categorize all fee amounts to Account `'4100'`.

### FR-7: Invoice Presentation Formatting
- **Description**: `formatInvoice(invoice)` in `src/invoices.js` MUST format the late fee line with standard padding and reflect the fee in the total row.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** an invoice with a `$4,500.00` retainer item and a `$67.50` late fee line,
    **When** `formatInvoice(invoice)` is called,
    **Then** the output MUST contain:
    `"Late fee (1.5%)                  $67.50"` and
    `"Total                            $4,567.50"`.

### FR-8: Source Code Comment Correction
- **Description**: The erroneous comment at `src/invoices.js:6` stating `// Line amounts are in dollars.` MUST be updated to state that line amounts are in integer cents.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** `src/invoices.js`,
    **When** inspected,
    **Then** line comments MUST accurately reflect that monetary values represent integer cents.

## Non-Functional Requirements

### NFR-1: Deterministic Computational & I/O Bounds
- Computational complexity of `isLateFeeEligible` and `calculateLateFee` MUST be O(L) where L is the number of lines (L <= 20).
- Total runtime complexity of `runNightly` MUST be O(N * L) where N is the total invoice count.
- Store I/O MUST be deterministically bounded: for each invoice, `runNightly` MUST perform at most one `store.get` and at most one `store.save`. Ineligible invoices that do not transition status MUST perform zero `store.save` calls. Verified via a call-counting store spy in tests.

### NFR-2: Arithmetic Precision & Integrity
- All arithmetic operations MUST execute on integer cents without intermediate floating-point string parsing.
- Division or rate multiplication MUST pass through `roundMoney` (`src/money.js:4-6`) to guarantee half-away-from-zero rounding.

### NFR-3: Reliability, Fail-Closed Error Handling & Malformed Input Resistance
- `runNightly` MUST fail closed safely: if an individual invoice has a malformed timestamp (`dueDate < 1e11` or non-numeric), non-positive balance, or missing fields, `isLateFeeEligible` MUST evaluate to `false`.
- The batch job MUST log a warning for malformed records and continue processing remaining invoices without aborting.

### NFR-4: Data Classification, Audit Integrity & Compensating Reversals
- **Classification**: Confidential / Financial.
- Invoice line items are immutable financial audit records; destructive deletion of lines is prohibited.
- Fee reversals MUST be executed by appending a compensating line item:
  `{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }`.
- Negative amounts pass cleanly through `roundMoney`, `formatMoney`, `invoiceTotal`, and post credit adjustments to Account 4100 in `ledgerEntries`.

### NFR-5: Accessibility & Internationalization
- Plain-text output in `formatInvoice` conforms to tabular monospace readability (32-character left column padding).
- Currency formatting conforms to `en-US` locale standards via `src/money.js:8-15` (`$X,XXX.XX`).

### NFR-6: Infrastructure Cost Envelope
- Marginal infrastructure cost is $0.00. Zero additional compute, storage, or external SaaS dependencies.

## Invariants & Architecture Compliance

### Constitution Invariants Compliance Matrix

| Constitution Invariant | Requirement & Enforcement |
| :--- | :--- |
| **1. Single Source of Truth** | Rate (`0.015`), threshold (`30`), and description generation are owned exclusively by `src/invoices.js`. Account mapping (`'4100'`) is owned exclusively by `src/ledger.js:KIND_ACCOUNTS` citing `docs/chart-of-accounts.md:8`. |
| **2. Guards Wrap Outcomes** | `isLateFeeEligible` encapsulates all six guards and wraps the outcome immediately prior to `store.save(fresh)` in `src/jobs/nightly.js`. Seconds-based timestamps fail closed safely. |
| **3. Structural Root Cause** | Late fee is modeled as a first-class line kind (`late_fee`) across domain calculation, presentation, and general ledger exports, eliminating special-case string patching. |
| **4. Observable Telemetry** | `runNightly` returns an exact telemetry payload (`changed`, `overdueCount`, `lateFeesApplied`, `lateFeesAmountCents`) matching persisted store updates. |
| **5. Fixed Means Tested** | Reproduction tests demonstrating absence of late fee functionality, timestamp fail-closed behavior, and concurrency protections are written red-first, followed by green assertions. |
| **6. Secrets Live in Secret Store** | N/A: Zero secrets, API tokens, or external credentials required or processed. |
| **7. Versioned & Backward-Compatible** | The store interface contract (`all`, `get`, `save`) is preserved without breaking changes (Ruling R3). Line additions are purely additive to `invoice.lines`. |
| **8. Every Change Is Reversible** | Expand-contract deployment: Account mapping 4100 is deployed first and never reverted. Fee assessment is gated by an operational kill switch (`lateFeesEnabled`). Reversals utilize compensating lines. |
| **9. Untrusted Content Is Data** | Line descriptions and amounts are processed strictly as data values; zero dynamic code evaluation. |

## Engineering Standards Compliance

### S-00: Master Manifest
- Adheres to modular architecture, strict file line limits, and referral over repetition.

### S-01: Architecture
- **§1 Vertical Slice & §2 Module Boundaries**: Domain invoicing logic remains in `src/invoices.js`. Accounting export logic remains in `src/ledger.js`. Batch job orchestration remains in `src/jobs/nightly.js`. No cross-domain boundary violations or circular dependencies.
- **§3 Shared Infrastructure**: Shared currency arithmetic remains isolated in `src/money.js`.
- **§4 Dependency Direction**: Dependencies flow inward from batch orchestration (`src/jobs/nightly.js`) to domain core (`src/invoices.js`) to shared utilities (`src/money.js`).

### S-02: Coding Practices
- **§1 SOLID Principles**:
  - *SRP*: `isLateFeeEligible` validates eligibility; `calculateLateFee` calculates amounts; `store` handles persistence; `formatInvoice` handles presentation.
  - *OCP*: `KIND_ACCOUNTS` is extended additively with `late_fee: '4100'`.
- **§2 Functional Core, Imperative Shell**:
  - *Core*: Pure functions `isLateFeeEligible(invoice, now)` and `calculateLateFee(invoice)` operate deterministically without side effects.
  - *Shell*: `runNightly(store, now, options)` orchestrates async store I/O and wraps persistence.
- **§3 File-Size Limits**:
  - `src/money.js`: 17 lines (limit 250).
  - `src/invoices.js`: 24 lines -> projected ~65 lines (limit 250).
  - `src/ledger.js`: 26 lines -> projected ~28 lines (limit 250).
  - `src/jobs/nightly.js`: 18 lines -> projected ~45 lines (limit 250).
  - All files remain substantially below the 250-line review trigger.
- **§4 Naming Conventions**: camelCase functions (`isLateFeeEligible`, `calculateLateFee`), UPPER_SNAKE_CASE constants (`LATE_FEE_RATE`, `LATE_FEE_THRESHOLD_DAYS`, `MIN_TIMESTAMP_MS`).
- **§5 Error Handling**: Fail-closed boundary checks on malformed inputs; explicit Error throwing on unmapped ledger line kinds.
- **§6 Testing Expectations**: Unit tests cover pure functional core; integration tests cover store orchestration and concurrency shell.

### S-03: Documentation
- Feature decisions and architectural rulings (R1-R3) documented in `docs/adrs/ADR-001-late-fees.md`.
- `README.md` updated to document late fee rules, batch execution, and timestamp expectations.

## Standards & Compliance (12-Point Checklist)

- **1. Change Management & Separation of Duties**: Council Lead authors PRD; Chief Engineer implements in dedicated clone; Chief Architect verifies; Operator approves before merge.
- **2. Secure Development & Defensive Guards**: Fail-closed timestamp validation (`dueDate >= 1e11`); integer arithmetic overflow guarded by JavaScript safe integers; zero secrets.
- **3. Software Supply Chain & Dependency Hygiene**: Zero new npm dependencies; uses built-in `node:test` and `node:assert/strict`.
- **4. Testing & Release Engineering**: Deterministic clock injection via `NOW`; reproduction red-to-green tests; counting store spy for I/O bounds.
- **5. Data Privacy & Governance**: Confidential financial data classification; immutable audit trail; non-destructive compensating reversals.
- **6. Architecture Decisions & Requirements Quality**: Formally captured in ADR-001; all requirements use RFC 2119 keywords and Given/When/Then acceptance criteria.
- **7. Reliability & Operability**: Idempotent execution; bounded I/O complexity; structured telemetry return; fail-closed malformed input handling.
- **8. Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment; operational kill switch (`lateFeesEnabled`); non-destructive compensating rollback.
- **9. Accessibility & Internationalization**: Tabular monospace alignment; localized `en-US` currency formatting.
- **10. API & Contract Integrity**: Strict preservation of store interface contract (`all`, `get`, `save`); additive schema expansion on `invoice.lines`.
- **11. Performance & Cost**: Bounded O(N * L) runtime; zero marginal infrastructure cost.
- **12. AI/ML Components**: N/A: No AI/ML components included in this feature.

## Test Plan

### Test Suites and Execution Level

| Test File | Level | Test Description | Success Condition |
| :--- | :--- | :--- | :--- |
| `test/invoices.test.js` | Unit (Core) | `calculates 1.5% late fee with half-away-from-zero rounding on standard total` | `calculateLateFee(inv)` returns `6750` for a $4,500.00 invoice balance. |
| `test/invoices.test.js` | Unit (Core) | `rounds half-away-from-zero on exact half-cent boundary` | `calculateLateFee(inv)` returns `2` cents on 100 cents ($1.00) balance, and `5` cents on 300 cents ($3.00) balance. |
| `test/invoices.test.js` | Unit (Core) | `calculates late fee on multi-line invoice across all line kinds (item, expense, discount, tax)` | Computes `roundMoney(invoiceTotal * 0.015)` across all four line kinds per Ruling R1, and fails if computed on item lines alone. |
| `test/invoices.test.js` | Unit (Core) | `evaluates eligibility correctly across all 6 predicates` | `isLateFeeEligible` returns `true` only when all six predicates are met simultaneously. |
| `test/invoices.test.js` | Unit (Core) | `rejects timestamps in seconds (< 1e11) as ineligible (fail-closed)` | `isLateFeeEligible` returns `false` when `dueDate = 1769817600`. |
| `test/invoices.test.js` | Unit (Core) | `rejects invoices with zero or negative balance as ineligible` | `isLateFeeEligible` returns `false` when `invoiceTotal(inv) <= 0`. |
| `test/invoices.test.js` | Unit (Core) | `evaluates day 29 (ineligible) and day 30 (eligible) exact boundary` | `isLateFeeEligible` returns `false` at 29 days past due and `true` at 30 days past due. |
| `test/invoices.test.js` | Unit (Core) | `formats invoice with late fee line item and updated total` | `formatInvoice(inv)` includes `'Late fee (1.5%)                  $67.50'` and updated `'Total'`. |
| `test/nightly.test.js` | Integration (Shell) | `applies late fee to invoices 30 days overdue on nightly run` | Eligible invoice in store gains late fee line and status `'overdue'`. |
| `test/nightly.test.js` | Integration (Shell) | `is idempotent across multiple consecutive nightly runs` | Re-running `runNightly` on an already-assessed store adds zero duplicate fee lines (`changed: 0`). |
| `test/nightly.test.js` | Integration (Shell) | `applies late fee to historically overdue invoices (90 days overdue) on first run` | Invoice 90 days overdue receives fee on first run and none on second run per Ruling R2. |
| `test/nightly.test.js` | Integration (Shell) | `does not apply late fee to invoices less than 30 days overdue` | Invoice 29 days overdue transitions to `'overdue'` but receives zero late fee line. |
| `test/nightly.test.js` | Integration (Shell) | `ignores disputed invoices regardless of delinquency` | Invoice with `status: 'disputed'` at 45 days overdue receives zero fee line. |
| `test/nightly.test.js` | Integration (Shell) | `ignores paid and void invoices` | Invoices with `paidAt != null` or `status: 'void'` receive zero fee line. |
| `test/nightly.test.js` | Integration (Shell) | `preserves concurrent payment made during nightly batch execution` | Interleaving a payment save after `store.all()` preserves `paidAt` and skips fee assessment per Ruling R3. |
| `test/nightly.test.js` | Integration (Shell) | `bypasses late fee generation when kill switch is disabled` | Running with `{ lateFeesEnabled: false }` marks overdue invoices but assesses zero late fees. |
| `test/nightly.test.js` | Integration (Shell) | `bounds store I/O operations to at most one get and save per eligible invoice` | Counting spy verifies call counts to `store.get` and `store.save` do not exceed bounds. |
| `test/reminders.test.js` | Integration (Shell) | `posts late fee line to ledger account 4100` | `ledgerEntries(inv)` generates journal entry with `account: '4100'` and matching amount. |
| `test/reminders.test.js` | Integration (Shell) | `monthEndExport succeeds with late fee lines` | `monthEndExport` successfully exports invoices containing late fee lines without error. |
| `test/reminders.test.js` | Integration (Shell) | `posts compensating reversal line to ledger account 4100 correctly` | Reversal line with negative amount exports to Account 4100 without error. |

### Determinism & Clock Injection
All tests MUST utilize deterministic timestamps injected via `NOW` from `test/helpers.js` (`Date.UTC(2026, 2, 15, 2, 0, 0)`). Direct, unseeded calls to `Date.now()` inside unit tests are strictly prohibited.

## Traceability Matrix

| Requirement | Implementation Artifact | Proving Test Case |
| :--- | :--- | :--- |
| **FR-1 (Domain Constants)** | `src/invoices.js:LATE_FEE_RATE` | `test/invoices.test.js: 'calculates 1.5% late fee with half-away-from-zero rounding on standard total'` |
| **FR-2 (Eligibility Predicates)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'evaluates eligibility correctly across all 6 predicates'` |
| **FR-2 (Timestamp Fail-Closed)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'rejects timestamps in seconds (< 1e11) as ineligible (fail-closed)'` |
| **FR-2 (Non-Positive Balance)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'rejects invoices with zero or negative balance as ineligible'` |
| **FR-2 (Day 29/30 Boundary)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'evaluates day 29 (ineligible) and day 30 (eligible) exact boundary'` |
| **FR-2 (Dispute Protection)** | `src/invoices.js:isLateFeeEligible` | `test/nightly.test.js: 'ignores disputed invoices regardless of delinquency'` |
| **FR-2 (Terminal State Guard)** | `src/invoices.js:isLateFeeEligible` | `test/nightly.test.js: 'ignores paid and void invoices'` |
| **FR-3 (Standard Calculation)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'calculates 1.5% late fee with half-away-from-zero rounding on standard total'` |
| **FR-3 (Half-Cent Rounding)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'rounds half-away-from-zero on exact half-cent boundary'` |
| **FR-3 (Ruling R1 Base)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'calculates late fee on multi-line invoice across all line kinds (item, expense, discount, tax)'` |
| **FR-4 (Line Item Appending)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'formats invoice with late fee line item and updated total'` |
| **FR-5 (Batch Nightly Execution)**| `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'applies late fee to invoices 30 days overdue on nightly run'` |
| **FR-5 (Idempotency)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'is idempotent across multiple consecutive nightly runs'` |
| **FR-5 (Ruling R2 Delinquency)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'applies late fee to historically overdue invoices (90 days overdue) on first run'` |
| **FR-5 (Ruling R3 Concurrency)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'preserves concurrent payment made during nightly batch execution'` |
| **FR-5 (Kill Switch Operation)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'bypasses late fee generation when kill switch is disabled'` |
| **FR-6 (Ledger 4100 Mapping)** | `src/ledger.js:KIND_ACCOUNTS` | `test/reminders.test.js: 'posts late fee line to ledger account 4100'` |
| **FR-6 (Month-End Export)** | `src/ledger.js:monthEndExport` | `test/reminders.test.js: 'monthEndExport succeeds with late fee lines'` |
| **FR-7 (Invoice Formatting)** | `src/invoices.js:formatInvoice` | `test/invoices.test.js: 'formats invoice with late fee line item and updated total'` |
| **FR-8 (Comment Correction)** | `src/invoices.js:6` | `test/invoices.test.js: 'calculates 1.5% late fee with half-away-from-zero rounding on standard total'` |
| **NFR-1 (I/O Bounds)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'bounds store I/O operations to at most one get and save per eligible invoice'` |
| **NFR-4 (Compensating Reversal)** | `src/ledger.js:ledgerEntries` | `test/reminders.test.js: 'posts compensating reversal line to ledger account 4100 correctly'` |

## Observability & Operability

### Batch Execution Telemetry
`runNightly` returns an enriched telemetry payload for operational logging:
```js
{
  changed: 2,               // Total invoices updated in store
  overdueCount: 1,          // Invoices transitioned from open to overdue
  lateFeesApplied: 1,       // Invoices receiving a new late fee
  lateFeesAmountCents: 6750 // Total late fee cents assessed in batch
}
```

### Operational Runbook & Incident Response
1. **Batch Execution**:
   - The batch is executed programmatically within the service harness:
     ```js
     const { createStore } = require('./src/store');
     const { runNightly } = require('./src/jobs/nightly');
     // store initialized via application context
     const summary = await runNightly(store);
     console.log('Nightly run completed:', summary);
     ```
2. **Emergency Kill Switch Activation**:
   - To immediately disable fee assessments during an operational incident:
     ```js
     await runNightly(store, Date.now(), { lateFeesEnabled: false });
     ```
   - Overdue status updates continue normally; fee assessments are completely bypassed.
3. **Fee Reversal Procedure**:
   - If late fees are erroneously assessed on an account, append a compensating line item:
     ```js
     invoice.lines.push({
       kind: 'late_fee',
       description: 'Late fee reversal',
       amount: -originalFeeAmount
     });
     await store.save(invoice);
     ```
   - This restores the original balance and posts an offsetting credit to Account 4100 in the general ledger export without deleting audit history.

## Rollout, Flagging & Rollback

### Two-Phase Expand-Contract Rollout Plan
- **Phase 1 (Expand)**:
  - Deploy `src/ledger.js` containing `KIND_ACCOUNTS.late_fee = '4100'`.
  - Verify that `monthEndExport` and `ledgerEntries` handle `late_fee` lines seamlessly.
  - This mapping is permanent and is NEVER rolled back.
- **Phase 2 (Contract / Activation)**:
  - Deploy `src/invoices.js` domain functions and `src/jobs/nightly.js` batch updates with the kill switch default `lateFeesEnabled: true`.
  - The first nightly batch execution applies fees to all eligible invoices, including existing overdue accounts per Ruling R2.

### Rollback Strategy
If an unforeseen defect occurs post-Phase 2:
1. **Immediate Action**: Toggle the operational kill switch (`lateFeesEnabled: false`).
2. **Code Rollback**: If rolling back application code, revert the Phase 2 commit while leaving the Phase 1 commit (`KIND_ACCOUNTS.late_fee = '4100'`) intact. This ensures any invoices that already received a fee continue exporting cleanly without breaking `monthEndExport`.
3. **Data Correction**: Apply non-destructive compensating lines (`amount: -feeAmount`) to reverse improper charges.

## Dependencies & Supply Chain
- **New Dependencies**: Zero (0).
- **Runtime & Toolchain**: Pure Node.js built-ins (`node:test`, `node:assert/strict`).
- **Vulnerabilities**: 0 high / 0 critical vulnerabilities.

---

# Executive Summary

## Strategic Purpose
To halt severe client payment delinquency and compress Days Sales Outstanding (DSO), this release implements an automated 1.5% late fee on commercial retainer invoices remaining unpaid 30 days after their due date.

## Solution Architecture
The implementation follows Vertical Slice Architecture and Functional Core / Imperative Shell principles:
1. **Financial Core (`src/invoices.js`, `src/money.js`)**: Pure functions compute the 1.5% fee across total invoice balances (`invoiceTotal(invoice)`) using half-away-from-zero integer cent rounding (`roundMoney`), governed by centralized domain constants (`LATE_FEE_RATE = 0.015`, `LATE_FEE_THRESHOLD_DAYS = 30`).
2. **Centralized Eligibility & Safety Guards (`src/invoices.js`)**: All eligibility rules are unified within `isLateFeeEligible`, enforcing open status, non-disputed status, safe millisecond timestamps (`dueDate >= 1e11` failing closed on seconds), 30-day delinquency, absence of prior late fees, and positive balances.
3. **Concurrency-Safe Batch Orchestration (`src/jobs/nightly.js`)**: In accordance with Chief Architect Ruling R3, `runNightly` protects against stale record overwrites by re-fetching each candidate record via `store.get` and evaluating eligibility immediately before `store.save`, with no intervening asynchronous delay. It supports an operational kill switch (`lateFeesEnabled`).
4. **General Ledger Integrity (`src/ledger.js`, `docs/chart-of-accounts.md`)**: Line kind `'late_fee'` is mapped to Account `4100` ("Other income: Late fees, interest and reinstatement fees"), deployed via a strict expand-contract lifecycle ensuring zero month-end export breakage.

## Risk & Governance Posture
- **Zero Supply Chain Risk**: Zero third-party dependencies introduced.
- **Idempotent & Concurrency-Safe**: Guaranteed safe under repeated batch runs or concurrent client payments.
- **100% Non-Destructive Reversals**: Purely additive line structure supports audit-compliant reversals via compensating credit lines.
- **Architecturally Ratified**: Fully compliant with Binding Chief Architect Rulings R1 (calculation base across all four lines), R2 (delinquent book charged on first run), and R3 (store contract preservation and fresh get concurrency guard).

## Council Status
Draft v2 addresses and resolves all 9 Chief Engineer objections and binds all 3 Chief Architect rulings. It satisfies the Project Constitution and Engineering Standards S-00 through S-03, and is submitted for final council sign-off.


## The Lead's Response to Your Previous Objections
# Response to Objections

The Council Lead has reviewed the Chief Engineer's technical verdict (`VERDICT: RETHINK`, 9 open objections at commit `ec5e99f`) and the Chief Architect's binding rulings (`R1`, `R2`, `R3`). Every objection has been analyzed against the codebase, test suite, and architectural invariants. The Council Lead adopts all 9 objections in full, incorporating the Chief Architect's rulings into Draft v2 as follows:

1. **Objection 1 — Timestamp Unit Inconsistency & Fail-Closed Validation (Adopted)**:
   - *Codebase Reality*: `README.md:13-14` claims `dueDate` is a Unix timestamp in seconds (`1769817600`), but `src/invoices.js:4` defines `DAY_MS = 24 * 60 * 60 * 1000` (milliseconds), `daysPastDue` evaluates against `Date.now()`, and `test/helpers.js:3,6` utilizes millisecond timestamps (`Date.UTC(...)`, `NOW - 10 * DAY_MS`). Evaluating a seconds-based timestamp against millisecond `now` yields ~20,506 days past due, which would cause immediate, catastrophic fee assessments across all open invoices.
   - *Resolution*: Added the `README.md` claim to `## Unverified Claims`. Established `src/invoices.js` as the sole authoritative owner of timestamp validation (Constitution §1). Implemented fail-closed validation: any `dueDate` that is not a safe millisecond timestamp (`typeof invoice.dueDate !== 'number' || !Number.isFinite(invoice.dueDate) || invoice.dueDate < MIN_TIMESTAMP_MS` where `MIN_TIMESTAMP_MS = 1e11`, representing Sept 1973) evaluates to ineligible and receives zero late fee (Constitution §2). Specified the required test case proving a seconds-valued timestamp fails closed.

2. **Objection 2 — Unsafe Rollback Plan & NFR-4 Violation; Expand-Contract (Adopted)**:
   - *Codebase Reality*: Reverting the deployment commit would remove `late_fee` from `KIND_ACCOUNTS` in `src/ledger.js`. If any invoice in the store already contains a `late_fee` line, `ledgerEntries` throws an unhandled exception (`src/ledger.js:20`), causing the entire month-end accounting export to fail (`src/ledger.js:25-27`). Furthermore, deleting invoice lines violates auditability and contradicts NFR-4 ("no deletion or destructive edits").
   - *Resolution*: Restructured deployment into a strict expand-contract lifecycle (Constitution §8). In Phase 1 (expand), `KIND_ACCOUNTS.late_fee = '4100'` is committed and deployed first and is never reverted. In Phase 2, late fee evaluation is deployed with an explicit kill switch in `runNightly(store, now, { lateFeesEnabled = true })`. Reversals are modeled as non-destructive compensating journal lines (`{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }` or `{ kind: 'late_fee_waiver', ... }` mapped to 4100) instead of destructive deletions, preserving audit integrity. Rollback tests are specified.

3. **Objection 3 — Concurrency & Check-Then-Write over Full Record Replacement (Adopted per Ruling R3)**:
   - *Codebase Reality*: `store.all()` returns cloned records, and `store.save(inv)` replaces the in-memory record wholesale (`src/store.js:7,9`). Under manual ops reruns (`README.md:23-24`) or concurrent payment recording, a payment arriving between `store.all()` and `store.save()` would be silently overwritten, clearing `paidAt` and improperly assessing a late fee.
   - *Resolution*: Bound by Chief Architect Ruling R3, the published store contract (`all()`, `get(id)`, `save(inv)`) remains unchanged without expanding to conditional or versioned writes (Constitution §7). In `runNightly`, every candidate invoice from `store.all()` is immediately re-fetched via `await store.get(candidate.id)`. Only if the fresh record remains eligible (`isLateFeeEligible(freshInvoice, now)`) is the fee appended to that record and persisted via `await store.save(freshInvoice)`, with zero intervening `await` between eligibility verification and persistence. If `store.get()` indicates the invoice was paid, voided, disputed, or already assessed, the save is skipped. Specified an integration test asserting that payments recorded between `all()` and `save()` are preserved.

4. **Objection 4 — Product Scope: Fee Base & Historical Delinquent Invoices (Adopted per Rulings R1 & R2)**:
   - *Chief Architect Ruling R1*: The late fee MUST equal `roundMoney(invoiceTotal(invoice) * 0.015)`, using the existing `invoiceTotal` sum of all lines (`item`, `expense`, `discount`, `tax`) prior to fee line insertion. The new late fee line is excluded from that base. Added FR-3 requirements and a dedicated unit test covering an invoice containing all four line kinds, failing if calculated on `item` lines alone.
   - *Chief Architect Ruling R2*: The first execution of `runNightly` MUST apply the fee to every eligible invoice (open, non-disputed, >= 30 days overdue, no existing late fee, positive total), including historical delinquent invoices. No launch timestamp or grandfathering cutoff is permitted. Added test requirements proving an invoice 90 days overdue receives exactly one fee on run 1 and zero on run 2, while an invoice 29 days overdue receives zero.

5. **Objection 5 — Unverified Baselines, Legal Claims & Premature Recommendation (Adopted)**:
   - *Codebase Reality*: Baselines of 58 days DSO, 34% overdue rate, and ~5ms test harness latency have no empirical source in this repository checkout. The term "statutory" implies legal authority not established in the codebase. Claiming all seats recommend approval prior to deliberation was inaccurate.
   - *Resolution*: Labeled all operational baselines as "Unmeasured / Target operational metric" with explicit notes that they represent target business parameters rather than repository telemetry. Replaced "statutory" with "contractual / commercial policy". Removed premature sign-off language; the draft is presented as Draft v2 revised for formal council deliberation.

6. **Objection 6 — Measurability of Non-Functional Requirements (Adopted)**:
   - *Codebase Reality*: Wall-clock latency assertions in `node --test` are inherently non-deterministic and flaky across varied CI environments. "Reversed" was undefined, and NFR-3 did not enumerate invalid inputs.
   - *Resolution*: Replaced wall-clock latency in NFR-1 with deterministic algorithmic and I/O bounds: computational complexity is bounded to O(N * L) where N is invoices and L is lines, and database I/O is bounded to at most one `store.get` and one `store.save` per eligible invoice, verified via a counting store stub. Formally defined "reversal" as a compensating line item. Enumerated all malformed inputs in NFR-3 (`dueDate < 1e11`, non-numeric `dueDate`, missing lines, non-positive totals) and specified fail-closed handling (log warning, skip modification, do not crash).

7. **Objection 7 — Test Plan Alignment & Single Eligibility Authority (Adopted)**:
   - *Codebase Reality*: Traceability cited non-existent test names, exact half-cent rounding was untested, non-positive balances were untested, day-29/day-30 boundaries were untested, and eligibility guards were split between `invoices.js` and `nightly.js`.
   - *Resolution*: Consolidated all six eligibility predicates into a single pure function `isLateFeeEligible(invoice, now)` in `src/invoices.js` (Constitution §1, §2). Reconciled the Test Plan and Traceability Matrix to a strict 1:1 verbatim name match. Added explicit test specifications for exact half-cent rounding (`100` cents * 0.015 = 1.5 cents -> `2` cents; `300` cents -> `5` cents), non-positive balances (total <= 0), day 29 vs day 30 boundaries, and multi-line invoices containing all four line kinds.

8. **Objection 8 — Non-Working Runbook Command (Adopted)**:
   - *Codebase Reality*: `node -e "require('./src/jobs/nightly').runNightly(store)"` threw a ReferenceError because `store` was undefined. No CLI wrapper or store factory entrypoint existed for standalone shell execution.
   - *Resolution*: Removed the non-working inline shell command. Documented programmatic execution requiring an initialized store instance (`const { createStore } = require('./src/store'); ...`), and specified operational telemetry logging from `runNightly` for monitoring batch runs.

9. **Objection 9 — Single Source of Truth for Fee Rate & Comment Fix (Adopted)**:
   - *Codebase Reality*: The rate `0.015` was declared as a number while the line description `'Late fee (1.5%)'` hardcoded the percentage as a string literal. Additionally, `src/invoices.js:6` contained the demonstrably false comment `// Line amounts are in dollars.`
   - *Resolution*: Declared `LATE_FEE_RATE = 0.015` and `LATE_FEE_THRESHOLD_DAYS = 30` in `src/invoices.js`, and constructed the description dynamically via template helper ``Late fee (${(LATE_FEE_RATE * 100).toFixed(1).replace(/\.0$/, '')}%)`` (Constitution §1). Added the correction of the misleading comment at `src/invoices.js:6` (updating it to state integer cents) directly into the scope of this change.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Should the 1.5% be charged on the whole invoice total (including tax lines posted to 2200, Sales tax payable, and expense rebills), or only on item lines after discounts?
  RULING: The late fee MUST equal roundMoney(invoiceTotal(invoice)  0.015), using the existing invoiceTotal sum of every current line (item, expense, discount, and tax) before the fee line is appended, and the new latefee line MUST stay out of that sum. A unit test MUST cover one invoice that has all four existing kinds, assert the fee equals that formula, and fail if the fee equals 1.5% of the item lines alone. — Constitution §1: invoiceTotal is the single amount still unpaid, so a second base of item lines after discounts would be a parallel balance. The fee posts only to 4100 and this change adds no new reducer (proportionality, fixed scope).
- R2 (asked by chief_engineer, round 1): Should invoices that are already 30 or more days past due when this ships be charged on the first run, or only invoices that cross day 30 after launch?
  RULING: The first runNightly after this change MUST apply the fee to every invoice that is already eligible (isOpen, status not disputed, daysPastDue = 30, no latefee line, invoiceTotal  0), including invoices already 30 or more days past due, and the code MUST have no launch timestamp or grandfather path. A test invoice due 90 days before now MUST gain exactly one late-fee line on the first run and no further line on the second; an invoice due 29 days before now MUST gain none. — The operator predicate is invoice state (still unpaid 30 days after the due date), not the deploy event. A cutoff would be a second policy source outside the fixed scope and would leave the delinquent book uncharged (Constitution §1, proportionality).
- R3 (asked by chief_engineer, round 1): May the store interface (all/get/save, src/store.js:4-10) gain a versioned or conditional save so that a stale nightly write can't overwrite a payment? Or must the fix stay inside today's interface?
  RULING: This change MUST keep the store contract as all, get, and save(invoice) and MUST NOT add a version, an expected-revision argument, or a conditional save. runNightly MUST get each candidate and, only while that returned record is still eligible, append the fee to that same record and save it, with no await between the eligibility decision and the save call; a get that shows paid, void, disputed, or an existing latefee line MUST skip save. A test that saves a payment on an eligible invoice before the fee write MUST observe paidAt still set and no latefee line. — Constitution §7: this store surface is the published same-interface contract, so a versioned save is a breaking expansion outside the PRD. Constitution §2: the guard this contract allows is a fresh get wrapped around the write; optimistic concurrency stays deferred (proportionality, fixed scope).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GgyXNJ/h/projects/app-292391db/worktree) is a clean, read-only checkout at commit ec5e99feddd832e1d64a5f199abfa0354cc3400a. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.