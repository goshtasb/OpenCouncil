# Response to Objections

### Objection 1: Nightly Batch Validation Scope and Pre-Write Abort Semantics (Constitution §4, §5)
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: In the single-pass implementation of `src/jobs/nightly.js#L7-L13`, calling `store.save()` sequentially as invoices are processed causes partial persistence if an invalid invoice is encountered mid-batch (e.g. invoice 3 fails after invoices 1 and 2 are already written). This directly violates Constitution §4 ("Logged state, metrics, and event emissions must match what actually executed") and §5 ("Fixed Means Tested").
- **Resolution**:
  1. **Two-Pass Execution Architecture**: `runNightly(store, now)` is specified as a strict two-pass routine:
     - **Pass 1 (Pure Validation & Change Planning)**: Evaluates the snapshot returned by `store.all()`. For every invoice that reaches fee calculation (validation scope: `isOpen(invoice) === true`, `invoice.status !== 'disputed'`, and `daysPastDue(invoice, now) >= 30`), inspects all lines. If any line contains a non-integer or NaN amount (`!Number.isInteger(line.amount)`), it instantiates and throws `InvalidInvoiceAmountError` *before any call to `store.save()`*. This aborts the entire batch run cleanly, preventing partial overdue status transitions or partial fee applications.
     - **Pass 2 (Fresh Fetch, Re-check, & Persistence)**: For each invoice planned for modification, executes `store.get(id)` to retrieve the fresh record, re-runs eligibility through the pure applier (per Ruling R1), and persists via `store.save()` only if modification is still required.
  2. **Pass 2 Re-Read Failure Semantics**: If a freshly re-read invoice from `store.get(id)` fails line validation during Pass 2 (due to a concurrent write introducing a malformed line), any saves already committed during Pass 2 remain in place. This behavior is safe, consistent, and idempotent: subsequent runs will re-evaluate store state cleanly under Ruling R1.
  3. **Typed Error Structure**: `InvalidInvoiceAmountError` (subclassing `TypeError`) MUST expose property `invoiceId: string` and its error message MUST include the invoice ID (e.g., `Invalid non-integer amount in line on invoice ${invoiceId}`).
  4. **Test Verification**: Added test case `aborts nightly batch on invalid line amount before any writes` where the store contains a valid fee-eligible invoice followed by an invalid fee-eligible invoice; asserts that `InvalidInvoiceAmountError` is thrown with matching `invoiceId` and verifies that the valid invoice in the store remains untouched.

### Objection 2: Bounded Concurrency Criteria and Guardrail Metric Under Ruling R1 (Constitution §4)
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: Chief Architect Ruling R1 strictly binds the store contract to `all()`, `get(id)`, and `save(invoice)` without version fields or atomic conditional writes. In `src/store.js#L8-L10`, `get` and `save` are separate, non-atomic asynchronous operations. A concurrent payment or dispute arriving in the microsecond window between `store.get(id)` and `store.save()` could technically be overwritten. Stating that zero overwrites occur between `all()` and `save()` over-promised what the R1 store contract can deliver.
- **Resolution**:
  1. **Criterion Precision**: Reworded the FR-4 concurrency acceptance criterion to specify that save MUST NOT be called when payment or dispute status is "recorded after `store.all()` and before `store.get(id)`".
  2. **Guardrail Metric Calibration**: Restated the guardrail metric as: "Zero (`0`) overwritten payments or disputes within the R1 store concurrency ceiling (i.e. all payments or disputes recorded prior to `store.get(id)` are fully protected)".
  3. **Test Stub Specification**: Specified the integration test stub in `test/nightly.test.js`: wraps `createStore` so that `get('inv_1')` intercepts the call and returns the cloned record with `paidAt: NOW` and `status: 'paid'`. Asserts that `store.save()` is never invoked for `'inv_1'` and that its persisted state remains `'paid'`.
  4. **ADR-001 Consequences**: Formally documented the residual window between `store.get(id)` and `store.save()` as an accepted architectural risk under Ruling R1's interface constraints.

### Objection 3: Operational Runbook Repair and Job Wrapper Unverified Claim
- **Status**: Adopted in full.
- **Analysis & Code Evidence**: The previous runbook command `node -e "require('./src/jobs/nightly').runNightly(store)"` threw a `ReferenceError` because `store` is not defined in scope. The repository checkout contains only the library modules (`src/jobs/nightly.js`), with no CLI runner, bin script, or crontab file.
- **Resolution**:
  1. **Runbook Correction**: Replaced the non-executable command with the standard operational instruction: "Re-trigger the production cron entry point or scheduling wrapper".
  2. **Unverified Claims Addition**: Added `README.md#L23-L24` to the Unverified Claims table, documenting that production cron execution at 02:00 and manual ops re-run wrappers exist outside this checkout. The idempotency and safe retry guarantees are verified at the library boundary via `runNightly(store, now)` in `test/nightly.test.js`.

### Non-Blocking Notes & Engineering Standards Alignments
- **Line Kind Spelling**: Added an explicit assertion in the test suite verifying that the invoice line kind is `'late_fee'` (with underscore) conforming to `docs/chart-of-accounts.md#L11` and reconciling the informal spelling `'latefee'` in Ruling R1's narrative.
- **Commit C Scope & Co-Location**: Expanded Commit C to update the timestamp values in `README.md#L13-L14` from seconds (`1767225600`) to milliseconds (`1767225600000`) in addition to docstring corrections. In compliance with S-03 §6 ("Documentation Maintenance"), Commit C will ship in the same PR as Commit B.
- **Verification Gate**: Standardized references to the CI verification gate as `npm test` (`node --test test/*.test.js`).