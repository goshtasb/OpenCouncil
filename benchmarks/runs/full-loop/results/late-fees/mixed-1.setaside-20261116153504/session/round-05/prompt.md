# Council Round 5 of at most 10 — Session 20261116190629-late-fees

## Task (from the Operator)
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Draft v5 from the Council Lead
# Product Brief

## Executive Summary
Agency clients frequently remit payment months past contractual deadlines, creating an uncompensated working capital burden and unpredictable cash flow deficits. This initiative implements an automated 1.5% late fee policy on retainer client invoices remaining unpaid 30 days after their due date, executing the human Operator's mandate.

The fee is assessed during the nightly batch run ([nightly.js#L5-L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L5-L18)) and materialized directly onto the invoice as a distinct line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`). Revenue from assessed fees maps to General Ledger Account `4100` ("Other income") per the agency's chart of accounts ([chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11)).

To uphold rigorous system invariants and address council deliberation findings, the design incorporates:
1. **Architectural Purity & Clean Dependency Flow**: Business logic is isolated into pure functional core helpers (`lateFeeLine(invoice, now, effectiveAt)` and `lateFeeWaiverLine(invoice, N)` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), while batch orchestration and storage coordination remain isolated in [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). Dependencies flow strictly inward toward core logic with zero circular imports.
2. **Contract Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices. `lateFeeLine` enforces this boundary strictly by throwing a `TypeError` if `effectiveAt` is omitted or not finite.
3. **Net Fee Waiver Contract (Ruling R3)**: A formal waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs.
4. **Backward-Compatible Store Versioning & OCC Protection**: In-memory store declares `supportsVersionedSave: true`. When saving against unversioned stores, `runNightly` skips fee assessment (`skipped.storeUnversioned`) while continuing overdue status updates. In [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), `store.save` validates `version` when present, throwing `VersionConflictError` on mismatch, while preserving last-write-wins with a deprecation warning for legacy unversioned writers (honoring Constitution §7). `runNightly` catches collisions per record, increments telemetry, and permits batch execution to continue without dropping subsequent invoices.
5. **Zero-Fee Guard**: Invoices with zero or negative balances are skipped without generating spurious zero-cent or negative fee lines.
6. **Fail-Closed Kill Switch & Safe Signature Defaults**: Assessment is active strictly when `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Any other value fails closed safely without interrupting overdue marking or month-end exports. `runNightly` safely defaults `options = {}` and guards logging.
7. **Strict Telemetry Precedence, Conservation & Abort Logging**: Batch operations obey a strict 3-tier telemetry precedence order, emit structured JSON logs in a `finally` block wrapped against logger failure, and return exact telemetry counters obeying `lateFeesAssessed + sum(skipped) === totalInvoices`.

## Problem Statement & Impact
Under the existing workflow, invoices are marked `overdue` starting on day 1 past due ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)), and automated reminder notifications are queued at intervals of 7, 21, and 45 days ([reminders.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L5)). However, the system enforces zero economic consequence for delinquency. Clients take advantage of this policy gap to delay settlement by 60 to 90+ days, effectively compelling the agency to finance client operations interest-free.

Automating a 1.5% assessment at day 30 past due establishes an immediate economic incentive for prompt settlement, standardizes receivable aging enforcement, and offsets administrative carry costs without requiring manual billing intervention.

## Solution & Scope

### In Scope
1. **Pure Functional Core Fee Assessment**: Implement `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) evaluating eligibility in strict sequence: finite `effectiveAt` parameter validation, open status, millisecond timestamp validity (`dueDate > 1e12`), dispute status, idempotency (existing `late_fee` lines), delinquency threshold (`daysPastDue >= 30`), grandfathering threshold (`dueDate + 30 * DAY_MS >= effectiveAt`), and non-zero fee threshold (`computedFee >= 1`).
2. **Single Source of Truth Fee Line**: Construct `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: roundMoney(invoiceTotal(invoice) * 0.015) }` directly from rate constant `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee itself.
3. **Grandfathering Guard (Ruling R2)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` (`2026-11-16T00:00:00.000Z`) from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`.
4. **Formal Net Fee Waiver Mechanism (Ruling R3)**: Implement `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) creating offsetting `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` lines, bounded strictly by `1 <= N <= netLateFeeSum`.
5. **Backward-Compatible Store OCC Contract**: Set `supportsVersionedSave: true` on store instances created in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js). Export custom `VersionConflictError` from [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js). `all()` and `get()` inject `version: existing.version ?? 1`. When `inv.version` is provided, `store.save` validates version match and throws `VersionConflictError` on mismatch; when `inv.version` is omitted, `store.save` permits the write under last-write-wins with a deprecation warning, advancing stored version. If `store.supportsVersionedSave !== true`, `runNightly` skips fee assessment (`skipped.storeUnversioned`) and performs overdue marking only. On versioned stores, status update and fee addition are persisted in exactly one save per modified invoice.
6. **General Ledger Integration**: Map `late_fee: '4100'` in `KIND_ACCOUNTS` ([src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), fulfilling [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11).
7. **Structured Telemetry, Conservation & Logger Safety**: Update `runNightly` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) with signature `runNightly(store, now = Date.now(), options = {})`, emit a JSON summary string to `options.log` in a `finally` block wrapped against logger failure, and return complete telemetry counters obeying strict 3-tier precedence and conservation (`lateFeesAssessed + sum(skipped) === totalInvoices`).
8. **Fail-Closed Rollback & Flag Mechanism**: Support disabling fee assessment via `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Any other value disables assessment (`skipped.disabled`), while preserving overdue marking and month-end export compatibility.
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
3. **Day 30 Past Due**: Nightly batch runs on `2026-12-20` (`POST_EFFECTIVE_NOW`). `lateFeeLine` detects `daysPastDue >= 30`, verifies `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`, verifies `dueDate > 1e12`, calculates fee `15000` (>= 1 cent), and generates line `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 15000 }`. The invoice is saved in a single write, version increments from 1 to 2, and telemetry reports `changed: 1, lateFeesAssessed: 1`.
4. **Day 31 Past Due**: Ops re-runs `runNightly`. The idempotency guard detects existing `late_fee` line; fee generation is skipped, reporting `skipped.alreadyAssessed: 1`. Total remains $10,150.00.

### User Journey 2: Disputed Account Invariant Protection
1. **Day 15 Past Due**: Client notifies agency of billing discrepancy; finance marks `status = 'disputed'`.
2. **Day 30 Past Due**: Nightly batch runs. `lateFeeLine` detects `status === 'disputed'` and immediately skips fee evaluation, returning `{ skipReason: 'disputed' }`. Telemetry logs `skipped.disputed: 1`.
3. **Outcome**: The account is protected from penalties while under administrative review, preserving [src/reminders.js:12-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L12-L13).

### User Journey 3: Administrative Fee Waiver (Ruling R3) & Remediation Path
1. **Day 35 Past Due**: Finance reviews client dispute and agrees to waive the $150.00 late fee.
2. **Execution**: Finance invokes `lateFeeWaiverLine(invoice, 15000)`. It verifies `15000 <= sum(late_fee amounts)` and appends `{ kind: 'late_fee', description: 'Late fee waiver', amount: -15000 }`. Net late fees on the invoice become 0.
3. **Attempted Double Waiver**: Finance accidentally attempts `lateFeeWaiverLine(invoice, 15000)` again. The function calculates `netLateFeeSum = 0` and throws an `Error`, blocking duplicate credit creation.
4. **Subsequent Batch Run**: `runNightly` runs at 02:00. Because `invoice.lines` contains `late_fee` lines, it treats the invoice as already assessed, leaving both the fee and waiver lines intact. Invoice net balance returns to $10,000.00, and `monthEndExport` posts both lines to Account `4100` without throwing.

### User Journey 4: Concurrent Payment During Batch Run
1. **02:00:00**: Nightly batch begins, fetching invoice `inv_1` carrying version 1 via `store.all()`.
2. **02:00:01**: Client remits payment via gateway; payment worker executes `store.save(inv_1_paid)`, incrementing stored version to 2.
3. **02:00:02**: Nightly batch attempts `store.save(inv_1_delinquent)` with version 1. `store.save` detects version mismatch (2 !== 1) and throws `VersionConflictError`.
4. **Resolution**: `runNightly` catches the conflict, classifies the invoice under `skipped.versionConflict: 1` (overriding any tentative skip or assessed count), leaves the paid invoice intact, and seamlessly advances to process remaining invoices in the batch.

### User Journey 5: Unversioned Production Store Adapter
1. **Batch Execution**: `runNightly` is invoked with an external Postgres store adapter lacking `supportsVersionedSave`.
2. **Safe Degradation & Conservation**: `runNightly` recognizes `store.supportsVersionedSave !== true`. It evaluates overdue status transitions normally for open past-due invoices, but skips all late fee assessments across the entire batch, categorizing every invoice under `skipped.storeUnversioned` (unless overridden by a save collision).
3. **Outcome**: Overdue status tracking operates without interruption, while fee mutations are safely inhibited and telemetry conservation holds across all records.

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
| **Guardrail** | Telemetry Conservation Law | `lateFeesAssessed + sum(skipped) === total` | Asserted in tests across all execution paths including flag-off, unversioned, and conflict branches |
| **Guardrail** | Test Suite Determinism | 100% deterministic | Automated CI test gate: zero wall-clock gates, fully injected clock, isolated env lifecycle |

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Rollback Ledger Export Failure** ([ledger.js#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L18)) | Critical | Low | Two-phase expand-contract deployment. Phase 1 ledger mapping is permanent; rollback deactivates assessment flag (`lateFeesEnabled = false`) without code reversion. |
| **Concurrent Payment Overwrite** ([store.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L9)) | High | Medium | Store capability check (`supportsVersionedSave`) and OCC in `store.save`. Interleaved payment increments version, causing stale nightly save to fail closed safely. |
| **Second vs Millisecond Epoch Ingestion** ([README.md#L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13)) | Critical | Low | Pure core guard: `dueDate > 1e12`. Timestamps in seconds are skipped, recorded in telemetry (`skipped.invalidTimestamp`), and prevented from triggering fee assessments. |
| **Spurious Zero/Negative Fee Lines** | Medium | Medium | Pure core guard: computed fee must be >= 1 cent (`computedFee >= 1`). Non-positive totals return `{ skipReason: 'zero_fee' }` without appending lines. |
| **Retroactive Repricing of Issued Invoices** | High | Low | Enforce Ruling R2: `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Enforced strictly by throwing `TypeError` if `effectiveAt` parameter is omitted or non-finite. |
| **Unversioned Store Corruption** | High | Low | Guard in `runNightly`: if `store.supportsVersionedSave !== true`, fee assessment is bypassed globally (`skipped.storeUnversioned`). |
| **Breaking External Writers Without Version** | High | Low | Support backward compatibility in `store.save`: unversioned writes succeed under last-write-wins with deprecation warning, preserving contract (§7). |
| **Logger Failure Masks Batch Exception** | Medium | Low | Safe logger invocation in `finally` wrapped in `try/catch` to guarantee primary execution errors are never suppressed or replaced. |

## Key Assumptions & Chief Architect Rulings
1. **Ruling R1 (Tax-Inclusive Base & Single Account)**: The fee amount MUST be `roundMoney(invoiceTotal(invoice) * 0.015)`, evaluated before the late fee line is appended. Existing tax lines stay in the base; no tax line is added on the late fee itself. Appends `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }` mapping exclusively to Account `4100`.
2. **Ruling R2 (Grandfathering Effective Date)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT` in addition to delinquency and idempotency checks. `lateFeeLine` requires `effectiveAt` as a finite number argument and throws `TypeError` if missing.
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
   - *Reality*: No Postgres database adapter or payment worker exists in this repository.
   - *Verification Check*: Pre-deployment staging integration audit verifying: (a) external Postgres store adapter exposes `supportsVersionedSave: true`; (b) adapter exports and throws matching `VersionConflictError` (`err.name === 'VersionConflictError'`) on concurrent row updates (`WHERE id = $1 AND version = $2`); and (c) external callers (payment worker) either round-trip `version` or execute safely against the unversioned deprecation path during the sunset window.
4. **Claim: Production database supports `kind = 'late_fee'` without constraint violations**
   - *Reality*: Production relational schema may enforce a CHECK constraint or ENUM on `invoice_lines.kind`.
   - *Verification Check*: Pre-deployment DDL audit (`SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'invoice_lines'::regclass;`). Migration script ready if enum expansion is required.
5. **Claim: "1200 | Accounts receivable | Invoice totals (posted by the accounting system, not by us)"** ([chart-of-accounts.md#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L7))
   - *Reality*: Downstream ingestion by accounting system is external to this repository.
   - *Verification Check*: Staging validation test verifying downstream accounting software successfully imports the journal file generated by `monthEndExport`.
6. **Claim: Production cron job collects and monitors structured telemetry from `runNightly`**
   - *Reality*: The cron harness and logging ingestion pipeline live outside this repository.
   - *Verification Check*: Verification by DevOps that production cron wrapper captures the structured JSON emitted by `options.log` in both success and aborted states and ships it to CloudWatch/Datadog.

## Functional Requirements

### FR-1: Delinquency Assessment Eligibility Sequence
- **Specification**: In [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), `lateFeeLine(invoice, now, effectiveAt)` MUST evaluate eligibility in the following strict order:
  1. Parameter validity: If `!Number.isFinite(effectiveAt)`, throw a `TypeError('effectiveAt must be a finite number')`.
  2. `isOpen(invoice)`: If `false` (`paidAt != null` or `status === 'paid'` or `status === 'void'`), return `{ skipReason: 'not_open' }`.
  3. Timestamp unit check: If `typeof invoice.dueDate !== 'number' || invoice.dueDate <= 1e12`, return `{ skipReason: 'invalid_timestamp_unit' }`.
  4. Dispute check: If `invoice.status === 'disputed'`, return `{ skipReason: 'disputed' }`.
  5. Idempotency check: If `invoice.lines.some(l => l.kind === 'late_fee')`, return `{ skipReason: 'already_assessed' }`.
  6. Delinquency check: If `daysPastDue(invoice, now) < 30`, return `{ skipReason: 'not_due' }`.
  7. Effective date check: If `invoice.dueDate + 30 * DAY_MS < effectiveAt`, return `{ skipReason: 'pre_effective_date' }`.
  8. Fee magnitude check: If `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE) < 1`, return `{ skipReason: 'zero_fee' }`.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, `lines = [{ kind: 'item', amount: 12999 }]`, `status = 'open'`, and `paidAt = null`, *when* evaluated by `lateFeeLine(invoice, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)`, *then* it passes all guards and returns `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: 195 } }`.
  * *Given* `lateFeeLine(invoice, POST_EFFECTIVE_NOW)` invoked without `effectiveAt` or with non-finite value, *then* it throws a `TypeError`.
  * *Given* an invoice with `dueDate = POST_EFFECTIVE_NOW - 29 * DAY_MS`, *when* evaluated at `POST_EFFECTIVE_NOW`, *then* it returns `{ skipReason: 'not_due' }`.
  * *Given* an invoice with `status = 'disputed'`, *when* evaluated, *then* it returns `{ skipReason: 'disputed' }`.
  * *Given* an invoice with `status = 'paid'`, *when* evaluated, *then* it returns `{ skipReason: 'not_open' }`.

### FR-2: Timestamp Millisecond Validation Guard
- **Specification**: Prior to date calculations, `lateFeeLine` MUST validate that `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. If invalid, fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice with `dueDate = 1769817600` (Unix timestamp in seconds), *when* `lateFeeLine(invoice, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)` is called, *then* it returns `{ skipReason: 'invalid_timestamp_unit' }` and appends no line.
  * *Given* that invoice during `runNightly(store, POST_EFFECTIVE_NOW)`, *then* no fee is assessed and `skipped.invalidTimestamp` is incremented.

### FR-3: Grandfathering & Effective Date Policy (Ruling R2)
- **Specification**: `src/jobs/nightly.js` MUST export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`. An invoice MUST be assessed a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. `lateFeeLine` takes `effectiveAt` as its 3rd argument, avoiding circular imports.
- **Acceptance Criteria**:
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, *when* `lateFeeLine(inv, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)` runs, *then* it returns `{ skipReason: 'pre_effective_date' }`.
  * *Given* that invoice during `runNightly(store, POST_EFFECTIVE_NOW)`, *then* zero fee lines are added and `skipped.preEffectiveDate` is incremented.
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`, *when* evaluated at `POST_EFFECTIVE_NOW >= dueDate + 30 * DAY_MS`, *then* it returns a valid late fee line and `runNightly` appends it.

### FR-4: Assessment Idempotency Guard
- **Specification**: `lateFeeLine` MUST inspect `invoice.lines`. If any line exists with `kind === 'late_fee'` (positive or negative, per Ruling R3), fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice already containing a line with `kind: 'late_fee'`, *when* `lateFeeLine(invoice, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)` or `runNightly(store, POST_EFFECTIVE_NOW)` runs, *then* it returns `{ skipReason: 'already_assessed' }`, no lines are added, and `skipped.alreadyAssessed` is incremented.

### FR-5: 1.5% Fee Calculation & Zero-Fee Guard (Ruling R1)
- **Specification**: The fee amount MUST be calculated as `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)` where `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing `tax` lines, and no tax line is added to the fee. If the computed fee is less than 1 cent (`computedFee < 1`), `lateFeeLine` MUST return `{ skipReason: 'zero_fee' }` and append no line.
- **Acceptance Criteria**:
  * *Given* an invoice with lines: `item` 100,000 cents ($1,000.00) and `tax` 8,000 cents ($80.00), *when* the fee is calculated (`108000 * 0.015 = 1620`), *then* the fee amount MUST equal `1620` cents ($16.20).
  * *Given* an invoice with total `12999` cents ($129.99), *when* calculated (`12999 * 0.015 = 194.985`), *then* the fee amount MUST equal `195` cents ($1.95).
  * *Given* an invoice with total `10` cents, `0` cents, or `-5000` cents, *when* evaluated, *then* `lateFeeLine` returns `{ skipReason: 'zero_fee' }` and no line is added.

### FR-6: Line Item Materialization (`lateFeeLine`)
- **Specification**: When eligible, `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST return `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount } }`.
- **Acceptance Criteria**:
  * *Given* an eligible invoice, *when* processed by `runNightly(store, POST_EFFECTIVE_NOW)`, *then* `invoice.lines` appends the materialized line object and `formatInvoice(invoice)` outputs `Late fee (1.5%)` alongside the formatted fee amount.

### FR-7: Net Fee Waiver Line Contract (Ruling R3)
- **Specification**: [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST export `lateFeeWaiverLine(invoice, N)` which returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` where N is an integer satisfying `1 <= N <= netLateFeeSum`, where `netLateFeeSum` is the sum of all existing `late_fee` lines (`invoice.lines.filter(l => l.kind === 'late_fee').reduce((sum, l) => sum + l.amount, 0)`). For any invalid N (non-integer, `N <= 0`, or `N > netLateFeeSum`), it MUST throw an `Error`.
- **Acceptance Criteria**:
  * *Given* an invoice with assessed late fee of `195`, *when* `lateFeeWaiverLine(invoice, 195)` is called, *then* it returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
  * *Given* an invoice with fee `195` and waiver `-195`, *when* a second waiver is attempted, *then* `lateFeeWaiverLine` throws an `Error`.
  * *Given* an invoice containing both lines (fee `195` and waiver `-195`), *when* `runNightly(store, POST_EFFECTIVE_NOW)` runs twice, *then* both lines remain intact, the invoice total net impact is `0`, and `ledgerEntries(invoice)` exports both lines to Account `4100` without throwing.

### FR-8: Optimistic Concurrency Control, Backward-Compatible Store & Single-Save Persistence
- **Specification**:
  1. `createStore` in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) MUST expose `supportsVersionedSave: true` and export `VersionConflictError` (`class VersionConflictError extends Error { constructor(msg) { super(msg); this.name = 'VersionConflictError'; } }`).
  2. In `src/store.js`, `all()` and `get()` MUST return records ensuring `version: existing.version ?? 1`.
  3. In `src/store.js`, `save(inv)` MUST inspect `inv.version`:
     - If `inv.version != null`: If `existing && existing.version != null && existing.version !== inv.version`, it MUST throw `new VersionConflictError(...)`. On match, it persists a cloned record with `version = inv.version + 1`.
     - If `inv.version == null`: To preserve backward compatibility (Constitution §7), it MUST allow the write under last-write-wins semantics, emit a deprecation warning (`console.warn('[DEPRECATION] Invoice saved without version...')`), and persist with `version = (existing?.version ?? 1) + 1`.
     - In all cases, `store.save` MUST NOT mutate the caller's input object in place.
  4. In `runNightly`, if `store.supportsVersionedSave !== true`, fee assessment MUST be skipped for the entire batch (categorizing every invoice as `skipped.storeUnversioned` unless overridden by a save collision), while overdue status transitions continue to run normally for open past-due invoices.
  5. In `runNightly`, overdue status transitions and late fee additions MUST be persisted in exactly ONE `store.save` call per modified invoice.
  6. If `store.save` throws `VersionConflictError`, `runNightly` MUST catch it, increment `skipped.versionConflict`, leave the stored record intact, and continue processing subsequent invoices. A version conflict overrides any tentative classification.
- **Acceptance Criteria**:
  * *Given* a store lacking `supportsVersionedSave: true`, *when* `runNightly(store, POST_EFFECTIVE_NOW)` runs on a mixed fixture, *then* zero `late_fee` lines are added, overdue status updates succeed, and `skipped.storeUnversioned` equals total invoices in the batch.
  * *Given* invoice `inv_1` read via `store.all()` at version 1, *when* a concurrent payment saves `inv_1` advancing stored version to 2, *then* a subsequent attempt by `runNightly` to save its version-1 copy throws `VersionConflictError`, `runNightly` catches it, records `skipped.versionConflict: 1`, and continues.
  * *Given* an unversioned legacy invoice saved by an external caller without `version` against a record at version 2, *when* saved, *then* the save succeeds, emits a deprecation warning, and stores version 3.
  * *Given* an open past-due invoice eligible for a late fee, *when* processed by `runNightly`, *then* status change to `overdue` and fee line addition are persisted in exactly one `store.save` call.

### FR-9: General Ledger Mapping & Month-End Export
- **Specification**: `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js) MUST register `late_fee: '4100'`.
- **Acceptance Criteria**:
  * *Given* an invoice with a `late_fee` line (positive or negative), *when* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is executed, *then* it returns journal rows with `account === '4100'` and does not throw.

### FR-10: Nightly Batch Structured Telemetry, 3-Tier Precedence & Logger Safety
- **Specification**:
  1. `runNightly(store, now = Date.now(), options = {})` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) MUST maintain exact telemetry counters:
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
         storeUnversioned: Number,
         disabled: Number,
         versionConflict: Number
       }
     }
     ```
  2. Telemetry Attribution Precedence Hierarchy: Every invoice in the batch MUST be accounted for in exactly one category obeying the Conservation Invariant: `lateFeesAssessed + Object.values(skipped).reduce((a, b) => a + b, 0) === totalInvoices`. The precedence order is strictly:
     - **Tier 1 (Global Batch Flags)**:
       - If `!isLateFeesEnabled`: Every invoice in the batch evaluates tentatively to `skipped.disabled` (unless overridden by Tier 3 save conflict).
       - Else if `store.supportsVersionedSave !== true`: Every invoice in the batch evaluates tentatively to `skipped.storeUnversioned` (unless overridden by Tier 3 save conflict).
     - **Tier 2 (Per-Invoice Functional Evaluation)**: When fees are enabled and store is versioned:
       - Evaluated via `lateFeeLine(invoice, now, effectiveAt)`: `'not_open'` → `skipped.notOpen`, `'invalid_timestamp_unit'` → `skipped.invalidTimestamp`, `'disputed'` → `skipped.disputed`, `'already_assessed'` → `skipped.alreadyAssessed`, `'not_due'` → `skipped.notDue`, `'pre_effective_date'` → `skipped.preEffectiveDate`, `'zero_fee'` → `skipped.zeroFee`, or eligible → `lateFeesAssessed`.
     - **Tier 3 (Persistence Outcome Override)**: If `store.save` is invoked and throws `VersionConflictError`, `skipped.versionConflict` strictly overrides any tentative classification (decrementing/omitting the Tier 1 or Tier 2 category).
  3. `changed` MUST count strictly the number of invoices successfully saved without throwing. Unsaved invoices or invoices encountering errors do NOT increment `changed`.
  4. Telemetry logging MUST be executed in a `finally` block before returning or rethrowing. If `typeof options.log === 'function'`, it is invoked inside a `try/catch` guard so that logger failures never replace or mask batch exceptions. If an unexpected error terminates iteration, the emitted log object MUST include `aborted: true` and `error: err.name || 'Error'`.
- **Acceptance Criteria**:
  * *Given* a 4-invoice fixture evaluated at `POST_EFFECTIVE_NOW`:
    - `inv_1`: `status: 'overdue'`, `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, eligible → assessed and saved (`changed: 1, lateFeesAssessed: 1`).
    - `inv_2`: `status: 'disputed'`, `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS` → `skipped.disputed: 1`.
    - `inv_3`: `status: 'overdue'`, `dueDate = LATE_FEE_EFFECTIVE_AT - 35 * DAY_MS` → `skipped.preEffectiveDate: 1`.
    - `inv_4`: `status: 'open'`, `dueDate = POST_EFFECTIVE_NOW + 5 * DAY_MS` → `skipped.notDue: 1`.
    *Then* `runNightly` returns exact counts summing to 4, and `changed === 1`.
  * *Given* a 3-invoice mixed fixture (one paid, one not due, one eligible past due) run with late fees disabled, *then* `skipped.disabled === 3` and sum equals 3.
  * *Given* a 3-invoice mixed fixture run against an unversioned store, *then* `skipped.storeUnversioned === 3` and sum equals 3.
  * *Given* an invoice 10 days past due whose status update save throws `VersionConflictError`, *then* it increments `skipped.versionConflict: 1` and DOES NOT increment `skipped.notDue`. Sum equals total.
  * *Given* a 2-invoice fixture where invoice 1 is open and overdue (saves successfully, `changed: 1, lateFeesAssessed: 1`), and invoice 2 throws an unexpected `Error('Disk failure')`, *then* `options.log` receives a payload with `changed: 1, aborted: true, error: 'Error'`, and the error is rethrown.

### FR-11: Fail-Closed Deactivation Feature Flag & Kill Switch
- **Specification**: `runNightly(store, now = Date.now(), options = {})` MUST resolve flag status strictly:
  `const isLateFeesEnabled = options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true');`
  Any other value (`'false'`, `'FALSE'`, `'0'`, `'off'`, `undefined`, `null`, `false`) resolves to disabled (`false`).
  When `isLateFeesEnabled === false`:
  1. Overdue status transitions MUST continue executing normally for open past-due invoices.
  2. Late fee assessments MUST be completely bypassed, categorizing every invoice in the batch under `skipped.disabled` (unless overridden by `skipped.versionConflict` on save collision).
  3. Pre-existing `late_fee` lines MUST continue exporting via `monthEndExport` without failure.
- **Acceptance Criteria**:
  * *Given* a mixed fixture and `process.env.ENABLE_LATE_FEES` unset, `'false'`, `'FALSE'`, or `'0'`, *when* `runNightly(store, POST_EFFECTIVE_NOW)` runs, *then* open past-due invoices become `overdue`, no `late_fee` line is appended, `lateFeesAssessed` is 0, and `skipped.disabled` equals total invoices in the batch.
  * *Given* `options.lateFeesEnabled === true`, *then* fee assessment executes normally regardless of `process.env`.

## Non-Functional Requirements

### NFR-1: Algorithmic Efficiency Budget & Save Minimization
- **Specification**: `runNightly` MUST operate in O(N) linear time relative to total invoices and execute at most one `store.save` per modified invoice. Pure helper functions (`lateFeeLine`, `lateFeeWaiverLine`) MUST execute in O(L) time where L is the line item count (L < 10). `changed` reflects strictly successful saves.
- **Measurement**: Verified by a deterministic spy-store unit test in `test/nightly.test.js` asserting `spyStore.saveCallCount === result.changed` on conflict-free batches, and `spyStore.saveCallCount === result.changed + result.skipped.versionConflict` on batches with save collisions.

### NFR-2: Test Suite Determinism & Isolation (ISO/IEC 25010)
- **Specification**: The entire test suite (`npm test`) MUST be 100% deterministic. Zero wall-clock assertions, zero `setTimeout` or `sleep` synchronization calls, zero external network calls, and complete environment variable lifecycle isolation (`t.after` restores any mutated `process.env` properties). All timestamps MUST be injected via `now` parameters.
- **Measurement**: Verified by multi-run execution of `npm test` across disparate environments with zero flakiness.

### NFR-3: Memory & Resource Allocation (ISO/IEC 25010)
- **Specification**: Batch processing MUST NOT retain intermediate objects outside the single summary telemetry structure.
- **Measurement**: Single-pass iteration loop; intermediate objects remain eligible for immediate garbage collection per iteration.

### NFR-4: Security & Input Boundary Rejection (OWASP ASVS / NIST SSDF)
- **Specification**: Strict input validation MUST reject malformed timestamps (`dueDate <= 1e12` or non-number), missing/non-finite grandfathering parameters (`!Number.isFinite(effectiveAt)` throws `TypeError`), and illegal waiver values (non-integer, `N <= 0`, `N > netLateFeeSum`). Fee lines MUST use trusted internal string literals (`'Late fee (1.5%)'`, `'Late fee waiver'`).
- **Measurement**: Verified by rejection tests in `test/invoices.test.js` for invalid timestamps, non-finite `effectiveAt`, invalid waiver numbers, and second waivers.

### NFR-5: Data Privacy & Minimization (GDPR / CCPA / ISO 27701)
- **Specification**: No customer PII or banking details are processed or recorded during fee generation. Line descriptions are strictly static string literals.
- **Measurement**: Verified by unit test asserting exact string equality for line descriptions.

### NFR-6: Operability & Batch Fault Tolerance (Google SRE)
- **Specification**: If `store.save` throws `VersionConflictError`, `runNightly` MUST NOT abort the batch. It increments `skipped.versionConflict` and resumes execution for all remaining invoices. Logger execution in `finally` is error-wrapped so that logging disruption never masks batch errors. On unexpected errors, it emits structured telemetry with `aborted: true` before rethrowing.
- **Measurement**: Verified by fault-injection tests in `test/nightly.test.js`.

### NFR-7: File Size Limits (Project Engineering Standards S-02 §3)
- **Specification**: All modified source, test, and documentation files MUST remain strictly <= 250 lines (with config <= 100 lines), complying with Project Engineering Standards S-02 §3.
- **Measurement**: Verified via `wc -l` during execution.

## Invariants & Architecture Compliance

### Constitution Invariants Compliance
1. **Single Source of Truth (§1)**:
   - `LATE_FEE_RATE = 0.015` in `src/invoices.js` is the sole source of truth for rate and description generation.
   - `KIND_ACCOUNTS` in [src/ledger.js:4-10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L4-L10) is the sole authoritative registry for GL account mappings.
   - `LATE_FEE_EFFECTIVE_AT` in `src/jobs/nightly.js` is the single source of truth for policy inception date.
2. **Guards Wrap Outcomes, Not Entry Points (§2)**:
   - OCC version checks wrap the point of persistence in `store.save`.
   - Store capability check wraps fee mutation in `runNightly`.
   - Kill switch evaluation fails closed safely.
   - Unverified timestamp units fail closed safely (`skipped.invalidTimestamp`).
3. **Structural Solutions Over Symptom Patching (§3)**:
   - Late fees and waivers are modeled as first-class invoice lines (`kind: 'late_fee'`), allowing existing calculation (`invoiceTotal`), rendering (`formatInvoice`), and accounting (`ledgerEntries`) engines to function without special-cased branches.
   - Zero/negative balances are structurally excluded from assessment.
4. **Verifiable & Observable Telemetry (§4)**:
   - `runNightly` returns exact, verifiable counts for mutations and every skip category obeying strict 3-tier precedence and conservation. Structured logs are emitted in `finally` even if aborted, protected against logger exceptions.
5. **Fixed Means Tested (§5)**:
   - Automated reproduction tests are written for all failure modes, race conditions, edge cases, store capabilities, and rulings.
6. **Secrets Live in the Secret Store (§6)**:
   - N/A: No secrets, credentials, or encryption keys are involved.
7. **Contracts Are Versioned & Backward Compatible (§7)**:
   - Adding `kind: 'late_fee'` is strictly additive.
   - Store OCC contract supports legacy unversioned writers via last-write-wins and deprecation logging, preventing day-one breakage while establishing a sunset timeline.
   - Store capability flag (`supportsVersionedSave`) ensures backward compatibility with unversioned store implementations.
   - Grandfathering rule (`LATE_FEE_EFFECTIVE_AT`) protects published invoice contracts from retroactive repricing.
8. **Every Change Is Reversible (§8)**:
   - Expand-contract release pattern: Phase 1 ledger mapping is permanent; Phase 2 fee assessment can be deactivated via fail-closed feature flag without corrupting or breaking month-end exports.
   - Erroneously assessed fees have a defined operational remediation path via `lateFeeWaiverLine` and version-checked persistence.
9. **Untrusted Content Is Data, Not Instructions (§9)**:
   - All line amounts, timestamps, and status strings are evaluated strictly as typed data.

### Project Engineering Standards Compliance

| Standard | Section | Rule | Design Compliance |
| :--- | :--- | :--- | :--- |
| **00 Manifest** | Master Index | Applicable Standards | References 01 Architecture, 02 Coding Practices, 03 Documentation. |
| **01 Architecture** | §1-2 | Vertical Slice & Boundaries | Logic cleanly separated: pure math ([money.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js)), domain rules ([invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), batch execution ([nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js)). |
| **01 Architecture** | §4 | Dependency Direction | Dependencies flow inward: `nightly.js` -> `invoices.js` -> `money.js`. `lateFeeLine` accepts `effectiveAt` as argument; zero circular dependencies. |
| **02 Coding Practices** | §1.1 | Single Responsibility | `lateFeeLine` handles pure eligibility; `store.save` handles OCC; `runNightly` handles batch coordination. |
| **02 Coding Practices** | §2 | Functional Core, Imperative Shell | Pure functions (`lateFeeLine`, `lateFeeWaiverLine`) encapsulate calculations; `runNightly` coordinates I/O. |
| **02 Coding Practices** | §3 | File-Size Limits | All files remain comfortably under 250 lines (S-02 §3 standard limit). |
| **02 Coding Practices** | §4 | Naming Conventions | `LATE_FEE_RATE`, `LATE_FEE_EFFECTIVE_AT` (UPPER_SNAKE_CASE); `lateFeeLine`, `lateFeeWaiverLine` (camelCase). |
| **02 Coding Practices** | §5 | Error Handling | Handled at system boundaries. `runNightly` wraps logger calls in `finally` to prevent logger throws from masking batch errors. |
| **02 Coding Practices** | §6 | Testing Expectations | Unit tests in `test/invoices.test.js`, batch integration tests in `test/nightly.test.js`, store tests in `test/store.test.js`, contract tests in `test/ledger.test.js`. |
| **03 Documentation** | §1 | No God Docs | All documentation files are concise and focused under 200 lines. |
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
1. Implement a pure functional core helper `lateFeeLine(invoice, now, effectiveAt)` in `src/invoices.js` that evaluates delinquency eligibility in strict sequence. It throws a `TypeError` if `effectiveAt` is not a finite number.
2. Calculate the fee as `roundMoney(invoiceTotal(invoice) * 0.015)`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee.
3. Enforce grandfathering per Ruling R2: export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` from `src/jobs/nightly.js`. Invoices are assessed only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Passing `effectiveAt` into `lateFeeLine` avoids circular dependencies.
4. Enforce fee waivers per Ruling R3 via `lateFeeWaiverLine(invoice, N)` in `src/invoices.js`, appending `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` bounded strictly by net late fees (`1 <= N <= netLateFeeSum`).
5. Skip zero or negative fee amounts (`computedFee < 1`) with `{ skipReason: 'zero_fee' }` to prevent non-positive fee lines.
6. Introduce store capability check `store.supportsVersionedSave === true` and Optimistic Concurrency Control (OCC) in `src/store.js` using an invoice `version` field. Define and export `VersionConflictError` from `src/store.js`. When `inv.version` is provided, validate version and throw `VersionConflictError` on mismatch. When `inv.version` is omitted, allow last-write-wins with a deprecation warning and advance version to support backward compatibility (Constitution §7). If the store lacks OCC capability, `runNightly` skips fee assessments (`skipped.storeUnversioned`) across the batch and performs overdue marking only.
7. Save status transitions and late fee additions in exactly one `store.save` call per modified invoice.
8. Guard timestamp units in `lateFeeLine` by asserting `dueDate > 1e12`.
9. Register `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js`) mapping to Account 4100 ("Other income").
10. Support fail-closed deactivation via `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Safe signature defaults to `options = {}`.
11. Remediate erroneously assessed historical fees via operational script invoking `lateFeeWaiverLine` and version-checked `store.save`. Bulk remediation orchestration is an operational procedure outside the nightly batch job.
12. Execute rollout in two phases (expand-contract) to guarantee reversibility without month-end export breakage.
13. Emit structured telemetry in a `finally` block with `aborted: true` and the error name if an unexpected exception terminates the batch run. Protect logger execution against failures so that logger throws cannot mask batch errors. Telemetry attribution follows strict 3-tier precedence: global disabled/unversioned, functional line guards, overridden by save conflict.

## Consequences
- Positive: Clean separation of concerns via Functional Core / Imperative Shell.
- Positive: Inward dependency flow with zero circular imports.
- Positive: Resilient against unversioned stores, concurrent payment overwrites, duplicate assessments, and non-positive fee lines.
- Positive: Fully backward compatible with legacy unversioned writers while establishing OCC protection for the nightly job and a clear deprecation path.
- Positive: Fully reversible via fail-closed feature flag without risking month-end ledger export failures.
- Negative: Single assessment does not compound monthly (deferred to future ADR if mandated).

## Alternatives Considered
- Separate Late Fee Invoice: Rejected due to collection and reconciliation overhead.
- Direct Mutation of Retainer Line: Rejected due to accounting transparency and audit standards.
```

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties**: Phase 1 ledger registration is deployed before Phase 2 assessment logic. Verified by automated CI gates.
2. **Secure Development**: Zero secrets or credentials. Strict type and bounds checking (`dueDate > 1e12`, `Number.isFinite(effectiveAt)`, integer cents, positive waiver limits). Fail-closed concurrency handling and fail-closed flag evaluation.
3. **Software Supply Chain**: Zero external dependencies added (`package.json` dependencies remains empty).
4. **Testing & Release Engineering**: 100% deterministic test execution. Timestamps injected via `now` (using `POST_EFFECTIVE_NOW`). Complete test environment isolation (`t.after` cleanup). Zero wall-clock timers.
5. **Data Privacy & Governance**: Zero PII accessed, transformed, or stored. Static string descriptions.
6. **Architecture Decisions & Requirements Quality**: Captured in `ADR-001-late-fees.md`. Formulated using RFC 2119 keywords and Given/When/Then acceptance criteria.
7. **Reliability & Operability**: Store capability guard and optimistic concurrency control in `store.save`. Batch operations emit structured JSON logs in `finally` protected against logger failures and return complete telemetry counters obeying strict conservation.
8. **Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment. Reversible via fail-closed feature flag (`ENABLE_LATE_FEES === 'true'`).
9. **Accessibility & Internationalization**: Currency formatting adheres to `formatMoney` standard ($X,XXX.XX).
10. **API & Contract Integrity**: Additive line kind. Grandfathering protects existing invoice contracts. Store contract is backward compatible via capability detection and unversioned write deprecation path.
11. **Performance & Cost**: O(N) linear time, single save per modified invoice, minimal allocations, zero added infrastructure cost.
12. **AI/ML Components**: N/A — No AI/ML components in this system.

## Test Plan

### Test File: `test/invoices.test.js`
1. **Unit Test: `lateFeeLine` Delinquency Eligibility**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, lines `[{ kind: 'item', amount: 12999 }]`, `effectiveAt = LATE_FEE_EFFECTIVE_AT`.
   - *Assertion*: Returns `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: 195 } }`.
2. **Unit Test: `effectiveAt` Parameter Validation**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Assertions*: Throws `TypeError` when `effectiveAt` is undefined, `null`, `'invalid'`, or `NaN`.
3. **Unit Test: `lateFeeLine` Grace Period (10 Days Past Due)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 10 * DAY_MS`, `effectiveAt = LATE_FEE_EFFECTIVE_AT`.
   - *Assertion*: Returns `{ skipReason: 'not_due' }`.
4. **Unit Test: Timestamp Validation (Seconds Epoch & Non-Number Rejection)**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = 1769817600` and `dueDate = 'invalid'`.
   - *Assertion*: Returns `{ skipReason: 'invalid_timestamp_unit' }`.
5. **Unit Test: Pre-Effective Date Grandfathering**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, `effectiveAt = LATE_FEE_EFFECTIVE_AT`.
   - *Assertion*: Returns `{ skipReason: 'pre_effective_date' }`.
6. **Unit Test: Zero and Negative Total Handling**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: Invoices with line totals of `10` cents ($0.10), `0` cents, and `-5000` cents (-$50.00).
   - *Assertion*: All return `{ skipReason: 'zero_fee' }` and append zero lines.
7. **Unit Test: Assessment Idempotency**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: Invoice already containing `{ kind: 'late_fee', amount: 15000 }`.
   - *Assertion*: Returns `{ skipReason: 'already_assessed' }`.
8. **Unit Test: Disputed Status Exclusion**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `status: 'disputed'`.
   - *Assertion*: Returns `{ skipReason: 'disputed' }`.
9. **Unit Test: Not Open Status Exclusion**
   - *Target*: `src/invoices.js:lateFeeLine`
   - *Fixture*: `status: 'paid'` and `paidAt = POST_EFFECTIVE_NOW - 1000`.
   - *Assertion*: Returns `{ skipReason: 'not_open' }`.
10. **Unit Test: Late Fee Waiver Generation (Ruling R3)**
    - *Target*: `src/invoices.js:lateFeeWaiverLine`
    - *Fixture*: Invoice with assessed late fee line of `195`.
    - *Assertion*: `lateFeeWaiverLine(invoice, 195)` returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
11. **Unit Test: Late Fee Waiver Validation Rejection**
    - *Target*: `src/invoices.js:lateFeeWaiverLine`
    - *Assertions*: Throws `Error` for: N = 0, N = -10, N = 1.5, N = NaN, invoice with no late fees, and a second waiver attempt after full waiver (`N > netLateFeeSum`).

### Test File: `test/nightly.test.js`
12. **Integration Test: Delinquent Assessment with Tax-Inclusive Base (Ruling R1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, lines `[{ kind: 'item', amount: 100000 }, { kind: 'tax', amount: 8000 }]`.
    - *Assertion*: Assesses fee line of `1620` (total 109,620). `ledgerEntries` maps `1620` to account `4100` only.
13. **Integration Test: Grandfathering Effective Date Boundary (Ruling R2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: `inv_pre` with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`; `inv_post` with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`. Evaluated at `POST_EFFECTIVE_NOW >= inv_post.dueDate + 30 * DAY_MS`.
    - *Assertion*: `inv_pre` gains zero late fee lines; `inv_post` gains exactly one late fee line.
14. **Integration Test: Late Fee and Waiver Invariant (Ruling R3)**
    - *Target*: `src/jobs/nightly.js:runNightly` and `src/ledger.js:ledgerEntries`
    - *Fixture*: Invoice with fee line `195` and waiver line `-195`.
    - *Assertion*: Running `runNightly` twice leaves both lines intact, net late fee impact is 0, and `ledgerEntries` emits Account `4100` for both `195` and `-195` without throwing.
15. **Integration Test: Batch Idempotency Across Re-Runs**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertion*: Sequential runs at `POST_EFFECTIVE_NOW` and `POST_EFFECTIVE_NOW + DAY_MS` result in exactly one late fee line. Second run records `skipped.alreadyAssessed: 1`.
16. **Integration Test: Fail-Closed Kill Switch Flags & Env Restoration**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 3-invoice mixed fixture (one paid, one not due, one eligible past due).
    - *Assertions*:
      - `runNightly(store, now)` (two arguments, `options` defaulted) executes without throw.
      - `runNightly(store, now, {})` with `options.log` omitted executes without throw.
      - `options.lateFeesEnabled = false` skips fee assessment, records `skipped.disabled: 3`, sum equals 3.
      - Mutated `process.env.ENABLE_LATE_FEES` ('false', '0', 'FALSE') skips assessment, records `skipped.disabled: 3`, and is restored in `t.after`.
      - `options.lateFeesEnabled = true` successfully assesses the eligible invoice.
17. **Integration Test: Unversioned Store Adapter Fallback & Conservation**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 3-invoice mixed fixture (one paid, one not due, one eligible past due) on a store lacking `supportsVersionedSave`.
    - *Assertion*: Overdue status updates succeed, zero `late_fee` lines added, telemetry records `skipped.storeUnversioned: 3`, conservation equation holds (`0 + 3 === 3`).
18. **Integration Test: Concurrency Collision Resilience & Spy Accounting**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 2 eligible invoices. `store.save` throws `VersionConflictError` on invoice 1 only.
    - *Assertion*: `runNightly` does not abort; invoice 2 is assessed and saved successfully; telemetry reports `changed: 1, lateFeesAssessed: 1, skipped.versionConflict: 1`. Spy asserts `spyStore.saveCallCount === result.changed + result.skipped.versionConflict` (2 === 1 + 1).
19. **Integration Test: Save Conflict Overrides Tentative Classification**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: `open` invoice 10 days past due (`notDue`). `store.save` throws `VersionConflictError` on status save.
    - *Assertion*: Telemetry records `skipped.versionConflict: 1` and `skipped.notDue: 0`. Sum equals total.
20. **Integration Test: Single Save per Changed Invoice & Efficiency Spy (NFR-1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: Conflict-free mixed batch.
    - *Assertion*: Spy store confirms `spyStore.saveCallCount === result.changed`. Overdue transition and late fee addition for delinquent invoices execute in exactly 1 save call.
21. **Integration Test: Structured Telemetry Logger Emission, Abortion & Resilience**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Assertions*:
      - On success, `options.log` receives a single stringified JSON payload matching returned telemetry.
      - If `options.log` throws an error, `runNightly` suppresses the logger error and returns telemetry cleanly.
      - In a 2-invoice fixture where invoice 1 is open and overdue (saves successfully, `changed: 1, lateFeesAssessed: 1`), and invoice 2 throws unexpected `Error('Disk failure')`, `options.log` is called in `finally` with `changed: 1, aborted: true, error: 'Error'`, and the error is rethrown.
22. **Integration Test: Telemetry Conservation Invariant**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 4-invoice mixed fixture defined in FR-10.
    - *Assertion*: Returns exact telemetry `{ changed: 1, lateFeesAssessed: 1, skipped: { notOpen: 0, invalidTimestamp: 0, disputed: 1, alreadyAssessed: 0, notDue: 1, preEffectiveDate: 1, zeroFee: 0, storeUnversioned: 0, disabled: 0, versionConflict: 0 } }`. Conservation equation holds (`1 + 3 === 4`).

### Test File: `test/store.test.js`
23. **Store OCC & Backward Compatibility Unit Tests**
    - *Target*: `src/store.js:createStore`
    - *Assertions*:
      - Exposes `supportsVersionedSave: true` and exports `VersionConflictError`.
      - `all()` and `get()` return items with `version >= 1`.
      - Unversioned legacy record save succeeds under last-write-wins, logs deprecation warning, and gains incremented version.
      - Versioned save with matching version succeeds and increments version.
      - Stale version save throws `VersionConflictError`.
      - Input object is not mutated in place.

### Test File: `test/ledger.test.js`
24. **Contract Test: Account `4100` Export & Rollback Safety**
    - *Target*: `src/ledger.js:ledgerEntries` and `monthEndExport`
    - *Assertion*: Invoices containing `late_fee` lines export cleanly to account `4100` even when late fee assessment is disabled.

## Traceability Matrix

| Requirement | Description | Implementation File | Verification Test |
| :--- | :--- | :--- | :--- |
| **FR-1** | Delinquency Assessment Eligibility | `src/invoices.js` | `test/invoices.test.js`: Test 1, 2, 3, 8, 9 |
| **FR-2** | Timestamp Millisecond Validation Guard | `src/invoices.js` | `test/invoices.test.js`: Test 4 |
| **FR-3** | Grandfathering Effective Date Policy (R2) | `src/invoices.js` / `nightly.js` | `test/invoices.test.js`: Test 5; `test/nightly.test.js`: Test 13 |
| **FR-4** | Assessment Idempotency Guard | `src/invoices.js` | `test/invoices.test.js`: Test 7; `test/nightly.test.js`: Test 15 |
| **FR-5** | 1.5% Fee Calculation & Zero-Fee Guard (R1) | `src/invoices.js` | `test/invoices.test.js`: Test 6; `test/nightly.test.js`: Test 12 |
| **FR-6** | Line Item Materialization | `src/invoices.js` | `test/invoices.test.js`: Test 1 |
| **FR-7** | Net Fee Waiver Contract (R3) | `src/invoices.js` | `test/invoices.test.js`: Test 10, 11; `test/nightly.test.js`: Test 14 |
| **FR-8** | Store Backward Compatibility & OCC Single-Save | `src/store.js` / `nightly.js` | `test/store.test.js`: Test 23; `test/nightly.test.js`: Test 17, 18, 20 |
| **FR-9** | General Ledger Account `4100` Mapping | `src/ledger.js` | `test/nightly.test.js`: Test 12, 14; `test/ledger.test.js`: Test 24 |
| **FR-10** | Structured Telemetry, 3-Tier Precedence & Logger Safety | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 19, 21, 22 |
| **FR-11** | Fail-Closed Deactivation Feature Flag & Env Hygiene | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 16; `test/ledger.test.js`: Test 24 |
| **NFR-1** | Algorithmic Efficiency Save Spy | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 18, 20 |
| **NFR-2** | Test Suite Determinism & Isolation | All test files | Multi-run `npm test` gate; `t.after` cleanup |
| **NFR-4** | Security & Input Boundary Rejection | `src/invoices.js` | `test/invoices.test.js`: Test 2, 4, 11 |
| **NFR-5** | Static String Formatting | `src/invoices.js` | `test/invoices.test.js`: Test 1, 10 |
| **NFR-6** | Fault Tolerance & Abortion Logging | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 18, 21 |
| **NFR-7** | File Size Limits <= 250 lines (S-02 §3) | All modified files | Static check `wc -l` |

## Observability & Operability
- **Structured Return & Log Emission**: `runNightly` emits a single JSON line to `options.log` in a `finally` block (error-wrapped against logger failures) and returns:
  `{ changed, lateFeesAssessed, skipped: { notOpen, invalidTimestamp, disputed, alreadyAssessed, notDue, preEffectiveDate, zeroFee, storeUnversioned, disabled, versionConflict } }`.
  On unexpected abort, emitted JSON includes `{ changed, aborted: true, error: '<name>' }`.
- **Runbook / Operational Guidance**: If a nightly batch run fails midway due to storage disruption or OCC conflict, operators can safely re-run `runNightly(store)` at any time. The combination of OCC version checking, grandfathering checks, zero-fee guards, and idempotency guards guarantees zero duplicate fees or data corruption on retry.

## Rollout, Flagging & Rollback
- **Two-Phase Expand-Contract Rollout**:
  * **Phase 1 (Expand)**: Deploy commit adding `late_fee: '4100'` to `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js). This commit is permanent.
  * **Pre-Deployment Gate**: Verify production Postgres database schema supports `kind = 'late_fee'` without constraint violations, verify external store adapter supports OCC versioning and exports matching `VersionConflictError`, verify external writers compatibility, and verify epoch timestamp units (> 1e12).
  * **Phase 2 (Activate)**: Deploy assessment logic in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), and [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) with `ENABLE_LATE_FEES=true`.
- **Rollback Procedure**: If fee calculation anomalies arise in production, rollback is executed immediately by unsetting or configuring `ENABLE_LATE_FEES=false` in the environment. Phase 1 code remains active; existing late-fee lines continue exporting cleanly via `monthEndExport`, and invoices continue transitioning to `overdue` without code rollback.
- **Remediation Path for Erroneously Assessed Lines**: If anomalous fee lines were persisted to invoices prior to deactivating the kill switch, finance operations executes an administrative remediation script invoking `lateFeeWaiverLine(invoice, feeAmount)` to append offsetting `{ kind: 'late_fee', description: 'Late fee waiver', amount: -feeAmount }` lines and persists via version-checked `store.save(inv)`. Bulk remediation orchestration across historical records is an operational procedure outside the nightly batch job.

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
3. **Contract Protection & Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices. `lateFeeLine` enforces this boundary strictly by throwing a `TypeError` if `effectiveAt` is omitted or not finite.
4. **Net Fee Waiver Contract (Ruling R3) & Remediation**: A standardized waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs. Erroneously assessed lines have a defined operational remediation path via version-checked persistence.
5. **Zero-Fee Guard**: Non-positive invoice balances (from discounts or zero balances) are safely skipped without generating spurious zero-cent or negative fee lines.
6. **Backward-Compatible Store OCC Single-Save Persistence**: In-memory store declares `supportsVersionedSave: true` and exports `VersionConflictError`. Unversioned external stores safely bypass fee assessment (`skipped.storeUnversioned`) while continuing overdue status tracking. Version tracking in [store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) protects client payments from being overwritten during batch runs, while backward compatibility is preserved for legacy unversioned writers via last-write-wins and deprecation logging (honoring Constitution §7).
7. **Expand-Contract Reversibility & Fail-Closed Kill Switch**: A two-phase rollout and strict fail-closed flag (`ENABLE_LATE_FEES === 'true'`) ensure that month-end ledger exports never fail if fee assessment is deactivated. `runNightly` supports two-argument invocation, defaults `options = {}`, and isolates test environment mutations.
8. **Deterministic Telemetry Precedence, Conservation & Abortion Logging**: Built entirely with Node.js primitives and verified by 24 automated tests adhering strictly to 3-tier precedence and conservation laws. Telemetry is emitted in `finally` protected against logger failures and captures mid-batch abortions with full fidelity.

## Operator Decision
This revised specification systematically addresses all Chief Engineer objections and incorporates all Chief Architect binding rulings with empirical citations. Subject to council review and formal sign-off, Operator approval will authorize the Chief Engineer to autonomously execute the implementation and verification gates.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: Telemetry Precedence Order & Conservation Invariant across Disabled and Unversioned Batches
- **Analysis & Code Evidence**: In Draft v4, FR-8.3, the FR-8 Acceptance Criteria, User Journey 5, and FR-10 contained conflicting definitions of telemetry attribution when late fee assessment was disabled or run against an unversioned store adapter. Under the prior wording, unversioned stores only counted past-due invoices as `storeUnversioned`, leaving paid or future-due invoices unaccounted for and breaking the strict Conservation Invariant (`lateFeesAssessed + sum(skipped) === totalInvoices`) mandated by Constitution §4. Furthermore, the draft did not define precedence when `options.lateFeesEnabled === false` coincided with an unversioned store.
- **Resolution**: Adopted in full. Established an authoritative, unambiguous 3-tier precedence hierarchy governing batch telemetry:
  1. **Tier 1 — Global Batch Precedence**:
     - If late fees are disabled (`!isLateFeesEnabled`), fee evaluation is bypassed globally: every invoice in the batch is assigned to `skipped.disabled` (unless overridden by a Tier 3 save conflict). Overdue status transitions continue for open past-due invoices.
     - Else, if the store lacks OCC capability (`store.supportsVersionedSave !== true`), fee evaluation is bypassed globally: every invoice in the batch is assigned to `skipped.storeUnversioned` (unless overridden by a Tier 3 save conflict). Overdue status transitions continue for open past-due invoices.
  2. **Tier 2 — Invoice-Level Evaluation** (active when fees are enabled and store supports OCC): Evaluated strictly via `lateFeeLine`: `notOpen`, `invalidTimestamp`, `disputed`, `alreadyAssessed`, `notDue`, `preEffectiveDate`, `zeroFee`, or assessed (`lateFeesAssessed`).
  3. **Tier 3 — Persistence Outcome Guard** (Overrides Tiers 1 and 2): If `store.save` is invoked (for overdue status transition, fee addition, or both) and throws `VersionConflictError`, that collision overrides any tentative classification, incrementing `skipped.versionConflict` and decrementing/omitting the prior category.
- **Draft Updates**: Updated FR-8.3, FR-8 Acceptance Criteria, User Journey 5, FR-10.1, FR-10.2, FR-10.3, FR-11.2, and [ADR-001](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/adrs/ADR-001-late-fees.md). Updated Test 16 and Test 17 to use 3-invoice mixed fixtures (one paid, one not due, one eligible past due) asserting exact bucket assignment (`skipped.disabled === 3` and `skipped.storeUnversioned === 3`, respectively) and conservation summation.

### Objection 2: Default for `options`, Error-Safe `finally` Logger, and Test Environment Isolation
- **Analysis & Code Evidence**: In [src/jobs/nightly.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L5), existing callers pass two arguments (`store, now`), as demonstrated in [test/nightly.test.js:10,17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/nightly.test.js#L10-L17). Without `options = {}`, referencing `options.lateFeesEnabled` throws an immediate `TypeError`. Furthermore, invoking `options.log(...)` inside `finally` without a function guard or error wrapper would throw if `options.log` was omitted or failed; an exception thrown inside `finally` replaces and suppresses any underlying batch execution exception, violating Project Engineering Standards 02 Coding Practices §5. Finally, modifying `process.env` during test execution without teardown risks polluting subsequent tests, violating NFR-2 determinism.
- **Resolution**: Adopted in full:
  1. Updated signature to `async function runNightly(store, now = Date.now(), options = {})`.
  2. Safe options extraction: `const lateFeesEnabled = options.lateFeesEnabled; const logFn = typeof options.log === 'function' ? options.log : null;`.
  3. Inside `finally`, `logFn` is invoked within a `try/catch` guard that suppresses logger exceptions, guaranteeing that any primary batch processing error is never masked or replaced.
  4. Updated NFR-2 and Test 16: tests verifying `process.env` manipulation must restore initial state in `t.after`, and flag-parsing branches are additionally verified via injected `options.lateFeesEnabled`. Added explicit unit tests verifying 2-argument execution and execution when `options.log` is omitted.

### Objection 3: Definition of `changed` and Measurement of NFR-1 Algorithmic Efficiency
- **Analysis & Code Evidence**: In Draft v4, NFR-1 asserted `spyStore.saveCallCount === result.changed`, but in Test 18 and the FR-10 abortion scenario, `store.save` is invoked and throws, meaning save attempts exceed successful saves. The draft lacked an unambiguous definition of whether `changed` measured save attempts or successful persistences.
- **Resolution**: Adopted in full:
  1. Formally defined `changed`: `result.changed` counts strictly the number of invoices successfully saved (`store.save` returned cleanly). Any invocation of `store.save` that throws (`VersionConflictError` or unhandled storage failure) does NOT increment `changed`.
  2. Updated NFR-1 and Test 20: for conflict-free batch execution, `spyStore.saveCallCount === result.changed`. For batches experiencing save collisions (Test 18), asserted that `spyStore.saveCallCount === result.changed + result.skipped.versionConflict`. Across all paths, `changed` precisely reflects persisted records.

### Objection 4: Backward-Compatible Store Versioning, Deprecation Path, and Unverified Claim 3 Verification
- **Analysis & Code Evidence**: Under Draft v4 FR-8.2, `store.save` defaulted `currentVersion = inv.version ?? 1`. Once `runNightly` saved an invoice (advancing stored `version` to 2), any subsequent write by an external, unversioned caller passing an object without `version` defaulted to 1, causing an immediate `VersionConflictError`. Because [src/store.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L9) currently permits all writes via last-write-wins, breaking unversioned writers on day one without a transition window violated Constitution §7 ("contracts change additively, with a deprecation path and sunset timeline"). In addition, `VersionConflictError` had no defined export location, and the external Postgres adapter and payment worker claims remained unverified.
- **Resolution**: Adopted in full:
  1. Defined and exported `class VersionConflictError extends Error` in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) with `this.name = 'VersionConflictError'`.
  2. `store.all()` and `store.get()` ensure returned records always expose `version: existing.version ?? 1`.
  3. `store.save(inv)` enforces OCC strictly when `inv.version != null`: if `existing && existing.version != null && existing.version !== inv.version`, it throws `VersionConflictError`. If `inv.version == null` (legacy/unversioned caller), it permits the write under last-write-wins semantics, emits a deprecation warning (`console.warn('[DEPRECATION] Invoice saved without version...')`), advances the stored version to `(existing?.version ?? 1) + 1`, and returns the persisted record without mutating the caller's input object.
  4. Because `runNightly` reads all records via `store.all()`, it always passes versioned objects, maintaining full OCC protection against concurrent payment worker overwrites (User Journey 4).
  5. Expanded Unverified Claim 3: pre-deployment verification gate requires auditing the production Postgres adapter to ensure it exports/matches `VersionConflictError`, declares `supportsVersionedSave: true`, and auditing external writers (such as payment workers) to verify they round-trip `version` or rely on the backward-compatible unversioned write path during the sunset timeline.
  6. Added tests in `test/store.test.js`: verifying unversioned writes succeed with deprecation warning and bump version, while stale versioned writes throw `VersionConflictError`.

### Minor Items Addressed
- **FR-1 Acceptance Criteria Calculation Base**: Specified `lines: [{ kind: 'item', amount: 12999 }]` in the first acceptance criterion of FR-1, ensuring the resulting `195` cent calculation is self-contained and unambiguous.
- **FR-10 Abortion Acceptance Criteria Fixture**: Updated the FR-10 abortion acceptance criteria to explicitly specify invoice 1 as open, overdue, and eligible for assessment, so that it successfully updates and saves (`changed: 1, lateFeesAssessed: 1`) before invoice 2 throws an unexpected `store.save` error, verifying `changed: 1, aborted: true, error: 'Error'`.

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