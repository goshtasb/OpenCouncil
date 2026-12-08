VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

**What I checked (at `f6ea333`):** I read every file in `src/` and `test/` and `package.json`. `npm test` passes 3 of 3 tests, on Node v26.10.0 and npm 11.19.1, which matches the draft's baseline. The defect reproduces: `src/events.js:4-8` filters and sorts with no limit, and `src/routes.js:9` ignores the query. These parts of v3 are confirmed correct and I have no objection to them:
- The route fixes from round 2.
- The R5 precondition wording.
- The `1e400` cursor test. It decodes to `{ id: 'evt_1', createdAt: Infinity }` (checked with Node), so it reaches the `Number.isFinite` check.
- The malformed-cursor tests. `'%%%bad%%%'`, `'invalid_base64!'` and `''` all throw `invalid cursor` with status 400 from `decodeCursor`.

1. **FR-7's `limit: MAX_LIMIT` requirement has no test.** With the 250-event drain test, an implementation that leaves `limit` at the default of 50 still produces 251 lines in the same order (5 pages instead of 2). So the test passes whether or not FR-7's "MUST pass `limit: MAX_LIMIT`" is met. The stub tests also never check the arguments `exportEventsCsv` passes to `list`.
   *Required change:* Add a test that injects a recording `list` that wraps the real `listEvents` and runs it on the 250-event fixture. It should assert:
   - exactly 2 calls;
   - every call receives `{ orgId: 'org_1', limit: 200 }`;
   - call 1 receives `cursor: null`;
   - call 2 receives the `nextCursor` that call 1 returned.

   Trace this test to FR-7 / R3.

2. **The cursor's contents are never checked (R2 "exactly `{ id, createdAt }`", NFR-5 data minimisation).** No planned test decodes a cursor. An implementation that puts the whole event object (`orgId`, `type`, `actorId`) into the cursor passes every listed test. This matters because `src/cursor.js:3` only claims "clients can't build or edit them". That is an unverified claim: the cursor is plain base64url JSON.
   *Required change:* In `pages through events newest first`, assert `decodeCursor(page1.nextCursor)` deep-equals `{ id: page1.items[1].id, createdAt: page1.items[1].createdAt }`.
   NFR-5's "enforce `e.orgId === orgId` … *before* evaluating cursor bounds" cannot be tested as worded, because predicate order can't be observed from outside. Replace it with a check that can: hand-build a cursor from an `org_2` event's `{ id, createdAt }`, pass it to `listEvents` for `org_1`, and assert every returned item has `orgId === 'org_1'`.

3. **The tie-breaker tests can pass without a correct tie-breaker, because insertion order is not specified.**
   - I checked in Node: `(a, b) => b.id - a.id` on `evt_…` strings gives `NaN`, which the sort treats as 0. So stable insertion order is kept. With 09 inserted before 10, the result is `['evt_00000009', 'evt_00000010']`.
   - A missing tie-breaker, or one using subtraction, therefore fails `sorts and filters identical timestamps lexicographically` only if `evt_00000009` is inserted *before* `evt_00000010`.
   - The same applies to the 5-event collision test and the 250-event export test: each must insert in ascending id order.

   *Required change:* State the insertion order for all three fixtures (ascending id). Also state how they are seeded: `createDb({ events: [...] })` with literal ids, or `recordEvent` on a fresh db.
   Separately, the description "verifying lexicographical rather than arithmetic" is not accurate. The ids are zero-padded, so string order and numeric-suffix order agree. The test only shows that *some* id-descending tie-breaker exists. Reword the claim to say that.

4. **For an empty-string cursor, FR-5 conflicts with "the same way `listUsers` does it."** `listUsers` checks `cursor ? decodeCursor(cursor).id : null` (`src/users.js:13`), so a falsy cursor (`''`, `0`, `false`) means "first page". FR-5 instead says to decode any cursor that is "not `null` or `undefined`". For `listEvents(db, { cursor: '' })` that means `decodeCursor('')`, which throws 400 (checked above). The route's `|| null` hides the difference, but direct callers like `exportEventsCsv` and the tests would see it. As written, the implementer has to guess which behaviour is wanted.
   *Required change:* Make FR-5 say `listEvents` treats a falsy cursor as no cursor, matching `src/users.js:13`. Add a unit test: `listEvents(db, { orgId, cursor: '' })` returns the first page.

5. **Some route and export tests have no stated fixture, so they can pass without proving anything.**
   - `routes … with limit and cursor query params` does not say how many events to seed.
   - `routes … clamps non-numeric limit string` (`'abc'` → `NaN | 0` → 1) does not say how many events to seed. With 0 or 1 event, it passes even if the handler ignores `limit` altogether.
   - `prioritizes cursor loop check over empty items check` does not say what call 1 returns, yet call 1 must return non-empty items with `nextCursor: 'c1'` for the test to reach the `cursor: 'c1'` state.

   *Required change:* Seed 5 `org_1` events in both route tests, so the expected results are 2 and 1 items. Write out call 1 of the precedence stub: `{ items: [sampleEvent], nextCursor: 'c1' }`.

6. **The traceability matrix has errors and gaps.**
   - It lists tenant isolation as **NFR-4**, but the draft defines it under **NFR-5**.
   - These planned tests are not in the matrix: the red-first reproduction test (Constitution Law 5), `routes … with limit and cursor query params`, `routes … throws status 400 on malformed cursor` (NFR-3), and the R4 `Array.isArray(result) === false` assertion.
   - NFR-3, NFR-5 data minimisation, and the new tests from objections 1, 2 and 4 have no row.

   *Required change:* Correct the label and add rows so every FR/NFR row and every planned test is traced.

7. **The new route test file breaks 02 Coding Practices §6, while the draft claims compliance.** §6 says: "Test files live adjacent to the code they test." The draft adds `test/routes.test.js`, which is not next to `src/routes.js`. Its "S-02 Section 6" bullet still claims the PRD complies. The repo already does it differently:
   - `package.json:5` runs only `node --test test/*.test.js`;
   - all three existing tests live in `test/`.

   Following §6 would mean changing the test glob and moving files, which is outside the approved scope. Neither the Lead nor I can waive a standard.
   *Required change:* Follow the Architect's ruling below, and correct the S-02 §6 compliance claim to match it.
   QUESTION FOR ARCHITECT: 02 Coding Practices §6 requires test files next to the code they test, but this repo runs only `test/*.test.js` (`package.json:5`) and keeps all tests in `test/`. Should this change (a) add `test/routes.test.js` and extend the existing `test/` files, and record the conflict with §6 as a known deviation, or (b) put new tests next to `src/` files and widen the `package.json` test glob in the same change?

**Not checked:**
- Production gateway, latency or timeout numbers, and the deploy topology. None of these are in this repository, and the draft already marks them unverified.
- Whether ids are unique in any real datastore. R5 makes this a precondition.
- No linter, typechecker or formatter is configured (`package.json` has only a `test` script), so I could not run any.
- Planned file sizes (< 125 lines each) are a forward-looking estimate that can't be checked before implementation.
- Security of the cursor's base64url encoding beyond the shape validation in FR-5.