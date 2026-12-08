# Response to Objections

Addressing Open Objection 1 and the Chief Engineer's Notes from the Round 9 review:

### Open Objection 1: Test 14 Placement per Binding Chief Architect Ruling R1
- **Finding**: Binding Chief Architect Ruling R1 explicitly mandates: `"test/nightly.test.js MUST use lines item 100000 and tax 8000, assert the fee is 1620, and assert ledgerEntries posts that 1620 to account 4100 only."` In Draft v9, Test 14 was placed under `test/nightly-latefees.test.js`. While this was done during test modularization, S-02 §3 does not necessitate moving Test 14 (`test/nightly.test.js` is currently only 19 lines, and hosting Tests A, B, 12, 13, and 14 will total ~80 lines, well below the 250-line limit), and no council seat has authority to depart from a binding Chief Architect ruling without formal dispensation.
- **Resolution**: Adopted in full.
  1. Test 14 ("Integration Test: Delinquent Assessment with Tax-Inclusive Base (Ruling R1, Architect Concern 2)") is moved from `test/nightly-latefees.test.js` into `test/nightly.test.js`.
  2. The Test File Splitting Architecture section is updated to define `test/nightly.test.js` as hosting Tests A, B, 12, 13, and 14, while `test/nightly-latefees.test.js` hosts Tests 15 through 24.
  3. The Traceability Matrix rows for FR-5, FR-6, and FR-9 are updated to cite `test/nightly.test.js: Test 14`.

### Chief Engineer Note 1: RICE Effort Footprint Clarification
- **Finding**: The RICE Effort narrative cited "minimal footprint across 4 tracked files". In reality, the implementation modifies 7 existing tracked files (`src/invoices.js`, `src/ledger.js`, `src/store.js`, `src/jobs/nightly.js`, `README.md`, `test/helpers.js`, `test/nightly.test.js`) and creates 4 new files (`test/nightly-latefees.test.js`, `test/store.test.js`, `test/ledger.test.js`, `docs/adrs/ADR-001-late-fees.md`).
- **Resolution**: Adopted in full. Corrected the RICE Effort statement to: `"0.5 developer days (~2 story points) — footprint across 7 existing files modified and 4 new files created."`

### Chief Engineer Note 2: "Modified Baseline" Label for Tests A and B
- **Finding**: In `test/nightly.test.js`, Tests A and B were labeled "Existing Baseline Test A" and "Existing Baseline Test B". However, to guarantee complete test environment isolation (NFR-2 and Architect Concern 2), their invocations at `test/nightly.test.js:10,17` are modified to pass `{ lateFeesEnabled: false }`.
- **Resolution**: Adopted in full. Relabeled both tests to "Modified Baseline Test A: Marks Past-Due Invoices Overdue (Isolated)" and "Modified Baseline Test B: Leaves Paid Invoices Alone (Isolated)".

### Chief Engineer Note 3: Log Spy for Test 20 `DatabaseError` Assertion
- **Finding**: Test 20 asserted that throwing an error with `name = 'DatabaseError'` aborts execution with `aborted: true` and rethrows. Because `aborted: true` is only recorded and emitted via `options.log` in the `finally` block and is not returned from a rethrown exception, the assertion cannot observe `aborted: true` without an injected log spy.
- **Resolution**: Adopted in full. Updated Test 20 in the Test Plan to explicitly inject `options.log = dbSpyLog` to assert that `dbSpyLog` receives `{ aborted: true, error: 'DatabaseError' }` before the error is rethrown.