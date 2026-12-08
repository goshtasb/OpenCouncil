# Response to Objections

1. **Test Plan §4 (`exports full audit trail requesting MAX_LIMIT on each page` cursor source defect)**:
   - **Verdict**: Adopted.
   - **Resolution**: In Draft v4, the injected test wrapper `recordingList` captured only invocation arguments in `calls`, meaning `calls[0]` was `{ orgId, limit, cursor }` and had no `nextCursor` property (`calls[0].nextCursor` evaluated to `undefined`). The test has been refactored to record both invocation arguments and returned page objects:
     ```js
     const calls = [];
     const results = [];
     const recordingList = (db, opts) => {
       calls.push(opts);
       const page = listEvents(db, opts);
       results.push(page);
       return page;
     };
     ```
     The assertions now explicitly verify:
     - `calls.length === 2`
     - `calls[0]` deep-equals `{ orgId: 'org_1', limit: 200, cursor: null }`
     - `calls[1]` deep-equals `{ orgId: 'org_1', limit: 200, cursor: results[0].nextCursor }`
     - `typeof results[0].nextCursor === 'string'`
     - `results[1].nextCursor === null`
     This rigorously verifies that `exportEventsCsv` requests `limit: 200` on each iteration and strictly chains the returned opaque `nextCursor` until reaching the terminal `null` cursor per FR-7 and Ruling R3.

2. **FR-5 falsy cursor test coverage for `false` and `0`**:
   - **Verdict**: Adopted.
   - **Resolution**: While FR-5 and Solution & Scope specified handling for falsy cursors (`''`, `null`, `undefined`, `false`, `0`), the planned test `treats falsy cursor as first page` in `test/events.test.js` previously exercised only `''`, `null`, and `undefined`. The test description, Test Plan, and Traceability Matrix have been updated to explicitly execute and assert all five falsy inputs:
     - `listEvents(db, { orgId: 'org_1', cursor: '' })`
     - `listEvents(db, { orgId: 'org_1', cursor: null })`
     - `listEvents(db, { orgId: 'org_1', cursor: undefined })`
     - `listEvents(db, { orgId: 'org_1', cursor: false })`
     - `listEvents(db, { orgId: 'org_1', cursor: 0 })`
     Each invocation asserts that the initial 3-item page is returned without throwing `err.status = 400`, ensuring complete test coverage for all falsy branches and proving exact behavioral parity with `src/users.js:13`.