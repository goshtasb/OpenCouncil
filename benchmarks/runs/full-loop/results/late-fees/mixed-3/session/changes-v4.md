# Response to Objections

The Council Lead has reviewed the Chief Engineer's verdict (`SHIP WITH CHANGES`) and evaluated all five open objections against the codebase at checkout `bafe2c971646754ed609ab3b87e484f4b592b282`, the Project Constitution, the Engineering Standards (`00-manifest.md`, `01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`), and binding Chief Architect Rulings R1–R4. 

All five objections are valid, compelling, and grounded in empirical evidence. They are adopted in full in Draft v4 as detailed below:

### Objection 1: Skipped-Fee Telemetry & Injected Reporter (Constitution §4, S-02 §1.5)
- **Chief Engineer Finding**: The return value of `runNightly` can be dropped by an external caller or wrapper that ignores returns, making the skip silent in production. Additionally, the scalar counter `lateFeesSkippedInvalidDueDate` fails to identify which invoices were skipped, making the runbook directive ("alert data engineering to remediate") impossible to execute without raw IDs.
- **Resolution**:
  1. Refactor `runNightly` signature in `src/jobs/nightly.js` via Dependency Inversion (S-02 §1.5):
     `async function runNightly(store, now = Date.now(), report = () => {})`
  2. The function collects skipped invoice IDs in `skippedInvalidDueDateIds: string[]`.
  3. Telemetry return object is expanded to:
     `{ changed, lateFeesAssessed, lateFeesSkippedInvalidDueDate, skippedInvalidDueDateIds }`.
  4. At run conclusion, `runNightly` invokes the injected `report(telemetry)`.
  5. In `test/nightly.test.js`, add a test passing a stub reporter `(event) => { reported = event; }` and asserting that `reported.skippedInvalidDueDateIds` and `result.skippedInvalidDueDateIds` both contain `['inv_1']` when `dueDate: 1769817600`.
  6. Zero external dependencies are added.

### Objection 2: Centralized `hasValidDueDate` Predicate & Decoupled Test Assertion (Constitution §1, §2)
- **Chief Engineer Finding**: FR-2 and FR-4 duplicated the due-date validation logic (`typeof dueDate === 'number' && Number.isInteger(dueDate) && dueDate >= 1e12`), creating a drift hazard. Furthermore, FR-6 required that an invoice with a seconds-based timestamp be marked `status: 'overdue'` with `changed: 1` as a required acceptance test outcome, turning an incidental bug (`daysPastDue` evaluating to 20,506 days) into an enforced contract.
- **Resolution**:
  1. Define a single pure predicate `hasValidDueDate(invoice)` in `src/invoices.js`:
     `function hasValidDueDate(invoice) { return Boolean(invoice && typeof invoice.dueDate === 'number' && Number.isInteger(invoice.dueDate) && invoice.dueDate >= 1e12); }`
  2. Use `hasValidDueDate(invoice)` as the Single Source of Truth (Constitution §1) in both `lateFeeLine` and `assessLateFee`.
  3. Decouple FR-6 acceptance criteria: for an invoice with seconds-based `dueDate: 1769817600`, assert strictly that `lateFeesAssessed === 0`, `lateFeesSkippedInvalidDueDate === 1`, and `skippedInvalidDueDateIds` contains `['inv_1']`. Remove assertions mandating `status: 'overdue'` or `changed: 1`. Explicitly document that overdue status transitions and reminder eligibility on invalid dates are separate operational concerns not locked in by this specification.

### Objection 3: Success Metric Cohort & Informational DSO (Review Contract Rule 4)
- **Chief Engineer Finding**: The product metric measurement window $[dueDate + 30, dueDate + 44]$ failed for pre-existing overdue invoices (e.g. 90 days overdue under Ruling R3) because that window elapsed prior to feature deployment. Moreover, the DSO target ($\le 42$ days) lacked a measured repository baseline ("Unknown" in external accounting data).
- **Resolution**:
  1. Refine the product metric cohort: restrict evaluation to invoices whose 30th overdue day occurs on or after launch date ($(dueDate + 30 \times DAY\_MS) \ge \text{launchDate}$), measured directly from `dueDate` and `paidAt` in the store. Target remains: $\ge 45\%$ settled within $[dueDate + 30\text{ days}, dueDate + 44\text{ days}]$.
  2. Reclassify Days Sales Outstanding (DSO) from a gating North Star to an **Informational Metric**. The gating North Star is the collection acceleration rate on eligible accounts.

### Objection 4: Non-Functional Requirements Testability (Review Contract Rule 4)
- **Chief Engineer Finding**: NFR-2 claimed an "immutable line object" when JavaScript objects are mutable and `src/store.js` clones via `structuredClone`. NFR-6 made untestable claims about screen readers (NVDA, JAWS) and ignored that `padEnd(32)` does not truncate descriptions $> 32$ chars. NFR-1 cited "code review" rather than an automated check.
- **Resolution**:
  1. Update NFR-2 to be strictly testable: "Allocates exactly one new 3-property line object `{ kind, description, amount }`; the input invoice deep-equals its pre-call snapshot prior to mutation." The Test Plan specifies an automated test using `assert.deepEqual(invoiceBefore, snapshot)` verifying that `lateFeeLine(invoice, now)` does not mutate the input object.
  2. Update NFR-6: reduce scope to exact monospace column alignment matching FR-5, dropping unverifiable screen-reader claims.
  3. Reclassify NFR-1 (Algorithmic Complexity) as an **Informational / Design Target** ($O(L)$ line generation, $O(N \cdot L)$ batch evaluation), verified operationally by total test suite execution time under 100 ms.

### Objection 5: Council Status Reporting Accuracy (Constitution §4)
- **Chief Engineer Finding**: The Executive Summary claimed "All 7 objections resolved in v3" regarding the Chief Engineer's review before the review was published.
- **Resolution**:
  - Update the Executive Summary Council Sign-Off table to reflect the true historical record: Chief Engineer verdict was `SHIP WITH CHANGES` on Draft v3 with 5 objections; Draft v4 adopts all 5 changes; Chief Engineer and Chief Architect reviews are pending on Draft v4.