# Response to Objections

### Objection 1: README Replacement Range (`README.md#L23-L24`)
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `README.md#L23-L24`. Line 23 ends with the incomplete sentence clause `"If a run fails, ops"` and line 24 completes it with `"re-runs it by hand, so a day can see more than one run."` Targeting only line 23 for replacement left the trailing fragment on line 24 intact, causing the operational rerun clause to appear twice and contradicting the draft's own Unverified Claims table (`README.md#L23-L24`).
- **Specification Updates**: Updated all references across S-03 §6 Compliance, Rollout Strategy, Unverified Claims, and Executive Summary to explicitly specify `"Replace README.md#L23-L24"`.

### Objection 2: Pass 2 Status Transition Guard on Fresh Record (`isOpen(fresh)`)
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `src/jobs/nightly.js#L8-L9` and `src/invoices.js#L11-L13`. In the existing codebase, overdue marking is guarded by `if (!isOpen(invoice)) continue;` followed by `if (invoice.status === 'open' && daysPastDue(invoice, now) > 0)`. `isOpen()` returns `false` whenever `paidAt != null`, even if `status` remains `'open'`. If an invoice receives a payment between `store.all()` and `store.get(id)` where `paidAt` is populated but `status` is still `'open'`, an implementation checking only `fresh.status === 'open' && daysPastDue > 0` would erroneously mark the paid invoice `'overdue'` and persist it.
- **Specification Updates**:
  1. Updated Solution & Scope and FR-4 Pass 2 to explicitly mandate that the status transition condition on the fresh record is `isOpen(fresh) && fresh.status === 'open' && daysPastDue(fresh, now) > 0`, preserving the dual guard from `src/jobs/nightly.js#L8-L9` in accordance with Constitution §2 (Guards Wrap Outcomes, Not Entry Points) and Ruling R1.
  2. Added an explicit Acceptance Criterion in FR-4 covering concurrent payment recorded with `paidAt: NOW` and `status: 'open'`.
  3. Added a dedicated wrapped-store integration test in `test/nightly.test.js`: `skips status transition if invoice paid with open status before get re-check`. Using a 10-day-past-due fixture, the wrapper records `{ ...snapshot[0], paidAt: NOW }` during `all()` while leaving `status: 'open'`. The test asserts `spySaves === 0`, stored `status === 'open'`, stored `paidAt === NOW`, and return value `{ changed: 0, lateFeesAssessed: 0 }`.
  4. Added the corresponding proving test to the Traceability Matrix.

### Objection 3: Observable Assertion for Internal Module Scope Gate
- **Verdict**: ADOPTED.
- **Evidence & Codebase Verification**: Verified against `src/invoices.js#L25`. In CommonJS, functions within the same module invoke internal lexical bindings directly; mutating `module.exports.calculateLateFee` in a test file does not intercept calls from `applyLateFee` to `calculateLateFee`. Adding an exported seam or parameter injection solely to test call suppression violates S-02 §2 (pure functional core without test hooks).
- **Specification Updates**:
  1. Reworded the Unit Testing assertion in the Test Plan to verify empirically observable behavior: on an invoice that already contains a `latefee` line and also contains a `NaN` line amount, `applyLateFee(invoice, NOW)` returns `{ invoice: copy, isFeeAdded: false }`, does not throw `InvalidInvoiceAmountError`, and returns lines deep-equal to the input.
  2. Merged the redundant scope gate bullet with the input validation exemption bullet in the Test Plan and Traceability Matrix.