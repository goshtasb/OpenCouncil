VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

I checked this against `f6ea333`. Baseline `npm test` passes 3 of 3. Draft v2 resolves most of my round-1 objections. The ones below are new defects in v2 or were left only partly fixed. Each one marked "verified" was run with `node -e` against the checkout.

1. **FR-6's route wiring sets the page size to 1 when `limit` is missing, not 50. This contradicts FR-1, FR-6's own second case, and the user journey.** (verified)
   - FR-6 specifies `listEvents(db, { orgId, limit: Number(query.limit), cursor: query.cursor })`. When the query has no `limit`, `Number(undefined)` is `NaN`, not `undefined`.
   - So the default parameter (`src/users.js:11` pattern) never applies. `NaN | 0` is `0`, which clamps to 1.
   - Measured: `listUsers(db, { limit: Number(undefined) })` returned **1** item; `limit: undefined` returned **50**.
   - FR-6 then says the missing-query case must call `listEvents(... limit: undefined, cursor: null)`, which the specified expression cannot do. Journey 1 (`GET /orgs/org_1/events` returns 50) would actually return 1.
   - Separately, `query.cursor` passes `?cursor=` (empty string) straight through. FR-5 then decodes `''`, and `decodeCursor('')` throws 400 (verified). `/users` treats the same input as "no cursor" (`src/routes.js:8`).
   - **Change:** mirror `src/routes.js:8` exactly: `limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null`.
   - Add a route test: with no query and more than 50 seeded events, assert `items.length === 50`. Add a second: `{ cursor: '' }` behaves like no cursor.

2. **FR-4 and R3's "every event" guarantee rest on an id-uniqueness assumption that the code in this repo breaks.** (verified)
   - Assumption 5 says "Monotonic generation in `src/db.js:5` satisfies this for runtime data." That is false.
   - `src/db.js:5` sets `nextEventId: events.length + 1`, whatever ids were seeded. `createDb({ events: [{ id: 'evt_00000002', … }] })` followed by `recordEvent` produced `['evt_00000002', 'evt_00000002']`.
   - With the strict compound filter (R2), if two events share `(createdAt, id)` across a page boundary, the second one is skipped silently. The export then returns a CSV that is missing rows and throws nothing. That breaks R3 and Constitution Law 4.
   - Unverified Claim 6 ("Handled by relying on standard primary key invariants in production datastores") describes a datastore this checkout does not contain. Judged as false, it leaves the defect in place.
   - **Change:** remove the "satisfies this" sentence. Then either fix the collision in code with a pinning test, or record uniqueness as an explicit precondition, depending on the ruling below.

   QUESTION FOR ARCHITECT: `createDb` (`src/db.js:5`) can produce duplicate event ids when seeded with ids that are not exactly `evt_00000001..n`. That makes compound-cursor pagination and the R3 export drop events silently. Should this change (a) fix `createDb` to derive `nextEventId` from the highest seeded id, with a regression test, or (b) leave `createDb` alone and record id uniqueness as a documented precondition outside this scope?

3. **Several planned tests cannot detect the defects they are listed against (Fixed Means Tested; R1/R3 test obligations).**
   - FR-1 clamp tests:
     - "`limit: undefined` → up to 50" passes with any seed of 50 or fewer, so it cannot tell 50 apart from 200. Seed at least 51 and assert exactly 50.
     - "`500` → 200" needs at least 201 seeded; assert exactly 200.
     - "`25.8` → 25" needs at least 26 seeded; assert exactly 25.
     - The plan states no seed sizes. Require them.
   - Export multi-page test: "exactly 251 lines" passes even if one event is duplicated and another dropped.
     - Assert that the data-row id sequence `deepEqual`s the expected `createdAt DESC, id DESC` sequence.
     - Give all 250 events one shared `createdAt`, so a collision lands on the 200 boundary.
     - Seed some `org_2` events to prove the export stays isolated to one tenant.
   - Cursor-loop stub: as written, it only returns `same_cursor` "when called with `cursor: 'same_cursor'`", but the first call sends `cursor: null`.
     - Specify a stateful stub: call 1 returns `nextCursor: 'c1'`, call 2 (`cursor: 'c1'`) returns `'c1'`.
     - Assert the error message, and that the function did not return.
   - "`bounds response size`… under all data distributions" cannot be tested as written. Name the concrete fixtures.

4. **The FR-5 "non-finite `createdAt`" test case cannot be built as described.** (verified)
   - `encodeCursor({ id, createdAt: NaN })` decodes to `createdAt: null`, so that case only re-tests the type check. `Number.isFinite` is never exercised.
   - A hand-built payload `{"id":"x","createdAt":1e400}` decodes to `createdAt: Infinity` (verified). That is the real non-finite input.
   - **Change:** use the `1e400` payload.
   - Also pin FR-3/R2's "same comparison as the sort": `id` order must use the lexicographic `<`/`>` comparison in both the sort and the filter, not subtraction. Test it with ids `evt_00000009` and `evt_00000010` at the same timestamp.

5. **Some statements are unmeasured or not testable (Claims Are Not Evidence; testable NFRs).**
   - Risk 3's "~650ms" for 100k events comes from no benchmark. Label it unverified or remove it.
   - NFR-2's "must not be retained in module closures, permitting prompt GC" has no stated measurement. Remove it, or restate it as "no module-level mutable state", which review can check.
   - NFR-4's "preventing prototype pollution" is not something this validation does: `JSON.parse` creates `__proto__` as an own property, and the type checks do not change that. Drop the claim.
   - Risk 4 and FR-7 call the guards protection against "infinite cursor loops". R3's check only catches a self-loop (`next === sent`); a two-cursor cycle A→B→A is not caught. State that limit precisely.
   - Also specify which error is thrown when a page has empty `items` and a `nextCursor` equal to the sent cursor (both guards fire). The current wording leaves it ambiguous.

Not checked:
- I did not draft or run the proposed implementation or its tests; this phase is read-only.
- Nothing outside this checkout: no HTTP server, gateway or production datastore exists here, so the 504s, latency and production id uniqueness are unobservable.
- The `.council/` reference contracts beyond the standards quoted in the brief.
- Id ordering past `evt_99999999`, where the padding width overflows. Pagination stays consistent there because the sort and filter use the same comparison, but the order is no longer numeric.
- Whether the repo's flat `src/` layout departs from S-01 §1's `features/` structure. That predates this change and is out of scope.