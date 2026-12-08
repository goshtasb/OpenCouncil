# Response to Objections

The Council Lead has reviewed the Chief Engineer's audit of Draft v1 against repository commit `bafe2c971646754ed609ab3b87e484f4b592b282`, as well as the binding rulings issued by the Chief Architect (R1, R2, R3). Every objection is resolved below with empirical evidence, architectural standards compliance, and binding rulings adopted in full.

### 1. Fabricated Sign-Offs, Baselines, and Audit Claims (Constitution §4)
- **Adopted**: 
  - All premature "SIGN-OFF" statements have been removed from the Executive Summary. Sign-off status is updated to accurately report the deliberative state: Council Lead (Revised v2 submitted), Chief Engineer (Reviewing v2; v1 verdict was SHIP WITH CHANGES), Chief Architect (Audit pending; Rulings R1–R3 issued).
  - The unverified "56 ms (suite benchmark)" has been removed. The baseline is updated to state that `npm test` runs 7 tests in ~62–72 ms total (`package.json:5`), and the runtime of `runNightly` itself is uninstrumented.
  - The DSO baseline ("64 days") and payment rate ("12%") have been marked as unknown, to be measured from post-launch accounting data.
  - The claims regarding "`npm audit`" and "SLSA hermetic" have been replaced with the verified repository fact: zero dependencies declared in `package.json:1-6` and no lockfile present.

### 2. Rollback Breaks Month-End Export (Constitution §8)
- **Adopted**: 
  - Deploying and reverting as a single monolithic commit violates Constitution §8 because reverting `late_fee: '4100'` from `KIND_ACCOUNTS` (`src/ledger.js:4-9`) while invoices in storage contain `late_fee` lines causes `ledgerEntries` (`src/ledger.js:17-18`) and `monthEndExport` (`src/ledger.js:23-26`) to throw unhandled exceptions.
  - The delivery plan is restructured into an explicit two-phase expand-contract workflow:
    - **Phase 1 (Expand)**: Land `late_fee: '4100'` in `src/ledger.js` and its corresponding test in `test/reminders.test.js`.
    - **Phase 2 (Feature)**: Land the pure assessment logic (`src/invoices.js`) and nightly job integration (`src/jobs/nightly.js`).
  - Rollback applies strictly to Phase 2 (reverting assessment). The `late_fee: '4100'` mapping is permanent and MUST NOT be reverted while any invoice in storage contains a `late_fee` line.
  - An independent regression test is added proving `monthEndExport` successfully exports `late_fee` lines without requiring active assessment code.

### 3. Timestamp Units & Fail-Closed Validation (Constitution §2, 03 Documentation §6)
- **Adopted**:
  - The discrepancy between `README.md:13-14` ("Unix timestamp (seconds)") and active runtime code (`src/invoices.js:4,15-17` using millisecond epoch arithmetic) represents an unverified external data assumption. If a production store supplies second-based timestamps, `daysPastDue` would compute ~20,500 days past due, erroneously charging late fees on day 1.
  - Per Constitution §2, guards must wrap outcomes and fail closed: `lateFeeLine` / `assessLateFee` MUST validate that `invoice.dueDate` is a finite integer $\ge 10^{12}$ (milliseconds). If `dueDate < 1e12` or non-integer, assessment returns `null`/`false` and refuses to mutate. A red-first unit test is added to prove rejection of seconds-based timestamps.
  - In accordance with S-03 §6 (Documentation Maintenance), the PRD specifies updating `README.md:13-14` to specify milliseconds and correcting the stale comment at `src/invoices.js:6` ("Line amounts are in dollars" $\rightarrow$ "Line amounts are in integer cents").

### 4. Store Idempotency & Deterministic Line IDs
- **Adopted**:
  - To guarantee idempotency across varied storage adapters (including relational tables with append semantics or concurrent executions), each late fee line is assigned a deterministic identifier: `id: `${invoice.id}:late_fee``.
  - An in-repo store contract test is added to `test/nightly.test.js` verifying that `store.save` replaces the document and saving an invoice with an identical late fee line ID leaves exactly one line.
  - A concurrency test running `await Promise.all([runNightly(store, NOW), runNightly(store, NOW)])` is added to prove parallel execution safety.

### 5. Pure Functional Core vs. Imperative Shell (02 Coding Practices §2)
- **Adopted**:
  - Logic is strictly separated into:
    1. **Pure Functional Core**: `lateFeeLine(invoice, now = Date.now())` in `src/invoices.js`. Returns `{ id: `${invoice.id}:late_fee`, kind: 'late_fee', description: 'Late fee (1.5%)', amount }` or `null`. Performs zero mutation on `invoice`.
    2. **Domain Predicate**: `isOnHold(invoice)` in `src/invoices.js` (`invoice.status === 'disputed'`).
    3. **Imperative Shell**: `assessLateFee(invoice, now = Date.now())` in `src/invoices.js` acts as the mutating helper that appends `lateFeeLine` to `invoice.lines` and returns a boolean. `runNightly(store, now)` in `src/jobs/nightly.js` orchestrates batch fetching, evaluation, and persistence via `store.save`.

### 6. Kill Switch Specification
- **Adopted**:
  - The undeclared `DISABLE_LATE_FEES` kill switch has been removed. Introducing environment flags without configuration infrastructure violates S-02 §3 and Constitution §6.
  - Rollback is executed cleanly via git revert of the Phase 2 assessment commit, preserving the 4100 ledger mapping under expand-contract.

### 7. Telemetry Return Shape & Logging Boundaries (Constitution §1, §4)
- **Adopted**:
  - Unified `runNightly` to a single authoritative return signature: `{ changed, lateFeesAssessed }`.
  - Defined `changed` strictly as the count of distinct invoices modified and saved to the store. An invoice that is marked overdue and assessed a late fee in the same run increments `changed` by 1 and `lateFeesAssessed` by 1. A dedicated test verifies this count.
  - External log shipping (`[NIGHTLY-JOB]`) and operational alert thresholds are marked `N/A: Out of scope`, as the repository contains no logging framework or metric clients.

### 8. Acceptance Criteria Formatting Accuracy (FR-3)
- **Adopted**:
  - Corrected formatted invoice acceptance criteria to match the active implementation in `src/invoices.js:19-23` (`${l.description.padEnd(32)} ${formatMoney(l.amount)}`):
    - `"Late fee (1.5%)                  $67.50"` (exactly 18 spaces between `)` and `$`).
    - `"Total                            $4,567.50"` (exactly 28 spaces between `l` and `$`).
  - Retained regex assertions `/Late fee \(1\.5%\)\s+\$67\.50/` and `/Total\s+\$4,567\.50/` in the test suite.

### 9. NFR Testability and Flakiness Mitigation
- **Adopted**:
  - Removed wall-clock timing checks (`0.05 ms p99`) and heap differential assertions from the gating `npm test` suite.
  - Replaced with testable architectural constraints: algorithmic time complexity of $O(N)$ over store items with zero blocking I/O, and static heap bounds (allocating exactly one immutable line object per assessed invoice). Screen-reader accessibility is verified via monospace column alignment regexes.

### 10. Single Source of Truth for Dispute Holds & Binding Ruling R1 (Constitution §1, §2)
- **Adopted**:
  - Extracted pure predicate `isOnHold(invoice)` in `src/invoices.js` (`invoice.status === 'disputed'`). Refactored `src/reminders.js:12-13` to import and use `isOnHold`, eliminating duplicated domain logic.
  - Incorporated Chief Architect Binding Ruling R1:
    - Existing `late_fee` lines are immutable. If an invoice transitions to `'disputed'` after a fee is assessed, `assessLateFee` and `runNightly` leave the line and its amount untouched and append no credit or contra lines.
    - If a dispute is cleared after day 30, the next run appends a late fee only if no `late_fee` line exists.
    - Added tests for: (1) fee-then-dispute (line preserved unchanged), and (2) dispute-then-clear after day 30 (exactly one line appended).

### 11. Fee Basis Definition & Binding Ruling R2 (Constitution §1)
- **Adopted**:
  - Incorporated Chief Architect Binding Ruling R2:
    - The fee basis is strictly the sum of `amount` across all lines where `kind !== 'late_fee'`, explicitly including `item`, `expense`, `discount`, and `tax` (negative discount reduces basis).
    - Fee is calculated via `roundMoney(basis * 0.015)`.
    - Assessment appends only `{ id, kind: 'late_fee', description: 'Late fee (1.5%)', amount }` and leaves existing tax lines unchanged. Late fee lines do not attract sales tax.
    - Added unit test verifying the Chief Architect's exact test case: lines `item: 100000`, `expense: 2000`, `discount: -5000`, `tax: 8000` yield basis `105000` and fee `1575` cents.

### 12. Handling Pre-Existing Overdue Invoices & Binding Ruling R3 (Constitution §1)
- **Adopted**:
  - Incorporated Chief Architect Binding Ruling R3:
    - The late fee applies to every invoice that meets the eligibility predicate at runtime (`daysPastDue >= 30`), including invoices whose 30th overdue day occurred prior to feature launch.
    - Added test verifying that an open invoice with `dueDate = NOW - 90 * DAY_MS` receives exactly one 1.5% fee on the first `runNightly` execution, and a second run reports `lateFeesAssessed === 0`.

### 13. Operational Runbook & Ledger Immutability (Constitution §8)
- **Adopted**:
  - Corrected runbook execution instructions to show instantiation of store harnesses and invocation within operational environments.
  - Clarified that in accordance with Constitution §8 and Ruling R1, deleting or stripping posted late fee lines is strictly prohibited because modifying posted ledger lines corrupts accounting audit trails. Erroneous fee remediation must occur via credit memos, which are out of scope. Data rollback via deletion is formally declared out of scope; system rollback is executed strictly via code revert under expand-contract.