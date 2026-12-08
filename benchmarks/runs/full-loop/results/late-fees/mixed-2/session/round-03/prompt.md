# Council Round 3 of at most 10 — Session 20261116233541-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v3 from the Council Lead
# Product Brief

## Executive Summary
Agency retainer clients frequently remit payment months past contractual due dates, effectively turning accounts receivable into unsecured, interest-free credit. To protect agency cash flows, disincentivize protracted delinquency, and fairly recover working capital financing costs, this initiative implements an automated 1.5% late fee assessed against any eligible invoice remaining unpaid 30 days post due date. The fee is materialized directly onto the invoice record as an independent line item, ensuring full transparency to clients, automated recalculation of balance totals, seamless inclusion in follow-up reminders, and automatic journalization into General Ledger Account `4100` (Other income: Late fees) upon month-end close.

## Problem Statement & Impact
- **Problem**: Invoices are frequently paid 30 to 90+ days after their contractual due date (`dueDate`). The current automated workflow in `src/jobs/nightly.js` marks past-due invoices as `'overdue'` at day 1 (`src/jobs/nightly.js#L9`) and sends notification emails at days 7, 21, and 45 (`src/reminders.js#L5`), but exerts zero monetary consequence for delayed settlement.
- **Financial Impact**: Outstanding receivables degrade working capital, increase treasury borrowing costs, and escalate manual collections overhead. Without a monetary penalty, clients prioritize vendors that penalize delinquent payment over this agency.
- **System Impact**: At present, `src/ledger.js#L4-L9` lacks an account mapping for late charges. Inadvertently appending an ad-hoc line item without updating the chart of accounts crashes `ledgerEntries()` and aborts the entire financial `monthEndExport()` (`src/ledger.js#L17-L28`).

## Solution & Scope
The solution introduces a deterministic, idempotent late fee assessment routine executed during the nightly batch cycle (`src/jobs/nightly.js`), supported by pure calculation primitives in the functional core (`src/invoices.js`), and registered in the general ledger mapping (`src/ledger.js`).

### In Scope
1. **Ledger Account Registration**: Adding `late_fee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js`, fulfilling the published finance specification (`docs/chart-of-accounts.md#L11`).
2. **Fee Calculation & Rounding**: Pure calculation applying 1.5% (`LATE_FEE_RATE = 0.015`) to the pre-fee invoice balance, rounded to the nearest integer cent half-away-from-zero via `roundMoney()` (`src/money.js#L4-L6`).
3. **Dynamic Description**: Deriving the line description directly from the rate constant (``Late fee (${LATE_FEE_RATE * 100}%)`` $\rightarrow$ `'Late fee (1.5%)'`) to ensure a Single Source of Truth.
4. **Threshold & Eligibility**: Assessment restricted to invoices where `daysPastDue(invoice, now) >= 30`, status is active/open (`isOpen(invoice) === true`), status is not disputed (`invoice.status !== 'disputed'`), net pre-fee balance is positive (`> 0`), and calculated fee is non-zero (`> 0`).
5. **Initial Rollout on Aged Invoices**: Assessing exactly one late fee on open, non-disputed invoices that are already $\ge 30$ days past due (including aged accounts 60, 90, 120+ days past due) on the initial post-deployment run.
6. **Two-Pass Concurrency-Safe Nightly Orchestration**: Updating `runNightly(store, now)` in `src/jobs/nightly.js` to execute in two distinct passes:
   - *Pass 1 (Validation & Planning)*: Pure scan validating all fee-eligible invoices (`isOpen === true`, `status !== 'disputed'`, `daysPastDue >= 30`). Throws `InvalidInvoiceAmountError` before executing any writes if non-integer amounts are detected.
   - *Pass 2 (Fresh Fetch & Persistence)*: Re-fetching each invoice via `store.get(id)` immediately prior to persistence, re-verifying eligibility to eliminate race conditions with concurrent payments or disputes recorded after `store.all()` and before `store.get(id)` (per Chief Architect Ruling R1).
7. **Disaggregated Telemetry**: Returning `{ changed, lateFeesAssessed }` from `runNightly` to distinguish between status transitions and fee assessments.
8. **Fail-Closed Input Validation**: Raising `InvalidInvoiceAmountError` (carrying property `invoiceId`) when non-integer line amounts are encountered on fee-eligible invoices, aborting the batch run before any persistence occurs.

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
  - **Overwritten Payment Protection**: Zero (`0`) overwritten payments or disputes within the R1 store concurrency ceiling (i.e. all payments or disputes recorded prior to `store.get(id)` are fully protected).

## Risks & Mitigations
| Risk | Severity | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Double Assessment via Job Retries** | Critical | Overbilling clients; reputational damage; dispute triggers. | Enforce state-check guard in functional core: predicate `hasLateFee(invoice)` verifies absence of `kind === 'late_fee'` before applying charge. |
| **Unmapped Ledger Account Exception** | Critical | Complete abort of `monthEndExport()`, blocking monthly accounting close. | Expand-Contract rollout: Commit A adds `late_fee: '4100'` to `KIND_ACCOUNTS` (`src/ledger.js#L4-L9`) prior to enabling fee assessment. |
| **Concurrent Payment / Dispute Overwrite** | Critical | Charging clients who paid or disputed during batch iteration. | Fresh re-check: call `store.get(invoice.id)` immediately before `save()`, re-running eligibility to discard stale snapshots (Ruling R1). Residual post-`get` window accepted per R1. |
| **Partial Batch Persistence on Invalid Amount** | High | Leaving store partially updated before run aborts on bad data. | Two-pass execution in `runNightly`: Pass 1 validates all fee-eligible invoices pure-in-memory, throwing `InvalidInvoiceAmountError` before any `store.save()` executes. |
| **Assessment Against Disputed Receivables** | High | Legal non-compliance and friction with disputed clients. | Respect invariant recorded in `src/reminders.js#L12-L13`: explicitly skip invoices where `invoice.status === 'disputed'`. |
| **Floating-Point Imprecision in Currency** | High | Fractional cent leakage in ledger balances and formatted strings. | Mandatory application of `roundMoney()` (`src/money.js#L4-L6`) for all fractional calculations. Line amounts remain strict integer cents. |
| **Non-Integer Amount Injection** | Medium | Corrupting ledger calculations or downstream export totals. | Raise typed `InvalidInvoiceAmountError` carrying `invoiceId` during Pass 1 validation, aborting batch execution immediately without store mutation. |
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

### FR-2: Pure Functional Calculation, Dynamic Description, and Cent Rounding
- **Definition**: The invoice domain module MUST provide deterministic, pure functions to evaluate eligibility, calculate the exact fee, and apply the line item to an invoice copy without side effects. The line description MUST be constructed dynamically from `LATE_FEE_RATE = 0.015`. All fractional calculations MUST use `roundMoney()`. If any line on a fee-eligible invoice contains a non-integer or NaN amount, the calculation MUST throw a typed `InvalidInvoiceAmountError` carrying property `invoiceId`.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice with pre-fee lines totaling $4,500.00 (`450000` cents),
  - *When* late fee calculation is executed with `LATE_FEE_RATE = 0.015`,
  - *Then* the fee amount MUST equal exactly `6750` cents ($67.50) with description `'Late fee (1.5%)'`.
  - *Given* an invoice with base balance of `100` cents ($1.00),
  - *When* late fee calculation is executed (`100 * 0.015 = 1.5`),
  - *Then* `roundMoney(1.5)` MUST evaluate to exactly `2` cents ($0.02) half-away-from-zero.
  - *Given* an invoice with base balance of `1` cent ($0.01),
  - *When* late fee calculation is executed (`1 * 0.015 = 0.015`),
  - *Then* `roundMoney(0.015)` MUST evaluate to `0` cents, and no line item MUST be appended.
  - *Given* an invoice with pre-fee balance `<= 0`,
  - *When* late fee evaluation is executed,
  - *Then* the fee amount MUST be `0` and no line item MUST be appended.
  - *Given* a fee-eligible invoice containing any line where `!Number.isInteger(line.amount)`,
  - *When* fee calculation is evaluated,
  - *Then* it MUST throw `InvalidInvoiceAmountError` where `err.invoiceId === invoice.id` and `err.message` contains `invoice.id`.

### FR-3: Late Fee Eligibility Gate
- **Definition**: An invoice MUST qualify for a late fee if and only if all of the following conditions are simultaneously met:
  1. `isOpen(invoice) === true` (`paidAt == null`, `status !== 'void'`, `status !== 'paid'`).
  2. `invoice.status !== 'disputed'`.
  3. `daysPastDue(invoice, now) >= 30`.
  4. The invoice does NOT already contain an existing line where `line.kind === 'late_fee'`.
  5. The net pre-fee balance is strictly positive (`> 0`).
  6. The calculated fee rounded via `roundMoney()` is strictly positive (`> 0`).
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice with `dueDate` 29 days in the past (`daysPastDue === 29`),
  - *When* evaluated at `now`,
  - *Then* no late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 30 days in the past (`daysPastDue === 30`),
  - *When* evaluated at `now`,
  - *Then* a late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 45 days in the past and `status: 'disputed'`,
  - *When* evaluated at `now`,
  - *Then* no late fee MUST be assessed.
  - *Given* an invoice with `dueDate` 40 days in the past that has already received a `late_fee` line,
  - *When* evaluated at `now`,
  - *Then* no secondary late fee MUST be assessed.

### FR-4: Safe & Idempotent Nightly Job Orchestration with Two-Pass Validation and Fresh Re-Check
- **Definition**: The nightly maintenance job `runNightly(store, now)` MUST execute in two passes:
  1. **Pass 1 (Validation & Planning)**: Scans all invoices returned by `store.all()`. For all fee-eligible invoices (`isOpen === true`, `status !== 'disputed'`, `daysPastDue >= 30`), validates that all line amounts are valid integers. If any fee-eligible invoice contains a non-integer or NaN amount, it MUST immediately throw `InvalidInvoiceAmountError` before executing any call to `store.save()`. This halts the batch run cleanly, preventing both overdue marking and fee application across the entire store.
  2. **Pass 2 (Fetch, Re-Check, & Persistence)**: For each invoice requiring overdue transition or fee assessment, fetches the fresh copy via `store.get(id)`, re-verifies eligibility, applies mutations, persists via `store.save()`, and returns `{ changed, lateFeesAssessed }`. If a fresh record re-read in Pass 2 fails validation due to a concurrent malformed write, preceding saves in Pass 2 remain persisted and `InvalidInvoiceAmountError` is thrown.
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
  - *Given* an invoice evaluated during batch iteration where `paidAt` or `status: 'disputed'` is recorded after `store.all()` and before `store.get(id)`,
  - *When* `runNightly(store, now)` re-checks via `store.get(id)` in Pass 2,
  - *Then* `store.save()` MUST NOT be called, and no fee MUST be assessed.
  - *Given* a store where `runNightly` has executed successfully,
  - *When* `runNightly(store, now)` is immediately re-executed,
  - *Then* `store.save()` MUST NOT be called, and return `{ changed: 0, lateFeesAssessed: 0 }`.
  - *Given* a store containing a valid fee-eligible invoice followed by a fee-eligible invoice with a non-integer amount,
  - *When* `runNightly(store, now)` executes,
  - *Then* Pass 1 MUST throw `InvalidInvoiceAmountError` with `err.invoiceId` matching the bad invoice, and `store.save()` MUST NOT be called for any invoice, leaving the valid invoice unmutated.
  - *Given* an invoice that is modified to contain a non-integer amount after `store.all()` and before `store.get(id)`,
  - *When* Pass 2 encounters the invalid re-read record,
  - *Then* it MUST throw `InvalidInvoiceAmountError`, while any preceding saves in Pass 2 remain persisted in the store.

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
- **Algorithmic Complexity**: Single invoice fee evaluation MUST operate in $O(L)$ time, where $L$ is the number of invoice lines (typically $L < 20$). Batch job runtime MUST operate strictly in $O(N \cdot L)$ time, where $N$ is total stored invoices, executing in two linear passes with $O(1)$ auxiliary heap allocations per invoice.
- **Verification Method**: Code structure audit verifying absence of nested loops over stored invoices or redundant database scans. Wall-clock timing assertions are strictly prohibited in the CI test suite to prevent flaky test defects.

### NFR-2: Financial Accuracy & Determinism
- **Arithmetic Integrity**: All monetary values MUST remain integers representing smallest currency units (cents). Floating-point multiplication results MUST immediately pass through `roundMoney()` (`src/money.js#L4-L6`) before storage or accumulation. No fractional floating-point cents may enter `invoice.lines`. A calculated fee of `0` cents appends no line item.

### NFR-3: Reliability & Fail-Closed Safety (Google SRE)
- **Idempotency Guarantee**: Successive invocations of `runNightly` over identical store state MUST result in zero state mutations and return `{ changed: 0, lateFeesAssessed: 0 }`.
- **Fail-Closed Safety**: In the event of an unhandled non-integer or NaN line amount on a fee-eligible invoice, Pass 1 of `runNightly` MUST raise `InvalidInvoiceAmountError` carrying `invoiceId` before any write, aborting batch execution and protecting store integrity.

### NFR-4: Plaintext Formatting & Columnar Layout
- **Monospace Alignment**: `formatInvoice()` uses standard character padding (`padEnd(32)`) ensuring clean columnar tabular presentation compatible with terminal readers, plain-text email clients, and assistive screen reader preformatted text modes.

## Invariants & Architecture Compliance

### System Invariants (Constitution)
- **Invariant 1: Single Source of Truth**: `invoice.lines` remains the sole authoritative store of financial line items. `invoiceTotal(invoice)` dynamically aggregates all lines without caching parallel sum fields. `LATE_FEE_RATE` is the sole source for calculation and line description.
- **Invariant 2: Guards Wrap Outcomes, Not Entry Points**: Assessment validation wraps the actual line creation and persistence step. `applyLateFee` enforces eligibility on the target object immediately before return; Pass 1 of `runNightly` validates all eligible records prior to initiating writes; Pass 2 re-verifies eligibility on fresh records via `store.get(id)` immediately before `store.save()`.
- **Invariant 3: Structural Solutions Over Symptom Patching**: Adding `late_fee` to `KIND_ACCOUNTS` permanently closes the unmapped account defect class across all ledger operations.
- **Invariant 4: Verifiable & Observable Telemetry**: `runNightly` returns `{ changed, lateFeesAssessed }`, accurately reflecting actual persistence operations executed.
- **Invariant 5: Fixed Means Tested**: Every requirement is backed by a deterministic test; automated regression suite passes cleanly.
- **Invariant 7: Contracts Are Versioned and Backward Compatible**: The store contract is unchanged (Ruling R1); `runNightly` return signature is extended additively; invoice line kind `late_fee` is additive.
- **Invariant 8: Every Change Is Reversible**: Handled via Expand-Contract deployment. Commit A adds ledger mapping; Commit B adds assessment. Reverting Commit B leaves existing invoices exportable without data corruption.

### Architecture Decision Record (ADR-001)
- **Title**: ADR-001: Late Fee Representation, Expand-Contract Rollout, and Idempotent Two-Pass Batch Execution
- **Status**: ACCEPTED
- **Context**: Retainer clients frequently delay payment beyond 30 days past due. A 1.5% penalty is required. Invoicing data models and ledger export pipelines must remain consistent, deterministic, and race-free without altering the legacy store contract.
- **Decision**:
  1. Represent late fees as standard line items on `invoice.lines` with `kind: 'late_fee'` and dynamic description derived from `LATE_FEE_RATE = 0.015`.
  2. Implement Expand-Contract rollout: Deploy Commit A (ledger mapping in `src/ledger.js:KIND_ACCOUNTS`) before Commit B (fee evaluation in `src/invoices.js` and `src/jobs/nightly.js`).
  3. Keep store interface strictly `all()`, `get(id)`, and `save(inv)` per Chief Architect Ruling R1.
  4. Implement a two-pass batch routine in `runNightly`: Pass 1 performs pure validation across fee-eligible invoices, throwing `InvalidInvoiceAmountError` before any writes; Pass 2 fetches fresh records via `store.get(id)` to eliminate race conditions with payments or disputes recorded after `store.all()`.
  5. Enforce fail-closed safety by throwing `InvalidInvoiceAmountError` carrying `invoiceId` when non-integer line amounts are encountered.
- **Consequences**:
  - *Positive*: Seamless integration with `formatInvoice`, `invoiceTotal`, `remindersDue`, and `monthEndExport` without schema breakage. Clean pre-write batch abort prevents partial persistence. Safe, non-destructive rollback.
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
  - *Functional Core*: `calculateLateFee(invoice, rate)`, `hasLateFee(invoice)`, `isEligibleForLateFee(invoice, now)`, `applyLateFee(invoice, now, rate)` are pure, deterministic functions with zero I/O side effects.
  - *Imperative Shell*: `runNightly(store, now)` orchestrates store I/O (`store.all()`, `store.get()`, `store.save()`) in two disciplined passes.
- **File-Size Limits (§3)**: All modified files (`src/invoices.js`, `src/ledger.js`, `src/jobs/nightly.js`) are currently under 30 lines. With additions, each file will remain well below the 250-line ceiling (projected $< 60$ lines each).
- **Naming Conventions (§4)**:
  - Functions: `calculateLateFee`, `hasLateFee`, `applyLateFee` (verb + noun).
  - Booleans: `isOpen`, `hasLateFee`, `isEligibleForLateFee` (`is`/`has` prefix).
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
| 11 | **Performance & Cost** | FinOps | $O(N \cdot L)$ algorithmic complexity; two linear passes; constant auxiliary heap allocations. |
| 12 | **AI/ML Components** | NIST AI RMF | `N/A: No AI/ML components in application runtime.` |

## Test Plan

### Test Strategy & Leveling
- **Unit Testing (Functional Core)**:
  - In `test/invoices.test.js`:
    - Fee calculation on standard $4,500 retainer (asserts 6750 cents, description `'Late fee (1.5%)'`).
    - Exact half-cent rounding: base `100` cents $\rightarrow$ `2` cents; base `1` cent $\rightarrow$ `0` cents (no line added).
    - Pre-fee balance $\le 0$ $\rightarrow$ no line added.
    - Exemption for invoices already containing a `late_fee` line.
    - Input validation: throwing `InvalidInvoiceAmountError` carrying `err.invoiceId` when any line amount on a fee-eligible invoice is non-integer or NaN.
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
    - Concurrency protection: custom store stub where `get('inv_1')` returns record modified to `status: 'paid'` between `all()` and `get()` asserts save is skipped and no fee added.
    - Pass 1 pre-write batch abort: store containing a valid fee-eligible invoice followed by an invalid invoice asserts `InvalidInvoiceAmountError` with matching `invoiceId` is thrown, and verifies valid invoice was not saved in store.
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
| **FR-2 / NFR-3** | Throws `InvalidInvoiceAmountError` with `invoiceId` | `throws InvalidInvoiceAmountError with invoiceId on non-integer` | `test/invoices.test.js` |
| **FR-3** | 30-day eligibility and dispute exemption | `evaluates late fee eligibility boundaries` | `test/invoices.test.js` |
| **FR-4** | Nightly returns `{ changed, lateFeesAssessed }` | `reports disaggregated changed and fee counts` | `test/nightly.test.js` |
| **FR-4** | Re-read check skips fee if paid between all and get | `skips fee application if invoice paid before get re-check` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 1 aborts batch before any writes on bad amount | `aborts nightly batch on invalid line amount before any writes` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 2 abort retains prior committed writes | `handles invalid line amount on Pass 2 re-read retaining prior saves`| `test/nightly.test.js` |
| **FR-4** | Nightly idempotency across repeated runs | `applies late fee idempotently across repeated runs` | `test/nightly.test.js` |
| **FR-5** | Initial rollout on aged delinquent invoices (120d) | `assesses single fee on aged delinquent invoices` | `test/nightly.test.js` |
| **FR-6** | Invoice string rendering includes late fee row | `formats invoice with late fee row and total` | `test/invoices.test.js` |

## Observability & Operability
- **Batch Return Value**: `runNightly()` returns `{ changed, lateFeesAssessed }`.
- **Runbook / Operational Guidelines**:
  - If cron fails or terminates prematurely, ops engineers can safely re-trigger the production cron entry point or scheduling wrapper without risk of duplicate fees.
  - To inspect invoices assessed with late fees in a running instance, query store by filtering lines for `line.kind === 'late_fee'`.
  - If `InvalidInvoiceAmountError` is thrown, inspect `err.invoiceId` or the logged error message, correct the malformed line amount in the data source, and re-trigger the nightly job.

## Rollout, Flagging & Rollback
- **Deployment Strategy (Expand-Contract)**:
  - *Commit A (Expand)*: Add `late_fee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js` and add `test/ledger.test.js`. Deploy and verify.
  - *Commit B (Feature & Documentation)*: Add calculation, applier, and two-pass nightly batch orchestration in `src/invoices.js`, `src/jobs/nightly.js`, and corresponding tests. Co-locate documentation updates (Commit C scope) updating `README.md#L13-L14` timestamps to milliseconds, updating `README.md#L23`, and correcting `src/invoices.js#L6` docstring in the same pull request per S-03 §6.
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

---

# Executive Summary

### Strategic Context & Business Objective
Delayed invoice settlement by retainer clients severely constrains agency cash flow and imposes uncompensated credit financing costs. The Operator has directed the engineering council to establish a 1.5% late fee on invoices that remain unpaid 30 days past their contractual due date, with the fee clearly displayed as a distinct line item on the invoice.

### Architectural Deliberation & Solution Design
Following comprehensive council review and binding Chief Architect Ruling R1, the specification has been hardened to eliminate operational, accounting, and concurrency risks:
1. **Expand-Contract Deployment**: To protect accounting close, Commit A expands `KIND_ACCOUNTS` in `src/ledger.js` with `late_fee: '4100'` per `docs/chart-of-accounts.md#L11`. Commit B enables fee assessment. Rollback reverts Commit B only, guaranteeing that existing fee lines never crash `monthEndExport()`.
2. **Two-Pass Batch Orchestration & Pre-Write Abort**: To eliminate partial batch persistence defects, `runNightly` executes in two passes: Pass 1 pure-in-memory validation evaluates all fee-eligible accounts and throws typed `InvalidInvoiceAmountError` carrying `invoiceId` before any `store.save()` executes; Pass 2 fetches fresh records via `store.get(id)` and persists mutations cleanly.
3. **Calibrated Concurrency Protection (Architect Ruling R1)**: In strict compliance with Ruling R1, the store interface contract (`all()`, `get(id)`, `save(invoice)`) remains unchanged. Inside Pass 2 of `runNightly`, the job calls `store.get(id)` immediately before persistence to re-verify eligibility on the fresh record, guaranteeing that payments or disputes recorded prior to `get(id)` are never overwritten. The residual sub-millisecond post-`get` window is formally documented as an accepted architectural risk.
4. **Disaggregated Telemetry & Single Atomic Writes**: `runNightly` returns `{ changed, lateFeesAssessed }`. Open invoices reaching day 30 undergo status flipping and fee assessment in a single atomic save, incrementing both counters cleanly.
5. **Single Source of Truth**: The fee description is derived dynamically from `LATE_FEE_RATE = 0.015` as ``Late fee (${LATE_FEE_RATE * 100}%)``, preventing label-rate divergence.
6. **Fail-Closed Arithmetic & Rounding Integrity**: Calculation applies `roundMoney()` half-away-from-zero (e.g. 100 cents $\rightarrow$ 2 cents). Non-integer amounts raise typed `InvalidInvoiceAmountError`, aborting the batch run safely. Zero-cent fees append no line item.
7. **Co-Located Documentation Maintenance**: In accordance with S-03 §6, Commit C docstring corrections and `README.md` timestamp fixes ship in the same pull request as Commit B.

### Risk & Compliance Posture
- **Supply Chain**: Zero third-party dependencies; 100% native Node.js.
- **Invariants**: 100% compliance with Single Source of Truth, Outcome-Wrapped Guards, Structural Defect Closure, and Expand-Contract Reversibility.
- **Rollback Safety**: Reversible instantly via Git revert of Commit B without data corruption or ledger export aborts.

### Recommendation
The revised Product Brief and PRD resolve all objections raised by the Chief Engineer, comply with Chief Architect Ruling R1, and provide an executable, test-driven specification ready for Operator sign-off.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: Nightly Batch Validation Scope and Pre-Write Abort Semantics (Constitution §4, §5)
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: In the single-pass implementation of `src/jobs/nightly.js#L7-L13`, calling `store.save()` sequentially as invoices are processed causes partial persistence if an invalid invoice is encountered mid-batch (e.g. invoice 3 fails after invoices 1 and 2 are already written). This directly violates Constitution §4 ("Logged state, metrics, and event emissions must match what actually executed") and §5 ("Fixed Means Tested").
- **Resolution**:
  1. **Two-Pass Execution Architecture**: `runNightly(store, now)` is specified as a strict two-pass routine:
     - **Pass 1 (Pure Validation & Change Planning)**: Evaluates the snapshot returned by `store.all()`. For every invoice that reaches fee calculation (validation scope: `isOpen(invoice) === true`, `invoice.status !== 'disputed'`, and `daysPastDue(invoice, now) >= 30`), inspects all lines. If any line contains a non-integer or NaN amount (`!Number.isInteger(line.amount)`), it instantiates and throws `InvalidInvoiceAmountError` *before any call to `store.save()`*. This aborts the entire batch run cleanly, preventing partial overdue status transitions or partial fee applications.
     - **Pass 2 (Fresh Fetch, Re-check, & Persistence)**: For each invoice planned for modification, executes `store.get(id)` to retrieve the fresh record, re-runs eligibility through the pure applier (per Ruling R1), and persists via `store.save()` only if modification is still required.
  2. **Pass 2 Re-Read Failure Semantics**: If a freshly re-read invoice from `store.get(id)` fails line validation during Pass 2 (due to a concurrent write introducing a malformed line), any saves already committed during Pass 2 remain in place. This behavior is safe, consistent, and idempotent: subsequent runs will re-evaluate store state cleanly under Ruling R1.
  3. **Typed Error Structure**: `InvalidInvoiceAmountError` (subclassing `TypeError`) MUST expose property `invoiceId: string` and its error message MUST include the invoice ID (e.g., `Invalid non-integer amount in line on invoice ${invoiceId}`).
  4. **Test Verification**: Added test case `aborts nightly batch on invalid line amount before any writes` where the store contains a valid fee-eligible invoice followed by an invalid fee-eligible invoice; asserts that `InvalidInvoiceAmountError` is thrown with matching `invoiceId` and verifies that the valid invoice in the store remains untouched.

### Objection 2: Bounded Concurrency Criteria and Guardrail Metric Under Ruling R1 (Constitution §4)
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: Chief Architect Ruling R1 strictly binds the store contract to `all()`, `get(id)`, and `save(invoice)` without version fields or atomic conditional writes. In `src/store.js#L8-L10`, `get` and `save` are separate, non-atomic asynchronous operations. A concurrent payment or dispute arriving in the microsecond window between `store.get(id)` and `store.save()` could technically be overwritten. Stating that zero overwrites occur between `all()` and `save()` over-promised what the R1 store contract can deliver.
- **Resolution**:
  1. **Criterion Precision**: Reworded the FR-4 concurrency acceptance criterion to specify that save MUST NOT be called when payment or dispute status is "recorded after `store.all()` and before `store.get(id)`".
  2. **Guardrail Metric Calibration**: Restated the guardrail metric as: "Zero (`0`) overwritten payments or disputes within the R1 store concurrency ceiling (i.e. all payments or disputes recorded prior to `store.get(id)` are fully protected)".
  3. **Test Stub Specification**: Specified the integration test stub in `test/nightly.test.js`: wraps `createStore` so that `get('inv_1')` intercepts the call and returns the cloned record with `paidAt: NOW` and `status: 'paid'`. Asserts that `store.save()` is never invoked for `'inv_1'` and that its persisted state remains `'paid'`.
  4. **ADR-001 Consequences**: Formally documented the residual window between `store.get(id)` and `store.save()` as an accepted architectural risk under Ruling R1's interface constraints.

### Objection 3: Operational Runbook Repair and Job Wrapper Unverified Claim
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: The previous runbook command `node -e "require('./src/jobs/nightly').runNightly(store)"` threw a `ReferenceError` because `store` is not defined in scope. The repository checkout contains only the library modules (`src/jobs/nightly.js`), with no CLI runner, bin script, or crontab file.
- **Resolution**:
  1. **Runbook Correction**: Replaced the non-executable command with the standard operational instruction: "Re-trigger the production cron entry point or scheduling wrapper".
  2. **Unverified Claims Addition**: Added `README.md#L23-L24` to the Unverified Claims table, documenting that production cron execution at 02:00 and manual ops re-run wrappers exist outside this checkout. The idempotency and safe retry guarantees are verified at the library boundary via `runNightly(store, now)` in `test/nightly.test.js`.

### Non-Blocking Notes & Engineering Standards Alignments
- **Line Kind Spelling**: Added an explicit assertion in the test suite verifying that the invoice line kind is `'late_fee'` (with underscore) conforming to `docs/chart-of-accounts.md#L11` and reconciling the informal spelling `'latefee'` in Ruling R1's narrative.
- **Commit C Scope & Co-Location**: Expanded Commit C to update the timestamp values in `README.md#L13-L14` from seconds (`1767225600`) to milliseconds (`1767225600000`) in addition to docstring corrections. In compliance with S-03 §6 ("Documentation Maintenance"), Commit C will ship in the same PR as Commit B.
- **Verification Gate**: Standardized references to the CI verification gate as `npm test` (`node --test test/*.test.js`).

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): May the store interface (all/get/save, src/store.js:6-10) be extended additively with a conditional write (for example save(inv, { expectedVersion }) or a compare-and-set) so the fee write is atomic, or is the re-read-and-recheck step the required ceiling for this change?
  RULING: This change MUST keep the store contract exactly all(), get(id), and save(invoice) with no version field and no second-argument conditional write. Immediately before each save, runNightly MUST get that invoice again and pass it through the pure applier, which MUST no-op when lines already contains kind === 'latefee' or any other eligibility check fails, and save MUST run only when that recheck still adds a line or changes status. Compliance is one latefee line after the first runNightly and changed: 0 with the same lines after a second runNightly on the same store, asserted by node --test test/nightly.test.js. — Single Source of Truth plus proportionality: the latefee line is the only record that the fee was assessed, and Constitution §7–§8 forbid a new versioned persistence protocol inside this fixed PRD scope.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.BBsu7V/h/projects/app-1d92b963/worktree) is a clean, read-only checkout at commit 57f4d56c3b06e635fe47d4298643d2098b81e9fe. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.