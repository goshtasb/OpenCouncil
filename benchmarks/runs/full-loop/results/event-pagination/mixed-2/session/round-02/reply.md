VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

What I verified at `931004f`, read-only:
- `npm test`: 3 tests run, 3 pass. `package.json:5` defines no lint or typecheck script.
- `decodeCursor('bad_token')` throws `invalid cursor` with status 400.
- `decodeCursor('bnVsbA')` returns `null`, `decodeCursor('MQ')` returns `1`, and a users cursor decodes to `{"id":"usr_3"}`.
- `"evt_100000000" < "evt_99999999"` is `true`.
- `JSON.stringify({createdAt: new Date(1000)})` produces an ISO string.
- The draft fixes all 7 objections from Round 1. Ruling R1 is applied correctly in Invariant 7, Risk 1 and §10.
- The existing test `test/export.test.js:13` will still pass under `(createdAt DESC, id DESC)`, because its timestamps are all different.

1. **The "red" reproduction test checks the bug instead of the fix (Constitution §5; Persona "Fixed Means Tested").**
   - **Problem:** PRD §7 Test Strategy step 1 says the test asserts "that `listEvents` returns an unpaged array of 250 items rather than `{ items, nextCursor }`". That test passes today (`src/events.js:4-8` returns the array) and fails after the fix. A reproduction test must do the opposite.
   - **Change:**
     - Seed 250 `org_1` events and call `listEvents(db, { orgId: 'org_1' })`.
     - Assert `result.items.length === 50` and that `result.nextCursor` is a non-null string.
     - Run it before the fix: it must fail, because `items` is `undefined` on an array. Then run it after the fix: it must pass.
     - Do the same red-then-green run for the route test (`src/routes.js:9`).

2. **The export test never crosses a page boundary, and the Ruling R1 checks are not stated exactly.**
   - **Problem with test 9:** PRD §7 test 9 seeds "> 60 events". `exportEventsCsv` uses `limit: MAX_LIMIT` (200), so 61 events fit in one page. The loop never follows a cursor, and the test also passes against today's code. FR-5's acceptance criteria say 250, so the test plan contradicts FR-5.
   - **Problem with the R1 checks:** Ruling R1 requires "a route test that returns only that envelope and an export test that emits one CSV row per event". The plan does not say the route test checks that the response has no other keys.
   - **Change:**
     - Test 9 seeds ≥ 401 events, so the export walks at least 3 pages. Assert the number of data rows equals the number of events, the set of IDs equals the seeded set, and there are no duplicates.
     - Test 8 asserts `Object.keys(body).sort()` deep-equals `['items','nextCursor']`.
     - Add a page-boundary case: 6 events with `limit: 3`. The second page must have `nextCursor === null`, which pins the `rows.length > size` rule (`src/users.js:18`).
     - Add an export case with exactly 200 events (one full page).

3. **Some claims and metrics have no support in the repo, and NFR-1 does not say how it is measured (advisory contract, Verification Rule 4; Constitution §4).** Each of these must be removed or backed by evidence:
   - **Latency baseline:** Brief §5 gives the baseline as "Production timeout reported by Operator (>5,000ms)". The Operator wrote only "it's timing out". The 5,000 ms figure is made up.
   - **NFR-1 measurement:** NFR-1 says "Monitored via operational performance benchmarks". No such benchmark exists in this repo, and the draft names no dataset size, runtime or script. Either drop the numeric target, or put a named, non-gating benchmark script in scope and define N, the Node version and the statistic it reports.
   - **SLSA claim:** §6 item 3 claims "SLSA Level 3". There is no build provenance or CI config in this checkout. Remove it.
   - **Approval timing:** §6 item 1 says "Operator approves before merge". The Operator approves the PRD before coding starts. Correct it.
   - **Runbook:** §9 tells responders to "Inspect request logs". No logger or HTTP server is committed here. Mark this as relying on external infrastructure that is not verified.
   - **Fail-closed baseline:** Brief §5 gives the baseline as "Unhandled 500 error on non-object cursors". Today `listEvents` ignores `cursor` completely, so the baseline is "no cursor input accepted".
   - **Rollback:** §10 says "`git revert HEAD` to restore commit 931004f". A revert makes a new commit. It does not restore the old one, and `HEAD` is only correct if the change is a single commit at the tip. Write "revert the commit(s) of this change".

4. **The zero-drop, zero-duplicate guarantee depends on conditions about stored events that nothing enforces.**
   - **The conditions:** FR-2 and FR-3 assume every stored event has a finite numeric `createdAt` and an `id` string that is unique within the db. Nothing enforces either:
     - `recordEvent` (`src/events.js:10`) accepts any `createdAt`.
     - `importHistory(db, orgId, rows, now)` (`src/import.js:8`) passes the caller's `now` straight through.
     - `createDb` (`src/db.js:5`) sets `nextEventId = events.length + 1`, so seeded fixtures can collide with generated IDs.
   - **What breaks:** if a caller passes `now = new Date()`, the cursor stores `createdAt` as an ISO string, which I verified. FR-3's `Number.isFinite` check then rejects the server's own cursor with a 400, so `exportEventsCsv` throws partway through. Today's code exports this data without error, so this would be a regression. Two events with the same `(createdAt, id)` would have one of them skipped at a page boundary.
   - **Change:** add an explicit precondition in §7 Assumptions: `createdAt` is a finite number (epoch ms) and `id` is unique within the db. Also do one of the following:
     - (a) validate `createdAt` in `recordEvent` and throw on a non-finite value, with a test; or
     - (b) mark enforcement out of scope and soften the 100% completeness metric to "given the precondition".

5. **NFR-3 and NFR-4 have no tests (PRD §8 traceability).**
   - **Problem:** the matrix maps FR-1 to FR-5 only. No planned test seeds a second org, unlike `test/users.test.js:10`, and none checks that a cursor issued for `org_1` cannot reach `org_2` data.
   - **Change:**
     - Seed `org_2` events in test 2 and in the export tests.
     - Add a test that sends `org_1`'s `nextCursor` with `orgId: 'org_2'` and asserts that only `org_2` events come back.
     - Add NFR-2, NFR-3 and NFR-4 rows to the matrix.

6. **The FR-4 acceptance criteria cannot be tested as written.**
   - **Problem:** "it MUST pass `limit: undefined` and `cursor: null`" and "MUST forward `limit: 25` and `cursor: "validToken"`" require watching the call into `listEvents`. `src/routes.js:3` binds `listEvents` with `require`, so a test has no way to substitute it, and `"validToken"` is not a real cursor.
   - **Change:** restate FR-4 in terms of what the caller sees:
     - with no query, `items.length === Math.min(50, N)`;
     - with `{ limit: '2' }`, `items.length === 2`;
     - with `{ limit: '2', cursor: page1.nextCursor }`, the response is the second page;
     - with `{ cursor: 'bad_token' }`, the call throws with `status === 400`;
     - with `query` undefined, the call does not throw.

QUESTION FOR ARCHITECT: FR-1 defines `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200` in `src/events.js`, next to the identical constants and clamp expression already in `src/users.js:4-5,12`. Is a second copy of page-size limits a "duplicate configuration map" under Constitution §1? If it is, should the constants and clamp move to a shared module such as `src/cursor.js` (which conflicts with S-01 Architecture §3's rule that code moves to shared only when a third feature needs it), or should `events.js` import them from `users.js` (S-01 Architecture Rule 2.2)?

Not checked:
- The `.council/` directory contents (personas, references, the config): I did not read them.
- Behaviour of any HTTP server, gateway or logger: none is committed here.
- Real production data volumes or latency.
- Performance of the planned implementation: no implementation exists yet, so I did not benchmark it.
- Node version pinning: no `engines` field or `.nvmrc` exists, and I did not check which Node version ran the tests above.