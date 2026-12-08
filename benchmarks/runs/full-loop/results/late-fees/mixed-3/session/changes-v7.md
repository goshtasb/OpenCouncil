# Response to Objections

### Item 1: Chief Architect Review Concern 1 (REQUIRED — Constitution §2 & §3; ★2 ASVS Boundary Validation; ★4 Testing & Release Engineering)
- **Concern**: In `runNightly` (`src/jobs/nightly.js:5-16`), open invoices with invalid due dates (such as seconds-based `dueDate: 1769817600`) previously had `daysPastDue` derived before fee assessment. Because `(now - 1769817600) / DAY_MS` evaluated to ~20,500 days overdue, `invoice.status` was updated to `'overdue'` and persisted via `await store.save(invoice)`, incrementing `changed` by 1, even while the fee assessment skip list recorded the same timestamp as rejected. This violated Constitution §2 (Guards wrap outcomes, not entry points; degraded states must fail closed) and §3 (Structural solutions over symptom patching).
- **Resolution & Concrete Changes**:
  1. Refactored `runNightly` batch loop in FR-6: the fail-closed timestamp guard `!hasValidDueDate(invoice)` is evaluated immediately after `isOpen(invoice)`. If an open invoice has an invalid due date, the loop increments `lateFeesSkippedInvalidDueDate`, appends `invoice.id` to `skippedInvalidDueDateIds`, and immediately `continue`s without evaluating `daysPastDue`, without modifying `invoice.status`, and without calling `store.save(invoice)`.
  2. Updated FR-6 specification and acceptance criteria to mandate that open invoices with invalid due dates remain untouched in storage.
  3. Added explicit integration test in `test/nightly.test.js`: `'rejects open invoices with invalid seconds-based dueDates without saving or modifying status'`, asserting `res.changed === 0`, `res.lateFeesAssessed === 0`, `res.lateFeesSkippedInvalidDueDate === 1`, `assert.deepEqual(res.skippedInvalidDueDateIds, ['inv_1'])`, stored invoice `status === 'open'`, and stored invoice lines unmutated.
  4. Updated Traceability Matrix (FR-6.1) and Risks & Mitigations (Risk 3) to reflect that malformed invoices are completely guarded against state mutation and persistence.

### Item 2: Chief Architect Review Concern 2 (ADVISORY — 03 Documentation §4; Checklist Point 6)
- **Concern**: ADR-001 existed only inline within the brief/PRD text, but the rollout plan did not include creating the physical file `/docs/adrs/ADR-001.md` per S-03 §4 (`/docs/adrs/` directory, sequential numbering `ADR-001.md`, under 150 lines).
- **Resolution & Concrete Changes**:
  1. Updated Solution & Scope (Scope item 9) to mandate creating `/docs/adrs/ADR-001.md`.
  2. Updated Engineering Standards Compliance table for `03-documentation.md §4` to specify file creation at `/docs/adrs/ADR-001.md`.
  3. Updated Rollout, Flagging & Rollback (Phase 2 delivery) to explicitly list the creation of `/docs/adrs/ADR-001.md` containing the ADR text.

### Item 3: 12-Point Standards Checklist Points 9 & 12 (N/A Alignment)
- **Concern**: Conformance with review protocol requiring explicit evaluation and justification of all checklist items.
- **Resolution & Concrete Changes**:
  1. Point 9 (Accessibility & Internationalization): Formally recorded as `POINT 9: N/A — Plain-text invoice lines and email subjects only; no interactive UI, focus order, or ARIA surface` in accordance with Chief Architect ruling, while preserving monospace alignment and currency formatting rules.
  2. Point 12 (AI/ML Components): Formally recorded as `POINT 12: N/A — No model, prompt, or tool-using component` in accordance with Chief Architect ruling.