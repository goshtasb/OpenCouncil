I've added pagination to `listEvents` the same way `listUsers` does it: same `limit`/`cursor` options, the same `{ items, nextCursor }` response, and the same limits (default 50, max 200). The route at `src/routes.js` now reads `limit` and `cursor` from the query string. All 7 tests pass, including 4 new ones.

I changed three things beyond a straight copy:

1. **The CSV export still includes every event.** `src/export.js` called `listEvents` and is documented as needing every event for SOC 2 audits. Left as is, it would have silently exported only the first 50. It now uses a new internal function, `allEvents`, which returns everything. A new test checks that an export of 250 events has all 250.

2. **The cursor uses both timestamp and ID.** `listUsers` pages by `id`, but events are sorted by `createdAt`, and those timestamps aren't unique: `importHistory` gives every imported row the same one. A cursor based only on the timestamp would skip or repeat events at page boundaries. Using the ID as a tiebreaker keeps events in the same order they came back in before, and a test pages through 7 imported events with the same timestamp to confirm none are lost or repeated.

3. **Malformed cursors are rejected.** A cursor that is missing either field (for example, one copied from the users endpoint) now gets a 400 "invalid cursor" error. Without this check it would quietly return an empty page.

Things to know before shipping:

- **This breaks existing API clients.** `GET /orgs/:orgId/events` used to return a plain array and now returns `{ items, nextCursor }`. Anyone using the endpoint will need to update, so you may want to version it or announce it.
- **The export isn't faster.** It still loads every event at once, so the biggest customers' exports could still time out. I left that alone because it wasn't part of the request.
- **ID ordering breaks past 99,999,999 events.** IDs are padded to 8 digits and compared as text, so the tiebreaker sorts wrongly once IDs reach 9 digits. That's a long way off, but it's worth knowing.

Nothing is committed yet.