# Council Round 10 of at most 10 — Session 20261117025014-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v10 from the Council Lead
# Product Brief

<!-- Deliberate comprehensive council specification covering Product Brief, technical PRD, and standards audit in a single unified deliverable per council harness requirements. -->

## Executive Overview
The `/orgs/:orgId/events` audit log endpoint currently retrieves and returns every event ever recorded for an organization in a single unbounded array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). For large enterprise customers with extensive audit trails, returning unbounded payloads risks severe serialization latency, network transfer overhead, and gateway timeouts.

This initiative introduces standardized, cursor-based pagination to `listEvents`, adopting the limit bounds and opaque cursor mechanics established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)). Per **Chief Architect Ruling R1**, this evolution is strictly additive to preserve backward compatibility (Constitution Invariant 7):
- Calls providing `limit` or `cursor` query parameters receive the standardized `{ items, nextCursor }` envelope, bounding response payloads to at most `MAX_LIMIT` (200) records.
- Calls without `limit` or `cursor` continue to return an unbounded `Event[]` array (assembled by exhausting `listEvents` internally) until an explicit sunset date of **`2027-06-01T00:00:00Z`**.
- **Performance & Architectural Reality**: Because `listEvents` filters and sorts the in-memory event array on each invocation, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. The unpaginated route exhausts `listEvents` across page boundaries in memory, incurring an in-memory compute regression ($O((N^2/\text{size}) \log N)$ vs baseline $O(N \log N)$) and receiving **no timeout relief** until clients opt in by passing `limit` or `cursor`. For paginated requests, timeout relief remains a working hypothesis evaluated through bounded response payload serialization.

Per **Chief Architect Ruling R2**, stored events containing non-finite timestamps (e.g., ISO strings, `Date` objects, `undefined`, or `NaN`) must still be returned without throwing errors on either paginated or unpaginated paths, preserving full audit retention without data loss. Events are ordered using a unified total comparator `compareEvents(a, b)`:
- Finite numeric `createdAt` timestamps are sorted in descending order (newest first).
- Ties among finite timestamps, as well as all non-finite `createdAt` records, are sub-sorted as a deterministic tie group using a unified string-and-length comparison function `compareEventIds(a, b)` ([src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js)). This prevents width inversion past 8 digits when IDs reach `evt_100000000` and preserves exact baseline insertion order for runtime-recorded events.
- All non-finite records are grouped after finite timestamps. When a page boundary lands on a non-finite record, `nextCursor` is encoded with a null sentinel `{ id: last.id, createdAt: null }`.
- Cursors are validated to require a string `id`, a present `'createdAt'` property that is either a finite number or `null`. Foreign cursors (such as `{ id }`-only cursors from `listUsers`), unparseable/corrupted tokens, or non-string IDs fail closed with `status: 400` via `invalidCursorError()`.

In parallel, `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) is hardened to inspect seeded events and initialize `nextEventId` as `Math.max(events.length, maxNumericSuffix) + 1`, eliminating duplicate ID collisions from `recordEvent` and preserving baseline behavior on mixed seeds and non-`evt_` seeds. Limit constants (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize`) are extracted into `src/pagination.js`, and an error factory `invalidCursorError()` is exported from `src/cursor.js` (Constitution Invariant 1). `exportEventsCsv` ([src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13)) is refactored to walk `listEvents` across page boundaries to completion, guaranteeing 100% data retention across all unique string event ID datasets with zero omitted or duplicated records.

## Problem Statement & Impact
1. **Unbounded Data Retrieval**: `listEvents` currently returns an unfiltered, unpaginated in-memory scan of all events for a given `orgId` ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). In large organizations, transferring tens of thousands of records in a single payload introduces severe serialization overhead and risks gateway timeouts.
2. **Ignored Query Parameters**: The route handler `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards the `query` argument, preventing clients from requesting bounded slices or navigating pages.
3. **API Contract Inconsistency**: `GET /orgs/:orgId/users` ([src/routes.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L7-L8)) supports cursor pagination returning `{ items, nextCursor }`, whereas `/events` returns a bare array, creating divergent consumer patterns across the API.
4. **Contract Evolution & Backward Compatibility Risk**: A naive change of the route return shape from `Event[]` to `{ items, nextCursor }` violates Constitution Invariant 7 (additive contracts). Existing consumers would break immediately upon deployment.
5. **No-Query Path Compute Regression**: Under R1, maintaining the legacy `Event[]` array response requires walking `listEvents` page-by-page. Because each page iteration filters and sorts remaining records in memory, compute overhead increases from $O(N \log N)$ to $O((N^2/\text{size}) \log N)$. Legacy clients receive no timeout relief until they migrate to query parameters.
6. **Internal Consumer Fragility**: `exportEventsCsv` in [src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13) directly invokes `listEvents` assuming an array return value. Updating `listEvents` without adapting `exportEventsCsv` would break compliance CSV export generation.
7. **Database ID Collisions & Silent Drop in Exhaustive Walks**: Baseline `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) initializes `nextEventId: events.length + 1` without inspecting seeded IDs. When seeded with pre-existing numeric `evt_` IDs, subsequent calls to `recordEvent` can generate duplicate IDs. When cursor pagination filters via strict inequality (`compareEventIds(e.id, parsed.id) > 0`), duplicate IDs are skipped, causing silent record omission during exhaustive page walks.
8. **ID Width Inversion Vulnerability**: Lexicographical string comparison reverses the sorting order of tied events once IDs cross 99,999,999 (`'evt_100000000' < 'evt_99999999'` evaluates to `true`), causing pagination drift and skipping records across page boundaries unless ID length is compared prior to character codes.
9. **Mixed and Non-Finite Timestamps on Seeded Datasets**: Baseline `recordEvent` and `createDb` store arbitrary types for `createdAt` without validation. Under baseline, an unpaginated scan returns all events, but when chunking across page boundaries, mixed non-finite timestamps cause undefined `sort` order and evaluation failures in successor filters if unhandled, leading to duplicate or omitted rows. Per Chief Architect Ruling R2, a unified total ordering (finite DESC, non-finite tie group via `compareEventIds`) and a null timestamp cursor sentinel (`{ id, createdAt: null }`) are required to guarantee that no stored events are dropped or duplicated during multi-page pagination.

## Solution & Scope
### In Scope
- **Shared Pagination Module (`src/pagination.js`)**: Extract `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and pure function `clampPageSize(limit)` to serve as the single source of truth for pagination limits across `users` and `events` (Constitution Invariant 1). Re-export these from [src/users.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L5) to preserve its existing export contract.
- **Unified Cursor Error Factory (`src/cursor.js`)**: Export `invalidCursorError()` from `src/cursor.js` creating an `Error('invalid cursor')` with `status = 400`. Use it in `decodeCursor` and `listEvents` to eliminate duplicate error construction (Constitution Invariant 1).
- **Database Seed Monotonicity & Baseline Preservation (`src/db.js`)**: Harden `createDb` to inspect seeded `events` and initialize `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`, eliminating duplicate ID generation from `recordEvent` while preserving baseline behavior for empty, mixed, and non-`evt_` seeds.
- **Unified Event Comparator & ID Comparison (`src/events.js`)**:
  - Define `compareEventIds(a, b)` evaluating length first, then string codes (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`).
  - Define `compareEvents(a, b)` implementing total ordering per Ruling R2: finite numbers sorted descending by `createdAt`, tied finite numbers sorted by `compareEventIds`, finite numbers preceding non-finite values, and non-finite values grouped into a single tie group sorted by `compareEventIds`.
- **`listEvents` Pagination Contract**: Refactor `listEvents(db, { orgId, limit, cursor })` in [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8) to return `{ items: Event[], nextCursor: string | null }`.
- **Ruling R2 Cursor Handling & Validation**:
  - When the last item on a page has a finite `createdAt`, `nextCursor` encodes `{ id: last.id, createdAt: last.createdAt }`.
  - When the last item has a non-finite `createdAt`, `nextCursor` encodes `{ id: last.id, createdAt: null }`.
  - In `listEvents`, validate decoded `parsed`: must be a non-null, non-array object, `typeof parsed.id === 'string'`, `'createdAt' in parsed`, and `parsed.createdAt === null || (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt))`.
  - Foreign cursors lacking `'createdAt'` (such as from `listUsers`), non-string `id` values, overflow numeric values (such as `1e999` evaluating to `Infinity`), corrupted base64url strings, and non-objects fail closed via `invalidCursorError()` with `status: 400`.
- **Additive Route Handler**: Update `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) to accept `query = {}` and match `routes.js:8` argument forwarding:
  - If `query.limit !== undefined || query.cursor !== undefined`: invoke `listEvents(db, { orgId, limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null })` and return `{ items, nextCursor }`.
  - If neither `query.limit` nor `query.cursor` is defined: return an `Event[]` array of all org events by exhausting `listEvents` with `limit: MAX_LIMIT` until `nextCursor === null` (Ruling R1).
- **Deprecation Constant & Versioning**: Export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` from `src/routes.js` with JSDoc `@deprecated`. Bump `package.json` to minor version `0.10.0` (Constitution Invariant 7).
- **Compliance Export Adapter**: Refactor `exportEventsCsv` in [src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13) to page through `listEvents` using `limit: MAX_LIMIT` until exhaustion, assembling the complete historical CSV.
- **Automated Verification Suite**: Add exhaustive unit, edge-case, baseline order parity, seeded DB collision, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID pagination, mixed non-finite timestamp walk completeness, all non-finite timestamp walk completeness, 201 numeric-ID cursor rejection boundary test, JSON Infinity cursor validation, width overflow, and multi-page exhaustion tests in [test/events.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/events.test.js), [test/export.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/export.test.js), and [test/users.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/users.test.js).

### Explicitly Out of Scope
- Migrating `db.events` in [src/db.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6) from in-memory arrays to an external relational or document database.
- Introducing external third-party dependencies into `package.json`.
- Restructuring the repository directory hierarchy into vertical slices (`src/features/`).
- Adding external HTTP servers, daemon runners, logging libraries, or Prometheus telemetry agents.
- Implementing event filtering (e.g. by `type` or date range) or search capabilities.
- Guaranteeing pagination completeness, exhaustive walk completion, or insertion order parity for arbitrarily pre-seeded event arrays that possess pre-existing duplicate `(createdAt, id)` tuples or duplicate IDs. (Because cursor pagination relies on strict inequality of the composite key, duplicate keys cannot be distinguished without an authoritative primary key). Non-finite timestamps are explicitly IN SCOPE per Ruling R2.
- Seeded events whose `id` is missing or not a string. Per Chief Architect Round 8 Ruling 1 and Round 9 Ruling 1, these datasets are carved out from retention and walk completeness guarantees. Under the specified comparator (`compareEventIds`) and cursor walk mechanics, datasets containing missing or non-string IDs produce three distinct failure modes rather than a single uniform error:
  - (a) throwing a status-400 `invalid cursor` error at a page boundary when a non-string `id` is encoded into `nextCursor` and decoded on the subsequent page (e.g., multi-page walks over >200 events with numeric IDs where page 1 mints `{ id: 200, ... }`);
  - (b) throwing an untyped `TypeError` (with no `status` property, e.g. `Cannot read properties of undefined (reading 'length')`) on any path, including no-query orgs with 200 or fewer events, when a missing or `null` `id` ties another event's `createdAt` or both timestamps are non-finite;
  - (c) silently omitting events without throwing an error when numeric and string IDs share a timestamp tie group (because numeric vs string comparison evaluates to `NaN`, rendering the cursor successor predicate `compareEvents(e, cursor) > 0` false and excluding the numeric-ID event).

## User Journeys & Jobs-to-be-Done
1. **Modern API Consumer / SecOps Engineer**:
   - *Job-to-be-Done*: When auditing security events for an organization, I need to fetch paginated batches of events newest-first with predictable payload sizes and low response overhead.
   - *Journey*: Client sends `GET /orgs/org_1/events?limit=50`. Receives 50 events and an opaque `nextCursor`. Client requests subsequent pages with `GET /orgs/org_1/events?limit=50&cursor=<nextCursor>` until `nextCursor === null`.
2. **Legacy API Consumer**:
   - *Job-to-be-Done*: When querying audit events using legacy unpaginated integrations, I need my existing integration to continue functioning without code changes until the announced sunset date.
   - *Journey*: Client sends `GET /orgs/org_1/events` without query parameters. Receives the full JSON array of events, maintaining uninterrupted operation (accepting that timeout relief requires opting in to pagination).
3. **Compliance Officer**:
   - *Job-to-be-Done*: When generating annual compliance reports, I need an exhaustive CSV export containing every recorded event for the organization with preserved historical ordering.
   - *Journey*: The system calls `exportEventsCsv(db, 'org_1')`. The function walks `listEvents` across page boundaries to completion and outputs the full CSV.

## Prioritization & Value Justification
- **Framework**: RICE (Reach: 100% of large enterprise organizations; Impact: High [3.0] — bounds payload sizes for paginated clients; Confidence: 100% [1.0] — leverages established pattern from `src/users.js`; Effort: Low [0.5 dev-days]).
- **RICE Score**: `(100 * 3.0 * 1.0) / 0.5 = 600`.
- **Cost of Delay**: Unbounded responses degrade event serialization performance and risk consumer timeouts as customer audit logs accumulate.

## Success Metrics
- **North Star Metric**: 100% of paginated queries bounded to $\le \text{MAX\_LIMIT}$ (200) records per response envelope.
- **Operational Reality**: 0% timeout relief on the unpaginated route path until consumers opt in via `limit` or `cursor`. Per-request working memory remains $O(N)$ and compute remains $O(N \log N)$ for each page request.
- **Guardrail Metrics**:
  - `exportEventsCsv` integrity: 0% data omission across pagination boundaries; 100% retention on all datasets with unique string event IDs, whether timestamps are finite numbers, mixed finite and non-finite, or all non-finite (Chief Architect Ruling R2).
  - Backward compatibility: 100% pass rate for legacy no-query calls on all datasets with unique string event IDs, returning every org event without dropping or duplicating rows, regardless of timestamp types.
  - Non-numeric timestamp resilience: 100% pass rate for multi-page walks on datasets with unique string event IDs and mixed or non-numeric timestamps, returning all records with zero errors, zero duplicates, and zero omissions (Ruling R2).
  - Malformed cursor rejection: 100% fail-closed rate (HTTP 400 `invalid cursor`) for malformed cursors, including raw base64url of `{"id":"evt_1","createdAt":1e999}`, missing `createdAt` (such as `listUsers` cursors), corrupted base64, and non-object payloads.
  - Database collision safety: 0 duplicate IDs issued by `recordEvent` when initializing `db` with pre-seeded events. 100% record retention during page walks on datasets with unique string event IDs.
  - Seeded legacy ID support: 100% success rate walking seeded events with non-`evt_` IDs.
  - ID width scalability: 100% ordering consistency across ID boundary transitions up to and exceeding `evt_100000000`.
  - Regression gates: 100% pass rate on `npm test` with zero flaky tests.

## Risks & Mitigations
- **Risk 1: Breaking API Changes for Legacy Consumers (Constitution Invariant 7)**:
  - *Mitigation*: Adopted Chief Architect Ruling R1. When called without `limit` or `cursor`, `GET /orgs/:orgId/events` returns `Event[]`, exhausting `listEvents` internally. A sunset date of `2027-06-01T00:00:00Z` is established.
- **Risk 2: Bypassing Validation on Malformed Cursors (Constitution Invariant 2)**:
  - *Mitigation*: Strict type and property checks wrap decoded cursor objects in `listEvents`. Malformed cursors (`bnVsbA`, `e30`, `MQ`, `{ id }`-only cursors from `listUsers`, non-string IDs, or overflow numbers like `1e999`) immediately throw via `invalidCursorError()` with `status: 400`, failing closed safely.
- **Risk 3: Timestamp Collision Drift & Baseline Ordering Disruption (Constitution Invariant 7)**:
  - *Mitigation*: Enforce deterministic composite ordering using `compareEvents(a, b)` with `compareEventIds(a, b)` as tie-breaker (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`). This ensures that tied events generated by `recordEvent` or `importHistory` retain their exact insertion order across all ID ranges (including $\ge 100,000,000$).
- **Risk 4: In-Memory Iteration Compute Overhead on Unpaginated Path**:
  - *Mitigation*: The legacy no-query walk incurs $O((N^2/\text{size}) \log N)$ compute. For 100k events in memory, the walk requires ~620–960 ms vs ~2 ms for baseline single scan. Legacy clients receive no timeout relief until they migrate to query parameters. The sunset date (`2027-06-01T00:00:00Z`) establishes the hard boundary for phasing out this path.
- **Risk 5: Seeded Database ID Collisions, Non-String Seeded IDs & Walk Truncation (Constitution Invariants 4, 7)**:
  - *Mitigation*: `createDb` in `src/db.js` scans seeded events for numeric suffixes on `evt_` IDs, setting `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`. This prevents `recordEvent` from issuing colliding IDs that would cause cursor walks to drop records, while preserving baseline `nextEventId` for empty, mixed, and non-`evt_` seeds.
  - *Boundary & Scope on Missing or Non-String Seeded IDs*: Datasets must have unique string IDs for 100% walk retention. Seeded events with missing or non-string IDs are explicitly out of scope and do not exhibit a single fail-closed error mode; per code execution and Chief Architect Round 9 Ruling 1, they may:
    - (a) throw a status-400 `invalid cursor` error at a page boundary when a non-string `id` cursor is decoded;
    - (b) throw an untyped `TypeError` (no `status` property) on any path, including no-query orgs with 200 or fewer events, when a missing or `null` `id` ties another event's `createdAt` or both timestamps are non-finite;
    - (c) silently omit events without error when numeric and string IDs share a timestamp tie group.
- **Risk 6: Mixed and Non-Numeric Timestamps Causing Pagination Duplication, Omission, or Failures (Constitution Invariants 4, 7)**:
  - *Mitigation*: Adopted Chief Architect Ruling R2. Baseline allows arbitrary types in `createdAt`. Instead of failing closed and aborting on page 2 (which causes data loss compared to baseline), `listEvents` orders finite timestamps DESC, followed by all non-finite values as a single tie group ordered exclusively by `compareEventIds(a.id, b.id)`. When a page boundary event has a non-finite `createdAt`, `nextCursor` encodes `{ id: last.id, createdAt: null }`. `listEvents` accepts this server-minted cursor, and the successor predicate `compareEvents(e, { id: parsed.id, createdAt: parsed.createdAt }) > 0` cleanly advances through the non-finite tie group. This eliminates all silent duplicates and omissions across any position of bad timestamps in multi-page datasets with unique string IDs.
  - *Note on Ordering Nuance*: Stored non-finite values that JavaScript baseline arithmetic (`b.createdAt - a.createdAt`) coerced into numbers (e.g., `Date` objects or numeric strings like `'2000'`) are grouped into the non-finite tie group after finite numbers under Ruling R2, altering their relative order compared to baseline numeric coercion while strictly preserving full row retention on datasets with unique string event IDs.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Ruling R1 (Binding)**:
  - With neither `limit` nor `cursor`, `GET /orgs/:orgId/events` MUST return a JSON array of every event for that org, built by exhausting `listEvents` until `nextCursor === null`.
  - With `limit` or `cursor` present, it MUST return `{ items, nextCursor }` using `listUsers` limits (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, clamped via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`).
  - `listEvents` MUST return that envelope.
  - `exportEventsCsv` MUST walk it to completion.
  - The PRD MUST name an ISO-8601 sunset date (`2027-06-01T00:00:00Z`) and state that the no-query path stays unbounded until then.
  - Tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope.
- **Chief Architect Ruling R2 (Binding)**:
  - When a stored event for the requested org has a `createdAt` that is not a finite number, `listEvents` MUST still return it and MUST NOT throw. The no-query route MUST return one JSON array of every org event by exhausting `listEvents` until `nextCursor === null`, and `exportEventsCsv` MUST include every such event.
  - Encode a page boundary whose `createdAt` is not a finite number as the cursor `{ id: <string>, createdAt: null }`.
  - Order with one comparator: finite numbers by `createdAt` DESC, then every non-finite value as a single tie group ordered only by `compareEventIds`. The next `listEvents` call MUST accept that server-minted cursor.
  - `invalidCursorError()` with `status = 400` stays limited to decode failure or a payload that is not a non-null, non-array object with a string `id` and a present `'createdAt'` property that is either a finite number or `null` (a `listUsers` `{ id }` cursor, which has no `createdAt`, still fails closed).
  - A test that seeds 205 unique-id events with `createdAt: '2026-11-17T00:00:00Z'` MUST show the no-query route returns those 205 IDs and does not throw, page 2 accepts page 1's `nextCursor`, and `exportEventsCsv` emits those 205 IDs.
- **Chief Architect Round 9 Ruling 1 (Binding)**:
  - The specified `compareEventIds` throws an untyped `TypeError` on a missing or null `id` inside a tie or non-finite group, and returns 0 for a numeric `id` against a string `id`, so a string-`id` cursor in that tie group excludes the event and the walk can omit it without throwing — neither is the status-400 page-boundary failure the out-of-scope bullet, Risk 5, and the troubleshooting entry previously described.
  - The Lead must name all three outcomes in those passages; no comparator change is required because Round 8 Ruling 1 already excludes these datasets from the unique-string-`id` retention guarantee.
- **Assumption 1**: Integer limit clamping follows the `Math.min(Math.max(1, limit | 0), MAX_LIMIT)` pattern from [src/users.js:12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L12). Non-numeric strings (e.g. `Number('abc')` -> `NaN`), `0`, and negative numbers clamp to 1.
- **Assumption 2**: Upstream HTTP server layers map thrown errors with `err.status = 400` to HTTP 400 Bad Request responses (documented in `## Unverified Claims`).
- **Assumption 3**: Route handlers return only JSON bodies directly ([src/routes.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L5)). In-band HTTP response headers (`Sunset`, `Deprecation`) cannot be emitted by this library layer; out-of-band communication and the programmatic export `EVENTS_UNPAGINATED_SUNSET` serve as the deprecation notice.

---

# PRD

## Verified Baseline
- **Repository Commit**: `7f398b9484feb2db49dbd91e150c0bdd5fec5416` (clean working tree).
- **Runtime Environment**: Node.js `v26.10.0`, npm built-in test runner (`node --test test/*.test.js`).
- **Dependencies**: 0 external runtime or development dependencies in `package.json`. No `package-lock.json`.
- **Codebase Findings**:
  - `src/cursor.js` ([L4-L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/cursor.js#L4-L16)): `encodeCursor` serializes JSON to `base64url`. `decodeCursor` parses `base64url` JSON, throwing `Error('invalid cursor')` with `status = 400` on failure.
  - `src/users.js` ([L4-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)): Defines `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, clamps `limit` using `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`, sorts oldest-first by `id`, returns `{ items, nextCursor }`.
  - `src/events.js` ([L4-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L14)): `listEvents` returns raw unpaginated array sorted by `b.createdAt - a.createdAt`. `recordEvent` generates IDs formatted as `evt_${String(db.nextEventId++).padStart(8, '0')}`.
  - `src/db.js` ([L4-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)): `createDb` initializes `nextEventId: events.length + 1` without inspecting seeded IDs.
  - `src/import.js` ([L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/import.js#L8-L10)): `importHistory` imports audit history assigning identical `createdAt: now` to every imported row.
  - `src/routes.js` ([L6-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L6-L10)): Handler for `/users` forwards `limit` as `query.limit ? Number(query.limit) : undefined` and `cursor` as `query.cursor || null`. Handler for `/events` drops `query` entirely.
  - `src/export.js` ([L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13)): `exportEventsCsv` maps over `listEvents(db, { orgId })` assuming a bare array return value.
  - `test/events.test.js` ([L7-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/events.test.js#L7-L12)): Tests `recordEvent`; no existing tests for `listEvents`.
  - `test/export.test.js` ([L8-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/export.test.js#L8-L14)): Asserts exact CSV formatting on 2 events with distinct timestamps.
  - `test/users.test.js` ([L9-L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/users.test.js#L9-L18)): Verifies 3-page pagination for `listUsers`.

## Functional Requirements
- **FR-1: Shared Pagination Infrastructure (`src/pagination.js`)**
  - A new module `src/pagination.js` MUST export:
    - `DEFAULT_LIMIT = 50`
    - `MAX_LIMIT = 200`
    - `clampPageSize(limit)` defined as `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`
  - `src/users.js` MUST import these and re-export `DEFAULT_LIMIT` and `MAX_LIMIT` to preserve its existing module interface.
  - `src/users.js` MUST use `clampPageSize` for limit bounding.
  - *Given* any caller importing `DEFAULT_LIMIT` and `MAX_LIMIT` from `src/users.js`, *When* evaluated, *Then* the values MUST remain `50` and `200` respectively.
  - *Given* a caller invoking `listUsers` with `limit = 500` on an organization with >200 users, *Then* the returned items length MUST be clamped to exactly `200`.

- **FR-2: Unified Cursor Error Factory (`src/cursor.js`)**
  - `src/cursor.js` MUST export `invalidCursorError()` which instantiates and returns an `Error('invalid cursor')` with property `status = 400`.
  - `decodeCursor` in `src/cursor.js` MUST throw `invalidCursorError()` on JSON parse failures.
  - *Given* a caller invoking `invalidCursorError()`, *When* evaluated, *Then* it MUST return an `Error` instance with `message === 'invalid cursor'` and `status === 400`.

- **FR-3: `listEvents` Function Signature and Envelope (`src/events.js`)**
  - `src/events.js` MUST import `DEFAULT_LIMIT`, `MAX_LIMIT`, and `clampPageSize` from `src/pagination.js`, and `decodeCursor`, `encodeCursor`, and `invalidCursorError` from `src/cursor.js`.
  - `listEvents` MUST accept `(db, { orgId, limit = DEFAULT_LIMIT, cursor = null } = {})`.
  - `listEvents` MUST return an object matching the envelope `{ items: object[], nextCursor: string | null }`.
  - *Given* an organization with 60 events, *When* `listEvents` is called with no `limit` or `cursor`, *Then* it MUST return exactly 50 items and a non-null string `nextCursor`.

- **FR-4: Limit Clamping Behavior**
  - When `limit` is provided, `listEvents` MUST clamp the page size via `clampPageSize(limit)`.
  - *Given* `limit = 500`, *When* evaluated, *Then* `size` MUST be clamped to 200.
  - *Given* `limit = 0`, `limit = -10`, `limit = NaN`, or `limit = 'abc'`, *When* evaluated, *Then* `size` MUST be clamped to 1.
  - *Given* `limit` is undefined or omitted, *When* evaluated, *Then* `size` MUST default to `DEFAULT_LIMIT` (50).

- **FR-5: Deterministic Composite Ordering and Unified Event Comparator (`src/events.js`)**
  - `src/events.js` MUST define a helper function `compareEventIds(a, b)`:
    `function compareEventIds(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); }`
  - `src/events.js` MUST define a unified event comparator `compareEvents(a, b)` implementing Chief Architect Ruling R2:
    ```js
    function compareEvents(a, b) {
      const aFin = Number.isFinite(a.createdAt);
      const bFin = Number.isFinite(b.createdAt);
      if (aFin && bFin) {
        if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
        return compareEventIds(a.id, b.id);
      }
      if (aFin && !bFin) return -1;
      if (!aFin && bFin) return 1;
      return compareEventIds(a.id, b.id);
    }
    ```
  - Finite numeric `createdAt` values MUST be sorted primarily in descending order (newest first).
  - When finite `createdAt` values are identical, events MUST be sub-sorted using `compareEventIds(a.id, b.id)`. For all events generated by `recordEvent` or `importHistory`, this strictly preserves baseline insertion order without reversal when IDs exceed 8 digits (`evt_100000000`).
  - Stored events with non-finite `createdAt` values (e.g. ISO strings, `Date` objects, `undefined`, `NaN`) MUST be grouped as a single tie group ordered exclusively by `compareEventIds(a.id, b.id)` following all finite timestamps.
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_00000001` and `evt_00000002`, *When* retrieved, *Then* `evt_00000001` MUST precede `evt_00000002`.
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_99999999` and `evt_100000000`, *When* retrieved, *Then* `evt_99999999` MUST precede `evt_100000000`.
  - *Given* an event with finite `createdAt: 1000` and an event with non-finite `createdAt: '2026-11-17T00:00:00Z'`, *When* sorted, *Then* the finite event MUST precede the non-finite event.

- **FR-6: Fail-Closed Cursor Validation, Null Sentinel, and Successor Filtering (`src/events.js`)**
  - When `cursor` is provided (truthy), `listEvents` MUST decode it using `decodeCursor(cursor)`.
  - `listEvents` MUST validate that the decoded result `parsed` is a non-null, non-array object, `typeof parsed.id === 'string'`, `'createdAt' in parsed`, and `parsed.createdAt === null || (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt))`.
  - If validation fails, `listEvents` MUST throw `invalidCursorError()`.
  - When the last item of a page has a finite numeric `createdAt`, `nextCursor` MUST encode `{ id: last.id, createdAt: last.createdAt }`.
  - When the last item of a page has a non-finite `createdAt`, `nextCursor` MUST encode `{ id: last.id, createdAt: null }` (Ruling R2).
  - An event `e` strictly succeeds the cursor position if and only if:
    `compareEvents(e, { id: parsed.id, createdAt: parsed.createdAt }) > 0`.
  - Both the sort comparator and the cursor successor filter MUST rely on the identical `compareEvents` and `compareEventIds` logic (Constitution Invariant 1).
  - When `rows.length > size`, `nextCursor` MUST be emitted; if `rows.length <= size`, `nextCursor` MUST be `null`.
  - *Given* a malformed cursor (`'invalid!cursor'`, `'bnVsbA'`, `'e30'`, `'MQ'`, an `{ id }`-only cursor from `listUsers` lacking `createdAt`, an overflow cursor `Buffer.from('{"id":"evt_1","createdAt":1e999}').toString('base64url')`, a cursor with non-string `id`, or a cursor with non-numeric, non-null `createdAt`), *When* passed to `listEvents`, *Then* an `Error('invalid cursor')` with `status: 400` MUST be thrown.
  - *Given* a valid server-minted cursor with `createdAt: null` (e.g. `encodeCursor({ id: 'evt_1', createdAt: null })`), *When* passed to `listEvents`, *Then* it MUST be accepted and filter subsequent records accurately.
  - *Given* a valid cursor built from a seeded non-`evt_` event (e.g. `{ id: 'legacy_0199', createdAt: 1000 }`), *When* passed to `listEvents`, *Then* it MUST be accepted and filter subsequent records accurately.

- **FR-7: Backward-Compatible Additive Route Handler (`src/routes.js`)**
  - The route `'GET /orgs/:orgId/events'` MUST accept `(db, { orgId }, query = {})`.
  - If `query.limit !== undefined || query.cursor !== undefined`:
    - The handler MUST invoke `listEvents(db, { orgId, limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null })` and return `{ items, nextCursor }`.
  - If neither `query.limit` nor `query.cursor` is defined:
    - The handler MUST exhaust `listEvents` using `limit: MAX_LIMIT` across all pages until `nextCursor === null` and return a consolidated JSON array of all events for that organization (`Event[]`).
  - *Given* a call to `routes['GET /orgs/:orgId/events']` without query parameters on an org with 401 events, *Then* it MUST return an array of all 401 events in descending order.
  - *Given* a call with `{ limit: '2' }`, *Then* it MUST return `{ items, nextCursor }` with 2 items.
  - *Given* a call with `{ limit: '' }` on an org with $\ge 51$ events, *Then* it MUST return `{ items, nextCursor }` with exactly 50 items (default limit) and a non-null `nextCursor`.

- **FR-8: Route Deprecation Constant and Sunset Timeline (`src/routes.js` & `package.json`)**
  - `src/routes.js` MUST export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` accompanied by a JSDoc `@deprecated` notice documenting that the unpaginated route return will be removed after this date.
  - `package.json` MUST be bumped from version `"0.9.0"` to `"0.10.0"` reflecting an additive, backward-compatible interface expansion under SemVer.
  - *Given* caller inspecting `EVENTS_UNPAGINATED_SUNSET`, *When* evaluated, *Then* it MUST equal `'2027-06-01T00:00:00Z'` and parse as a valid ISO-8601 timestamp.

- **FR-9: Exhaustive Compliance CSV Export (`src/export.js`)**
  - `exportEventsCsv(db, orgId)` MUST walk `listEvents` using `limit: MAX_LIMIT` and successive `nextCursor` tokens until `nextCursor === null`.
  - It MUST map all accumulated events to CSV format matching `COLUMNS = ['id', 'createdAt', 'type', 'actorId']`.
  - For all events created via `recordEvent` or `importHistory` (and seeded datasets with unique string event IDs), 100% baseline data retention, zero duplicate rows, and zero omitted rows MUST be preserved, regardless of whether timestamps are finite numbers, mixed, or non-finite strings (Ruling R2).
  - *Given* an organization with 205 events (having unique string IDs), *When* `exportEventsCsv` is executed, *Then* the resulting CSV string MUST contain all 205 event rows plus the header row.

- **FR-10: Strict Multi-Tenant Isolation**
  - `listEvents` MUST filter exclusively on `e.orgId === orgId`.
  - *Given* events belonging to `org_1` and `org_2`, *When* querying for `org_1`, *Then* zero events belonging to `org_2` SHALL appear in any result page or cursor iteration.

- **FR-11: Seeded Database ID Monotonicity and Collision Prevention (`src/db.js`)**
  - `createDb({ users = [], events = [] } = {})` in `src/db.js` MUST scan seeded `events` to detect the maximum numeric suffix among all events having IDs formatted as `evt_<digits>` (e.g. via regex `/^evt_(\d+)$/`).
  - `nextEventId` MUST be initialized to `Math.max(events.length, maxNumericSuffix) + 1` (where `maxNumericSuffix` defaults to 0 if no matching seeded `evt_` IDs exist).
  - *Given* `createDb` seeded with `{ events: [{ id: 'evt_00000002', orgId: 'org_1', createdAt: 5000 }] }`, *When* `recordEvent` is called, *Then* the new event MUST receive `id: 'evt_00000003'` (not `'evt_00000002'`).
  - *Given* `createDb` seeded with mixed IDs `{ events: [{ id: 'a' }, { id: 'b' }, { id: 'evt_00000001' }] }`, *When* evaluated, *Then* `nextEventId` MUST equal `4` (`Math.max(3, 1) + 1`), strictly preserving baseline behavior.
  - *Given* `createDb` seeded with non-`evt_` IDs `{ events: [{ id: 'legacy_1' }, { id: 'legacy_2' }] }`, *When* evaluated, *Then* `nextEventId` MUST equal `3` (`Math.max(2, 0) + 1`), strictly verifying that `maxNumericSuffix` defaults to 0.
  - *Given* a database initialized with seeded events possessing unique string IDs via `createDb({ events })`, *When* `routes['GET /orgs/:orgId/events'](db, { orgId })` is called without query parameters, *Then* the length of the returned array MUST strictly equal the count of events matching `e.orgId === orgId` in `db.events`.
  - *Given* `createDb` seeded with 205 events possessing non-numeric `createdAt: '2026-11-17T00:00:00Z'`, *When* `routes['GET /orgs/:orgId/events'](db, { orgId })` is called without query parameters, *Then* it MUST return an array of all 205 events and MUST NOT throw (Chief Architect Ruling R2).

## Non-Functional Requirements
- **Performance Budget & Computational Complexity**:
  - Response Envelope Bound: Every paginated response body is strictly bounded to at most `MAX_LIMIT` (200) records.
  - Computational Complexity & Working Memory:
    - Paginated calls: Each page call filters into a new array of matching org rows ($O(N)$ working memory) and sorts them in $O(N \log N)$ compute.
    - Exhaustive walk (no-query route and `exportEventsCsv`): Walking $P = \lceil N/\text{size} \rceil$ pages in memory incurs $\sum_{k=0}^{P-1} O((N - k \cdot \text{size}) \log(N - k \cdot \text{size})) \approx O\left(\frac{N^2}{\text{size}} \log N\right)$ operations, compared to the baseline single scan of $O(N \log N)$ ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)).
  - Empirical Benchmark Measurements (Machine-Specific, Non-Gating):
    - *Walk Benchmark*: $N = 10,000$: ~8.28 ms walk vs ~0.3 ms baseline. $N = 100,000$: ~755 ms walk vs ~2.0 ms baseline. Mixed non-finite walk for 10,000 events: ~10.74 ms.
    - *First-Page vs Baseline Benchmark ($N = 100,000$)*: Baseline + `JSON.stringify`: ~12.07 ms (payload: 8,088,891 bytes ~ 8.1 MB). First page (`limit: 50`) + `JSON.stringify`: ~2.19 ms (payload: 4,129 bytes ~ 4.1 KB).
  - Operational Interpretation: Bounding the response body to $\le 200$ records achieves an ~2,000× serialization reduction for 100k events. However, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. Timeout relief is an unverified hypothesis (see `## Unverified Claims`). Legacy no-query callers receive **no timeout relief** and incur higher latency until opting in to query parameters.
- **Reliability & Availability**:
  - Fail-Closed Safety: Malformed cursors or query inputs throw structured errors with `status = 400`, preventing corrupt state or unhandled exceptions.
  - Telemetry Accuracy: `nextCursor` accurately reflects whether additional records exist (`rows.length > size`), matching true storage state (Constitution Invariant 4).
  - Zero Data Omission: For all datasets with unique string event IDs, unified total comparison and cursor sentinel encoding guarantee 100% record retention and 0% duplication during pagination walks across all timestamp types (Ruling R2).
- **Security & Input Validation**:
  - Trust Boundary Enforcement: Query parameters and cursor payloads are treated as untrusted data (Constitution Invariant 9).
  - Cursor Tampering: Base64url JSON cursors are parsed inside try/catch blocks and validated against strict schema rules before evaluation via `invalidCursorError()`.
- **Data Privacy & Governance**:
  - Multi-Tenant Boundary: Absolute isolation by `orgId`.
  - Audit Export Integrity: Complete historical export preservation guarantees zero data omission and zero duplication across page boundaries on unique string event ID datasets for compliance exports.
- **Accessibility & Internationalization**:
  - Accessibility: `N/A: Headless backend REST API; no graphical or HTML presentation layer.`
  - Internationalization: `N/A: Internal timestamps are Unix epochs or stored values; cursors are base64url strings; error taxonomy is fixed.`
- **Cost Envelope**:
  - Zero infrastructure cost impact. Reuses existing Node.js execution runtime.

## Invariants & Architecture Compliance
- **Constitution Invariant 1 (Single Source of Truth)**:
  - `src/pagination.js` is the sole source of truth for limit constants and clamping logic.
  - `src/cursor.js` is the sole source of truth for cursor encoding, decoding, and the `invalidCursorError()` factory.
  - `compareEvents(a, b)` and `compareEventIds(a, b)` in `src/events.js` are the sole source of truth for event ordering across both sorting and cursor successor predicates.
  - `listEvents` in `src/events.js` is the sole source of truth for event filtering, sorting, and pagination. `exportEventsCsv` and `routes.js` consume `listEvents` directly without replicating query logic.
- **Constitution Invariant 2 (Guards Wrap Outcomes, Not Entry Points)**:
  - Cursor validation, limit clamping, and ID comparison wrap `listEvents` directly. Even if internal callers invoke `listEvents` without passing through `routes.js`, invariants are enforced. Invalid states fail closed with status 400 via `invalidCursorError()`.
- **Constitution Invariant 3 (Structural Solutions Over Symptom Patching)**:
  - Solves the underlying scalability problem with composite cursor pagination, handles non-finite timestamps structurally via a unified total order and null cursor sentinel (Ruling R2), and fixes ID collision at the source in `createDb`, rather than patching individual payload sizes or arbitrary timeouts.
- **Constitution Invariant 4 (Verifiable & Observable Telemetry)**:
  - `nextCursor` emission strictly matches underlying data availability. Exhaustive walks cannot silently drop or duplicate records due to duplicate IDs from `recordEvent` or non-numeric timestamps. Every stored event is returned in the legacy array and CSV export for unique string event ID datasets.
  - Failure modes for missing or non-string seeded IDs are described with exact runtime fidelity: status 400 at page boundaries, untyped `TypeError` on timestamp ties with missing/null IDs, and silent omission when numeric and string IDs share a tie group.
- **Constitution Invariant 5 (Fixed Means Tested)**:
  - Automated reproduction tests demonstrate red failures on baseline and pass cleanly post-implementation.
- **Constitution Invariant 6 (Secrets Live in the Secret Store)**:
  - `N/A: Repository contains zero secrets, tokens, or credential stores.`
- **Constitution Invariant 7 (Contracts Are Versioned and Backward Compatible)**:
  - Preserves the existing `Event[]` route return shape when called without query parameters, establishing an exported constant `EVENTS_UNPAGINATED_SUNSET` and ISO-8601 sunset date (`2027-06-01T00:00:00Z`).
  - Preserves baseline insertion order for tied timestamps created via `recordEvent`/`importHistory` by using `compareEventIds` tie-breaking. Preserves baseline `nextEventId` for mixed seeds and non-`evt_` seeds via `Math.max(events.length, maxNumericSuffix) + 1`. Returns every event for non-finite timestamp datasets without throwing (Ruling R2). Bumps `package.json` to minor version `0.10.0`.
- **Constitution Invariant 8 (Every Change Is Reversible)**:
  - Pure application-level refactoring with zero database migrations. Rollback via `git revert` is completely safe and non-destructive.
- **Constitution Invariant 9 (Untrusted Content Is Data, Not Instructions)**:
  - Cursors and query parameters are deserialized as inert data and subjected to schema validation.

## Engineering Standards Compliance
- **00 Manifest (S-00)**: Task is "Code writing / modification"; governed by `02-coding-practices.md`. The flat `src/` directory layout predates `01-architecture.md` (Vertical Slice Architecture) and is preserved without refactoring.
- **02 Coding Practices §1 (SOLID Principles)**:
  - *Single Responsibility*: `src/pagination.js` handles limits; `src/cursor.js` handles serialization and error creation; `src/events.js` handles query logic; `src/export.js` handles CSV encoding; `src/db.js` handles test store state.
  - *Open/Closed*: `listEvents` ordering is open for comparator extension.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**:
  - Pure functional core: `clampPageSize`, `encodeCursor`, `invalidCursorError`, `compareEventIds`, `compareEvents`, CSV string transformations.
  - Imperative shell: Route handlers in `src/routes.js` and iteration loops in `src/export.js`.
- **02 Coding Practices §3 & §6 (File-Size Limits & Co-Location)**:
  - All source and test files remain strictly below 250 lines:
    - `src/pagination.js`: ~15 lines (limit $\le 250$).
    - `src/cursor.js`: ~30 lines (limit $\le 250$).
    - `src/db.js`: ~25 lines (limit $\le 250$).
    - `src/events.js`: ~75 lines (limit $\le 250$).
    - `src/routes.js`: ~35 lines (limit $\le 250$).
    - `src/export.js`: ~25 lines (limit $\le 250$).
    - `test/events.test.js`: ~245 lines (limit $\le 250$; if additional boundary tests approach 250 during implementation, extracting `test/db.test.js` or `test/events-routes.test.js` is explicitly supported per S-02 §3 and §6).
    - `test/export.test.js`: ~45 lines (limit $\le 250$).
    - `test/users.test.js`: ~35 lines (limit $\le 250$).
- **02 Coding Practices §4 (Naming Conventions)**:
  - Functions: camelCase (`listEvents`, `clampPageSize`, `invalidCursorError`, `compareEventIds`, `compareEvents`, `exportEventsCsv`).
  - Constants: UPPER_SNAKE_CASE (`DEFAULT_LIMIT`, `MAX_LIMIT`, `EVENTS_UNPAGINATED_SUNSET`, `COLUMNS`).
- **02 Coding Practices §5 (Error Handling)**:
  - Errors thrown at system boundaries with typed properties (`err.status = 400`, `err.message = 'invalid cursor'`) via `invalidCursorError()`.
- **02 Coding Practices §6 (Testing Expectations)**:
  - Co-located unit and integration tests under `test/` verifying functional logic, error boundaries, baseline order parity, ID width scalability, seeded ID collision prevention, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID walks, non-string ID cursor fail-closed boundary, mixed non-finite timestamp retention, all non-finite timestamp retention, and multi-page exhaustion.
- **03 Documentation §1 & §5 (No God Docs & Inline Comments)**:
  - Inline code comments document the "why" of composite sorting (`createdAt` DESC, `compareEvents`), the R1 backward-compatibility route branch, the R2 null cursor sentinel, seeded database ID max-suffix calculation, and the deprecation sunset constant.

## Standards & Compliance (12-Point Checklist)
- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Council Lead authors specification; Chief Engineer verifies and executes; Chief Architect audits; Operator approves. Small, atomic commit with instant rollback capability.
- ★ **2. Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**: Strict boundary validation for `limit` and `cursor`. Base64url JSON deserialization wrapped in fail-closed error handling with status 400 via `invalidCursorError()`.
- ★ **3. Software Supply Chain (SLSA, SBOM, Sigstore)**: Zero new external packages. Built entirely with Node.js standard built-ins (`Buffer`, `node:test`, `node:assert/strict`). Minor version bump to `0.10.0` in `package.json`.
- ★ **4. Testing & Release Engineering (Test Pyramid, ISO/IEC 25010)**: Red-first regression tests, deterministic test suites without sleeps or wall-clock dependencies, golden-order regression tests, seeded DB collision tests, mixed-seed tests, non-`evt_` seed tests, non-`evt_` ID tests, non-string ID fail-closed boundary test, mixed non-finite timestamp retention tests, all non-finite timestamp tests, width overflow tests, 100% pass gate on `npm test`.
- ★ **5. Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**: Multi-tenant data isolation enforced by `orgId`. Full audit export integrity maintained for compliance reviews on unique string event ID datasets across all timestamp types (Ruling R2).
- ★ **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: All requirements use MUST/SHALL, given/when/then acceptance criteria, and cite exact baseline files. Scope boundaries and failure modes for non-string or missing seeded IDs are explicitly documented across all three empirical execution outcomes ((a) status 400 at page boundary, (b) untyped `TypeError` on missing/null ID in ties, (c) silent omission when numeric and string IDs share a tie group) per Invariant 4 and Chief Architect Round 9 Ruling 1.
- **7. Reliability & Operability (Google SRE, OpenTelemetry)**: Response payload bounded to $\le 200$ records; invalid inputs throw status 400; working memory is $O(N)$ and compute is $O(N \log N)$. Exhaustive walks guaranteed 0% record omission and 0% duplication on unique string event ID datasets via monotonic ID collision prevention and Ruling R2 total ordering.
- **8. Progressive Delivery & Migration Safety**: Additive route design per Ruling R1; unpaginated path remains in place until `2027-06-01T00:00:00Z` via exported `EVENTS_UNPAGINATED_SUNSET`; reversible with zero persistent data risk.
- **9. Accessibility & Internationalization**: `POINT 9: N/A — Headless backend REST API; no graphical or HTML presentation layer.`
- **10. API & Contract Integrity (SemVer, OpenAPI, RFC 9457)**: Additive evolution matching `listUsers` conventions; baseline tie-breaking parity preserved for runtime records; formal deprecation constant and sunset timeline; consistent error taxonomy.
- **11. Performance & Cost (FinOps)**: Response payload bounded to $\le 200$ records (reducing serialized JSON payload by up to ~2,000× for 100k events); working memory remains $O(N)$ and compute $O(N \log N)$; timeout relief for paginated callers is a working hypothesis subject to empirical benchmark verification.
- **12. AI/ML Components**: `POINT 12: N/A — Pure deterministic backend service with no AI/ML models or pipelines.`

## Test Plan
### Reproduction Tests (Failing Red First on Baseline)
1. `listEvents returns paginated envelope`:
   - Call `listEvents(db, { orgId: 'org_1' })` on baseline.
   - *Fails Red*: Baseline returns raw array `Event[]` instead of `{ items, nextCursor }`.
2. `routes.js forwards query parameters and returns envelope`:
   - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' }, { limit: '2' })` on baseline.
   - *Fails Red*: Baseline route ignores query parameters and returns all items as an array.
3. `createDb determines nextEventId from largest seeded numeric id suffix and preserves length for mixed seeds and non-evt seeds`:
   - Seed `db1 = createDb({ events: [{ id: 'evt_00000002', orgId: 'org_1', createdAt: 5000 }] })`.
   - Call `recordEvent(db1, { orgId: 'org_1', type: 'login', actorId: 'usr_1', createdAt: 5000 })`.
   - *Fails Red on Baseline*: Returns `evt_00000002` (duplicate ID).
   - *Passes on Fix*: Returns `evt_00000003` (assert `e.id !== 'evt_00000002'` and `e.id === 'evt_00000003'`).
   - Seed `db2 = createDb({ events: [{ id: 'a' }, { id: 'b' }, { id: 'evt_00000001' }] })`.
   - Assert `db2.nextEventId === 4` (assert `Math.max(3, 1) + 1 === 4`, strictly matching baseline behavior).
   - Seed `db3 = createDb({ events: [{ id: 'legacy_1' }, { id: 'legacy_2' }] })`.
   - Assert `db3.nextEventId === 3` (assert `Math.max(2, 0) + 1 === 3`, verifying that `maxNumericSuffix` defaults to 0 on purely non-`evt_` seeds).

### Regression Guards & Compatibility Verification
4. `exportEventsCsv regression guard`:
   - Run existing `test/export.test.js:8-14` on 2 events.
   - Assert exact CSV format matches baseline output.

### Automated Test Suite (`test/events.test.js`)
- `test('pages through events newest first')`:
  - Seed 7 events with timestamps 1000..7000 and IDs `evt_00000001`..`evt_00000007`.
  - Page 1 (`limit: 3`): returns events 7, 6, 5 with non-null `nextCursor`.
  - Page 2 (`limit: 3`, `cursor: page1.nextCursor`): returns events 4, 3, 2 with non-null `nextCursor`.
  - Page 3 (`limit: 3`, `cursor: page2.nextCursor`): returns event 1 with `nextCursor: null`.
- `test('handles identical timestamps deterministically with compareEventIds')`:
  - Seed 5 events with identical `createdAt: 5000` and IDs `evt_00000001`..`evt_00000005`.
  - Page through with `limit: 2`.
  - Verify strict ordering: `evt_00000001`, `evt_00000002`, `evt_00000003`, `evt_00000004`, `evt_00000005` with zero duplicates or omissions.
- `test('handles id width overflow beyond 8 digits without reversing order')`:
  - Seed 2 events with tied `createdAt: 5000`: `evt_99999999` and `evt_100000000`.
  - Query with `limit: 1`. Assert item is `evt_99999999` and `nextCursor !== null`.
  - Query next page with `cursor: first.nextCursor`. Assert item is `evt_100000000` and `nextCursor === null`.
- `test('preserves baseline golden order for tied events created via importHistory')`:
  - Seed tied events using `importHistory(db, 'org_1', [{ type: 'login', actorId: 'u1' }, { type: 'logout', actorId: 'u1' }, { type: 'export', actorId: 'u2' }], 5000)`.
  - Assert that calling `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` returns `['evt_00000001', 'evt_00000002', 'evt_00000003']` in exact baseline order.
  - Assert that `exportEventsCsv(db, 'org_1')` formats the rows in that same order (`evt_00000001` before `evt_00000002` before `evt_00000003`).
- `test('enforces limit clamping')`:
  - Seed at least 250 events for `org_1`.
  - Omitting `limit` returns 50 items.
  - `limit: 500` clamps to 200 items.
  - `limit: 0`, `limit: -10`, `limit: NaN`, and `limit: 'abc'` clamp to 1 item.
- `test('fails closed on malformed cursors with status 400')`:
  - Verify that each of the following throws an `Error` with `status === 400` and `message === 'invalid cursor'`:
    - Corrupted base64 string: `'invalid!cursor'`
    - Base64url encoding `null`: `'bnVsbA'`
    - Base64url encoding `{}`: `'e30'`
    - Base64url encoding `1`: `'MQ'`
    - Real cursor from `listUsers` (lacks `createdAt`): `encodeCursor({ id: 'usr_1' })`
    - Base64url encoding `{ id: 123, createdAt: 1000 }` (non-string `id`)
    - Base64url encoding `{ id: 'evt_1', createdAt: 'abc' }` (non-numeric, non-null `createdAt`)
    - Overflow JSON Infinity payload: `Buffer.from('{"id":"evt_1","createdAt":1e999}').toString('base64url')` (proves `Number.isFinite` check per Ruling 2)
  - Assert that `encodeCursor({ id: 'evt_1', createdAt: null })` is accepted as a valid cursor (proves Ruling R2 null sentinel).
- `test('fails closed with status 400 when walking more than 200 seeded events with non-string IDs')`:
  - Seed `db = createDb({ events: Array.from({ length: 201 }, (_, i) => ({ id: i + 1, orgId: 'org_1', type: 'login', actorId: 'u1', createdAt: 1000 + i })) })`.
  - Assert that calling `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query parameters throws an `Error` with `err.status === 400` and `err.message === 'invalid cursor'` (proves non-string ID cursor fail-closed boundary on multi-page walk).
- `test('pages cleanly through seeded events with non-evt IDs')`:
  - Seed 205 events with IDs `legacy_0000`..`legacy_0204` with timestamps 1000..1204 for `org_1`.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query: assert returns exactly 205 items.
  - Call `exportEventsCsv(db, 'org_1')`: assert returns CSV containing header plus exactly 205 rows.
- `test('handles single non-numeric timestamp among finite timestamps without duplication or omission')`:
  - Seed 205 events for `org_1` where 204 events have finite timestamps `i + 1` and a single row at index 100 has `createdAt: '2026-11-17T00:00:00Z'`.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query: assert returns exactly 205 items, all unique IDs, with 0 duplicates and 0 dropped records.
  - Call `exportEventsCsv(db, 'org_1')`: assert returns CSV with header plus exactly 205 rows.
- `test('handles 205 events with non-numeric createdAt returning every event across pages')`:
  - Seed `db = createDb({ events: Array.from({ length: 205 }, (_, i) => ({ id: \`evt_\${String(i + 1).padStart(8, '0')}\`, orgId: 'org_1', type: 'login', actorId: 'u1', createdAt: '2026-11-17T00:00:00Z' })) })`.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query: assert does NOT throw, returns array of 205 items.
  - Call `listEvents(db, { orgId: 'org_1', limit: 200 })`: assert returns 200 items, and `decodeCursor(nextCursor)` has `createdAt: null` (Ruling R2).
  - Call `listEvents(db, { orgId: 'org_1', limit: 200, cursor: page1.nextCursor })`: assert returns remaining 5 items with `nextCursor: null`.
  - Call `exportEventsCsv(db, 'org_1')`: assert returns CSV with header plus exactly 205 rows.
- `test('routes forward query and round-trips cursor')`:
  - Seed 5 events for `org_1` with timestamps 1000..5000 (IDs `evt_00000001`..`evt_00000005`).
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' }, { limit: '2' })`.
  - Assert `items` contains `['evt_00000005', 'evt_00000004']` and non-null `nextCursor`.
  - Call route again with `{ limit: '2', cursor: first.nextCursor }`.
  - Assert `items` contains `['evt_00000003', 'evt_00000002']` and non-null `nextCursor`.
  - Call route again with `{ limit: '2', cursor: second.nextCursor }`.
  - Assert `items` contains `['evt_00000001']` with `nextCursor: null`.
  - Call route with `{ cursor: first.nextCursor }` without `limit`: assert `items` contains `['evt_00000003', 'evt_00000002', 'evt_00000001']` with `nextCursor: null` (defaulting to limit 50).
  - On an organization with at least 51 seeded events (e.g. 55 events), call route with `{ limit: '' }`: assert it returns an envelope with exactly 50 items and a non-null `nextCursor` (verifying default limit behavior).
  - Call route with `{ cursor: 'invalid!cursor' }`: assert it throws `err.status === 400`.
- `test('routes return full array when query omitted with page-boundary ties')`:
  - Initialize clean `db = createDb()`.
  - Explicitly seed 401 events for `org_1`:
    - Record 400 events for `org_1` with tied `createdAt: 5000`, generating IDs `evt_00000001` through `evt_00000400`.
    - Record 1 event for `org_1` with `createdAt: 1000`, generating ID `evt_00000401`.
  - Record `org_2` noise events after all `org_1` events (generating IDs $\ge \text{evt\_00000402}$).
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query argument.
  - Assert `Array.isArray(body) === true`.
  - Assert `body.length === 401`.
  - Assert `body[199].id === 'evt_00000200'` (verifying exact page 1 boundary termination).
  - Assert `body[200].id === 'evt_00000201'` (verifying exact page 2 boundary commencement).
  - Assert `body[400].id === 'evt_00000401'` (verifying older timestamp item sorted last).
  - Assert `body.some(e => e.orgId === 'org_2') === false` (zero tenant bleed).
- `test('no-query route preserves count on db seeded with unique string createDb events')`:
  - Seed `db = createDb({ events: [{ id: 'evt_00000002', orgId: 'org_1', createdAt: 5000 }] })`.
  - Call `recordEvent(db, { orgId: 'org_1', type: 'login', actorId: 'u1', createdAt: 5000 })`.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })`.
  - Assert `body.length === 2`, strictly matching `db.events.filter(e => e.orgId === 'org_1').length` with zero dropped records.
- `test('exports valid unpaginated route sunset date constant')`:
  - Assert `EVENTS_UNPAGINATED_SUNSET === '2027-06-01T00:00:00Z'`.
  - Assert `Number.isNaN(Date.parse(EVENTS_UNPAGINATED_SUNSET)) === false`.
- `test('isolates events by organization')`:
  - Seed events for `org_1` and `org_2`.
  - Verify querying `org_1` returns zero events belonging to `org_2`.

### Automated Users Test Suite (`test/users.test.js`)
- `test('users module re-exports pagination constants')`:
  - Assert `DEFAULT_LIMIT === 50` and `MAX_LIMIT === 200` imported directly from `src/users.js`.
- `test('listUsers enforces MAX_LIMIT clamp')`:
  - Seed 205 users for `org_1`.
  - Call `listUsers(db, { orgId: 'org_1', limit: 500 })`.
  - Assert `items.length === 200` and `nextCursor !== null`.

### Automated Export Test Suite (`test/export.test.js`)
- `test('exports the audit trail as CSV across page boundaries')`:
  - Seed 205 events for `org_1`.
  - Execute `exportEventsCsv(db, 'org_1')`.
  - Assert returned CSV string contains the header row plus exactly 205 comma-separated event rows in newest-first order.

## Traceability
| Requirement ID | Specification Description | Proving Automated Test Case |
|---|---|---|
| **FR-1** | Shared pagination constants, clamp helper, and users re-exports | `test/users.test.js` -> `users module re-exports pagination constants` & `listUsers enforces MAX_LIMIT clamp` |
| **FR-2** | Unified cursor error factory `invalidCursorError()` | `test/events.test.js` -> `fails closed on malformed cursors with status 400` |
| **FR-3** | Envelope `{ items, nextCursor }` and default limit | `test/events.test.js` -> `pages through events newest first` |
| **FR-4** | Clamping bounds ($1 \le \text{size} \le 200$) with $\ge 250$ events seeded | `test/events.test.js` -> `enforces limit clamping` |
| **FR-5** | Composite ordering, `compareEvents`, `compareEventIds`, and overflow safety | `test/events.test.js` -> `handles identical timestamps deterministically with compareEventIds`, `handles id width overflow beyond 8 digits without reversing order`, `preserves baseline golden order for tied events created via importHistory`, & `handles single non-numeric timestamp among finite timestamps without duplication or omission` |
| **FR-6** | Fail-closed validation, null sentinel, successor filtering, and non-string ID boundary | `test/events.test.js` -> `fails closed on malformed cursors with status 400`, `fails closed with status 400 when walking more than 200 seeded events with non-string IDs`, `handles 205 events with non-numeric createdAt returning every event across pages`, & `pages cleanly through seeded events with non-evt IDs` |
| **FR-7** | Additive route handler with deterministic boundary pair seeding | `test/events.test.js` -> `routes forward query and round-trips cursor` & `routes return full array when query omitted with page-boundary ties` |
| **FR-8** | Sunset constant export (`EVENTS_UNPAGINATED_SUNSET`) and SemVer bump | `test/events.test.js` -> `exports valid unpaginated route sunset date constant` & `package.json` |
| **FR-9** | Exhaustive multi-page CSV export (>200 events, mixed/all non-numeric timestamps, unique string IDs) | `test/export.test.js` -> `exports the audit trail as CSV across page boundaries`, `test/events.test.js` -> `handles single non-numeric timestamp among finite timestamps without duplication or omission`, & `handles 205 events with non-numeric createdAt returning every event across pages` |
| **FR-10** | Multi-tenant organization isolation | `test/events.test.js` -> `isolates events by organization` & `routes return full array when query omitted with page-boundary ties` |
| **FR-11** | Seeded database ID monotonicity, mixed/legacy seed preservation, non-string ID boundary, and non-numeric walk completeness | `test/events.test.js` -> `createDb determines nextEventId from largest seeded numeric id suffix and preserves length for mixed seeds and non-evt seeds`, `no-query route preserves count on db seeded with unique string createDb events`, `fails closed with status 400 when walking more than 200 seeded events with non-string IDs`, & `handles 205 events with non-numeric createdAt returning every event across pages` |

## Observability & Operability
- **Error Propagation**: Boundary errors throw typed `Error` objects with `err.status = 400` and `err.message = 'invalid cursor'` instantiated via `invalidCursorError()`.
- **Deprecation Signaling**: Route handlers return only JSON body payloads directly ([src/routes.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L5)). In-band HTTP headers (`Sunset`, `Deprecation`) cannot be emitted by this library layer. The exported constant `EVENTS_UNPAGINATED_SUNSET` and release communications serve as the programmatic deprecation notice.
- **Infrastructure Scope**: Centralized logging daemons, Prometheus metrics scrapers, and alerting infrastructure are `N/A: Out of scope for this repository.`
- **Operational Guidance / Troubleshooting**:
  - *Symptom: Client reports `Error: invalid cursor` with status 400*: Verify client is not modifying, constructing, or tampering with the opaque base64url string. Ensure client is not passing a cursor obtained from `/users` into `/events` (which lacks `'createdAt'`). Verify that seeded datasets do not contain non-string event IDs that crossed a page boundary (failure mode a).
  - *Symptom: Route throws untyped `TypeError: Cannot read properties of undefined (reading 'length')` with `status === undefined`*: Inspect seeded database records. This untyped crash occurs on any path (including unpaginated requests on orgs with $\le 200$ events) when a seeded event has a missing or `null` `id` and shares a tie group (either tied finite `createdAt` or both non-finite timestamps) with another event (failure mode b).
  - *Symptom: Event count discrepancy or missing audit rows on seeded data without error*: Inspect seeded event IDs in the same timestamp tie group. If numeric IDs and string IDs share a tie group, the numeric-ID events are silently omitted during cursor pagination walks without throwing an error (failure mode c). Ensure all seeded events use unique string IDs.
  - *Symptom: Unpaginated requests continue timing out*: Confirm client has updated their request to include `limit` or `cursor` query parameters. Explain that the legacy no-query path performs full in-memory page walks and receives no timeout relief.
  - *Symptom: CSV export duration scales with event count*: Verify batch size uses `MAX_LIMIT = 200`. For datasets exceeding 1,000,000 events, future architectural roadmaps should consider streaming response chunks.

## Rollout, Flagging & Rollback
- **Rollout Mechanism**: Merged to `main` following green verification gates on `npm test`. Released under bumped minor version `0.10.0` in `package.json`.
- **Canary / Feature Flags**: `N/A: No feature flagging framework or deployment pipeline exists in this repository.`
- **Rollback Plan**:
  - Application change with zero database migrations or disk persistence.
  - Rollback execution: `git revert <commit_hash>`.
  - Safety: Fully reversible with zero risk of data corruption.

## Dependencies & Supply Chain
- **New External Dependencies**: None (0 new dependencies).
- **Vulnerability Audit**: No external dependencies or lockfile present in repository.
- **Toolchain**: Node.js v26 runtime built-in modules (`Buffer`, `node:test`, `node:assert/strict`).

## Unverified Claims
| Claim Source | Claim Text / Assumption | Risk Assessment | Verification Gate Before Merge |
|---|---|---|---|
| Operator Task Line | "...timing out for our biggest customers." | Unverified production telemetry. In-memory repository harness exhibits no gateway timeouts. Legacy no-query path provides no timeout relief. | `N/A: Production telemetry external to repository. Bounded pagination eliminates payload size risk for opting-in clients.` |
| Draft v3 Performance Claims | "Pagination provides immediate timeout relief for large customers." | Unverified working hypothesis. In-memory working memory remains $O(N)$ and compute remains $O(N \log N)$. Relief depends on whether timeouts were caused by JSON serialization payload or in-process CPU. | Benchmark command comparing baseline + stringify against first-page + stringify executed and documented (machine-specific, non-gating). |
| `src/cursor.js:3` | "Opaque page cursors: base64url JSON, so clients can't build or edit them." | Unverified security claim. Base64url JSON can be forged by clients. | Verify that `listEvents` enforces schema validation and fails closed with status 400 on forged/invalid payloads. Verified in `test/events.test.js`. |
| `src/routes.js:5` | Handler returns body; external adapter maps `err.status = 400` to HTTP 400. | Unverified external HTTP server behavior. This repository contains no HTTP server. | Assert that route handlers throw `Error` with `err.status === 400`. Verified in `test/events.test.js`. |
| `src/export.js:7-8` | "SOC 2 auditors ask for it every year. It has to contain every event the org has." | Unverified regulatory compliance claim. If ID collisions occurred on seeded databases, exhaustive walks silently dropped records. | FR-11 hardens `createDb` to eliminate ID collisions from `recordEvent`; completeness for unique seeded string IDs across all timestamp types verified via `handles single non-numeric timestamp among finite timestamps without duplication or omission`, `handles 205 events with non-numeric createdAt returning every event across pages`, `pages cleanly through seeded events with non-evt IDs`, and `test/export.test.js`. |

---

# Executive Summary

## Strategic Context & Root Cause
The audit log endpoint (`GET /orgs/:orgId/events`) retrieves an organization's entire historical audit trail in an unbounded in-memory array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)), while the route handler in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards query parameters. For enterprise organizations with extensive audit histories, returning unbounded arrays threatens system responsiveness and creates payload serialization bottlenecks.

Furthermore, council deliberation revealed that baseline `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) generates colliding IDs when seeded with existing events, causing cursor pagination walks to silently drop audit records, and that lexicographical string comparison inverts ordering once event IDs exceed 8 digits (`evt_100000000`). In Round 7 deliberation, the Chief Engineer proved that mixed non-finite timestamps cause undefined sorting and evaluation failures, resulting in silent record duplication or omission during multi-page walks, and that `JSON.stringify` converts `NaN` and `Infinity` into `null`, preventing the verification of numeric finiteness checks. In Round 8 and Round 9 deliberation, the Chief Engineer proved that seeded events possessing missing or non-string IDs fail through three distinct outcomes under the specified comparator: (a) throwing status 400 at a page boundary when decoding a non-string ID cursor, (b) throwing an untyped `TypeError` on any path when a missing/null ID encounters a timestamp tie, and (c) silently omitting events when numeric and string IDs share a tie group. Consequently, all data retention guarantees are scoped strictly to unique string event IDs, and non-string/missing ID datasets are explicitly documented as out of scope with their empirical failure modes accurately characterized per Constitution Invariant 4 and Chief Architect Round 9 Ruling 1.

## The Solution
This revised specification aligns `listEvents` with the pagination pattern established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)), fully adopting **Chief Architect Rulings R1, R2, Round 8 Ruling 1, and Round 9 Ruling 1** and resolving all Chief Engineer objections with empirical code evidence:
1. **Additive Contract Evolution (Constitution Invariant 7)**:
   - Calls to `GET /orgs/:orgId/events` with `limit` or `cursor` query parameters return the standardized `{ items, nextCursor }` envelope, strictly bounding response payloads to $\le 200$ records.
   - Calls without query parameters continue to return the full unpaginated `Event[]` array (assembled by exhausting `listEvents` internally).
   - **Performance Reality**: Exhausting pages in memory incurs $O((N^2/\text{size}) \log N)$ compute. Legacy no-query callers receive no timeout relief until they opt in by supplying `limit` or `cursor`. For paginated requests, working memory remains $O(N)$ and compute remains $O(N \log N)$; timeout relief is treated as a working hypothesis evaluated by reducing serialized JSON payloads (an ~2,000× payload reduction at $N = 100,000$).
   - An explicit sunset date of **`2027-06-01T00:00:00Z`** is established and exported via `EVENTS_UNPAGINATED_SUNSET` in `src/routes.js`. `package.json` is bumped to minor version `0.10.0`.
2. **Unified Total Event Comparator & Null Cursor Sentinel (Constitution Invariants 1, 3, 4, & 7; Ruling R2)**:
   - `listEvents` implements `compareEvents(a, b)`: finite numeric timestamps are sorted descending; ties and non-finite timestamps are sub-sorted as a single deterministic tie group using `compareEventIds(a, b)` (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`). Finite timestamps strictly precede non-finite values.
   - When a page boundary lands on a non-finite timestamp, `nextCursor` encodes `{ id: last.id, createdAt: null }`.
   - The successor predicate `compareEvents(e, { id: parsed.id, createdAt: parsed.createdAt }) > 0` powers cursor filtering, enabling seamless round-tripping across pages and guaranteeing 100% data retention with 0 duplicates and 0 dropped records across all timestamp types on unique string event ID datasets.
3. **Database Seed Monotonicity & Baseline Preservation (Constitution Invariants 4 & 7, FR-11)**:
   - `createDb` in `src/db.js` inspects seeded events and calculates `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`. This eliminates duplicate ID issuance by `recordEvent` while strictly preserving baseline `nextEventId` for empty, mixed, and non-`evt_` seeds (explicitly tested with `[{ id: 'legacy_1' }, { id: 'legacy_2' }]` yielding 3).
4. **Unified Cursor Error Factory & Fail-Closed Validation (Constitution Invariants 1, 2, & 4; Ruling 2)**:
   - `invalidCursorError()` is exported from `src/cursor.js`, creating an `Error('invalid cursor')` with `status = 400`.
   - Decoded cursors are strictly validated in `listEvents`: must be a non-null object with string `id`, present `'createdAt'`, and `createdAt` either a finite number or `null`.
   - Tested using raw base64url of `{"id":"evt_1","createdAt":1e999}` to directly prove `Number.isFinite` validation. Cursors missing `'createdAt'` (such as from `listUsers`), non-string IDs, or malformed payloads fail closed with `status: 400`. Non-`evt_` string IDs from seeded legacy databases are accepted.
5. **Shared Pagination Infrastructure (Constitution Invariant 1)**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize(limit)` are extracted into a shared module `src/pagination.js`.
   - `src/users.js` re-exports these constants and uses `clampPageSize`, preserving its public contract and test stability.
6. **Route Argument Forwarding Parity with `listUsers`**:
   - `src/routes.js` accepts `(db, { orgId }, query = {})` and forwards arguments using `query.limit ? Number(query.limit) : undefined`, ensuring identical defaulting behavior (e.g. `{ limit: '' }` defaults to 50 items on orgs with $\ge 51$ events).
7. **Complete Compliance CSV Export**:
   - `exportEventsCsv` in [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js) walks `listEvents` with `limit: MAX_LIMIT` across all pages until completion, guaranteeing 100% data fidelity on all unique string event ID datasets with zero omitted or duplicated records.

## Architectural Integrity & Safety Guarantees
- **Strict Invariant Compliance**: Directly honors all 9 Constitution Invariants and Project Engineering Standards (00 Manifest and 02 Coding Practices).
- **Zero New Dependencies**: Implemented purely using Node.js built-in runtime modules.
- **Red-First Automated Verification**: Comprehensive reproduction, unit, edge-case, baseline golden-order parity, seeded DB collision, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID walks, non-string ID cursor boundary rejection, single bad timestamp walk completeness, all non-numeric timestamp walk completeness, JSON Infinity cursor validation, width overflow, and multi-page regression tests in `test/events.test.js`, `test/users.test.js`, and `test/export.test.js`.
- **Immediate Reversibility**: Stateless application change with zero database migrations; instant rollback via `git revert`.

## Council Deliberation & Sign-Off Status
- **Council Lead (Principal PM & Staff Systems Co-Pilot)**: Deliberation Round 10 revisions completed; Chief Engineer Round 9 objection resolved in full with exact wording detailing all three empirical failure modes ((a) status 400 at page boundary, (b) untyped `TypeError` on missing/null ID in ties, (c) silent omission when numeric and string IDs share a tie group) across Out of Scope, Risk 5, Troubleshooting, and Executive Summary per Chief Architect Round 9 Ruling 1.
- **Chief Engineer (Claude Code)**: Issued `VERDICT: SHIP WITH CHANGES` in Round 9 with 1 objection; all technical findings accepted and codified.
- **Chief Architect (Grok)**: Binding Rulings R1, R2, Round 8 Ruling 1, and Round 9 Ruling 1 incorporated in full into the specification.

The specification is ready for final Council sign-off; per the Project Constitution and Council protocol, it will be presented to the human Operator only after all three seats (Council Lead, Chief Engineer, Chief Architect) have signed off with zero open objections or concerns.


## The Lead's Response to Your Previous Objections
# Response to Objections

## Chief Engineer Objection 1 (Round 9): Accurate Failure Modes for Missing and Non-String Seeded IDs
- **Objection**: The Chief Engineer noted that Draft v9 misdescribed the failure mode for datasets containing missing or non-string seeded IDs as solely failing closed with a status-400 `invalid cursor` error at a page boundary. Empirical code execution reveals two additional outcomes under the specified comparator and walk logic:
  1. **Untyped crash on small orgs with no page boundary**: If a seeded event has a missing or `null` `id` and shares a tie group (either tied finite `createdAt` or both non-finite timestamps) with another event, evaluating `compareEventIds` throws an untyped `TypeError: Cannot read properties of undefined (reading 'length')` without a `status` property. This crashes on any path, including unpaginated requests on organizations with $\le 200$ events.
  2. **Silent record omission without error**: If numeric and string IDs share a timestamp tie group, numeric vs string comparison (`a.length - b.length || ...`) evaluates to `NaN`, which causes the cursor successor predicate `compareEvents(e, cursor) > 0` to evaluate to `false`. The numeric-ID event is filtered out, resulting in silent omission across page boundaries without throwing an error.
  Describing only the status-400 page boundary failure violates Constitution Invariant 4 (Verifiable Telemetry) and Checklist Point 6 (ISO/IEC/IEEE 29148).
- **Ruling (Chief Architect Round 9 Ruling 1 - STANDS)**: The Chief Architect ruled that Constitution Invariant 4 and Checklist Point 6 require the stated failure modes to match runtime execution: the specified `compareEventIds` throws an untyped `TypeError` on a missing or null `id` inside a tie or non-finite group, and returns 0 for a numeric `id` against a string `id`, which can silently omit records without throwing. The Lead must name all three outcomes in the text; no comparator change is required because Round 8 Ruling 1 already excludes these datasets from the unique-string-ID retention guarantee.
- **Resolution (Adopted in Full)**:
  1. **Explicitly Out of Scope**: Rewrote the out-of-scope bullet for seeded events with missing or non-string IDs to explicitly name all three empirical execution outcomes:
     - (a) throwing a status-400 `invalid cursor` error at a page boundary when a non-string `id` is encoded into `nextCursor` and validated on the subsequent page;
     - (b) throwing an untyped `TypeError` (no `status` property) on any path, including no-query orgs with 200 or fewer events, when a missing or `null` `id` ties another event's `createdAt` or both timestamps are non-finite;
     - (c) silently omitting events without throwing an error when numeric and string IDs share a timestamp tie group.
  2. **Risks & Mitigations (Risk 5)**: Updated Risk 5 to detail all three empirical execution outcomes for missing or non-string seeded IDs alongside the monotonic ID collision mitigation in `createDb`.
  3. **Observability & Operability (Operational Guidance / Troubleshooting)**: Expanded the troubleshooting runbook into three separate entries covering:
     - diagnosing status-400 errors at page boundaries caused by non-string IDs crossing a page boundary;
     - diagnosing untyped `TypeError` crashes caused by missing or `null` IDs in timestamp tie groups;
     - diagnosing silent row omissions caused by mixed numeric and string IDs sharing a timestamp tie group.
  4. **Checklist Point 6 & Executive Summary**: Updated to reflect that scope boundaries and failure modes for non-string or missing seeded IDs are fully aligned with empirical runtime execution per Constitution Invariant 4 and Chief Architect Round 9 Ruling 1.

## Binding Chief Architect Rulings on Round 9
STANDS: the Lead must adopt the objection. MINOR: right but not blocking; adopt it if it is cheap, and the Chief Engineer does not raise it again as an open objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The objection turns on what the specified comparator actually does with missing and non-string ids. I am checking that against the draft's `compareEventIds` and walk, not against the prose.RULING 1: STANDS — Constitution Invariant 4 and checklist point 6 (ISO/IEC/IEEE 29148) require the stated failure mode to match execution: the specified `compareEventIds` throws an untyped TypeError on a missing or null id inside a tie or non-finite group, and returns 0 for a numeric id against a string id, so a string-id cursor in that tie group excludes the event and the walk can omit it without throwing — neither is the status-400 page-boundary failure the out-of-scope bullet, Risk 5, and the troubleshooting entry describe. The Lead must name all three outcomes in those passages; no comparator change is required, because Round 8 Ruling 1 already excludes these datasets from the unique-string-id retention guarantee.
SUMMARY: The in-scope unique-string-id design stays; sign-off waits on correcting the out-of-scope text so it states the 400, the untyped TypeError, and the silent omission.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Does the Operator's instruction to match listUsers authorise a non-additive change to the GET /orgs/:orgId/events response, from Event[] to { items, nextCursor }? If not, which §7-compliant shape is required?
  RULING: No. With neither limit nor cursor, GET /orgs/:orgId/events MUST return a JSON array of every event for that org, built by exhausting listEvents until nextCursor === null; with limit or cursor present, it MUST return exactly { items, nextCursor } using the listUsers limits (DEFAULTLIMIT = 50, MAXLIMIT = 200, clamp Math.min(Math.max(1, limit | 0), MAXLIMIT)). listEvents MUST return that envelope, exportEventsCsv MUST walk it to completion, the PRD MUST name an ISO-8601 sunset and MUST state that the no-query path stays unbounded until then, this change MUST leave the no-query array in place, and tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope. — Constitution §7 requires a published interface to change additively, with a deprecation path and a sunset timeline, so matching listUsers defines the opt-in pagination contract while the existing array response stays in force until that sunset. A shortened bare array would omit audit events and still look like the old contract (Invariant 4, verifiable telemetry).
- R2 (asked by chief_engineer, round 7): When listEvents finds a stored event for the requested org whose createdAt is not a finite number, which is required? (a) Throw a typed data-integrity error before returning any page, on every path including no-query orgs with ≤200 events that baseline currently returns successfully. If so, what status does it carry? 400 says the client made a mistake, but the bad data is stored server-side, and no standard or ruling defines a status for stored-data integrity failures. Or (b) something else that still meets Constitution §4 and Ruling R1 ("a JSON array of every event for that org").
  RULING: When a stored event for the requested org has a createdAt that is not a finite number, listEvents MUST still return it and MUST NOT throw: the no-query route MUST return one JSON array of every org event by exhausting listEvents until nextCursor === null, and exportEventsCsv MUST include every such event. Encode a page boundary whose createdAt is not a finite number as the cursor { id: <string, createdAt: null }, and order with one comparator — finite numbers by createdAt DESC, then every non-finite value as a single tie group ordered only by compareEventIds — so the next listEvents call MUST accept that server-minted cursor. invalidCursorError() with status 400 stays limited to decode failure or a payload that is not a non-null, non-array object with a string id and a present createdAt that is either a finite number or null (a listUsers { id } cursor, which has no createdAt, still fails closed). A test that seeds 205 unique-id events with createdAt '2026-11-17T00:00:00Z' MUST show the no-query route returns those 205 ids and does not throw, page 2 accepts page 1's nextCursor, and exportEventsCsv emits those 205 ids; the draft's expectation that this call throws 400 is void. — Ruling R1 and Constitution §4 require every event in the legacy array, while RFC 9457 reserves 400 for a bad client request, so aborting the page would drop a result baseline already returns. A JSON null sentinel plus one comparator lets a server-minted cursor round-trip (Invariants 1 and 3) and needs no new status.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree) is a clean, read-only checkout at commit 7f398b9484feb2db49dbd91e150c0bdd5fec5416. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.