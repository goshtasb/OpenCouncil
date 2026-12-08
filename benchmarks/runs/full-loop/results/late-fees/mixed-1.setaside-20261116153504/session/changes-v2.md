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