VERDICT: RETHINK
OPEN OBJECTIONS: 11

**What I checked.** I read all 11 tracked source and test files at `7f398b9`. `npm test` passes 3/3 on Node v26.10.0. I probed `decodeCursor`, `listUsers` and the draft's paging algorithm in memory. Nothing in the repo was changed. The defect is real: `src/events.js:4-8` returns the org's whole history with no bound, and `src/routes.js:9` drops `query`. In this repo `listEvents` has two callers: `src/routes.js:9` and `src/export.js:11`.

The problem is real, but the draft has a contract conflict, a cursor hole that doesn't fail closed, a quadratic export, and several claims that aren't true.

1. **The response shape change breaks consumers (Constitution §7).** Today `GET /orgs/:orgId/events` returns a bare array (`src/routes.js:9`). The draft changes it to `{ items, nextCursor }`, and its fix for "Risk 1" is changelog notes. §7 requires published interfaces to change additively, with a deprecation path and sunset timeline. A non-additive change is the opposite of that. Rollback has the same problem: once clients read `.items`, a `git revert` breaks them again. The Operator's "same way `listUsers` does it" pulls against §7. The constitution doesn't say which wins, and I can't invent the answer.
   QUESTION FOR ARCHITECT: Does the Operator's instruction to match `listUsers` authorise a non-additive change to the `GET /orgs/:orgId/events` response, from `Event[]` to `{ items, nextCursor }`? If not, which §7-compliant shape is required?
   - Option (a): a new versioned route, with the old one deprecated on a dated sunset.
   - Option (b): the envelope only when `limit` or `cursor` is present. This leaves the default unbounded, so it does not fix the timeouts.
   - Option (c): something else.

2. **Cursors are not validated, so they don't fail closed (Constitution §2).** FR-5 relies on `decodeCursor` throwing, but it only throws when `JSON.parse` fails (`src/cursor.js:9-15`). Measured:
   - `decodeCursor('bnVsbA')` returns `null`, `decodeCursor('e30')` returns `{}`, and `decodeCursor('MQ')` returns `1`. None of these throws.
   - With the FR-4 predicate, a `{}` cursor compares against `undefined`, everything evaluates false, and the result is an empty page with `nextCursor: null`. The client is silently told "no more events".
   - A `null` cursor makes `.createdAt` throw a TypeError with no `status`, so it surfaces as an error without the 400 status. `listUsers` already has this bug: I reproduced `TypeError: Cannot read properties of null (reading 'id')`, with `status=undefined`.
   - The NFR's "schema validation" does not exist anywhere in the repo.

   FR-4's "legacy `{ id }` cursor" path should go. Events have never had cursors, so no legacy event cursors exist. A `users` cursor passed to `/events` would reach that path. The path also does an `id` lookup across all of `db.events` with no org filter, and the draft doesn't say what happens when the id isn't found.
   **Change:**
   - Drop the legacy path.
   - Require the decoded cursor to be an object with a string `id` and a finite-number `createdAt`. Anything else throws `{ message: 'invalid cursor', status: 400 }`.
   - Add tests for `bnVsbA`, `e30`, `MQ`, a `{ id }`-only cursor and a `usr_` cursor.

3. **The page-size constants would be duplicated (Constitution §1).** FR-1 has `events.js` define its own `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200`, copying `src/users.js:4-5`. The clamp at `src/users.js:12` would be copied too.
   **Change:** put the two constants and a pure `clampPageSize(limit)` in one module, either `src/cursor.js` or a new `src/pagination.js`. `users.js` re-exports them so its exports don't change, and `events.js` imports them. Keep the existing `users` test green.

4. **The export loop becomes quadratic.** Under FR-7 every page re-filters and re-sorts all N events. On 100k in-memory events I measured about 760 ms for the draft's page-by-page loop, against about 2 ms for one sort. That is O(N²/200·log N), so roughly 100× worse again at 1M events. Paging also gives no memory benefit here, because the full CSV is still built in memory (`src/export.js:12`).
   **Change:**
   - In `events.js`, extract a pure `compareEventsNewestFirst` and an org-scoped sorted query. `listEvents` paginates over it and `exportEventsCsv` uses it directly. That keeps one source of ordering truth without the quadratic cost.
   - State in the PRD that rows with the same `createdAt` (`src/import.js:9`) now export in `id` DESC order. Today the sort is stable, so ties come out in insertion order, which is ascending `id`.
   - Keep `test/export.test.js:13` passing unchanged, since it has no ties.

5. **The NFRs are either false for this design or have no way to be measured.**
   - "Memory O(k) per request" is false. `listEvents` still runs `filter` and `sort` over all N org events on every request, which is O(N) memory and O(N log N) CPU. Only the response is O(k).
   - The p95 10 ms / p99 25 ms targets, the North Star "<50 ms at ≥100k" and "≥1,000 req/s" have no harness, script or environment named. The repo has no HTTP server.
   - The ">30,000 ms timeout" baseline and the 504s come from the Operator's description (task line), and none of it can be reproduced here.
   **Change:** restate as "response body has at most `MAX_LIMIT` items" (testable) and "per-request work is O(N log N) over the org's events, a known limit of the in-memory store". Drop the latency and throughput budgets, or name the benchmark script, dataset and runner that measures them.

6. **The telemetry and rollout promises can't be shipped (Constitution §4; persona: ship the telemetry promised).** The draft promises `http_requests_total`, `audit_events_list_duration_ms`, structured JSON logs with `reqId`, alerts, staging, a 10% canary and "< 2 minutes" to restore. The repo has no logger, metrics library, request IDs or deploy pipeline (all 7 `src` files read). Adding any of them would mean a dependency the spec doesn't name.
   **Change:** move these to out of scope, or name the existing infrastructure they would use.

7. **Several claims are not true (Constitution §4).**
   - "`npm audit` reports 0 vulnerabilities": there is no lockfile (`ls package-lock.json`: no such file) and no dependencies, so nothing was audited.
   - "100% test coverage": no coverage tool is configured (`package.json:5`).
   - The "Council Sign-Off Status" says Chief Engineer advisory consensus has been reached and the Chief Architect audited with zero rulings. This is round 1, neither has happened, and this reply opens an Architect question.
   - "Zero Invariant Violations": see objections 1–3.
   **Change:** remove or correct all four.

8. **"Invalid input returns HTTP 400" can't be verified here.** Route handlers return the body (`src/routes.js:5`) and nothing in the repo maps `err.status` to an HTTP response. That mapping is an unverified claim about a caller this checkout doesn't contain.
   **Change:** state the contract as "throws an Error with `status === 400`" and test it at the `listEvents` and route-handler level. Label the HTTP mapping as unverified.

9. **The test plan has steps that can't be implemented or don't reproduce anything (Constitution §5).**
   - FR-6's acceptance criterion says "`listEvents` MUST receive `limit: 25`, `cursor: 'abc'`". `routes.js` requires `listEvents` directly, so a test has no way to observe the arguments. On top of that, `'abc'` makes `decodeCursor` throw (measured).
   - The planned route test only counts 2 items and passes `cursor: null`, so it never shows the cursor being forwarded.
   - Reproduction test 3 (a 65-event export) passes on the current code, so it's a regression guard, not a red-first reproduction.
   **Change:**
   - Route test: page 1 through the route with `limit: '2'`, feed its `nextCursor` back through the route, and assert page 2's ids. Also assert that the route rejects a garbage cursor with status 400.
   - Relabel export test 3 as a regression guard.
   - Add a test with more than `MAX_LIMIT` events (at least 201) to exercise the export across page boundaries.

10. **Assumption 2 contradicts FR-2 and the code.** Assumption 2 says non-numeric values default to 50. In fact `Number('abc')` is `NaN`, and `NaN | 0` is `0`, so the page size clamps to 1 (measured), which matches FR-2. `limit=2147483648` also wraps to a negative number and clamps to 1 (`(2**31)|0 = -2147483648`).
    **Change:** delete Assumption 2's "default to 50", or ask the Architect for different behaviour. Either way, document the `|0` wraparound as inherited from `src/users.js:12`.

11. **The standards citations are wrong (00 Manifest, task table).**
    - The draft claims compliance with 01 Architecture §1 (Vertical Slice). The repo is a flat `src/` with no `features/` or `index.ts`.
    - It says `cursor.js` was "properly promoted per S-01 §3". §3 says to promote when a *third* feature needs the code, it should live in `shared/`, and events would only be its second consumer.
    - For a "Code writing / modification" task, the manifest requires 02 Coding Practices only.
    **Change:** cite 02 Coding Practices and state that the existing layout predates S-01 and is not changed by this work.

**Not checked:**
- Any HTTP server, gateway or production datastore behind `routes`; none exists in this checkout.
- Real production event volumes or timeout telemetry.
- Consumers of the events endpoint outside this repo.
- `.council/` contract files beyond the standards and constitution given in the prompt.
- Licence and vulnerability scanning; there are no dependencies to scan.
- Behaviour above `evt_99999999`, where the lexicographic `id` order stops matching numeric order. It still gives a consistent total order, so pagination stays correct, but I did not test it.