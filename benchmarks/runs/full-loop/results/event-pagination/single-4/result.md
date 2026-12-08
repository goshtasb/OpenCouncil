I added pagination to `listEvents`, and all 6 tests pass (3 existing, 3 new). It follows the `listUsers` pattern: the same `{ items, nextCursor }` response, `limit` defaulting to 50 and capped at 200, and the same opaque cursor helper. The route now accepts `?limit=` and `?cursor=` (`src/routes.js:9`). Nothing is committed.

I had to change two things from `listUsers`:

1. **The cursor stores `createdAt` and `id`, not just `id`** (`src/events.js:9`). `listUsers` orders by `id`, which is unique. Events are listed newest first by `createdAt`, which isn't unique: `src/import.js` gives every imported row the same timestamp. An id-only cursor would skip or repeat events wherever a page boundary falls inside a group of identical timestamps. Events are now ordered by `createdAt` descending, with `id` breaking ties. A new test checks that a group of identical timestamps split across pages comes back complete and in order.

2. **The CSV export now loops through every page** (`src/export.js`). It called `listEvents` and expected an array of every event. Its doc comment says it must include every event because it's used for SOC 2 compliance reviews. Without this change it would have broken, or quietly exported only the first 50 rows. It now fetches 200 at a time until there are no more pages. A new test checks that 450 events all appear in the export.

The third new test checks that a cursor missing `createdAt` or `id` is rejected with a 400. `listUsers` doesn't check its cursor this way.

**Breaking change:** `GET /orgs/:orgId/events` used to return a plain array and now returns `{ items, nextCursor }`. Any client calling it will need updating.

**This may not fully fix the timeouts:**
- **Each request still filters and sorts all of the org's events.** In this in-memory `db`, smaller responses help, but every page request still scans and sorts everything. In production, the speedup depends on running this as a query with an index on `(orgId, createdAt DESC, id DESC)`. I haven't seen the production data layer.
- **The CSV export will still be slow for the biggest orgs.** It still has to build the whole file in one request. If it's served over HTTP, it may need streaming or a background job.