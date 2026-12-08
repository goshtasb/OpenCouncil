# Response to Objections

## Objection 1: Concurrency Test Specification and Verification Mechanism
- **Verdict**: ADOPTED (per Chief Architect Ruling 1).
- **Resolution**:
  - The Test Plan and Traceability Matrix have been updated to explicitly specify the wrapping store test harness for `skips fee application if invoice paid before get re-check`. A plain `createStore` cannot intercept execution between `store.all()` and `store.get(id)` within a single `runNightly` call.
  - The test harness wraps a real store: `const inner = createStore([inv35]); const store = { async all() { const snapshot = await inner.all(); await inner.save({ ...snapshot[0], status: 'paid', paidAt: NOW }); return snapshot; }, async get(id) { return inner.get(id); }, async save(inv) { spySaves++; return inner.save(inv); } };`.
  - Assertions are explicitly defined: zero spy saves (`spySaves === 0`), `(await inner.get('inv_1')).status === 'paid'`, no line with `kind === 'late_fee'`, and `runNightly` returns `{ changed: 0, lateFeesAssessed: 0 }`.
  - Red-First Verification: This test demonstrably fails against any implementation that persists the Pass 1 snapshot without executing the Pass 2 `store.get(id)` fresh re-check.
  - The Pass 2 corrupted-read test (`handles invalid line amount on Pass 2 re-read retaining prior saves`) is similarly specified with a wrapper over `inner = createStore([validInv, corruptedInv])`. To guarantee deterministic execution order, the fixture lists `validInv` first, strictly relying on `store.all()` following JavaScript `Map` insertion order (`src/store.js:5,7`).

## Objection 2: Ambiguous Function Signatures and Return Contracts
- **Verdict**: ADOPTED (per Chief Architect Ruling 2).
- **Resolution**:
  - Unified contracts have been established with unambiguous separation of responsibilities:
    1. `calculateLateFee(invoice)`: Implements Stages 2–4. Validates integer line amounts (throwing `InvalidInvoiceAmountError` if invalid), checks pre-fee balance, and returns the calculated integer cent fee (`>= 0`).
    2. `applyLateFee(invoice, now)`: Implements Stage 1 (`isInLateFeeScope(invoice, now)`), then delegates to `calculateLateFee(invoice)`. It returns `{ invoice, isFeeAdded }`, returning a newly allocated invoice copy with the appended fee line when `isFeeAdded: true`, or a clone without modification when `isFeeAdded: false`. The input invoice is never mutated.
  - `InvalidInvoiceAmountError` is defined in and exported from `src/invoices.js`.
  - Every unit test in FR-2 and the Traceability Matrix is pinned to exactly one discrete function callee.

## Objection 3: Rate Parameter Eliminating Single Source of Truth
- **Verdict**: ADOPTED (per Chief Architect Ruling 3).
- **Resolution**:
  - The optional `rate` parameter has been removed from `calculateLateFee` and `applyLateFee`.
  - Both functions derive the calculation and line description solely from `LATE_FEE_RATE = 0.015`.
  - This eliminates any possibility of divergence between the monetary charge and the dynamic line description ``Late fee (${LATE_FEE_RATE * 100}%)``, upholding Constitution §1 (Single Source of Truth) and §4 (Verifiable Telemetry).

## Non-Blocking Notes
- **Undefined Store Record Handling**: Pass 2 of `runNightly` explicitly documents that if `store.get(id)` returns `undefined` (e.g. concurrent record deletion in an external production database), the invoice is skipped safely without persistence or throwing.
- **Ledger Test Suite**: `test/ledger.test.js` is added as an independent test file for FR-1, while preserving the existing ledger test in `test/reminders.test.js:13-16` without modification.