`listEvents` is now paginated the same way `listUsers` is, and the CSV export still contains every event. All 8 tests pass: the 3 that were already there and 5 new ones.

**What changed**
- **`src/events.js`**: `listEvents(db, { orgId, limit, cursor })` now returns `{ items, nextCursor }`. It uses the same default of 50, the same cap of 200, and the same opaque cursors from `cursor.js`. Events still come newest first.
- **`src/routes.js`**: `GET /orgs/:orgId/events` reads `?limit=` and `?cursor=` the same way the users route does.

**Two things that differed from `listUsers`**
1. **The export would have lost data.** `exportEventsCsv` in `src/export.js` called `listEvents` and expected every event; its comment says SOC 2 auditors need the complete trail. With pagination alone, the export would have quietly stopped after 50 events. It now reads page by page (200 at a time) until there are no more. A new test exports 450 events and checks that all of them are there.
2. **Events with the same timestamp would have been skipped.** `listUsers` pages by id. Events are sorted by `createdAt`, and `importHistory` gives every imported row the same `createdAt`. A cursor on the timestamp alone would skip or repeat events at page boundaries, which is exactly what happens with big imported histories. So the cursor stores both `createdAt` and `id`, and the id breaks ties. A test pages through 10 imported events that share a timestamp, 3 at a time, and gets each one exactly once.

**Things you should know**
- **This is a breaking change for API clients.** The endpoint used to return a bare array and now returns `{ items, nextCursor }`, with only 50 events by default. Anyone calling it today will see a different response shape and, for large orgs, fewer events. You may want to version the endpoint or warn customers before deploying.
- **The order of same-timestamp events changed.** Before, they came out in insertion order. Now the higher id comes first, which matches newest first. Events with different timestamps are in the same order as before, and the original export test passes unchanged.
- **I fixed a sorting edge case.** Event ids are only zero-padded to 8 digits. After event 99,999,999 the ids get longer, and plain text comparison would sort `evt_100000000` before `evt_99999999`. The tie-break now compares length first. The counter is shared across all orgs, so this could matter eventually. There's a test for it.
- **Not fixed:** the in-memory store still filters and sorts all of an org's events on every page request. The response is smaller now, but each request does the same amount of work as before. A full export now does that once per 200 events, so for very large orgs the export itself will be slower than before. In a real database, you'd want an index on `(orgId, createdAt, id)`.

Nothing is committed.