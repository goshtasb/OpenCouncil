VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

Baseline I checked: commit `931004f`, Node v26.10.0. `npm test` gives 3 passing and 0 failing (`records an event`, `exports the audit trail as CSV`, `pages through users`). I made no changes to the repo. The measurements below came from `node -e` scripts that run in memory and write no files.

What I confirmed and have no objection to:
- **Red-first tests:** both red tests from round 2 are now correctly inverted. At baseline, `listEvents` (`src/events.js:4-8`) and the route (`src/routes.js:9`) return a plain array, so `result.items.length` throws a TypeError.
- **Bad cursors:** `decodeCursor('bad_token')` already throws `invalid cursor` with status 400 (`src/cursor.js:9-15`). `decodeCursor('MQ')` returns `1` and `decodeCursor('bnVsbA')` returns `null`. So the FR-3 shape checks are needed, and they are tested correctly.
- **ID ordering:** `compareEventIds` (compare length first, then characters) sorts any set of strings into one fixed order. That means completeness and deduplication hold for any unique ids, not just ones shaped like `evt_` plus 8 digits.
- **9-digit ids:** the id-length problem is real. `padStart(8,'0')` at `src/events.js:11` produces `evt_100000000` once the counter passes 99,999,999.
- **Existing export test:** `test/export.test.js:13` (rows at 2000 then 1000, no tied timestamps) still passes under `(createdAt DESC, id DESC)`.
- **Rulings:** R1 and R2 are applied as written.

1. **The export walk required by FR-5 makes large exports grow quadratically, and NFR-1 doesn't mention it.**
   - **Code facts:** each `listEvents` call scans all of `db.events` (filter) and then sorts the matching rows (`src/events.js:5-7`, kept by FR-2). Walking with `limit: 200` therefore costs about k/200 full scans plus sorts.
   - **What I measured:** I ran a prototype of the FR-1 to FR-3 code against the current `exportEventsCsv`.

     | Events | Current export | Cursor walk | Pages |
     | --- | --- | --- | --- |
     | 20,000 | 7 ms | 69 ms | 100 |
     | 50,000 | 15 ms | 474 ms | 250 |

     2.5× more events took about 7× longer. That fits O(k²) growth.
   - **What it means:** if that growth continues, 1,000,000 events would take roughly 190 s. That is an estimate from the two runs, not a measurement. It would turn the SOC 2 export into the new timeout, for the same large customers this task is meant to help.
   - **The "dev only" note doesn't settle it:** `src/db.js:3` says "In-memory tables for tests and local dev". That is a claim. This checkout contains no other store, so I judged the code as if this store is what runs.
   - **Where the PRD falls short:**
     - NFR-1 only covers the cost of one page, and nothing in §5 or §8 limits the cost of a full export.
     - The Brief §5 export metric and Risk 2 don't mention cost at all.
   - **Change needed:**
     - Add an NFR that states the cost of a full export and how it is measured. It must be a deterministic count, not wall-clock time. For example, count the filter passes over `db.events` per export, and/or count comparator calls with an instrumented test.
     - Choose an implementation that keeps the export roughly linear. That choice depends on R1, so I'm asking:

   QUESTION FOR ARCHITECT: Ruling R1 requires `exportEventsCsv` to walk `listEvents` cursors until `nextCursor === null`. Because `listEvents` is clamped to `MAX_LIMIT = 200` and scans all of `db.events` on every call, a full export costs O(k²/200). I measured 474 ms for 50k events against 15 ms at baseline. Does R1 allow either of these?
   - (a) A pure internal helper in `src/events.js`, used by both `listEvents` and `exportEventsCsv`. It would filter and sort once and walk the same `(createdAt, id)` cursor boundaries in memory, so there is one scan per export.
   - (b) An export-only page size above `MAX_LIMIT`.

   Or must the export use the public clamped `listEvents` and accept the quadratic cost, with that cost written into the PRD as a risk?

2. **Several test criteria can't be checked as written.**
   - **FR-5 / Test 13:** it requires the export to finish "without executing an extra empty page". The test only asserts 201 lines, and an extra empty page would still produce 201 lines, so the test can't catch it.
   - **FR-5 / Test 12:** "MUST walk through 3 pages (200 + 200 + 1)" isn't checked either. Only rows are counted.
   - **Test 6:** "verify `limit: 500` clamps to 200" can only be seen if more than 200 events are seeded. The draft doesn't give a seed count.
   - **Change needed:**
     - In Tests 12 and 13, count page fetches without timing. For example, wrap that test's `db.events.filter` (or inject a counting `listEvents`) and assert exactly 3 fetches for 401 events and exactly 1 for 200 events.
     - In Test 6, seed at least 201 events and assert `items.length === 200` and `typeof nextCursor === 'string'`.
     - Update the PRD §8 traceability rows to match.

3. **Some factual statements in the draft don't match the repo or the document itself** (Constitution §4; persona rule "Evidence-Based Reporting").
   - **Missing notice:** PRD §5 S-03 says there is a "Deliberate inclusion of justified exception notice at top of document". No such notice is in the draft, and the draft is well over 250 lines.
   - **Wrong export baseline:** Brief §5 says the current export "Emits insertion-ordered rows". In fact it emits rows sorted by `createdAt` DESC (`src/export.js:11` → `src/events.js:7`), and `test/export.test.js:13` checks for the row at 2000 before the row at 1000. Insertion order only applies among rows with the same timestamp, because the sort is stable. Risk 2 already describes this correctly, so §5 contradicts it.
   - **Governance status:** the Executive Summary governance block says "Round 2 Addressed" and "All 6 objections … fully resolved". The Chief Engineer seat should state resolution, not the author.
   - **Change needed:** add the S-03 justification line at the top of the document or remove the claim, correct the §5 baseline, and reword the status as "Round 2 objections addressed by Lead; pending Chief Engineer verification".

Not checked:
- The production event store, HTTP server, gateway and logging. None of them are in this checkout.
- Lint, typecheck and format tooling. None is configured in `package.json:5`, and I found no config files in the repo root.
- `rg`-based enforcement of R2. I didn't run it, because the constants don't exist in `src/events.js` yet.
- `.council/`. I didn't read it, because it is session metadata, not product code.
- Behaviour of `importHistory` with non-numeric `now`. It falls under the documented precondition and wasn't exercised.