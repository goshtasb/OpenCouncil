# Council Round 4 of at most 10 — Session 20261116233514-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v4 from the Council Lead
# Product Brief

## Executive Summary
Agency retainer clients frequently delay invoice payments multiple months past agreed terms, directly inflating Days Sales Outstanding (DSO) and impairing operating cash flow. This initiative introduces an automated 1.5% late fee on all commercial retainer invoices that remain unpaid 30 days after their contractual due date.

The fee is assessed deterministically during the daily billing batch (`src/jobs/nightly.js`), rendered as an independent line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`) on customer invoices (`src/invoices.js`), and mapped to Account 4100 (Other income) in accordance with finance's chart of accounts (`docs/chart-of-accounts.md:11`, `src/ledger.js:4-9`). The implementation follows a strict expand-contract release lifecycle with an operational kill switch option, concurrency guards against stale overwrites, fail-closed deep input validation with structured malformed telemetry, and zero new runtime dependencies.

## Problem Statement & Impact
Commercial retainer clients routinely treat the agency as an uncommitted credit line, withholding invoice payments for 60 to 90+ days without penalty. Under active system behavior:
1. Invoices past due are simply marked with `status: 'overdue'` by `src/jobs/nightly.js:9-13`.
2. The domain function `remindersDue` (`src/reminders.js:8-21`) calculates overdue notices at 7, 21, and 45 days past due, but carries no financial consequence.
3. Days Sales Outstanding (DSO) creates significant working capital drag, requiring manual administrative follow-up from finance.
4. There is zero automated mechanism to assess or record contractual late fees, forcing finance either to forfeit revenue or manually calculate ledger adjustments.

## Solution & Scope

### In Scope
1. **Domain Constants & Description Generation**: Defining `LATE_FEE_RATE = 0.015`, `LATE_FEE_THRESHOLD_DAYS = 30`, and `MIN_TIMESTAMP_MS = 1e11` in `src/invoices.js`, with the line item description dynamically generated from `LATE_FEE_RATE` (`"Late fee (1.5%)"`).
2. **Dedicated Deep Input Validation Function**: Implementing a pure function `isLateFeeInputValid(invoice)` in `src/invoices.js` validating record existence, safe millisecond timestamps (`typeof invoice.dueDate === 'number' && Number.isFinite(invoice.dueDate) && invoice.dueDate >= MIN_TIMESTAMP_MS`), array structure (`Array.isArray(invoice.lines)`), and deep line element integrity (`line !== null && typeof line === 'object'`, string non-empty `kind`, string `description`, and `Number.isSafeInteger(line.amount)`).
3. **Centralized Eligibility Predicate**: Implementing a pure function `isLateFeeEligible(invoice, now)` in `src/invoices.js` consolidating all eligibility and safety guards (input validity, open status, non-disputed status, >= 30 days overdue, no prior late fee line, positive balance).
4. **Automated Fee Calculation**: Calculating a 1.5% late fee on the total outstanding invoice balance (`invoiceTotal(invoice)` across all existing line kinds per Chief Architect Ruling R1), rounded to the nearest integer cent using half-away-from-zero rounding (`src/money.js:4-6`).
5. **First-Class Invoice Line Item**: Appending a new line item `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount }` to `invoice.lines` when eligible.
6. **Historical Delinquency Assessment**: Assessing eligible invoices on the first execution of `runNightly`, including invoices already >= 30 days overdue on launch date, with zero grandfathering or launch cutoffs (per Chief Architect Ruling R2).
7. **Concurrency-Safe Batch Integration**: Updating `runNightly(store, now, options)` in `src/jobs/nightly.js` to iterate candidates, re-fetch each candidate fresh via `store.get(id)`, apply status transitions independently of fee evaluation, evaluate fee eligibility on the fresh record, and execute an atomic `store.save(fresh)` with zero intervening `await`, preventing stale overwrites of concurrent payments (per Chief Architect Ruling R3).
8. **Operational Kill Switch Option**: Supporting `{ lateFeesEnabled = true }` in `runNightly` options, defaulting to `true`, allowing operational deactivation of fee assessments without disabling overdue status transitions or generating false malformed telemetry. (Operational deactivation in production requires invoking `runNightly` with this option from the external cron caller/runner).
9. **General Ledger Mapping (Expand-Contract)**: Registering `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js:4-9`) in an initial phase prior to fee generation, ensuring month-end accounting exports (`monthEndExport`, `src/ledger.js:24-26`) post late fee income to Account 4100 ("Other income", `docs/chart-of-accounts.md:11`).
10. **Compensating Reversal Support**: Supporting non-destructive reversals strictly via compensating line items (`{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }`). The line kind `late_fee_waiver` is explicitly prohibited.
11. **Documentation Defect Remediation**: Correcting the false comment at `src/invoices.js:6` to state integer cents, and updating `README.md:13-14` to document millisecond timestamps and late fee rules (FR-9).
12. **Architecture Decision Record (ADR-001)**: Authoring `docs/adrs/ADR-001-late-fees.md` per S-03 §4 documenting context, Chief Architect Rulings R1-R3, expand-contract deployment, and compensating reversal architecture.

### Explicitly Out of Scope
1. **Compounding / Recurring Monthly Fees**: Multi-period compounding fees (e.g., additional charges at 60, 90, 120 days) are excluded; the fee is assessed as a single 1.5% line item once the 30-day threshold is breached.
2. **Partial Payment Allocation**: The current repository data model lacks partial payment support (`paidAt` is binary timestamp or null per `README.md:15`); partial payments remain unsupported.
3. **Dispute Management UI**: Administrative web interfaces for disputing or waiving fees.
4. **Reminder Mailer Infrastructure**: Modifying or triggering external email dispatchers. `src/reminders.js:remindersDue` consumes `invoiceTotal(invoice)` dynamically and will automatically reflect updated balances when queried.
5. **Alternative Reversal Line Kinds**: Line kinds such as `late_fee_waiver` are excluded to prevent crashing `ledgerEntries` and breaking Constitution §1.
6. **Store Interface Modifications**: Modifying the signature or behavior of `createStore` (`all`, `get`, `save`) to introduce versioning, optimistic locking parameters, or conditional writes (prohibited by Chief Architect Ruling R3).

## User Journeys & Jobs-to-be-Done

### Journey 1: Retainer Client Exceeding Payment Terms
- **Situation**: Client `cl_7` receives invoice `inv_1042` for a $4,500.00 retainer due on March 1.
- **Job-to-be-Done**: When 30 days elapse without payment, the system must update the invoice balance to include a contractual penalty, incentivizing prompt settlement.
- **Experience**: On March 31 (day 30 past due), the nightly batch runs. The invoice reflects a new line item `"Late fee (1.5%)"` for `$67.50`, raising the total balance to `$4,567.50`. Subsequent calls to `remindersDue` for day 45 cite the updated balance.

### Journey 2: Operations Engineer Re-running Nightly Jobs
- **Situation**: A network interruption causes the nightly cron runner to abort midway. Ops re-triggers `runNightly` manually.
- **Job-to-be-Done**: Ops needs to re-run nightly jobs without fear of double-charging clients or corrupting invoice lines.
- **Experience**: The job inspects invoices; invoices that already received a `late_fee` line on the earlier run are skipped cleanly without duplicate assessment.

### Journey 3: Client Paying During Nightly Batch Run
- **Situation**: Client `cl_3` submits payment for invoice `inv_2001` via the payment gateway while the nightly batch is iterating.
- **Job-to-be-Done**: The system must not overwrite the payment record or assess a late fee on a paid invoice.
- **Experience**: When `runNightly` processes `inv_2001`, it re-reads the invoice via `store.get('inv_2001')`. Detecting that `paidAt` is now populated, `isOpen(fresh)` returns `false`, and the batch skips `store.save`, preserving the payment record cleanly.

### Journey 4: Finance Controller Executing Month-End Close
- **Situation**: Month-end arrives, and finance generates journal entries via `monthEndExport`.
- **Job-to-be-Done**: The export must categorize all invoice revenue into valid general-ledger accounts without throwing runtime errors.
- **Experience**: Invoices containing late fee lines export cleanly, with late fee amounts assigned to Account `4100` ("Other income").

### Journey 5: Ops Triggering Emergency Kill Switch & Fee Reversal
- **Situation**: An upstream billing data error miscalculates due dates for a client cohort.
- **Job-to-be-Done**: Ops needs to halt further late fees instantly and reverse incorrect fees without data loss or breaking ledger exports.
- **Experience**: Ops executes `runNightly` via the external caller with `{ lateFeesEnabled: false }`, immediately stopping fee assessments while allowing overdue status updates to proceed with zero false malformed telemetry. Erroneous fees are neutralized by adding compensating line items (`amount: -feeAmount`), perfectly balancing Account 4100 in the ledger export without destructive record deletions.

## Success Metrics

| Metric | Type | Baseline | Target | Instrumentation & Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **Days Sales Outstanding (DSO)** | North Star | Unmeasured | <= 42 days (within 90 days of rollout) | Measured via external ERP/finance reporting on invoice issuance vs payment timestamps (unverified in repo) |
| **Overdue Invoices at Day 45+** | Direct Outcome | Unmeasured | <= 15% of delinquent volume | Measured via external reporting/query on invoice delinquent volume (unverified in repo) |
| **Late Fee Accuracy Rate** | Guardrail | N/A (new feature) | 100.00% (Zero calculation defects) | Verified via unit and integration test suite executing half-away-from-zero rounding checks |
| **Export Failure Rate** | Guardrail | 0.00% | 0.00% | Verified via `monthEndExport(invoices)` execution across all line kinds in CI and test suite |
| **Stale Overwrite Incidents** | Guardrail | 0 | 0 | Verified via deterministic concurrent payment integration tests |
| **Batch Algorithmic Complexity** | Operational | O(N) | O(N * L) computational; <= 1 get and <= 1 save per candidate invoice | Verified via call-counting store spy in integration test suite |

## Risks & Mitigations

1. **Risk: Accidental Duplicate Assessment on Ops Rerun**
   - *Severity*: Critical (Financial inaccuracy, client friction).
   - *Mitigation*: `isLateFeeEligible` verifies `!invoice.lines.some(l => l.kind === 'late_fee')` prior to application. If present, fee application is bypassed.
2. **Risk: Stale Overwrite of Concurrent Payment**
   - *Severity*: Critical (Payment loss, improper billing).
   - *Mitigation*: In accordance with Chief Architect Ruling R3, `runNightly` re-reads candidates via `await store.get(candidate.id)`, applies all changes to `fresh`, and calls `store.save(fresh)` with zero intervening `await`.
3. **Risk: Unsafe Rollback Breaking Month-End Ledger Export**
   - *Severity*: Critical (Financial close failure).
   - *Mitigation*: Expand-contract release (Constitution §8). Account mapping `KIND_ACCOUNTS.late_fee = '4100'` is deployed in Phase 1 and never removed. Reversals use compensating lines rather than destructive line deletion or unmapped line kinds.
4. **Risk: Malformed Input and Deep Line Element Corruption**
   - *Severity*: Critical (Batch abort, string concatenation corruption).
   - *Mitigation*: Pure input validator `isLateFeeInputValid` verifies milliseconds `dueDate >= MIN_TIMESTAMP_MS`, `Array.isArray(invoice.lines)`, and every line item's structure (`line !== null`, string `kind`, string `description`, `Number.isSafeInteger(line.amount)`). Malformed records fail closed, increment `lateFeesSkippedMalformed`, and allow batch execution to complete safely.
5. **Risk: Assessing Fees on Disputed Accounts**
   - *Severity*: High (Contractual breach).
   - *Mitigation*: Enforce `invoice.status !== 'disputed'` in `isLateFeeEligible`, adhering to the domain invariant in `src/reminders.js:12-13`.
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
  - `src/ledger.js:15-21`: `ledgerEntries(invoice)` throws if `line.kind` is missing from `KIND_ACCOUNTS`.
  - `src/ledger.js:24-26`: `monthEndExport(invoices)` aggregates entries via `flatMap`.
  - `src/reminders.js:12-13`: Expresses domain rule: `// Disputed invoices are on hold while finance reviews them: no reminders, no late charges. if (invoice.status === 'disputed') continue;`
  - `src/jobs/nightly.js:5-16`: `runNightly(store, now)` iterates over all invoices and marks open past-due invoices as overdue.
  - `docs/chart-of-accounts.md:11`: Allocates Account 4100 to "Other income: Late fees, interest and reinstatement fees".
  - `package.json:5`: Test suite executed via `node --test test/*.test.js` (7 passing tests, ~50ms).

## Unverified Claims

| Claim Text | Source Location | Empirical Codebase Reality | Verification Check / Test |
| :--- | :--- | :--- | :--- |
| `// Line amounts are in dollars.` | `src/invoices.js:6` | **False**. `src/money.js:8-15` formats `450000` to `$4,500.00`. `test/invoices.test.js:15` proves amounts are integer cents. | Code review check verifying comment is updated to specify integer cents. |
| `dueDate: 1769817600, // Unix timestamp (seconds)` | `README.md:13-14` | **False / Conflicted**. Code in `src/invoices.js:4` defines `DAY_MS` in ms, and `test/helpers.js:3` uses ms. Evaluating seconds produces ~20,506 days past due. | FR-9 acceptance test verifying `README.md` documents milliseconds and `isLateFeeInputValid` fails closed on seconds. |
| `src/jobs/nightly.js runs once a day at 02:00 from cron` | `README.md:23` | **Unverified**. No crontab or caller configuration exists in repository. Operational kill switch requires invoking `runNightly` with options from this external caller. | Integration test verifying `runNightly(store, now, options)` honors `{ lateFeesEnabled: false }`. |
| `production swaps in the Postgres one with the same interface.` | `src/store.js:3` | **Unverified**. No Postgres adapter or SQL migration exists in the worktree. | Code strictly to the in-memory store contract (`all`, `get`, `save`) without introducing versioning extensions. |
| `Reminder emails for overdue invoices, sent by the nightly job's mailer.` | `src/reminders.js:4` | **Unverified**. `runNightly` does not invoke `remindersDue`, and no mailer exists in the repository. | Scope restriction: do not wire mailer; test `remindersDue` calculations independently. |
| External ERP / Database metrics for DSO and Day 45+ overdue volume | Product Brief Success Metrics | **Unverified**. No database connection or reporting pipeline exists in this repository. | Mark metrics as unmeasured baselines and label measurement sources as external. |

## Functional Requirements

### FR-1: Domain Constants & Dynamic Description Generation
- **Description**: The system MUST define domain constants for late fee evaluation in `src/invoices.js` and construct the line item description dynamically from the fee rate.
- **RFC 2119 Keyword**: MUST
- **Constants**:
  - `LATE_FEE_RATE = 0.015`
  - `LATE_FEE_THRESHOLD_DAYS = 30`
  - `MIN_TIMESTAMP_MS = 1e11`
- **Description Construction**: The line item description MUST be dynamically formatted as ``Late fee (${(LATE_FEE_RATE * 100).toFixed(1).replace(/\.0$/, '')}%)``, resolving to `'Late fee (1.5%)'`, and exported as `LATE_FEE_DESCRIPTION`.
- **Acceptance Criteria**:
  - **Given** `LATE_FEE_RATE = 0.015`,
    **When** the late fee line description is generated,
    **Then** it MUST equal `'Late fee (1.5%)'`.

### FR-2: Deep Input Validation & Centralized Late Fee Eligibility Evaluation
- **Description**: The system MUST implement a pure input validator `isLateFeeInputValid(invoice)` and a pure eligibility predicate `isLateFeeEligible(invoice, now = Date.now())` in `src/invoices.js`.
- **RFC 2119 Keyword**: MUST
- **Input Validation Rules (`isLateFeeInputValid`)**:
  - `invoice` MUST be a non-null object (`invoice !== null && typeof invoice === 'object'`).
  - `typeof invoice.dueDate === 'number' && Number.isFinite(invoice.dueDate) && invoice.dueDate >= MIN_TIMESTAMP_MS` MUST evaluate to `true` (rejecting seconds-based timestamps, strings, NaN, or corrupt dates).
  - `Array.isArray(invoice.lines)` MUST evaluate to `true`.
  - Every element `line` within `invoice.lines` MUST evaluate to a non-null object (`line !== null && typeof line === 'object'`) with:
    1. `typeof line.kind === 'string' && line.kind.length > 0`
    2. `typeof line.description === 'string'`
    3. `Number.isSafeInteger(line.amount)` (rejecting floats, strings, NaN, Infinity, and nulls).
- **Eligibility Predicates (`isLateFeeEligible` - Conjunction of ALL Conditions)**:
  1. `isLateFeeInputValid(invoice)` MUST evaluate to `true`.
  2. `isOpen(invoice)` MUST evaluate to `true` (`paidAt == null && status !== 'void' && status !== 'paid'`).
  3. `invoice.status` MUST NOT equal `'disputed'` (`src/reminders.js:12-13`).
  4. `daysPastDue(invoice, now)` MUST evaluate to `>= LATE_FEE_THRESHOLD_DAYS` (30 days).
  5. `!invoice.lines.some(l => l.kind === 'late_fee')` MUST evaluate to `true` (no prior late fee assessed, including reversals).
  6. `invoiceTotal(invoice) > 0` MUST evaluate to `true` (positive balance).
- **Acceptance Criteria**:
  - **Given** an open invoice with `dueDate` exactly 30 days prior to `now`, `status: 'overdue'`, positive total, valid lines, and no existing late fee,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `true`.
  - **Given** an invoice with `dueDate` exactly 29 days prior to `now`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with missing `lines` (`invoice.lines === undefined`),
    **When** `isLateFeeInputValid(invoice)` and `isLateFeeEligible(invoice, now)` are evaluated,
    **Then** neither MUST throw an error, and both MUST return `false`.
  - **Given** an invoice containing a null line element (`lines: [null]`),
    **When** `isLateFeeInputValid(invoice)` and `isLateFeeEligible(invoice, now)` are evaluated,
    **Then** neither MUST throw a `TypeError`, and both MUST return `false`.
  - **Given** an invoice containing a line with string `amount` (`amount: '450000'`) or non-integer `amount` (`amount: 450.5`),
    **When** `isLateFeeInputValid(invoice)` and `isLateFeeEligible(invoice, now)` are evaluated,
    **Then** both MUST return `false`.
  - **Given** an invoice with a seconds-based `dueDate` (`1769817600 < 1e11`) or string `dueDate`,
    **When** `isLateFeeInputValid(invoice)` and `isLateFeeEligible(invoice, now)` are evaluated,
    **Then** both MUST return `false`.
  - **Given** an invoice with `status: 'disputed'` and `dueDate` 45 days prior to `now`,
    **When** `isLateFeeEligible(invoice, now)` is evaluated,
    **Then** it MUST return `false`.
  - **Given** an invoice with `paidAt` populated or `status: 'paid'` or `status: 'void'`,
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
    **When** the fee line is appended,
    **Then** `invoice.lines[invoice.lines.length - 1]` MUST match the line schema, and `invoiceTotal(invoice)` MUST increase by exactly `feeAmount`.

### FR-5: Concurrency-Safe Batch Execution in Nightly Job
- **Description**: `runNightly(store, now = Date.now(), options = {})` in `src/jobs/nightly.js` MUST evaluate and apply status transitions and late fees to invoices using a decoupled, fresh-record flow that safeguards against stale overwrites (Chief Architect Ruling R3), executes status transitions independently of fee validation, and respects the operational kill switch option (`options.lateFeesEnabled`).
- **RFC 2119 Keyword**: MUST
- **Execution Lifecycle Per Invoice**:
  1. Retrieve snapshot candidates via `const candidates = await store.all()`.
  2. For each `candidate`:
     - If `!isOpen(candidate)`, continue immediately (skipping unnecessary `store.get`).
     - Fetch fresh instance: `const fresh = await store.get(candidate.id)`.
     - If `!fresh || !isOpen(fresh)`, continue immediately (safely handling records deleted or paid concurrently).
     - Initialize `let modified = false`.
     - **Status Transition Evaluation** (independent of lines structure or fee validation per S-02 §1.1):
       - If `fresh.status === 'open' && daysPastDue(fresh, now) > 0`:
         - `fresh.status = 'overdue'`.
         - Increment `summary.overdueCount`.
         - `modified = true`.
     - **Fee Assessment Evaluation** (only if enabled):
       - If `options.lateFeesEnabled !== false`:
         - If `!isLateFeeInputValid(fresh)`:
           - Increment `summary.lateFeesSkippedMalformed`.
         - Else if `isLateFeeEligible(fresh, now)`:
           - Compute `fee = calculateLateFee(fresh)`.
           - Append `{ kind: 'late_fee', description: LATE_FEE_DESCRIPTION, amount: fee }` to `fresh.lines`.
           - Increment `summary.lateFeesApplied`.
           - Add `fee` to `summary.lateFeesAmountCents`.
           - `modified = true`.
     - **Atomic Persistence**:
       - If `modified`:
         - Invoke `await store.save(fresh)` with NO intervening `await` between evaluation/mutation and `store.save`.
         - Increment `summary.changed`.
  3. Return telemetry object: `{ changed, overdueCount, lateFeesApplied, lateFeesAmountCents, lateFeesSkippedMalformed }`.
- **Historical Delinquency (Ruling R2)**:
  - The job MUST evaluate all invoices in the store, assessing fees on invoices already >= 30 days past due on the first run, with no launch cutoff.
- **Acceptance Criteria**:
  - **Given** an open invoice due 35 days before `NOW`,
    **When** `runNightly(store, NOW)` executes,
    **Then** the invoice in the store MUST have `status: 'overdue'` and exactly one `late_fee` line, and `summary.changed` MUST equal `1`.
  - **Given** an open invoice with `lines: undefined` or seconds `dueDate` that is 10 days past due,
    **When** `runNightly(store, NOW)` executes with default options,
    **Then** the invoice status MUST transition to `'overdue'`, `summary.overdueCount` MUST equal `1`, `summary.lateFeesApplied` MUST equal `0`, and `summary.lateFeesSkippedMalformed` MUST equal `1`.
  - **Given** an open invoice with `lines: undefined` that is 10 days past due,
    **When** `runNightly(store, NOW, { lateFeesEnabled: false })` executes,
    **Then** the invoice status MUST transition to `'overdue'`, `summary.overdueCount` MUST equal `1`, `summary.lateFeesApplied` MUST equal `0`, and `summary.lateFeesSkippedMalformed` MUST equal `0`.
  - **Given** an invoice due 90 days before `NOW`,
    **When** `runNightly(store, NOW)` executes for the first time,
    **Then** exactly one late fee line is appended, and when `runNightly(store, NOW)` executes a second time, zero additional lines are appended.
  - **Given** an invoice with an existing `late_fee` line and a compensating reversal `late_fee` line (`amount: -feeAmount`),
    **When** `runNightly(store, NOW)` executes,
    **Then** zero additional late fee lines are appended (`summary.lateFeesApplied: 0`).
  - **Given** a candidate invoice deleted from the store after `store.all()` completes,
    **When** `runNightly` processes that invoice,
    **Then** `store.get` returns `undefined`, the invoice is skipped without throwing an exception, and `store.save` is not called.
  - **Given** an eligible invoice where a concurrent payment (`paidAt = NOW, status = 'paid'`) is saved to the store after `store.all()` completes,
    **When** `runNightly` reaches that invoice,
    **Then** `store.get` reflects `isOpen(fresh) === false`, no late fee line is appended, `status: 'paid'` and `paidAt` are preserved, and `summary.changed` does not increment.
  - **Given** an open invoice 10 days past due where a concurrent payment is saved after `store.all()` completes,
    **When** `runNightly` reaches that invoice,
    **Then** the invoice is not overwritten to `'overdue'`, `paidAt` is preserved, and `summary.changed` does not increment.
  - **Given** `runNightly` is called with `{ lateFeesEnabled: false }`,
    **When** execution completes on a store with one open past-due invoice,
    **Then** `assert.deepEqual(summary, { changed: 1, overdueCount: 1, lateFeesApplied: 0, lateFeesAmountCents: 0, lateFeesSkippedMalformed: 0 })`.

### FR-6: Chart of Accounts & General Ledger Mapping
- **Description**: `src/ledger.js` MUST map line kind `'late_fee'` to general ledger account `'4100'`. Line kind `'late_fee_waiver'` is strictly prohibited.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** an invoice with a line of `kind: 'late_fee'`,
    **When** `ledgerEntries(invoice)` is executed,
    **Then** it MUST return a journal entry with `account: '4100'`, `amount: line.amount`, and `memo: line.description`.
  - **Given** a compensating reversal line `{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }`,
    **When** `ledgerEntries(invoice)` and `monthEndExport([invoice])` are executed,
    **Then** they MUST complete without error and categorize the negative amount to Account `'4100'`.

### FR-7: Invoice Presentation Formatting
- **Description**: `formatInvoice(invoice)` in `src/invoices.js` MUST format the late fee line with standard padding (32 characters) and reflect the fee in the total row.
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
    **When** verified in review,
    **Then** line comments MUST accurately reflect that monetary values represent integer cents.

### FR-9: Documentation Remediation (`README.md`)
- **Description**: `README.md` MUST be updated to correct the `dueDate` and `issuedAt` documentation from Unix timestamp in seconds to Unix timestamp in milliseconds, and MUST document the 1.5% late fee rules, threshold (30 days), and Account 4100 ledger mapping.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** `README.md`,
    **When** inspected,
    **Then** `dueDate` MUST be documented as milliseconds since epoch, and late fee business rules MUST be clearly stated.

### FR-10: Architecture Decision Record (`ADR-001`)
- **Description**: An Architecture Decision Record `docs/adrs/ADR-001-late-fees.md` MUST be created adhering strictly to S-03 §4, capturing context, Chief Architect Rulings R1 (calculation base across all lines), R2 (delinquent book treatment on first run), R3 (store contract preservation and fresh get guard), expand-contract rollout lifecycle, and compensating reversal architecture.
- **RFC 2119 Keyword**: MUST
- **Acceptance Criteria**:
  - **Given** `docs/adrs/ADR-001-late-fees.md`,
    **When** inspected against S-03 §4,
    **Then** it MUST contain Status (Accepted), Context, Decision, Consequences, and Alternatives Considered, and remain under 150 lines.

## Non-Functional Requirements

### NFR-1: Deterministic Computational & I/O Bounds
- Computational complexity of `isLateFeeInputValid`, `isLateFeeEligible`, and `calculateLateFee` MUST be O(L) where L is the number of lines (L <= 20).
- Total runtime complexity of `runNightly` MUST be O(N * L) where N is the total invoice count.
- Store I/O MUST be deterministically bounded: for non-open invoices (`!isOpen(candidate)`), `runNightly` MUST call `store.get` 0 times and `store.save` 0 times. For candidate invoices, `runNightly` MUST call `store.get` at most 1 time and `store.save` at most 1 time. Ineligible candidates whose status does not change MUST perform 0 `store.save` calls. Verified via a call-counting store spy in tests.

### NFR-2: Arithmetic Precision & Integrity
- All arithmetic operations MUST execute on integer cents without intermediate floating-point string parsing.
- Division or rate multiplication MUST pass through `roundMoney` (`src/money.js:4-6`) to guarantee half-away-from-zero rounding across all values up to 10,000,000 cents.

### NFR-3: Reliability & Fail-Closed Malformed Input Telemetry
- `runNightly` MUST fail closed safely: if an individual invoice is malformed (missing `lines`, non-numeric or seconds-based `dueDate < 1e11`, null line element, string amount, non-integer amount), `isLateFeeInputValid` MUST return `false`, `runNightly` MUST increment `lateFeesSkippedMalformed` (when late fees are enabled), and processing MUST continue without throwing exceptions.

### NFR-4: Data Classification, Audit Integrity & Compensating Reversals
- **Classification**: Confidential / Financial.
- Invoice line items are immutable financial audit records; destructive deletion of lines is prohibited.
- Fee reversals MUST be executed strictly by appending a compensating line item:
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
| **1. Single Source of Truth** | Rate (`0.015`), threshold (`30`), timestamp floor (`1e11`), and description generation are owned exclusively by `src/invoices.js`. Account mapping (`'4100'`) is owned exclusively by `src/ledger.js:KIND_ACCOUNTS` citing `docs/chart-of-accounts.md:11`. Reversals use only `kind: 'late_fee'`. |
| **2. Guards Wrap Outcomes** | `isLateFeeEligible` wraps outcome persistence immediately before `store.save(fresh)` in `src/jobs/nightly.js`. Fail-closed validation rejects malformed records without throwing. Status transitions and fee calculations are cleanly separated. |
| **3. Structural Root Cause** | Late fee is modeled as a first-class line kind (`late_fee`) across domain calculation, presentation, and general ledger exports, eliminating special-case string patching. |
| **4. Observable Telemetry** | `runNightly` returns an exact telemetry payload (`changed`, `overdueCount`, `lateFeesApplied`, `lateFeesAmountCents`, `lateFeesSkippedMalformed`) matching runtime updates. Telemetry is zeroed when fee evaluation is disabled. |
| **5. Fixed Means Tested** | Reproduction tests demonstrating absence of late fee functionality, deep input validation, fail-closed handling, concurrency protections, and exact telemetry are verified. |
| **6. Secrets Live in Secret Store** | N/A: Zero secrets, API tokens, or external credentials required or processed. |
| **7. Versioned & Backward-Compatible** | The store interface contract (`all`, `get`, `save`) is preserved without breaking changes (Ruling R3). Line additions are purely additive to `invoice.lines`. |
| **8. Every Change Is Reversible** | Expand-contract deployment: Account mapping 4100 is deployed first and never reverted. Fee assessment is gated by an operational kill switch option (`lateFeesEnabled`). Reversals utilize compensating lines. |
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
  - *SRP*: `isLateFeeInputValid` validates structure; `isLateFeeEligible` evaluates business policy; `calculateLateFee` calculates amounts; `store` handles persistence; `formatInvoice` handles presentation; `runNightly` separates overdue transitions from fee evaluations.
  - *OCP*: `KIND_ACCOUNTS` is extended additively with `late_fee: '4100'`.
- **§2 Functional Core, Imperative Shell**:
  - *Core*: Pure functions `isLateFeeInputValid(invoice)`, `isLateFeeEligible(invoice, now)`, and `calculateLateFee(invoice)` operate deterministically without side effects.
  - *Shell*: `runNightly(store, now, options)` orchestrates async store I/O and wraps persistence.
- **§3 File-Size Limits**:
  - `src/money.js`: 17 lines (limit 250).
  - `src/invoices.js`: 25 lines -> projected ~80 lines (limit 250).
  - `src/ledger.js`: 28 lines -> projected ~30 lines (limit 250).
  - `src/jobs/nightly.js`: 18 lines -> projected ~55 lines (limit 250).
  - `docs/adrs/ADR-001-late-fees.md`: projected ~95 lines (limit 150 per S-03 §4).
  - All files remain substantially below the 250-line review trigger.
- **§4 Naming Conventions**: camelCase functions (`isLateFeeInputValid`, `isLateFeeEligible`, `calculateLateFee`), UPPER_SNAKE_CASE constants (`LATE_FEE_RATE`, `LATE_FEE_THRESHOLD_DAYS`, `MIN_TIMESTAMP_MS`, `LATE_FEE_DESCRIPTION`).
- **§5 Error Handling**: Fail-closed boundary checks on malformed inputs; explicit Error throwing on unmapped ledger line kinds.
- **§6 Testing Expectations**: Unit tests cover pure functional core in `test/invoices.test.js`; integration tests cover store orchestration, concurrency, and malformed inputs in `test/nightly.test.js`; ledger mapping tests reside adjacent in `test/ledger.test.js`.

### S-03: Documentation
- Feature decisions and architectural rulings (R1-R3) documented in `docs/adrs/ADR-001-late-fees.md`.
- `README.md` updated per FR-9 to document late fee rules, batch execution, and millisecond timestamp expectations.

## Standards & Compliance (12-Point Checklist)

- **1. Change Management & Separation of Duties**: Council Lead authors PRD; Chief Engineer implements in dedicated clone; Chief Architect verifies; Operator approves before merge.
- **2. Secure Development & Defensive Guards**: Fail-closed timestamp, array, and deep line item validation (`Array.isArray`, `dueDate >= 1e11`, `Number.isSafeInteger(amount)`, non-null line objects); integer arithmetic overflow guarded by JavaScript safe integers; zero secrets.
- **3. Software Supply Chain & Dependency Hygiene**: Zero new npm dependencies; uses built-in `node:test` and `node:assert/strict`.
- **4. Testing & Release Engineering**: Deterministic clock injection via `NOW`; reproduction red-to-green tests; counting store spy for I/O bounds.
- **5. Data Privacy & Governance**: Confidential financial data classification; immutable audit trail; non-destructive compensating reversals.
- **6. Architecture Decisions & Requirements Quality**: Formally captured in `docs/adrs/ADR-001-late-fees.md`; all requirements use RFC 2119 keywords and Given/When/Then acceptance criteria.
- **7. Reliability & Operability**: Idempotent execution; bounded I/O complexity; structured telemetry return; fail-closed malformed input handling without halting the batch.
- **8. Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment; operational kill switch option (`lateFeesEnabled`); non-destructive compensating rollback.
- **9. Accessibility & Internationalization**: Tabular monospace alignment; localized `en-US` currency formatting.
- **10. API & Contract Integrity**: Strict preservation of store interface contract (`all`, `get`, `save`); additive schema expansion on `invoice.lines`.
- **11. Performance & Cost**: Bounded O(N * L) runtime; zero marginal infrastructure cost.
- **12. AI/ML Components**: N/A: No AI/ML components included in this feature.

## Test Plan

### Test Suites and Execution Level

| Test File | Level | Test Description | Success Condition |
| :--- | :--- | :--- | :--- |
| `test/invoices.test.js` | Unit (Core) | `generates late fee description dynamically from rate (FR-1)` | Generated description matches `'Late fee (1.5%)'`. |
| `test/invoices.test.js` | Unit (Core) | `calculates 1.5% late fee with half-away-from-zero rounding on standard total (FR-3)` | `calculateLateFee(inv)` returns `6750` for a $4,500.00 invoice balance. |
| `test/invoices.test.js` | Unit (Core) | `rounds half-away-from-zero on exact half-cent boundary (FR-3)` | `calculateLateFee(inv)` returns `2` cents on 100 cents ($1.00) balance, and `5` cents on 300 cents ($3.00) balance. |
| `test/invoices.test.js` | Unit (Core) | `calculates late fee on multi-line invoice across all line kinds (item, expense, discount, tax) (FR-3, Ruling R1)` | Computes `roundMoney(invoiceTotal * 0.015)` across all four line kinds per Ruling R1, and fails if computed on item lines alone. |
| `test/invoices.test.js` | Unit (Core) | `evaluates eligibility correctly across all predicates (FR-2)` | `isLateFeeEligible` returns `true` only when all criteria are met simultaneously. |
| `test/invoices.test.js` | Unit (Core) | `rejects malformed inputs in isLateFeeInputValid and isLateFeeEligible without throwing across all failure modes (FR-2, NFR-3)` | `isLateFeeInputValid` and `isLateFeeEligible` return `false` for missing `lines`, seconds `dueDate < 1e11`, string `dueDate`, null line element, string `amount`, and non-integer `amount`. |
| `test/invoices.test.js` | Unit (Core) | `rejects invoices with zero or negative balance as ineligible (FR-2)` | `isLateFeeEligible` returns `false` when `invoiceTotal(inv) <= 0`. |
| `test/invoices.test.js` | Unit (Core) | `evaluates day 29 (ineligible) and day 30 (eligible) exact boundary (FR-2)` | `isLateFeeEligible` returns `false` at 29 days past due and `true` at 30 days past due. |
| `test/invoices.test.js` | Unit (Core) | `formats invoice with late fee line item and updated total (FR-7)` | `formatInvoice(inv)` includes `'Late fee (1.5%)                  $67.50'` and updated `'Total'`. |
| `test/nightly.test.js` | Integration (Shell) | `transitions open invoice 30+ days overdue to overdue and appends late fee line (FR-4, FR-5)` | Eligible open invoice ends single run with `status: 'overdue'`, exactly one `late_fee` line, and `invoiceTotal` increased by fee. |
| `test/nightly.test.js` | Integration (Shell) | `transitions open malformed invoice to overdue while skipping fee and recording telemetry (FR-5, NFR-3)` | Open invoice with `lines: undefined` at 10 days past due transitions to `'overdue'`, incrementing `overdueCount` and `lateFeesSkippedMalformed` while `lateFeesApplied` is 0. |
| `test/nightly.test.js` | Integration (Shell) | `is idempotent across multiple consecutive nightly runs (FR-5)` | Re-running `runNightly` on an already-assessed store adds zero duplicate fee lines (`changed: 0`). |
| `test/nightly.test.js` | Integration (Shell) | `applies late fee to historically overdue invoices (90 days overdue) on first run (FR-5, Ruling R2)` | Invoice 90 days overdue receives fee on first run and none on second run per Ruling R2. |
| `test/nightly.test.js` | Integration (Shell) | `does not apply late fee to invoices less than 30 days overdue (FR-5)` | Invoice 29 days overdue transitions to `'overdue'` but receives zero late fee line. |
| `test/nightly.test.js` | Integration (Shell) | `does not assess duplicate late fee on invoice with existing late fee and compensating reversal (FR-2, FR-5)` | Invoice containing an initial late fee and a compensating reversal (`amount: -feeAmount`) is skipped for new fees on subsequent runs. |
| `test/nightly.test.js` | Integration (Shell) | `ignores disputed invoices regardless of delinquency (FR-2, FR-5)` | Invoice with `status: 'disputed'` at 45 days overdue receives zero fee line. |
| `test/nightly.test.js` | Integration (Shell) | `skips candidate invoice cleanly if deleted from store after store.all() (FR-5, Ruling R3)` | Candidate invoice deleted after `store.all()` makes `store.get(id)` return `undefined`; batch skips without throwing or calling `store.save`. |
| `test/nightly.test.js` | Integration (Shell) | `preserves concurrent payment made during nightly batch execution on fee candidate (FR-5, Ruling R3)` | Using `createConcurrentStore`, payment saved during `store.all()` survives; fee is skipped and `paidAt` is preserved. |
| `test/nightly.test.js` | Integration (Shell) | `preserves concurrent payment made during nightly batch execution on status-only candidate (FR-5, Ruling R3)` | Using `createConcurrentStore`, payment saved during `store.all()` for 10-day overdue invoice survives; status `'paid'` is preserved. |
| `test/nightly.test.js` | Integration (Shell) | `bypasses late fee generation and records zero fee telemetry when kill switch is disabled (FR-5)` | Running with `{ lateFeesEnabled: false }` marks overdue invoices, but asserts `assert.deepEqual(summary, { changed: 1, overdueCount: 1, lateFeesApplied: 0, lateFeesAmountCents: 0, lateFeesSkippedMalformed: 0 })`. |
| `test/nightly.test.js` | Integration (Shell) | `handles malformed invoices across all failure modes (missing lines, seconds dueDate, string dueDate, null line, string amount, non-integer amount) by incrementing lateFeesSkippedMalformed without aborting (FR-5, NFR-3)` | Batch processes malformed invoices, increments `lateFeesSkippedMalformed`, and completes run safely. |
| `test/nightly.test.js` | Integration (Shell) | `returns exact telemetry for a mixed batch (FR-5, NFR-3, Constitution §4)` | Asserts `assert.deepEqual(summary, expected)` on mixed batch containing status changes, fees, duplicates, malformed, and paid records. |
| `test/nightly.test.js` | Integration (Shell) | `bounds store I/O operations to <= 1 get and <= 1 save per candidate invoice (NFR-1)` | Counting spy verifies call counts: non-open invoices have 0 gets and 0 saves; candidates have <= 1 get and <= 1 save. |
| `test/ledger.test.js` | Unit / Integration | `posts late fee line to ledger account 4100 (FR-6)` | `ledgerEntries(inv)` generates journal entry with `account: '4100'` and matching amount. |
| `test/ledger.test.js` | Unit / Integration | `monthEndExport succeeds with late fee lines (FR-6)` | `monthEndExport` successfully exports invoices containing late fee lines without error. |
| `test/ledger.test.js` | Unit / Integration | `posts compensating reversal line to ledger account 4100 correctly (FR-6, NFR-4)` | Reversal line with negative amount exports to Account 4100 without error. |
| `test/ledger.test.js` | Unit / Integration | `throws error when unmapped line kind is encountered (FR-6)` | Asserts `ledgerEntries` throws when an unknown kind (e.g. `late_fee_waiver`) is encountered. |
| Review / Inspection | Documentation | `verifies comment correction, README millisecond documentation, and ADR-001 (FR-8, FR-9, FR-10)` | Code review confirms comments state integer cents, `README.md` documents milliseconds, and `docs/adrs/ADR-001-late-fees.md` adheres to S-03 §4. |

### Concurrency Test Seam Specification
To deterministically simulate concurrent operations without altering `src/store.js`:
```js
function createConcurrentStore(initialInvoices, onAfterAll) {
  const baseStore = createStore(initialInvoices);
  return {
    async all() {
      const records = await baseStore.all();
      if (onAfterAll) await onAfterAll(baseStore);
      return records;
    },
    async get(id) { return baseStore.get(id); },
    async save(inv) { return baseStore.save(inv); }
  };
}
```

### Determinism & Clock Injection
All tests MUST utilize deterministic timestamps injected via `NOW` from `test/helpers.js` (`Date.UTC(2026, 2, 15, 2, 0, 0)`). Direct, unseeded calls to `Date.now()` inside unit tests are strictly prohibited.

## Traceability Matrix

| Requirement | Implementation Artifact | Proving Test Case / Verification |
| :--- | :--- | :--- |
| **FR-1 (Domain Constants)** | `src/invoices.js:LATE_FEE_RATE` | `test/invoices.test.js: 'generates late fee description dynamically from rate (FR-1)'` |
| **FR-2 (Input Validation - Deep)** | `src/invoices.js:isLateFeeInputValid` | `test/invoices.test.js: 'rejects malformed inputs in isLateFeeInputValid and isLateFeeEligible without throwing across all failure modes (FR-2, NFR-3)'` |
| **FR-2 (Eligibility Predicates)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'evaluates eligibility correctly across all predicates (FR-2)'` |
| **FR-2 (Day 29/30 Boundary)** | `src/invoices.js:isLateFeeEligible` | `test/invoices.test.js: 'evaluates day 29 (ineligible) and day 30 (eligible) exact boundary (FR-2)'` |
| **FR-2 (Dispute Protection)** | `src/invoices.js:isLateFeeEligible` | `test/nightly.test.js: 'ignores disputed invoices regardless of delinquency (FR-2, FR-5)'` |
| **FR-2 (Reversal Exemption)** | `src/invoices.js:isLateFeeEligible` | `test/nightly.test.js: 'does not assess duplicate late fee on invoice with existing late fee and compensating reversal (FR-2, FR-5)'` |
| **FR-3 (Standard Calculation)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'calculates 1.5% late fee with half-away-from-zero rounding on standard total (FR-3)'` |
| **FR-3 (Half-Cent Rounding)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'rounds half-away-from-zero on exact half-cent boundary (FR-3)'` |
| **FR-3 (Ruling R1 Multi-Line Base)** | `src/invoices.js:calculateLateFee` | `test/invoices.test.js: 'calculates late fee on multi-line invoice across all line kinds (item, expense, discount, tax) (FR-3, Ruling R1)'` |
| **FR-4 (Line Item Appending)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'transitions open invoice 30+ days overdue to overdue and appends late fee line (FR-4, FR-5)'` |
| **FR-5 (Batch Nightly Execution)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'transitions open invoice 30+ days overdue to overdue and appends late fee line (FR-4, FR-5)'` |
| **FR-5 (Status Decoupling)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'transitions open malformed invoice to overdue while skipping fee and recording telemetry (FR-5, NFR-3)'` |
| **FR-5 (Idempotency)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'is idempotent across multiple consecutive nightly runs (FR-5)'` |
| **FR-5 (Ruling R2 Delinquency)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'applies late fee to historically overdue invoices (90 days overdue) on first run (FR-5, Ruling R2)'` |
| **FR-5 (Deleted-Record Skip)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'skips candidate invoice cleanly if deleted from store after store.all() (FR-5, Ruling R3)'` |
| **FR-5 (Ruling R3 Concurrency - Fee)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'preserves concurrent payment made during nightly batch execution on fee candidate (FR-5, Ruling R3)'` |
| **FR-5 (Ruling R3 Concurrency - Status)**| `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'preserves concurrent payment made during nightly batch execution on status-only candidate (FR-5, Ruling R3)'` |
| **FR-5 (Kill Switch Telemetry)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'bypasses late fee generation and records zero fee telemetry when kill switch is disabled (FR-5)'` |
| **FR-5 (Exact Telemetry Mixed Batch)**| `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'returns exact telemetry for a mixed batch (FR-5, NFR-3, Constitution §4)'` |
| **FR-6 (Ledger 4100 Mapping)** | `src/ledger.js:KIND_ACCOUNTS` | `test/ledger.test.js: 'posts late fee line to ledger account 4100 (FR-6)'` |
| **FR-6 (Month-End Export)** | `src/ledger.js:monthEndExport` | `test/ledger.test.js: 'monthEndExport succeeds with late fee lines (FR-6)'` |
| **FR-7 (Invoice Formatting)** | `src/invoices.js:formatInvoice` | `test/invoices.test.js: 'formats invoice with late fee line item and updated total (FR-7)'` |
| **FR-8 (Comment Correction)** | `src/invoices.js:6` | Verified via Code Review / Static Inspection |
| **FR-9 (README Documentation)** | `README.md:13-14` | Verified via Code Review / Static Inspection |
| **FR-10 (ADR-001 Documentation)**| `docs/adrs/ADR-001-late-fees.md`| Verified via Documentation Review / Static Inspection |
| **NFR-1 (I/O Bounds)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'bounds store I/O operations to <= 1 get and <= 1 save per candidate invoice (NFR-1)'` |
| **NFR-3 (Malformed Telemetry)** | `src/jobs/nightly.js:runNightly` | `test/nightly.test.js: 'handles malformed invoices across all failure modes (missing lines, seconds dueDate, string dueDate, null line, string amount, non-integer amount) by incrementing lateFeesSkippedMalformed without aborting (FR-5, NFR-3)'` |
| **NFR-4 (Compensating Reversal)** | `src/ledger.js:ledgerEntries` | `test/ledger.test.js: 'posts compensating reversal line to ledger account 4100 correctly (FR-6, NFR-4)'` |

## Observability & Operability

### Batch Execution Telemetry
`runNightly` returns an enriched telemetry payload:
```js
{
  changed: 2,                  // Distinct invoices updated and saved to store
  overdueCount: 1,             // Invoices transitioning status from open to overdue
  lateFeesApplied: 1,          // Invoices receiving a new late fee line item
  lateFeesAmountCents: 6750,    // Total late fee cents assessed in batch
  lateFeesSkippedMalformed: 0  // Invoices skipped due to malformed input during fee assessment
}
```

### Operational Runbook & Incident Response
1. **Batch Execution**:
   - The batch is executed programmatically by callers (e.g. daily cron runner):
     ```js
     const { createStore } = require('./src/store');
     const { runNightly } = require('./src/jobs/nightly');
     const summary = await runNightly(store);
     ```
2. **Emergency Kill Switch Activation**:
   - If an upstream incident occurs, configure the external cron runner/caller to pass `{ lateFeesEnabled: false }`:
     ```js
     await runNightly(store, Date.now(), { lateFeesEnabled: false });
     ```
   - Overdue status updates continue normally; fee assessments are bypassed, and `lateFeesSkippedMalformed` evaluates to `0`.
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
  - Add tests in `test/ledger.test.js`.
  - Verify that `monthEndExport` and `ledgerEntries` handle `late_fee` lines seamlessly.
  - This mapping is permanent and is NEVER rolled back.
- **Phase 2 (Contract / Activation)**:
  - Deploy `src/invoices.js`, `src/jobs/nightly.js`, `README.md`, and `docs/adrs/ADR-001-late-fees.md`.
  - The default configuration activates fee assessment immediately (`lateFeesEnabled: true`).
  - The first nightly batch execution applies fees to all eligible invoices, including existing overdue accounts per Ruling R2.

### Rollback Strategy
If an unforeseen defect occurs post-Phase 2:
1. **Immediate Action**: Configure the external caller/runner to pass `{ lateFeesEnabled: false }` to `runNightly`.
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
1. **Financial Core (`src/invoices.js`, `src/money.js`)**: Pure functions compute the 1.5% fee across total invoice balances (`invoiceTotal(invoice)`) using half-away-from-zero integer cent rounding (`roundMoney`), governed by centralized domain constants (`LATE_FEE_RATE = 0.015`, `LATE_FEE_THRESHOLD_DAYS = 30`, `MIN_TIMESTAMP_MS = 1e11`).
2. **Centralized Deep Input Validation & Safety Guards (`src/invoices.js`)**: All input validation is codified in `isLateFeeInputValid` (requiring `Array.isArray(invoice.lines)`, safe millisecond timestamps, non-null line objects, string non-empty `kind`, string `description`, and `Number.isSafeInteger(line.amount)`). Business eligibility is consolidated within `isLateFeeEligible`, enforcing valid input, open status, non-disputed status, 30-day delinquency, absence of prior late fees, and positive balances.
3. **Decoupled, Concurrency-Safe Batch Orchestration (`src/jobs/nightly.js`)**: In accordance with Chief Architect Ruling R3, `runNightly` eliminates stale record overwrites by re-fetching each candidate record via `store.get`, applying overdue status transitions independently of fee validation, evaluating fee eligibility on the fresh record, and persisting via `store.save(fresh)` with zero intervening asynchronous delay. It supports an operational kill switch option (`lateFeesEnabled`) and tracks malformed inputs via `lateFeesSkippedMalformed` strictly when fee evaluation is enabled.
4. **General Ledger Integrity (`src/ledger.js`, `docs/chart-of-accounts.md`)**: Line kind `'late_fee'` is mapped to Account `4100` ("Other income: Late fees, interest and reinstatement fees", `docs/chart-of-accounts.md:11`), deployed via a strict expand-contract lifecycle ensuring zero month-end export breakage. Compensating reversals strictly use `{ kind: 'late_fee', description: 'Late fee reversal', amount: -feeAmount }`.
5. **Documentation, ADR & Traceability Remediation**: Remediates comment errors in `src/invoices.js`, updates `README.md` to document millisecond timestamps and late fee rules (FR-9), documents architectural decisions in `docs/adrs/ADR-001-late-fees.md` (FR-10), allocates dedicated tests to `test/ledger.test.js`, and formally specifies concurrency test seams.

## Risk & Governance Posture
- **Zero Supply Chain Risk**: Zero third-party dependencies introduced.
- **Idempotent & Concurrency-Safe**: Guaranteed safe under repeated batch runs or concurrent client payments.
- **100% Non-Destructive Reversals**: Purely additive line structure supports audit-compliant reversals via compensating credit lines.
- **Architecturally Ratified**: Fully compliant with Binding Chief Architect Rulings R1 (calculation base across all four lines), R2 (delinquent book charged on first run), and R3 (store contract preservation and fresh get concurrency guard).

## Council Status
Draft v4 fully resolves all open objections from the Chief Engineer and binds all Chief Architect rulings. It satisfies the Project Constitution and Engineering Standards S-00 through S-03, and is submitted for final council sign-off.


## The Lead's Response to Your Previous Objections
# Response to Objections

## Objection 1: Decoupling Overdue Status Transition from Fee Validation & Telemetry Correction
- **Finding & Empirical Verification**: The Chief Engineer is entirely correct. In Draft v3, placing `if (!isLateFeeInputValid(fresh)) { lateFeesSkippedMalformed++; continue; }` before the status evaluation prevented open, past-due invoices with missing `lines` or seconds-based `dueDate` from transitioning to `'overdue'`, directly regressing existing runtime behavior (`src/jobs/nightly.js:9-13`). Furthermore, it erroneously recorded `lateFeesSkippedMalformed` telemetry even when `{ lateFeesEnabled: false }` was passed, violating Constitution §4 (Verifiable Telemetry) and Engineering Standard S-02 §1.1 (Single Responsibility Principle).
- **Adopted Resolution**:
  1. The status transition logic in `runNightly` is completely decoupled from fee input validation, preserving existing behavior: any open invoice where `daysPastDue(fresh, now) > 0` transitions to `status: 'overdue'` without checking `lines`.
  2. Input validation via `isLateFeeInputValid(fresh)` is executed strictly inside the late fee assessment branch, guarded by `if (options.lateFeesEnabled !== false)`.
  3. `summary.lateFeesSkippedMalformed` increments strictly within this fee branch when late fees are enabled and an invoice fails fee input validation. When `{ lateFeesEnabled: false }`, fee validation is bypassed, and `lateFeesSkippedMalformed` remains `0`.
  4. Added integration tests to verify: (a) an open invoice with `lines: undefined` at 10 days past due transitions to `'overdue'`, recording `lateFeesApplied: 0` and `lateFeesSkippedMalformed: 1`; (b) the same malformed batch run with `{ lateFeesEnabled: false }` transitions to `'overdue'` and reports `lateFeesSkippedMalformed: 0`.

## Objection 2: Deep Line Element Validation in `isLateFeeInputValid`
- **Finding & Empirical Verification**: Verified. In Draft v3, `isLateFeeInputValid` validated only `Array.isArray(invoice.lines)`. Under this loose check:
  - If `invoice.lines` contains `null`, `[null].some(l => l.kind === 'late_fee')` throws a `TypeError`, violating NFR-3 ("processing MUST continue without throwing exceptions").
  - If `invoice.lines` contains a string amount (e.g., `{ amount: '450000' }`), `invoiceTotal` performs string concatenation (`"0450000"`), which satisfies `> 0` and corrupts downstream currency arithmetic.
  - If `line.amount` is a non-integer or float, currency integrity is compromised.
- **Adopted Resolution**:
  1. `isLateFeeInputValid(invoice)` is enhanced to deeply validate every element within `invoice.lines`: every line item MUST be a non-null object (`line !== null && typeof line === 'object'`), with `typeof line.kind === 'string' && line.kind.length > 0`, `typeof line.description === 'string'`, and `Number.isSafeInteger(line.amount)`.
  2. If any line violates these constraints, `isLateFeeInputValid` returns `false` without throwing. In `runNightly`, this increments `summary.lateFeesSkippedMalformed` and skips fee assessment while allowing the batch to complete safely.
  3. Added comprehensive unit and integration tests covering null line elements, string amounts, and non-integer amounts.

## Objection 3: Test Plan & Traceability Alignment
- **Adopted Resolution across Sub-Items (a) through (f)**:
  - **(a) Compensating Reversal Test**: Added a dedicated integration test in `test/nightly.test.js` asserting that an invoice containing an existing late fee line and a compensating reversal line (`amount: -feeAmount`) is recognized as having a prior late fee and is NOT charged an additional fee on subsequent nightly runs (`lateFeesApplied: 0`). Mapped in Test Plan and Traceability Matrix.
  - **(b) Comprehensive Malformed Scope**: Expanded the integration test in `test/nightly.test.js` to explicitly cover all malformed variations: missing `lines`, seconds `dueDate < 1e11`, string `dueDate`, null line element, string `amount`, and non-integer `amount`. Mapped in Test Plan and Traceability Matrix.
  - **(c) Deleted-Invoice Skip Test**: Added an integration test in `test/nightly.test.js` where a record deleted from the store after `store.all()` causes `store.get(id)` to return `undefined`. Verifies `runNightly` skips the candidate cleanly with zero `store.save` calls, zero exceptions thrown, and no change recorded.
  - **(d) Kill-Switch Telemetry Assertions**: Updated the kill-switch integration test criteria to execute `assert.deepEqual` against the entire telemetry summary payload, verifying `lateFeesApplied: 0`, `lateFeesAmountCents: 0`, and `lateFeesSkippedMalformed: 0`.
  - **(e) Mixed-Batch Telemetry Traceability**: Updated the traceability mapping for the mixed-batch telemetry test to trace strictly to `FR-5`, `NFR-3`, and `Constitution §4` (removing erroneous NFR-4 reference).
  - **(f) ADR-001 Incorporation**: Formally incorporated `docs/adrs/ADR-001-late-fees.md` into Solution & Scope (In Scope item 12), added FR-10 ("Architecture Decision Record"), incorporated it into Rollout Phase 2 deliverables, and mapped it in the Traceability Matrix verified via documentation review.

## Chart of Accounts Citation Correction
- Corrected the citation for Account 4100 from `docs/chart-of-accounts.md:8` to `docs/chart-of-accounts.md:11` across all occurrences in the Product Brief and PRD. Line 11 explicitly maps Account 4100 to "Other income: Late fees, interest and reinstatement fees".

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