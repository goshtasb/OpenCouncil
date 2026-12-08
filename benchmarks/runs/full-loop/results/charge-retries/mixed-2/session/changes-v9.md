# Response to Objections

### Objection 1: FR-2 Read-back Check Lacks Failing Test Coverage (Discarding Setter Path)
- **Verdict**: ADOPTED. Binding Chief Architect Ruling R8-1 (confirming Ruling R6-1 and Constitution Law 5 "Fixed Means Tested") stands.
- **Evidence & Codebase Analysis**:
  - In strict mode (`'use strict'`, as defined at [src/billing.js#L1](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/billing.js#L1)), executing property assignment `err.idempotencyKey = idempotencyKey` inside a `try/catch` block throws a runtime `TypeError` for primitive values, non-writable properties, frozen objects, getter-only properties (accessors lacking a setter), and Proxies whose `set` trap returns `false`. These failure modes enter the `catch` block and are safely wrapped by `new Error('gateway call failed', { cause: err })`.
  - Conversely, an error object defined with a discarding setter (e.g. `Object.defineProperty(err, 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })`) does **not** throw during assignment. It proceeds past the `try/catch` block. If the read-back verification `err.idempotencyKey === idempotencyKey` is omitted, the unaugmented error is rethrown directly, silently dropping the `idempotencyKey` and losing idempotency tracking for the caller.
- **Actions Taken in Revised Document**:
  1. **Test Harness Extension (In Scope §7 / `test/fake-transport.js`)**: Added `'discarding_setter_throw'` fixture script outcome that records into `thrown` and raises `Object.defineProperty(new Error('ds'), 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })`.
  2. **Dedicated Regression Test (Test Plan §Required Test Cases — Test 10b)**: Added `test('preserves error cause identity and attaches idempotencyKey when transport throws error whose idempotencyKey setter discards writes')` asserting:
     - Rejection is an `Error` with `message === 'gateway call failed'`.
     - `err.code === undefined`.
     - Exact cause identity: `assert.equal(err.cause, fakeTrans.thrown[0])` (verifying `err.cause.message === 'ds'`).
     - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`.
     - `fakeTrans.calls.length === 1`.
  3. **Acceptance Criteria (PRD §FR-2)**: Added explicit Given/When/Then acceptance criteria for errors with discarding setters.
  4. **Traceability Matrix**: Added Test 10b to the FR-2 row.
  5. **Branch Equivalence & Testing Wording Clarification**: Updated Constitution Law 5, Checklist Item 4, and Risks & Mitigations to document that under strict mode, getter-only properties and Proxy `set` traps that return false take the identical assignment-throws execution branch verified by Test 10, while the non-throwing discarding setter is verified and locked by Test 10b.