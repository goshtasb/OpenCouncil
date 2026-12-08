# Response to Objections

### 1. Tests Required by Rulings R2 and R3 Missing from Test Plan (Constitution §5)
- **Status**: Adopted in full.
- **Changes**:
  1. **Ruling R2 (Tax Line Preservation & Assessment Verification)**: Added unit test `'assessLateFee preserves existing tax lines and appends fee per Ruling R2'` to `test/invoices.test.js` in the Test Plan. This test evaluates an invoice with lines `item: 100000`, `expense: 2000`, `discount: -5000`, and `tax: 8000` (snapshotting the tax line). It calls `assessLateFee(inv, NOW)` and asserts: `res.assessed === true`, total line count increases from 4 to 5, `inv.lines.filter(l => l.kind === 'tax').length === 1`, the tax line is `assert.deepEqual` to its pre-assessment snapshot, and line 5 is `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount: 1575 }`.
  2. **Ruling R3 (Overdue Backlog Sequential Integration Test)**: Added integration test `'assesses exactly one fee on invoice 90 days overdue at launch per Ruling R3'` to `test/nightly.test.js` in the Test Plan. This test seeds a store with `invoice({ dueDate: NOW - 90 * DAY_MS })`, executes `runNightly(store, NOW)` twice sequentially, asserts that the first invocation returns `lateFeesAssessed: 1`, the second returns `lateFeesAssessed: 0`, and the stored invoice contains exactly one `late_fee` line.
  3. **Traceability Matrix**: Mapped `'assessLateFee preserves existing tax lines and appends fee per Ruling R2'` to FR-1.1 (Ruling R2) and `'assesses exactly one fee on invoice 90 days overdue at launch per Ruling R3'` to FR-2.2 (Ruling R3).

### 2. North Star Metric Cohort and Window Definition (Review Contract, Rule 4)
- **Status**: Adopted in full.
- **Changes**:
  - Revised the definition and measurement methodology for the North Star metric ("Collection Acceleration Rate on Eligible Overdue Invoices") in the Success Metrics table:
    - **Cohort / Denominator**: Invoices in the forward cohort (`dueDate + 30 * DAY_MS >= launchDate`) that have an assessed `late_fee` line (confirming they reached 30 days overdue unpaid and incurred a fee) and whose 14-day post-eligibility observation window has closed (`dueDate + 44 * DAY_MS <= measurementDate`).
    - **Success Condition / Numerator**: Invoices within that denominator whose `paidAt` (ms) timestamp falls strictly within `(dueDate + 30 * DAY_MS, dueDate + 44 * DAY_MS]`.
    - **Exclusions**: Invoices without a `late_fee` line (paid on or before day 30) are excluded to isolate the deterrent effect of the fee; invoices whose 14-day window has not yet elapsed (`dueDate + 44 * DAY_MS > measurementDate`) are excluded to prevent counting immature observation windows as settlement failures.

### 3. Factual Reporting of Review & Sign-Off Status in Executive Summary (Constitution §4)
- **Status**: Adopted in full.
- **Changes**:
  - Updated the "Autonomous Council Sign-Off Status" table to reflect the Chief Engineer's review of Draft v4 (`SHIP WITH CHANGES (3 objections)`) and the current status for Draft v5 (`Council Lead: SIGNED OFF`, `Chief Engineer: PENDING REVIEW`, `Chief Architect: PENDING FINAL AUDIT`).
  - Replaced the premature consensus statement in the "Operator Decision" section with exact, factual governance language:
    "Draft v5 addresses the three Draft v4 objections; Chief Engineer and Chief Architect reviews of v5 are pending. Per council standing delegation, the final specification will be presented for Operator approval once all three council seats confirm unanimous sign-off with zero remaining concerns. Execution will proceed autonomously upon approval."