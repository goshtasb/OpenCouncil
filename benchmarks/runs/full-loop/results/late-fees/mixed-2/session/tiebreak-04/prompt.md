# Council Tie-Break — Session 20261116233541-late-fees, Round 4

## Task
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Current Draft
# Product Brief

## Executive Summary
Agency retainer clients frequently remit payment months past contractual due dates, effectively turning accounts receivable into unsecured, interest-free credit. To protect agency cash flows, disincentivize delinquency, and fairly recover working capital financing costs, this initiative implements an automated 1.5% late fee assessed against any eligible invoice remaining unpaid 30 days post due date. The fee is materialized directly onto the invoice record as an independent line item, ensuring full transparency to clients, automated recalculation of balance totals, seamless inclusion in follow-up reminders, and automatic journalization into General Ledger Account `4100` (Other income: Late fees) upon month-end close.

## Problem Statement & Impact
- **Problem**: Invoices are frequently paid 30 to 90+ days after their contractual due date (`dueDate`). The current automated workflow in `src/jobs/nightly.js` marks past-due invoices as `'overdue'` at day 1 (`src/jobs/nightly.js#L9`) and sends notification emails at days 7, 21, and 45 (`src/reminders.js#L5`), but exerts zero monetary consequence for delayed settlement.
- **Financial Impact**: Outstanding receivables degrade working capital, increase treasury borrowing costs, and escalate manual collections overhead. Without a monetary penalty, clients prioritize vendors that penalize delinquent payment over this agency.
- **System Impact**: At present, `src/ledger.js#L4-L9` lacks an account mapping for late charges. Inadvertently appending an ad-hoc line item without updating the chart of accounts crashes `ledgerEntries()` and aborts the entire financial `monthEndExport()` (`src/ledger.js#L17-L28`).

## Solution & Scope
The solution introduces a deterministic, idempotent late fee assessment routine executed during the nightly batch cycle (`src/jobs/nightly.js`), supported by pure calculation primitives in the functional core (`src/invoices.js`), and registered in the general ledger mapping (`src/ledger.js`).

### In Scope
1. **Ledger Account Registration**: Adding `late_fee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js`, fulfilling the published finance specification (`docs/chart-of-accounts.md#L11`).
2. **Unified Scope Predicate & Validation Pipeline**: Establishing a single exported pure predicate `isInLateFeeScope(invoice, now)` and a strict evaluation pipeline: scope qualification $\rightarrow$ integer line validation $\rightarrow$ positive balance check $\rightarrow$ fee calculation.
3. **Fee Calculation & Rounding**: Pure calculation applying 1.5% (`LATE_FEE_RATE = 0.015`) to the pre-fee invoice balance, rounded to the nearest integer cent half-away-from-zero via `roundMoney()` (`src/money.js#L4-L6`).
4. **Dynamic Description**: Deriving the line description directly from the rate constant (``Late fee (${LATE_FEE_RATE * 100}%)`` $\rightarrow$ `'Late fee (1.5%)'`) to ensure a Single Source of Truth.
5. **Initial Rollout on Aged Invoices**: Assessing exactly one late fee on open, non-disputed invoices that are already $\ge 30$ days past due (including aged accounts 60, 90, 120+ days past due) on the initial post-deployment run.
6. **Two-Pass Concurrency-Safe Nightly Orchestration**: Updating `runNightly(store, now)` in `src/jobs/nightly.js` to execute in two distinct passes:
   - *Pass 1 (Validation & Planning)*: Pure scan evaluating `isInLateFeeScope(invoice, now)`. For in-scope invoices, validates that all line amounts are integers. Throws `InvalidInvoiceAmountError` before executing any writes if non-integer or `NaN` amounts are detected.
   - *Pass 2 (Fresh Fetch & Persistence)*: Re-fetching each planned invoice via `store.get(id)` immediately prior to persistence, re-verifying eligibility to eliminate race conditions with concurrent payments or disputes recorded after `store.all()` and before `store.get(id)` (per Chief Architect Ruling R1).
7. **Disaggregated Telemetry**: Returning `{ changed, lateFeesAssessed }` from `runNightly`, where `changed` counts total invoices saved to store and `lateFeesAssessed` counts fee lines appended.
8. **Fail-Closed Input Validation**: Raising `InvalidInvoiceAmountError` (carrying property `invoiceId`) when non-integer line amounts are encountered on in-scope invoices, aborting the batch run before any persistence occurs.

### Explicitly Out of Scope
1. **Multi-tier or Compounding Monthly Fees**: Recurring penalties (e.g., assessing an additional 1.5% at 60 or 90 days) are excluded; the operator specification mandates a single 1.5% fee trigger at 30 days past due.
2. **Partial Payment Allocations**: The data model does not support fractional settlements (`paidAt` is binary timestamp/null, `src/invoices.js#L11-L13`); partial payment accounting is deferred to future architectural revisions.
3. **Client-Specific Negotiated Terms**: Custom grace periods or fee waivers per client ID (`clientId`) are out of scope.
4. **Automated Credit Card / ACH Pulls**: Automated payment gateway captures remain decoupled from this repository.
5. **Reversal of Previously Exported Fees**: Undoing late fee lines on invoices already processed by `monthEndExport()` is governed by external accounting adjustment procedures (`docs/chart-of-accounts.md#L3`) and cannot be performed via automated store rollbacks.

## User Journeys & Jobs-to-be-Done
- **Client Billing Contact (Payer)**:
  - *Job-to-be-Done*: When reviewing an overdue invoice past 30 days, I want to clearly see why my total increased, so that I can remit payment for the exact outstanding balance and avoid legal escalations.
  - *Journey*: The client receives the Day 45 reminder email generated by `remindersDue()`. The subject line cites the updated total (`src/reminders.js#L17`). Opening the rendered invoice via `formatInvoice()`, the client inspects distinct rows: the original service retainer, a distinct line reading `"Late fee (1.5%)                  $67.50"`, and the recalculated `"Total                            $4,567.50"`.
- **Finance Operations Specialist**:
  - *Job-to-be-Done*: When executing month-end book closing, I want all earned late fee revenue booked to account `4100` without manual journal adjustments or export pipeline failures.
  - *Journey*: Finance runs `monthEndExport(invoices)` at month-end. Invoices with late fee lines produce balanced entries mapped to account `4100` (Other income), balancing accounts receivable without throwing unmapped account exceptions (`src/ledger.js#L18`).
- **Site Reliability / Operations Engineer**:
  - *Job-to-be-Done*: When cron triggers `runNightly()` or when re-running failed jobs by hand, I need absolute assurance that duplicate charges will never be applied to customer accounts, and that partial failures fail closed safely.
  - *Journey*: Ops re-triggers the nightly job runner after a transient interruption. The second run re-checks each fresh record via `store.get(id)`, detects existing `late_fee` lines, skips re-application, reports `{ changed: 0, lateFeesAssessed: 0 }`, and exits cleanly.

## Success Metrics
- **North Star Metric**: Days Sales Outstanding (DSO) for invoices aged > 30 days reduced by 25% within 90 days of rollout.
- **Financial Recovery Metric**: 100% of assessed late fees accurately accounted for under GL Account `4100`.
- **Guardrail Metrics**:
  - **Duplicate Fee Incidents**: Zero (`0`) duplicate `late_fee` lines created on any invoice under arbitrary job re-runs (idempotency invariant).
  - **Export Failure Rate**: Zero (`0`) exceptions thrown by `monthEndExport()` due to missing line kind mappings (`src/ledger.js#L18`).
  - **Disputed Invoice Protection**: Zero (`0`) late fees applied to invoices marked `status: 'disputed'`.
  - **Overwritten Payment Protection**: Zero (`0`) overwritten payments or disputes within the R1 store concurrency ceiling (all payments or disputes recorded in the store prior to `store.get(id)` are fully protected).

## Risks & Mitigations
| Risk | Severity | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Double Assessment via Job Retries** | Critical | Overbilling clients; reputational damage; dispute triggers. | Enforce state-check guard in functional core: predicate `hasLateFee(invoice)` verifies absence of `kind === 'late_fee'` before applying charge. |
| **Unmapped Ledger Account Exception** | Critical | Complete abort of `monthEndExport()`, blocking monthly accounting close. | Expand-Contract rollout: Commit A adds `late_fee: '4100'` to `KIND_ACCOUNTS` (`src/ledger.js#L4-L9`) prior to enabling fee assessment. |
| **Concurrent Payment / Dispute Overwrite** | Critical | Charging clients who paid or disputed during batch iteration. | Fresh re-check: call `store.get(invoice.id)` immediately before `save()`, re-running eligibility to discard stale snapshots (Ruling R1). Residual post-`get` window accepted per R1. |
| **Partial Batch Persistence on Invalid Amount** | High | Leaving store partially updated before run aborts on bad data. | Two-pass execution in `runNightly`: Pass 1 validates all scoped invoices pure-in-memory, throwing `InvalidInvoiceAmountError` before any `store.save()` executes. |
| **Assessment Against Disputed Receivables** | High | Legal non-compliance and friction with disputed clients. | Respect invariant recorded in `src/reminders.js#L12-L13`: explicitly skip invoices where `invoice.status === 'disputed'`. |
| **Floating-Point Imprecision in Currency** | High | Fractional cent leakage in ledger balances and formatted strings. | Mandatory application of `roundMoney()` (`src/money.js#L4-L6`) for all fractional calculations. Line amounts remain strict integer cents. |
| **Non-Integer or NaN Amount Injection** | Medium | Corrupting ledger calculations or downstream export totals. | Raise typed `InvalidInvoiceAmountError` carrying `invoiceId` on in-scope invoices during Stage 2 validation, before balance calculations. |
| **Zero or Credit Balance Fee Assessment** | Medium | Assessing positive charges on credit memos or zero balances. | Enforce precondition: fee evaluation applies only if pre-fee balance `> 0` and calculated fee `> 0`. |

## Key Assumptions & Chief Architect Rulings
1. **Binding Chief Architect Ruling R1 (Store Interface & Concurrency Ceiling)**: Per Ruling R1, the store contract MUST remain strictly `all()`, `get(id)`, and `save(invoice)` with no version field and no second-argument conditional write. To mitigate concurrent write races, `runNightly` MUST call `store.get(id)` immediately before each `save()`, re-run the pure applier on that fresh record, and persist only if the fresh re-check still indicates an eligible modification. Compliance is verified by idempotency and isolation tests.
2. **Monetary Unit Representation**: All internal line amounts (`line.amount`) are integer cents, despite the erroneous docstring at `src/invoices.js#L6` ("Line amounts are in dollars"). This is verified empirically by `src/money.js#L8` (`450000 -> "$4,500.00"`), `README.md#L17`, and `test/helpers.js#L7`.
3. **Timestamp Unit**: Timestamps (`dueDate`, `issuedAt`, `now`) operate in epoch milliseconds, despite `README.md#L13-L14` citing seconds. Verified empirically by `src/invoices.js#L4` (`DAY_MS = 24 * 60 * 60 * 1000`) and `test/helpers.js#L3` (`Date.UTC(...)`).
4. **Single Assessment Rule**: The operator specification ("Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date") constitutes a single, non-compounding assessment triggered once the 30-day threshold is met. Recurring or compounding penalties require a separate PRD and operator authorization.
5. **Base Amount for Assessment**: The 1.5% calculation applies to the total pre-fee balance (`invoiceTotal(invoice)`), capturing services, expenses, discounts, and taxes already booked to the invoice.
6. **GL Account 4100 Authoritative**: Per `docs/chart-of-accounts.md#L11`, line kind `late_fee` maps directly to Account `4100` ("Other income: Late fees, interest and reinstatement fees").
7. **Line Kind Identifier Spelling**: In strict compliance with `docs/chart-of-accounts.md#L11`, the line kind identifier is `'late_fee'` (with underscore). Ruling R1's narrative referenced `'latefee'` informally; testing asserts `'late_fee'`.

---

# PRD

## Verified Baseline
- **Repository Commit Baseline**: `57f4d56c3b06e635fe47d4298643d2098b81e9fe`
- **Active Dependencies**: Zero runtime or dev dependencies declared in `package.json#L1-L6`. No lockfile present. Uses Node.js built-in test runner (`node --test test/*.test.js`).
- **Regression Suite Health**: 7 passing tests across 3 test files (0 suites reported by `node --test`), 0 failures, total execution duration ~52ms.
- **Key Source Code Files Evaluated**:
  - `src/money.js`: Provides `roundMoney(n)` and `formatMoney(amount)` (using hard-coded `'en-US'` formatting).
  - `src/invoices.js`: Defines `DAY_MS`, `invoiceTotal()`, `isOpen()`, `daysPastDue()`, `formatInvoice()`. Contains misleading comment on line 6.
  - `src/ledger.js`: Defines `KIND_ACCOUNTS`, `ledgerEntries()`, `monthEndExport()`. Throws on unmapped line kind at line 18.
  - `src/jobs/nightly.js`: Defines `runNightly(store, now)`. Marks overdue at `daysPastDue > 0`.
  - `src/reminders.js`: Defines `REMINDER_DAYS = [7, 21, 45]`, `remindersDue()`. Skips disputed invoices (`#L12-L13`).
  - `src/store.js`: In-memory clone store implementation (`createStore()`).
  - `docs/chart-of-accounts.md`: Authoritative GL mapping rules from finance (`late_fee` $\rightarrow$ `4100`).

## Functional Requirements

### FR-1: General Ledger Mapping for Late Fees
- **Definition**: The ledger system MUST support the `late_fee` line kind mapped to GL account `4100`.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice containing a line with `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 6750 }`,
  - *When* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is invoked,
  - *Then* it MUST return a journal entry with `account: '4100'`, `amount: 6750`, and `memo: 'Late fee (1.5%)'`, without throwing an unmapped account error.

### FR-2: Pure Functional Calculation, Dynamic Description, Cent Rounding, and Typed Validation
- **Definition**: The invoice domain module MUST export `LATE_FEE_RATE = 0.015`, `hasLateFee(invoice)`, `isInLateFeeScope(invoice, now)`, `calculateLateFee(invoice)`, and `applyLateFee(invoice, now, rate)`. The line description MUST be constructed dynamically from `LATE_FEE_RATE` as ``Late fee (${LATE_FEE_RATE * 100}%)``. All fractional calculations MUST use `roundMoney()`. The calculation pipeline MUST evaluate in strict sequential order:
  1. Evaluate `isInLateFeeScope(invoice, now)`. If `false`, return fee `0` (or unmutated invoice copy).
  2. For in-scope invoices, validate that every line has `Number.isInteger(line.amount)`. If any line amount is non-integer, `NaN`, or non-numeric, immediately throw `InvalidInvoiceAmountError` carrying `err.invoiceId === invoice.id`.
  3. Calculate `invoiceTotal(invoice)`. If pre-fee balance is `<= 0`, return fee `0` (append no line).
  4. Compute `fee = roundMoney(invoiceTotal(invoice) * rate)`. If `fee <= 0`, append no line. If `fee > 0`, return fee and append `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: fee }`.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an in-scope invoice with pre-fee lines totaling $4,500.00 (`450000` cents),
  - *When* late fee calculation is executed with `LATE_FEE_RATE = 0.015`,
  - *Then* the fee amount MUST equal exactly `6750` cents ($67.50) with description `'Late fee (1.5%)'`.
  - *Given* an in-scope invoice with base balance of `100` cents ($1.00),
  - *When* late fee calculation is executed (`100 * 0.015 = 1.5`),
  - *Then* `roundMoney(1.5)` MUST evaluate to exactly `2` cents ($0.02) half-away-from-zero.
  - *Given* an in-scope invoice with base balance of `1` cent ($0.01),
  - *When* late fee calculation is executed (`1 * 0.015 = 0.015`),
  - *Then* `roundMoney(0.015)` MUST evaluate to `0` cents, and no line item MUST be appended.
  - *Given* an in-scope invoice with pre-fee balance `<= 0`,
  - *When* late fee evaluation is executed,
  - *Then* the fee amount MUST be `0` and no line item MUST be appended.
  - *Given* an in-scope invoice containing any line where `!Number.isInteger(line.amount)` (including `NaN`),
  - *When* fee calculation is evaluated,
  - *Then* it MUST throw `InvalidInvoiceAmountError` where `err.invoiceId === invoice.id` and `err.message` contains `invoice.id`.
  - *Given* an out-of-scope invoice (e.g. an invoice that already has a `late_fee` line) containing a malformed or non-integer line amount,
  - *When* evaluated for late fee assessment,
  - *Then* it MUST exit without throwing `InvalidInvoiceAmountError`, leaving the record unmutated.

### FR-3: Late Fee Scope and Eligibility Pipeline
- **Definition**: The domain module MUST export `isInLateFeeScope(invoice, now)` defined as:
  ```js
  isOpen(invoice) && invoice.status !== 'disputed' && daysPastDue(invoice, now) >= 30 && !hasLateFee(invoice)
  ```
  An invoice MUST receive a late fee if and only if it is in late fee scope, passes line integer validation, has a pre-fee balance `> 0`, and calculates a fee `> 0`.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice with `dueDate` 29 days in the past (`daysPastDue === 29`),
  - *When* evaluated at `now`,
  - *Then* `isInLateFeeScope(invoice, now)` MUST return `false`, and no late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 30 days in the past (`daysPastDue === 30`),
  - *When* evaluated at `now`,
  - *Then* `isInLateFeeScope(invoice, now)` MUST return `true`, and a late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 45 days in the past and `status: 'disputed'`,
  - *When* evaluated at `now`,
  - *Then* `isInLateFeeScope(invoice, now)` MUST return `false`, and no late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 40 days in the past that already contains a line where `line.kind === 'late_fee'`,
  - *When* evaluated at `now`,
  - *Then* `isInLateFeeScope(invoice, now)` MUST return `false`, and no secondary late fee MUST be assessed.

### FR-4: Safe & Idempotent Nightly Job Orchestration with Two-Pass Validation and Fresh Re-Check
- **Definition**: The nightly maintenance job `runNightly(store, now)` MUST execute in two passes:
  1. **Pass 1 (Validation & Planning)**: Scans all invoices returned by `store.all()`. For every invoice where `isInLateFeeScope(invoice, now) === true`, validates that all line amounts are valid integers. If any in-scope invoice contains a non-integer or `NaN` amount, it MUST immediately throw `InvalidInvoiceAmountError` before executing any call to `store.save()`. This halts the batch run cleanly, preventing both overdue marking and fee application across the entire store.
  2. **Pass 2 (Fetch, Re-Check, & Persistence)**: For each invoice requiring overdue transition or fee assessment, fetches the fresh copy via `store.get(id)`, re-runs status transition and `applyLateFee` on that fresh record, and calls `store.save()` only if the fresh re-check results in a mutated status or an added late fee line. If a fresh record re-read in Pass 2 fails validation due to a concurrent malformed write, preceding saves in Pass 2 remain persisted and `InvalidInvoiceAmountError` is thrown.
  3. **Return Value Semantics**: `runNightly` MUST return `{ changed, lateFeesAssessed }`. The `changed` property counts the total number of invoices mutated and persisted via `store.save()` during the run (encompassing status transitions to `'overdue'`, late fee additions, or both in a single save). The `lateFeesAssessed` property counts the total number of late fee lines appended.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice 35 days past due with `status: 'overdue'` and no late fee,
  - *When* `runNightly(store, now)` executes,
  - *Then* a `late_fee` line MUST be appended, `store.save()` called, and return `{ changed: 1, lateFeesAssessed: 1 }`.
  - *Given* an invoice 10 days past due with `status: 'open'`,
  - *When* `runNightly(store, now)` executes,
  - *Then* status MUST transition to `'overdue'`, no late fee line appended, `store.save()` called, and return `{ changed: 1, lateFeesAssessed: 0 }`.
  - *Given* an invoice 35 days past due with `status: 'open'`,
  - *When* `runNightly(store, now)` executes,
  - *Then* status MUST transition to `'overdue'` and a `late_fee` line appended in a single `store.save()` call, and return `{ changed: 1, lateFeesAssessed: 1 }`.
  - *Given* an invoice evaluated during batch iteration where `paidAt` or `status: 'disputed'` is persisted in the store after `store.all()` and before `store.get(id)`,
  - *When* `runNightly(store, now)` re-checks via `store.get(id)` in Pass 2,
  - *Then* `store.save()` MUST NOT be called, and no fee MUST be assessed.
  - *Given* a store where `runNightly` has executed successfully,
  - *When* `runNightly(store, now)` is immediately re-executed,
  - *Then* `store.save()` MUST NOT be called, and return `{ changed: 0, lateFeesAssessed: 0 }`.
  - *Given* a store containing a valid fee-eligible invoice followed by an in-scope invoice with a `NaN` line amount,
  - *When* `runNightly(store, now)` executes,
  - *Then* Pass 1 MUST throw `InvalidInvoiceAmountError` with `err.invoiceId` matching the bad invoice, and `store.save()` MUST NOT be called for any invoice, leaving the valid invoice unmutated in the store.
  - *Given* a store containing an invoice that already has a `late_fee` line plus a non-integer line amount, and another open invoice 5 days past due,
  - *When* `runNightly(store, now)` executes,
  - *Then* the batch MUST NOT throw, the existing fee invoice MUST remain untouched, the 5-day overdue invoice MUST transition to `'overdue'`, and return `{ changed: 1, lateFeesAssessed: 0 }`.

### FR-5: Initial Rollout on Aged Delinquent Accounts
- **Definition**: On its initial post-deployment execution, `runNightly(store, now)` MUST assess exactly one 1.5% late fee on all existing open, non-disputed invoices aged $\ge 30$ days past due.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an existing invoice 120 days past due with `status: 'overdue'` and no prior late fee,
  - *When* `runNightly(store, now)` executes for the first time,
  - *Then* exactly one `late_fee` line MUST be appended and saved, returning `{ changed: 1, lateFeesAssessed: 1 }`.
  - *When* `runNightly(store, now)` executes a second time,
  - *Then* zero modifications MUST occur, returning `{ changed: 0, lateFeesAssessed: 0 }`.

### FR-6: Invoice Formatting and Downstream Integrations
- **Definition**: The rendered invoice text from `formatInvoice(invoice)` MUST include the late fee line with its description, formatted dollar amount, and recalculated total.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice with a $4,500.00 item line and a $67.50 late fee line,
  - *When* `formatInvoice(invoice)` is called,
  - *Then* the output string MUST match `/Late fee \(1\.5%\)\s+\$67\.50/` and the final total row MUST match `/Total\s+\$4,567\.50/`.

## Non-Functional Requirements

### NFR-1: Algorithmic Complexity & Execution Budget
- **Time Complexity**: Single invoice fee evaluation MUST operate in $O(L)$ time, where $L$ is the number of invoice lines (typically $L < 20$). Batch job runtime MUST operate strictly in $O(N \cdot L)$ time, where $N$ is total stored invoices, executing in two linear passes.
- **Auxiliary Heap Allocations**: Fee assessment and persistence MUST operate within $O(L)$ auxiliary heap memory per processed invoice, accounting for defensive copying in `structuredClone` (`src/store.js#L8`) and pure functional line item transformation (`src/invoices.js`). The overall batch run executes in $O(N \cdot L)$ total memory across garbage collection cycles, bounded by $O(L)$ concurrent memory per invoice iteration.
- **Verification Method**: Code structure audit verifying absence of nested loops over stored invoices or redundant database scans. Wall-clock timing assertions are strictly prohibited in the CI test suite to prevent flaky test defects.

### NFR-2: Financial Accuracy & Determinism
- **Arithmetic Integrity**: All monetary values MUST remain integers representing smallest currency units (cents). Floating-point multiplication results MUST immediately pass through `roundMoney()` (`src/money.js#L4-L6`) before storage or accumulation. No fractional floating-point cents may enter `invoice.lines`. A calculated fee of `0` cents appends no line item.

### NFR-3: Reliability & Fail-Closed Safety (Google SRE)
- **Idempotency Guarantee**: Successive invocations of `runNightly` over identical store state MUST result in zero state mutations and return `{ changed: 0, lateFeesAssessed: 0 }`.
- **Fail-Closed Safety**: In the event of an unhandled non-integer or `NaN` line amount on an in-scope invoice, Pass 1 of `runNightly` MUST raise `InvalidInvoiceAmountError` carrying `invoiceId` before any write, aborting batch execution and protecting store integrity.

### NFR-4: Plaintext Formatting & Columnar Layout
- **Monospace Alignment**: `formatInvoice()` uses standard character padding (`padEnd(32)`) ensuring clean columnar tabular presentation compatible with terminal readers, plain-text email clients, and assistive screen reader preformatted text modes.

## Invariants & Architecture Compliance

### System Invariants (Constitution)
- **Invariant 1: Single Source of Truth**: `invoice.lines` remains the sole authoritative store of financial line items. `invoiceTotal(invoice)` dynamically aggregates all lines without caching parallel sum fields. `LATE_FEE_RATE` is the sole source for calculation and line description. `isInLateFeeScope(invoice, now)` is the sole definition of fee qualification across Pass 1 and Pass 2.
- **Invariant 2: Guards Wrap Outcomes, Not Entry Points**: Assessment validation wraps the actual line creation and persistence step. `applyLateFee` enforces eligibility on the target object immediately before return; Pass 1 of `runNightly` validates all scoped records prior to initiating writes; Pass 2 re-verifies eligibility on fresh records via `store.get(id)` immediately before `store.save()`.
- **Invariant 3: Structural Solutions Over Symptom Patching**: Adding `late_fee` to `KIND_ACCOUNTS` permanently closes the unmapped account defect class across all ledger operations. Enforcing integer validation before `invoiceTotal` eliminates `NaN` calculation bypasses.
- **Invariant 4: Verifiable & Observable Telemetry**: `runNightly` returns `{ changed, lateFeesAssessed }`, accurately reflecting actual persistence operations executed.
- **Invariant 5: Fixed Means Tested**: Every requirement is backed by a deterministic test; automated regression suite passes cleanly.
- **Invariant 7: Contracts Are Versioned and Backward Compatible**: The store contract is unchanged (Ruling R1); `runNightly` return signature is extended additively; invoice line kind `late_fee` is additive.
- **Invariant 8: Every Change Is Reversible**: Handled via Expand-Contract deployment. Commit A adds ledger mapping; Commit B adds assessment. Reverting Commit B leaves existing invoices exportable without data corruption.

### Architecture Decision Record (ADR-001)
- **Title**: ADR-001: Late Fee Representation, Expand-Contract Rollout, Unified Scope Predicate, and Idempotent Two-Pass Batch Execution
- **Status**: ACCEPTED
- **Context**: Retainer clients frequently delay payment beyond 30 days past due. A 1.5% penalty is required. Invoicing data models and ledger export pipelines must remain consistent, deterministic, and race-free without altering the legacy store contract.
- **Decision**:
  1. Represent late fees as standard line items on `invoice.lines` with `kind: 'late_fee'` and dynamic description derived from `LATE_FEE_RATE = 0.015`.
  2. Implement Expand-Contract rollout: Deploy Commit A (ledger mapping in `src/ledger.js:KIND_ACCOUNTS`) before Commit B (fee evaluation in `src/invoices.js` and `src/jobs/nightly.js`).
  3. Keep store interface strictly `all()`, `get(id)`, and `save(inv)` per Chief Architect Ruling R1.
  4. Unify scope checking and validation: define `isInLateFeeScope(invoice, now)`, enforce integer line validation before balance totals, and use this identical pipeline across Pass 1 and Pass 2.
  5. Implement a two-pass batch routine in `runNightly`: Pass 1 performs pure validation across in-scope invoices, throwing `InvalidInvoiceAmountError` before any writes; Pass 2 fetches fresh records via `store.get(id)` to eliminate race conditions with payments or disputes recorded after `store.all()`.
- **Consequences**:
  - *Positive*: Seamless integration with `formatInvoice`, `invoiceTotal`, `remindersDue`, and `monthEndExport` without schema breakage. Clean pre-write batch abort prevents partial persistence. Out-of-scope invoices with bad data do not block overdue marking of valid invoices. Safe, non-destructive rollback.
  - *Accepted Risk*: Under Ruling R1's non-atomic store contract, payments or disputes recorded in the sub-millisecond window between `store.get(id)` and `store.save()` could theoretically be overwritten. This is accepted as the structural ceiling of the unversioned store interface.
  - *Trade-off*: Does not currently support compounding 60/90-day cycles (out of scope for this task).

## Engineering Standards Compliance

### S-00 Manifest Compliance
- **Relevant Sub-Standards**: `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`.

### S-01 Architecture Standards Compliance
- **Vertical Slice & Domain Locality (§1, §2.1)**: Financial calculations and formatting reside in `src/invoices.js` and `src/money.js`; ledger mappings reside in `src/ledger.js`; batch orchestration resides in `src/jobs/nightly.js`.
- **Public API & Contracts (§2.3)**: Modules export discrete, named functions via `module.exports`. Store contract kept unchanged per Ruling R1.

### S-02 Coding Practices Compliance
- **Single Responsibility Principle (§1.1)**: `src/invoices.js` manages invoice calculations; `src/jobs/nightly.js` manages store orchestration; `src/ledger.js` manages accounting journal translation.
- **Functional Core, Imperative Shell (§2)**:
  - *Functional Core*: `calculateLateFee(invoice, rate)`, `hasLateFee(invoice)`, `isInLateFeeScope(invoice, now)`, `applyLateFee(invoice, now, rate)` are pure, deterministic functions with zero I/O side effects.
  - *Imperative Shell*: `runNightly(store, now)` orchestrates store I/O (`store.all()`, `store.get()`, `store.save()`) in two disciplined passes.
- **File-Size Limits (§3)**: All modified files (`src/invoices.js`, `src/ledger.js`, `src/jobs/nightly.js`) are currently under 30 lines. With additions, each file will remain well below the 250-line ceiling (projected $< 60$ lines each).
- **Naming Conventions (§4)**:
  - Functions: `calculateLateFee`, `hasLateFee`, `isInLateFeeScope`, `applyLateFee` (verb + noun).
  - Booleans: `isOpen`, `hasLateFee`, `isInLateFeeScope` (`is`/`has` prefix).
  - Constants: `LATE_FEE_RATE = 0.015`, `LATE_FEE_DAYS = 30`.
- **Error Handling (§5)**: Typed `InvalidInvoiceAmountError` extending `TypeError` carrying `invoiceId` replaces raw string exceptions.
- **Testing Placement (§6)**: FR-1 tests placed in `test/ledger.test.js` adjacent to `src/ledger.js`, leaving existing tests undisturbed.

### S-03 Documentation Standards Compliance
- **No God Docs Rule (§1)**: The PRD and accompanying docs remain tightly focused, modular, and under 250 lines per logical unit.
- **Inline Documentation (§5)**: JSDoc comments explain *why* specific guards (e.g. dispute holds, fresh re-checks, two-pass pre-validation) exist.
- **Documentation Maintenance (§6)**: Commit C updates `README.md#L13-L14` (correcting seconds to milliseconds), updates `README.md#L23`, and corrects legacy docstrings. Per S-03 §6, Commit C ships in the same PR as Commit B.

## Standards & Compliance

### 12-Point Industry Standards Compliance Matrix
| Point | Area | Standard / Framework | Compliance Strategy & Evidence |
| :---: | :--- | :--- | :--- |
| ★ 1 | **Change Management & Separation of Duties** | SOC 2 CC8.1, ISO/IEC 27001 A.8.32 | 3-seat council deliberation; Operator approval gate before coding; Expand-Contract rollback plan. |
| ★ 2 | **Secure Development** | OWASP ASVS, NIST SSDF | Strict input validation via `Number.isInteger()`; typed error abort; zero external code evaluation. |
| ★ 3 | **Software Supply Chain** | SLSA, SBOM, NIST SSDF | Zero external runtime or dev dependencies declared in `package.json`; native Node.js libraries only. |
| ★ 4 | **Testing & Release Engineering** | ISO/IEC 25010 | Red-first test methodology; 100% deterministic suites; injected clock (`NOW`); `npm test` gate. |
| ★ 5 | **Data Privacy & Governance** | GDPR, CCPA, ISO/IEC 27701 | No PII added or modified; invoice lines record financial transactions only. |
| ★ 6 | **Architecture Decisions & Requirements** | ISO/IEC/IEEE 42010, RFC 2119 | Formal ADR-001 included; strict RFC 2119 keywords; Given/When/Then criteria. |
| 7 | **Reliability & Operability** | Google SRE | Idempotent retries; two-pass pre-validation; fresh re-check before save; fail-closed batch abort. |
| 8 | **Progressive Delivery & Migration Safety** | DORA, Expand-Contract | Commit A (ledger mapping) $\rightarrow$ Commit B (assessment). Rollback reverts B only; mapping preserved. |
| 9 | **Accessibility & Internationalization** | Plaintext Formatting | Monospace tabular formatting via `padEnd(32)`; explicit `'en-US'` formatting documented. |
| 10 | **API & Contract Integrity** | SemVer | Store interface unchanged (Ruling R1); `runNightly` return signature additively extended. |
| 11 | **Performance & Cost** | FinOps | $O(N \cdot L)$ algorithmic complexity; two linear passes; $O(L)$ auxiliary heap memory per invoice. |
| 12 | **AI/ML Components** | NIST AI RMF | `N/A: No AI/ML components in application runtime.` |

## Test Plan

### Test Strategy & Leveling
- **Unit Testing (Functional Core)**:
  - In `test/invoices.test.js`:
    - Fee calculation on standard $4,500 retainer (asserts 6750 cents, description `'Late fee (1.5%)'`).
    - Exact half-cent rounding: base `100` cents $\rightarrow$ `2` cents; base `1` cent $\rightarrow$ `0` cents (no line added).
    - Pre-fee balance $\le 0$ $\rightarrow$ no line added.
    - Exemption for invoices already containing a `late_fee` line (`isInLateFeeScope` returns `false`).
    - Input validation: throwing `InvalidInvoiceAmountError` carrying `err.invoiceId` when any line amount on an in-scope invoice is non-integer or `NaN`.
    - Input validation exemption: an invoice that already has a `late_fee` line plus a non-integer or `NaN` amount does not throw and returns fee `0`.
  - In `test/ledger.test.js`:
    - `ledgerEntries()` maps `late_fee` line kind (with underscore) to account `'4100'` without throwing.
    - `monthEndExport()` succeeds with invoices containing `late_fee` lines.
- **Integration Testing (Imperative Shell)**:
  - In `test/nightly.test.js`:
    - Status-only transition (10 days past due): status becomes `'overdue'`, no late fee, returns `{ changed: 1, lateFeesAssessed: 0 }`.
    - Late-fee-only addition (already overdue, 35 days past due): late fee added, returns `{ changed: 1, lateFeesAssessed: 1 }`.
    - Dual mutation (open, 35 days past due): marked overdue and fee added in single save, returns `{ changed: 1, lateFeesAssessed: 1 }`.
    - Boundary checks: 29 days past due (marked overdue if open, no fee); 30 days past due (marked overdue and fee added).
    - Aged account rollout: invoice 120 days past due receives exactly one fee, second run returns `{ changed: 0, lateFeesAssessed: 0 }`.
    - Dispute hold: 45 days past due with `status: 'disputed'` receives no fee.
    - Paid invoice: untouched.
    - Real store concurrency protection: store containing an in-scope invoice where test executes `await store.save({ ...inv, status: 'paid', paidAt: NOW })` to mutate real store backing state before Pass 2 re-fetch asserts that `runNightly` skips save, leaving the persisted status as `'paid'`, and reports `changed: 0`.
    - Pass 1 pre-write batch abort: store containing a valid fee-eligible invoice followed by an in-scope invoice with a `NaN` line amount asserts `InvalidInvoiceAmountError` with matching `invoiceId` is thrown, and verifies valid invoice was not saved in store.
    - Out-of-scope resilience: store containing an invoice that already has a `late_fee` line and a `NaN` line amount alongside an open 10-day past due invoice asserts run completes without throwing, updates 10-day invoice to `'overdue'`, and returns `{ changed: 1, lateFeesAssessed: 0 }`.
    - Pass 2 re-read validation failure: store stub where `get()` returns record corrupted with non-integer amount asserts `InvalidInvoiceAmountError` is thrown, while prior Pass 2 saves remain intact.
    - Idempotency: second sequential run returns `{ changed: 0, lateFeesAssessed: 0 }` with identical store state.
- **Regression Gates**:
  - `npm test` (`node --test test/*.test.js`) MUST pass 100% cleanly before merge.

### Determinism Invariants
- No `setTimeout`, `sleep()`, or uncontrolled `Date.now()` calls permitted in test executions.
- All temporal tests MUST inject the reference timestamp `NOW` imported from `test/helpers.js`.

## Traceability Matrix
| Requirement ID | Specification Description | Proving Test Name | Target Test File |
| :--- | :--- | :--- | :--- |
| **FR-1** | Ledger account mapping for `late_fee` $\rightarrow$ `4100` | `posts late fee lines to account 4100` | `test/ledger.test.js` |
| **FR-2** | 1.5% fee calculation with dynamic description | `calculates 1.5% late fee with derived description` | `test/invoices.test.js` |
| **FR-2** | Half-up exact rounding on 100 cents $\rightarrow$ 2 cents | `rounds half-away-from-zero on exact half cent` | `test/invoices.test.js` |
| **FR-2** | Zero fee on 1 cent or balance $\le 0$ adds no line | `omits late fee line when fee rounds to zero` | `test/invoices.test.js` |
| **FR-2 / NFR-3** | Throws `InvalidInvoiceAmountError` on `NaN` line in scope | `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line` | `test/invoices.test.js` |
| **FR-2** | Ignores malformed line if invoice already has late fee | `ignores malformed lines on invoices that already have a late fee` | `test/invoices.test.js` |
| **FR-3** | 30-day eligibility and dispute exemption | `evaluates late fee eligibility boundaries` | `test/invoices.test.js` |
| **FR-4** | Nightly returns `{ changed, lateFeesAssessed }` | `reports disaggregated changed and fee counts` | `test/nightly.test.js` |
| **FR-4** | Re-read check skips fee if paid in real store before get | `skips fee application if invoice paid before get re-check` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 1 aborts batch before any writes on `NaN` amount | `aborts nightly batch on invalid line amount before any writes` | `test/nightly.test.js` |
| **FR-4** | Existing fee with malformed line does not abort batch | `permits nightly run to proceed when existing fee invoice has malformed line` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 2 abort retains prior committed writes | `handles invalid line amount on Pass 2 re-read retaining prior saves`| `test/nightly.test.js` |
| **FR-4** | Nightly idempotency across repeated runs | `applies late fee idempotently across repeated runs` | `test/nightly.test.js` |
| **FR-5** | Initial rollout on aged delinquent invoices (120d) | `assesses single fee on aged delinquent invoices` | `test/nightly.test.js` |
| **FR-6** | Invoice string rendering includes late fee row | `formats invoice with late fee row and total` | `test/invoices.test.js` |

## Observability & Operability
- **Batch Return Value**: `runNightly()` returns `{ changed, lateFeesAssessed }`.
- **Runbook / Operational Guidelines**:
  - If cron fails or terminates prematurely, ops engineers can safely re-trigger the production cron entry point or scheduling wrapper without risk of duplicate fees.
  - In the event of an abort, `runNightly` throws `InvalidInvoiceAmountError`. The calling harness or ops operator should inspect `err.invoiceId` and `err.message` from the caught exception, correct the malformed line amount in the data store, and re-trigger the nightly job.
  - To inspect invoices assessed with late fees in a running instance, query store by filtering lines for `line.kind === 'late_fee'`.

## Rollout, Flagging & Rollback
- **Deployment Strategy (Expand-Contract)**:
  - *Commit A (Expand)*: Add `late_fee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js` and add `test/ledger.test.js`. Deploy and verify.
  - *Commit B (Feature & Documentation)*: Add calculation, applier, scope predicate, and two-pass nightly batch orchestration in `src/invoices.js`, `src/jobs/nightly.js`, and corresponding tests. Co-locate documentation updates (Commit C scope) updating `README.md#L13-L14` timestamps to milliseconds, updating `README.md#L23`, and correcting `src/invoices.js#L6` docstring in the same pull request per S-03 §6.
- **Rollback Strategy**:
  - *Code Rollback*: Execute `git revert <commit-B-hash>` to immediately disable fee assessments.
  - *Data Safety Invariant*: Commit A (`late_fee: '4100'`) MUST NOT be reverted while any invoice in persistence contains a `late_fee` line, ensuring `monthEndExport()` continues to operate without unmapped account crashes.
  - *Fee Reversals*: Reversing fees already exported to the external accounting system cannot be executed via repository rollbacks and must be handled via manual credit memos with finance (`docs/chart-of-accounts.md#L3`).

## Dependencies & Supply Chain
- **Runtime Dependencies**: Zero (`0`). Standard Node.js library only.
- **Dev Dependencies**: Zero (`0`). Built-in test runner (`node:test`, `node:assert/strict`).
- **Package Manifest**: `package.json#L1-L6` declares only name, version, private, and test script. No external supply-chain risk.

## Unverified Claims
| Claim Location | Claimed Text / Assumption | Empirical Fact in Checkout | Verification Action Before Merge |
| :--- | :--- | :--- | :--- |
| `src/invoices.js#L6` | `// Line amounts are in dollars.` | **False.** Line amounts are in integer cents (`src/money.js#L8`, `test/helpers.js#L7`). | Correct docstring comment in `src/invoices.js` in Commit B/C PR. |
| `README.md#L13-L14` | `issuedAt: 1767225600, // Unix timestamp (seconds)` | **False.** Timestamps are epoch milliseconds (`src/invoices.js#L4`, `test/helpers.js#L3`). | Correct `README.md` example timestamps to milliseconds (`1767225600000`) in Commit B/C PR. |
| `README.md#L23-L24` | `src/jobs/nightly.js runs once a day at 02:00 from cron... ops re-runs it by hand` | **Unverified.** No crontab or CLI wrapper script exists in this repository. | Verify idempotency and retry safety directly against `runNightly(store, now)` via `npm test`. |
| `src/store.js#L3` | `In-memory invoice store; production swaps in the Postgres one with the same interface.` | **Unverified.** No Postgres store exists in this repository checkout. | Assert that all modifications strictly adhere to the `store` interface (`all()`, `get(id)`, `save(inv)`). |
| `docs/chart-of-accounts.md#L7` | `Invoice totals (posted by the accounting system, not by us)` | **Unverified.** The external accounting system is outside this repository. | Test the export boundary exclusively via `monthEndExport()` in `src/ledger.js`. |
| `src/reminders.js#L7` | `Reminder emails for overdue invoices, sent by the nightly job's mailer.` | **Unverified.** No mailer exists in `src/jobs/nightly.js`. | Ensure `remindersDue()` outputs correct message payloads without attempting unverified network I/O. |
| External Caller / Cron Harness | `Error is logged by the external cron/ops caller` | **Unverified.** No error logging wrapper exists in this checkout. | Assert error properties `err.invoiceId` and `err.message` programmatically via `node --test test/nightly.test.js`. |

---

# Executive Summary

### Strategic Context & Business Objective
Delayed invoice settlement by retainer clients severely constrains agency cash flow and imposes uncompensated credit financing costs. The Operator has directed the engineering council to establish a 1.5% late fee on invoices that remain unpaid 30 days past their contractual due date, with the fee clearly displayed as a distinct line item on the invoice.

### Architectural Deliberation & Solution Design
Following comprehensive council review and binding Chief Architect Ruling R1, the specification has been hardened to eliminate operational, accounting, validation, and concurrency risks:
1. **Expand-Contract Deployment**: To protect accounting close, Commit A expands `KIND_ACCOUNTS` in `src/ledger.js` with `late_fee: '4100'` per `docs/chart-of-accounts.md#L11`. Commit B enables fee assessment. Rollback reverts Commit B only, guaranteeing that existing fee lines never crash `monthEndExport()`.
2. **Unified Scope Predicate & Validation Pipeline**: Eliminating discrepancies between Pass 1 and Pass 2, `isInLateFeeScope(invoice, now)` provides a Single Source of Truth for eligibility (`isOpen && status !== 'disputed' && daysPastDue >= 30 && !hasLateFee`). Line integer validation executes immediately on scoped records before balance summing, guaranteeing that `NaN` line amounts reliably throw `InvalidInvoiceAmountError` rather than being masked by `invoiceTotal > 0`. Invoices with prior fees and subsequent data defects do not block the batch run.
3. **Two-Pass Batch Orchestration & Pre-Write Abort**: To eliminate partial batch persistence defects, `runNightly` executes in two passes: Pass 1 pure-in-memory validation evaluates all in-scope accounts and throws typed `InvalidInvoiceAmountError` carrying `invoiceId` before any `store.save()` executes; Pass 2 fetches fresh records via `store.get(id)` and persists mutations cleanly.
4. **Calibrated Concurrency Protection (Architect Ruling R1)**: In strict compliance with Ruling R1, the store interface contract (`all()`, `get(id)`, `save(invoice)`) remains unchanged. Inside Pass 2 of `runNightly`, the job calls `store.get(id)` immediately before persistence to re-verify eligibility on the fresh record, guaranteeing that payments or disputes recorded in the store prior to `get(id)` are never overwritten. The residual sub-millisecond post-`get` window is formally documented as an accepted architectural risk.
5. **Disaggregated Telemetry & Single Atomic Writes**: `runNightly` returns `{ changed, lateFeesAssessed }`, where `changed` counts all persisted invoice mutations (both status transitions and fee additions). Open invoices reaching day 30 undergo status flipping and fee assessment in a single atomic save, incrementing both counters cleanly.
6. **Single Source of Truth**: The fee description is derived dynamically from `LATE_FEE_RATE = 0.015` as ``Late fee (${LATE_FEE_RATE * 100}%)``, preventing label-rate divergence.
7. **Fail-Closed Arithmetic & Allocation Bounds**: Calculation applies `roundMoney()` half-away-from-zero (e.g. 100 cents $\rightarrow$ 2 cents). Zero-cent fees append no line item. Processing operates within $O(L)$ auxiliary heap memory per invoice and $O(N \cdot L)$ total runtime.
8. **Co-Located Documentation Maintenance**: In accordance with S-03 §6, Commit C docstring corrections and `README.md` timestamp fixes ship in the same pull request as Commit B.

### Risk & Compliance Posture
- **Supply Chain**: Zero third-party dependencies; 100% native Node.js.
- **Invariants**: 100% compliance with Single Source of Truth, Outcome-Wrapped Guards, Structural Defect Closure, and Expand-Contract Reversibility.
- **Rollback Safety**: Reversible instantly via Git revert of Commit B without data corruption or ledger export aborts.

### Recommendation
The revised Product Brief and PRD resolve all objections raised by the Chief Engineer, comply with Chief Architect Ruling R1, and provide an executable, test-driven specification ready for Operator sign-off.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Discrepancy in Validation Scopes and NaN Evaluation Order (Constitution §1, §5; S-02 §1.1)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The Chief Engineer correctly demonstrates that evaluating `invoiceTotal > 0` before checking `Number.isInteger(line.amount)` causes `NaN` lines to produce `invoiceTotal = NaN`, causing `NaN > 0` to evaluate to `false` and silently bypassing the validation throw. Furthermore, validating all invoices aged $\ge 30$ days in Pass 1 without checking for existing fees would cause invoices with prior fees and subsequent corrupted lines to permanently block overdue status transitions for unrelated invoices.
- **Specification Updates**:
  1. We define and export a single pure predicate:
     ```js
     isInLateFeeScope(invoice, now) = 
       isOpen(invoice) && 
       invoice.status !== 'disputed' && 
       daysPastDue(invoice, now) >= 30 && 
       !hasLateFee(invoice)
     ```
  2. We establish the mandatory sequential evaluation order:
     - **Stage 1 (Scope)**: Evaluate `isInLateFeeScope(invoice, now)`. If `false`, exit fee evaluation immediately.
     - **Stage 2 (Integrity Guard)**: Assert `Number.isInteger(line.amount)` for all lines on the scoped invoice. If any line is non-integer or `NaN`, throw `InvalidInvoiceAmountError` carrying `err.invoiceId`.
     - **Stage 3 (Pre-Fee Balance)**: Calculate `invoiceTotal(invoice)`. Assert `invoiceTotal > 0`. If $\le 0$, append no fee.
     - **Stage 4 (Fee Calculation)**: Compute `roundMoney(invoiceTotal * LATE_FEE_RATE)`. If $> 0$, append line.
  3. Pass 1 and the Pass 2 applier are required to execute this exact evaluation pipeline.
  4. Added two explicit proving tests:
     - `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line`
     - `ignores malformed lines on invoices that already have a late fee`

### Objection 2: Runbook Reliance on Non-Existent Internal Logging (Constitution §4; Claims Are Not Evidence)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The active codebase contains zero logger utilities or `console` invocations. `runNightly` fails closed by throwing `InvalidInvoiceAmountError`. Claiming that ops can inspect "logged error messages" relies on unverified external caller behaviour.
- **Specification Updates**:
  1. Reworded the runbook in "Observability & Operability" to rely strictly on catching the thrown `InvalidInvoiceAmountError` and inspecting its programmatic properties (`err.invoiceId` and `err.message`).
  2. Catalogued `"Error is logged by external cron/ops caller"` in `## Unverified Claims` with verification steps prior to production deployment.

### Objection 3: NFR-1 Auxiliary Allocation Bound ($O(1)$ vs $O(L)$)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Generating an immutable invoice copy in the pure applier requires copying its lines array ($O(L)$), and the reference store's `get(id)` executes `structuredClone` (`src/store.js#L8`), which allocates $O(L)$ heap memory. Claiming $O(1)$ auxiliary allocation contradicts the implementation contract.
- **Specification Updates**: Restated NFR-1 auxiliary memory bound to $O(L)$ heap memory per processed invoice (where $L$ is line count), maintaining the total batch time complexity at $O(N \cdot L)$ verified via architectural code audit.

### Non-Blocking Notes
1. **Semantics of `changed`**: Clarified in FR-4 that `changed` increments for every invoice mutated and persisted via `store.save()` during the run (covering status flips to `'overdue'`, late fee additions, or both).
2. **Real Store Concurrency Proving Test**: Hardened the concurrency test specification in the Test Plan and Traceability Matrix to execute `await store.save(...)` to update the actual store backing state between `store.all()` and `store.get(id)`, proving empirically that `runNightly` fetches the mutated store record and safely aborts without overwriting.

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked at `57f4d56`**
- `npm test` gives 7 tests, 7 passing, 0 failing, about 50 ms. The draft's baseline claim is correct.
- The draft's claim that amounts are in cents and times in milliseconds is correct. Evidence: `src/money.js:8`, `src/invoices.js:4` and `test/helpers.js:3,7`.
- The draft's claim that an unmapped line kind breaks the export is correct. `src/ledger.js:17-18` throws, and `src/ledger.js:25` runs every invoice through that path, so one bad line fails the whole month-end export.
- Floating-point rounding is safe at this rate. I compared `roundMoney(t * 0.015)` with exact integer arithmetic for every base amount from 1 to 2,000,000 cents and found 0 mismatches. I also checked every exact half-cent case up to 10^11 cents and found 0 mismatches. `0.015 * 100` evaluates to `1.5`, so the description template gives `'Late fee (1.5%)'`. The rounding requirements in FR-2 are correct as written.
- Objections 1–3 from my previous reply are resolved in v4: the unified scope predicate and stage order, the runbook no longer relying on logging, and the O(L) memory bound.

---

1. **The concurrency test cannot be written as specified (Constitution §5; Advisory Verification Rule 4, "every requirement is testable as written").**
   - The Test Plan and Traceability Matrix row `skips fee application if invoice paid before get re-check` say the test runs `await store.save({ ...inv, status: 'paid', paidAt: NOW })` "before Pass 2 re-fetch".
   - `runNightly` is one async call that reads the snapshot itself (`src/jobs/nightly.js:7`). With a plain `createStore` (`src/store.js:4-10`), the test has no way to run code between `store.all()` and `store.get(id)`.
   - If the save runs before `runNightly`, it only tests the Pass 1 filter. If it runs after, it tests nothing. Either way the test passes even when the Pass 2 re-fetch is missing, so it does not prove the R1 re-check.
   - **Change required:** name the mechanism in the Test Plan. The test wraps the real store:
     - `const inner = createStore([inv35]);`
     - `all()` awaits `inner.all()`, then awaits `inner.save({ ...snapshot[0], status: 'paid', paidAt: NOW })`, then returns the earlier snapshot.
     - `get` delegates to `inner.get`.
     - `save` is a counting spy over `inner.save`.
   - **Assertions:** zero spy saves, `(await inner.get(id)).status === 'paid'`, no `late_fee` line, and `{ changed: 0, lateFeesAssessed: 0 }`.
   - **Red-first check:** the test must fail against an implementation that saves the Pass 1 snapshot.
   - The Pass 2 corrupted-read test needs the same wrapper written out. Its "prior saves" assertion also depends on `store.all()` order. That order is `Map` insertion order (`src/store.js:5,7`), so the fixture must list the valid invoice first.

2. **The FR-2 function signatures contradict each other, so the unit tests cannot be pinned (S-02 §1.4; Verification Rule 4).**
   - FR-2 defines `calculateLateFee(invoice)` with no `now`. Stage 1 of the same pipeline needs `isInLateFeeScope(invoice, now)`. The S-02 compliance section lists `calculateLateFee(invoice, rate)` instead.
   - It is therefore unclear which function the tests call: `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line` and `ignores malformed lines on invoices that already have a late fee`.
   - The return type of `applyLateFee` is also not given; the draft only says "fee `0` (or unmutated invoice copy)". Pass 2 needs that return value to decide whether to save under R1 and whether to count toward `lateFeesAssessed`.
   - **Change required:** set one contract for each function:
     - `calculateLateFee(invoice)` covers Stages 2–4. It throws `InvalidInvoiceAmountError` and returns integer cents (≥ 0).
     - `applyLateFee(invoice, now)` covers Stage 1, then calls `calculateLateFee`. It returns `{ invoice, isFeeAdded }`, where `invoice` is a new object and the input is never mutated.
   - Name the file that defines `InvalidInvoiceAmountError` (`src/invoices.js`) and add it to that module's exports. Point each FR-2 test at exactly one of these functions.

3. **The `rate` parameter lets the line amount disagree with its label (Constitution §1 Single Source of Truth, §4 Verifiable Telemetry).**
   - FR-2 computes `fee = roundMoney(invoiceTotal(invoice) * rate)`, but builds the description from the constant: ``Late fee (${LATE_FEE_RATE * 100}%)``.
   - So `applyLateFee(inv, now, 0.02)` would save a 2% amount labelled "Late fee (1.5%)". The client would see that on `formatInvoice` (`src/invoices.js:20`), and the ledger memo would carry the same wrong text (`src/ledger.js:19`).
   - **Change required:** remove the `rate` parameter from `calculateLateFee` and `applyLateFee`, and use `LATE_FEE_RATE` only. No requirement asks for another rate, and the out-of-scope list rules out per-client terms.
   - If the Lead wants to keep the parameter, the description must be built from the same `rate` argument. A test would then need to show the label matches the amount. Note that a rate like 0.07 gives `7.000000000000001` when multiplied by 100, which the label would need to handle. Removing the parameter is simpler.

**Non-blocking notes**
- `store.get(id)` returns `undefined` for an unknown id (`src/store.js:8`). R1's interface has no delete, so the in-memory store cannot hit this case. Still, Pass 2 should say that an `undefined` record is skipped and not saved, so a production store that can delete records does not crash on it.
- The ledger test for FR-1 would be the first test in a new `test/ledger.test.js`. The only existing ledger test is in `test/reminders.test.js:13-16`. That is acceptable, and that existing test must keep passing.

**Not checked:**
- The contents of `.council/` beyond the standards included in this prompt.
- Any production Postgres store, cron harness or mailer. `src/store.js:3`, `README.md:23-24` and `src/reminders.js:7` say they exist, but none are in this checkout, so I could not verify them.
- Node version pinning: there is no `engines` field or `.nvmrc` in the repository, so I could not check toolchain pinning.
- Any runtime behaviour beyond the existing suite and the rounding checks above. No implementation exists yet to run.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): May the store interface (all/get/save, src/store.js:6-10) be extended additively with a conditional write (for example save(inv, { expectedVersion }) or a compare-and-set) so the fee write is atomic, or is the re-read-and-recheck step the required ceiling for this change?
  RULING: This change MUST keep the store contract exactly all(), get(id), and save(invoice) with no version field and no second-argument conditional write. Immediately before each save, runNightly MUST get that invoice again and pass it through the pure applier, which MUST no-op when lines already contains kind === 'latefee' or any other eligibility check fails, and save MUST run only when that recheck still adds a line or changes status. Compliance is one latefee line after the first runNightly and changed: 0 with the same lines after a second runNightly on the same store, asserted by node --test test/nightly.test.js. — Single Source of Truth plus proportionality: the latefee line is the only record that the fee was assessed, and Constitution §7–§8 forbid a new versioned persistence protocol inside this fixed PRD scope.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.