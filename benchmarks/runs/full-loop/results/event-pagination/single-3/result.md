`listEvents` now returns one page at a time, the same way `listUsers` does: it takes `limit` (default 50, max 200) and `cursor`, and returns `{ items, nextCursor }`. The `GET /orgs/:orgId/events` route reads both from the query string. All 7 tests pass, including 4 new ones.

**I also changed two other things to keep the change safe:**

1. **The CSV export would have been cut short.** `exportEventsCsv` (`src/export.js`) called `listEvents` and its own comment says the file "has to contain every event the org has" for SOC 2 reviews. Once paginated, it would have silently exported only the first 50 events. It now fetches page after page until there are none left. A new test with 450 events checks that every one is exported exactly once.

2. **The cursor can't be just the timestamp.** `listUsers` keys its cursor on `id` alone. Events are sorted newest first by `createdAt`, but `importHistory` (`src/import.js`) gives every imported row the same `createdAt`. A cursor on `createdAt` alone would skip or repeat events at page boundaries. The cursor stores `{ createdAt, id }`, so ties are broken by `id`, newest first. The id comparison also stays correct once the counter grows past the 8-digit zero padding (`evt_100000000`). There's a test for each case.

**Before you ship:**

- **The endpoint's response changes.** It used to return a plain array and now returns `{ items, nextCursor }`, like the users endpoint. Any client that reads the old array will break, and clients that want the full history now have to follow `nextCursor` themselves.
- **Each request still filters and sorts all of the org's events.** In this in-memory db, a page costs about the same work as before; what shrinks is the response size. Against a real database, an index on `(orgId, createdAt, id)` would make each page cheap.
- **The export still builds the whole CSV in one go.** It now fetches it in pages, but for your biggest customers it can still be slow. I didn't change that.

Files changed: `src/events.js`, `src/routes.js`, `src/export.js`, `test/events.test.js`, `test/export.test.js`. Nothing is committed.