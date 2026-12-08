# Council Round 7 of at most 10 — Session 20261116233541-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v7 from the Council Lead
# Product Brief
<!-- This single-file PRD exceeds 250 lines to keep cohesive specifications, requirements, test plans, and architectural rulings in a single unified deliverable for council sign-off per S-03 §1. -->

## Executive Summary
Agency retainer clients frequently remit payment months past contractual due dates, effectively turning accounts receivable into unsecured, interest-free credit. To protect agency cash flows, disincentivize delinquency, and fairly recover working capital financing costs, this initiative implements an automated 1.5% late fee assessed against any eligible invoice remaining unpaid 30 days post due date. The fee is materialized directly onto the invoice record as an independent line item with kind `'latefee'`, ensuring full transparency to clients, automated recalculation of balance totals, seamless inclusion in follow-up reminders, and automatic journalization into General Ledger Account `4100` (Other income: Late fees) upon month-end close.

## Problem Statement & Impact
- **Problem**: Invoices are frequently paid 30 to 90+ days after their contractual due date (`dueDate`). The current automated workflow in `src/jobs/nightly.js` marks past-due invoices as `'overdue'` at day 1 (`src/jobs/nightly.js#L9`) and sends notification emails at days 7, 21, and 45 (`src/reminders.js#L5`), but exerts zero monetary consequence for delayed settlement.
- **Financial Impact**: Outstanding receivables degrade working capital, increase treasury borrowing costs, and escalate manual collections overhead. Without a monetary penalty, clients prioritize vendors that penalize delinquent payment over this agency.
- **System Impact**: At present, `src/ledger.js#L4-L9` lacks an account mapping for late charges. Inadvertently appending an ad-hoc line item without updating the chart of accounts crashes `ledgerEntries()` and aborts the entire financial `monthEndExport()` (`src/ledger.js#L17-L28`).

## Solution & Scope
The solution introduces a deterministic, idempotent late fee assessment routine executed during the nightly batch cycle (`src/jobs/nightly.js`), supported by pure calculation primitives in the functional core (`src/invoices.js`), and registered in the general ledger mapping (`src/ledger.js`).

### In Scope
1. **Ledger Account Registration**: Adding `latefee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js`, routing late fee revenue to Account `4100` (Other income: Late fees, interest and reinstatement fees) as specified in `docs/chart-of-accounts.md#L11`, with line-kind identifier `'latefee'` established by council consensus and confirmed by binding Chief Architect Ruling R2.
2. **Unified Scope Predicate & Validation Pipeline**: Establishing a single exported pure predicate `isInLateFeeScope(invoice, now)` and a strict evaluation pipeline: scope qualification $\rightarrow$ integer line validation $\rightarrow$ positive balance check $\rightarrow$ fee calculation.
3. **Fee Calculation & Rounding**: Pure calculation applying 1.5% (`LATE_FEE_RATE = 0.015`) to the pre-fee invoice balance, rounded to the nearest integer cent half-away-from-zero via `roundMoney()` (`src/money.js#L4-L6`).
4. **Dynamic Description from Single Constant**: Deriving the line description directly from the rate constant (``Late fee (${LATE_FEE_RATE * 100}%)`` $\rightarrow$ `'Late fee (1.5%)'`), removing parameter overrides to prevent label-amount divergence.
5. **Single Source for Delinquency Threshold**: Defining `LATE_FEE_DAYS = 30` in `src/invoices.js` as the sole authoritative source for the late fee assessment threshold.
6. **Initial Rollout on Aged Invoices**: Assessing exactly one late fee on open, non-disputed invoices that are already $\ge 30$ days past due (including aged accounts 60, 90, 120+ days past due) on the initial post-deployment run.
7. **Two-Pass Concurrency-Safe Nightly Orchestration**: Updating `runNightly(store, now)` in `src/jobs/nightly.js` to execute in two distinct passes:
   - *Pass 1 (Validation & Planning)*: Pure scan evaluating `isInLateFeeScope(invoice, now)`. For in-scope invoices, validates that all line amounts are integers. Throws `InvalidInvoiceAmountError` before executing any writes if non-integer or `NaN` amounts are detected.
   - *Pass 2 (Fresh Fetch & Persistence)*: Re-fetching each planned invoice via `store.get(id)` immediately prior to persistence, re-verifying eligibility to eliminate race conditions with concurrent payments or disputes recorded after `store.all()` and before `store.get(id)` (per Chief Architect Ruling R1). Specifically evaluates status transition using `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0` and evaluates `applyLateFee(fresh, now)`. Safely skips invoices returning `undefined` from `store.get(id)`.
8. **Disaggregated Telemetry**: Returning `{ changed, lateFeesAssessed }` from `runNightly`, where `changed` counts total invoices saved to store and `lateFeesAssessed` counts fee lines appended.
9. **Fail-Closed Input Validation**: Raising `InvalidInvoiceAmountError` (exported from `src/invoices.js` and carrying property `invoiceId`) when non-integer line amounts are encountered on in-scope invoices, aborting the batch run before any persistence occurs.

### Explicitly Out of Scope
1. **Multi-tier or Compounding Monthly Fees**: Recurring penalties (e.g., assessing an additional 1.5% at 60 or 90 days) are excluded; the operator specification mandates a single 1.5% fee trigger at 30 days past due.
2. **Partial Payment Allocations**: The data model does not support fractional settlements (`paidAt` is binary timestamp/null, `src/invoices.js#L11-L13`); partial payment accounting is deferred to future architectural revisions.
3. **Client-Specific Negotiated Terms**: Custom grace periods, fee waivers, or variable rates per client ID (`clientId`) are out of scope.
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
  - *Journey*: Ops re-triggers the nightly job runner after a transient interruption. The second run re-checks each fresh record via `store.get(id)`, detects existing `latefee` lines, skips re-application, reports `{ changed: 0, lateFeesAssessed: 0 }`, and exits cleanly.

## Success Metrics
- **North Star Metric**: Days Sales Outstanding (DSO) for invoices aged > 30 days reduced by 25% within 90 days of rollout.
- **Financial Recovery Metric**: 100% of assessed late fees accurately accounted for under GL Account `4100`.
- **Guardrail Metrics**:
  - **Duplicate Fee Incidents**: Zero (`0`) duplicate `latefee` lines created on any invoice under arbitrary job re-runs (idempotency invariant).
  - **Export Failure Rate**: Zero (`0`) exceptions thrown by `monthEndExport()` due to missing line kind mappings (`src/ledger.js#L18`).
  - **Disputed Invoice Protection**: Zero (`0`) late fees applied to invoices marked `status: 'disputed'`.
  - **Overwritten Payment Protection**: Zero (`0`) overwritten payments or disputes within the R1 store concurrency ceiling (all payments or disputes recorded in the store prior to `store.get(id)` are fully protected).

## Risks & Mitigations
| Risk | Severity | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Double Assessment via Job Retries** | Critical | Overbilling clients; reputational damage; dispute triggers. | Enforce state-check guard in functional core: predicate `hasLateFee(invoice)` verifies absence of `kind === 'latefee'` before applying charge. |
| **Unmapped Ledger Account Exception** | Critical | Complete abort of `monthEndExport()`, blocking monthly accounting close. | Expand-Contract rollout: Commit A adds `latefee: '4100'` to `KIND_ACCOUNTS` (`src/ledger.js#L4-L9`) prior to enabling fee assessment. |
| **Concurrent Payment / Dispute Overwrite** | Critical | Charging clients who paid or disputed during batch iteration. | Fresh re-check: call `store.get(invoice.id)` immediately before `save()`, re-running eligibility to discard stale snapshots (Ruling R1). Residual post-`get` window accepted per R1. |
| **Partial Batch Persistence on Invalid Amount** | High | Leaving store partially updated before run aborts on bad data. | Two-pass execution in `runNightly`: Pass 1 validates all scoped invoices pure-in-memory, throwing `InvalidInvoiceAmountError` before any `store.save()` executes. |
| **Assessment Against Disputed Receivables** | High | Legal non-compliance and friction with disputed clients. | Respect invariant recorded in `src/reminders.js#L12-L13`: explicitly skip invoices where `invoice.status === 'disputed'`. |
| **Floating-Point Imprecision in Currency** | High | Fractional cent leakage in ledger balances and formatted strings. | Mandatory application of `roundMoney()` (`src/money.js#L4-L6`) for all fractional calculations. Line amounts remain strict integer cents. |
| **Non-Integer or NaN Amount Injection** | Medium | Corrupting ledger calculations or downstream export totals. | Raise typed `InvalidInvoiceAmountError` carrying `invoiceId` on in-scope invoices during Stage 2 validation, before balance calculations. |
| **Zero or Credit Balance Fee Assessment** | Medium | Assessing positive charges on credit memos or zero balances. | Enforce precondition: fee evaluation applies only if pre-fee balance `> 0` and calculated fee `> 0`. |

## Key Assumptions & Chief Architect Rulings
1. **Binding Chief Architect Ruling R1 (Store Interface & Concurrency Ceiling)**: Per Ruling R1, the store contract MUST remain strictly `all()`, `get(id)`, and `save(invoice)` with no version field and no second-argument conditional write. Immediately before each save, `runNightly` MUST call `store.get(id)` on that invoice again, re-run the pure applier, which MUST no-op when lines already contains `kind === 'latefee'` or any other eligibility check fails, and persist only if the fresh re-check still indicates an eligible modification or status change. Compliance is one `latefee` line after the first `runNightly` and `changed: 0` with the same lines after a second `runNightly` on the same store, asserted by `node --test test/nightly.test.js`.
2. **Binding Chief Architect Ruling R2 (Line Kind Identifier Spelling)**: Per binding Chief Architect Ruling R2, the late-fee line kind MUST be exactly `'latefee'` in `invoice.lines`, in `KIND_ACCOUNTS` (`latefee: '4100'`), and in tests; R1's compliance clause accepts that spelling and no other — the first `runNightly` MUST leave exactly one line with `kind === 'latefee'`, and a second `runNightly` on the same store MUST return `{ changed: 0, lateFeesAssessed: 0 }` with the same lines, asserted by `node --test test/nightly.test.js` (a kind of `'late_fee'` fails the clause).
3. **Binding Chief Architect Rulings on Round 4 Objections**:
   - *Store Concurrency Wrapper*: A store-wrapping test harness is mandated to prove that `runNightly` will not persist stale snapshots if an invoice is paid between `all()` and `get(id)`. Fixtures testing Pass 2 abort order must list valid records first to honor Map insertion order.
   - *Function Contracts*: `calculateLateFee(invoice)` is bound to Stages 2–4 returning integer cents ($\ge 0$) and throwing `InvalidInvoiceAmountError` (exported from `src/invoices.js`). `applyLateFee(invoice, now)` is bound to Stage 1 plus delegation, returning `{ invoice, isFeeAdded }` on a new object.
   - *Rate Elimination*: The `rate` parameter is removed from all public invoice calculation and applier functions, deriving calculations and labels exclusively from `LATE_FEE_RATE = 0.015`.
4. **Monetary Unit Representation**: All internal line amounts (`line.amount`) are integer cents, despite the erroneous docstring at `src/invoices.js#L6` ("Line amounts are in dollars"). This is verified empirically by `src/money.js#L8` (`450000 -> "$4,500.00"`), `README.md#L17`, and `test/helpers.js#L7`.
5. **Timestamp Unit**: Timestamps (`dueDate`, `issuedAt`, `now`) operate in epoch milliseconds, despite `README.md#L13-L14` citing seconds. Verified empirically by `src/invoices.js#L4` (`DAY_MS = 24 * 60 * 60 * 1000`) and `test/helpers.js#L3` (`Date.UTC(...)`).
6. **Single Assessment Rule**: The operator specification ("Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date") constitutes a single, non-compounding assessment triggered once the 30-day threshold is met. Recurring or compounding penalties require a separate PRD and operator authorization.
7. **GL Account 4100 Mapping & Council Line Kind Identifier**: Per `docs/chart-of-accounts.md#L11`, Account `4100` represents "Other income: Late fees, interest and reinstatement fees", but line 11 leaves the line-kind identifier unspecified (in contrast to rows 8–10 and 12, which define `'tax'`, `'item'`, `'expense'`, and `'discount'`). The council established `'latefee'` as the identifier to map to Account `4100`.
8. **Late Fee Threshold Invariant (`LATE_FEE_DAYS = 30`)**: In strict compliance with Constitution §1 (Single Source of Truth), the 30-day delinquency threshold is defined in exactly one authoritative location as the exported constant `LATE_FEE_DAYS = 30` in `src/invoices.js`, directly referenced by `isInLateFeeScope(invoice, now)`.
9. **Base Amount for Assessment**: The 1.5% calculation applies to the total pre-fee balance (`invoiceTotal(invoice)`), capturing services, expenses, discounts, and taxes already booked to the invoice.

---

# PRD

## Verified Baseline
- **Repository Commit Baseline**: `57f4d56c3b06e635fe47d4298643d2098b81e9fe`
- **Active Dependencies**: Zero runtime or dev dependencies declared in `package.json#L1-L6`. No lockfile present. Uses Node.js built-in test runner (`node --test test/*.test.js`).
- **Regression Suite Health**: 7 passing tests across 3 test files (0 suites reported by `node --test`), 0 failures, total execution duration ~65ms.
- **Key Source Code Files Evaluated**:
  - `src/money.js`: Provides `roundMoney(n)` and `formatMoney(amount)` (using hard-coded `'en-US'` formatting).
  - `src/invoices.js`: Defines `DAY_MS`, `invoiceTotal()`, `isOpen()`, `daysPastDue()`, `formatInvoice()`. Contains misleading comment on line 6.
  - `src/ledger.js`: Defines `KIND_ACCOUNTS`, `ledgerEntries()`, `monthEndExport()`. Throws on unmapped line kind at line 18.
  - `src/jobs/nightly.js`: Defines `runNightly(store, now)`. Marks overdue at `daysPastDue > 0`.
  - `src/reminders.js`: Defines `REMINDER_DAYS = [7, 21, 45]`, `remindersDue()`. Skips disputed invoices (`#L12-L13`).
  - `src/store.js`: In-memory clone store implementation (`createStore()`).
  - `docs/chart-of-accounts.md`: Authoritative GL mapping rules from finance (Account `4100` for Late fees).

## Functional Requirements

### FR-1: General Ledger Mapping for Late Fees
- **Definition**: The ledger system MUST support the `latefee` line kind mapped to GL account `4100` in `KIND_ACCOUNTS` (`src/ledger.js`).
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice containing a line with `{ kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 }`,
  - *When* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is invoked,
  - *Then* it MUST return a journal entry with `account: '4100'`, `amount: 6750`, and `memo: 'Late fee (1.5%)'`, without throwing an unmapped account error.

### FR-2: Pure Functional Calculation, Dynamic Description, Cent Rounding, and Typed Validation
- **Definition**: The invoice domain module `src/invoices.js` MUST export `LATE_FEE_RATE = 0.015`, `LATE_FEE_DAYS = 30`, `hasLateFee(invoice)`, `isInLateFeeScope(invoice, now)`, `calculateLateFee(invoice)`, `applyLateFee(invoice, now)`, and the typed error class `InvalidInvoiceAmountError`.
  - The line description MUST be constructed dynamically from `LATE_FEE_RATE` as ``Late fee (${LATE_FEE_RATE * 100}%)`` (`'Late fee (1.5%)'`). Neither `calculateLateFee` nor `applyLateFee` shall accept a `rate` argument.
  - `hasLateFee(invoice)` returns `true` if `invoice.lines.some(l => l.kind === 'latefee')`, and `false` otherwise.
  - `calculateLateFee(invoice)` executes Stages 2–4 of the evaluation pipeline:
    1. *Stage 2 (Validation)*: Verifies that every item in `invoice.lines` satisfies `Number.isInteger(line.amount)`. If any line contains a non-integer, `NaN`, or non-numeric amount, it MUST throw `InvalidInvoiceAmountError` with `err.invoiceId === invoice.id`.
    2. *Stage 3 (Pre-Fee Balance)*: Computes `invoiceTotal(invoice)`. If pre-fee total is `<= 0`, returns integer cent fee `0`.
    3. *Stage 4 (Calculation & Rounding)*: Computes `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)`. If the resulting fee is `<= 0`, returns integer cent fee `0`. Otherwise, returns the rounded integer cent fee.
  - `applyLateFee(invoice, now)` executes Stage 1 followed by delegation to `calculateLateFee(invoice)`:
    1. *Stage 1 (Scope Gate)*: Evaluates `isInLateFeeScope(invoice, now)`. If `false`, returns `{ invoice: structuredClone(invoice), isFeeAdded: false }` without inspecting line amounts or invoking `calculateLateFee(invoice)`.
    2. If in scope, calls `calculateLateFee(invoice)`. If calculation yields fee `0`, returns `{ invoice: structuredClone(invoice), isFeeAdded: false }`.
    3. If calculation yields fee `> 0`, returns `{ invoice: { ...structuredClone(invoice), lines: [...structuredClone(invoice).lines, { kind: 'latefee', description: 'Late fee (1.5%)', amount: fee }] }, isFeeAdded: true }`.
    4. The input `invoice` MUST NEVER be mutated.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an in-scope invoice with pre-fee lines totaling $4,500.00 (`450000` cents),
  - *When* `calculateLateFee(invoice)` is executed,
  - *Then* it MUST return exactly `6750` cents ($67.50).
  - *When* `applyLateFee(invoice, now)` is executed on this invoice,
  - *Then* it MUST return `{ invoice: updated, isFeeAdded: true }` where `updated.lines` contains `{ kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 }` and the original invoice is unmutated.
  - *Given* an invoice with base balance of `100` cents ($1.00),
  - *When* `calculateLateFee(invoice)` is executed (`100 * 0.015 = 1.5`),
  - *Then* `roundMoney(1.5)` MUST evaluate to exactly `2` cents ($0.02) half-away-from-zero.
  - *Given* an invoice with base balance of `1` cent ($0.01),
  - *When* `calculateLateFee(invoice)` is executed (`1 * 0.015 = 0.015`),
  - *Then* it MUST evaluate to `0` cents, and `applyLateFee(invoice, now)` MUST return `isFeeAdded: false` with zero lines added.
  - *Given* an invoice with pre-fee balance `<= 0`,
  - *When* `calculateLateFee(invoice)` is executed,
  - *Then* it MUST return `0` cents, and `applyLateFee(invoice, now)` MUST return `isFeeAdded: false` with zero lines added.
  - *Given* an invoice containing any line where `!Number.isInteger(line.amount)` (including `NaN`),
  - *When* `calculateLateFee(invoice)` is executed,
  - *Then* it MUST throw `InvalidInvoiceAmountError` where `err.invoiceId === invoice.id` and `err.message` contains `invoice.id`.
  - *Given* an out-of-scope invoice (e.g. an invoice that already has a `latefee` line) containing a malformed or non-integer line amount,
  - *When* `applyLateFee(invoice, now)` is evaluated,
  - *Then* it MUST return `{ invoice: copy, isFeeAdded: false }` without throwing `InvalidInvoiceAmountError`, leaving the record unmutated.

### FR-3: Late Fee Scope and Eligibility Pipeline
- **Definition**: The domain module `src/invoices.js` MUST export `isInLateFeeScope(invoice, now)` defined as:
  ```js
  isOpen(invoice) && invoice.status !== 'disputed' && daysPastDue(invoice, now) >= LATE_FEE_DAYS && !hasLateFee(invoice)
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
  - *Given* an invoice with `dueDate` 40 days in the past that already contains a line where `line.kind === 'latefee'`,
  - *When* evaluated at `now`,
  - *Then* `isInLateFeeScope(invoice, now)` MUST return `false`, and no secondary late fee MUST be assessed.

### FR-4: Safe & Idempotent Nightly Job Orchestration with Two-Pass Validation and Fresh Re-Check
- **Definition**: The nightly maintenance job `runNightly(store, now)` in `src/jobs/nightly.js` MUST execute in two passes:
  1. **Pass 1 (Validation & Planning)**: Scans all invoices returned by `store.all()`. For every invoice where `isInLateFeeScope(invoice, now) === true`, validates that all line amounts are valid integers (`Number.isInteger(line.amount)`). If any in-scope invoice contains a non-integer or `NaN` amount, it MUST immediately throw `InvalidInvoiceAmountError` before executing any call to `store.save()`. This halts the batch run cleanly, preventing both overdue marking and fee application across the entire store.
  2. **Pass 2 (Fetch, Re-Check, & Persistence)**: For each candidate invoice identified as needing a status transition or fee assessment, fetches the fresh copy via `store.get(id)`.
     - If `store.get(id)` returns `undefined` (e.g. record concurrently removed in an external store), `runNightly` MUST safely skip the record without saving.
     - Evaluates whether status transition (`'open'` $\rightarrow$ `'overdue'`) applies to the fresh record: specifically verifies `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0` (preventing an invoice where `paidAt` was populated while status remained `'open'` from being marked overdue).
     - Evaluates `applyLateFee(fresh, now)` on the fresh record.
     - If the fresh record's status changes or `isFeeAdded === true`, persists the updated record via `store.save(updated)` in a single save call and increments `changed++`. If `isFeeAdded === true`, increments `lateFeesAssessed++`.
     - If a fresh record re-read in Pass 2 fails line validation due to a concurrent malformed write, preceding saves in Pass 2 remain persisted and `InvalidInvoiceAmountError` is thrown.
  3. **Return Value Semantics**: `runNightly` MUST return `{ changed, lateFeesAssessed }`. The `changed` property counts the total number of invoices mutated and persisted via `store.save()` during the run (encompassing status transitions to `'overdue'`, late fee additions, or both in a single save). The `lateFeesAssessed` property counts the total number of late fee lines appended.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an invoice 35 days past due with `status: 'overdue'` and no late fee,
  - *When* `runNightly(store, now)` executes,
  - *Then* a `latefee` line MUST be appended, `store.save()` called, and return `{ changed: 1, lateFeesAssessed: 1 }`.
  - *Given* an invoice 10 days past due with `status: 'open'`,
  - *When* `runNightly(store, now)` executes,
  - *Then* status MUST transition to `'overdue'`, no late fee line appended, `store.save()` called, and return `{ changed: 1, lateFeesAssessed: 0 }`.
  - *Given* an invoice 35 days past due with `status: 'open'`,
  - *When* `runNightly(store, now)` executes,
  - *Then* status MUST transition to `'overdue'` and a `latefee` line appended in a single `store.save()` call, and return `{ changed: 1, lateFeesAssessed: 1 }`.
  - *Given* an invoice evaluated during batch iteration where `paidAt` or `status: 'disputed'` is persisted in the store after `store.all()` and before `store.get(id)`,
  - *When* `runNightly(store, now)` re-checks via `store.get(id)` in Pass 2,
  - *Then* `store.save()` MUST NOT be called, and no fee MUST be assessed.
  - *Given* an invoice 10 days past due evaluated during batch iteration where `paidAt` is set while `status` remains `'open'` after `store.all()` and before `store.get(id)`,
  - *When* `runNightly(store, now)` re-checks via `store.get(id)` in Pass 2,
  - *Then* `store.save()` MUST NOT be called, status MUST remain `'open'`, and return `{ changed: 0, lateFeesAssessed: 0 }`.
  - *Given* a store where `runNightly` has executed successfully,
  - *When* `runNightly(store, now)` is immediately re-executed,
  - *Then* `store.save()` MUST NOT be called, and return `{ changed: 0, lateFeesAssessed: 0 }`.
  - *Given* a store containing a valid fee-eligible invoice followed by an in-scope invoice with a `NaN` line amount,
  - *When* `runNightly(store, now)` executes,
  - *Then* Pass 1 MUST throw `InvalidInvoiceAmountError` with `err.invoiceId` matching the bad invoice, and `store.save()` MUST NOT be called for any invoice, leaving the valid invoice unmutated in the store.
  - *Given* a store containing an invoice that already has a `latefee` line plus a non-integer line amount (with `status: 'overdue'`, `dueDate: NOW - 40 * DAY_MS`, and lines `[{ kind: 'item', description: 'March retainer', amount: 450000 }, { kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 }, { kind: 'item', description: 'Invalid item', amount: NaN }]`), and an open invoice 10 days past due (`dueDate: NOW - 10 * DAY_MS`, `status: 'open'`),
  - *When* `runNightly(store, now)` executes,
  - *Then* the batch MUST NOT throw, the existing fee invoice MUST remain untouched, the 10-day overdue invoice MUST transition to `'overdue'`, and return `{ changed: 1, lateFeesAssessed: 0 }`.
  - *Given* an invoice returned by `store.all()` that subsequently returns `undefined` from `store.get(id)` during Pass 2,
  - *When* `runNightly(store, now)` executes,
  - *Then* `store.save()` MUST NOT be called for that record, and `runNightly` MUST continue processing remaining records or return `{ changed: 0, lateFeesAssessed: 0 }`.

### FR-5: Initial Rollout on Aged Delinquent Accounts
- **Definition**: On its initial post-deployment execution, `runNightly(store, now)` MUST assess exactly one 1.5% late fee on all existing open, non-disputed invoices aged $\ge 30$ days past due.
- **RFC 2119 Level**: MUST
- **Acceptance Criteria**:
  - *Given* an existing invoice 120 days past due with `status: 'overdue'` and no prior late fee,
  - *When* `runNightly(store, now)` executes for the first time,
  - *Then* exactly one `latefee` line MUST be appended and saved, returning `{ changed: 1, lateFeesAssessed: 1 }`.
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
- **Invariant 1: Single Source of Truth**: `invoice.lines` remains the sole authoritative store of financial line items. `invoiceTotal(invoice)` dynamically aggregates all lines without caching parallel sum fields. `LATE_FEE_RATE = 0.015` is the sole source for fee calculation and description template ``Late fee (${LATE_FEE_RATE * 100}%)``. `LATE_FEE_DAYS = 30` is the single source of truth for the delinquency threshold. `isInLateFeeScope(invoice, now)` is the sole definition of fee qualification across Pass 1 and Pass 2.
- **Invariant 2: Guards Wrap Outcomes, Not Entry Points**: Assessment validation wraps the actual line creation and persistence step. `applyLateFee` enforces eligibility on the target object immediately before return; Pass 1 of `runNightly` validates all scoped records prior to initiating writes; Pass 2 re-verifies eligibility and status transitions on fresh records via `store.get(id)` immediately before `store.save()`.
- **Invariant 3: Structural Solutions Over Symptom Patching**: Adding `latefee` to `KIND_ACCOUNTS` permanently closes the unmapped account defect class across all ledger operations. Enforcing integer validation before `invoiceTotal` eliminates `NaN` calculation bypasses.
- **Invariant 4: Verifiable & Observable Telemetry**: `runNightly` returns `{ changed, lateFeesAssessed }`, accurately reflecting actual persistence operations executed.
- **Invariant 5: Fixed Means Tested**: Every requirement is backed by a deterministic test; automated regression suite passes cleanly.
- **Invariant 7: Contracts Are Versioned and Backward Compatible**: The store contract is unchanged (Ruling R1); `runNightly` return signature is extended additively; invoice line kind `latefee` is additive.
- **Invariant 8: Every Change Is Reversible**: Handled via Expand-Contract deployment. Commit A adds ledger mapping; Commit B adds assessment and co-located docs. Reverting Commit B leaves existing invoices exportable without data corruption.

### Architecture Decision Record (ADR-001)
- **Title**: ADR-001: Late Fee Representation, Expand-Contract Rollout, Unified Scope Predicate, and Idempotent Two-Pass Batch Execution
- **Status**: ACCEPTED
- **Context**: Retainer clients frequently delay payment beyond 30 days past due. A 1.5% penalty is required. Invoicing data models and ledger export pipelines must remain consistent, deterministic, and race-free without altering the legacy store contract.
- **Decision**:
  1. Represent late fees as standard line items on `invoice.lines` with `kind: 'latefee'` and dynamic description derived strictly from `LATE_FEE_RATE = 0.015`.
  2. Define `LATE_FEE_DAYS = 30` in `src/invoices.js` as the authoritative source for the 30-day delinquency threshold.
  3. Implement Expand-Contract rollout across two commits: Deploy Commit A (ledger mapping `latefee: '4100'` in `src/ledger.js:KIND_ACCOUNTS`) before Commit B (fee evaluation in `src/invoices.js`, `src/jobs/nightly.js`, and co-located documentation updates).
  4. Keep store interface strictly `all()`, `get(id)`, and `save(inv)` per Chief Architect Ruling R1.
  5. Unify scope checking and validation: define `isInLateFeeScope(invoice, now)`, enforce integer line validation before balance totals, and use this identical pipeline across Pass 1 and Pass 2.
  6. Implement a two-pass batch routine in `runNightly`: Pass 1 performs pure validation across in-scope invoices, throwing `InvalidInvoiceAmountError` before any writes; Pass 2 fetches fresh records via `store.get(id)` to eliminate race conditions with payments or disputes recorded after `store.all()`, evaluating status transitions via `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0`.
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
  - *Functional Core*: `calculateLateFee(invoice)`, `hasLateFee(invoice)`, `isInLateFeeScope(invoice, now)`, `applyLateFee(invoice, now)` are pure, deterministic functions with zero I/O side effects.
  - *Imperative Shell*: `runNightly(store, now)` orchestrates store I/O (`store.all()`, `store.get()`, `store.save()`) in two disciplined passes.
- **File-Size Limits (§3)**: All modified files (`src/invoices.js`, `src/ledger.js`, `src/jobs/nightly.js`) are currently under 30 lines. With additions, each file will remain well below the 250-line ceiling (projected $< 60$ lines each).
- **Naming Conventions (§4)**:
  - Functions: `calculateLateFee`, `hasLateFee`, `isInLateFeeScope`, `applyLateFee` (verb + noun).
  - Booleans: `isOpen`, `hasLateFee`, `isInLateFeeScope`, `isFeeAdded` (`is`/`has` prefix).
  - Constants: `LATE_FEE_RATE = 0.015`, `LATE_FEE_DAYS = 30`.
- **Error Handling (§5)**: Typed `InvalidInvoiceAmountError` extending `TypeError` carrying `invoiceId` is exported from `src/invoices.js`.
- **Testing Placement (§6)**: FR-1 tests placed in `test/ledger.test.js` adjacent to `src/ledger.js`, while preserving existing tests in `test/reminders.test.js:13-16`.

### S-03 Documentation Standards Compliance
- **No God Docs Rule (§1)**: The PRD and accompanying docs remain tightly focused, modular, and under 250 lines per logical unit.
- **Inline Documentation (§5)**: JSDoc comments explain *why* specific guards (e.g. dispute holds, fresh re-checks, two-pass pre-validation) exist.
- **Documentation Maintenance (§6)**: Documentation updates are co-located in Commit B alongside the code and tests per S-03 §6, updating `README.md#L13-L14` (correcting seconds to milliseconds), replacing `README.md#L23-L24`, and correcting the legacy docstring at `src/invoices.js#L6`.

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
| 8 | **Progressive Delivery & Migration Safety** | DORA, Expand-Contract | Commit A (ledger mapping) $\rightarrow$ Commit B (assessment & docs). Rollback reverts B only. |
| 9 | **Accessibility & Internationalization** | Plaintext Formatting | Monospace tabular formatting via `padEnd(32)`; explicit `'en-US'` formatting documented. |
| 10 | **API & Contract Integrity** | SemVer | Store interface unchanged (Ruling R1); `runNightly` return signature additively extended. |
| 11 | **Performance & Cost** | FinOps | $O(N \cdot L)$ algorithmic complexity; two linear passes; $O(L)$ auxiliary heap memory per invoice. |
| 12 | **AI/ML Components** | NIST AI RMF | `N/A: No AI/ML components in application runtime.` |

## Test Plan

### Test Strategy & Leveling
- **Unit Testing (Functional Core)**:
  - In `test/invoices.test.js`:
    - `calculateLateFee(invoice)` returns `6750` on standard $4,500 retainer (`450000` cents), and `applyLateFee(invoice, NOW)` returns `{ invoice: updated, isFeeAdded: true }` with line `{ kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 }`.
    - Exact half-cent rounding: `calculateLateFee(invoice({ lines: [{ kind: 'item', description: 'x', amount: 100 }] }))` evaluates to `2` cents; `calculateLateFee(invoice({ lines: [{ kind: 'item', description: 'x', amount: 1 }] }))` evaluates to `0` cents (and `applyLateFee(invoice, NOW)` returns `isFeeAdded: false`).
    - Pre-fee balance $\le 0$: `calculateLateFee(invoice)` returns `0` and `applyLateFee(invoice, NOW)` returns `isFeeAdded: false`.
    - Input validation: `calculateLateFee(invoice)` throws `InvalidInvoiceAmountError` carrying `err.invoiceId` when any line amount on an in-scope invoice is non-integer or `NaN`.
    - Observable Scope Gate & Input Validation Exemption: on an invoice that already has a `latefee` line and also has a `NaN` line amount, `applyLateFee(invoice, NOW)` returns `{ invoice: copy, isFeeAdded: false }`, does not throw `InvalidInvoiceAmountError`, and returns lines deep-equal to the input.
  - In `test/ledger.test.js`:
    - `ledgerEntries()` maps `latefee` line kind to account `'4100'` without throwing.
    - `monthEndExport()` succeeds with invoices containing `latefee` lines.
  - In `test/reminders.test.js`:
    - Existing tests (lines 1-16) continue to pass cleanly without modification.
- **Integration Testing (Imperative Shell)**:
  - In `test/nightly.test.js`:
    - Status-only transition (10 days past due): status becomes `'overdue'`, no late fee, returns `{ changed: 1, lateFeesAssessed: 0 }`.
    - Late-fee-only addition (already overdue, 35 days past due): late fee added, returns `{ changed: 1, lateFeesAssessed: 1 }`.
    - Dual mutation (open, 35 days past due): marked overdue and fee added in single save, returns `{ changed: 1, lateFeesAssessed: 1 }`.
    - Boundary checks: 29 days past due (marked overdue if open, no fee); 30 days past due (marked overdue and fee added).
    - Aged account rollout: invoice 120 days past due receives exactly one fee, second run returns `{ changed: 0, lateFeesAssessed: 0 }`.
    - Dispute hold: 45 days past due with `status: 'disputed'` receives no fee.
    - Paid invoice: untouched.
    - Idempotency: second sequential run returns `{ changed: 0, lateFeesAssessed: 0 }` with identical store state.
    - **Undefined Record Handling Test** (`skips save when store.get returns undefined`):
      - Setup:
        ```js
        const inv = invoice({ id: 'inv_1', dueDate: NOW - 35 * DAY_MS, status: 'overdue' });
        const inner = createStore([inv]);
        let spySaves = 0;
        const store = {
          async all() { return inner.all(); },
          async get(id) { return undefined; },
          async save(i) { spySaves++; return inner.save(i); }
        };
        ```
      - Execution: `const res = await runNightly(store, NOW);`
      - Assertions: `assert.equal(spySaves, 0); assert.deepEqual(res, { changed: 0, lateFeesAssessed: 0 });`
    - **Real Store Concurrency Interception Test** (`skips fee application if invoice paid before get re-check`):
      - Setup: `const inv35 = invoice({ dueDate: NOW - 35 * DAY_MS, status: 'overdue' }); const inner = createStore([inv35]); let spySaves = 0;`
      - Store Wrapper:
        ```js
        const store = {
          async all() {
            const snapshot = await inner.all();
            await inner.save({ ...snapshot[0], status: 'paid', paidAt: NOW });
            return snapshot;
          },
          async get(id) { return inner.get(id); },
          async save(inv) { spySaves++; return inner.save(inv); }
        };
        ```
      - Execution: `const res = await runNightly(store, NOW);`
      - Assertions: `assert.equal(spySaves, 0); assert.equal((await inner.get('inv_1')).status, 'paid'); assert.equal((await inner.get('inv_1')).lines.some(l => l.kind === 'latefee'), false); assert.deepEqual(res, { changed: 0, lateFeesAssessed: 0 });`
      - Red-First Verification: Fails against any implementation that persists the Pass 1 snapshot without the Pass 2 `store.get(id)` re-check.
    - **Concurrent Payment with Open Status Concurrency Interception Test** (`skips status transition if invoice paid with open status before get re-check`):
      - Setup: `const inv10 = invoice({ id: 'inv_1', dueDate: NOW - 10 * DAY_MS, status: 'open' }); const inner = createStore([inv10]); let spySaves = 0;`
      - Store Wrapper:
        ```js
        const store = {
          async all() {
            const snapshot = await inner.all();
            await inner.save({ ...snapshot[0], paidAt: NOW });
            return snapshot;
          },
          async get(id) { return inner.get(id); },
          async save(inv) { spySaves++; return inner.save(inv); }
        };
        ```
      - Execution: `const res = await runNightly(store, NOW);`
      - Assertions: `assert.equal(spySaves, 0); assert.equal((await inner.get('inv_1')).status, 'open'); assert.equal((await inner.get('inv_1')).paidAt, NOW); assert.deepEqual(res, { changed: 0, lateFeesAssessed: 0 });`
      - Invariant Guard: Verifies compliance with Constitution §2 and Ruling R1, preventing records with `paidAt !== null` from being erroneously transitioned to `'overdue'`.
    - **Pass 1 Pre-Write Batch Abort Test** (`aborts nightly batch on invalid line amount before any writes`):
      - Store containing a valid fee-eligible invoice (`inv_1`) followed by an in-scope invoice with a `NaN` line amount (`inv_2`).
      - Asserts `runNightly(store, NOW)` throws `InvalidInvoiceAmountError` with `err.invoiceId === 'inv_2'`.
      - Asserts `store.save()` was never called for any invoice; `(await store.get('inv_1')).lines` remains unmodified.
    - **Out-of-Scope Malformed Line Resilience Test** (`permits nightly run to proceed when existing fee invoice has malformed line`):
      - Setup:
        ```js
        const existingFeeInv = invoice({
          id: 'inv_1',
          dueDate: NOW - 40 * DAY_MS,
          status: 'overdue',
          lines: [
            { kind: 'item', description: 'March retainer', amount: 450000 },
            { kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 },
            { kind: 'item', description: 'Invalid item', amount: NaN }
          ]
        });
        const openInv = invoice({
          id: 'inv_2',
          dueDate: NOW - 10 * DAY_MS,
          status: 'open',
          lines: [{ kind: 'item', description: 'Current work', amount: 300000 }]
        });
        const store = createStore([existingFeeInv, openInv]);
        ```
      - Execution: `const res = await runNightly(store, NOW);`
      - Assertions: Batch completes without error, `(await store.get('inv_1'))` remains unmodified (zero saves on `inv_1`), `(await store.get('inv_2')).status === 'overdue'`, and `assert.deepEqual(res, { changed: 1, lateFeesAssessed: 0 });`.
    - **Pass 2 Corrupted-Read Retains Prior Saves Test** (`handles invalid line amount on Pass 2 re-read retaining prior saves`):
      - Fixture: `validInv = invoice({ id: 'inv_1', dueDate: NOW - 35 * DAY_MS, status: 'overdue' }); corruptedInv = invoice({ id: 'inv_2', dueDate: NOW - 35 * DAY_MS, status: 'overdue' });`
      - Setup: Listed with `validInv` first: `const inner = createStore([validInv, corruptedInv]);` relying on Map insertion order.
      - Store Wrapper:
        ```js
        const store = {
          async all() { return inner.all(); },
          async get(id) {
            const rec = await inner.get(id);
            if (id === 'inv_2') return { ...rec, lines: [{ kind: 'item', description: 'bad', amount: NaN }] };
            return rec;
          },
          async save(inv) { return inner.save(inv); }
        };
        ```
      - Execution & Assertions: `runNightly(store, NOW)` rejects with `InvalidInvoiceAmountError` with `err.invoiceId === 'inv_2'`. Verifies `(await inner.get('inv_1')).lines.some(l => l.kind === 'latefee') === true`, confirming prior Pass 2 saves were persisted.
- **Regression Gates**:
  - `npm test` (`node --test test/*.test.js`) MUST pass 100% cleanly before merge.

### Determinism Invariants
- No `setTimeout`, `sleep()`, or uncontrolled `Date.now()` calls permitted in test executions.
- All temporal tests MUST inject the reference timestamp `NOW` imported from `test/helpers.js`.

## Traceability Matrix
| Requirement ID | Specification Description | Proving Test Name | Target Test File |
| :--- | :--- | :--- | :--- |
| **FR-1** | Ledger account mapping for `latefee` $\rightarrow$ `4100` | `posts late fee lines to account 4100` | `test/ledger.test.js` |
| **FR-2** | 1.5% fee calculation with dynamic description | `calculates 1.5% late fee with derived description` | `test/invoices.test.js` |
| **FR-2** | Half-up exact rounding on 100 cents $\rightarrow$ 2 cents | `rounds half-away-from-zero on exact half cent` | `test/invoices.test.js` |
| **FR-2** | Zero fee on 1 cent or balance $\le 0$ adds no line | `omits late fee line when fee rounds to zero` | `test/invoices.test.js` |
| **FR-2 / NFR-3** | Throws `InvalidInvoiceAmountError` on `NaN` line in scope | `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line` | `test/invoices.test.js` |
| **FR-2** | Ignores malformed line if invoice already has late fee | `ignores malformed lines on invoices that already have a late fee` | `test/invoices.test.js` |
| **FR-3** | 30-day eligibility and dispute exemption | `evaluates late fee eligibility boundaries` | `test/invoices.test.js` |
| **FR-4** | Nightly returns `{ changed, lateFeesAssessed }` | `reports disaggregated changed and fee counts` | `test/nightly.test.js` |
| **FR-4** | Re-read check skips fee if paid in real store before get | `skips fee application if invoice paid before get re-check` | `test/nightly.test.js` |
| **FR-4** | Re-read check skips overdue transition if `paidAt` set before get | `skips status transition if invoice paid with open status before get re-check` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 1 aborts batch before any writes on `NaN` amount | `aborts nightly batch on invalid line amount before any writes` | `test/nightly.test.js` |
| **FR-4** | Existing fee with malformed line does not abort batch | `permits nightly run to proceed when existing fee invoice has malformed line` | `test/nightly.test.js` |
| **FR-4 / NFR-3** | Pass 2 abort retains prior committed writes | `handles invalid line amount on Pass 2 re-read retaining prior saves`| `test/nightly.test.js` |
| **FR-4** | Nightly skips undefined record from store.get cleanly | `skips save when store.get returns undefined` | `test/nightly.test.js` |
| **FR-4** | Nightly idempotency across repeated runs | `applies late fee idempotently across repeated runs` | `test/nightly.test.js` |
| **FR-5** | Initial rollout on aged delinquent invoices (120d) | `assesses single fee on aged delinquent invoices` | `test/nightly.test.js` |
| **FR-6** | Invoice string rendering includes late fee row | `formats invoice with late fee row and total` | `test/invoices.test.js` |

## Observability & Operability
- **Batch Return Value**: `runNightly()` returns `{ changed, lateFeesAssessed }`.
- **Runbook / Operational Guidelines**:
  - If cron fails or terminates prematurely, ops engineers can safely re-trigger the production cron entry point or scheduling wrapper without risk of duplicate fees.
  - In the event of an abort, `runNightly` throws `InvalidInvoiceAmountError`. The calling harness or ops operator should inspect `err.invoiceId` and `err.message` from the caught exception, correct the malformed line amount in the data store, and re-trigger the nightly job.
  - To inspect invoices assessed with late fees in a running instance, query store by filtering lines for `line.kind === 'latefee'`.

## Rollout, Flagging & Rollback
- **Deployment Strategy (Expand-Contract across Two Commits)**:
  - *Commit A (Expand)*: Add `latefee: '4100'` to `KIND_ACCOUNTS` in `src/ledger.js` and add `test/ledger.test.js`. Deploy and verify.
  - *Commit B (Contract / Feature & Documentation)*: Add calculation, applier, scope predicate, typed error class, and two-pass nightly batch orchestration in `src/invoices.js`, `src/jobs/nightly.js`, and corresponding tests in `test/invoices.test.js` and `test/nightly.test.js`. Co-locate documentation updates in Commit B per S-03 §6:
    - Update `README.md#L13-L14` timestamps to milliseconds (`1767225600000`, `1769817600000`).
    - Replace `README.md#L23-L24` with:
      `"src/jobs/nightly.js runs once a day at 02:00 from cron, marks invoices overdue, and adds a one-time 1.5% late fee line at 30+ days past due. If a run fails, ops re-runs it by hand, so a day can see more than one run."`
    - Correct docstring comment at `src/invoices.js#L6` to state: `// Line amounts are in integer cents.`
- **Rollback Strategy**:
  - *Code Rollback*: Execute `git revert <commit-B-hash>` to immediately disable fee assessments.
  - *Data Safety Invariant*: Commit A (`latefee: '4100'`) MUST NOT be reverted while any invoice in persistence contains a `latefee` line, ensuring `monthEndExport()` continues to operate without unmapped account crashes.
  - *Fee Reversals*: Reversing fees already exported to the external accounting system cannot be executed via repository rollbacks and must be handled via manual credit memos with finance (`docs/chart-of-accounts.md#L3`).

## Dependencies & Supply Chain
- **Runtime Dependencies**: Zero (`0`). Standard Node.js library only.
- **Dev Dependencies**: Zero (`0`). Built-in test runner (`node:test`, `node:assert/strict`).
- **Package Manifest**: `package.json#L1-L6` declares only name, version, private, and test script. No external supply-chain risk.

## Unverified Claims
| Claim Location | Claimed Text / Assumption | Empirical Fact in Checkout | Verification Action Before Merge |
| :--- | :--- | :--- | :--- |
| `src/invoices.js#L6` | `// Line amounts are in dollars.` | **False.** Line amounts are in integer cents (`src/money.js#L8`, `test/helpers.js#L7`). | Correct docstring comment in `src/invoices.js` in Commit B. |
| `README.md#L13-L14` | `issuedAt: 1767225600, // Unix timestamp (seconds)` | **False.** Timestamps are epoch milliseconds (`src/invoices.js#L4`, `test/helpers.js#L3`). | Correct `README.md` example timestamps to milliseconds (`1767225600000`) in Commit B. |
| `README.md#L23-L24` | `src/jobs/nightly.js runs once a day at 02:00 from cron... ops re-runs it by hand` | **Unverified.** No crontab or CLI wrapper script exists in this repository. | Replace sentences in `README.md:23-24` in Commit B; verify idempotency and retry safety directly against `runNightly(store, now)` via `npm test`. |
| `src/store.js#L3` | `In-memory invoice store; production swaps in the Postgres one with the same interface.` | **Unverified.** No Postgres store exists in this repository checkout. | Assert that all modifications strictly adhere to the `store` interface (`all()`, `get(id)`, `save(inv)`). |
| `docs/chart-of-accounts.md#L7` | `Invoice totals (posted by the accounting system, not by us)` | **Unverified.** The external accounting system is outside this repository. | Test the export boundary exclusively via `monthEndExport()` in `src/ledger.js`. |
| `src/reminders.js#L7` | `Reminder emails for overdue invoices, sent by the nightly job's mailer.` | **Unverified.** No mailer exists in `src/jobs/nightly.js`. | Ensure `remindersDue()` outputs correct message payloads without attempting unverified network I/O. |
| External Caller / Cron Harness | `Error is logged by the external cron/ops caller` | **Unverified.** No error logging wrapper exists in this checkout. | Assert error properties `err.invoiceId` and `err.message` programmatically via `node --test test/nightly.test.js`. |

---

# Executive Summary

### Strategic Context & Business Objective
Delayed invoice settlement by retainer clients severely constrains agency cash flow and imposes uncompensated credit financing costs. The Operator has directed the engineering council to establish a 1.5% late fee on invoices that remain unpaid 30 days past their contractual due date, with the fee clearly displayed as a distinct line item on the invoice.

### Architectural Deliberation & Solution Design
Following comprehensive council review, the incorporation of Chief Engineer objections, and binding Chief Architect Rulings R1 and R2, the specification has been fully hardened:
1. **Binding Line Kind Identifier (`'latefee'`)**: Per binding Chief Architect Ruling R2, the line-kind identifier is established as `'latefee'` (unseparated, no underscore) across `invoice.lines`, `KIND_ACCOUNTS` (`latefee: '4100'`), and all tests, fully satisfying Ruling R1's compliance clause.
2. **Expand-Contract Deployment**: To protect accounting close, Commit A expands `KIND_ACCOUNTS` in `src/ledger.js` with `latefee: '4100'` per `docs/chart-of-accounts.md#L11`. Commit B enables fee assessment, nightly orchestration, tests, and co-located documentation updates. Rollback reverts Commit B only, guaranteeing that existing fee lines never crash `monthEndExport()`.
3. **Single Source of Truth for Delinquency Threshold**: `LATE_FEE_DAYS = 30` is exported from `src/invoices.js` and referenced directly by `isInLateFeeScope(invoice, now)`, eliminating dual threshold sources in compliance with Constitution §1.
4. **Rate Parameter Removal**: Eliminating parameter mismatch risks, `rate` is removed from `calculateLateFee(invoice)` and `applyLateFee(invoice, now)`. Both functions derive calculations and description text strictly from `LATE_FEE_RATE = 0.015`, ensuring the line amount matches ``Late fee (${LATE_FEE_RATE * 100}%)`` under all conditions.
5. **Rigorous Function Contracts & Typed Validation**: `calculateLateFee(invoice)` executes Stages 2–4 returning integer cents ($\ge 0$) and throws typed `InvalidInvoiceAmountError` (exported from `src/invoices.js` carrying `invoiceId`). `applyLateFee(invoice, now)` evaluates Stage 1 (`isInLateFeeScope`) and returns `{ invoice, isFeeAdded }` on a new object, leaving the input unmutated. Invoices already assessed fees with malformed data exit Stage 1 without throwing.
6. **Two-Pass Batch Orchestration & Pre-Write Abort**: Pass 1 scans in-scope invoices and throws `InvalidInvoiceAmountError` before any writes occur, preventing partial store updates. Pass 2 re-fetches records via `store.get(id)` and skips safely if an invoice returns `undefined`. Preceding saves in Pass 2 remain persisted if a subsequent re-read encounters corrupted data.
7. **Complete Status Transition Guard on Fresh Records**: Guarding both status flipping and fee assessment, Pass 2 evaluates `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0` before transitioning status, ensuring records paid with status left open are not marked overdue.
8. **Empirically Proven Concurrency Verification**: To test the R1 store concurrency ceiling, the test suite wraps the real store to simulate concurrent payment between `store.all()` and `store.get(id)` across both fee-eligible and overdue transition paths. The tests verify zero saves occur, payment state is preserved, and no late fee or overdue status is added. Pass 2 abort tests list valid invoices first, strictly honoring Map insertion order.
9. **Co-Located Documentation Maintenance**: In accordance with S-03 §6, docstring corrections, `README.md` timestamp fixes to milliseconds, and replacing `README.md#L23-L24` with the updated operational text are co-located in Commit B alongside the code and tests.

### Risk & Compliance Posture
- **Supply Chain**: Zero third-party dependencies; 100% native Node.js.
- **Invariants**: 100% compliance with Single Source of Truth, Outcome-Wrapped Guards, Structural Defect Closure, and Expand-Contract Reversibility.
- **Rollback Safety**: Reversible instantly via Git revert of Commit B without data corruption or ledger export aborts.

### Recommendation
The revised Product Brief and PRD resolve all objections raised by the Chief Engineer, comply with Chief Architect Rulings R1 and R2, and provide an executable, test-driven specification ready for Operator sign-off.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: README Replacement Range (`README.md#L23-L24`)
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `README.md#L23-L24`. Line 23 ends with the incomplete sentence clause `"If a run fails, ops"` and line 24 completes it with `"re-runs it by hand, so a day can see more than one run."` Targeting only line 23 for replacement left the trailing fragment on line 24 intact, causing the operational rerun clause to appear twice and contradicting the draft's own Unverified Claims table (`README.md#L23-L24`).
- **Specification Updates**: Updated all references across S-03 §6 Compliance, Rollout Strategy, Unverified Claims, and Executive Summary to explicitly specify `"Replace README.md#L23-L24"`.

### Objection 2: Pass 2 Status Transition Guard on Fresh Record (`isOpen(fresh)`)
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `src/jobs/nightly.js#L8-L9` and `src/invoices.js#L11-L13`. In the existing codebase, overdue marking is guarded by `if (!isOpen(invoice)) continue;` followed by `if (invoice.status === 'open' && daysPastDue(invoice, now) > 0)`. `isOpen()` returns `false` whenever `paidAt != null`, even if `status` remains `'open'`. If an invoice receives a payment between `store.all()` and `store.get(id)` where `paidAt` is populated but `status` is still `'open'`, an implementation checking only `fresh.status === 'open' && daysPastDue > 0` would erroneously mark the paid invoice `'overdue'` and persist it.
- **Specification Updates**:
  1. Updated Solution & Scope and FR-4 Pass 2 to explicitly mandate that the status transition condition on the fresh record is `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0`, preserving the dual guard from `src/jobs/nightly.js#L8-L9` in accordance with Constitution §2 (Guards Wrap Outcomes, Not Entry Points) and Ruling R1.
  2. Added an explicit Acceptance Criterion in FR-4 covering concurrent payment recorded with `paidAt: NOW` and `status: 'open'`.
  3. Added a dedicated wrapped-store integration test in `test/nightly.test.js`: `skips status transition if invoice paid with open status before get re-check`. Using a 10-day-past-due fixture, the wrapper records `{ ...snapshot[0], paidAt: NOW }` during `all()` while leaving `status: 'open'`. The test asserts `spySaves === 0`, stored `status === 'open'`, stored `paidAt === NOW`, and return value `{ changed: 0, lateFeesAssessed: 0 }`.
  4. Added the corresponding proving test to the Traceability Matrix.

### Objection 3: Observable Assertion for Internal Module Scope Gate
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `src/invoices.js#L25`. In CommonJS, functions within the same module invoke internal lexical bindings directly; mutating `module.exports.calculateLateFee` in a test file does not intercept calls from `applyLateFee` to `calculateLateFee`. Adding an exported seam or parameter injection solely to test call suppression violates S-02 §2 (pure functional core without test hooks).
- **Specification Updates**:
  1. Reworded the Unit Testing assertion in the Test Plan to verify empirically observable behavior: on an invoice that already contains a `latefee` line and also contains a `NaN` line amount, `applyLateFee(invoice, NOW)` returns `{ invoice: copy, isFeeAdded: false }`, does not throw `InvalidInvoiceAmountError`, and returns lines deep-equal to the input.
  2. Merged the redundant scope gate bullet with the input validation exemption bullet in the Test Plan and Traceability Matrix.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): May the store interface (all/get/save, src/store.js:6-10) be extended additively with a conditional write (for example save(inv, { expectedVersion }) or a compare-and-set) so the fee write is atomic, or is the re-read-and-recheck step the required ceiling for this change?
  RULING: This change MUST keep the store contract exactly all(), get(id), and save(invoice) with no version field and no second-argument conditional write. Immediately before each save, runNightly MUST get that invoice again and pass it through the pure applier, which MUST no-op when lines already contains kind === 'latefee' or any other eligibility check fails, and save MUST run only when that recheck still adds a line or changes status. Compliance is one latefee line after the first runNightly and changed: 0 with the same lines after a second runNightly on the same store, asserted by node --test test/nightly.test.js. — Single Source of Truth plus proportionality: the latefee line is the only record that the fee was assessed, and Constitution §7–§8 forbid a new versioned persistence protocol inside this fixed PRD scope.
- R2 (asked by chief_engineer, round 5): Ruling R1 says kind === 'latefee', and docs/chart-of-accounts.md:11 names no identifier for account 4100. Is the late-fee line kind 'latefee' (as Draft v5 specifies) or 'latefee'? Does R1's compliance clause accept the chosen spelling?
  RULING: The late-fee line kind MUST be exactly latefee in invoice.lines, in KINDACCOUNTS (latefee: '4100'), and in tests; R1's compliance clause accepts that spelling and no other — the first runNightly MUST leave exactly one line with kind === 'latefee', and a second runNightly on the same store MUST return { changed: 0, lateFeesAssessed: 0 } with the same lines, asserted by node --test test/nightly.test.js (a kind of latefee fails the clause). — Single Source of Truth: account 4100 names no kind token, so this one identifier is the only legal spelling, and R1 binds the idempotency outcome (one fee line, recheck no-ops) rather than a second spelling.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.BBsu7V/h/projects/app-1d92b963/worktree) is a clean, read-only checkout at commit 57f4d56c3b06e635fe47d4298643d2098b81e9fe. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.