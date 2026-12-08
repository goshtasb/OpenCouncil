VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 11

Here is what I checked against f6ea333. I read every tracked file under `src/` and `test/` and ran `npm test` (3 of 3 pass, so the baseline is green). I fed sample inputs through `decodeCursor` and `listUsers` from the command line, and ran a scratch benchmark with `node -e`. I wrote no files to the repo. The core plan is correct: the R1/R2 ordering, the compound cursor, the export drain (R3) and the `listUsers` envelope (R4). The objections below are about what the PRD claims, what it leaves unspecified and what it doesn't test.

1. **The cursor's shape is never validated, and NFR-4 says it is.** `decodeCursor` only catches a JSON parse failure (`src/cursor.js:9-15`). I ran it on these inputs:
   - `encodeCursor({})` returns `{}`.
   - `encodeCursor(null)` returns `null`.
   - `encodeCursor([1])` returns `[1]`.
   - `{id:"x",createdAt:"5"}` comes back unchanged, with `createdAt` still a string.

   None of them throws. A `null` payload crashes with a `TypeError` that has no `status`. `listUsers` with cursor `bnVsbA` already does this today (`src/users.js:13`). NFR-4 ("decodeCursor catches … unexpected payload shapes") is false, and so is Unverified Claims #1 ("schema validation inside decodeCursor"). R2 requires status 400 when `id` or `createdAt` is missing, but the test plan only covers bad base64.
   - **Change:** FR-5 must say that `listEvents` validates the decoded value itself. It must be a non-null, non-array object with `typeof id === 'string'` and `Number.isFinite(createdAt)`. Anything else throws `Error('invalid cursor')` with `status = 400`.
   - Leave `src/cursor.js` alone, because `listUsers` shares it.
   - Add tests for `{}`, `{id}` only, `{createdAt}` only, `null`, and a string `createdAt`.

2. **FR-1 contradicts its own test plan and `listUsers`.** FR-1 says a non-numeric `limit` falls back to 50. The test plan says `'invalid'` gives 1. The `listUsers` formula (`src/users.js:12`) gives 1; I measured `'invalid'`, `null` and `NaN`, and all three return 1 item. A default parameter only applies when the value is `undefined`. At the route, `?limit=abc` becomes `Number('abc')`, which is `NaN`, which gives 1.
   - **Change:** reword FR-1 to match `listUsers`. The default is 50 only when `limit` is `undefined`. Any value where `limit | 0 <= 0` (including `NaN`, `null`, `'invalid'`, 0 and negatives) gives 1. Fractions are truncated, and anything above 200 gives 200.

3. **The HTTP status requirements can't be tested in this repo.** NFR-3 says "MUST reliably return HTTP 400 … never HTTP 500" and "504 … MUST drop to 0.00%". FR-5 and the 12-point checklist #10 say similar things. There is no HTTP server here. Handlers return a body (`src/routes.js:5`), and I found nothing in `src/` that turns `err.status` into a response code.
   - **Change:** restate these as handler-level guarantees: the handler throws an error with `status === 400`, tested through `routes['GET /orgs/:orgId/events']`. Move the 504/5xx gateway outcomes to Unverified Claims, since this repo can't observe them.

4. **The Observability section promises telemetry that nothing ships.** It lists an `audit_events.listed` structured log with `durationMs`, SLIs, and alerts called `HighPaginationErrorRate` and `SlowPaginationLatency`. There is no logger, metrics library or clock injection in `src/`. No FR or test covers any of it. Promising it anyway breaks Constitution Law 4 and the Operability rule ("ship the telemetry the specification promises").
   - **Change:** either remove the section and state "no telemetry is added by this change", or add an FR with an injected logger and an injected clock, plus a test that checks the emitted fields. Removing it is lower risk, because adding it would need a new dependency or a new seam.

5. **The performance and memory requirements contradict each other, can't be measured, and are partly false by design.**
   - The latency targets disagree: NFR-1 says P95 ≤ 10 ms, while Success Metrics and the Executive Summary say ≤ 15 ms.
   - The Traceability Matrix names a test, "benchmark: 10,000 events", that isn't in the test plan. NFR-1 itself says 100,000 events.
   - A wall-clock assertion in `npm test` would be flaky, which breaks the Deterministic Tests standard.
   - NFR-2 is false by design. "Peak heap ≤ 500 KB" and "heap delta 0 MB" can't hold, because every call runs `db.events.filter(...)` and allocates an array of all of the org's events past the cursor. For 100k events, that pointer array alone is about 800 KB.
   - Invariant §3's "O(N) to O(K)" is also false. Each page still filters the whole table and sorts every remaining event. Only the response is O(K).

   **Change:** replace NFR-1 and NFR-2 with things a test can check:
   - (a) The response never has more than 200 items, as a unit test.
   - (b) An honest complexity statement: O(N) filter plus O(M log M) sort per page, in memory.
   - (c) If latency numbers stay, a named benchmark script outside CI, with its dataset (size and ordering), hardware and percentile method. Otherwise drop the numbers.

   Correct the Invariant §3 wording to match.

6. **The export drain is quadratic, FR-7 doesn't set the page size, and the PRD doesn't mention the cost.** Each call to `listEvents` re-filters and re-sorts the full table, so draining N events costs O(N²/K). I benchmarked the planned algorithm with a scratch `node -e` script on 100k presorted synthetic events at limit 200. That took 500 pages and 649 ms in total. The cost grows with the square of N, so about 100× more events would take roughly 10,000× longer. I did not measure today's single-pass export for comparison. FR-7 also never says what `limit` the export passes; with the default of 50 it would make four times as many passes.
   - **Change:** FR-7 must require `limit: MAX_LIMIT`. The Risks section must state the O(N²/K) export cost as a known limitation that the deferred streaming initiative will address.

7. **The export tests don't meet R3.**
   - The test plan seeds 150 events, which is less than `MAX_LIMIT`. Once objection 6 is fixed, that means a single page. R3 requires more than `MAX_LIMIT`, and FR-7 itself says 250.
   - R3 requires two fail-closed checks: throw if `nextCursor` equals the cursor that was sent, and throw if `items` is empty while `nextCursor` is non-null. FR-7 has no text for these, Risk 3 mentions only the first, and no test covers either.
   - Neither check can be triggered through the real `listEvents`. `src/export.js:2` binds it directly, so a test needs a seam.

   **Change:**
   - Use at least 250 events, and assert that the number of data rows equals the org's event count.
   - Add both checks to FR-7.
   - Add an injected lister, for example `exportEventsCsv(db, orgId, { list = listEvents } = {})`, following 02 Coding Practices §1.5 (dependency inversion). Use it in two tests with stub listers, one per check, and assert each throws.

8. **The route tests are missing the R4 assertions.** R4 requires the handler test to assert `Array.isArray(result) === false`, that `result.items` is an array, and that `result.nextCursor` is a string or `null`. The test plan lists none of these.
   - **Change:** add those assertions. Also add a case for `query = { limit: 'abc' }`, which gives 1 item and matches FR-1 as fixed in objection 2.

9. **An ordering change and an assumption are not disclosed.**
   - Today the sort in `src/events.js:7` is a stable sort on `createdAt` only. Events with the same timestamp therefore come out in insertion order, which is ascending `id`. After this change they come out in `id` descending order. So for any `importHistory` batch (`src/import.js:9`), both the API order and the CSV row order reverse. The existing export test isn't affected because its timestamps are all different.
   - The `(createdAt, id)` cursor is only correct if `id` is unique. `src/db.js:5` sets `nextEventId = events.length + 1`, which doesn't guarantee that for seeded data. Whether production storage guarantees it can't be checked from this repo.

   **Change:** add the ordering change to Risks, and add "event `id` is unique per table" as a stated assumption in Key Assumptions.

10. **The Verified Baseline and Executive Summary contain false statements.**
    - The baseline says npm `11.7.0`; `npm --version` here gives `11.19.1`.
    - "100% test coverage" is claimed, but the repo has no coverage tool (`package.json:5` only runs `node --test`).
    - Rollout claims "stateless containers in production", but there is no deployment configuration in this checkout.

    **Change:** correct the npm version, remove the coverage claim, and mark the production-topology statement as unverified.

11. **The Success Metrics baselines have no source.** The table cites "14.2% for orgs > 10k events", "> 3,200 ms" and "~120 MB". None of these can be traced to anything in the repo or the Operator's task.
    - **Change:** cite a source or mark each one as an unverified estimate. Leave them out of acceptance criteria.

Not checked:
- Any HTTP server, gateway, reverse proxy or production datastore. None is in this checkout, so real 4xx/5xx/504 behaviour and production latency are unverified.
- The `origin/main` remote reference. I only confirmed that HEAD is `f6ea333`.
- Latency on datasets that aren't presorted, and on hardware other than this machine. My benchmark used presorted synthetic data on one machine, so it's illustrative only.
- How `id` string comparison behaves past `evt_99999999`. It is still a consistent total order, so I didn't treat it as a pagination defect.
- The `.council/` governance files beyond the standards quoted in this round.