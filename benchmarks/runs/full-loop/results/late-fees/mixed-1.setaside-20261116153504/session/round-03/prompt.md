# Council Round 3 of at most 10 — Session 20261116190629-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v3 from the Council Lead
# Product Brief

## Executive Summary
Agency clients frequently remit payment months past contractual deadlines, creating an uncompensated working capital burden and unpredictable cash flow deficits. This initiative implements an automated 1.5% late fee policy on retainer client invoices remaining unpaid 30 days after their due date, executing the human Operator's mandate.

The fee is assessed during the nightly batch run ([nightly.js#L5-L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L5-L18)) and materialized directly onto the invoice as a distinct line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`). Revenue from assessed fees maps to General Ledger Account `4100` ("Other income") per the agency's chart of accounts ([chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11)).

To uphold rigorous system invariants and address council deliberation findings, the design incorporates:
1. **Architectural Purity & Clean Dependency Flow**: Business logic is isolated into pure functional core helpers (`lateFeeLine(invoice, now, effectiveAt)` and `lateFeeWaiverLine(invoice, N)` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), while batch orchestration and storage coordination remain isolated in [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). Dependencies flow strictly inward toward core logic with zero circular imports.
2. **Contract Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices.
3. **Net Fee Waiver Contract (Ruling R3)**: A formal waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs.
4. **Resilient Optimistic Concurrency Protection**: Version-checked persistence in [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) catches collisions per record, increments telemetry, and permits batch execution to continue without dropping subsequent invoices.
5. **Zero-Fee Guard**: Invoices with zero or negative balances are skipped without generating spurious zero-cent or negative fee lines.
6. **Expand-Contract Rollout & Defined Flagging**: Phase 1 ledger mapping is permanent; Phase 2 fee assessment can be deactivated via `lateFeesEnabled = false` (or `ENABLE_LATE_FEES=false`) without interrupting overdue status marking or month-end exports.
7. **Deterministic Operability & Structured Logging**: Structured batch telemetry with conservation guarantees is emitted via an injectable logger and returned directly from the batch runner.

## Problem Statement & Impact
Under the existing workflow, invoices are marked `overdue` starting on day 1 past due ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)), and automated reminder notifications are queued at intervals of 7, 21, and 45 days ([reminders.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L5)). However, the system enforces zero economic consequence for delinquency. Clients take advantage of this policy gap to delay settlement by 60 to 90+ days, effectively compelling the agency to finance client operations interest-free.

Automating a 1.5% assessment at day 30 past due establishes an immediate economic incentive for prompt settlement, standardizes receivable aging enforcement, and offsets administrative carry costs without requiring manual billing intervention.

## Solution & Scope

### In Scope
1. **Pure Functional Core Fee Assessment**: Implement `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) evaluating eligibility in strict sequence: open status, millisecond timestamp validity (`dueDate > 1e12`), dispute status, idempotency (existing `late_fee` lines), delinquency threshold (`daysPastDue >= 30`), grandfathering threshold (`dueDate + 30 * DAY_MS >= effectiveAt`), and non-zero fee threshold (`computedFee >= 1`).
2. **Single Source of Truth Fee Line**: Construct `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: roundMoney(invoiceTotal(invoice) * 0.015) }` directly from rate constant `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee itself.
3. **Grandfathering Guard (Ruling R2)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` (`2026-11-16T00:00:00.000Z`) from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`.
4. **Formal Net Fee Waiver Mechanism (Ruling R3)**: Implement `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) creating offsetting `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` lines, bounded strictly by `1 <= N <= netLateFeeSum`.
5. **Optimistic Concurrency Control (OCC) & Single-Save Batch**: Update [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) with version checking (`version ?? 1`). On conflict, throw `VersionConflictError`. `runNightly` catches this error per record, logs `skipped.versionConflict`, and continues processing remaining invoices. Status update and fee addition are persisted in exactly one save per modified invoice.
6. **General Ledger Integration**: Map `late_fee: '4100'` in `KIND_ACCOUNTS` ([src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), fulfilling [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11).
7. **Structured Telemetry & Logger Emission**: Update `runNightly` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) to accept `options = { lateFeesEnabled, log }`, emit a JSON summary string to `options.log`, and return complete telemetry counters obeying `lateFeesAssessed + sum(skipped) === totalInvoices`.
8. **Rollback & Flag Mechanism**: Support disabling fee assessment via `options.lateFeesEnabled = false` (or `process.env.ENABLE_LATE_FEES === 'false'`) while preserving overdue marking and month-end export compatibility.
9. **Code Documentation Correction**: Correct misleading comment at [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) to document amounts as integer cents.
10. **Repository Documentation Update**: Schedule correction of [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) (epoch seconds -> milliseconds) conditional on pre-deployment database epoch verification check.
11. **Architecture Decision Record**: Document architectural decisions in [docs/adrs/ADR-001-late-fees.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/adrs/ADR-001-late-fees.md).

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
3. **Day 30 Past Due**: Nightly batch runs on `2026-12-20`. `lateFeeLine` detects `daysPastDue >= 30`, verifies `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`, verifies `dueDate > 1e12`, calculates fee `15000` (>= 1 cent), and generates line `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 15000 }`. The invoice is saved in a single write, version increments from 1 to 2, and telemetry reports `changed: 1, lateFeesAssessed: 1`.
4. **Day 31 Past Due**: Ops re-runs `runNightly`. The idempotency guard detects existing `late_fee` line; fee generation is skipped, reporting `skipped.alreadyAssessed: 1`. Total remains $10,150.00.

### User Journey 2: Disputed Account Invariant Protection
1. **Day 15 Past Due**: Client notifies agency of billing discrepancy; finance marks `status = 'disputed'`.
2. **Day 30 Past Due**: Nightly batch runs. `lateFeeLine` detects `status === 'disputed'` and immediately skips fee evaluation, returning `{ skipReason: 'disputed' }`. Telemetry logs `skipped.disputed: 1`.
3. **Outcome**: The account is protected from penalties while under administrative review, preserving [src/reminders.js:12-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L12-L13).

### User Journey 3: Administrative Fee Waiver (Ruling R3)
1. **Day 35 Past Due**: Finance reviews client dispute and agrees to waive the $150.00 late fee.
2. **Execution**: Finance invokes `lateFeeWaiverLine(invoice, 15000)`. It verifies `15000 <= sum(late_fee amounts)` and appends `{ kind: 'late_fee', description: 'Late fee waiver', amount: -15000 }`. Net late fees on the invoice become 0.
3. **Attempted Double Waiver**: Finance accidentally attempts `lateFeeWaiverLine(invoice, 15000)` again. The function calculates `netLateFeeSum = 0` and throws an `Error`, blocking duplicate credit creation.
4. **Subsequent Batch Run**: `runNightly` runs at 02:00. Because `invoice.lines` contains `late_fee` lines, it treats the invoice as already assessed, leaving both the fee and waiver lines intact. Invoice net balance returns to $10,000.00, and `monthEndExport` posts both lines to Account `4100` without throwing.

### User Journey 4: Concurrent Payment During Batch Run
1. **02:00:00**: Nightly batch begins, fetching invoice `inv_1` (version 1).
2. **02:00:01**: Client remits payment via gateway; payment worker executes `store.save(inv_1_paid)`, incrementing stored version to 2.
3. **02:00:02**: Nightly batch attempts `store.save(inv_1_delinquent)` with version 1. `store.save` detects version mismatch (2 !== 1) and throws `VersionConflictError`.
4. **Resolution**: `runNightly` catches the conflict, logs `skipped.versionConflict: 1`, leaves the paid invoice intact, and seamlessly advances to process remaining invoices in the batch.

## Success Metrics & Prioritization

### Prioritization (RICE Framework)
- **Reach**: 100% of open invoices eligible under the effective date policy that exceed 30 days delinquency.
- **Impact**: High (3.0/5) — Establishes financial accountability, recovers working capital cost, and eliminates manual ledger adjustments.
- **Confidence**: High — Grounded directly in clean code isolation, pure mathematical primitives, and comprehensive deterministic automated tests.
- **Effort**: 0.5 developer days (~2 story points) — minimal footprint across 4 tracked files.
- **RICE Score**: `(100 * 3.0 * 0.90) / 0.5 = 540`.

### Metrics & Guardrails Table

| Metric Type | Metric Name | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- |
| **Primary** | Delinquency Fee Assessment Completeness | 100.0% of eligible invoices | Asserted in tests via `lateFeesAssessed` return counter and injected structured logger |
| **Guardrail** | Duplicate Assessment Rate | 0.00% (Zero tolerance) | Asserted in tests via `skipped.alreadyAssessed` counter across sequential batch runs |
| **Guardrail** | Month-End Export Ledger Failure Rate | 0.00% | Verified via `monthEndExport` regression tests; zero unmapped line kinds |
| **Guardrail** | In-Memory Store Concurrent Overwrite Rate | 0.00% (Zero tolerance) | Asserted in tests via `VersionConflictError` handling and `skipped.versionConflict` counter |
| **Guardrail** | Test Suite Determinism | 100% deterministic | Automated CI test gate: zero wall-clock gates, fully injected clock (`POST_EFFECTIVE_NOW`) |

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Rollback Ledger Export Failure** ([ledger.js#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L18)) | Critical | Low | Two-phase expand-contract deployment. Phase 1 ledger mapping is permanent; rollback deactivates assessment flag (`lateFeesEnabled = false`) without code reversion. |
| **Concurrent Payment Overwrite** ([store.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L9)) | High | Medium | Optimistic Concurrency Control (OCC) in `store.save`. Interleaved payment increments version, causing stale nightly save to fail closed safely. |
| **Second vs Millisecond Epoch Ingestion** ([README.md#L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13)) | Critical | Low | Pure core guard: `dueDate > 1e12`. Timestamps in seconds are skipped, recorded in telemetry (`skipped.invalidTimestamp`), and prevented from triggering fee assessments. |
| **Spurious Zero/Negative Fee Lines** | Medium | Medium | Pure core guard: computed fee must be >= 1 cent (`computedFee >= 1`). Non-positive totals return `{ skipReason: 'zero_fee' }` without appending lines. |
| **Retroactive Repricing of Issued Invoices** | High | Low | Enforce Ruling R2: `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Pre-effective date delinquencies are grandfathered. |
| **Postgres Line Constraint Failure** | High | Low | Mandatory pre-deployment schema verification gate in Rollout plan to inspect DB enums/check constraints. |

## Key Assumptions & Chief Architect Rulings
1. **Ruling R1 (Tax-Inclusive Base & Single Account)**: The fee amount MUST be `roundMoney(invoiceTotal(invoice) * 0.015)`, evaluated before the late fee line is appended. Existing tax lines stay in the base; no tax line is added on the late fee itself. Appends `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }` mapping exclusively to Account `4100`.
2. **Ruling R2 (Grandfathering Effective Date)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT` in addition to delinquency and idempotency checks.
3. **Ruling R3 (Late Fee Waiver Contract)**: Fee waivers MUST be generated by `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), creating `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` for integer `1 <= N <= sum(current late_fee amounts)` (net sum). Any other N throws an error. `KIND_ACCOUNTS.late_fee` remains `'4100'`. `runNightly` treats any existing `late_fee` line of either sign as already assessed and leaves it unchanged.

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
The following items are assertions from documentation or external interfaces that cannot be verified solely within the files of this repository checkout. Each has a binding verification check required before or during release:

1. **Claim: "Line amounts are in dollars"** ([invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6))
   - *Reality*: Factual error in code comment. Amounts are strictly integer cents (e.g. `450000` = $4,500.00 per [money.js#L8-L15](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js#L8-L15) and [test/helpers.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/helpers.js#L7)).
   - *Verification Check*: Corrected in [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) under In Scope item 9. Verified by `test/invoices.test.js` formatting `$4,500.00`.
2. **Claim: "Unix timestamp (seconds)"** ([README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14))
   - *Reality*: Active runtime requires milliseconds (`Date.now()`, `DAY_MS = 86400000`). If production database contains seconds, calculations break.
   - *Verification Check*: Pre-deployment SQL query `SELECT id, issued_at, due_date FROM invoices LIMIT 5;` to verify epoch magnitude (> 1e12). Runtime guard in `lateFeeLine` rejects timestamps <= 1e12. README update scheduled under In Scope item 10 conditional on check passing.
3. **Claim: "Production swaps in the Postgres one with the same interface"** ([store.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L3))
   - *Reality*: No Postgres database adapter or schema exists in this repository.
   - *Verification Check*: Pre-deployment staging integration test verifying the external Postgres store adapter honors OCC versioning semantics (`UPDATE invoices SET ... version = version + 1 WHERE id = $1 AND version = $2`).
4. **Claim: Production database supports `kind = 'late_fee'` without constraint violations**
   - *Reality*: Production relational schema may enforce a CHECK constraint or ENUM on `invoice_lines.kind`.
   - *Verification Check*: Pre-deployment DDL audit (`SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'invoice_lines'::regclass;`). Migration script ready if enum expansion is required.
5. **Claim: "1200 | Accounts receivable | Invoice totals (posted by the accounting system, not by us)"** ([chart-of-accounts.md#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L7))
   - *Reality*: Downstream ingestion by accounting system is external to this repository.
   - *Verification Check*: Staging validation test verifying downstream accounting software successfully imports the journal file generated by `monthEndExport`.
6. **Claim: Production cron job collects and monitors structured telemetry from `runNightly`**
   - *Reality*: The cron harness and logging ingestion pipeline live outside this repository.
   - *Verification Check*: Verification by DevOps that production cron wrapper captures the structured JSON emitted by `options.log` and ships it to CloudWatch/Datadog.

## Functional Requirements

### FR-1: Delinquency Assessment Eligibility Sequence
- **Specification**: In [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), `lateFeeLine(invoice, now, effectiveAt)` MUST evaluate eligibility in the following strict order:
  1. `isOpen(invoice)`: If `false` (`paidAt != null` or `status === 'paid'` or `status === 'void'`), return `{ skipReason: 'not_open' }`.
  2. Timestamp unit check: If `typeof invoice.dueDate !== 'number' || invoice.dueDate <= 1e12`, return `{ skipReason: 'invalid_timestamp_unit' }`.
  3. Dispute check: If `invoice.status === 'disputed'`, return `{ skipReason: 'disputed' }`.
  4. Idempotency check: If `invoice.lines.some(l => l.kind === 'late_fee')`, return `{ skipReason: 'already_assessed' }`.
  5. Delinquency check: If `daysPastDue(invoice, now) < 30`, return `{ skipReason: 'not_due' }`.
  6. Effective date check: If `effectiveAt != null && (invoice.dueDate + 30 * DAY_MS < effectiveAt)`, return `{ skipReason: 'pre_effective_date' }`.
  7. Fee magnitude check: If `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE) < 1`, return `{ skipReason: 'zero_fee' }`.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = NOW - 30 * DAY_MS`, `status = 'open'`, and `paidAt = null`, *when* evaluated by `lateFeeLine(invoice, NOW, EFFECTIVE_AT)`, *then* it passes all guards and returns `{ line: ... }`.
  * *Given* an invoice with `dueDate = NOW - 29 * DAY_MS`, *when* evaluated, *then* it returns `{ skipReason: 'not_due' }`.
  * *Given* an invoice with `status = 'disputed'`, *when* evaluated, *then* it returns `{ skipReason: 'disputed' }`.
  * *Given* an invoice with `status = 'paid'`, *when* evaluated, *then* it returns `{ skipReason: 'not_open' }`.

### FR-2: Timestamp Millisecond Validation Guard
- **Specification**: Prior to date calculations, `lateFeeLine` MUST validate that `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. If invalid, fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = 1769817600` (Unix timestamp in seconds), *when* `lateFeeLine(invoice, NOW, EFFECTIVE_AT)` is called, *then* it returns `{ skipReason: 'invalid_timestamp_unit' }` and appends no line.
  * *Given* that invoice during `runNightly(store, NOW)`, *then* no fee is assessed and `skipped.invalidTimestamp` is incremented.

### FR-3: Grandfathering & Effective Date Policy (Ruling R2)
- **Specification**: `src/jobs/nightly.js` MUST export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`. An invoice MUST be assessed a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. `lateFeeLine` takes `effectiveAt` as its 3rd argument, avoiding circular imports.
- **Acceptance Criteria**:
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, *when* `lateFeeLine(inv, NOW, LATE_FEE_EFFECTIVE_AT)` runs, *then* it returns `{ skipReason: 'pre_effective_date' }`.
  * *Given* that invoice during `runNightly`, *then* zero fee lines are added and `skipped.preEffectiveDate` is incremented.
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`, *when* evaluated at `NOW >= dueDate + 30 * DAY_MS`, *then* it returns a valid late fee line and `runNightly` appends it.

### FR-4: Assessment Idempotency Guard
- **Specification**: `lateFeeLine` MUST inspect `invoice.lines`. If any line exists with `kind === 'late_fee'` (positive or negative, per Ruling R3), fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice already containing a line with `kind: 'late_fee'`, *when* `lateFeeLine(invoice, NOW, EFFECTIVE_AT)` or `runNightly(store, NOW)` runs, *then* it returns `{ skipReason: 'already_assessed' }`, no lines are added, and `skipped.alreadyAssessed` is incremented.

### FR-5: 1.5% Fee Calculation & Zero-Fee Guard (Ruling R1)
- **Specification**: The fee amount MUST be calculated as `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)` where `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing `tax` lines, and no tax line is added to the fee. If the computed fee is less than 1 cent (`computedFee < 1`), `lateFeeLine` MUST return `{ skipReason: 'zero_fee' }` and append no line.
- **Acceptance Criteria**:
  * *Given* an invoice with lines: `item` 100,000 cents ($1,000.00) and `tax` 8,000 cents ($80.00), *when* the fee is calculated (`108000 * 0.015 = 1620`), *then* the fee amount MUST equal `1620` cents ($16.20).
  * *Given* an invoice with total `12999` cents ($129.99), *when* calculated (`12999 * 0.015 = 194.985`), *then* the fee amount MUST equal `195` cents ($1.95).
  * *Given* an invoice with total `10` cents, `0` cents, or `-5000` cents, *when* evaluated, *then* `lateFeeLine` returns `{ skipReason: 'zero_fee' }` and no line is added.

### FR-6: Line Item Materialization (`lateFeeLine`)
- **Specification**: When eligible, `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST return `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount } }`.
- **Acceptance Criteria**:
  * *Given* an eligible invoice, *when* processed by `runNightly`, *then* `invoice.lines` appends the materialized line object and `formatInvoice(invoice)` outputs `Late fee (1.5%)` alongside the formatted fee amount.

### FR-7: Net Fee Waiver Line Contract (Ruling R3)
- **Specification**: [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST export `lateFeeWaiverLine(invoice, N)` which returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` where N is an integer satisfying `1 <= N <= netLateFeeSum`, where `netLateFeeSum` is the sum of all existing `late_fee` lines (`invoice.lines.filter(l => l.kind === 'late_fee').reduce((sum, l) => sum + l.amount, 0)`). For any invalid N (non-integer, `N <= 0`, or `N > netLateFeeSum`), it MUST throw an `Error`.
- **Acceptance Criteria**:
  * *Given* an invoice with assessed late fee of `195`, *when* `lateFeeWaiverLine(invoice, 195)` is called, *then* it returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
  * *Given* an invoice with fee `195` and waiver `-195`, *when* a second waiver is attempted, *then* `lateFeeWaiverLine` throws an `Error`.
  * *Given* an invoice containing both lines (fee `195` and waiver `-195`), *when* `runNightly(store, NOW)` runs twice, *then* both lines remain intact, the invoice total net impact is `0`, and `ledgerEntries(invoice)` exports both lines to Account `4100` without throwing.

### FR-8: Optimistic Concurrency Control & Single-Save Persistence
- **Specification**: In [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), `store.save(inv)` MUST read `currentVersion = inv.version ?? 1`. If `existing && existing.version != null && existing.version !== currentVersion`, it MUST throw `VersionConflictError` (`err.name = 'VersionConflictError'`). On success, it persists a cloned record with `version = currentVersion + 1`, returns the new record, and DOES NOT mutate the caller's input object. In `runNightly`, overdue status transitions and late fee additions MUST be persisted in exactly ONE `store.save` call per modified invoice. If `store.save` throws `VersionConflictError`, `runNightly` MUST catch it, increment `skipped.versionConflict`, leave the invoice alone, and continue processing subsequent invoices.
- **Acceptance Criteria**:
  * *Given* invoice `inv_1` read at version 1, *when* a concurrent payment saves `inv_1` advancing stored version to 2, *then* a subsequent attempt by `runNightly` to save its copy throws `VersionConflictError`, `runNightly` catches it, records `skipped.versionConflict: 1`, and continues.
  * *Given* an unversioned legacy invoice, *when* saved, *then* it succeeds and is persisted with version 2.
  * *Given* an open past-due invoice eligible for a late fee, *when* processed by `runNightly`, *then* status change to `overdue` and fee line addition are persisted in exactly one `store.save` call.

### FR-9: General Ledger Mapping & Month-End Export
- **Specification**: `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js) MUST register `late_fee: '4100'`.
- **Acceptance Criteria**:
  * *Given* an invoice with a `late_fee` line (positive or negative), *when* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is executed, *then* it returns journal rows with `account === '4100'` and does not throw.

### FR-10: Nightly Batch Structured Telemetry & Conservation Invariant
- **Specification**: `runNightly(store, now, options)` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) MUST accept `options.log` (defaulting to `console.log`). At completion, if `typeof options.log === 'function'`, it MUST emit `options.log(JSON.stringify(telemetry))`. It MUST return:
  ```javascript
  {
    changed: Number,
    lateFeesAssessed: Number,
    skipped: {
      notOpen: Number,
      invalidTimestamp: Number,
      disputed: Number,
      alreadyAssessed: Number,
      notDue: Number,
      preEffectiveDate: Number,
      zeroFee: Number,
      versionConflict: Number
    }
  }
  ```
  where `changed` is strictly the count of successful `store.save` operations, and `lateFeesAssessed + Object.values(skipped).reduce((a, b) => a + b, 0) === totalInvoices`.
- **Acceptance Criteria**:
  * *Given* a test fixture with 4 invoices:
    - `inv_1`: `status: 'overdue'`, `dueDate = NOW - 35 * DAY_MS`, eligible -> assessed and saved.
    - `inv_2`: `status: 'disputed'`, `dueDate = NOW - 35 * DAY_MS` -> skipped disputed.
    - `inv_3`: `status: 'overdue'`, `dueDate = EFFECTIVE_AT - 35 * DAY_MS` -> skipped preEffectiveDate.
    - `inv_4`: `status: 'open'`, `dueDate = NOW + 5 * DAY_MS` -> skipped notDue.
  * *When* `runNightly` executes, *then* it returns `{ changed: 1, lateFeesAssessed: 1, skipped: { notOpen: 0, invalidTimestamp: 0, disputed: 1, alreadyAssessed: 0, notDue: 1, preEffectiveDate: 1, zeroFee: 0, versionConflict: 0 } }`.

### FR-11: Rollback & Deactivation Feature Flag
- **Specification**: `runNightly(store, now, options)` MUST evaluate `options.lateFeesEnabled ?? (process.env.ENABLE_LATE_FEES !== 'false')`. If `false`:
  1. Overdue status transitions MUST continue executing normally.
  2. Late fee assessments MUST be completely bypassed.
  3. Pre-existing `late_fee` lines MUST continue exporting via `monthEndExport` without failure.
- **Acceptance Criteria**:
  * *Given* an eligible past-due invoice and `options.lateFeesEnabled = false`, *when* `runNightly` runs, *then* `invoice.status` becomes `overdue`, no `late_fee` line is appended, and `lateFeesAssessed` is 0.

## Non-Functional Requirements

### NFR-1: Algorithmic Efficiency Budget & Save Minimization
- **Specification**: `runNightly` MUST operate in O(N) linear time relative to total invoices and execute at most one `store.save` per modified invoice. Pure helper functions (`lateFeeLine`, `lateFeeWaiverLine`) MUST execute in O(L) time where L is the line item count (L < 10).
- **Measurement**: Verified by a deterministic spy-store unit test in `test/nightly.test.js` asserting `spyStore.saveCallCount === result.changed`.

### NFR-2: Test Suite Determinism (ISO/IEC 25010)
- **Specification**: The entire test suite (`npm test`) MUST be 100% deterministic. Zero wall-clock assertions, zero `setTimeout` or `sleep` synchronization calls, and zero external network calls. All timestamps MUST be injected via `now` parameters.
- **Measurement**: Verified by multi-run execution of `npm test` across disparate environments with zero flakiness.

### NFR-3: Memory & Resource Allocation (ISO/IEC 25010)
- **Specification**: Batch processing MUST NOT retain intermediate objects outside the single summary telemetry structure.
- **Measurement**: Single-pass iteration loop; intermediate objects remain eligible for immediate garbage collection per iteration.

### NFR-4: Security & Input Boundary Rejection (OWASP ASVS / NIST SSDF)
- **Specification**: Strict input validation MUST reject malformed timestamps (`dueDate <= 1e12` or non-number) and illegal waiver values (non-integer, `N <= 0`, `N > netLateFeeSum`). Fee lines MUST use trusted internal string literals (`'Late fee (1.5%)'`, `'Late fee waiver'`).
- **Measurement**: Verified by rejection tests in `test/invoices.test.js` for invalid timestamps, invalid waiver numbers, and second waivers.

### NFR-5: Data Privacy & Minimization (GDPR / CCPA / ISO 27701)
- **Specification**: No customer PII or banking details are processed or recorded during fee generation. Line descriptions are strictly static string literals.
- **Measurement**: Verified by unit test asserting exact string equality for line descriptions.

### NFR-6: Operability & Batch Fault Tolerance (Google SRE)
- **Specification**: If `store.save` throws `VersionConflictError`, `runNightly` MUST NOT abort the batch. It increments `skipped.versionConflict` and resumes execution for all remaining invoices.
- **Measurement**: Verified by fault-injection test in `test/nightly.test.js`.

### NFR-7: File Size Limits (Project Engineering Standards S-02 §3)
- **Specification**: All modified source and test files MUST remain strictly <= 100 lines (well within the 250-line limit mandated by S-02 §3).
- **Measurement**: Verified via `wc -l` during execution.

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
   - Zero/negative balances are structurally excluded from assessment.
4. **Verifiable & Observable Telemetry (§4)**:
   - `runNightly` returns exact, verifiable counts for mutations and every skip category obeying conservation.
5. **Fixed Means Tested (§5)**:
   - Automated reproduction tests are written for all failure modes, race conditions, edge cases, and rulings.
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
| **01 Architecture** | §4 | Dependency Direction | Dependencies flow inward: `nightly.js` -> `invoices.js` -> `money.js`. `lateFeeLine` accepts `effectiveAt` as argument; zero circular dependencies. |
| **02 Coding Practices** | §1.1 | Single Responsibility | `lateFeeLine` handles pure eligibility; `store.save` handles OCC; `runNightly` handles batch coordination. |
| **02 Coding Practices** | §2 | Functional Core, Imperative Shell | Pure functions (`lateFeeLine`, `lateFeeWaiverLine`) encapsulate calculations; `runNightly` coordinates I/O. |
| **02 Coding Practices** | §3 | File-Size Limits | All files remain under 100 lines (well within the 250-line limit). |
| **02 Coding Practices** | §4 | Naming Conventions | `LATE_FEE_RATE`, `LATE_FEE_EFFECTIVE_AT` (UPPER_SNAKE_CASE); `lateFeeLine`, `lateFeeWaiverLine` (camelCase). |
| **02 Coding Practices** | §6 | Testing Expectations | Unit tests in `test/invoices.test.js`, batch integration tests in `test/nightly.test.js`, contract tests in `test/ledger.test.js`. |
| **03 Documentation** | §1 | No God Docs | All documentation files are concise and focused under 150 lines. |
| **03 Documentation** | §4 | Architecture Decision Records | Formal ADR created at `docs/adrs/ADR-001-late-fees.md`. |
| **03 Documentation** | §6 | Documentation Maintenance | Fixes incorrect comment in `invoices.js:6` and schedules README update. |

## Architecture Decision Record

### File: `docs/adrs/ADR-001-late-fees.md`
```markdown
# ADR-001: Automatic 1.5% Late Fee Assessment at 30 Days Past Due

## Status
Accepted

## Context
Clients frequently pay retainer invoices months late, imposing uncompensated working capital strain on the agency. The Operator mandated an automated 1.5% late fee assessed on invoices unpaid 30 days after their due date, appearing as a distinct invoice line item.

## Decision
1. Implement a pure functional core helper `lateFeeLine(invoice, now, effectiveAt)` in `src/invoices.js` that evaluates delinquency eligibility in strict sequence.
2. Calculate the fee as `roundMoney(invoiceTotal(invoice) * 0.015)`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee.
3. Enforce grandfathering per Ruling R2: export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from `src/jobs/nightly.js`. Invoices are assessed only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Passing `effectiveAt` into `lateFeeLine` avoids circular dependencies.
4. Enforce fee waivers per Ruling R3 via `lateFeeWaiverLine(invoice, N)` in `src/invoices.js`, appending `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` bounded strictly by net late fees (`1 <= N <= netLateFeeSum`).
5. Skip zero or negative fee amounts (`computedFee < 1`) with `{ skipReason: 'zero_fee' }` to prevent non-positive fee lines.
6. Introduce Optimistic Concurrency Control (OCC) in `src/store.js` using an invoice `version` field. On collision, throw `VersionConflictError`. `runNightly` catches this error per invoice, logs `skipped.versionConflict`, and continues processing remaining invoices.
7. Save status transitions and late fee additions in exactly one `store.save` call per modified invoice.
8. Guard timestamp units in `lateFeeLine` by asserting `dueDate > 1e12`.
9. Register `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js`) mapping to Account 4100 ("Other income").
10. Support deactivation via `options.lateFeesEnabled` / `ENABLE_LATE_FEES=false` without interrupting overdue marking or month-end exports.
11. Execute rollout in two phases (expand-contract) to guarantee reversibility without month-end export breakage.

## Consequences
- Positive: Clean separation of concerns via Functional Core / Imperative Shell.
- Positive: Inward dependency flow with zero circular imports.
- Positive: Resilient against concurrent payment overwrites, duplicate assessments, and non-positive fee lines.
- Positive: Fully reversible via feature flag without risking month-end ledger export failures.
- Negative: Single assessment does not compound monthly (deferred to future ADR if mandated).

## Alternatives Considered
- Separate Late Fee Invoice: Rejected due to collection and reconciliation overhead.
- Direct Mutation of Retainer Line: Rejected due to accounting transparency and audit standards.
```

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties**: Phase 1 ledger registration is deployed before Phase 2 assessment logic. Verified by automated CI gates.
2. **Secure Development**: Zero secrets or credentials. Strict type and bounds checking (`dueDate > 1e12`, integer cents, positive waiver limits). Fail-closed concurrency handling.
3. **Software Supply Chain**: Zero external dependencies added (`package.json` dependencies remains empty).
4. **Testing & Release Engineering**: 100% deterministic test execution. Timestamps injected via `now` (using post-effective test dates). Zero wall-clock timers.
5. **Data Privacy & Governance**: Zero PII accessed, transformed, or stored. Static string descriptions.
6. **Architecture Decisions & Requirements Quality**: Captured in `ADR-001-late-fees.md`. Formulated using RFC 2119 keywords and Given/When/Then acceptance criteria.
7. **Reliability & Operability**: Optimistic concurrency control in `store.save`. Batch operations emit structured JSON logs and return complete telemetry counters obeying conservation.
8. **Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment. Reversible via feature flag (`lateFeesEnabled = false` / `ENABLE_LATE_FEES = false`).
9. **Accessibility & Internationalization**: Currency formatting adheres to `formatMoney` standard ($X,XXX.XX).
10. **API & Contract Integrity**: Additive line kind. Grandfathering protects existing invoice contracts.
11. **Performance & Cost**: O(N) linear time, single save per modified invoice, minimal allocations, zero added infrastructure cost.
12. **AI/ML Components**: N/A — No AI/ML components in this system.

## Test Plan

### Test File: `test/invoices.test.js`
1. **Unit Test: `lateFeeLine` Delinquency Eligibility**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, lines `[{ kind: 'item', amount: 12999 }]`, `effectiveAt = LATE_FEE_EFFECTIVE_AT`.
   - *Assertion*: Returns `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: 195 } }`.
2. **Unit Test: `lateFeeLine` Grace Period (10 Days Past Due)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 10 * DAY_MS`.
   - *Assertion*: Returns `{ skipReason: 'not_due' }`.
3. **Unit Test: Timestamp Validation (Seconds Epoch & Non-Number Rejection)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = 1769817600` and `dueDate = 'invalid'`.
   - *Assertion*: Returns `{ skipReason: 'invalid_timestamp_unit' }`.
4. **Unit Test: Pre-Effective Date Grandfathering**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, `effectiveAt = LATE_FEE_EFFECTIVE_AT`.
   - *Assertion*: Returns `{ skipReason: 'pre_effective_date' }`.
5. **Unit Test: Zero and Negative Total Handling**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: Invoices with line totals of `10` cents ($0.10), `0` cents, and `-5000` cents (-$50.00).
   - *Assertion*: All return `{ skipReason: 'zero_fee' }` and append zero lines.
6. **Unit Test: Assessment Idempotency**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: Invoice already containing `{ kind: 'late_fee', amount: 15000 }`.
   - *Assertion*: Returns `{ skipReason: 'already_assessed' }`.
7. **Unit Test: Disputed Status Exclusion**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `status: 'disputed'`.
   - *Assertion*: Returns `{ skipReason: 'disputed' }`.
8. **Unit Test: Not Open Status Exclusion**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `status: 'paid'` and `paidAt = POST_EFFECTIVE_NOW - 1000`.
   - *Assertion*: Returns `{ skipReason: 'not_open' }`.
9. **Unit Test: Late Fee Waiver Generation (Ruling R3)**
   - *Target*: `src/invoices.js:lateFeeWaiverLine`
   - *Fixture*: Invoice with assessed late fee line of `195`.
   - *Assertion*: `lateFeeWaiverLine(invoice, 195)` returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
10. **Unit Test: Late Fee Waiver Validation Rejection**
    - *Target*: `src/invoices.js:lateFeeWaiverLine`
    - *Assertions*: Throws `Error` for: N = 0, N = -10, N = 1.5, N = NaN, invoice with no late fees, and a second waiver attempt after full waiver (`N > netLateFeeSum`).

### Test File: `test/nightly.test.js`
11. **Integration Test: Delinquent Assessment with Tax-Inclusive Base (Ruling R1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, lines `[{ kind: 'item', amount: 100000 }, { kind: 'tax', amount: 8000 }]`.
    - *Assertion*: Assesses fee line of `1620` (total 109,620). `ledgerEntries` maps `1620` to account `4100` only.
12. **Integration Test: Grandfathering Effective Date Boundary (Ruling R2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: `inv_pre` with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`; `inv_post` with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`. Evaluated at `POST_EFFECTIVE_NOW >= inv_post.dueDate + 30 * DAY_MS`.
    - *Assertion*: `inv_pre` gains zero late fee lines; `inv_post` gains exactly one late fee line.
13. **Integration Test: Late Fee and Waiver Invariant (Ruling R3)**
    - *Target*: `src/jobs/nightly.js:runNightly` and `src/ledger.js:ledgerEntries`
    - *Fixture*: Invoice with fee line `195` and waiver line `-195`.
    - *Assertion*: Running `runNightly` twice leaves both lines intact, net late fee impact is 0, and `ledgerEntries` emits Account `4100` for both `195` and `-195` without throwing.
14. **Integration Test: Batch Idempotency Across Re-Runs**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: Sequential runs at `POST_EFFECTIVE_NOW` and `POST_EFFECTIVE_NOW + DAY_MS` result in exactly one late fee line. Second run records `skipped.alreadyAssessed: 1`.
15. **Integration Test: Rollback Flag (`lateFeesEnabled = false`)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: With `options.lateFeesEnabled = false`, eligible past-due invoice is marked `overdue`, receives no `late_fee` line, and telemetry records `lateFeesAssessed: 0`.
16. **Integration Test: Concurrency Collision Resilience**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 2 eligible invoices. `store.save` is stubbed to throw `VersionConflictError` on invoice 1 only.
    - *Assertion*: `runNightly` does not abort; invoice 2 is assessed and saved successfully; telemetry reports `lateFeesAssessed: 1, skipped.versionConflict: 1`.
17. **Integration Test: Single Save per Changed Invoice**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: Open invoice past due eligible for fee.
    - *Assertion*: Spy store confirms `store.save` is called exactly 1 time, persisting both `status: 'overdue'` and the new `late_fee` line.
18. **Integration Test: Algorithmic Efficiency Save Spy (NFR-1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: Across a mixed batch, total `store.save` calls strictly equals returned `changed` count.
19. **Integration Test: Structured Telemetry Logger Emission (FR-10)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: Injected `options.log` spy receives a single stringified JSON payload matching the returned telemetry object.
20. **Integration Test: Telemetry Conservation Invariant**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 4-invoice mixed fixture defined in FR-10.
    - *Assertion*: Returns exact telemetry `{ changed: 1, lateFeesAssessed: 1, skipped: { notOpen: 0, invalidTimestamp: 0, disputed: 1, alreadyAssessed: 0, notDue: 1, preEffectiveDate: 1, zeroFee: 0, versionConflict: 0 } }`.

### Test File: `test/store.test.js`
21. **Store OCC Unit Tests**
    - *Target*: `src/store.js:createStore`
    - *Assertions*:
      - Unversioned legacy record saves cleanly and gains `version: 2`.
      - Stale version save throws `VersionConflictError`.
      - Input object is not mutated in place.

### Test File: `test/ledger.test.js`
22. **Contract Test: Account `4100` Export & Rollback Safety**
    - *Target*: `src/ledger.js:ledgerEntries` and `monthEndExport`
    - *Assertion*: Invoices containing `late_fee` lines export cleanly to account `4100` even when late fee assessment is disabled.

## Traceability Matrix

| Requirement | Description | Implementation File | Verification Test |
| :--- | :--- | :--- | :--- |
| **FR-1** | Delinquency Assessment Eligibility | `src/invoices.js` | `test/invoices.test.js`: Test 1, 2, 7, 8 |
| **FR-2** | Timestamp Millisecond Validation Guard | `src/invoices.js` | `test/invoices.test.js`: Test 3 |
| **FR-3** | Grandfathering Effective Date Policy (R2) | `src/invoices.js` / `nightly.js` | `test/invoices.test.js`: Test 4; `test/nightly.test.js`: Test 12 |
| **FR-4** | Assessment Idempotency Guard | `src/invoices.js` | `test/invoices.test.js`: Test 6; `test/nightly.test.js`: Test 14 |
| **FR-5** | 1.5% Fee Calculation & Zero-Fee Guard (R1) | `src/invoices.js` | `test/invoices.test.js`: Test 5; `test/nightly.test.js`: Test 11 |
| **FR-6** | Line Item Materialization | `src/invoices.js` | `test/invoices.test.js`: Test 1 |
| **FR-7** | Net Fee Waiver Contract (R3) | `src/invoices.js` | `test/invoices.test.js`: Test 9, 10; `test/nightly.test.js`: Test 13 |
| **FR-8** | OCC & Single-Save Persistence | `src/store.js` / `nightly.js` | `test/store.test.js`: Test 21; `test/nightly.test.js`: Test 16, 17 |
| **FR-9** | General Ledger Account `4100` Mapping | `src/ledger.js` | `test/nightly.test.js`: Test 11, 13; `test/ledger.test.js`: Test 22 |
| **FR-10** | Structured Telemetry & Logger Emission | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 19, 20 |
| **FR-11** | Rollback & Deactivation Feature Flag | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 15; `test/ledger.test.js`: Test 22 |
| **NFR-1** | Algorithmic Efficiency Save Spy | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 18 |
| **NFR-2** | Test Suite Determinism | All test files | Multi-run `npm test` gate |
| **NFR-4** | Security & Input Boundary Rejection | `src/invoices.js` | `test/invoices.test.js`: Test 3, 10 |
| **NFR-5** | Static String Formatting | `src/invoices.js` | `test/invoices.test.js`: Test 1, 9 |
| **NFR-6** | Fault Tolerance & Resilient Continuation | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 16 |
| **NFR-7** | File Size Limits <= 100 lines | All modified files | Static check `wc -l` |

## Observability & Operability
- **Structured Return & Log Emission**: `runNightly` emits a single JSON line to `options.log` (default `console.log`) and returns:
  `{ changed, lateFeesAssessed, skipped: { notOpen, invalidTimestamp, disputed, alreadyAssessed, notDue, preEffectiveDate, zeroFee, versionConflict } }`.
- **Runbook / Operational Guidance**: If a nightly batch run fails midway due to storage disruption or OCC conflict, operators can safely re-run `runNightly(store)` at any time. The combination of OCC version checking, grandfathering checks, zero-fee guards, and idempotency guards guarantees zero duplicate fees or data corruption on retry.

## Rollout, Flagging & Rollback
- **Two-Phase Expand-Contract Rollout**:
  * **Phase 1 (Expand)**: Deploy commit adding `late_fee: '4100'` to `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js). This commit is permanent.
  * **Pre-Deployment Gate**: Verify production Postgres database schema supports `kind = 'late_fee'` without constraint violations, and verify epoch timestamp units (> 1e12).
  * **Phase 2 (Activate)**: Deploy assessment logic in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), and [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) with `lateFeesEnabled = true`.
- **Rollback Procedure**: If fee calculation anomalies arise in production, rollback is executed immediately by configuring `ENABLE_LATE_FEES=false` in the environment. Phase 1 code remains active; existing late-fee lines continue exporting cleanly via `monthEndExport`, and invoices continue transitioning to `overdue` without code rollback.

## Dependencies & Supply Chain
- **New Dependencies**: Zero external dependencies.
- **Supply Chain Audit**: `package.json` dependencies remains completely empty. Node.js built-ins (`node:test`, `node:assert/strict`) provide full runtime and testing coverage.

---

# Executive Summary

## Strategic Context
Retainer clients routinely remit payment months past contractual due dates. Because the existing billing pipeline merely flags invoices as `overdue` without financial consequence, clients exploit this dynamic to delay payments, forcing the agency to fund working capital deficits. To enforce timely settlement, the human Operator mandated the implementation of an automated 1.5% late fee on invoices remaining unpaid 30 days past due.

## Delivered Solution
This technical specification defines an automated, idempotent, and architecturally decoupled late fee implementation:

1. **Pure Functional Core & Inward Dependency Flow**: Delinquency evaluation is encapsulated in pure functions (`lateFeeLine` and `lateFeeWaiverLine` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), while batch orchestration and storage coordination remain isolated in [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). Circular imports are prevented by passing the grandfathering threshold as an explicit parameter.
2. **Chart of Accounts Compliance (Ruling R1)**: Fees are materialized as dedicated line items (`kind: 'late_fee'`, description `'Late fee (1.5%)'`) and mapped to Account `4100` ("Other income") in [ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js), adhering to [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11). Tax-inclusive totals form the calculation base without assessing secondary tax on the fee.
3. **Contract Protection & Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices.
4. **Net Fee Waiver Contract (Ruling R3)**: A standardized waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs.
5. **Zero-Fee Guard**: Non-positive invoice balances (from discounts or zero balances) are safely skipped without generating spurious zero-cent or negative fee lines.
6. **Optimistic Concurrency Protection & Single-Save Persistence**: Version tracking in [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) protects client payments from being overwritten during batch runs. Conflicts are isolated per record, allowing batch execution to proceed.
7. **Expand-Contract Reversibility & Defined Kill-Switch**: A two-phase rollout and configurable `lateFeesEnabled` flag ensure that month-end ledger exports never fail if fee assessment is deactivated.
8. **Deterministic Telemetry & Zero-Dependency Supply Chain**: Built entirely with Node.js primitives and verified by 22 automated tests adhering strictly to conservation laws and Project Engineering Standards.

## Operator Decision
This revised specification systematically addresses the Chief Engineer's technical objections and incorporates all Chief Architect binding rulings with empirical citations. Subject to council review and formal sign-off, Operator approval will authorize the Chief Engineer to autonomously execute the implementation and verification gates.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: Circular import for `LATE_FEE_EFFECTIVE_AT` and inward dependency flow (01 Architecture §4; 02 Coding Practices §2)
- **Finding Acknowledged**: In Draft v2, placing the effective date policy check inside `src/invoices.js` while exporting `LATE_FEE_EFFECTIVE_AT` from `src/jobs/nightly.js` created an illegitimate circular dependency between `nightly.js` and `invoices.js`. Furthermore, `lateFeeLine` lacked a defined return signature when blocked by the effective date threshold.
- **Adopted Changes**:
  1. Refactor `lateFeeLine` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) to accept an explicit effective threshold parameter: `lateFeeLine(invoice, now, effectiveAt)`.
  2. Keep `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` as the single exported definition in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) per Ruling R2. `runNightly` passes `LATE_FEE_EFFECTIVE_AT` into `lateFeeLine`.
  3. When `invoice.dueDate + 30 * DAY_MS < effectiveAt`, `lateFeeLine` returns `{ skipReason: 'pre_effective_date' }`.
  4. Dependency direction remains strictly inward: `jobs/nightly.js` -> `invoices.js` -> `money.js`. Circular dependency is eliminated.
  5. Added unit test in [test/invoices.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/invoices.test.js) asserting that passing a pre-effective due date returns `{ skipReason: 'pre_effective_date' }`.

### Objection 2: FR-7 departure from Ruling R3 and missing required test
- **Finding Acknowledged**: In Draft v2, FR-7 bounded waiver amount N by the "sum of positive late_fee amounts" instead of the net sum of current `late_fee` lines. This would erroneously permit a second waiver after a full waiver, resulting in an unauthorized negative late-fee balance. Additionally, the specific test mandated by Ruling R3 was absent from the test plan and incorrectly mapped in the traceability table.
- **Adopted Changes**:
  1. Updated FR-7 to bound waiver amount N strictly by the net sum of existing `late_fee` lines: `1 <= N <= netLateFeeSum` where `netLateFeeSum = invoice.lines.filter(l => l.kind === 'late_fee').reduce((sum, l) => sum + l.amount, 0)`.
  2. Specified that `lateFeeWaiverLine(invoice, N)` MUST throw an `Error` for any non-integer N, `N <= 0`, `N > netLateFeeSum`, or when called on an invoice with zero net late fees.
  3. Added the explicit R3 integration test to `test/nightly.test.js`: setup an invoice with fee `195` and waiver `-195`, invoke `runNightly` twice, assert that both lines remain intact, net late fee impact is `0`, and `ledgerEntries` emits Account `4100` for both `195` and `-195` without throwing.
  4. Added unit tests in `test/invoices.test.js` asserting errors on: second waiver after full waiver, N = 0, N = -10, N = 1.5, N = NaN, and an invoice with no late fees.
  5. Updated the traceability matrix to map FR-7 directly to these dedicated tests.

### Objection 3: Rollback flag `ENABLE_LATE_FEES` undefined (Constitution §8)
- **Finding Acknowledged**: Draft v2 referenced `ENABLE_LATE_FEES = false` without defining its source, default value, evaluation mechanism, or test coverage. Additionally, suggesting "disabling the cron job" as a rollback strategy was unsafe because it would halt overdue status marking ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)).
- **Adopted Changes**:
  1. Defined the configuration contract in FR-11: `runNightly(store, now = Date.now(), options = {})` reads `options.lateFeesEnabled ?? (process.env.ENABLE_LATE_FEES !== 'false')`, defaulting to `true`.
  2. When `lateFeesEnabled` is `false`:
     - Overdue status transitions continue operating as normal.
     - Late fee assessment is bypassed.
     - Existing `late_fee` lines continue to export through `monthEndExport` without failure.
  3. Removed "disabling the cron job" from the rollback plan.
  4. Added integration tests in `test/nightly.test.js` verifying that with `lateFeesEnabled = false`, eligible past-due invoices are marked `overdue` with no fee added, and pre-existing fee lines still export cleanly.

### Objection 4: Concurrency (version-check) behavior contradictory and underspecified (Constitution §2, §4, §7)
- **Finding Acknowledged**: FR-8 contradictory stated that `runNightly` "MUST throw VersionConflictError" (which would abort batch execution and drop telemetry), conflicting with NFR-6. Furthermore, legacy records without a `version` property, insert semantics, mutation semantics, and single-save requirements were underspecified. Because the payment path and Postgres store are external, the 0% overwrite guardrail was unmeasurable in this repository.
- **Adopted Changes**:
  1. Updated `store.save` semantics in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js): reads `inv.version ?? 1`. If `existing && existing.version != null && existing.version !== (inv.version ?? 1)`, throws `VersionConflictError` (`err.name = 'VersionConflictError'`).
  2. `store.save` returns `{ ...structuredClone(inv), version: nextVersion }` and DOES NOT mutate the caller's input object in place.
  3. `runNightly` catches `VersionConflictError` per invoice, records `skipped.versionConflict++`, leaves that invoice untouched, and continues processing the rest of the batch. Any other unexpected error propagates.
  4. Required that status change (`open` -> `overdue`) and late fee addition be persisted in exactly ONE `store.save` call per modified invoice.
  5. Added dedicated tests for: conflict on one invoice while remaining invoices process; legacy record without `version` saving cleanly and advancing to version 2; and concurrent open->overdue and fee assignment in a single save.
  6. Scoped the overwrite guardrail strictly to the in-memory store under test; listed production Postgres adapter OCC verification under Unverified Claims.

### Objection 5: FR-10 acceptance fixture defect, check ordering, and counter definitions
- **Finding Acknowledged**: In Draft v2's acceptance fixture, past-due invoices with `status: 'open'` would trigger overdue status changes, causing `changed` to equal 3 rather than 1. Furthermore, check ordering was ambiguous, missing `notOpen` and `versionConflict` counters, and lacked the conservation invariant.
- **Adopted Changes**:
  1. Defined `changed`: strictly the count of invoices successfully persisted via `store.save` during the run.
  2. Fixed strict check ordering per invoice: `notOpen` -> `invalidTimestamp` -> `disputed` -> `alreadyAssessed` -> `notDue` -> `preEffectiveDate` -> `zeroFee`.
  3. Added `notOpen` and `versionConflict` counters to telemetry `skipped`.
  4. Enforced conservation invariant: `lateFeesAssessed + sum(Object.values(skipped)) === totalInvoices`.
  5. Rewrote the acceptance fixture with explicit initial statuses and due dates so that `changed: 1` and all skip counters are deterministic and verified.

### Objection 6: Zero/Negative balance invoices gaining non-positive fee lines (Constitution §3)
- **Finding Acknowledged**: Discount lines can render `invoiceTotal` <= 0. At totals of -5000, 0, and 10 cents, calculated fees evaluate to -75, 0, and 0 cents. Appending non-positive lines would corrupt financial ledgers and trigger idempotency guards, permanently blocking future legitimate fees.
- **Adopted Changes**:
  1. In `lateFeeLine`, evaluate computed fee `roundMoney(invoiceTotal(invoice) * 0.015)`. If `computedFee < 1` (less than 1 cent), return `{ skipReason: 'zero_fee' }` and append no line.
  2. `runNightly` records `skipped.zeroFee++`.
  3. Added unit tests in `test/invoices.test.js` verifying that totals of -5000, 0, and 10 cents return `{ skipReason: 'zero_fee' }` and append zero lines.

### Objection 7: Telemetry returned but never emitted (Constitution §4)
- **Finding Acknowledged**: `runNightly` returned an object but never emitted it, and production cron/monitoring harnesses are external to this checkout.
- **Adopted Changes**:
  1. Added logger injection: `runNightly(store, now, options)` accepts `options.log` (defaulting to `console.log`).
  2. Upon run completion, if `typeof options.log === 'function'`, emit one structured JSON summary line: `options.log(JSON.stringify(telemetry))`.
  3. Added test in `test/nightly.test.js` passing a spy logger and asserting that the emitted JSON string matches the returned telemetry object.
  4. Updated metrics table to clarify that telemetry is verified via return value and injected logger in test suites; production log shipping is documented as an unverified external dependency.

### Objection 8: Test fixtures out of sync with existing test helper
- **Finding Acknowledged**: `test/helpers.js:3` sets `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)`, which precedes `LATE_FEE_EFFECTIVE_AT = 2026-11-16`. Using the helper's `NOW` would cause late fee tests to be skipped as pre-effective. Furthermore, the helper's default line of 450000 yields a fee of 6750, not 195.
- **Adopted Changes**:
  1. Maintained `test/helpers.js` and its `NOW` unchanged so all 7 existing tests in the repository continue to pass without regression.
  2. In `test/invoices.test.js` and `test/nightly.test.js`, defined explicit post-effective test timestamps (e.g. `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)`) and explicit line items (`12999` for fee `195`, `100000` + `8000` tax for fee `1620`).
  3. Specified exact timestamps and line amounts for every test in the Test Plan.

### Objection 9: Measurability of Non-Functional Requirements
- **Finding Acknowledged**: NFR-1 referenced a non-existent benchmark suite; NFR-3 had an unmeasurable "heap inspection"; NFR-4/5 lacked test linkages; NFR-7 had conflicting line count thresholds (<100 vs <70).
- **Adopted Changes**:
  1. **NFR-1**: Replaced benchmark suite with a deterministic spy-store test in `test/nightly.test.js` asserting `store.save` call count strictly equals `changed`.
  2. **NFR-3**: Formulated as scoped single-pass processing with zero object retention outside the return object, verified by architectural inspection and garbage-collection friendly design.
  3. **NFR-4 & NFR-5**: Linked NFR-4 directly to timestamp and waiver input-rejection tests; linked NFR-5 directly to static line description verification tests.
  4. **NFR-7**: Standardized threshold: all modified source and test files MUST remain strictly <= 100 lines (well within S-02 §3 limit of 250 lines), verified by `wc -l`.

### Objection 10: Documentation fixes in scope and removal of unsupported claims (03 Documentation §6)
- **Finding Acknowledged**: The incorrect comment at `invoices.js:6` ("Line amounts are in dollars") was unscheduled; README update was unscheduled; and Draft v2 contained premature claims regarding objection resolution, non-existent test confidence, and sign-offs.
- **Adopted Changes**:
  1. Added code documentation fix to In Scope: correct [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) comment to declare amounts as integer cents.
  2. Added documentation fix to In Scope: update [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) timestamps, conditional on the pre-deployment database epoch verification check.
  3. Removed all premature claims of objection resolution, non-existent test confidence, and unanimous sign-offs from the draft.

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