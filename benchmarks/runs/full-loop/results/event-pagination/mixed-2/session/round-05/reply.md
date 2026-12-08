VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**Baseline checked at `931004f`:** I read every file in `src/` and `test/`. `node --test test/*.test.js` passes 3 of 3 tests. I confirmed the baseline problems: `src/events.js:4-8` returns the full sorted array, `src/routes.js:9` ignores `query`, and `src/export.js:11` calls `.map` on what `listEvents` returns. To test the spec, I built a throwaway `node -e` harness from FR-1, FR-2, FR-3 and FR-6, using the real `src/cursor.js`. It confirmed:
- `decodeCursor('bad_token')` throws `'invalid cursor'` with status 400 (`src/cursor.js:12-14`).
- The page counts in Tests 12 and 13 (3 calls for 401 events, 1 call for 200) follow from the `rows.length > size` rule.
- The tie at the 200/201 boundary in Test 12 puts 2 tied events on page 1 and 3 on page 2.

1. **FR-6 doesn't catch a missing event `id`; the comparator crashes before the check runs (Constitution §2; 02 Coding Practices §5).**
   - **The defect:** FR-6 says to validate "after filtering … and sorting by `(createdAt DESC, id DESC)`". But FR-2's `compareEventIds` reads `a.length` and `b.length` before anything has checked the type of `id`. The sort calls it whenever two events have the same `createdAt`.
   - **Why it happens:** nothing stops a missing `id` from being stored. `createDb` copies seeded events without checking them (`src/db.js:5`), and the PRD puts write-path validation out of scope.
   - **Reproduced:** two `org_1` events, both with `createdAt: 1`, one with `id: null` (or with no `id`). Following the spec, `listEvents` throws `TypeError: Cannot read properties of null (reading 'length')` with `status` undefined. FR-6 requires `Error('corrupt event data')` with `status = 500`. A missing `id` is a likely form of corruption, and it gets past the guard that is meant to catch it.
   - **Test 15 misses it:** its cases are `id: 123` (number has no `.length`, so no crash) and `id: ''` (a valid string). It never builds the crashing case.
   - **Change required:**
     - FR-6 and NFR-1: run the per-record checks (non-empty string `id`, finite `createdAt`) on the filtered org rows before sorting. Keep the check for adjacent duplicate `(createdAt, id)` keys after sorting, since duplicates are only adjacent once the order is valid.
     - Test 15: add `id: undefined` and `id: null` cases, each paired with a valid event at the same `createdAt`, and assert `'corrupt event data'` with status 500.
     - Test 16: add the same case for `exportEventsCsv`.

**Non-blocking notes (not counted as objections):**
- Test 12's "structural check: verify `exportEventsCsv` does not read `db.events` directly" has no stated method. Ruling R3 names `rg -n "db\.events" src/export.js`, so list that command as the verification step instead of implying a test assertion.
- Test 12 and Test 13 must install the `filter` counter after calling `createDb`. `createDb` copies the events array (`src/db.js:5`), so a counter installed on the original array would never be called.

**Not checked:**
- How an HTTP server or gateway would turn a thrown `err.status` into a response. No server is committed to this repository.
- Node version compatibility: there is no `engines` field in `package.json`. `Buffer` `base64url` and `Array.prototype.at` need a recent Node, and `cursor.js` already relies on `base64url`.
- Any implementation code. None exists yet, so my checks ran on a throwaway harness written from the spec, not on the code that will ship.
- Whether `test/events.test.js` really stays near the estimated ~185 lines.