# Council Tie-Break — Session 20261116190629-late-fees, Round 9

## Task
Clients keep paying invoices months late. Add a 1.5% late fee to invoices that are still unpaid 30 days after their due date. The fee should show up on the invoice as its own line.


## Current Draft
# Product Brief

## Executive Summary
Agency clients frequently remit payment months past contractual deadlines, creating an uncompensated working capital burden and unpredictable cash flow deficits. This initiative implements an automated 1.5% late fee policy on retainer client invoices remaining unpaid 30 days after their due date, executing the human Operator's mandate.

The fee is assessed during the nightly batch run ([nightly.js#L5-L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L5-L18)) and materialized directly onto the invoice as a distinct line item (`kind: 'late_fee'`, description `'Late fee (1.5%)'`). Revenue from assessed fees maps to General Ledger Account `4100` ("Other income") per the agency's chart of accounts ([chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11)).

To uphold rigorous system invariants and address council deliberation findings, the design incorporates:
1. **Architectural Purity & Clean Dependency Flow**: Business logic is isolated into pure functional core helpers (`lateFeeLine(invoice, now, effectiveAt)` and `lateFeeWaiverLine(invoice, N)` in [invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js)), while batch orchestration and storage coordination remain isolated in [nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). Dependencies flow strictly inward toward core logic with zero circular imports.
2. **Dispute Status Invariance (Architect Concern 1)**: Overdue status transitions in `runNightly` strictly require `invoice.status === 'open'`. Invoices with `status === 'disputed'` are permanently protected from overdue mutation and fee assessment across repeated batch runs, preserving [reminders.js#L12-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L12-L13).
3. **Guards Wrap Outcomes & Tier 0 Timestamp Unit Safety (Architect Concern 3, Engineer Objection 1)**: `runNightly` validates `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12` as a pre-evaluation invariant (Tier 0). Invoices with second timestamps or invalid types are skipped (`skipped.invalidTimestamp`), leaving status unchanged and preventing improper overdue marking, across both enabled and disabled runs.
4. **Complete Test Environment Isolation (Architect Concern 2)**: Every `runNightly` invocation in the test suite passes `lateFeesEnabled` explicitly (`false` for overdue-only baseline tests, `true` for late-fee tests), fixing test suite determinism regardless of ambient environment variables. Test 18 is the sole test exercising the environment variable lifecycle, with clean `t.after` restoration.
5. **Contract Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices. `lateFeeLine` enforces this boundary strictly by throwing a `TypeError` if `effectiveAt` is omitted or not finite.
6. **Net Fee Waiver Contract (Ruling R3)**: A formal waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs.
7. **Harmonized Store OCC Contract & Sunset Timeline (Engineer Objection 2)**: In-memory store declares `supportsVersionedSave: true`. Reads and writes share a single version baseline: `const current = existing ? (existing.version ?? 1) : 1`. Stale versioned writes against seeded unversioned, versioned, or brand-new records with mismatched versions throw `VersionConflictError` (`if (inv.version != null && inv.version !== current)`). Unversioned writes succeed under last-write-wins with a deprecation warning specifying a concrete sunset in `v3.0.0` (scheduled `2027-02-15`). Concurrency conflicts across disparate store implementations are recognized via duck typing (`err?.name === 'VersionConflictError'`), preventing batch disruption. When saving against unversioned stores, `runNightly` skips fee assessment (`skipped.storeUnversioned`) while continuing overdue status updates.
8. **Zero-Fee Guard**: Invoices with zero or negative balances are skipped without generating spurious zero-cent or negative fee lines.
9. **Fail-Closed Kill Switch & Safe Signature Defaults**: Assessment is active strictly when `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Any other value fails closed safely without interrupting overdue marking or month-end exports. `runNightly` safely defaults `options = {}` and guards logging.
10. **Strict Telemetry Precedence, Conservation & Abort Logging (Engineer Objections 1 & 2)**: Batch operations obey an unambiguous 4-tier telemetry precedence order. Mutated counters (`lateFeesAssessed`, `changed`) increment strictly after successful persistence. Structured logs emitted in `finally` are wrapped against logger failures (safely extracting `err?.name ?? 'Error'`) and include full telemetry reflecting exact pre-abort progress. Telemetry counters obey exact conservation (`lateFeesAssessed + sum(skipped) === totalInvoices`) on completed runs.
11. **Comprehensive Documentation Hygiene (Architect Concern 4, Engineer Objection 3)**: Corrects [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) to document milliseconds, updates [README.md#L21-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L21-L24) (Jobs section) and [nightly.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L4) docstring to fully describe late-fee assessment, fail-closed flag semantics, grandfathering, and re-run safety per 03 Documentation §6. Nightly test suites are cleanly divided between `test/nightly.test.js` and `test/nightly-latefees.test.js`, guaranteeing all files remain strictly <= 250 lines per S-02 §3.

## Problem Statement & Impact
Under the existing workflow, invoices are marked `overdue` starting on day 1 past due ([nightly.js#L9-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L9-L13)), and automated reminder notifications are queued at intervals of 7, 21, and 45 days ([reminders.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L5)). However, the system enforces zero economic consequence for delinquency. Clients take advantage of this policy gap to delay settlement by 60 to 90+ days, effectively compelling the agency to finance client operations interest-free.

Automating a 1.5% assessment at day 30 past due establishes an immediate economic incentive for prompt settlement, standardizes receivable aging enforcement, and offsets administrative carry costs without requiring manual billing intervention.

## Solution & Scope

### In Scope
1. **Pure Functional Core Fee Assessment**: Implement `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) evaluating eligibility in strict sequence: finite `effectiveAt` parameter validation, open status, millisecond timestamp validity (`dueDate > 1e12`), dispute status, idempotency (existing `late_fee` lines), delinquency threshold (`daysPastDue >= 30`), grandfathering threshold (`dueDate + 30 * DAY_MS >= effectiveAt`), and non-zero fee threshold (`computedFee >= 1`).
2. **Single Source of Truth Fee Line**: Construct `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: roundMoney(invoiceTotal(invoice) * 0.015) }` directly from rate constant `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing tax lines, and no tax line is added to the fee itself.
3. **Grandfathering Guard (Ruling R2)**: Export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` (`2026-11-16T00:00:00.000Z`) from [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js). An invoice gains a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`.
4. **Formal Net Fee Waiver Mechanism (Ruling R3)**: Implement `lateFeeWaiverLine(invoice, N)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) creating offsetting `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` lines, bounded strictly by `1 <= N <= netLateFeeSum`.
5. **Dispute Invariance & Safe Overdue Predicate (Architect Concern 1)**: Overdue status updates in `runNightly` evaluate strictly `invoice.status === 'open' && typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12 && daysPastDue(invoice, now) > 0`. Disputed invoices (`status === 'disputed'`) retain their status permanently across sequential batch runs without gaining overdue status or late fees.
6. **Harmonized Store OCC Contract & Brand-New Record Guard (Engineer Objection 2)**: Set `supportsVersionedSave: true` on store instances created in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js). Export custom `VersionConflictError` from [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js). `all()` and `get()` inject `version: existing.version ?? 1`. When `inv.version` is provided, `store.save` validates `if (inv.version !== current)` and throws `VersionConflictError` on mismatch (including brand-new records where `current = 1`); when `inv.version` is omitted, `store.save` permits the write under last-write-wins with a deprecation warning naming the `v3.0.0` sunset, advancing stored version. In `runNightly`, conflict catching checks `err?.name === 'VersionConflictError'` to support arbitrary store adapters. If `store.supportsVersionedSave !== true`, `runNightly` skips fee assessment (`skipped.storeUnversioned`) and performs overdue marking only. On versioned stores, status update and fee addition are persisted in exactly one save per modified invoice.
7. **General Ledger Integration**: Map `late_fee: '4100'` in `KIND_ACCOUNTS` ([src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js)), fulfilling [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11).
8. **Structured Telemetry, 4-Tier Precedence & Logger Safety (Engineer Objections 1 & 2)**: Update `runNightly` in [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) with signature `runNightly(store, now = Date.now(), options = {})`. Telemetry attribution follows strict 4-tier precedence (Tier 0 Timestamp Guard, Tier 1 Global Gates, Tier 2 Functional Assessment, Tier 3 Persistence Outcome Override). Mutated counters increment strictly after successful save. Structured JSON is emitted to `options.log` in a `finally` block wrapped against logger failure (logging `err?.name ?? 'Error'`) carrying the complete telemetry object.
9. **Fail-Closed Rollback & Flag Mechanism**: Support disabling fee assessment via `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Any other value disables assessment (`skipped.disabled`), while preserving overdue marking and month-end export compatibility.
10. **Repository Documentation Correction (Architect Concern 4)**: Correct [README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14) directly in this change to document Unix timestamps in milliseconds.
11. **Code Documentation Correction**: Correct misleading comment at [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) to document amounts as integer cents.
12. **Job Documentation Maintenance in README (Engineer Objection 3)**: Update [README.md#L21-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L21-L24) (Jobs section) to document that `runNightly` marks past-due invoices as overdue, assesses a 1.5% late fee at 30 days past due for invoices meeting `LATE_FEE_EFFECTIVE_AT`, is gated by fail-closed feature flag `ENABLE_LATE_FEES` / `options.lateFeesEnabled`, respects dispute and timestamp validation guards, returns and logs structured telemetry, and is safe for idempotent manual or automated re-runs.
13. **Job Docstring Maintenance in Code (Engineer Objection 3)**: Update JSDoc docstring at [src/jobs/nightly.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L4) to describe overdue status updates, late-fee assessment, fail-closed flag control, grandfathering effective date policy, structured telemetry emission, and safe re-run idempotency.
14. **Deterministic Test Helpers & Complete Env Isolation (Architect Concern 2)**: Export `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` from `test/helpers.js` alongside `NOW`. All tests explicitly pass `{ lateFeesEnabled: true }` or `{ lateFeesEnabled: false }` to guarantee complete environment variable lifecycle isolation. Test files are modularized across `test/nightly.test.js` and `test/nightly-latefees.test.js` to strictly enforce file size limits <= 250 lines.
15. **Architecture Decision Record**: Document architectural decisions in [docs/adrs/ADR-001-late-fees.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/adrs/ADR-001-late-fees.md).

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

### User Journey 1: Delinquent Account Assessment (Engineer Correction 1)
1. **Day 0**: Invoice `inv_101` is issued for $10,000.00 (`amount: 1000000`) with due date `2026-11-20`. Stored version is 1.
2. **Day 1 Past Due**: Nightly batch runs on `2026-11-21`; transitions `status` from `'open'` to `'overdue'` and saves the record, advancing stored version from 1 to 2.
3. **Day 30 Past Due**: Nightly batch runs on `2026-12-20` (`POST_EFFECTIVE_NOW`) with `{ lateFeesEnabled: true }`. `lateFeeLine` detects `daysPastDue >= 30`, verifies `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`, verifies `dueDate > 1e12`, calculates fee `15000` (>= 1 cent), and generates line `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 15000 }`. The invoice is saved in a single write, version increments from 2 to 3, and telemetry reports `changed: 1, lateFeesAssessed: 1`.
4. **Day 31 Past Due**: Ops re-runs `runNightly(store, POST_EFFECTIVE_NOW + DAY_MS, { lateFeesEnabled: true })`. The idempotency guard detects existing `late_fee` line; fee generation is skipped, reporting `skipped.alreadyAssessed: 1`. Total remains $10,150.00.

### User Journey 2: Disputed Account Invariant Protection (Architect Concern 1)
1. **Day 15 Past Due**: Client notifies agency of billing discrepancy; finance marks `status = 'disputed'`.
2. **Day 30 Past Due (Pass 1)**: Nightly batch runs with `{ lateFeesEnabled: true }`. `runNightly` verifies `invoice.status !== 'open'`, leaving `status` untouched as `'disputed'`. `lateFeeLine` detects `status === 'disputed'` and skips fee evaluation, returning `{ skipReason: 'disputed' }`. Telemetry logs `skipped.disputed: 1`.
3. **Day 30 Past Due (Pass 2 - Ops Re-Run)**: Ops re-runs `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`. Because `status` remained `'disputed'`, `runNightly` again leaves `status` untouched, `lateFeeLine` returns `{ skipReason: 'disputed' }`, zero fees are appended, and telemetry logs `skipped.disputed: 1`.
4. **Outcome**: The account is permanently protected from overdue transitions and late fee penalties while under administrative review, preserving [src/reminders.js:12-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/reminders.js#L12-L13).

### User Journey 3: Administrative Fee Waiver (Ruling R3) & Remediation Path
1. **Day 35 Past Due**: Finance reviews client dispute and agrees to waive the $150.00 late fee.
2. **Execution**: Finance invokes `lateFeeWaiverLine(invoice, 15000)`. It verifies `15000 <= sum(late_fee amounts)` and appends `{ kind: 'late_fee', description: 'Late fee waiver', amount: -15000 }`. Net late fees on the invoice become 0.
3. **Attempted Double Waiver**: Finance accidentally attempts `lateFeeWaiverLine(invoice, 15000)` again. The function calculates `netLateFeeSum = 0` and throws an `Error`, blocking duplicate credit creation.
4. **Subsequent Batch Run**: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs at 02:00. Because `invoice.lines` contains `late_fee` lines, it treats the invoice as already assessed, leaving both the fee and waiver lines intact. Invoice net balance returns to $10,000.00, and `monthEndExport` posts both lines to Account `4100` without throwing.

### User Journey 4: Concurrent Payment During Batch Run
1. **02:00:00**: Nightly batch begins with `{ lateFeesEnabled: true }`, fetching invoice `inv_1` carrying version 1 via `store.all()`.
2. **02:00:01**: Client remits payment via gateway; payment worker executes `store.save(inv_1_paid)`, incrementing stored version to 2.
3. **02:00:02**: Nightly batch attempts `store.save(inv_1_delinquent)` with version 1. `store.save` (or external Postgres adapter) detects version mismatch (2 !== 1) and throws an error with `name: 'VersionConflictError'`.
4. **Resolution**: `runNightly` catches the conflict via duck typing (`err?.name === 'VersionConflictError'`), classifies the invoice under `skipped.versionConflict: 1` (overriding any tentative skip or assessed count), leaves the paid invoice intact, and seamlessly advances to process remaining invoices in the batch without aborting.

### User Journey 5: Unversioned Production Store Adapter
1. **Batch Execution**: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` is invoked with an external Postgres store adapter lacking `supportsVersionedSave`.
2. **Safe Degradation & Conservation**: `runNightly` recognizes `store.supportsVersionedSave !== true`. It evaluates overdue status transitions normally for open past-due invoices, but skips all late fee assessments across the entire batch, categorizing every invoice under `skipped.storeUnversioned` (unless intercepted by Tier 0 timestamp validation or overridden by a save collision).
3. **Outcome**: Overdue status tracking operates without interruption, while fee mutations are safely inhibited and telemetry conservation holds across all records.

### User Journey 6: Batch Abortion on Disk Failure & Counter Persistence (Engineer Objection 2)
1. **02:00:00**: Nightly batch runs on a 2-invoice fixture. Both invoices are open and 35 days past due.
2. **02:00:01**: Invoice 1 is evaluated, fee is generated, and `store.save` succeeds. `changed` increments to 1, and `lateFeesAssessed` increments to 1.
3. **02:00:02**: Invoice 2 is evaluated and fee is generated. However, `store.save` throws an unexpected storage failure (`Error: Disk failure`).
4. **Resolution**: The batch aborts immediately. Because invoice 2's save failed, neither `changed` nor `lateFeesAssessed` is incremented for invoice 2. In the `finally` block, `options.log` emits a structured payload containing `changed: 1, lateFeesAssessed: 1, aborted: true, error: 'Error'`, accurately recording only persisted changes (Constitution §4).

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
| **Guardrail** | Disputed Account Integrity Rate | 100.0% unmutated | Asserted in tests via status check and `skipped.disputed` counter across multi-pass runs |
| **Guardrail** | Month-End Export Ledger Failure Rate | 0.00% | Verified via `monthEndExport` regression tests; zero unmapped line kinds |
| **Guardrail** | In-Memory Store Concurrent Overwrite Rate | 0.00% (Zero tolerance) | Asserted in tests via `VersionConflictError` handling and `skipped.versionConflict` counter |
| **Guardrail** | Telemetry Conservation Law (Completed Runs) | `lateFeesAssessed + sum(skipped) === total` | Asserted in tests across all execution paths including flag-off, unversioned, and conflict branches |
| **Guardrail** | Abort Telemetry Accuracy | 100% persisted outcome truth | Verified via aborted batch tests; unpersisted fees never counted in `lateFeesAssessed` |
| **Guardrail** | Test Suite Determinism & Isolation | 100% deterministic | Automated CI test gate: zero wall-clock gates, fully injected clock, isolated env lifecycle |

## Risks & Mitigations

| Risk | Severity | Likelihood | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Disputed Invoices Mutated to Overdue** (Architect Concern 1) | Critical | Medium | `runNightly` restricts overdue transitions strictly to `invoice.status === 'open'`. Disputed invoices retain `status = 'disputed'`, bypassing both status mutation and fee assessment. |
| **Invalid Epoch Ingestion Mutates Overdue Status** (Architect Concern 3, Engineer Objection 1) | Critical | Low | Tier 0 Data Invariant Guard validates `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12` before any date math or status mutation. Seconds timestamps bypass overdue transition and fee evaluation (`skipped.invalidTimestamp`) unconditionally across all run configurations. |
| **Counters Reporting Unpersisted Fees on Batch Crash** (Engineer Objection 2) | High | Low | `lateFeesAssessed` and mutation counters increment strictly after successful `store.save`. Telemetry in `finally` logs exact pre-abort progress with `aborted: true` and `error: err?.name ?? 'Error'`. |
| **Stale Operational Documentation** (Engineer Objection 3) | Medium | Medium | Update README Jobs section and `nightly.js:4` docstring directly in this release to document late fee logic, fail-closed flag control, grandfathering, and safe idempotent re-runs per S-03 §6. |
| **Test Suite Ambient Env Flakiness** (Architect Concern 2) | High | Medium | Explicitly pass `options.lateFeesEnabled` (`true` or `false`) across all test calls. Restrict `process.env` mutations exclusively to Test 18 with clean `t.after` restoration. |
| **Rollback Ledger Export Failure** ([ledger.js#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L18)) | Critical | Low | Two-phase expand-contract deployment. Phase 1 ledger mapping is permanent; rollback deactivates assessment flag (`lateFeesEnabled = false`) without code reversion. |
| **Concurrent Payment Overwrite** ([store.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L9)) | High | Medium | Store capability check (`supportsVersionedSave`) and OCC in `store.save`. Interleaved payment increments version, causing stale nightly save to fail closed safely. |
| **Spurious Zero/Negative Fee Lines** | Medium | Medium | Pure core guard: computed fee must be >= 1 cent (`computedFee >= 1`). Non-positive totals return `{ skipReason: 'zero_fee' }` without appending lines. |
| **Retroactive Repricing of Issued Invoices** | High | Low | Enforce Ruling R2: `dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. Enforced strictly by throwing `TypeError` if `effectiveAt` parameter is omitted or non-finite. |
| **Unversioned Store Corruption** | High | Low | Guard in `runNightly`: if `store.supportsVersionedSave !== true`, fee assessment is bypassed globally (`skipped.storeUnversioned`). |
| **Breaking External Writers Without Version** | High | Low | Support backward compatibility in `store.save`: brand-new records require `version: 1` or unversioned; unversioned writes succeed under last-write-wins with deprecation warning naming `v3.0.0` sunset, preserving contract (§7). |
| **Logger Failure Masks Batch Exception** | Medium | Low | Safe logger invocation in `finally` wrapped in `try/catch` using `err?.name ?? 'Error'` to guarantee non-object throws cannot crash logging or mask errors. |
| **External Adapter Class Mismatch** | High | Low | Catch concurrency errors via duck typing (`err?.name === 'VersionConflictError'`), ensuring external store adapters cannot crash the batch run. |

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
  * [test/helpers.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/helpers.js): 10 lines. Exports `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)`, `DAY_MS`, and `invoice(overrides)`.

## Unverified Claims
The following items are assertions from documentation or external interfaces that cannot be verified solely within the files of this repository checkout. Each has a binding verification check required before or during release:

1. **Claim: "Line amounts are in dollars"** ([invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6))
   - *Reality*: Factual error in code comment. Amounts are strictly integer cents (e.g. `450000` = $4,500.00 per [money.js#L8-L15](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/money.js#L8-L15) and [test/helpers.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/test/helpers.js#L7)).
   - *Verification Check*: Corrected in [src/invoices.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js#L6) under In Scope item 11. Verified by `test/invoices.test.js` formatting `$4,500.00`.
2. **Claim: "Unix timestamp (seconds)"** ([README.md#L13-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L13-L14))
   - *Reality*: Factual error in README. Active runtime requires milliseconds (`Date.now()`, `DAY_MS = 86400000`). If production database contains seconds, calculations break.
   - *Verification Check (Architect Concern 4)*: Corrected in-repo under In Scope item 10 to document milliseconds. Pre-deployment SQL query `SELECT id, issued_at, due_date FROM invoices LIMIT 5;` serves as an operational rollout gate to verify production database epoch units (> 1e12). Runtime guard in `runNightly` and `lateFeeLine` rejects timestamps <= 1e12 before mutation.
3. **Claim: "Production swaps in the Postgres one with the same interface"** ([store.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js#L3))
   - *Reality*: No Postgres database adapter or payment worker exists in this repository.
   - *Verification Check*: Pre-deployment staging integration audit verifying: (a) external Postgres store adapter exposes `supportsVersionedSave: true`; (b) adapter exports and throws matching `VersionConflictError` (`err?.name === 'VersionConflictError'`) on concurrent row updates (`WHERE id = $1 AND version = $2`); and (c) external callers (payment worker) either round-trip `version` or execute safely against the unversioned deprecation path during the sunset window ending at `v3.0.0` (scheduled `2027-02-15`).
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

### FR-2: Timestamp Millisecond Validation Guard & Safe Overdue Handling (Architect Concern 3, Engineer Objection 1)
- **Specification**: In `runNightly`, as Tier 0 prior to date calculations or status mutations, the system MUST validate that `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`. This check applies unconditionally across all batch configurations (whether late fees are enabled or disabled, and whether the store is versioned or unversioned). If this check fails:
  1. `runNightly` MUST NOT update `invoice.status` to `'overdue'`. Status MUST remain unchanged.
  2. `runNightly` MUST NOT append a late fee line.
  3. `runNightly` MUST NOT invoke `store.save`.
  4. Telemetry MUST record `skipped.invalidTimestamp` (intercepted at Tier 0 before global disabled or unversioned bucketing).
- **Acceptance Criteria**:
  * *Given* an invoice with `status = 'open'` and `dueDate = 1769817600` (Unix timestamp in seconds), *when* `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs, *then* `invoice.status` remains `'open'`, no lines are appended, zero saves are executed (`changed: 0`), and `skipped.invalidTimestamp` is incremented by 1.
  * *Given* that invoice during a run with `{ lateFeesEnabled: false }` or with an unversioned store, *then* `invoice.status` remains `'open'`, zero saves are executed, and `skipped.invalidTimestamp` is incremented by 1 (NOT `disabled` or `storeUnversioned`).
  * *Given* that invoice evaluated directly via `lateFeeLine(invoice, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)`, *then* it returns `{ skipReason: 'invalid_timestamp_unit' }`.

### FR-3: Grandfathering & Effective Date Policy (Ruling R2, Objection 1)
- **Specification**:
  1. `src/jobs/nightly.js` MUST export `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`. An invoice MUST be assessed a late fee only if `invoice.dueDate + 30 * DAY_MS >= LATE_FEE_EFFECTIVE_AT`. `lateFeeLine` takes `effectiveAt` as its 3rd argument, avoiding circular imports.
  2. `test/helpers.js` MUST define and export `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` (`2026-12-20T02:00:00.000Z`) alongside baseline `NOW`.
  3. Because `helpers.invoice()` defaults `dueDate` to `NOW - 10 * DAY_MS` (prior to `LATE_FEE_EFFECTIVE_AT`), all post-effective test fixtures MUST explicitly override `dueDate` with a post-effective timestamp (e.g. `dueDate: POST_EFFECTIVE_NOW - 35 * DAY_MS`).
- **Acceptance Criteria**:
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`, *when* `lateFeeLine(inv, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)` runs, *then* it returns `{ skipReason: 'pre_effective_date' }`.
  * *Given* that invoice during `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`, *then* zero fee lines are added and `skipped.preEffectiveDate` is incremented.
  * *Given* an open invoice with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`, *when* evaluated at `POST_EFFECTIVE_NOW >= dueDate + 30 * DAY_MS` via `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`, *then* it returns a valid late fee line and `runNightly` appends it.

### FR-4: Assessment Idempotency Guard
- **Specification**: `lateFeeLine` MUST inspect `invoice.lines`. If any line exists with `kind === 'late_fee'` (positive or negative, per Ruling R3), fee assessment MUST be skipped.
- **Acceptance Criteria**:
  * *Given* an invoice already containing a line with `kind: 'late_fee'`, *when* `lateFeeLine(invoice, POST_EFFECTIVE_NOW, LATE_FEE_EFFECTIVE_AT)` or `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs, *then* it returns `{ skipReason: 'already_assessed' }`, no lines are added, and `skipped.alreadyAssessed` is incremented.

### FR-5: 1.5% Fee Calculation & Zero-Fee Guard (Ruling R1)
- **Specification**: The fee amount MUST be calculated as `roundMoney(invoiceTotal(invoice) * LATE_FEE_RATE)` where `LATE_FEE_RATE = 0.015`. Per Ruling R1, the calculation base includes existing `tax` lines, and no tax line is added to the fee. If the computed fee is less than 1 cent (`computedFee < 1`), `lateFeeLine` MUST return `{ skipReason: 'zero_fee' }` and append no line.
- **Acceptance Criteria**:
  * *Given* an invoice with lines: `item` 100,000 cents ($1,000.00) and `tax` 8,000 cents ($80.00), *when* the fee is calculated (`108000 * 0.015 = 1620`), *then* the fee amount MUST equal `1620` cents ($16.20).
  * *Given* an invoice with total `12999` cents ($129.99), *when* calculated (`12999 * 0.015 = 194.985`), *then* the fee amount MUST equal `195` cents ($1.95).
  * *Given* an invoice with total `10` cents, `0` cents, or `-5000` cents, *when* evaluated, *then* `lateFeeLine` returns `{ skipReason: 'zero_fee' }` and no line is added.

### FR-6: Line Item Materialization (`lateFeeLine`)
- **Specification**: When eligible, `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST return `{ line: { kind: 'late_fee', description: 'Late fee (1.5%)', amount: feeAmount } }`.
- **Acceptance Criteria**:
  * *Given* an eligible invoice, *when* processed by `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`, *then* `invoice.lines` appends the materialized line object and `formatInvoice(invoice)` outputs `Late fee (1.5%)` alongside the formatted fee amount.

### FR-7: Net Fee Waiver Line Contract (Ruling R3)
- **Specification**: [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) MUST export `lateFeeWaiverLine(invoice, N)` which returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` where N is an integer satisfying `1 <= N <= netLateFeeSum`, where `netLateFeeSum` is the sum of all existing `late_fee` lines (`invoice.lines.filter(l => l.kind === 'late_fee').reduce((sum, l) => sum + l.amount, 0)`). For any invalid N (non-integer, `N <= 0`, or `N > netLateFeeSum`), it MUST throw an `Error`.
- **Acceptance Criteria**:
  * *Given* an invoice with assessed late fee of `195`, *when* `lateFeeWaiverLine(invoice, 195)` is called, *then* it returns `{ kind: 'late_fee', description: 'Late fee waiver', amount: -195 }`.
  * *Given* an invoice with fee `195` and waiver `-195`, *when* a second waiver is attempted, *then* `lateFeeWaiverLine` throws an `Error`.
  * *Given* an invoice containing both lines (fee `195` and waiver `-195`), *when* `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs twice, *then* both lines remain intact, the invoice total net impact is `0`, and `ledgerEntries(invoice)` exports both lines to Account `4100` without throwing.

### FR-8: Optimistic Concurrency Control, Backward-Compatible Store & Single-Save Persistence
- **Specification**:
  1. `createStore` in [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js) MUST expose `supportsVersionedSave: true` and export `VersionConflictError` (`class VersionConflictError extends Error { constructor(msg) { super(msg); this.name = 'VersionConflictError'; } }`).
  2. In `src/store.js`, `all()` and `get()` MUST return records ensuring `version: existing.version ?? 1`.
  3. In `src/store.js`, `save(inv)` MUST harmonize version comparison against a single source of truth:
     `const current = existing ? (existing.version ?? 1) : 1;`
     - If `inv.version != null`: If `inv.version !== current`, it MUST throw `new VersionConflictError(...)`. This applies to existing records (`current = existing.version ?? 1`) as well as brand-new records (`current = 1`). On match (`inv.version === current`), it persists a cloned record with `version = current + 1`.
     - If `inv.version == null`: To preserve backward compatibility (Constitution §7), it MUST allow the write under last-write-wins semantics, emit a deprecation warning specifying the `v3.0.0` sunset timeline:
       `console.warn('[DEPRECATION] Invoice saved without version; unversioned writes will be rejected with VersionConflictError in v3.0.0 (scheduled 2027-02-15). Caller should supply inv.version.');`
       and persist with `version = (existing?.version ?? 1) + 1` (or `2` if `existing` is undefined).
     - In all cases, `store.save` MUST NOT mutate the caller's input object in place.
  4. In `runNightly`, if `store.supportsVersionedSave !== true`, fee assessment MUST be skipped for the entire batch (categorizing every invoice as `skipped.storeUnversioned` unless intercepted by Tier 0 invalid timestamp or overridden by a save collision), while overdue status transitions continue to run normally for open past-due invoices.
  5. In `runNightly`, overdue status transitions and late fee additions MUST be persisted in exactly ONE `store.save` call per modified invoice.
  6. In `runNightly`, concurrency conflict catching MUST check `err?.name === 'VersionConflictError'`, allowing disparate store implementations (such as external Postgres stores) to match without sharing class prototype identity. If matched, `runNightly` MUST increment `skipped.versionConflict`, leave the stored record intact, and continue processing subsequent invoices. If `err?.name !== 'VersionConflictError'`, the error is treated as unexpected, logged with `aborted: true`, and rethrown.
- **Acceptance Criteria**:
  * *Given* a store lacking `supportsVersionedSave: true`, *when* `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs on a mixed fixture, *then* zero `late_fee` lines are added, overdue status updates succeed, and `skipped.storeUnversioned` equals total valid invoices in the batch.
  * *Given* a store seeded with unversioned records, *when* a caller attempts `store.save({ id: 'inv_1', version: 2 })`, *then* it throws `VersionConflictError` because current version is 1.
  * *Given* an attempt to save a brand-new record with `version: 5` (`store.save({ id: 'inv_new', version: 5 })`), *then* it throws `VersionConflictError` because current version is 1.
  * *Given* an attempt to save a brand-new record with `version: 1` (`store.save({ id: 'inv_new', version: 1 })`), *then* it succeeds and stores the record with `version: 2`.
  * *Given* invoice `inv_1` read via `store.all()` at version 1, *when* a concurrent payment saves `inv_1` advancing stored version to 2, *then* a subsequent attempt by `runNightly` to save its version-1 copy throws an error with `name: 'VersionConflictError'`, `runNightly` catches it via duck typing, records `skipped.versionConflict: 1`, and continues.
  * *Given* an unversioned legacy invoice saved by an external caller without `version` against a record at version 2, *when* saved, *then* the save succeeds, emits a deprecation warning mentioning `v3.0.0`, and stores version 3.
  * *Given* an open past-due invoice eligible for a late fee, *when* processed by `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`, *then* status change to `overdue` and fee line addition are persisted in exactly one `store.save` call.

### FR-9: General Ledger Mapping & Month-End Export
- **Specification**: `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js) MUST register `late_fee: '4100'`.
- **Acceptance Criteria**:
  * *Given* an invoice with a `late_fee` line (positive or negative), *when* `ledgerEntries(invoice)` or `monthEndExport([invoice])` is executed, *then* it returns journal rows with `account === '4100'` and does not throw.

### FR-10: Nightly Batch Structured Telemetry, 4-Tier Precedence & Logger Safety (Engineer Objections 1 & 2)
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
  2. Telemetry Attribution Precedence Hierarchy (Strict 4-Tier Order):
     - **Tier 0 (Data Invariant Guard — Universal Pre-Evaluation)**: Evaluated before date math, status mutation, or global flag evaluation:
       - If `typeof invoice.dueDate !== 'number' || invoice.dueDate <= 1e12`: `invoice.status` is left untouched, zero saves are called, and `skipped.invalidTimestamp` increments by 1. This check intercepts corrupt timestamps unconditionally across all batch modes (enabled, disabled, versioned, or unversioned).
     - **Tier 1 (Global Batch Gates — Evaluated strictly on invoices that passed Tier 0)**:
       - If `!isLateFeesEnabled`: Every invoice passing Tier 0 evaluates tentatively to `skipped.disabled` (unless overridden by a Tier 3 save conflict during an overdue status update).
       - Else if `store.supportsVersionedSave !== true`: Every invoice passing Tier 0 evaluates tentatively to `skipped.storeUnversioned` (unless overridden by a Tier 3 save conflict during an overdue status update).
     - **Tier 2 (Per-Invoice Functional Evaluation — When fees are enabled and store is versioned, for invoices that passed Tier 0)**:
       - Evaluated via `lateFeeLine(invoice, now, effectiveAt)`: `'not_open'` → `skipped.notOpen`, `'disputed'` → `skipped.disputed`, `'already_assessed'` → `skipped.alreadyAssessed`, `'not_due'` → `skipped.notDue`, `'pre_effective_date'` → `skipped.preEffectiveDate`, `'zero_fee'` → `skipped.zeroFee`, or eligible → tentative `lateFeesAssessed`.
     - **Tier 3 (Persistence Outcome & Save Outcome Finalization)**:
       - `lateFeesAssessed`, `changed`, and mutation-contingent skip counters are incremented strictly AFTER `await store.save(invoice)` resolves successfully.
       - If an invoice requires no save (e.g. `skipped.disputed`, `skipped.invalidTimestamp`, `skipped.alreadyAssessed`, `skipped.notOpen`, `skipped.zeroFee`, or `skipped.notDue` with status already overdue), its skip counter is finalized immediately.
       - If `store.save` throws an error matching `err?.name === 'VersionConflictError'`, `skipped.versionConflict` is incremented by 1, strictly overriding any tentative assessed or skip counter. `changed` is NOT incremented.
       - If `store.save` throws an unexpected error (`err?.name !== 'VersionConflictError'`), NO counters are incremented for that invoice. The loop aborts immediately.
  3. Conservation Law:
     - On completed batch runs: `lateFeesAssessed + Object.values(skipped).reduce((a, b) => a + b, 0) === totalInvoices`.
     - On aborted batch runs: Conservation applies strictly over the subset of invoices whose persistence outcome was finalized prior to the exception.
  4. Telemetry logging MUST be executed in a `finally` block before returning or rethrowing. If `typeof options.log === 'function'`, it is invoked inside a `try/catch` guard so that logger failures never replace or mask batch exceptions. The emitted log payload carries the complete telemetry object (`changed`, `lateFeesAssessed`, `skipped`). If an unexpected error terminates iteration (`err?.name !== 'VersionConflictError'`), the log object includes `aborted: true` and `error: err?.name ?? 'Error'`.
- **Acceptance Criteria**:
  * *Given* a 4-invoice fixture evaluated at `POST_EFFECTIVE_NOW` via `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`:
    - `inv_1`: `status: 'overdue'`, `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, eligible → assessed and saved (`changed: 1, lateFeesAssessed: 1`).
    - `inv_2`: `status: 'disputed'`, `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS` → `skipped.disputed: 1`.
    - `inv_3`: `status: 'overdue'`, `dueDate = LATE_FEE_EFFECTIVE_AT - 35 * DAY_MS` → `skipped.preEffectiveDate: 1`.
    - `inv_4`: `status: 'open'`, `dueDate = POST_EFFECTIVE_NOW + 5 * DAY_MS` → `skipped.notDue: 1`.
    *Then* `runNightly` returns exact counts summing to 4, and `changed === 1`.
  * *Given* a 4-invoice fixture including 3 valid invoices and 1 seconds-epoch invoice (`dueDate = 1769817600`), run with `{ lateFeesEnabled: false }`, *then* `skipped.invalidTimestamp === 1`, `skipped.disabled === 3`, and conservation holds (`0 + 1 + 3 === 4`).
  * *Given* that fixture run against an unversioned store with `{ lateFeesEnabled: true }`, *then* `skipped.invalidTimestamp === 1`, `skipped.storeUnversioned === 3`, and conservation holds (`0 + 1 + 3 === 4`).
  * *Given* an invoice 10 days past due whose status update save throws `VersionConflictError` during `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`, *then* it increments `skipped.versionConflict: 1` and DOES NOT increment `skipped.notDue`. Sum equals total.
  * *Given* a 2-invoice fixture run with `{ lateFeesEnabled: true, log: spyLog }` where invoice 1 is open and overdue (saves successfully, `changed: 1, lateFeesAssessed: 1`), and invoice 2 is open, overdue, and fee-eligible, but its save throws `Error('Disk failure')` or a non-object (`throw undefined`), *then* `options.log` receives a payload with `changed: 1, lateFeesAssessed: 1, aborted: true, error: 'Error'` (verifying invoice 2's unpersisted fee is NOT counted), and the error is rethrown.

### FR-11: Fail-Closed Deactivation Feature Flag & Dispute Guard Invariant (Architect Concerns 1 & 2)
- **Specification**:
  1. `runNightly(store, now = Date.now(), options = {})` MUST resolve flag status strictly:
     `const isLateFeesEnabled = options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true');`
     Any other value (`'false'`, `'FALSE'`, `'0'`, `'off'`, `undefined`, `null`, `false`) resolves to disabled (`false`).
  2. Overdue predicate invariant: An invoice transitions to `'overdue'` if and only if `invoice.status === 'open' && typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12 && daysPastDue(invoice, now) > 0`. Disputed invoices (`status === 'disputed'`) MUST NEVER transition to `'overdue'`.
  3. When `isLateFeesEnabled === false`:
     - Invoices with invalid timestamps intercept at Tier 0 (`skipped.invalidTimestamp: 1`).
     - Overdue status transitions continue executing normally for open past-due invoices meeting the overdue predicate.
     - Late fee assessments are completely bypassed, categorizing valid invoices in the batch under `skipped.disabled` (unless overridden by `skipped.versionConflict` on save collision).
     - Pre-existing `late_fee` lines continue exporting via `monthEndExport` without failure.
- **Acceptance Criteria**:
  * *Given* a day-30 disputed invoice (`status: 'disputed'`), *when* `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` runs twice consecutively, *then* `status` remains `'disputed'` across both runs, zero fee lines are added, zero saves are executed, and `skipped.disputed === 1` on each run.
  * *Given* a mixed fixture and `process.env.ENABLE_LATE_FEES` unset, `'false'`, `'FALSE'`, or `'0'`, *when* `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: false })` runs, *then* open past-due invoices become `overdue`, no `late_fee` line is appended, `lateFeesAssessed` is 0, and `skipped.disabled` equals total valid invoices in the batch.
  * *Given* `options.lateFeesEnabled === true`, *then* fee assessment executes normally regardless of ambient `process.env`.

## Non-Functional Requirements

### NFR-1: Algorithmic Efficiency Budget & Save Minimization
- **Specification**: `runNightly` MUST operate in O(N) linear time relative to total invoices and execute at most one `store.save` per modified invoice. Pure helper functions (`lateFeeLine`, `lateFeeWaiverLine`) MUST execute in O(L) time where L is the line item count (L < 10). `changed` reflects strictly successful saves.
- **Measurement**: Verified by a deterministic spy-store unit test in `test/nightly-latefees.test.js` asserting `spyStore.saveCallCount === result.changed` on conflict-free batches, and `spyStore.saveCallCount === result.changed + result.skipped.versionConflict` on batches with save collisions.

### NFR-2: Test Suite Determinism & Complete Environment Isolation (ISO/IEC 25010, Architect Concern 2)
- **Specification**: The entire test suite (`npm test`) MUST be 100% deterministic and completely isolated from ambient environment variables. Zero wall-clock assertions, zero `setTimeout` or `sleep` synchronization calls, zero external network calls. All timestamps MUST be injected via `now` parameters using `NOW` (for baseline tests) or `POST_EFFECTIVE_NOW` (for post-effective tests) from `test/helpers.js`. Every test in the repository calling `runNightly` MUST pass `options.lateFeesEnabled` explicitly (`false` for overdue-only tests, `true` for fee assessment). Test 18 is the sole test that mutates or depends on `process.env.ENABLE_LATE_FEES`, and it isolates its test matrix by cleanly deleting, testing, and restoring `process.env.ENABLE_LATE_FEES` in `t.after`.
- **Measurement**: Verified by multi-run execution of `ENABLE_LATE_FEES=true npm test` and `npm test` across disparate environments with zero flakiness.

### NFR-3: Memory & Resource Allocation (ISO/IEC 25010)
- **Specification**: Batch processing MUST NOT retain intermediate objects outside the single summary telemetry structure.
- **Measurement**: Single-pass iteration loop; intermediate objects remain eligible for immediate garbage collection per iteration.

### NFR-4: Security & Input Boundary Rejection (OWASP ASVS / NIST SSDF)
- **Specification**: Strict input validation MUST reject malformed timestamps (`dueDate <= 1e12` or non-number) as Tier 0 in `runNightly` and in `lateFeeLine`, missing/non-finite grandfathering parameters (`!Number.isFinite(effectiveAt)` throws `TypeError`), brand-new store records with mismatched versions (`inv.version != null && inv.version !== 1` throws `VersionConflictError`), and illegal waiver values (non-integer, `N <= 0`, `N > netLateFeeSum`). Fee lines MUST use trusted internal string literals (`'Late fee (1.5%)'`, `'Late fee waiver'`).
- **Measurement**: Verified by rejection tests in `test/invoices.test.js`, `test/nightly.test.js`, and `test/store.test.js`.

### NFR-5: Data Privacy & Minimization (GDPR / CCPA / ISO 27701)
- **Specification**: No customer PII or banking details are processed or recorded during fee generation. Line descriptions are strictly static string literals.
- **Measurement**: Verified by unit test asserting exact string equality for line descriptions.

### NFR-6: Operability & Batch Fault Tolerance (Google SRE, Engineer Objection 2)
- **Specification**: Concurrency conflicts (`err?.name === 'VersionConflictError'`) encountered during `store.save` MUST NOT abort the batch. `runNightly` increments `skipped.versionConflict` and resumes execution for all remaining invoices. Logger execution in `finally` is error-wrapped so that logging disruption never masks batch errors. On unexpected errors (`err?.name !== 'VersionConflictError'`), it emits structured telemetry with `aborted: true` and `error: err?.name ?? 'Error'` carrying strictly persisted counts before rethrowing. Uses `err?.name ?? 'Error'` so that thrown non-objects cannot throw inside `finally` or mask exceptions.
- **Measurement**: Verified by fault-injection tests in `test/nightly-latefees.test.js`.

### NFR-7: File Size Limits (Project Engineering Standards S-02 §3, Engineer Correction 3)
- **Specification**: All modified source, test, and documentation files MUST remain strictly <= 250 lines (with config <= 100 lines), complying with Project Engineering Standards S-02 §3. Test files are divided into `test/nightly.test.js` and `test/nightly-latefees.test.js` to guarantee file limits.
- **Measurement**: Verified via `wc -l` during execution.

## Invariants & Architecture Compliance

### Constitution Invariants Compliance
1. **Single Source of Truth (§1)**:
   - `LATE_FEE_RATE = 0.015` in `src/invoices.js` is the sole source of truth for rate and description generation.
   - `KIND_ACCOUNTS` in [src/ledger.js:4-10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js#L4-L10) is the sole authoritative registry for GL account mappings.
   - `LATE_FEE_EFFECTIVE_AT` in `src/jobs/nightly.js` is the single source of truth for policy inception date.
   - `const current = existing ? (existing.version ?? 1) : 1` in `src/store.js` harmonizes version truth across reads and writes for all records (existing, unversioned, and brand-new).
2. **Guards Wrap Outcomes, Not Entry Points (§2)**:
   - Timestamp validation wraps both overdue transitions and fee assessment in `runNightly` at Tier 0.
   - Overdue transitions strictly require `invoice.status === 'open'`, ensuring disputed invoices are never converted to overdue.
   - OCC version checks wrap the point of persistence in `store.save` (`if (inv.version != null && inv.version !== current)` fails closed across all record states).
   - Store capability check wraps fee mutation in `runNightly`.
   - Kill switch evaluation fails closed safely.
   - Concurrency error matching wraps save calls via duck typing `err?.name === 'VersionConflictError'`.
3. **Structural Solutions Over Symptom Patching (§3)**:
   - Late fees and waivers are modeled as first-class invoice lines (`kind: 'late_fee'`), allowing existing calculation (`invoiceTotal`), rendering (`formatInvoice`), and accounting (`ledgerEntries`) engines to function without special-cased branches.
   - Zero/negative balances are structurally excluded from assessment.
4. **Verifiable & Observable Telemetry (§4)**:
   - `runNightly` returns exact, verifiable counts for mutations and every skip category obeying strict 4-tier precedence and conservation on completed runs. Mutated counters are committed only after successful save. Structured logs are emitted in `finally` even if aborted, carrying full telemetry reflecting exact pre-abort progress and protected against logger exceptions using nullish-safe error property extraction.
5. **Fixed Means Tested (§5)**:
   - Automated reproduction tests are written for all failure modes, race conditions, edge cases, dispute invariance, timestamp unit guards across all modes, store capabilities, seeded store versions, brand-new record OCC constraints, and rulings.
   - Pinned `POST_EFFECTIVE_NOW` clock and explicit `{ lateFeesEnabled: true }` guarantee clean, environment-isolated test reproducibility.
6. **Secrets Live in the Secret Store (§6)**:
   - N/A: No secrets, credentials, or encryption keys are involved.
7. **Contracts Are Versioned & Backward Compatible (§7)**:
   - Adding `kind: 'late_fee'` is strictly additive.
   - Store OCC contract supports legacy unversioned writers via last-write-wins and deprecation logging naming the `v3.0.0` sunset (scheduled `2027-02-15`), preventing day-one breakage while establishing a concrete sunset timeline.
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
| **02 Coding Practices** | §3 | File-Size Limits | All files remain strictly under 250 lines (S-02 §3). Test files divided into `test/nightly.test.js` and `test/nightly-latefees.test.js`. |
| **02 Coding Practices** | §4 | Naming Conventions | `LATE_FEE_RATE`, `LATE_FEE_EFFECTIVE_AT`, `POST_EFFECTIVE_NOW` (UPPER_SNAKE_CASE); `lateFeeLine`, `lateFeeWaiverLine` (camelCase). |
| **02 Coding Practices** | §5 | Error Handling | Handled at system boundaries. `runNightly` catches `err?.name === 'VersionConflictError'` across adapters and wraps logger calls in `finally` extracting `err?.name ?? 'Error'` to prevent logger throws from masking batch errors. Counters commit only after save. |
| **02 Coding Practices** | §6 | Testing Expectations | Unit tests in `test/invoices.test.js`, batch tests in `test/nightly.test.js` and `test/nightly-latefees.test.js`, store tests in `test/store.test.js`, contract tests in `test/ledger.test.js`. Full ambient env isolation. |
| **03 Documentation** | §1 | No God Docs | All documentation files are concise and focused under 200 lines. |
| **03 Documentation** | §4 | Architecture Decision Records | Formal ADR created at `docs/adrs/ADR-001-late-fees.md`. |
| **03 Documentation** | §6 | Documentation Maintenance | Fixes incorrect comment in `invoices.js:6`, corrects README.md lines 13-14 (milliseconds), updates README.md lines 21-24 (Jobs section), and updates `nightly.js:4` docstring to eliminate stale documentation per S-03 §6. |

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
4. Export `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` in `test/helpers.js` alongside baseline `NOW`, guaranteeing deterministic post-effective test fixtures without regressing existing tests. In clean test environments, test suites pass `{ lateFeesEnabled: true }` or `{ lateFeesEnabled: false }` explicitly to maintain complete environment isolation.
5. In `runNightly`, restrict overdue transitions strictly to `invoice.status === 'open' && typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12 && daysPastDue(invoice, now) > 0`. Disputed invoices (`status === 'disputed'`) retain their status permanently across sequential batch runs without gaining overdue status or late fees.
6. In `runNightly`, validate timestamp units (`typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12`) as Tier 0 prior to date math or status mutations. Invoices with second timestamps bypass overdue marking and fee evaluation (`skipped.invalidTimestamp`) unconditionally across all run configurations.
7. Enforce fee waivers per Ruling R3 via `lateFeeWaiverLine(invoice, N)` in `src/invoices.js`, appending `{ kind: 'late_fee', description: 'Late fee waiver', amount: -N }` bounded strictly by net late fees (`1 <= N <= netLateFeeSum`).
8. Skip zero or negative fee amounts (`computedFee < 1`) with `{ skipReason: 'zero_fee' }` to prevent non-positive fee lines.
9. Introduce store capability check `store.supportsVersionedSave === true` and Optimistic Concurrency Control (OCC) in `src/store.js` using an invoice `version` field. Define and export `VersionConflictError` from `src/store.js`. Harmonize baseline version: `const current = existing ? (existing.version ?? 1) : 1`. When `inv.version` is provided, validate `if (inv.version !== current) throw new VersionConflictError(...)`. Brand-new records require `version: 1` or unversioned. When `inv.version` is omitted, allow last-write-wins with a deprecation warning and advance version to support backward compatibility (Constitution §7). Establish the sunset timeline for unversioned saves at `v3.0.0` (scheduled `2027-02-15`), rejecting with `VersionConflictError`. If the store lacks OCC capability, `runNightly` skips fee assessments (`skipped.storeUnversioned`) across the batch and performs overdue marking only.
10. Save status transitions and late fee additions in exactly one `store.save` call per modified invoice. Counters increment only after save succeeds.
11. Register `late_fee: '4100'` in `KIND_ACCOUNTS` (`src/ledger.js`) mapping to Account 4100 ("Other income").
12. Support fail-closed deactivation via `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`. Safe signature defaults to `options = {}`.
13. Remediate erroneously assessed historical fees via operational script invoking `lateFeeWaiverLine` and version-checked `store.save`. Bulk remediation orchestration is an operational procedure outside the nightly batch job.
14. Execute rollout in two phases (expand-contract) to guarantee reversibility without month-end export breakage.
15. Concurrency conflict detection in `runNightly` checks `err?.name === 'VersionConflictError'` to decouple from exact error class prototypes across store adapters.
16. Emit structured telemetry in a `finally` block carrying the complete telemetry object, with `aborted: true` and error name `err?.name ?? 'Error'` if an unexpected exception terminates the batch run. Protect logger execution against failures so that logger throws cannot mask batch errors. Telemetry attribution follows strict 4-tier precedence: Tier 0 timestamp validation, Tier 1 global gates, Tier 2 functional line guards, Tier 3 persistence outcome override.
17. Directly correct README.md lines 13-14 to document milliseconds, update README.md lines 21-24 (Jobs section), and update `nightly.js:4` docstring to document late fee logic, flag semantics, and idempotency, adhering to S-03 §6.

## Consequences
- Positive: Clean separation of concerns via Functional Core / Imperative Shell.
- Positive: Disputed accounts are permanently protected from status corruption and fee assessments across batch re-runs.
- Positive: Invalid timestamp units cannot cause accidental overdue mutations and are strictly counted across all run configurations.
- Positive: Inward dependency flow with zero circular imports.
- Positive: Resilient against unversioned stores, concurrent payment overwrites, cross-adapter error mismatch, duplicate assessments, non-positive fee lines, and brand-new records with mismatched versions.
- Positive: Fully backward compatible with legacy unversioned writers while establishing OCC protection for the nightly job and a concrete `v3.0.0` sunset timeline.
- Positive: Fully reversible via fail-closed feature flag without risking month-end ledger export failures.
- Positive: Operational docs and docstrings remain fully current and accurate.
- Negative: Single assessment does not compound monthly (deferred to future ADR if mandated).

## Alternatives Considered
- Separate Late Fee Invoice: Rejected due to collection and reconciliation overhead.
- Direct Mutation of Retainer Line: Rejected due to accounting transparency and audit standards.
```

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties**: Phase 1 ledger registration is deployed before Phase 2 assessment logic. Verified by automated CI gates.
2. **Secure Development**: Zero secrets or credentials. Strict type and bounds checking (`dueDate > 1e12`, `Number.isFinite(effectiveAt)`, integer cents, positive waiver limits, OCC check `inv.version !== current` on both new and existing records). Fail-closed concurrency handling and fail-closed flag evaluation.
3. **Software Supply Chain**: Zero external dependencies added (`package.json` dependencies remains empty).
4. **Testing & Release Engineering**: 100% deterministic test execution. Timestamps injected via `now` (using `POST_EFFECTIVE_NOW` and `NOW`). Complete test environment isolation: options explicitly specify `lateFeesEnabled`; `process.env.ENABLE_LATE_FEES` tested only in Test 18 with full lifecycle isolation (`t.after` cleanup). Zero wall-clock timers.
5. **Data Privacy & Governance**: Zero PII accessed, transformed, or stored. Static string descriptions.
6. **Architecture Decisions & Requirements Quality**: Captured in `ADR-001-late-fees.md`. Formulated using RFC 2119 keywords and Given/When/Then acceptance criteria.
7. **Reliability & Operability**: Store capability guard and optimistic concurrency control in `store.save` with duck typing for adapter errors (`err?.name === 'VersionConflictError'`). Batch operations emit structured JSON logs in `finally` protected against logger failures (using `err?.name ?? 'Error'`) and return complete telemetry counters obeying strict conservation.
8. **Progressive Delivery & Migration Safety**: Two-phase expand-contract deployment. Reversible via fail-closed feature flag (`ENABLE_LATE_FEES === 'true'`). Sunset timeline defined for unversioned writes (`v3.0.0` on `2027-02-15` rejecting with `VersionConflictError`).
9. **Accessibility & Internationalization**: N/A — No UI, focus order, or locale rendering in this change; PDF and email output are out of scope (Confirmed by Chief Architect). Currency formatting adheres to `formatMoney` standard ($X,XXX.XX).
10. **API & Contract Integrity**: Additive line kind. Grandfathering protects existing invoice contracts. Store contract is backward compatible via capability detection, single source of truth for version baseline, and unversioned write deprecation path.
11. **Performance & Cost**: O(N) linear time, single save per modified invoice, minimal allocations, zero added infrastructure cost.
12. **AI/ML Components**: N/A — No AI/ML components in this system (Confirmed by Chief Architect).

## Test Plan

### Test Helpers Setup (`test/helpers.js`)
- Define and export `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` (`2026-12-20T02:00:00.000Z`) alongside `NOW` and `DAY_MS`.
- Document that `invoice()` defaults are relative to `NOW`, so post-effective tests must explicitly pass `dueDate` relative to `POST_EFFECTIVE_NOW`.

### Environment Isolation Rule (NFR-2 & Constitution §5, Architect Concern 2)
In accordance with clean environment guarantees, every integration test in the repository calling `runNightly` MUST pass `options.lateFeesEnabled` explicitly (`false` for overdue-only tests, `true` for fee assessment / skip tests). Test 18 is the ONLY test that reads or modifies `process.env.ENABLE_LATE_FEES`, and it isolates its test matrix by saving, mutating/deleting, and cleanly restoring `process.env.ENABLE_LATE_FEES` in `t.after`.

### Test File Splitting Architecture (NFR-7, Engineer Correction 3)
To ensure strict adherence to S-02 §3 (file size <= 250 lines), tests are divided across dedicated test suites:
- `test/invoices.test.js`: Pure functional core unit tests (Tests 1–11).
- `test/nightly.test.js`: Baseline overdue transitions, invalid timestamp guard, and dispute invariance across sequential passes (Tests A, B, 12, 13).
- `test/nightly-latefees.test.js`: Late fee batch processing, grandfathering, waivers, idempotency, flags, concurrency, telemetry, and conservation (Tests 14–24).
- `test/store.test.js`: Store OCC, brand-new record OCC constraints, and deprecation warnings (Test 25).
- `test/ledger.test.js`: Ledger export and chart of accounts mapping (Test 26).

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
- **Existing Baseline Test A: Marks Past-Due Invoices Overdue (Isolated)**
  - *Call*: `runNightly(store, NOW, { lateFeesEnabled: false })`
  - *Assertion*: `inv_1` becomes `'overdue'`, `inv_2` remains `'open'`.
- **Existing Baseline Test B: Leaves Paid Invoices Alone (Isolated)**
  - *Call*: `runNightly(store, NOW, { lateFeesEnabled: false })`
  - *Assertion*: `inv_1` remains `'paid'`.
12. **Integration Test: Timestamp Millisecond Guard in `runNightly` (Architect Concern 3, Engineer Objection 1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: Open invoice with `dueDate = 1769817600` (seconds).
    - *Assertion*: `invoice.status` remains `'open'`, no `late_fee` line is appended, store save is never called (`changed === 0`), and telemetry records `skipped.invalidTimestamp === 1`.
13. **Integration Test: Disputed Invoices Retain Status Across Re-Runs (Architect Concern 1)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: Two consecutive calls of `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: Invoice with `status = 'disputed'` and `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`.
    - *Assertion*: After pass 1, `status` remains `'disputed'`, no fee line added, `changed === 0`, and `skipped.disputed === 1`. After pass 2, `status` still remains `'disputed'`, no fee line added, `changed === 0`, and `skipped.disputed === 1`.

### Test File: `test/nightly-latefees.test.js`
14. **Integration Test: Delinquent Assessment with Tax-Inclusive Base (Ruling R1, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, lines `[{ kind: 'item', amount: 100000 }, { kind: 'tax', amount: 8000 }]`.
    - *Assertion*: Assesses fee line of `1620` (total 109,620). `ledgerEntries` maps `1620` to account `4100` only.
15. **Integration Test: Grandfathering Effective Date Boundary (Ruling R2, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: `inv_pre` with `dueDate = LATE_FEE_EFFECTIVE_AT - 31 * DAY_MS`; `inv_post` with `dueDate = LATE_FEE_EFFECTIVE_AT - 30 * DAY_MS`. Evaluated at `POST_EFFECTIVE_NOW >= inv_post.dueDate + 30 * DAY_MS`.
    - *Assertion*: `inv_pre` gains zero late fee lines (`skipped.preEffectiveDate: 1`); `inv_post` gains exactly one late fee line (`lateFeesAssessed: 1`).
16. **Integration Test: Late Fee and Waiver Invariant (Ruling R3, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly` and `src/ledger.js:ledgerEntries`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: Invoice with fee line `195` and waiver line `-195`.
    - *Assertion*: Running `runNightly` twice leaves both lines intact, net late fee impact is 0, and `ledgerEntries` emits Account `4100` for both `195` and `-195` without throwing.
17. **Integration Test: Batch Idempotency Across Re-Runs (Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: Sequential runs `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })` and `runNightly(store, POST_EFFECTIVE_NOW + DAY_MS, { lateFeesEnabled: true })`.
    - *Assertion*: Results in exactly one late fee line. Second run records `skipped.alreadyAssessed: 1`.
18. **Integration Test: Fail-Closed Kill Switch Flags & Seconds-Epoch Precedence (Engineer Objection 1, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Fixture*: 4-invoice mixed fixture: one paid, one not due, one eligible past due with `dueDate = POST_EFFECTIVE_NOW - 35 * DAY_MS`, and one open with `dueDate = 1769817600` (seconds epoch).
    - *Test Matrix & Assertions*:
      - `runNightly(store, now)` (two arguments, `options` defaulted, env unset) executes cleanly, marks eligible overdue, bypasses fee assessment, leaves seconds-epoch invoice `'open'`, records `skipped.invalidTimestamp: 1, skipped.disabled: 3`, conservation holds (`0 + 1 + 3 === 4`).
      - `runNightly(store, now, {})` with `options.log` omitted executes cleanly.
      - `options.lateFeesEnabled = false` skips fee assessment, marks eligible overdue, leaves seconds-epoch invoice `'open'`, records `skipped.invalidTimestamp: 1, skipped.disabled: 3`, conservation holds (`0 + 1 + 3 === 4`).
      - Unset environment case: `delete process.env.ENABLE_LATE_FEES` before call; asserts `skipped.invalidTimestamp: 1, skipped.disabled: 3`.
      - Mutated `process.env.ENABLE_LATE_FEES` ('false', '0', 'FALSE') skips assessment, records `skipped.invalidTimestamp: 1, skipped.disabled: 3`.
      - `process.env.ENABLE_LATE_FEES = 'true'` with `options` omitted assesses the eligible invoice (`lateFeesAssessed: 1`), skips seconds-epoch invoice (`skipped.invalidTimestamp: 1`).
      - In `t.after`, cleanly restores original `process.env.ENABLE_LATE_FEES`.
      - `options.lateFeesEnabled = true` successfully assesses the eligible invoice regardless of `process.env`.
19. **Integration Test: Unversioned Store Adapter Fallback, Conservation & Seconds-Epoch Precedence (Engineer Objection 1, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: 4-invoice mixed fixture (one paid, one not due, one eligible past due, and one open with `dueDate = 1769817600`) on a store lacking `supportsVersionedSave`.
    - *Assertion*: Overdue status update succeeds on eligible invoice, seconds-epoch invoice remains `'open'`, zero `late_fee` lines added, telemetry records `skipped.invalidTimestamp: 1, skipped.storeUnversioned: 3`, conservation equation holds (`0 + 1 + 3 === 4`).
20. **Integration Test: Concurrency Collision Resilience Across Store Adapters (Engineer Correction 4)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: 2 eligible invoices. Spy store explicitly declares `supportsVersionedSave: true`. `store.save` throws a generic `Error` with `name = 'VersionConflictError'` (not an instance of `src/store.js:VersionConflictError`) on invoice 1 only.
    - *Assertion*: `runNightly` does not abort; invoice 2 is assessed and saved successfully; telemetry reports `changed: 1, lateFeesAssessed: 1, skipped.versionConflict: 1`. Spy asserts `spyStore.saveCallCount === result.changed + result.skipped.versionConflict` (2 === 1 + 1). An additional assertion verifies that throwing an error with `name = 'DatabaseError'` aborts execution with `aborted: true` and rethrows.
21. **Integration Test: Save Conflict Overrides Tentative Classification (Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: `open` invoice 10 days past due (`notDue`). `store.save` throws `VersionConflictError` on status save.
    - *Assertion*: Telemetry records `skipped.versionConflict: 1` and `skipped.notDue: 0`. Sum equals total.
22. **Integration Test: Single Save per Changed Invoice & Efficiency Spy (NFR-1, Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: Conflict-free mixed batch.
    - *Assertion*: Spy store confirms `spyStore.saveCallCount === result.changed`. Overdue transition and late fee addition for delinquent invoices execute in exactly 1 save call.
23. **Integration Test: Structured Telemetry Logger Emission, Abortion & Persisted Outcome Truth (Engineer Objection 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true, log: spyLog })`
    - *Assertions*:
      - On success, `options.log` receives a single stringified JSON payload matching returned telemetry.
      - If `options.log` throws an error, `runNightly` suppresses the logger error and returns telemetry cleanly.
      - In a 2-invoice fixture where invoice 1 is open, overdue, and fee-eligible (saves successfully, `changed: 1, lateFeesAssessed: 1`), and invoice 2 is open, overdue, and fee-eligible, but its save throws `Error('Disk failure')` or a non-object (`throw undefined`), `options.log` is called in `finally` with a full telemetry object carrying `changed: 1, lateFeesAssessed: 1, aborted: true, error: 'Error'` (safely using `err?.name ?? 'Error'`), verifying that invoice 2's unpersisted fee is NOT counted in `lateFeesAssessed`. The error is then rethrown.
24. **Integration Test: Telemetry Conservation Invariant (Architect Concern 2)**
    - *Target*: `src/jobs/nightly.js:runNightly`
    - *Call*: `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`
    - *Fixture*: 4-invoice mixed fixture defined in FR-10 with explicit post-effective timestamps.
    - *Assertion*: Returns exact telemetry `{ changed: 1, lateFeesAssessed: 1, skipped: { notOpen: 0, invalidTimestamp: 0, disputed: 1, alreadyAssessed: 0, notDue: 1, preEffectiveDate: 1, zeroFee: 0, storeUnversioned: 0, disabled: 0, versionConflict: 0 } }`. Conservation equation holds (`1 + 3 === 4`).

### Test File: `test/store.test.js`
25. **Store OCC, Seed Harmonization & Brand-New Record Unit Tests (Engineer Objection 2)**
    - *Target*: `src/store.js:createStore`
    - *Assertions*:
      - Exposes `supportsVersionedSave: true` and exports `VersionConflictError`.
      - `all()` and `get()` return items with `version >= 1`.
      - Stale versioned write against seeded unversioned record (`version: 2`) throws `VersionConflictError` because baseline version is 1. Matching versioned write (`version: 1`) succeeds and advances version to 2.
      - Attempting to save a brand-new record with `version: 5` (`store.save({ id: 'inv_new', version: 5 })`) throws `VersionConflictError` because current version is 1.
      - Saving a brand-new record with `version: 1` (`store.save({ id: 'inv_new', version: 1 })`) succeeds and stores `version: 2`.
      - Saving a brand-new record without version succeeds under last-write-wins with deprecation warning and stores `version: 2`.
      - Unversioned legacy record save succeeds under last-write-wins and gains incremented version.
      - Deprecation warning is intercepted using `t.mock.method(console, 'warn')`. Verifies `warnMock.mock.callCount() === 1`, message begins with `[DEPRECATION]`, and names `v3.0.0` with `VersionConflictError`.
      - Versioned save with matching version succeeds and increments version.
      - Stale version save against versioned record throws `VersionConflictError`.
      - Input object is not mutated in place.

### Test File: `test/ledger.test.js`
26. **Contract Test: Account `4100` Export & Rollback Safety**
    - *Target*: `src/ledger.js:ledgerEntries` and `monthEndExport`
    - *Assertion*: Invoices containing `late_fee` lines export cleanly to account `4100` even when late fee assessment is disabled.

## Traceability Matrix

| Requirement | Description | Implementation File | Verification Test |
| :--- | :--- | :--- | :--- |
| **FR-1** | Delinquency Assessment Eligibility | `src/invoices.js` | `test/invoices.test.js`: Tests 1, 2, 3, 8, 9 |
| **FR-2** | Timestamp Millisecond Guard in `runNightly` (Concern 3, Obj 1) | `src/jobs/nightly.js` / `invoices.js` | `test/invoices.test.js`: Test 4; `test/nightly.test.js`: Test 12; `test/nightly-latefees.test.js`: Tests 18, 19 |
| **FR-3** | Grandfathering Effective Date & Test Clock (R2, Obj 1) | `src/invoices.js` / `nightly.js` / `test/helpers.js` | `test/invoices.test.js`: Test 5; `test/nightly-latefees.test.js`: Test 15 |
| **FR-4** | Assessment Idempotency Guard | `src/invoices.js` | `test/invoices.test.js`: Test 7; `test/nightly-latefees.test.js`: Test 17 |
| **FR-5** | 1.5% Fee Calculation & Zero-Fee Guard (R1) | `src/invoices.js` | `test/invoices.test.js`: Test 6; `test/nightly-latefees.test.js`: Test 14 |
| **FR-6** | Line Item Materialization | `src/invoices.js` | `test/invoices.test.js`: Test 1; `test/nightly-latefees.test.js`: Test 14 |
| **FR-7** | Net Fee Waiver Contract (R3) | `src/invoices.js` | `test/invoices.test.js`: Tests 10, 11; `test/nightly-latefees.test.js`: Test 16 |
| **FR-8** | Store OCC, Baseline Harmonization & Sunset (Obj 2) | `src/store.js` / `nightly.js` | `test/store.test.js`: Test 25; `test/nightly-latefees.test.js`: Tests 19, 20, 22 |
| **FR-9** | General Ledger Account `4100` Mapping | `src/ledger.js` | `test/nightly-latefees.test.js`: Tests 14, 16; `test/ledger.test.js`: Test 26 |
| **FR-10** | Structured Telemetry, 4-Tier Precedence & Logger Safety (Obj 1, 2) | `src/jobs/nightly.js` | `test/nightly-latefees.test.js`: Tests 18, 19, 20, 21, 23, 24 |
| **FR-11** | Fail-Closed Flag & Dispute Invariance (Concerns 1, 2) | `src/jobs/nightly.js` | `test/nightly.test.js`: Test 13; `test/nightly-latefees.test.js`: Test 18 |
| **NFR-1** | Algorithmic Efficiency Save Spy | `src/jobs/nightly.js` | `test/nightly-latefees.test.js`: Tests 20, 22 |
| **NFR-2** | Test Suite Determinism & Env Isolation (Concern 2) | All test files / `test/helpers.js` | `npm test` gate; `test/nightly.test.js`: Tests A, B; `test/nightly-latefees.test.js`: Test 18 |
| **NFR-4** | Security & Input Boundary Rejection (Concern 3, Obj 1, 2) | `src/invoices.js` / `src/store.js` / `nightly.js` | `test/invoices.test.js`: Tests 2, 4, 11; `test/nightly.test.js`: Test 12; `test/store.test.js`: Test 25 |
| **NFR-5** | Static String Formatting | `src/invoices.js` | `test/invoices.test.js`: Tests 1, 10 |
| **NFR-6** | Fault Tolerance & Abortion Logging (Obj 2) | `src/jobs/nightly.js` | `test/nightly-latefees.test.js`: Tests 20, 23 |
| **NFR-7** | File Size Limits <= 250 lines (S-02 §3, Correction 3) | All modified files | Static check `wc -l` |

## Observability & Operability
- **Structured Return & Log Emission**: `runNightly` emits a single JSON line to `options.log` in a `finally` block (error-wrapped against logger failures) and returns:
  `{ changed, lateFeesAssessed, skipped: { notOpen, invalidTimestamp, disputed, alreadyAssessed, notDue, preEffectiveDate, zeroFee, storeUnversioned, disabled, versionConflict } }`.
  On unexpected abort, emitted JSON includes `{ changed, lateFeesAssessed, skipped, aborted: true, error: err?.name ?? 'Error' }`, recording strictly the counts successfully persisted prior to failure.
- **Runbook / Operational Guidance**: If a nightly batch run fails midway due to storage disruption or OCC conflict, operators can safely re-run `runNightly(store)` at any time. The combination of OCC version checking, duck-typed adapter error matching, dispute status protection, grandfathering checks, zero-fee guards, and idempotency guards guarantees zero duplicate fees or data corruption on retry.

## Rollout, Flagging & Rollback
- **Two-Phase Expand-Contract Rollout**:
  * **Phase 1 (Expand)**: Deploy commit adding `late_fee: '4100'` to `KIND_ACCOUNTS` in [src/ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js). This commit is permanent.
  * **Pre-Deployment Gate**: Verify production Postgres database schema supports `kind = 'late_fee'` without constraint violations, verify external store adapter supports OCC versioning and throws errors matching `err?.name === 'VersionConflictError'`, verify external writers compatibility, and verify epoch timestamp units (> 1e12).
  * **Phase 2 (Activate)**: Deploy assessment logic in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js), [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), and [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js), along with in-repo README.md and comment corrections, with `ENABLE_LATE_FEES=true`.
  * **Sunset Execution (v3.0.0, Engineer Correction 2)**: Scheduled for `2027-02-15`. Following external writer verification (Unverified Claim 3(c)), unversioned writes will be deprecated and rejected via `VersionConflictError`.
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
2. **Dispute Invariance & Safe Overdue Transitions (Architect Concern 1)**: Overdue status transitions in `runNightly` are strictly gated by `invoice.status === 'open'`. Invoices under dispute (`status === 'disputed'`) retain their status permanently across sequential batch runs without gaining overdue status or late fee penalties.
3. **Invalid Timestamp Unit Protection & Tier 0 Precedence (Architect Concern 3, Engineer Objection 1)**: Before date math or status updates, `runNightly` validates `typeof invoice.dueDate === 'number' && invoice.dueDate > 1e12` as Tier 0. Timestamps in seconds are safely bypassed (`skipped.invalidTimestamp`), preventing improper status transitions across both enabled and disabled batch configurations.
4. **Complete Test Suite Environment Isolation (Architect Concern 2)**: Every `runNightly` invocation in the test suite passes `lateFeesEnabled` explicitly (`false` for overdue baseline tests, `true` for fee assessment). Test 18 alone exercises `process.env.ENABLE_LATE_FEES` with clean `t.after` restoration, ensuring 100% test reproducibility across any environment.
5. **Chart of Accounts Compliance (Ruling R1)**: Fees are materialized as dedicated line items (`kind: 'late_fee'`, description `'Late fee (1.5%)'`) and mapped to Account `4100` ("Other income") in [ledger.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/ledger.js), adhering to [chart-of-accounts.md#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/docs/chart-of-accounts.md#L11). Tax-inclusive totals form the calculation base without assessing secondary tax on the fee.
6. **Contract Protection & Grandfathering (Ruling R2)**: Delinquency enforcement is gated by `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)`, preventing retroactive repricing of historical invoices. `lateFeeLine` enforces this boundary strictly by throwing a `TypeError` if `effectiveAt` is omitted or not finite.
7. **Net Fee Waiver Contract (Ruling R3) & Remediation**: A standardized waiver mechanism (`lateFeeWaiverLine`) allows finance to credit fees safely up to the net sum of assessed fees, preventing negative late-fee balances and ensuring idempotent re-runs. Erroneously assessed lines have a defined operational remediation path via version-checked persistence.
8. **Harmonized Store OCC, Cross-Adapter Concurrency & Sunset Timeline (Engineer Objection 2, Engineer Correction 2)**: In-memory store declares `supportsVersionedSave: true` and exports `VersionConflictError`. Baseline versions are unified under `const current = existing ? (existing.version ?? 1) : 1`. Stale versioned writes are blocked across all records: `if (inv.version != null && inv.version !== current) throw new VersionConflictError(...)`. Brand-new records require `version: 1` or unversioned. Legacy unversioned writers operate under last-write-wins with a deprecation warning specifying a concrete `v3.0.0` sunset (scheduled `2027-02-15` rejecting with `VersionConflictError`). Concurrency conflicts across disparate store implementations are recognized via duck typing (`err?.name === 'VersionConflictError'`), preventing batch disruption. Unversioned external stores safely bypass fee assessment (`skipped.storeUnversioned`) while continuing overdue status tracking.
9. **Zero-Fee Guard**: Non-positive invoice balances (from discounts or zero balances) are safely skipped without generating spurious zero-cent or negative fee lines.
10. **Expand-Contract Reversibility & Fail-Closed Kill Switch**: A two-phase rollout and strict fail-closed flag (`ENABLE_LATE_FEES === 'true'`) ensure that month-end ledger exports never fail if fee assessment is deactivated. `runNightly` supports two-argument invocation, defaults `options = {}`, and isolates test environment mutations.
11. **Telemetry Precedence, Conservation & Persisted Outcome Truth (Engineer Objections 1 & 2)**: Batch telemetry follows strict 4-tier precedence. Counters are tied strictly to confirmed persistence outcomes. The structured JSON emitted in `finally` carries the full counter object, capturing mid-batch abortions with full fidelity while preserving the conservation law across completed runs.
12. **Operational Documentation Maintenance (Architect Concern 4, Engineer Objection 3)**: Corrects README.md lines 13-14 (milliseconds), updates README.md lines 21-24 (Jobs section), and updates `nightly.js:4` docstring to document late fee logic, fail-closed flag semantics, and idempotency per S-03 §6. Divides tests into `test/nightly.test.js` and `test/nightly-latefees.test.js`, guaranteeing all files remain strictly <= 250 lines per S-02 §3.

## Operator Decision
This revised specification systematically addresses all Chief Architect concerns (Concerns 1 through 4), all Chief Engineer objections (Objections 1 through 3, logger safety, and Corrections 1 through 4), and incorporates all Chief Architect binding rulings (R1 through R3) with empirical citations. Subject to final council sign-off, Operator approval will authorize the Chief Engineer to autonomously execute the implementation and verification gates.


## Council Lead's Rationale
# Response to Objections

The Council Lead has reviewed the Chief Engineer's Round 8 review and verified the active repository checkout (`abc83b1bdab91838e4b03216f75d49b331a3b35d`). All three objections are grounded in empirical evidence and project standards; all three are hereby adopted in full.

### Objection 1: Telemetry Counter Contradiction Between Global Gates and Timestamp Validation (ISO/IEC/IEEE 29148 Unambiguity; Constitution §4)
- **Finding**: Confirmed. In Draft v8, FR-2 item 4 mandated that any invoice with `dueDate <= 1e12` must increment `skipped.invalidTimestamp`, while FR-10 Tier 1 and FR-8.4/FR-11.3 mandated that when fees are disabled (`lateFeesEnabled: false`) or the store is unversioned (`supportsVersionedSave !== true`), every invoice in the batch must increment `skipped.disabled` or `skipped.storeUnversioned`. Because an open invoice with `dueDate = 1769817600` run with `{ lateFeesEnabled: false }` satisfied both conditions, conservation (`lateFeesAssessed + sum(skipped) === totalInvoices`) was ambiguous, and no test asserted which counter took precedence.
- **Resolution**: Adopted the Chief Engineer's recommended Tier 0 architecture. Timestamp validation is elevated to **Tier 0 (Data Invariant Guard)** in FR-10. An invoice with a seconds-epoch or malformed timestamp violates the core data invariant of the system (`dueDate > 1e12`); it cannot be reliably processed for date math, cannot transition to `'overdue'`, and cannot be evaluated for late fees under any mode. Therefore:
  1. Tier 0 intercepts invalid timestamps unconditionally across all batch runs, whether late fees are enabled or disabled, and whether the store is versioned or unversioned. Its status remains unchanged (e.g. `'open'`), zero saves are executed, and it is categorized strictly under `skipped.invalidTimestamp: 1`.
  2. Tier 1 (Global Batch Gates) applies strictly to invoices that have passed Tier 0.
  3. Added explicit test cases to Test 18 (kill switch disabled) and Test 19 (unversioned store adapter) featuring an open seconds-epoch invoice (`dueDate = 1769817600`). Both tests assert that the invoice's status remains `'open'`, `skipped.invalidTimestamp` increments by 1, valid invoices increment `skipped.disabled` or `skipped.storeUnversioned`, and the conservation equation holds (`0 + 1 + 3 === 4`).

### Objection 2: Counters Not Tied to Persisted Outcomes on Mid-Batch Abortion (Constitution §4; NFR-6)
- **Finding**: Confirmed. In Draft v8, FR-10.3 bound `changed` to successful saves, but failed to explicitly bind `lateFeesAssessed` or tentative `skipped.*` counters to persisted save outcomes. If `store.save` threw an unexpected error (e.g. `Error('Disk failure')`) on invoice 2 while persisting an assessed fee, an implementation incrementing `lateFeesAssessed` prior to `await store.save` would report `lateFeesAssessed: 2, changed: 1` in the abort log. This directly violated Constitution §4 ("Never report simulated success when an operation was bypassed or failed silently"). Furthermore, FR-10.4 and Test 23 asserted only `changed`, `aborted`, and `error` in the abort log, omitting counter assertions.
- **Resolution**: Adopted in full.
  1. Updated FR-10 to mandate that `lateFeesAssessed` and any mutation-contingent counters are incremented strictly AFTER `await store.save(invoice)` resolves successfully. If `store.save` throws an unexpected error, no counters are incremented for that invoice.
  2. The abort log emitted to `options.log` in the `finally` block is required to carry the complete telemetry object, capturing strictly the counts persisted/evaluated prior to the abortion, alongside `aborted: true` and `error: err?.name ?? 'Error'`. Conservation applies strictly to completed runs, while abort logs preserve exact pre-failure progress.
  3. Updated Test 23 to construct invoice 2 as fee-eligible, so the simulated disk failure occurs on its save. The test asserts that the abort log emitted in `finally` carries `changed: 1, lateFeesAssessed: 1`, verifying that invoice 2's unpersisted fee is excluded from `lateFeesAssessed`.

### Objection 3: Stale Documentation in README Jobs Section and `nightly.js` Docstring (03 Documentation §6)
- **Finding**: Confirmed. In the active repository, [README.md:23-24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L23-L24) states that `src/jobs/nightly.js` only "marks invoices overdue", and [src/jobs/nightly.js:4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L4) docstring states "Marks open invoices past their due date as overdue. Runs daily; see README." Following this feature, the job also assesses late fees, is controlled by `ENABLE_LATE_FEES` / `options.lateFeesEnabled`, enforces dispute and timestamp guards, emits structured telemetry, and is safe for manual re-runs. Leaving these descriptions unupdated violates 03 Documentation §6 ("Stale documentation must be updated or removed — never left to mislead").
- **Resolution**: Adopted in full.
  1. Added In Scope items 12 and 13 to update [README.md#L21-L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md#L21-L24) (Jobs section) and [src/jobs/nightly.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js#L4) docstring to describe overdue status updates, late-fee assessment, fail-closed flag behavior, grandfathering threshold (`LATE_FEE_EFFECTIVE_AT`), structured telemetry logging, and safe idempotent re-runs.
  2. Added both [README.md](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/README.md) and [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js) alongside [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) in the S-03 §6 row of the Engineering Standards Compliance table.

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

I checked the draft against commit `abc83b1` without changing any files. The baseline matches the draft: `npm test` on Node v26.10.0 gives 7 passing tests out of 7. The draft's line counts are also correct: invoices.js 25, ledger.js 28, money.js 17, reminders.js 23, store.js 13, nightly.js 18 and helpers.js 10. All three of my Round 8 objections are fixed in v9:

- **Old Objection 1 (fixed):** the timestamp guard now runs first, before any other check, in FR-2 and FR-10 Tier 0. Tests 18 and 19 now assert `invalidTimestamp: 1` together with `disabled: 3` or `storeUnversioned: 3`.
- **Old Objection 2 (fixed):** FR-10 Tier 3 now counts only after a save succeeds. Test 23 now makes invoice 2 fee-eligible and asserts `changed: 1, lateFeesAssessed: 1` in the abort log.
- **Old Objection 3 (fixed):** In Scope items 12 and 13 now cover `README.md:21-24` and `src/jobs/nightly.js:4`.

I recomputed the fixture arithmetic and it is correct:

| Check | Result |
| :--- | :--- |
| `12999*0.015` | `194.98499999999999`, which `roundMoney` (`src/money.js:5`) rounds to 195 |
| `108000*0.015` | exactly 1620 |
| `LATE_FEE_EFFECTIVE_AT` | `1794787200000` |
| `POST_EFFECTIVE_NOW` | `1797732000000` |
| R2 boundary, Test 15 | `inv_post`: `dueDate + 30d === effectiveAt` (assessed); `inv_pre`: falls 1 day short (`pre_effective_date`) |
| FR-10 4-invoice fixture | 1 assessed + disputed + preEffectiveDate + notDue = 4 |

1. **Test 14 is in a different file than binding Ruling R1 requires.** R1 says: "test/nightly.test.js MUST use lines item 100000 and tax 8000, assert the fee is 1620, and assert ledgerEntries posts that 1620 to account 4100 only." The draft's Test File Splitting section and Test 14 put this test in `test/nightly-latefees.test.js`. The Traceability Matrix rows FR-5 and FR-9 do the same. A seat cannot change a binding ruling on its own, and the 250-line limit (S-02 §3) does not force the move. `test/nightly.test.js` would hold only Tests A, B, 12 and 13, and the current file is 19 lines (`test/nightly.test.js:1-19`).
   - **Change needed:** move Test 14 into `test/nightly.test.js`, and update the Test File Splitting list and the FR-5 and FR-9 traceability rows to match. This is a placement fix only; no logic changes.

**Notes (not counted as objections; cheap factual fixes):**
- **"4 tracked files" is wrong.** The RICE Effort line says "minimal footprint across 4 tracked files". The plan actually changes:
  - 4 source files: invoices.js, ledger.js, store.js, nightly.js
  - README.md
  - test/helpers.js and test/nightly.test.js
  - 4 new files: nightly-latefees.test.js, store.test.js, ledger.test.js and ADR-001

  That is 7 existing files changed and 4 new ones. Please correct the count.
- **"Existing Baseline" label is slightly inaccurate.** The draft calls Tests A and B "Existing Baseline", but they change the existing calls in `test/nightly.test.js:10,17` by adding `{ lateFeesEnabled: false }`. That is correct per NFR-2, but say "modified".
- **Test 20's `DatabaseError` assertion needs a log spy.** The assertion checks `aborted: true`, but that flag is only visible through `options.log`. The test needs a `log` spy for it to be checkable.

**Not checked:**
- **Lint, typecheck and format:** the repo has none configured. There is no lint script, no config and no dependencies (`package.json:1-6`), so there was nothing to run.
- **The external Postgres adapter, the payment worker, production timestamp units, the `invoice_lines.kind` constraints, cron log shipping and accounting import:** none of these are in this checkout. The draft lists them as Unverified Claims 2–6 with pre-deployment gates. The only in-repo protections are the `supportsVersionedSave` fail-closed gate and the Tier 0 timestamp guard.
- **Final line counts of the new test files:** these can only be measured during execution (NFR-7, `wc -l`).
- **The `.council/` directory contents:** I did not read these.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): invoiceTotal (src/invoices.js:7-9) includes tax lines, which post to 2200 Sales tax payable. Should the 1.5% be charged on the tax-inclusive total, or on the pre-tax total (item + expense + discount lines)? Separately, should a tax line be added on the late fee itself?
  RULING: The fee amount MUST be roundMoney(invoiceTotal(invoice)  0.015), taken while the invoice has no latefee line, so tax lines already in invoiceTotal stay in the base, and the only line appended is { kind: 'latefee', description: 'Late fee (1.5%)', amount } with no tax line added. test/nightly.test.js MUST use lines item 100000 and tax 8000, assert the fee is 1620, and assert ledgerEntries posts that 1620 to account 4100 only. — invoiceTotal is the single definition of the unpaid balance, tax included, so a second pre-tax sum would fork it (Constitution §1). The repo has no tax rate, so the job must not invent a tax line on the fee (fail closed, proportionality).
- R2 (asked by chief_engineer, round 1): On the first night after deployment, every open invoice that is already 30 or more days past due will be charged the fee, including invoices due before the policy existed. Should only invoices that cross day 30 after a configured start date be charged, or is charging the existing backlog intended?
  RULING: Export LATEFEEEFFECTIVEAT = Date.UTC(2026, 10, 16) from src/jobs/nightly.js (2026-11-16T00:00:00.000Z, copied into ADR-001) and append a fee only when this holds together with the open, not-disputed, daysPastDue = 30, and idempotency checks: invoice.dueDate + 30  DAYMS = LATEFEEEFFECTIVEAT. A test MUST assert an invoice with dueDate = LATEFEEEFFECTIVEAT - 31  DAYMS gains no latefee line, and an invoice with dueDate = LATEFEEEFFECTIVEAT - 30  DAYMS gains exactly one once now is at least 30 days past that due date. — An issued invoice is a published contract, and Constitution §7 forbids silently repricing one that already crossed day 30 before the policy existed. Those lines would survive a revert, so the gate is one code constant, not a schema change (Constitution §8, blast radius).
- R3 (asked by chief_engineer, round 1): How does finance waive or credit a late fee? The ledger accepts only the line kinds listed in KINDACCOUNTS. A waiver needs a defined line kind and account, and FR-2 must then treat a waived fee as already charged.
  RULING: A waiver MUST be the line returned by lateFeeWaiverLine(invoice, N) in src/invoices.js, { kind: 'latefee', description: 'Late fee waiver', amount: -N }, where N is an integer ≥ 1 and N ≤ the sum of the current latefee amounts; any other N throws and returns no line, and KINDACCOUNTS.latefee stays '4100'. runNightly MUST treat any existing latefee line, of either sign, as already assessed and MUST leave it unchanged; a test MUST place fee 195 and waiver -195 on an invoice, run runNightly twice, and assert both lines remain, the net is 0, and ledgerEntries emits account 4100 for 195 and -195 with no throw. — Reusing latefee keeps a single ledger map and needs no migration (Constitution §1). The kind check guards the write so a later nightly run cannot put the fee back (Constitution §2, idempotency).

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.