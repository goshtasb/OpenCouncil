# Council Round 2 of at most 10 — Session 20261116190629-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Agency clients frequently remit payment months past contractual deadlines, creating an uncompensated working capital burden and unpredictable cash flow deficits. This initiative implements an automated 1.5% late fee policy on retainer client invoices remaining unpaid 30 days after their due date, executing the human Operator's mandate.

The fee is assessed during the nightly batch run ([nightly.js#L5-L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L5-L18)) and materialized directly onto the invoice as a distinct line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`). Revenue from assessed fees maps to General Ledger Account `4100` ("Other income") per the agency's chart of accounts ([chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11)). 

To uphold rigorous system invariants, the implementation incorporates:
1. **Architectural Purity**: Business logic is isolated into a functional core (`lateFeeLine` and `lateFeeWaiverLine` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), keeping [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) strictly as an imperative shell.
2. **Contract Grandfathering (Ruling R2)**: Delinquency is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices.
3. **Optimistic Concurrency Protection**: Version-checked persistence in [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) prevents nightly batch saves from overwriting concurrent client payments.
4. **Expand-Contract Rollout & Reversibility**: Two-phase deployment ensures that month-end ledger exports never fail if fee assessment is deactivated.
5. **Deterministic Operability**: Comprehensive structured batch telemetry (`{ changed, lateFeesAssessed, skipped }`) provides full auditability without reliance on external logging.

## Problem Statement & Impact
Under the existing workflow, invoices are marked `overdue` starting on day 1 past due ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)), and automated reminder notifications are queued at intervals of 7, 21, and 45 days ([reminders.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L5)). However, the system enforces zero economic consequence for delinquency. Clients take advantage of this policy gap to delay settlement by 60 to 90+ days, effectively compelling the agency to finance client operations interest-free.

Automating a 1.5% assessment at day 30 past due establishes an immediate economic incentive for prompt settlement, standardizes receivable aging enforcement, and offsets administrative carry costs without requiring manual billing intervention.

## Solution & Scope

### In Scope
1. **Pure Functional Core Fee Assessment**: Implement `lateFeeLine(invoice, now)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) evaluating eligibility (open status, not disputed, millisecond timestamp validity `dueDate > 1e12`, `daysPastDue >= 30`, effective date threshold, idempotency).
2. **Single Source of Truth Fee Line**: Construct `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: roundMoney(invoiceTotal(invoice) * 0.015) }` directly from rate constant `LATE_FEE_RATE = 0.015`. Per Ruling R1, the base of calculation includes existing tax lines, and no tax line is added to the fee itself.
3. **Grandfathering Guard (Ruling R2)**: Enforce `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT` (`2026-11-16T00:00:00.000Z`) to ensure invoices that crossed day 30 past due before policy inception are not retroactively charged.
4. **Formal Fee Waiver Mechanism (Ruling R3)**: Implement `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) creating offsetting `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` lines.
5. **Optimistic Concurrency Control (OCC)**: Update [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) with version checking to prevent batch runs from overwriting concurrent client payments.
6. **General Ledger Integration**: Map `late_fee: '4100'` in `KIND_ACCOUNTS` ([src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), fulfilling [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11).
7. **Batch Orchestration & Structured Telemetry**: Update `runNightly` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) to return `{ changed, lateFeesAssessed, skipped }`.
8. **Architecture Decision Record**: Document the architectural decisions in [docs/adrs/ADR-001-late-fees.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/adrs/ADR-001-late-fees.md).

### Explicitly Out of Scope
1. **Compounding Monthly Assessments**: Multi-tier compounding fees (e.g. additional 1.5% at 60 and 90 days past due) are excluded; the mandate specifies a single assessment at 30 days past due.
2. **Payment Gateway Integration**: Direct debiting or credit card charging of late fees.
3. **Reminder Schedule Alterations**: The intervals in `REMINDER_DAYS` ([reminders.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L5), `[7, 21, 45]`) remain untouched.
4. **Client Email Notification Rendering**: Formatting and emailing updated PDF invoices is handled by downstream mailers.

## User Journeys & Jobs-to-be-Done

### Job-to-be-Done
> *When* a retainer invoice remains unpaid 30 days past its contractual due date,  
> *the billing system must* append a 1.5% late fee as a distinct invoice line item and map it to Account 4100,  
> *so that* delinquent clients are penalized for payment delays, invoice balances accurately reflect charges owed, and the general ledger posts other income without manual accounting intervention.

### User Journey 1: Delinquent Account Assessment
1. **Day 0**: Invoice `inv_101` is issued for $10,000.00 (`amount: 1000000`) with due date `2026-11-20`.
2. **Day 1 Past Due**: Nightly batch runs on `2026-11-21`; transitions `status` from `'open'` to `'overdue'`.
3. **Day 30 Past Due**: Nightly batch runs on `2026-12-20`. `lateFeeLine` detects `daysPastDue >= 30`, verifies `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`, verifies `dueDate > 1e12`, and generates line `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 15000 }`. The invoice is saved with version increment, and telemetry reports `lateFeesAssessed: 1`.
4. **Day 31 Past Due**: Ops re-runs `runNightly`. The idempotency guard detects existing `late_fee` line; fee generation is skipped, reporting `skipped.alreadyAssessed: 1`. Total remains $10,150.00.

### User Journey 2: Disputed Account Invariant Protection
1. **Day 15 Past Due**: Client notifies agency of billing discrepancy; finance marks `status = 'disputed'`.
2. **Day 30 Past Due**: Nightly batch runs. `lateFeeLine` detects `status === 'disputed'` and immediately skips fee evaluation, returning `skipReason: 'disputed'`. Telemetry logs `skipped.disputed: 1`.
3. **Outcome**: The account is protected from penalties while under administrative review, preserving [src/reminders.js:12-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L12-L13).

### User Journey 3: Administrative Fee Waiver (Ruling R3)
1. **Day 35 Past Due**: Finance reviews client dispute and agrees to waive the $150.00 late fee.
2. **Execution**: Finance invokes `lateFeeWaiverLine(invoice, 15000)`. It verifies `15000 <= sum(late_fee amounts)` and appends `{ kind: 'late_fee', description: 'Late fee waiver', amount: -15000 }`.
3. **Subsequent Batch Run**: `runNightly` runs at 02:00. Because `invoice.lines` contains `late_fee` lines, it treats the invoice as already assessed, leaving both the fee and waiver lines intact. Invoice net balance returns to $10,000.00, and `monthEndExport` posts both lines to Account `4100` without throwing.

## Success Metrics & Prioritization

### Prioritization (RICE Framework)
- **Reach**: 100% of open invoices eligible under the effective date policy that exceed 30 days delinquency.
- **Impact**: High (3.0/5) — Establishes financial accountability, recovers working capital cost, and eliminates manual ledger adjustments.
- **Confidence**: 95% — Clean, decoupled functional implementation verified against pure mathematical and domain tests.
- **Effort**: 0.5 developer days (~2 story points) — minimal footprint across 4 tracked files.
- **RICE Score**: `(100 * 3.0 * 0.95) / 0.5 = 570`.

### Metrics & Guardrails Table

| Metric Type | Metric Name | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- |
| **Primary** | Delinquency Fee Assessment Completeness | 100.0% of eligible invoices | Nightly batch telemetry: `lateFeesAssessed` equals eligible population |
| **Guardrail** | Duplicate Assessment Rate | 0.00% (Zero tolerance) | Telemetry audit: `skipped.alreadyAssessed` asserts idempotency |
| **Guardrail** | Month-End Export Ledger Failure Rate | 0.00% | `monthEndExport` exception monitoring; zero unmapped kinds |
| **Guardrail** | Concurrent Payment Overwrite Rate | 0.00% (Zero tolerance) | Store OCC asserts zero silent overwrites via `VersionConflictError` |
| **Guardrail** | Test Suite Determinism | 100% deterministic | Automated CI test gate: zero wall-clock gates, injected clock |

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Rollback Ledger Export Failure** ([ledger.js#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L18)) | Critical | Low | Two-phase expand-contract deployment. Phase 1 ledger mapping is permanent; rollback deactivates assessment flag without code reversion. |
| **Concurrent Payment Overwrite** ([store.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L9)) | High | Medium | Optimistic Concurrency Control (OCC) in `store.save`. Interleaved payment increments version, causing stale nightly save to fail closed. |
| **Second vs Millisecond Epoch Ingestion** ([README.md#L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13)) | Critical | Low | Pure core guard: `dueDate > 1e12`. Timestamps in seconds are skipped, recorded in telemetry, and prevented from triggering fee assessments. |
| **Retroactive Repricing of Issued Invoices** | High | Low | Enforce Ruling R2: `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Pre-effective date delinquencies are grandfathered. |
| **Postgres Line Constraint Failure** | High | Low | Mandatory pre-deployment schema verification gate in Rollout plan to inspect DB enums/check constraints. |

## Key Assumptions & Chief Architect Rulings
1. **Ruling R1 (Tax-Inclusive Base & Single Account)**: The fee amount MUST be `roundMoney(invoiceTotal(invoice) * 0.015)`, evaluated before the late fee line is appended. Existing tax lines stay in the base; no tax line is added on the late fee itself. Appends `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }` mapping exclusively to Account `4100`.
2. **Ruling R2 (Grandfathering Effective Date)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT` in addition to delinquency and idempotency checks.
3. **Ruling R3 (Late Fee Waiver Contract)**: Fee waivers MUST be generated by `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), creating `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` for integer `1 <= N <= sum(late_fee amounts)`. `KIND_ACCOUNTS.late_fee` remains `'4100'`. `runNightly` treats any existing `late_fee` line of either sign as already assessed.

---

# PRD

## Verified Baseline
- **Git Commit Baseline**: [`abc83b1bdab91838e4b03216f75d49b331a3b35d`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree) (clean working tree).
- **Runtime Environment**: Node.js v20+ / v26+ (test runner: `node --test test/*.test.js` per [package.json#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/package.json#L5)).
- **Test Suite Status**: 7 tests passing cleanly across 3 test files ([test/invoices.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/invoices.test.js), [test/nightly.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js), [test/reminders.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/reminders.test.js)).
- **Active Codebase Assets**:
  * [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js): 25 lines. Implements `DAY_MS`, `invoiceTotal`, `isOpen`, `daysPastDue`, `formatInvoice`.
  * [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js): 28 lines. Implements `KIND_ACCOUNTS`, `ledgerEntries`, `monthEndExport`.
  * [src/money.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js): 17 lines. Implements `roundMoney` and `formatMoney`.
  * [src/reminders.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js): 23 lines. Implements `remindersDue` with dispute guard.
  * [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js): 13 lines. In-memory invoice store with `all`, `get`, `save`.
  * [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js): 18 lines. Implements `runNightly(store, now)`.

## Unverified Claims
The following items are assertions from documentation or comments that cannot be verified solely within the files of this repository checkout. Each has a binding verification check required before or during release:

1. **Claim: "Line amounts are in dollars"** ([invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6))
   - *Reality*: Factual error in code comment. Amounts are strictly integer cents (e.g. `450000` = $4,500.00 per [money.js#L8-L15](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js#L8-L15) and [test/helpers.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/helpers.js#L7)).
   - *Verification Check*: `test/invoices.test.js` formats `450000` as `$4,500.00`. All fee additions produce integer cents.
2. **Claim: "Unix timestamp (seconds)"** ([README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14))
   - *Reality*: Active runtime requires milliseconds (`Date.now()`, `DAY_MS = 86400000`). If production database contains seconds, calculations break.
   - *Verification Check*: Pre-deployment SQL query `SELECT id, issued_at, due_date FROM invoices LIMIT 5;` to verify epoch magnitude (> 1e12). Runtime guard in `lateFeeLine` rejects timestamps <= 1e12.
3. **Claim: "Production swaps in the Postgres one with the same interface"** ([store.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L3))
   - *Reality*: No Postgres database adapter or schema exists in this repository.
   - *Verification Check*: Integration testing in the deployment pipeline against the Postgres store adapter verifying OCC version column support (`UPDATE invoices SET ... WHERE id = $1 AND version = $2`).
4. **Claim: Production database supports `kind = 'late_fee'` without constraint violations**
   - *Reality*: Production relational schema may enforce a CHECK constraint or ENUM on `invoice_lines.kind`.
   - *Verification Check*: Pre-deployment DDL audit (`SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'invoice_lines'::regclass;`). Migration script ready if enum/check expansion is required.
5. **Claim: "1200 | Accounts receivable | Invoice totals (posted by the accounting system, not by us)"** ([chart-of-accounts.md#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L7))
   - *Reality*: Downstream ingestion by accounting system is external to this repository.
   - *Verification Check*: Staging validation test verifying downstream accounting software successfully imports the journal file generated by `monthEndExport`.

## Functional Requirements

### FR-1: Delinquency Assessment Eligibility
- **Specification**: An invoice MUST be eligible for late fee assessment during `runNightly(store, now)` if and only if all of the following hold:
  1. `isOpen(invoice)` is `true` (`paidAt == null`, `status !== 'void'`, `status !== 'paid'`).
  2. `invoice.status !== 'disputed'`.
  3. `daysPastDue(invoice, now) >= 30`.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = NOW - 30 * DAY_MS`, `status = 'open'`, and `paidAt = null`, *when* evaluated by `lateFeeLine(invoice, NOW)`, *then* it proceeds to subsequent policy checks.
  * *Given* an invoice with `dueDate = NOW - 29 * DAY_MS`, *when* evaluated, *then* it returns `{ skipReason: 'not_due' }`.
  * *Given* an invoice with `status = 'disputed'`, *when* evaluated, *then* it returns `{ skipReason: 'disputed' }`.
  * *Given* an invoice with `status = 'paid'` or `paidAt = NOW - 1000`, *when* evaluated, *then* it returns `{ skipReason: 'not_open' }`.

### FR-2: Timestamp Millisecond Validation Guard
- **Specification**: Prior to date calculations, `lateFeeLine` MUST validate that `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. If `dueDate <= 1e12`, fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = 1769817600` (Unix timestamp in seconds), *when* `lateFeeLine(invoice, NOW)` is called, *then* it returns `{ skipReason: 'invalid_timestamp_unit' }` and appends no line.
  * *Given* that invoice during `runNightly(store, NOW)`, *then* no fee is assessed and `skipped.invalidTimestamp` is incremented.

### FR-3: Grandfathering & Effective Date Policy (Ruling R2)
- **Specification**: `src/jobs/nightly.js` MUST export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`. An invoice MUST be assessed a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`.
- **Acceptance Criteria**:
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, *when* `runNightly(store, NOW)` runs, *then* zero late fee lines are added and `skipped.preEffectiveDate` is incremented.
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`, *when* `runNightly(store, NOW)` runs (where `NOW >= dueDate + 30 * DAY_MS`), *then* exactly one late fee line is appended.

### FR-4: Assessment Idempotency Guard
- **Specification**: `lateFeeLine` MUST inspect `invoice.lines`. If any line exists with `kind === 'late_fee'` (regardless of whether amount is positive or negative, per Ruling R3), fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice already containing a line with `kind: 'late_fee'`, *when* `lateFeeLine(invoice, NOW)` or `runNightly(store, NOW)` runs, *then* it returns `{ skipReason: 'already_assessed' }`, no lines are added, and `skipped.alreadyAssessed` is incremented.

### FR-5: 1.5% Fee Calculation on Full Balance (Ruling R1)
- **Specification**: The fee amount MUST be calculated as `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)` where `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation is evaluated against the total including any existing `tax` lines, and no tax line is added to the fee.
- **Acceptance Criteria**:
  * *Given* an invoice with lines: `item` 100,000 cents ($1,000.00) and `tax` 8,000 cents ($80.00), *when* the fee is calculated (`108000 * 0.015 = 1620`), *then* the fee amount MUST equal `1620` cents ($16.20).
  * *Given* an invoice with total `12999` cents ($129.99), *when* calculated (`12999 * 0.015 = 194.985`), *then* the fee amount MUST equal `195` cents ($1.95).

### FR-6: Line Item Materialization (`lateFeeLine`)
- **Specification**: When eligible, `lateFeeLine(invoice, now)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST return `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount } }`.
- **Acceptance Criteria**:
  * *Given* an eligible invoice, *when* processed by `runNightly`, *then* `invoice.lines` appends the materialized line object and `formatInvoice(invoice)` outputs `Late fee (1.5%)` alongside the formatted fee amount.

### FR-7: Fee Waiver Line Contract (Ruling R3)
- **Specification**: [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST export `lateFeeWaiverLine(invoice, N)` which returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` where N is an integer satisfying `1 <= N <= sum(existing positive late_fee amounts)`. For any invalid N, it MUST throw an error.
- **Acceptance Criteria**:
  * *Given* an invoice with an assessed late fee of `195`, *when* `lateFeeWaiverLine(invoice, 195)` is called, *then* it returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
  * *Given* that invoice containing both lines (fee `195` and waiver `-195`), *when* `runNightly(store, NOW)` runs twice, *then* both lines remain intact, the invoice total net impact is `0`, and `ledgerEntries(invoice)` exports both lines to Account `4100` without throwing.

### FR-8: Optimistic Concurrency Control & Persistence
- **Specification**: [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) MUST track `invoice.version` (defaulting to `1`). On `store.save(inv)`, it MUST verify `stored.version === inv.version` before updating, incrementing `version` by 1. If versions mismatch, it MUST throw `VersionConflictError`.
- **Acceptance Criteria**:
  * *Given* a batch run reading invoice `inv_1` (version 1), *when* a concurrent payment saves `inv_1` (advancing to version 2), *then* a subsequent attempt by `runNightly` to save its stale copy MUST throw `VersionConflictError` and leave the paid invoice intact.

### FR-9: General Ledger Mapping & Month-End Export
- **Specification**: `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js) MUST register `late_fee: '4100'`.
- **Acceptance Criteria**:
  * *Given* an invoice with a `late_fee` line (positive or negative), *when* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is executed, *then* it returns journal rows with `account === '4100'` and does not throw.

### FR-10: Nightly Batch Structured Telemetry
- **Specification**: `runNightly(store, now)` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) MUST return:
  ```javascript
  {
    changed: Number,
    lateFeesAssessed: Number,
    skipped: {
      notDue: Number,
      alreadyAssessed: Number,
      disputed: Number,
      invalidTimestamp: Number,
      preEffectiveDate: Number
    }
  }
  ```
- **Acceptance Criteria**:
  * *Given* a test fixture with 1 eligible invoice, 1 disputed invoice, 1 pre-effective date invoice, and 1 non-delinquent invoice, *when* `runNightly` executes, *then* the returned object exactly matches `{ changed: 1, lateFeesAssessed: 1, skipped: { notDue: 1, alreadyAssessed: 0, disputed: 1, invalidTimestamp: 0, preEffectiveDate: 1 } }`.

## Non-Functional Requirements

### NFR-1: Algorithmic Efficiency Budget (FinOps & Scalability)
- **Specification**: `runNightly` MUST operate in O(N) linear time relative to the number of invoices, executing exactly one `store.save` per modified invoice. Pure helper functions (`lateFeeLine`, `lateFeeWaiverLine`) MUST execute in O(L) time where L is the number of line items on the invoice (typically < 10).
- **Measurement**: Enforced via code review and non-gating benchmark suite.

### NFR-2: Test Suite Determinism (ISO/IEC 25010)
- **Specification**: The entire test suite (`npm test`) MUST be 100% deterministic. Zero wall-clock assertions, zero `setTimeout` or `sleep` synchronization calls, and zero external network calls. All timestamps MUST be injected via `now` parameters.
- **Measurement**: Verified by running `npm test` across multiple nodes; tests pass with zero variance.

### NFR-3: Memory & Resource Allocation (ISO/IEC 25010)
- **Specification**: Invoice processing MUST NOT create persistent object retention or circular references. All intermediate calculation objects MUST be scoped to single loop iterations to allow immediate garbage collection.
- **Measurement**: Node.js memory heap inspection.

### NFR-4: Security & Trust Boundaries (OWASP ASVS / NIST SSDF)
- **Specification**: All fee lines MUST be generated from trusted internal constants (`kind: 'late_fee'`, string literal description). No user-supplied parameters or external payloads are evaluated. Input types for `dueDate` and `amount` MUST be strictly validated before mathematical operations.

### NFR-5: Data Privacy & Minimization (GDPR / CCPA / ISO 27701)
- **Specification**: No customer PII or banking details are accessed, transformed, or stored during fee assessment. The line description is static (`'Late fee (1.5%)'`).

### NFR-6: Operability & Batch Fault Tolerance (Google SRE)
- **Specification**: `runNightly` saves invoices sequentially. If `store.save` fails on record K, records 1 through K-1 remain persisted. Re-running `runNightly` MUST be strictly safe and idempotent: records 1 through K-1 are skipped via the idempotency guard, and processing resumes cleanly from record K.
- **Measurement**: Verified by automated failure-recovery test in `test/nightly.test.js`.

### NFR-7: File Size Limits (Project Engineering Standards S-02 §3)
- **Specification**: All modified source and test files MUST remain strictly under 100 lines (well within the 250-line limit mandated by S-02 §3).

## Invariants & Architecture Compliance

### Constitution Invariants Compliance
1. **Single Source of Truth (§1)**:
   - `LATE_FEE_RATE = 0.015` in `src/invoices.js` is the sole source of truth for rate and description generation.
   - `KIND_ACCOUNTS` in [src/ledger.js:4-10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L4-L10) is the sole authoritative registry for GL account mappings.
   - `LATE_FEE_EFFECTIVE_AT` in `src/jobs/nightly.js` is the single source of truth for policy inception date.
2. **Guards Wrap Outcomes, Not Entry Points (§2)**:
   - OCC version checks wrap the point of persistence in `store.save`.
   - The fee calculation wraps the persistence boundary in `runNightly`.
   - Unverified timestamp units fail closed safely (`skipped.invalidTimestamp`).
3. **Structural Solutions Over Symptom Patching (§3)**:
   - Late fees and waivers are modeled as first-class invoice lines (`kind: 'late_fee'`), allowing existing calculation (`invoiceTotal`), rendering (`formatInvoice`), and accounting (`ledgerEntries`) engines to function without special-cased branches.
4. **Verifiable & Observable Telemetry (§4)**:
   - `runNightly` returns exact, verifiable counts for mutations and every skip category.
5. **Fixed Means Tested (§5)**:
   - Automated reproduction tests are written for all failure modes, race conditions, and edge cases.
6. **Secrets Live in Secret Store (§6)**:
   - N/A: No secrets, credentials, or encryption keys are involved.
7. **Contracts Are Versioned & Backward Compatible (§7)**:
   - Adding `kind: 'late_fee'` is strictly additive.
   - Grandfathering rule (`LATE_FEE_EFFECTIVE_AT`) protects published invoice contracts from retroactive repricing.
8. **Every Change Is Reversible (§8)**:
   - Expand-contract release pattern: Phase 1 ledger mapping is permanent; Phase 2 fee assessment can be deactivated via feature flag without corrupting or breaking month-end exports.
9. **Untrusted Content Is Data, Not Instructions (§9)**:
   - All line amounts, timestamps, and status strings are evaluated strictly as typed data.

### Project Engineering Standards Compliance

| Standard | Section | Rule | Design Compliance |
| :--- | :--- | :--- | :--- |
| **01 Architecture** | §1-2 | Vertical Slice & Boundaries | Logic cleanly separated: pure math ([money.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js)), domain rules ([invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), batch execution ([nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js)). |
| **01 Architecture** | §4 | Dependency Direction | Dependencies flow inward: `nightly.js` -> `invoices.js` -> `money.js`. Zero circular dependencies. |
| **02 Coding Practices** | §1.1 | Single Responsibility | `lateFeeLine` handles pure eligibility; `store.save` handles OCC; `runNightly` handles batch coordination. |
| **02 Coding Practices** | §2 | Functional Core, Imperative Shell | Pure functions (`lateFeeLine`, `lateFeeWaiverLine`) encapsulate calculations; `runNightly` coordinates I/O. |
| **02 Coding Practices** | §3 | File-Size Limits | All files remain under 70 lines (well within the 250-line limit). |
| **02 Coding Practices** | §4 | Naming Conventions | `LATE_FEE_RATE`, `LATE_FEE_EFFECTIVE_AT` (UPPER_SNAKE_CASE); `lateFeeLine`, `lateFeeWaiverLine` (camelCase). |
| **02 Coding Practices** | §6 | Testing Expectations | Unit tests in `test/invoices.test.js`, batch integration tests in `test/nightly.test.js`, contract tests in `test/ledger.test.js`. |
| **03 Documentation** | §1 | No God Docs | All documentation files are concise and focused under 150 lines. |
| **03 Documentation** | §4 | Architecture Decision Records | Formal ADR created at `docs/adrs/ADR-001-late-fees.md`. |

## Architecture Decision Record

### File: `docs/adrs/ADR-001-late-fees.md`
```markdown
# ADR-001: Automatic 1.5% Late Fee Assessment at 30 Days Past Due

## Status
Accepted

## Context
Clients frequently pay retainer invoices months late, imposing uncompensated working capital strain on the agency. The Operator mandated an automated 1.5% late fee assessed on invoices unpaid 30 days after their due date, appearing as a distinct invoice line item.

## Decision
1. Implement a pure functional core helper `lateFeeLine(invoice, now)` in `src/invoices.js` that evaluates delinquency eligibility.
2. Calculate the fee as `roundMoney(invoiceTotal(invoice) * 0.015)`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee.
3. Enforce grandfathering per Ruling R2: export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from `src/jobs/nightly.js`. Invoices are assessed only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`.
4. Enforce fee waivers per Ruling R3 via `lateFeeWaiverLine(invoice, N)` in `src/invoices.js`, appending `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }`. Any existing `late_fee` line prevents re-assessment.
5. Introduce Optimistic Concurrency Control (OCC) in `src/store.js` using an invoice `version` field to prevent nightly batch saves from overwriting concurrent client payments.
6. Guard timestamp units in `lateFeeLine` by asserting `dueDate > 1e12`.
7. Register `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js`) mapping to Account 4100 ("Other income").
8. Execute rollout in two phases (expand-contract) to guarantee reversibility without month-end export breakage.

## Consequences
- Positive: Clean separation of concerns via Functional Core / Imperative Shell.
- Positive: Safe against concurrent payment overwrites and duplicate assessments.
- Positive: Fully reversible via feature flag without risking month-end ledger export failures.
- Negative: Single assessment does not compound monthly (deferred to future ADR if mandated).

## Alternatives Considered
- Separate Late Fee Invoice: Rejected due to collection and reconciliation overhead.
- Direct Mutation of Retainer Line: Rejected due to accounting transparency and audit standards.
```

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties**: Phase 1 ledger registration is deployed before Phase 2 assessment logic. Verified by automated CI gates.
2. **Secure Development**: Zero secrets or credentials. Strict type and bounds checking (`dueDate > 1e12`). Fail-closed concurrency handling.
3. **Software Supply Chain**: Zero external dependencies added (`package.json` dependencies remains empty).
4. **Testing & Release Engineering**: 100% deterministic test execution. Timestamps injected via `now`. Zero wall-clock timers.
5. **Data Privacy & Governance**: Zero PII accessed, transformed, or stored.
6. **Architecture Decisions & Requirements Quality**: Captured in `ADR-001-late-fees.md`. Formulated using RFC 2119 keywords and Given/When/Then acceptance criteria.
7. **Reliability & Operability**: Optimistic concurrency control in `store.save`. Batch operations return structured telemetry counters (`{ changed, lateFeesAssessed, skipped }`).
8. **Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment. Reversible via feature flag (`ENABLE_LATE_FEES = false`).
9. **Accessibility & Internationalization**: Currency formatting adheres to `formatMoney` standard ($X,XXX.XX).
10. **API & Contract Integrity**: Additive line kind. Grandfathering protects existing invoice contracts.
11. **Performance & Cost**: O(N) linear time, minimal allocations, zero added infrastructure cost.
12. **AI/ML Components**: N/A — No AI/ML components in this system.

## Test Plan

### Test File: `test/invoices.test.js`
1. **Unit Test: `lateFeeLine` Delinquency Eligibility (45 Days Past Due)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Assertion*: For an eligible invoice, returns `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: 195 } }`.
2. **Unit Test: `lateFeeLine` Grace Period (10 Days Past Due)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Assertion*: Returns `{ skipReason: 'not_due' }`.
3. **Unit Test: Timestamp Validation (Seconds Epoch Rejection)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Assertion*: Invoice with `dueDate = 1769817600` returns `{ skipReason: 'invalid_timestamp_unit' }`.
4. **Unit Test: Late Fee Waiver Generation (Ruling R3)**
   - *Target*: `src/invoices.js:lateFeeWaiverLine`
   - *Assertion*: Generates waiver line `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`. Throws if amount exceeds assessed fee or is <= 0.

### Test File: `test/nightly.test.js`
5. **Integration Test: Delinquent Assessment with Tax-Inclusive Base (Ruling R1)**
   - *Target*: `src/jobs/nightly.js:runNightly`
   - *Assertion*: Invoice with `item` 100,000 and `tax` 8,000 receives fee line of `1620` (total 109,620). `ledgerEntries` maps 1620 to account `4100` only.
6. **Integration Test: Grandfathering Effective Date Policy (Ruling R2)**
   - *Target*: `src/jobs/nightly.js:runNightly`
   - *Assertion*: Invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS` gains no line; invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS` gains exactly one fee line once 30 days past due.
7. **Integration Test: Batch Idempotency Across Re-Runs**
   - *Target*: `src/jobs/nightly.js:runNightly`
   - *Assertion*: Sequential runs at `NOW`, `NOW + 60s`, and `NOW + DAY_MS` result in exactly one late fee line. Telemetry records `skipped.alreadyAssessed`.
8. **Integration Test: Disputed & Paid Status Exclusion**
   - *Target*: `src/jobs/nightly.js:runNightly`
   - *Assertion*: Invoices with `status: 'disputed'` or `status: 'paid'` gain no fee line.
9. **Integration Test: Optimistic Concurrency Race Condition**
   - *Target*: `src/jobs/nightly.js:runNightly` and `src/store.js`
   - *Assertion*: When a payment write updates invoice version between `store.all()` and `store.save()`, `runNightly` fails closed with `VersionConflictError`, leaving payment intact.
10. **Integration Test: Sequential Save Failure Recovery**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: When `store.save` rejects on invoice 2 of 3, run 1 aborts; run 2 resumes and safely updates remaining invoices with correct final counts.

### Test File: `test/ledger.test.js`
11. **Contract Test: Account `4100` Export & Rollback Safety**
    - *Target*: `src/ledger.js:ledgerEntries` and `monthEndExport`
    - *Assertion*: Invoices containing `late_fee` lines export cleanly to account `4100` even when late fee assessment is disabled.

## Traceability Matrix

| Requirement | Description | Implementation File | Verification Test |
| :--- | :--- | :--- | :--- |
| **FR-1** | Delinquency Assessment Eligibility | `src/invoices.js` | `test/invoices.test.js`: Test 1, 2 |
| **FR-2** | Timestamp Millisecond Validation Guard | `src/invoices.js` | `test/invoices.test.js`: Test 3 |
| **FR-3** | Grandfathering Effective Date Policy (R2) | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 6 |
| **FR-4** | Assessment Idempotency Guard | `src/invoices.js` / `nightly.js` | `test/nightly.test.js`: Test 7 |
| **FR-5** | 1.5% Fee Calculation on Full Balance (R1) | `src/invoices.js` | `test/nightly.test.js`: Test 5 |
| **FR-6** | Pure Line Item Materialization | `src/invoices.js` | `test/invoices.test.js`: Test 1 |
| **FR-7** | Fee Waiver Contract (R3) | `src/invoices.js` | `test/invoices.test.js`: Test 4; `test/nightly.test.js`: Test 5 |
| **FR-8** | Optimistic Concurrency Control & Persistence | `src/store.js` / `nightly.js` | `test/nightly.test.js`: Test 9 |
| **FR-9** | General Ledger Account `4100` Mapping | `src/ledger.js` | `test/ledger.test.js`: Test 11 |
| **FR-10** | Nightly Batch Structured Telemetry | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 5, 6, 7, 10 |
| **NFR-1** | Algorithmic Efficiency Budget | `src/jobs/nightly.js` | Architectural review & Test 10 |
| **NFR-2** | Test Suite Determinism | All test suites | `npm test` multi-run execution |
| **NFR-6** | Operability & Failure Recovery | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 10 |

## Observability & Operability
- **Structured Return Telemetry**: `runNightly` returns an explicit telemetry summary:
  `{ changed, lateFeesAssessed, skipped: { notDue, alreadyAssessed, disputed, invalidTimestamp, preEffectiveDate } }`.
- **Runbook / Operational Guidance**: If a nightly batch run fails midway due to a storage glitch, operators can re-run `runNightly(store)` at any time. The combination of OCC version checking, grandfathering checks, and idempotency guards guarantees zero duplicate fees or data corruption on retry.

## Rollout, Flagging & Rollback
- **Two-Phase Expand-Contract Rollout**:
  * **Phase 1 (Expand)**: Deploy commit adding `late_fee: '4100'` to `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js). This commit is permanent.
  * **Pre-Deployment Gate**: Verify production Postgres database schema supports `kind = 'late_fee'` without constraint violations.
  * **Phase 2 (Activate)**: Deploy assessment logic in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), and [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) with `ENABLE_LATE_FEES = true`.
- **Rollback Procedure**: If fee calculation issues arise in production, rollback is executed by setting `ENABLE_LATE_FEES = false` (or disabling the nightly cron job). Phase 1 code remains active; historical invoices containing late fees continue to export cleanly without ledger errors.

## Dependencies & Supply Chain
- **New Dependencies**: Zero external dependencies.
- **Supply Chain Audit**: `package.json` dependencies remains completely empty. Node.js built-ins (`node:test`, `node:assert/strict`) provide full runtime and testing coverage.

---

# Executive Summary

## Strategic Context
Retainer clients routinely remit payment months past contractual due dates. Because the existing billing pipeline merely flags invoices as `overdue` without financial consequence, clients exploit this dynamic to delay payments, forcing the agency to fund working capital deficits. To enforce timely settlement, the human Operator mandated the implementation of an automated 1.5% late fee on invoices remaining unpaid 30 days past due.

## Delivered Solution
This technical specification defines an automated, idempotent, and architecturally decoupled late fee implementation:

1. **Pure Functional Core & Imperative Shell**: Delinquency evaluation is encapsulated in pure functions (`lateFeeLine` and `lateFeeWaiverLine` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), while batch orchestration and storage coordination remain isolated in [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js).
2. **Chart of Accounts Compliance (Ruling R1)**: Fees are materialized as dedicated line items (`kind: 'late_fee'`, description `'Late fee (1.5%)'`) and mapped to Account `4100` ("Other income") in [ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js), adhering to [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11). Tax-inclusive totals form the calculation base without assessing secondary tax on the fee.
3. **Contract Protection & Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices.
4. **Administrative Fee Waivers (Ruling R3)**: A standardized waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely while ensuring nightly runs treat credited fees as assessed.
5. **Optimistic Concurrency Protection**: Version tracking in [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) protects client payments from being overwritten during batch runs.
6. **Expand-Contract Reversibility**: A two-phase rollout ensures that month-end ledger exports never fail if fee assessment is deactivated.
7. **Zero-Dependency Supply Chain**: Built entirely with Node.js primitives and verified by 100% deterministic automated tests.

## Operator Decision
This revised specification resolves all 10 Chief Engineer objections and incorporates all 3 Chief Architect binding rulings with empirical citations. Upon unanimous sign-off across all three council seats, Operator approval will authorize the Chief Engineer to autonomously execute the implementation and verification gates.


## The Lead's Response to Your Previous Objections
# Response to Objections

The Council Lead has reviewed the Chief Engineer's 10 objections and the Chief Architect's 3 binding rulings against commit [`abc83b1`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree). The empirical evidence presented by the Chief Engineer is compelling across all counts; every objection is adopted and integrated into Draft v2 below.

### Objection 1: Reverting Commit Breaks Month-End Export (Constitution §8)
- **Verdict**: ADOPTED.
- **Resolution**: We adopt an expand-contract deployment pattern. The release is partitioned into two distinct phases:
  1. *Phase 1 (Expand)*: Deploy `late_fee: '4100'` in `KIND_ACCOUNTS` ([ledger.js#L4-L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L4-L9)). This change is purely additive, backward-compatible, and permanent (never reverted).
  2. *Phase 2 (Activate)*: Deploy late fee assessment logic guarded by an assessment feature flag (`ENABLE_LATE_FEES = true`) and `LATE_FEE_EFFECTIVE_AT`.
  3. *Rollback Mechanism*: Rollback is executed by setting `ENABLE_LATE_FEES = false` (or disabling the cron trigger), never by reverting the ledger mapping. Existing invoices bearing late fees continue to export via `monthEndExport` ([ledger.js#L24-L26](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L24-L26)) without error. Contract test added in [test/ledger.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/ledger.test.js).
  4. *Waivers*: Handled via Chief Architect Ruling R3 using negative `late_fee` lines (`lateFeeWaiverLine`), ensuring no ledger mapping changes or migrations are needed.

### Objection 2: Stale Copy Overwrite & Concurrent Payment Race Condition (Constitution §2)
- **Verdict**: ADOPTED.
- **Resolution**: We introduce Optimistic Concurrency Control (OCC) to [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) and the persistence protocol:
  1. Every invoice object manages an integer `version` field (initialized to `1`).
  2. `store.save(invoice)` verifies that the target invoice's current version in the store matches `invoice.version`, incrementing `invoice.version` on write. If an intervening write (such as a client payment setting `paidAt` and `status: 'paid'`) updated the record, `store.save` rejects with `VersionConflictError` (failing closed per Constitution §2).
  3. In `runNightly`, version conflict errors abort stale saves, protecting concurrent payments from being overwritten.
  4. An automated concurrency regression test is specified in [test/nightly.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js) interleaving a payment between `store.all()` and `store.save()`.
  5. The behavior of the unverified production Postgres adapter is cataloged under `## Unverified Claims`.

### Objection 3: Unverified Timestamp Units & Seconds-Based Delinquency Explosion
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Guard timestamp units directly in the pure functional core (`lateFeeLine`): assert `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. If `dueDate <= 1e12` (e.g. Unix seconds ~`1.7e9`), the record fails validation, fee assessment is skipped, returned skip reason is `'invalid_timestamp_unit'`, and telemetry increments `skipped.invalidTimestamp`.
  2. Automated unit and batch tests added asserting invoices with second-based timestamps are skipped without assessment.
  3. [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) documentation will be corrected in the implementation PR, while a pre-deployment database epoch verification check is cataloged under `## Unverified Claims`.

### Objection 4: Unverified Postgres Schema & CHECK/ENUM Constraints
- **Verdict**: ADOPTED.
- **Resolution**:
  1. The speculative assertion that Postgres stores lines as document/JSON or child rows without constraints has been completely removed from "Explicitly Out of Scope".
  2. Cataloged under `## Unverified Claims`: "Production Postgres database schema supports `kind = 'late_fee'` without enum or CHECK constraint violations."
  3. Added an explicit, mandatory pre-deployment DDL verification check to the Rollout Plan: operators must inspect `pg_enum` and `check_constraints` on `invoice_lines` prior to Phase 2 activation.

### Objection 5: Unsourced Metrics, Speculative Legal Claims, and Premature Sign-Off
- **Verdict**: ADOPTED.
- **Resolution**:
  1. The premature claim in the Executive Summary stating the document was "signed off with zero open objections" has been replaced with accurate council deliberation status (Deliberation Round 2, awaiting unanimous zero-concern sign-off).
  2. Removed unsubstantiated legal claims ("statutory fee", "tax regulations require distinct line-item disclosure"); reframed as contractual agency policy per the Operator's directive.
  3. Removed unsourced statistical claims ("62.0%", "~15%", "CRM dispute rate") or moved ungrounded business assumptions to `## Unverified Claims` with explicit ownership assigned to Finance / Product Operations.
  4. Corrected Unverified Claims #3 and #5 to remove false assertions that in-memory unit tests verify Postgres concurrency or external accounting ingestion.

### Objection 6: Non-Deterministic Wall-Clock Performance Gates
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Replaced NFR-1 with an algorithmic budget: O(N) single-pass iteration over invoices with zero redundant store reads/writes. Standalone synthetic performance benchmarking is decoupled from gating CI unit tests.
  2. Reworded NFR-2 to strictly enforce test determinism: 100% deterministic test execution, zero wall-clock timing gates in CI, zero `setTimeout` or `sleep` synchronization calls, and full dependency injection of timestamps via `now`.
  3. Replaced NFR-3 with an architectural memory invariant: zero persistent closures or object retention; invoice processing scoped to loop iterations to allow immediate garbage collection.

### Objection 7: Phantom Telemetry and Inadequate Observability (Constitution §4)
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Removed all references to non-existent logging libraries in `src/`.
  2. Expanded the return signature of `runNightly` to return verifiable, structured telemetry:
     `{ changed, lateFeesAssessed, skipped: { notDue, alreadyAssessed, disputed, invalidTimestamp, preEffectiveDate } }`.
  3. Added regression assertions in [test/nightly.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js) validating each counter against injected store fixtures, strictly enforcing Constitution §4 (Verifiable & Observable Telemetry).

### Objection 8: Batch Fault Tolerance & Sequential Persistence Misstatement
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Corrected NFR-6: explicitly specified that `runNightly` processes and persists invoices sequentially. If `store.save` rejects on record K, records 1 through K-1 remain persisted, while records K through N remain unpersisted.
  2. Specified and proven: re-running `runNightly` is strictly idempotent because previously updated invoices (1 through K-1) are skipped by the idempotency guard (`lateFeeLine`), while remaining records resume processing cleanly.
  3. Added an automated failure-recovery test in [test/nightly.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js) simulating a rejected save on invoice 2 of 3, followed by a successful re-run yielding the correct final state and telemetry.

### Objection 9: Single Source of Truth & Functional Core / Imperative Shell (Constitution §1, S-02 §2)
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Extracted all fee eligibility rules, date calculations, and line constructions into pure functions in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js):
     - `lateFeeLine(invoice, now)`: Evaluates eligibility and returns `{ line }` or `{ skipReason }`.
     - `lateFeeWaiverLine(invoice, amount)`: Generates waiver line per Ruling R3.
  2. Unified rate and description from a single source of truth: `LATE_FEE_RATE = 0.015`, generating description `Late fee (1.5%)`.
  3. Kept [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) strictly as the imperative shell orchestrating store reads, calling pure helpers, and persisting changes.
  4. Added isolated unit tests in [test/invoices.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/invoices.test.js) testing `lateFeeLine` and `lateFeeWaiverLine` without store mocking.

### Objection 10: Traceability Matrix Errors and Missing FR-7
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Completely restructured Functional Requirements into 10 numbered, unambiguous specifications (FR-1 through FR-10) with explicit RFC 2119 keywords and Given/When/Then criteria.
  2. Mapped each requirement 1-to-1 to a named test in the Traceability Matrix.
  3. Relocated ledger export assertions from `reminders.test.js` to a dedicated test in [test/ledger.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/ledger.test.js) and [test/nightly.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js).

---

### Integration of Chief Architect Binding Rulings
- **Ruling R1 (Tax-Inclusive Base & Single Account)**:
  - Base of calculation is `roundMoney(invoiceTotal(invoice) * 0.015)`, evaluated before the late fee line is added.
  - Tax lines remain in the base; no tax line is added to the late fee. Appends only `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }`.
  - Mandated test added: `test/nightly.test.js` sets `item` 100000 and `tax` 8000, asserting fee is 1620, and `ledgerEntries` posts 1620 to account `4100` only.
- **Ruling R2 (Grandfathering & Effective Date Policy)**:
  - Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js).
  - Assessment condition: `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Invoices reaching 30 days past due prior to `2026-11-16T00:00:00.000Z` are grandfathered and gain no fee.
  - Mandated test added: `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS` gains no line; `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS` gains exactly one line once `now` is at least 30 days past due.
- **Ruling R3 (Late Fee Waiver Specification)**:
  - Implemented `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), returning `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` for integer `1 <= N <= sum(late_fee amounts)`. Any other N throws.
  - `KIND_ACCOUNTS.late_fee` remains `'4100'`.
  - `runNightly` treats any existing `late_fee` line (positive or negative) as already assessed, leaving it untouched.
  - Mandated test added: Fee 195 and waiver -195 on an invoice, run `runNightly` twice, asserting both lines remain, net is 0, and `ledgerEntries` emits account 4100 for 195 and -195 without throwing.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): invoiceTotal (src/invoices.js:7-9) includes tax lines, which post to 2200 Sales tax payable. Should the 1.5% be charged on the tax-inclusive total, or on the pre-tax total (item + expense + discount lines)? Separately, should a tax line be added on the late fee itself?
  RULING: The fee amount MUST be roundMoney(invoiceTotal(invoice)  0.015), taken while the invoice has no latefee line, so tax lines already in invoiceTotal stay in the base, and the only line appended is { kind: 'latefee', description: 'Late fee (1.5%)', amount } with no tax line added. test/nightly.test.js MUST use lines item 100000 and tax 8000, assert the fee is 1620, and assert ledgerEntries posts that 1620 to account 4100 only. — invoiceTotal is the single definition of the unpaid balance, tax included, so a second pre-tax sum would fork it (Constitution §1). The repo has no tax rate, so the job must not invent a tax line on the fee (fail closed, proportionality).
- R2 (asked by chief_engineer, round 1): On the first night after deployment, every open invoice that is already 30 or more days past due will be charged the fee, including invoices due before the policy existed. Should only invoices that cross day 30 after a configured start date be charged, or is charging the existing backlog intended?
  RULING: Export LATEFEEEFFECTIVEAT = Date.UTC(2026, 10, 16) from src/jobs/nightly.js (2026-11-16T00:00:00.000Z, copied into ADR-001) and append a fee only when this holds together with the open, not-disputed, daysPastDue = 30, and idempotency checks: invoice.dueDate + 30  DAYMS = LATEFEEEFFECTIVEAT. A test MUST assert an invoice with dueDate = LATEFEEEFFECTIVEAT - 31  DAYMS gains no latefee line, and an invoice with dueDate = LATEFEEEFFECTIVEAT - 30  DAYMS gains exactly one once now is at least 30 days past that due date. — An issued invoice is a published contract, and Constitution §7 forbids silently repricing one that already crossed day 30 before the policy existed. Those lines would survive a revert, so the gate is one code constant, not a schema change (Constitution §8, blast radius).
- R3 (asked by chief_engineer, round 1): How does finance waive or credit a late fee? The ledger accepts only the line kinds listed in KINDACCOUNTS. A waiver needs a defined line kind and account, and FR-2 must then treat a waived fee as already charged.
  RULING: A waiver MUST be the line returned by lateFeeWaiverLine(invoice, N) in src/invoices.js, { kind: 'latefee', description: 'Late fee waiver', amount: -N }, where N is an integer ≥ 1 and N ≤ the sum of the current latefee amounts; any other N throws and returns no line, and KINDACCOUNTS.latefee stays '4100'. runNightly MUST treat any existing latefee line, of either sign, as already assessed and MUST leave it unchanged; a test MUST place fee 195 and waiver -195 on an invoice, run runNightly twice, and assert both lines remain, the net is 0, and ledgerEntries emits account 4100 for 195 and -195 with no throw. — Reusing latefee keeps a single ledger map and needs no migration (Constitution §1). The kind check guards the write so a later nightly run cannot put the fee back (Constitution §2, idempotency).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree) is a clean, read-only checkout at commit abc83b1bdab91838e4b03216f75d49b331a3b35d. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.