# Response to Objections

## Objection 1: Tests 9 and 10 do not check that `cause` is the original error object (Constitution Law 5; Ruling R6-1)
- **Status**: ADOPTED (in full alignment with Chief Architect Ruling 1: STANDS).
- **Resolution**:
  - In `In Scope` (item 7), updated `test/fake-transport.js` to record every thrown value in a `thrown` array co-located with `calls`.
  - Updated Test 8 (primitive throw), Test 9 (frozen error throw), and Test 10 (non-writable key throw) to assert `assert.equal(err.cause, fakeTrans.thrown[0])`. Because `node:assert/strict`'s `assert.equal` tests identity via `Object.is`, this guarantees that `err.cause` is the identical original error/primitive instance and strictly prevents implementations from returning a copied error.
  - Updated the Traceability Matrix row for FR-2 to explicitly note cause identity verification via `fakeTrans.thrown[0]`.

## Objection 2: Citations for `randomUUID()` default in Problem Statement and ADR-001 (Evidence-Based Reporting; 03 Documentation §4)
- **Status**: ADOPTED (in full alignment with Chief Architect Ruling 2: MEASURE).
- **Measurement**: Executed `grep -n randomUUID src/gateway.js` against the clean checkout at `e0995f4`. Line 17 defines `async charge({ customerId, amountCents, idempotencyKey = randomUUID() }) {` (line 16 is the `@param` JSDoc comment).
- **Resolution**:
  - In Problem Statement, updated the citation for the default key to `[src/gateway.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L17)`.
  - In Problem Statement, expanded the charge span citation to `[src/gateway.js#L17-L28](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L17-L28)` to encompass the default parameter assignment, transport dispatch, error mapping, and charge object return.
  - In ADR-001 Context, updated the citation to `src/gateway.js:17` to ensure ADR immutability compliance.

## Non-Blocking Improvement
- In Test 23, updated setup to declare `let fakeTrans = fakeTransport(['ok']);` so that resetting `fakeTrans = fakeTransport(['ok'])` in Part 2 reassigns without declaration conflict.