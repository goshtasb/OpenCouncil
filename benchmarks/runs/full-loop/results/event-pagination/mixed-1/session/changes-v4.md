# Response to Objections

1. **FR-7 `limit: MAX_LIMIT` requirement test coverage**: Adopted. Added unit test `exports full audit trail requesting MAX_LIMIT on each page` in `test/export.test.js`. The test seeds 250 events for `org_1` and injects a recording `list` wrapper around `listEvents`. It asserts:
   - exactly 2 calls occur (`calls.length === 2`);
   - call 1 receives `{ orgId: 'org_1', limit: 200, cursor: null }`;
   - call 2 receives `{ orgId: 'org_1', limit: 200, cursor: <page1.nextCursor> }`.
   This test is formally traced to FR-7 and Ruling R3 in the Traceability Matrix.

2. **Cursor content inspection & observable tenant isolation check**: Adopted.
   - In `test/events.test.js:pages through events newest first`, added an explicit assertion verifying that `decodeCursor(first.nextCursor)` deep-equals `{ id: first.items[1].id, createdAt: first.items[1].createdAt }`, directly proving compliance with Ruling R2 and NFR-5 Data Minimization (zero extraneous attributes).
   - In `test/events.test.js:isolates tenants and rejects foreign cursor leakage`, replaced the unobservable internal predicate order wording with an observable behavioral test: hand-building a valid cursor from an `org_2` event's `{ id, createdAt }`, passing it to `listEvents(db, { orgId: 'org_1', cursor: foreignCursor })`, and asserting that every returned item belongs to `org_1` and zero `org_2` records are returned.

3. **Fixture insertion order specification & tie-breaker claim accuracy**: Adopted.
   - For all three tie-breaker and multi-page fixtures (`handles timestamp collisions deterministically`, `sorts and filters identical timestamps with id tie-breaker`, and `exports full audit trail across multiple pages as CSV`), the seeding method is explicitly specified as inserting records in ascending `id` order (`evt_00000001` before `evt_00000002`, etc.) on a fresh database. Because records are inserted in ascending ID order, these tests actively prove that an ID-descending tie-breaker is executed rather than falling back to default insertion order (which would happen if subtraction `b.id - a.id` yielded `NaN`).
   - Rephrased the claim in `sorts and filters identical timestamps with id tie-breaker` to accurately state that it proves that an ID-descending tie-breaker exists and reverses insertion order, removing the inaccurate claim regarding distinguishing lexicographical from numeric order on zero-padded strings.

4. **Falsy cursor alignment with `listUsers`**: Adopted. Updated FR-5 to specify that `listEvents` evaluates `cursor`: if `cursor` is falsy (`''`, `null`, `undefined`, `false`, `0`), it is treated as no cursor (returning the first page), matching `src/users.js:13` (`cursor ? decodeCursor(cursor).id : null`). Truthy cursors continue to undergo strict decoding and structural validation. Added unit test `treats falsy cursor as first page` in `test/events.test.js` asserting that `cursor: ''` retrieves the first page without throwing `err.status = 400`.

5. **Fixture state definition for route and precedence tests**: Adopted.
   - Specified an explicit fixture of 5 seeded `org_1` events for `routes GET /orgs/:orgId/events with limit and cursor query params` (expecting 2 items) and `routes GET /orgs/:orgId/events clamps non-numeric limit string` (expecting 1 item).
   - Fully specified the mock state sequence for `prioritizes cursor loop check over empty items check`: call 1 (with `cursor: null`) returns `{ items: [sampleEvent], nextCursor: 'c1' }`, and call 2 (with `cursor: 'c1'`) returns `{ items: [], nextCursor: 'c1' }`. Asserts `exportEventsCsv` throws `Error('cursor loop detected')`, confirming that the self-loop guard takes precedence over the empty items guard.

6. **Traceability matrix corrections and comprehensive coverage**: Adopted. Corrected the tenant isolation requirement reference to NFR-5. Added explicit matrix rows for the red-first reproduction test (Constitution Law 5), NFR-3 status contract, NFR-5 data minimization, R4 top-level array rejection (`Array.isArray(result) === false`), route parameter extraction, route malformed cursor rejection, and all new tests introduced by objections 1, 2, and 4.

7. **Resolution of 02 Coding Practices §6 co-location via Ruling R6**: Adopted. Chief Architect Ruling R6 explicitly directs that tests must be added and extended under `test/` (`test/events.test.js`, `test/export.test.js`, `test/routes.test.js`) to match the existing runner `package.json:5` (`node --test test/*.test.js`), leaving `package.json` untouched. Updated the "Engineering Standards Compliance -> S-02 Section 6" section to document this as a formal, justified known deviation authorized by Ruling R6 to preserve blast-radius proportionality.