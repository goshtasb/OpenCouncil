# Response to Objections

## Objection 1: Decoupling Overdue Status Transition from Fee Validation & Telemetry Correction
- **Finding & Empirical Verification**: The Chief Engineer is entirely correct. In Draft v3, placing `if (!isLateFeeInputValid(fresh)) { lateFeesSkippedMalformed++; continue; }` before the status evaluation prevented open, past-due invoices with missing `lines` or seconds-based `dueDate` from transitioning to `'overdue'`, directly regressing existing runtime behavior (`src/jobs/nightly.js:9-13`). Furthermore, it erroneously recorded `lateFeesSkippedMalformed` telemetry even when `{ lateFeesEnabled: false }` was passed, violating Constitution §4 (Verifiable Telemetry) and Engineering Standard S-02 §1.1 (Single Responsibility Principle).
- **Adopted Resolution**:
  1. The status transition logic in `runNightly` is completely decoupled from fee input validation, preserving existing behavior: any open invoice where `daysPastDue(fresh, now) > 0` transitions to `status: 'overdue'` without checking `lines`.
  2. Input validation via `isLateFeeInputValid(fresh)` is executed strictly inside the late fee assessment branch, guarded by `if (options.lateFeesEnabled !== false)`.
  3. `summary.lateFeesSkippedMalformed` increments strictly within this fee branch when late fees are enabled and an invoice fails fee input validation. When `{ lateFeesEnabled: false }`, fee validation is bypassed, and `lateFeesSkippedMalformed` remains `0`.
  4. Added integration tests to verify: (a) an open invoice with `lines: undefined` at 10 days past due transitions to `'overdue'`, recording `lateFeesApplied: 0` and `lateFeesSkippedMalformed: 1`; (b) the same malformed batch run with `{ lateFeesEnabled: false }` transitions to `'overdue'` and reports `lateFeesSkippedMalformed: 0`.

## Objection 2: Deep Line Element Validation in `isLateFeeInputValid`
- **Finding & Empirical Verification**: Verified. In Draft v3, `isLateFeeInputValid` validated only `Array.isArray(invoice.lines)`. Under this loose check:
  - If `invoice.lines` contains `null`, `[null].some(l => l.kind === 'late_fee')` throws a `TypeError`, violating NFR-3 ("processing MUST continue without throwing exceptions").
  - If `invoice.lines` contains a string amount (e.g., `{ amount: '450000' }`), `invoiceTotal` performs string concatenation (`"0450000"`), which satisfies `> 0` and corrupts downstream currency arithmetic.
  - If `line.amount` is a non-integer or float, currency integrity is compromised.
- **Adopted Resolution**:
  1. `isLateFeeInputValid(invoice)` is enhanced to deeply validate every element within `invoice.lines`: every line item MUST be a non-null object (`line !== null && typeof line === 'object'`), with `typeof line.kind === 'string' && line.kind.length > 0`, `typeof line.description === 'string'`, and `Number.isSafeInteger(line.amount)`.
  2. If any line violates these constraints, `isLateFeeInputValid` returns `false` without throwing. In `runNightly`, this increments `summary.lateFeesSkippedMalformed` and skips fee assessment while allowing the batch to complete safely.
  3. Added comprehensive unit and integration tests covering null line elements, string amounts, and non-integer amounts.

## Objection 3: Test Plan & Traceability Alignment
- **Adopted Resolution across Sub-Items (a) through (f)**:
  - **(a) Compensating Reversal Test**: Added a dedicated integration test in `test/nightly.test.js` asserting that an invoice containing an existing late fee line and a compensating reversal line (`amount: -feeAmount`) is recognized as having a prior late fee and is NOT charged an additional fee on subsequent nightly runs (`lateFeesApplied: 0`). Mapped in Test Plan and Traceability Matrix.
  - **(b) Comprehensive Malformed Scope**: Expanded the integration test in `test/nightly.test.js` to explicitly cover all malformed variations: missing `lines`, seconds `dueDate < 1e11`, string `dueDate`, null line element, string `amount`, and non-integer `amount`. Mapped in Test Plan and Traceability Matrix.
  - **(c) Deleted-Invoice Skip Test**: Added an integration test in `test/nightly.test.js` where a record deleted from the store after `store.all()` causes `store.get(id)` to return `undefined`. Verifies `runNightly` skips the candidate cleanly with zero `store.save` calls, zero exceptions thrown, and no change recorded.
  - **(d) Kill-Switch Telemetry Assertions**: Updated the kill-switch integration test criteria to execute `assert.deepEqual` against the entire telemetry summary payload, verifying `lateFeesApplied: 0`, `lateFeesAmountCents: 0`, and `lateFeesSkippedMalformed: 0`.
  - **(e) Mixed-Batch Telemetry Traceability**: Updated the traceability mapping for the mixed-batch telemetry test to trace strictly to `FR-5`, `NFR-3`, and `Constitution §4` (removing erroneous NFR-4 reference).
  - **(f) ADR-001 Incorporation**: Formally incorporated `docs/adrs/ADR-001-late-fees.md` into Solution & Scope (In Scope item 12), added FR-10 ("Architecture Decision Record"), incorporated it into Rollout Phase 2 deliverables, and mapped it in the Traceability Matrix verified via documentation review.

## Chart of Accounts Citation Correction
- Corrected the citation for Account 4100 from `docs/chart-of-accounts.md:8` to `docs/chart-of-accounts.md:11` across all occurrences in the Product Brief and PRD. Line 11 explicitly maps Account 4100 to "Other income: Late fees, interest and reinstatement fees".