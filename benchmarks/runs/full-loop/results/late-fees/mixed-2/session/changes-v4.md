# Response to Objections

### Objection 1: Discrepancy in Validation Scopes and NaN Evaluation Order (Constitution §1, §5; S-02 §1.1)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The Chief Engineer correctly demonstrates that evaluating `invoiceTotal > 0` before checking `Number.isInteger(line.amount)` causes `NaN` lines to produce `invoiceTotal = NaN`, causing `NaN > 0` to evaluate to `false` and silently bypassing the validation throw. Furthermore, validating all invoices aged $\ge 30$ days in Pass 1 without checking for existing fees would cause invoices with prior fees and subsequent corrupted lines to permanently block overdue status transitions for unrelated invoices.
- **Specification Updates**:
  1. We define and export a single pure predicate:
     ```js
     isInLateFeeScope(invoice, now) = 
       isOpen(invoice) && 
       invoice.status !== 'disputed' && 
       daysPastDue(invoice, now) >= 30 && 
       !hasLateFee(invoice)
     ```
  2. We establish the mandatory sequential evaluation order:
     - **Stage 1 (Scope)**: Evaluate `isInLateFeeScope(invoice, now)`. If `false`, exit fee evaluation immediately.
     - **Stage 2 (Integrity Guard)**: Assert `Number.isInteger(line.amount)` for all lines on the scoped invoice. If any line is non-integer or `NaN`, throw `InvalidInvoiceAmountError` carrying `err.invoiceId`.
     - **Stage 3 (Pre-Fee Balance)**: Calculate `invoiceTotal(invoice)`. Assert `invoiceTotal > 0`. If $\le 0$, append no fee.
     - **Stage 4 (Fee Calculation)**: Compute `roundMoney(invoiceTotal * LATE_FEE_RATE)`. If $> 0$, append line.
  3. Pass 1 and the Pass 2 applier are required to execute this exact evaluation pipeline.
  4. Added two explicit proving tests:
     - `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line`
     - `ignores malformed lines on invoices that already have a late fee`

### Objection 2: Runbook Reliance on Non-Existent Internal Logging (Constitution §4; Claims Are Not Evidence)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The active codebase contains zero logger utilities or `console` invocations. `runNightly` fails closed by throwing `InvalidInvoiceAmountError`. Claiming that ops can inspect "logged error messages" relies on unverified external caller behaviour.
- **Specification Updates**:
  1. Reworded the runbook in "Observability & Operability" to rely strictly on catching the thrown `InvalidInvoiceAmountError` and inspecting its programmatic properties (`err.invoiceId` and `err.message`).
  2. Catalogued `"Error is logged by external cron/ops caller"` in `## Unverified Claims` with verification steps prior to production deployment.

### Objection 3: NFR-1 Auxiliary Allocation Bound ($O(1)$ vs $O(L)$)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Generating an immutable invoice copy in the pure applier requires copying its lines array ($O(L)$), and the reference store's `get(id)` executes `structuredClone` (`src/store.js#L8`), which allocates $O(L)$ heap memory. Claiming $O(1)$ auxiliary allocation contradicts the implementation contract.
- **Specification Updates**: Restated NFR-1 auxiliary memory bound to $O(L)$ heap memory per processed invoice (where $L$ is line count), maintaining the total batch time complexity at $O(N \cdot L)$ verified via architectural code audit.

### Non-Blocking Notes
1. **Semantics of `changed`**: Clarified in FR-4 that `changed` increments for every invoice mutated and persisted via `store.save()` during the run (covering status flips to `'overdue'`, late fee additions, or both).
2. **Real Store Concurrency Proving Test**: Hardened the concurrency test specification in the Test Plan and Traceability Matrix to execute `await store.save(...)` to update the actual store backing state between `store.all()` and `store.get(id)`, proving empirically that `runNightly` fetches the mutated store record and safely aborts without overwriting.