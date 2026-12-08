VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

What I checked: I read every file under `src/` and `test/` at `931004f`. I ran `npm test`, and the baseline passes 3 of 3. I also ran a throwaway copy of the FR-1/2/3 `listEvents` exactly as the draft specifies, against data built with the repo's own `createDb`/`recordEvent`. It used no files in the repo and has been deleted.

Draft v4 fixes all three of my round-3 objections:
- Risk 6 and NFR-1 now give the full-export cost.
- Test 6 seeds 205 events.
- Tests 12 and 13 count fetches with a `filterCalls` counter.
- The S-03 header comment and the corrected baseline wording are both present.

Other claims I checked and found correct:
- Test 1 and the route red test fail at baseline as described. `src/events.js:4-8` and `src/routes.js:9` return an array, so `result.items.length` throws a TypeError.
- `decodeCursor('bad_token')` throws `invalid cursor` with status 400 (`src/cursor.js:8-15`).
- `"abc" | 0`, `0` and `-5` all clamp to 1.
- With 200 events, `rows.length > size` is false, so `nextCursor` is null after exactly 1 fetch.
- Existing test `test/export.test.js:13` still passes under `(createdAt DESC, id DESC)` because its timestamps are all different.

1. **The precondition that event ids are unique is enforced nowhere, and the new strict cursor filter silently drops duplicates. Baseline did not drop them. This breaks Constitution §4, Constitution §2 and Ruling R1 ("one CSV row per event").**
   - **Evidence (verified by running it):** `src/db.js:5` sets `nextEventId: events.length + 1` whatever ids were seeded.
     - `createDb({ events: [{ id: 'evt_00000002', orgId: 'o', createdAt: 1000 }] })` followed by two `recordEvent(... createdAt: 1000)` calls gives ids `['evt_00000002', 'evt_00000002', 'evt_00000003']`.
     - A full cursor walk with the FR-3 filter `compareEventIds(e.id, after.id) < 0` returns `['evt_00000003', 'evt_00000002']`: 2 of 3 events.
     - Nothing errors. `exportEventsCsv` would emit one row fewer than the org has events.
     - Baseline `src/events.js:5-7` plus `src/export.js:11` emits all 3.
   - **Same failure mode, from reading the code only (not run):** a stored row with a non-finite `createdAt`, such as a string passed through `recordEvent`/`importHistory` (`src/events.js:10`, `src/import.js:8`), fails both `<` and `===` against the cursor. It disappears from every later page unless it happens to be the last item on a page, in which case it causes a 400.
   - **Why the draft's handling doesn't settle it:** the draft lists this as an unenforced precondition (Brief §7, PRD §12 item 5) and puts write-path validation out of scope. Per the advisory contract, a note saying something is out of scope does not remove the defect. The `src/db.js:3` comment ("for tests and local dev") cannot be checked as a statement about production data either.
   - **Change required (read path only, so the write-path exclusion stays):**
     - Add FR-6: after filtering and sorting, `listEvents` checks the matched org rows. If any row has a non-finite `createdAt`, a non-string `id`, or the same `(createdAt, id)` as the row next to it, it MUST throw a typed error (e.g. `Error('corrupt event data')`, `status = 500`) and MUST NOT return a partial page. The check is one O(k) pass over rows that are already sorted.
     - Add tests that seed a duplicate id through `createDb` and a string `createdAt`, and assert that both `listEvents` and `exportEventsCsv` throw rather than return short results.
     - Update Risk 5, PRD §12 item 5 and the Paging Completeness metric so they say "fail closed on violation", replacing "given precondition".
     - If the Lead prefers to fix allocation in `src/db.js:5` (`nextEventId` from the largest seeded id), that also resolves the duplicate-id half. It needs its own red test and a scope change.

2. **Test 12 does not check the newest-first order that Ruling R3 names as part of compliance.**
   - **Evidence:** R3 says compliance is "the 401-event export test (402 lines, one row per org event, newest-first)". FR-5 includes "the rows MUST be ordered newest-first by `(createdAt DESC, id DESC)`". But Test 12 in PRD §7 only checks line count, that each id appears once, that `org_2` is excluded, and `filterCalls === 3`. Test 14 checks order only for a small set of tied timestamps.
   - Test 12 also does not say how the 401 `createdAt` values are seeded, so a page boundary landing inside a tie is never tested.
   - **Change required:** Test 12 MUST seed the 401 `org_1` events with a fixed mix of distinct and tied `createdAt` values, chosen so that at least one tie spans the 200/201 page boundary. It MUST then assert that the CSV data-row ids `deepEqual` the expected array: the fixture sorted by `(createdAt DESC, id DESC)`. Update the FR-5 row in the PRD §8 traceability matrix to match.
   - **Non-blocking:** state in FR-5 that the `filterCalls` count relies on `listEvents` calling `db.events.filter` exactly once per call. Without that, the counter is checking an implementation detail nobody wrote down.

Not checked:
- `.council/` contents. I treated them as session data, not code.
- Any production store, HTTP server, gateway or logging stack. None is in this checkout.
- Runtime performance. Ruling R3 says it is not a merge gate, so I did no benchmarking this round.
- Lint, typecheck and format. No such tooling is configured in `package.json:5`; only `node --test` exists.
- The Node.js version. No version is pinned (`engines` and `.nvmrc` are absent), so I could not tie `base64url` support to a declared runtime.