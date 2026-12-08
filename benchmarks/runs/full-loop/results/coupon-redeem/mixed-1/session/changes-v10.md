# Response to Objections

### Objection 1 (Chief Engineer) & Chief Architect Ruling 2 (Round 9) — KV-04 Contract Test Key Seeding & Isolation
- **Status**: Adopted.
- **Analysis & Code Evidence**: In [src/kv.js#L25](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L25), `kv.update` passes `null` to `fn` when a key does not exist. In Test 4 of `test/kvContract.js` ("throwing in update rejects but does not jam subsequent updates"), running `c => ({ val: c.val + 1 })` without prior initialization resulted in `Cannot read properties of null (reading 'val')`, failing the follow-up assertion.
- **Revision in Draft v10**:
  1. Updated Test 4 in `test/kvContract.js` to instantiate `kv = await makeKv()`, explicitly seed key `'k'` via `await kv.set('k', { val: 1 })`, verify that the throwing update rejects with `/fail/`, verify that the subsequent `kv.update('k', c => ({ val: c.val + 1 }))` resolves to `{ val: 2 }`, and assert that `await kv.get('k')` equals `{ val: 2 }`.
  2. Updated Test 3 in `test/kvContract.js` to explicitly instantiate `kv = await makeKv()`, ensuring all contract tests execute in full isolation.

### Chief Architect Ruling 1 (Round 9) — Canonical Base Fixture & Schema Validation
- **Status**: Adopted and Reaffirmed.
- **Analysis**: In accordance with Constitution Invariant #1 (Single Source of Truth), all synthetic coupon fixtures in test suites are derived from canonical `BASE_COUPON = { percentOff: 10, maxUses: null, uses: 0, perUser: null, expiresAt: null }`. Missing or malformed percentage or limit fields strictly fail closed as `'invalid_coupon'`.

### Non-Blocking Note 1 (Chief Engineer) — KV-01 Contract Terminology
- **Status**: Adopted.
- **Revision in Draft v10**: Updated the descriptive assertion of Test 1 in `test/kvContract.js` and the corresponding Traceability entry from "queue-mutex mutual exclusion" to "atomic read-modify-write" execution, accurately reflecting the contract guarantee verified by concurrent serialization across storage backends.

### Non-Blocking Note 2 (Chief Engineer) — Two-Digit Year Rollover Behavior
- **Status**: Documented and Clarified.
- **Analysis**: In `isExpired`, `Date.UTC(year, ...)` maps years `0000`–`0099` to `1900`–`1999`. The subsequent calendar rollover check `dt.getUTCFullYear() === year` evaluates to `false` and returns `true` (expired). This behavior safely fails closed in accordance with Constitution Invariant #2 (Guards Wrap Outcomes, Not Entry Points).