VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**Verification performed (read-only):**
- Baseline at `7f398b9`: `npm test` passes 3 of 3 tests on Node v26.10.0. The repository has no lint, typecheck or format tooling (`package.json:5` defines only `test`).
- I reproduced the problem statement in code. `src/events.js:4-8` returns an unbounded array. `src/routes.js:9` drops `query`. `src/export.js:11` assumes an array. `src/db.js:5` sets `nextEventId: events.length + 1`.
- I built an in-memory prototype of the v8 design (FR-5 `compareEvents`/`compareEventIds`, FR-6 validation and null sentinel, R1 exhaustive walk at `MAX_LIMIT`). I ran it with `node -e`, which wrote no files. Results:
  - 205 events whose `createdAt` is an ISO string: the walk returns 205 of 205, all unique, and does not throw. This meets Ruling R2.
  - One non-finite row among 205 finite rows, tried at every index from 0 to 204: 0 positions duplicate or drop a row. My Round 7 Objection 1 is resolved.
  - Each malformed cursor in the draft returns status 400: `invalid!cursor`, `bnVsbA`, `e30`, `MQ`, the `listUsers` `{id}` cursor, `createdAt:"abc"`, and the raw base64url of `1e999`. A cursor with `createdAt: null` is accepted. My Round 7 Objection 2 is resolved.
- I checked the comparator for a total order on string IDs: finite partition descending then by ID, then the non-finite partition by ID. It is transitive, and the sort and the successor filter share one function (Invariant 1).

---

**1. The guarantee of "100% retention on all datasets with unique event IDs" is false for stored IDs that are not strings. The no-query route throws 400 where baseline returns every event.**

- **Evidence (verified):** `createDb` (`src/db.js:4-5`) accepts any seed shape. Baseline `listEvents` (`src/events.js:4-8`) returns such events. Under the v8 design, a page boundary on an event with a numeric ID mints a cursor of the form `{ id: <number>, createdAt }`. On the next call, FR-6's `typeof parsed.id === 'string'` check rejects it, as Ruling R2 requires.
- **Prototype results:**
  - 205 events with unique numeric IDs `1..205`: `THROWS invalid cursor 400`.
  - 205 events with no `id`: same result.
  - 205 events mixing string and number IDs: same result.
  - The same throw would hit `exportEventsCsv` for each of these seeds.
- **Draft statements this contradicts:**
  - Success Metrics → Guardrails: "100% pass rate for legacy no-query calls on all datasets with unique event IDs … regardless of timestamp types".
  - NFR Reliability: "Zero Data Omission: For all datasets with unique event IDs …".
  - FR-9: "seeded datasets with unique IDs".
  - FR-11: "seeded events possessing unique IDs".
- **Why this is not grounds for a new question:** Ruling R2 already makes a cursor without a string `id` fail closed. The behaviour is therefore settled, and only the draft's promise is wrong. `recordEvent` (`src/events.js:11`) always mints string IDs, so non-string IDs can only come from `createDb` seeds ("In-memory tables for tests and local dev", `src/db.js:3`). This matches the class the draft already carves out for duplicate IDs.
- **Required change (wording only, cheap):**
  1. Replace every "unique event IDs" / "unique IDs" guarantee in Success Metrics, NFR Reliability, Data Privacy, FR-9, FR-11 and checklist items 5 and 7 with "unique **string** event IDs".
  2. Add to Explicitly Out of Scope: "seeded events whose `id` is missing or not a string. Per Ruling R2, a page boundary on such an event mints a cursor that fails closed with 400, so exhaustive walks over more than 200 such events throw."
  3. Optionally add a test that pins this boundary: seed 201 numeric-ID events, then assert the no-query route throws with `status === 400`. Without that test, the behaviour is undocumented in tests (Constitution §5).

**Informational (not an objection; Ruling R2 settles it):** baseline `b.createdAt - a.createdAt` coerces `Date` objects and numeric strings. For example, seeding `Date(1000)`, `Date(3000)` and `2000` gives baseline order `b, c, a`. R2 groups every non-finite value last, so the v8 order is `c, a, b`. No row is lost, but the no-query array is ordered differently for such seeds. The draft's compatibility claims cover row count only, so this matches what it promises. The Lead may want one sentence in Risk 6 so consumers are not surprised.

**Not checked:**
- Production HTTP adapter mapping of `err.status` (no server in this repository). The draft lists this as an unverified claim.
- The benchmark figures (~755 ms walk, ~2,000× payload reduction). They are machine-specific and marked non-gating, and I did not re-measure them this round.
- The `nextEventId` overflow formatting for seeded `evt_` suffixes ≥ 1e21 (`String(1e21)` yields `'1e+21'`).
- Final test-file line counts. These can only be checked after implementation, and the draft records the allowed split route under S-02 §3.