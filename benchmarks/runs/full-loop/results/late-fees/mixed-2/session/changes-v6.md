# Response to Objections

### Objection 1: Line-Kind Identifier Citation & Binding Ruling Conflict
- **Chief Engineer Objection**: Draft v5 cited `docs/chart-of-accounts.md#L11` as the source for the line-kind identifier `'late_fee'` and claimed FR-1 was "fulfilling the published finance specification." In reality, `docs/chart-of-accounts.md:11` names Account `4100` (`Other income: Late fees, interest and reinstatement fees`) but leaves the line-kind identifier blank (unlike rows 8–10 and 12, which define `` `tax` ``, `` `item` ``, `` `expense` ``, and `` `discount` ``). Furthermore, Draft v5 used `'late_fee'` (with underscore), overriding binding Chief Architect Ruling R1's literal text (`kind === 'latefee'`) and compliance clause.
- **Resolution & Evidence**: Adopted in full.
  - *Chief Architect Ruling R2*: Binding Ruling R2 explicitly resolves the question: *"The late-fee line kind MUST be exactly latefee in invoice.lines, in KINDACCOUNTS (latefee: '4100'), and in tests; R1's compliance clause accepts that spelling and no other — the first runNightly MUST leave exactly one line with kind === 'latefee', and a second runNightly on the same store MUST return { changed: 0, lateFeesAssessed: 0 } with the same lines, asserted by node --test test/nightly.test.js (a kind of latefee fails the clause)."*
  - Key Assumptions 7 and 8 and the FR-1 scope line have been rewritten: Account `4100` is derived from `docs/chart-of-accounts.md:11`, while the identifier `'latefee'` is a council-established standard formally bound by Ruling R2.
  - The identifier `'latefee'` (unseparated, no underscore) is adopted across the entire document: Solution & Scope, Key Assumptions, FR-1 through FR-6, ADR-001, Test Plan, Traceability Matrix, Observability, and Rollout.

### Objection 2: Contradictory & Missing Nightly Test Fixtures
- **Chief Engineer Objection**:
  1. The FR-4 acceptance criterion referenced "another open invoice 5 days past due", while the Test Plan referenced "an open 10-day past due invoice".
  2. Neither specification provided a `status` or `dueDate` for the malformed existing-fee invoice; if `status: 'open'`, it would transition to `'overdue'` and increment `changed` to 2 under `src/jobs/nightly.js:9`, contradicting `{ changed: 1, lateFeesAssessed: 0 }` and "MUST remain untouched".
  3. The test `skips save when store.get returns undefined` had no fixture or wrapper specified; because `src/store.js:7-8` uses an in-memory Map where an ID present in `all()` always resolves in `get(id)`, a wrapper harness is required to simulate this condition.
- **Resolution & Evidence**: Adopted in full.
  - *Pinning Overdue Day Count*: Pinned to exactly 10 days past due (`dueDate: NOW - 10 * DAY_MS`, `status: 'open'`) consistently across FR-4 Acceptance Criteria and the Test Plan.
  - *Explicit Malformed Fixture*: Specified explicit fixture fields for the existing-fee invoice: `status: 'overdue'`, `dueDate: NOW - 40 * DAY_MS`, and lines `[{ kind: 'item', description: 'March retainer', amount: 450000 }, { kind: 'latefee', description: 'Late fee (1.5%)', amount: 6750 }, { kind: 'item', description: 'Invalid item', amount: NaN }]`. Because `status` is already `'overdue'` and `hasLateFee(invoice)` is true, Pass 2 executes zero writes on this record, the 10-day overdue invoice transitions to `'overdue'`, and `runNightly` cleanly returns `{ changed: 1, lateFeesAssessed: 0 }`.
  - *Undefined-Get Wrapper Harness*: Specified the complete wrapper harness in the Test Plan: `all()` delegates to `inner.all()`, `get(id)` returns `undefined`, and `save(inv)` is spied. Asserted zero calls to `save()` and return value `{ changed: 0, lateFeesAssessed: 0 }`.

### Objection 3: Single Source of Truth Inconsistencies & Deployment Plan Drift
- **Chief Engineer Objection**:
  1. `LATE_FEE_DAYS = 30` was cited under S-02 §4 compliance, but was omitted from FR-2's exports while FR-3 hardcoded `daysPastDue(invoice, now) >= 30`, violating Constitution §1 (Single Source of Truth) by maintaining two candidate threshold definitions.
  2. S-03 §6 and the Executive Summary referred to a separate "Commit C", whereas the Rollout section consolidated documentation into Commit B; also, the replacement text for `README.md:23` was omitted.
- **Resolution & Evidence**: Adopted in full.
  - *Single Source for Threshold*: Exported `LATE_FEE_DAYS = 30` explicitly from `src/invoices.js` in FR-2 and bound `isInLateFeeScope` in FR-3 directly to `daysPastDue(invoice, now) >= LATE_FEE_DAYS`.
  - *Consolidated Two-Commit Plan*: Eliminated all references to "Commit C" across the document. The rollout is strictly two commits: Commit A (ledger mapping and `test/ledger.test.js`) and Commit B (feature implementation, tests, and co-located documentation updates per S-03 §6).
  - *Authoritative README Replacement*: Explicitly specified the replacement sentence for `README.md:23`:
    `"src/jobs/nightly.js runs once a day at 02:00 from cron, marks invoices overdue, and adds a one-time 1.5% late fee line at 30+ days past due. If a run fails, ops re-runs it by hand, so a day can see more than one run."`