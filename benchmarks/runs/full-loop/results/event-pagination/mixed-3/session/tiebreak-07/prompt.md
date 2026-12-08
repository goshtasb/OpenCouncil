# Council Tie-Break — Session 20261117025014-event-pagination, Round 7

## Task
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Current Draft
# Product Brief

<!-- Deliberate comprehensive council specification covering Product Brief, technical PRD, and standards audit in a single unified deliverable per council harness requirements. -->

## Executive Overview
The `/orgs/:orgId/events` audit log endpoint currently retrieves and returns every event ever recorded for an organization in a single unbounded array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). For large enterprise customers with extensive audit trails, returning unbounded payloads risks severe serialization latency, network transfer overhead, and gateway timeouts.

This initiative introduces standardized, cursor-based pagination to `listEvents`, adopting the limit bounds and opaque cursor mechanics established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)). Per **Chief Architect Ruling R1**, this evolution is strictly additive to preserve backward compatibility (Constitution Invariant 7):
- Calls providing `limit` or `cursor` query parameters receive the standardized `{ items, nextCursor }` envelope, bounding response payloads to at most `MAX_LIMIT` (200) records.
- Calls without `limit` or `cursor` continue to return an unbounded `Event[]` array (assembled by exhausting `listEvents` internally) until an explicit sunset date of **`2027-06-01T00:00:00Z`**.
- **Performance & Architectural Reality**: Because `listEvents` filters and sorts the in-memory event array on each invocation, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. The unpaginated route exhausts `listEvents` across page boundaries in memory, incurring an in-memory compute regression ($O((N^2/\text{size}) \log N)$ vs baseline $O(N \log N)$) and receiving **no timeout relief** until clients opt in by passing `limit` or `cursor`. For paginated requests, timeout relief remains a working hypothesis evaluated through bounded response payload serialization.

To preserve backward compatibility for tied timestamps on events created via `recordEvent` or bulk migrations via `importHistory` ([src/import.js:8-10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/import.js#L8-L10)), events are sorted primarily by `createdAt` DESC with a secondary tie-breaker executed by a unified comparison function `compareEventIds(a, b)` ([src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js)). This function accounts for both string value and length (preventing width inversion past 8 digits when IDs reach `evt_100000000`), strictly mirroring the stable insertion sort of baseline for all runtime-generated records. In parallel, `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) is hardened to inspect seeded events and initialize `nextEventId` as `Math.max(events.length, maxNumericSuffix) + 1`, eliminating duplicate ID collisions from `recordEvent` and preserving baseline behavior on mixed seeds and non-`evt_` seeds. Limit constants (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize`) are extracted into `src/pagination.js`, and an error factory `invalidCursorError()` is exported from `src/cursor.js` (Constitution Invariant 1). Cursor validation in `listEvents` requires a string `id` and finite numeric `createdAt` without restricting ID prefixes, ensuring seeded datasets with legacy non-`evt_` IDs walk cleanly. In parallel, `exportEventsCsv` ([src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13)) is refactored to walk `listEvents` across page boundaries to completion, guaranteeing 100% data fidelity on unique-ID datasets with finite numeric timestamps and baseline order parity for compliance audits.

## Problem Statement & Impact
1. **Unbounded Data Retrieval**: `listEvents` currently returns an unfiltered, unpaginated in-memory scan of all events for a given `orgId` ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). In large organizations, transferring tens of thousands of records in a single payload introduces severe serialization overhead and risks gateway timeouts.
2. **Ignored Query Parameters**: The route handler `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards the `query` argument, preventing clients from requesting bounded slices or navigating pages.
3. **API Contract Inconsistency**: `GET /orgs/:orgId/users` ([src/routes.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L7-L8)) supports cursor pagination returning `{ items, nextCursor }`, whereas `/events` returns a bare array, creating divergent consumer patterns across the API.
4. **Contract Evolution & Backward Compatibility Risk**: A naive change of the route return shape from `Event[]` to `{ items, nextCursor }` violates Constitution Invariant 7 (additive contracts). Existing consumers would break immediately upon deployment.
5. **No-Query Path Compute Regression**: Under R1, maintaining the legacy `Event[]` array response requires walking `listEvents` page-by-page. Because each page iteration filters and sorts remaining records in memory, compute overhead increases from $O(N \log N)$ to $O((N^2/\text{size}) \log N)$. Legacy clients receive no timeout relief until they migrate to query parameters.
6. **Internal Consumer Fragility**: `exportEventsCsv` in [src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13) directly invokes `listEvents` assuming an array return value. Updating `listEvents` without adapting `exportEventsCsv` would break compliance CSV export generation.
7. **Database ID Collisions & Silent Drop in Exhaustive Walks**: Baseline `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) initializes `nextEventId: events.length + 1` without inspecting seeded IDs. When seeded with pre-existing numeric `evt_` IDs, subsequent calls to `recordEvent` can generate duplicate IDs. When cursor pagination filters via strict inequality (`compareEventIds(e.id, parsed.id) > 0`), duplicate IDs are skipped, causing silent record omission during exhaustive page walks.
8. **ID Width Inversion Vulnerability**: Lexicographical string comparison reverses the sorting order of tied events once IDs cross 99,999,999 (`'evt_100000000' < 'evt_99999999'` evaluates to `true`), causing pagination drift and skipping records across page boundaries unless ID length is compared prior to character codes.
9. **Unchecked Timestamp Types on In-Memory Seeds**: Baseline `recordEvent` and `createDb` accept arbitrary types for `createdAt` (such as ISO strings, `Date` objects, or `undefined`). While baseline `listEvents` returns them as-is, cursor pagination requires finite numeric timestamps to construct monotonic, verifiable cursors. Without clear boundaries, exhaustive walks fail closed with status 400 when attempting to advance past page 1 on non-numeric seeds.

## Solution & Scope
### In Scope
- **Shared Pagination Module (`src/pagination.js`)**: Extract `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and pure function `clampPageSize(limit)` to serve as the single source of truth for pagination limits across `users` and `events` (Constitution Invariant 1). Re-export these from [src/users.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L5) to preserve its existing export contract.
- **Unified Cursor Error Factory (`src/cursor.js`)**: Export `invalidCursorError()` from `src/cursor.js` creating an `Error('invalid cursor')` with `status = 400`. Use it in `decodeCursor` and `listEvents` to eliminate duplicate error construction (Constitution Invariant 1).
- **Database Seed Monotonicity & Baseline Preservation (`src/db.js`)**: Harden `createDb` to inspect seeded `events` and initialize `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`, eliminating duplicate ID generation from `recordEvent` while preserving baseline behavior for empty, mixed, and non-`evt_` seeds.
- **Unified Event ID Comparator (`src/events.js`)**: Define `compareEventIds(a, b)` evaluating length first, then string codes (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`). Use it as the single authoritative comparator in both sorting and cursor successor evaluation, preventing ID width overflow inversion past 99,999,999.
- **`listEvents` Pagination Contract**: Refactor `listEvents(db, { orgId, limit, cursor })` in [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8) to return `{ items: Event[], nextCursor: string | null }`.
- **Fail-Closed Cursor Validation Without Prefix Restrictions**: Decode cursors via [src/cursor.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/cursor.js#L8-L16) and strictly validate that the payload is a non-null, non-array object, `typeof parsed.id === 'string'`, `typeof parsed.createdAt === 'number'`, and `Number.isFinite(parsed.createdAt)`. Foreign cursors from `listUsers` (which lack `createdAt`) or corrupted payloads fail closed via `invalidCursorError()` with `status: 400`. Valid cursors with arbitrary ID formats (e.g. `legacy_0001`) are accepted, allowing seeded legacy databases to walk cleanly.
- **Deterministic Reverse-Chronological Ordering with Parity Tie-Breaker**: Order events primarily by `createdAt` DESC with a secondary tie-breaker using `compareEventIds(a.id, b.id)`. For all events generated via `recordEvent` or `importHistory`, this guarantees exact baseline insertion order parity.
- **Additive Route Handler**: Update `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) to accept `query = {}` and match `routes.js:8` argument forwarding:
  - If `query.limit !== undefined || query.cursor !== undefined`: invoke `listEvents(db, { orgId, limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null })` and return `{ items, nextCursor }`.
  - If neither `query.limit` nor `query.cursor` is defined: return an `Event[]` array of all org events by exhausting `listEvents` with `limit: MAX_LIMIT` until `nextCursor === null` (Ruling R1).
- **Deprecation Constant & Versioning**: Export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` from `src/routes.js` with JSDoc `@deprecated`. Bump `package.json` to minor version `0.10.0` (Constitution Invariant 7).
- **Compliance Export Adapter**: Refactor `exportEventsCsv` in [src/export.js:10-13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L13) to page through `listEvents` using `limit: MAX_LIMIT` until exhaustion, assembling the complete historical CSV.
- **Automated Verification Suite**: Add exhaustive unit, edge-case, baseline order parity, seeded DB collision, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID pagination, non-numeric timestamp fail-closed boundary, width overflow, and multi-page exhaustion tests in [test/events.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/events.test.js), [test/export.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/export.test.js), and [test/users.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/users.test.js).

### Explicitly Out of Scope
- Migrating `db.events` in [src/db.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6) from in-memory arrays to an external relational or document database.
- Introducing external third-party dependencies into `package.json`.
- Restructuring the repository directory hierarchy into vertical slices (`src/features/`).
- Adding external HTTP servers, daemon runners, logging libraries, or Prometheus telemetry agents.
- Implementing event filtering (e.g. by `type` or date range) or search capabilities.
- Guaranteeing pagination completeness, exhaustive walk completion, or insertion order parity for arbitrarily pre-seeded event arrays that possess pre-existing duplicate `(createdAt, id)` tuples, non-monotonic IDs with tied timestamps, or non-finite / non-numeric `createdAt` values (e.g. ISO strings, `Date` objects, `undefined`, `NaN`, `Infinity`). On datasets containing non-finite numeric timestamps, cursor decoding fails closed with `status: 400` upon advancing past page 1 rather than silently returning shortened or corrupt arrays.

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
  - `exportEventsCsv` integrity: 0% data omission across pagination boundaries; 100% ordering parity with baseline for all events generated via `recordEvent` or `importHistory` on datasets with unique event IDs and finite numeric timestamps. (Arbitrarily ordered seeded arrays with tied timestamps, pre-existing duplicate IDs, or non-finite numeric timestamps are explicitly outside this guarantee).
  - Backward compatibility: 100% pass rate for legacy no-query calls on datasets with unique event IDs and finite numeric timestamps, maintaining identical baseline element ordering for runtime-recorded events. Calls on seeded datasets containing non-finite numeric timestamps throw status 400 upon advancing past page 1, preserving Invariant 4 by refusing to silently return partial data.
  - Non-numeric timestamp boundary safety: 100% fail-closed rate (HTTP 400 `invalid cursor`) for paginated walks on seeded datasets containing non-finite numeric timestamps, preventing silent truncation.
  - Database collision safety: 0 duplicate IDs issued by `recordEvent` when initializing `db` with pre-seeded events. 100% record retention during page walks on datasets with unique event IDs and finite numeric timestamps.
  - Seeded legacy ID support: 100% success rate walking seeded events with non-`evt_` IDs.
  - ID width scalability: 100% ordering consistency across ID boundary transitions up to and exceeding `evt_100000000`.
  - Regression gates: 100% pass rate on `npm test` with zero flaky tests.

## Risks & Mitigations
- **Risk 1: Breaking API Changes for Legacy Consumers (Constitution Invariant 7)**:
  - *Mitigation*: Adopted Chief Architect Ruling R1. When called without `limit` or `cursor`, `GET /orgs/:orgId/events` returns `Event[]`, exhausting `listEvents` internally. A sunset date of `2027-06-01T00:00:00Z` is established.
- **Risk 2: Bypassing Validation on Malformed Cursors (Constitution Invariant 2)**:
  - *Mitigation*: Strict type and property checks wrap decoded cursor objects in `listEvents`. Malformed cursors (`bnVsbA`, `e30`, `MQ`, `{ id }`-only cursors from `listUsers`, or cursors with non-finite/non-numeric `createdAt`) immediately throw via `invalidCursorError()` with `status: 400`, failing closed safely.
- **Risk 3: Timestamp Collision Drift & Baseline Ordering Disruption (Constitution Invariant 7)**:
  - *Mitigation*: Enforce deterministic composite ordering using `compareEventIds(a, b)` as tie-breaker (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`). This ensures that tied events generated by `recordEvent` or `importHistory` retain their exact insertion order across all ID ranges (including $\ge 100,000,000$). Arbitrarily ordered seeded arrays with tied timestamps are outside this guarantee.
- **Risk 4: In-Memory Iteration Compute Overhead on Unpaginated Path**:
  - *Mitigation*: The legacy no-query walk incurs $O((N^2/\text{size}) \log N)$ compute. For 100k events in memory, the walk requires ~620–960 ms vs ~2 ms for baseline single scan. Legacy clients receive no timeout relief until they migrate to query parameters. The sunset date (`2027-06-01T00:00:00Z`) establishes the hard boundary for phasing out this path.
- **Risk 5: Seeded Database ID Collisions & Silent Walk Truncation (Constitution Invariants 4, 7)**:
  - *Mitigation*: `createDb` in `src/db.js` scans seeded events for numeric suffixes on `evt_` IDs, setting `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`. This prevents `recordEvent` from issuing colliding IDs that would cause cursor walks to drop records, while preserving baseline `nextEventId` for empty, mixed, and non-`evt_` seeds. For pre-existing duplicate IDs in seed data, cursor pagination cannot advance past duplicate `(createdAt, id)` tuples; datasets must have unique IDs for 100% walk retention.
- **Risk 6: Seeded Events with Non-Numeric Timestamps Causing Cursor Walk Rejection**:
  - *Mitigation*: Baseline `recordEvent` and `createDb` do not enforce type constraints on `createdAt`. When `listEvents` emits a cursor using a non-numeric or non-finite `createdAt` (e.g. ISO string, `Date` object, `undefined`), the subsequent page request fails closed via `invalidCursorError()` with `status: 400`. We limit R1 parity, FR-11 criterion 3, FR-9, and the Zero Data Omission NFR to events whose `createdAt` is a finite number, placing non-numeric/non-finite timestamps explicitly Out of Scope. A boundary test verifies that a no-query call on a seeded dataset with non-numeric `createdAt` throws `status: 400` instead of silently returning shortened data (Constitution Invariants 2 and 4).

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Ruling R1 (Binding)**:
  - With neither `limit` nor `cursor`, `GET /orgs/:orgId/events` MUST return a JSON array of every event for that org, built by exhausting `listEvents` until `nextCursor === null`.
  - With `limit` or `cursor` present, it MUST return `{ items, nextCursor }` using `listUsers` limits (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, clamped via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`).
  - `listEvents` MUST return that envelope.
  - `exportEventsCsv` MUST walk it to completion.
  - The PRD MUST name an ISO-8601 sunset date (`2027-06-01T00:00:00Z`) and state that the no-query path stays unbounded until then.
  - Tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope.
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

- **FR-5: Deterministic Composite Ordering and Parity Tie-Breaking (`src/events.js`)**
  - `src/events.js` MUST define a helper function `compareEventIds(a, b)`:
    `function compareEventIds(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); }`
  - Events MUST be sorted primarily in descending order by `createdAt` (newest first).
  - When `createdAt` values are identical, events MUST be sub-sorted using `compareEventIds(a.id, b.id)`. For all events generated by `recordEvent` or `importHistory`, this strictly preserves baseline insertion order without reversal when IDs exceed 8 digits (`evt_100000000`). Pre-seeded arrays with non-monotonic IDs and tied timestamps are explicitly outside this guarantee.
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_00000001` and `evt_00000002`, *When* retrieved, *Then* `evt_00000001` MUST precede `evt_00000002`.
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_99999999` and `evt_100000000`, *When* retrieved, *Then* `evt_99999999` MUST precede `evt_100000000`.

- **FR-6: Fail-Closed Cursor Validation and Filtering (`src/events.js`)**
  - When `cursor` is provided (truthy), `listEvents` MUST decode it using `decodeCursor(cursor)`.
  - `listEvents` MUST validate that the decoded result `parsed` is a non-null, non-array object, `typeof parsed.id === 'string'`, `typeof parsed.createdAt === 'number'`, and `Number.isFinite(parsed.createdAt)`. It MUST NOT require `parsed.id` to match any specific prefix, allowing valid cursors from seeded legacy databases to walk cleanly.
  - If validation fails, `listEvents` MUST throw `invalidCursorError()`.
  - An event `e` strictly succeeds the cursor position if and only if:
    `e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && compareEventIds(e.id, parsed.id) > 0)`.
  - Both the sort comparator and the cursor successor filter MUST rely on the identical `compareEventIds` function (Constitution Invariant 1).
  - When `rows.length > size`, `nextCursor` MUST be generated via `encodeCursor({ id, createdAt })` using the last element of the returned `items`. If `rows.length <= size`, `nextCursor` MUST be `null`.
  - *Given* a malformed cursor (`'invalid!cursor'`, `'bnVsbA'`, `'e30'`, `'MQ'`, an `{ id }`-only cursor such as from `listUsers`, or a cursor with non-numeric/non-finite `createdAt`), *When* passed to `listEvents`, *Then* an `Error('invalid cursor')` with `status: 400` MUST be thrown.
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
  - For all events created via `recordEvent` or `importHistory` (and seeded datasets with unique IDs and finite numeric `createdAt` timestamps), 100% baseline ordering parity and complete record accumulation MUST be preserved.
  - If seeded events contain non-finite numeric `createdAt` values, the walk MUST throw `invalidCursorError()` with `status = 400` upon cursor evaluation rather than silently emitting incomplete CSV output (Constitution Invariants 2 and 4).
  - *Given* an organization with 205 events (having unique IDs and finite numeric timestamps), *When* `exportEventsCsv` is executed, *Then* the resulting CSV string MUST contain all 205 event rows plus the header row.

- **FR-10: Strict Multi-Tenant Isolation**
  - `listEvents` MUST filter exclusively on `e.orgId === orgId`.
  - *Given* events belonging to `org_1` and `org_2`, *When* querying for `org_1`, *Then* zero events belonging to `org_2` SHALL appear in any result page or cursor iteration.

- **FR-11: Seeded Database ID Monotonicity and Collision Prevention (`src/db.js`)**
  - `createDb({ users = [], events = [] } = {})` in `src/db.js` MUST scan seeded `events` to detect the maximum numeric suffix among all events having IDs formatted as `evt_<digits>` (e.g. via regex `/^evt_(\d+)$/`).
  - `nextEventId` MUST be initialized to `Math.max(events.length, maxNumericSuffix) + 1` (where `maxNumericSuffix` defaults to 0 if no matching seeded `evt_` IDs exist).
  - *Given* `createDb` seeded with `{ events: [{ id: 'evt_00000002', orgId: 'org_1', createdAt: 5000 }] }`, *When* `recordEvent` is called, *Then* the new event MUST receive `id: 'evt_00000003'` (not `'evt_00000002'`).
  - *Given* `createDb` seeded with mixed IDs `{ events: [{ id: 'a' }, { id: 'b' }, { id: 'evt_00000001' }] }`, *When* evaluated, *Then* `nextEventId` MUST equal `4` (`Math.max(3, 1) + 1`), strictly preserving baseline behavior.
  - *Given* `createDb` seeded with non-`evt_` IDs `{ events: [{ id: 'legacy_1' }, { id: 'legacy_2' }] }`, *When* evaluated, *Then* `nextEventId` MUST equal `3` (`Math.max(2, 0) + 1`), strictly verifying that `maxNumericSuffix` defaults to 0.
  - *Given* a database initialized with seeded events possessing unique IDs and finite numeric `createdAt` timestamps via `createDb({ events })` (or events created via `recordEvent`/`importHistory`), *When* `routes['GET /orgs/:orgId/events'](db, { orgId })` is called without query parameters, *Then* the length of the returned array MUST strictly equal the count of events matching `e.orgId === orgId` in `db.events`.
  - *Given* `createDb` seeded with events possessing non-numeric `createdAt` values (e.g. ISO strings) exceeding `MAX_LIMIT` (e.g. 205 events), *When* `routes['GET /orgs/:orgId/events'](db, { orgId })` is called without query parameters, *Then* it MUST throw an `Error('invalid cursor')` with `status === 400` upon advancing past page 1 and MUST NOT return a shortened array (Constitution Invariant 4).

## Non-Functional Requirements
- **Performance Budget & Computational Complexity**:
  - Response Envelope Bound: Every paginated response body is strictly bounded to at most `MAX_LIMIT` (200) records.
  - Computational Complexity & Working Memory:
    - Paginated calls: Each page call filters into a new array of matching org rows ($O(N)$ working memory) and sorts them in $O(N \log N)$ compute.
    - Exhaustive walk (no-query route and `exportEventsCsv`): Walking $P = \lceil N/\text{size} \rceil$ pages in memory incurs $\sum_{k=0}^{P-1} O((N - k \cdot \text{size}) \log(N - k \cdot \text{size})) \approx O\left(\frac{N^2}{\text{size}} \log N\right)$ operations, compared to the baseline single scan of $O(N \log N)$ ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)).
  - Empirical Benchmark Measurements (Machine-Specific, Non-Gating):
    - *Walk Benchmark Command*:
      `node -e 'const { createDb } = require("./src/db"); const { recordEvent } = require("./src/events"); const { encodeCursor, decodeCursor } = require("./src/cursor"); function compareEventIds(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); } function listEventsMock(db, { orgId, limit = 50, cursor = null } = {}) { const size = Math.min(Math.max(1, limit | 0), 200); let parsed = null; if (cursor) { parsed = decodeCursor(cursor); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof parsed.id !== "string" || typeof parsed.createdAt !== "number" || !Number.isFinite(parsed.createdAt)) throw new Error("invalid cursor"); } const rows = db.events.filter(e => e.orgId === orgId && (parsed === null || (e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && compareEventIds(e.id, parsed.id) > 0)))).sort((a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : compareEventIds(a.id, b.id)); const items = rows.slice(0, size); const nextCursor = rows.length > size ? encodeCursor({ id: items[items.length - 1].id, createdAt: items[items.length - 1].createdAt }) : null; return { items, nextCursor }; } function walkAll(db, orgId) { const all = []; let cur = null; do { const page = listEventsMock(db, { orgId, limit: 200, cursor: cur }); all.push(...page.items); cur = page.nextCursor; } while (cur); return all; } for (const N of [10000, 100000]) { const db = createDb(); for (let i = 0; i < N; i++) recordEvent(db, { orgId: "org_1", type: "t", actorId: "u", createdAt: i }); const t0 = performance.now(); walkAll(db, "org_1"); const t1 = performance.now(); console.log(\`N=\${N}: \${(t1 - t0).toFixed(2)}ms\`); }'`
      - Walk Results: $N = 10,000$: ~7.5–7.9 ms walk vs ~0.26–0.46 ms baseline (~15–30× compute increase). $N = 100,000$: ~620–660 ms (distinct timestamps) and ~959 ms (tied timestamps) walk vs ~1.9–2.0 ms baseline (~300–500× compute increase).
    - *First-Page vs Baseline Benchmark Command (Testing Timeout Relief Hypothesis)*:
      `node -e 'const { createDb } = require("./src/db"); const { recordEvent } = require("./src/events"); const { encodeCursor, decodeCursor } = require("./src/cursor"); function compareEventIds(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); } function listEventsMock(db, { orgId, limit = 50, cursor = null } = {}) { const size = Math.min(Math.max(1, limit | 0), 200); let parsed = null; if (cursor) { parsed = decodeCursor(cursor); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof parsed.id !== "string" || typeof parsed.createdAt !== "number" || !Number.isFinite(parsed.createdAt)) throw new Error("invalid cursor"); } const rows = db.events.filter(e => e.orgId === orgId && (parsed === null || (e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && compareEventIds(e.id, parsed.id) > 0)))).sort((a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : compareEventIds(a.id, b.id)); const items = rows.slice(0, size); const nextCursor = rows.length > size ? encodeCursor({ id: items[items.length - 1].id, createdAt: items[items.length - 1].createdAt }) : null; return { items, nextCursor }; } for (const N of [10000, 100000]) { const db = createDb(); for (let i = 0; i < N; i++) recordEvent(db, { orgId: "org_1", type: "t", actorId: "u", createdAt: i }); const t0 = performance.now(); const b = db.events.filter(e => e.orgId === "org_1").sort((a, b) => b.createdAt - a.createdAt); const bJ = JSON.stringify(b); const t1 = performance.now(); const t2 = performance.now(); const p = listEventsMock(db, { orgId: "org_1", limit: 50 }); const pJ = JSON.stringify(p); const t3 = performance.now(); console.log(\`N=\${N}: Baseline+stringify=\${(t1 - t0).toFixed(2)}ms (\${bJ.length} bytes), FirstPage+stringify=\${(t3 - t2).toFixed(2)}ms (\${pJ.length} bytes)\`); }'`
      - First-Page Results ($N = 100,000$): Baseline + `JSON.stringify`: ~12.07 ms (payload: 8,088,891 bytes ~ 8.1 MB). First page (`limit: 50`) + `JSON.stringify`: ~2.19 ms (payload: 4,129 bytes ~ 4.1 KB).
  - Operational Interpretation: Bounding the response body to $\le 200$ records achieves an ~2,000× serialization reduction for 100k events. However, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. Timeout relief is an unverified hypothesis (see `## Unverified Claims`). Legacy no-query callers receive **no timeout relief** and incur higher latency until opting in to query parameters.
- **Reliability & Availability**:
  - Fail-Closed Safety: Malformed cursors or query inputs throw structured errors with `status = 400`, preventing corrupt state or unhandled exceptions.
  - Telemetry Accuracy: `nextCursor` accurately reflects whether additional records exist (`rows.length > size`), matching true storage state (Constitution Invariant 4).
  - Zero Data Omission: For all datasets with unique event IDs and finite numeric `createdAt` timestamps, seeded database ID collision hardening in `createDb` guarantees 100% record retention during pagination walks. (Seeded databases with pre-existing duplicate `(createdAt, id)` tuples, non-monotonic IDs with tied timestamps, or non-finite/non-numeric `createdAt` values are explicitly outside this guarantee; on non-numeric `createdAt` datasets, cursor walks fail closed with status 400 upon advancing past page 1 rather than silently omitting records).
- **Security & Input Validation**:
  - Trust Boundary Enforcement: Query parameters and cursor payloads are treated as untrusted data (Constitution Invariant 9).
  - Cursor Tampering: Base64url JSON cursors are parsed inside try/catch blocks and validated against strict schema rules before evaluation via `invalidCursorError()`.
- **Data Privacy & Governance**:
  - Multi-Tenant Boundary: Absolute isolation by `orgId`.
  - Audit Export Integrity: Complete historical export preservation guarantees zero data omission and zero reordering across page boundaries on unique-ID datasets with finite numeric timestamps for compliance exports.
- **Accessibility & Internationalization**:
  - Accessibility: `N/A: Headless backend REST API; no graphical or HTML presentation layer.`
  - Internationalization: `N/A: Internal timestamps are Unix epochs; cursors are base64url strings; error taxonomy is fixed.`
- **Cost Envelope**:
  - Zero infrastructure cost impact. Reuses existing Node.js execution runtime.

## Invariants & Architecture Compliance
- **Constitution Invariant 1 (Single Source of Truth)**:
  - `src/pagination.js` is the sole source of truth for limit constants and clamping logic.
  - `src/cursor.js` is the sole source of truth for cursor encoding, decoding, and the `invalidCursorError()` factory.
  - `compareEventIds(a, b)` in `src/events.js` is the sole source of truth for event ID comparison across both sorting and cursor successor predicates.
  - `listEvents` in `src/events.js` is the sole source of truth for event filtering, sorting, and pagination. `exportEventsCsv` and `routes.js` consume `listEvents` directly without replicating query logic.
- **Constitution Invariant 2 (Guards Wrap Outcomes, Not Entry Points)**:
  - Cursor validation, limit clamping, and ID comparison wrap `listEvents` directly. Even if internal callers invoke `listEvents` without passing through `routes.js`, invariants are enforced. Invalid states fail closed with status 400 via `invalidCursorError()`.
- **Constitution Invariant 3 (Structural Solutions Over Symptom Patching)**:
  - Solves the underlying scalability problem with composite cursor pagination (`createdAt` DESC, `id` ASC via `compareEventIds`) and fixes ID collision at the source in `createDb`, rather than patching individual payload sizes or arbitrary timeouts.
- **Constitution Invariant 4 (Verifiable & Observable Telemetry)**:
  - `nextCursor` emission strictly matches underlying data availability. Exhaustive walks cannot silently drop records due to duplicate IDs from `recordEvent`. On datasets with non-numeric timestamps, walks fail closed with status 400 rather than silently truncating or returning partial data. No simulated success or false pagination state.
- **Constitution Invariant 5 (Fixed Means Tested)**:
  - Automated reproduction tests demonstrate red failures on baseline and pass cleanly post-implementation.
- **Constitution Invariant 6 (Secrets Live in the Secret Store)**:
  - `N/A: Repository contains zero secrets, tokens, or credential stores.`
- **Constitution Invariant 7 (Contracts Are Versioned and Backward Compatible)**:
  - Preserves the existing `Event[]` route return shape when called without query parameters, establishing an exported constant `EVENTS_UNPAGINATED_SUNSET` and ISO-8601 sunset date (`2027-06-01T00:00:00Z`).
  - Preserves baseline insertion order for tied timestamps created via `recordEvent`/`importHistory` by using `compareEventIds` tie-breaking. Preserves baseline `nextEventId` for mixed seeds and non-`evt_` seeds via `Math.max(events.length, maxNumericSuffix) + 1`. Bumps `package.json` to minor version `0.10.0`.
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
  - Pure functional core: `clampPageSize`, `encodeCursor`, `invalidCursorError`, `compareEventIds`, CSV string transformations.
  - Imperative shell: Route handlers in `src/routes.js` and iteration loops in `src/export.js`.
- **02 Coding Practices §3 & §6 (File-Size Limits & Co-Location)**:
  - All source and test files remain strictly below 250 lines:
    - `src/pagination.js`: ~15 lines (limit $\le 250$).
    - `src/cursor.js`: ~25 lines (limit $\le 250$).
    - `src/db.js`: ~25 lines (limit $\le 250$).
    - `src/events.js`: ~60 lines (limit $\le 250$).
    - `src/routes.js`: ~35 lines (limit $\le 250$).
    - `src/export.js`: ~25 lines (limit $\le 250$).
    - `test/events.test.js`: ~240 lines (limit $\le 250$; if additional boundary tests approach 250 during implementation, extracting `test/db.test.js` or `test/events-routes.test.js` is explicitly supported per S-02 §3 and §6).
    - `test/export.test.js`: ~45 lines (limit $\le 250$).
    - `test/users.test.js`: ~35 lines (limit $\le 250$).
- **02 Coding Practices §4 (Naming Conventions)**:
  - Functions: camelCase (`listEvents`, `clampPageSize`, `invalidCursorError`, `compareEventIds`, `exportEventsCsv`).
  - Constants: UPPER_SNAKE_CASE (`DEFAULT_LIMIT`, `MAX_LIMIT`, `EVENTS_UNPAGINATED_SUNSET`, `COLUMNS`).
- **02 Coding Practices §5 (Error Handling)**:
  - Errors thrown at system boundaries with typed properties (`err.status = 400`, `err.message = 'invalid cursor'`) via `invalidCursorError()`.
- **02 Coding Practices §6 (Testing Expectations)**:
  - Co-located unit and integration tests under `test/` verifying functional logic, error boundaries, baseline order parity, ID width scalability, seeded ID collision prevention, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID walks, non-numeric timestamp fail-closed boundaries, and multi-page exhaustion.
- **03 Documentation §1 & §5 (No God Docs & Inline Comments)**:
  - Inline code comments document the "why" of composite sorting (`createdAt` DESC, `compareEventIds`), the R1 backward-compatibility route branch, seeded database ID max-suffix calculation, and the deprecation sunset constant.

## Standards & Compliance (12-Point Checklist)
- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Council Lead authors specification; Chief Engineer verifies and executes; Chief Architect audits; Operator approves. Small, atomic commit with instant rollback capability.
- ★ **2. Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**: Strict boundary validation for `limit` and `cursor`. Base64url JSON deserialization wrapped in fail-closed error handling with status 400 via `invalidCursorError()`.
- ★ **3. Software Supply Chain (SLSA, SBOM, Sigstore)**: Zero new external packages. Built entirely with Node.js standard built-ins (`Buffer`, `node:test`, `node:assert/strict`). Minor version bump to `0.10.0` in `package.json`.
- ★ **4. Testing & Release Engineering (Test Pyramid, ISO/IEC 25010)**: Red-first regression tests, deterministic test suites without sleeps or wall-clock dependencies, golden-order regression tests, seeded DB collision tests, mixed-seed tests, non-`evt_` seed tests, non-`evt_` ID tests, non-numeric timestamp boundary tests, width overflow tests, 100% pass gate on `npm test`.
- ★ **5. Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**: Multi-tenant data isolation enforced by `orgId`. Full audit export integrity maintained for compliance reviews on unique-ID datasets with finite numeric timestamps.
- ★ **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: All requirements use MUST/SHALL, given/when/then acceptance criteria, and cite exact baseline files.
- **7. Reliability & Operability (Google SRE, OpenTelemetry)**: Response payload bounded to $\le 200$ records; invalid inputs throw status 400; working memory is $O(N)$ and compute is $O(N \log N)$. Exhaustive walks guaranteed 0% record omission on unique-ID datasets with finite numeric timestamps via monotonic ID collision prevention; non-numeric timestamp walks fail closed with status 400 without partial return.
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
    - Base64url encoding `{ id: 'evt_1', createdAt: 'abc' }` (non-numeric `createdAt`)
    - Base64url encoding `{ id: 'evt_1', createdAt: NaN }` or `{ id: 'evt_1', createdAt: Infinity }` (non-finite `createdAt`)
- `test('pages cleanly through seeded events with non-evt IDs')`:
  - Seed 205 events with IDs `legacy_0000`..`legacy_0204` with timestamps 1000..1204 for `org_1`.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query: assert returns exactly 205 items.
  - Call `exportEventsCsv(db, 'org_1')`: assert returns CSV containing header plus exactly 205 rows.
- `test('no-query route throws 400 on seeded events with non-numeric createdAt without returning partial data')`:
  - Seed `db = createDb({ events: Array.from({ length: 205 }, (_, i) => ({ id: \`evt_\${String(i + 1).padStart(8, '0')}\`, orgId: 'org_1', type: 'login', actorId: 'u1', createdAt: '2026-11-17T00:00:00Z' })) })`.
  - Assert calling `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` throws an `Error` with `err.status === 400` and `err.message === 'invalid cursor'`.
  - Assert that no shortened array or partial result is returned (failing closed safely per Invariant 2 and Invariant 4).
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
- `test('no-query route preserves count on db seeded with unique createDb events')`:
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
| **FR-5** | Newest-first sorting, `compareEventIds`, and width overflow safety | `test/events.test.js` -> `handles identical timestamps deterministically with compareEventIds`, `handles id width overflow beyond 8 digits without reversing order`, & `preserves baseline golden order for tied events created via importHistory` |
| **FR-6** | Fail-closed cursor validation (non-null object, string id, finite createdAt) | `test/events.test.js` -> `fails closed on malformed cursors with status 400`, `pages cleanly through seeded events with non-evt IDs`, & `handles id width overflow beyond 8 digits without reversing order` |
| **FR-7** | Additive route handler with deterministic boundary pair seeding | `test/events.test.js` -> `routes forward query and round-trips cursor` & `routes return full array when query omitted with page-boundary ties` |
| **FR-8** | Sunset constant export (`EVENTS_UNPAGINATED_SUNSET`) and SemVer bump | `test/events.test.js` -> `exports valid unpaginated route sunset date constant` & `package.json` |
| **FR-9** | Exhaustive multi-page CSV export (>200 events) | `test/export.test.js` -> `exports the audit trail as CSV across page boundaries`, `test/events.test.js` -> `pages cleanly through seeded events with non-evt IDs`, `preserves baseline golden order for tied events created via importHistory`, & `no-query route throws 400 on seeded events with non-numeric createdAt without returning partial data` |
| **FR-10** | Multi-tenant organization isolation | `test/events.test.js` -> `isolates events by organization` & `routes return full array when query omitted with page-boundary ties` |
| **FR-11** | Seeded database ID monotonicity, mixed/legacy seed preservation, and collision prevention | `test/events.test.js` -> `createDb determines nextEventId from largest seeded numeric id suffix and preserves length for mixed seeds and non-evt seeds` (verifying `evt_00000002` → `evt_00000003`, mixed → 4, and `legacy_1`/`legacy_2` → 3), `no-query route preserves count on db seeded with unique createDb events`, & `no-query route throws 400 on seeded events with non-numeric createdAt without returning partial data` |

## Observability & Operability
- **Error Propagation**: Boundary errors throw typed `Error` objects with `err.status = 400` and `err.message = 'invalid cursor'` instantiated via `invalidCursorError()`.
- **Deprecation Signaling**: Route handlers return only JSON body payloads directly ([src/routes.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L5)). In-band HTTP headers (`Sunset`, `Deprecation`) cannot be emitted by this library layer. The exported constant `EVENTS_UNPAGINATED_SUNSET` and release communications serve as the programmatic deprecation notice.
- **Infrastructure Scope**: Centralized logging daemons, Prometheus metrics scrapers, and alerting infrastructure are `N/A: Out of scope for this repository.`
- **Operational Guidance / Troubleshooting**:
  - *Symptom: Client reports `Error: invalid cursor` with status 400*: Verify client is not modifying, constructing, or tampering with the opaque base64url string. Ensure client is not passing a cursor obtained from `/users` into `/events` (which lacks `createdAt`). Ensure seeded datasets have finite numeric `createdAt` timestamps.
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
| `src/cursor.js:3` | "Opaque page cursors: base64url JSON, so clients can't build or edit them." | Unverified security claim. Base64url JSON can be forged by clients. | Verify that `listEvents` enforces schema validation and fails closed with status 400. Verified in `test/events.test.js`. |
| `src/routes.js:5` | Handler returns body; external adapter maps `err.status = 400` to HTTP 400. | Unverified external HTTP server behavior. This repository contains no HTTP server. | Assert that route handlers throw `Error` with `err.status === 400`. Verified in `test/events.test.js`. |
| `src/export.js:7-8` | "SOC 2 auditors ask for it every year. It has to contain every event the org has." | Unverified regulatory compliance claim. If ID collisions occurred on seeded databases, exhaustive walks silently dropped records. On non-numeric timestamps, walks fail closed. | FR-11 hardens `createDb` to eliminate ID collisions from `recordEvent`; completeness for unique seeded IDs with finite numeric timestamps verified via `no-query route preserves count on db seeded with unique createDb events`, `pages cleanly through seeded events with non-evt IDs`, and `test/export.test.js`. Fail-closed safety for non-numeric timestamps verified via `no-query route throws 400 on seeded events with non-numeric createdAt without returning partial data`. |

---

# Executive Summary

## Strategic Context & Root Cause
The audit log endpoint (`GET /orgs/:orgId/events`) retrieves an organization's entire historical audit trail in an unbounded in-memory array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)), while the route handler in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards query parameters. For enterprise organizations with extensive audit histories, returning unbounded arrays threatens system responsiveness and creates payload serialization bottlenecks.

Furthermore, council deliberation revealed that baseline `createDb` ([src/db.js:4-6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L6)) generates colliding IDs when seeded with existing events, causing cursor pagination walks to silently drop audit records, and that lexicographical string comparison inverts ordering once event IDs exceed 8 digits (`evt_100000000`). In subsequent deliberation rounds, the Chief Engineer proved that seeded databases with non-`evt_` IDs require prefix-free validation, mixed seeds require `Math.max(events.length, maxNumericSuffix) + 1` to preserve baseline behavior, and non-numeric `createdAt` timestamps cause cursor walks to fail closed with status 400 rather than completing.

## The Solution
This revised specification aligns `listEvents` with the pagination pattern established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)), fully adopting **Chief Architect Ruling R1** and resolving all Chief Engineer objections with empirical code evidence:
1. **Additive Contract Evolution (Constitution Invariant 7)**:
   - Calls to `GET /orgs/:orgId/events` with `limit` or `cursor` query parameters return the standardized `{ items, nextCursor }` envelope, strictly bounding response payloads to $\le 200$ records.
   - Calls without query parameters continue to return the full unpaginated `Event[]` array (assembled by exhausting `listEvents` internally).
   - **Performance Reality**: Exhausting pages in memory incurs $O((N^2/\text{size}) \log N)$ compute. Legacy no-query callers receive no timeout relief until they opt in by supplying `limit` or `cursor`. For paginated requests, working memory remains $O(N)$ and compute remains $O(N \log N)$; timeout relief is treated as a working hypothesis evaluated by reducing serialized JSON payloads (an ~2,000× payload reduction at $N = 100,000$).
   - An explicit sunset date of **`2027-06-01T00:00:00Z`** is established and exported via `EVENTS_UNPAGINATED_SUNSET` in `src/routes.js`. `package.json` is bumped to minor version `0.10.0`.
2. **Shared Pagination Infrastructure (Constitution Invariant 1)**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize(limit)` are extracted into a shared module `src/pagination.js`.
   - `src/users.js` re-exports these constants and uses `clampPageSize`, preserving its public contract and test stability.
3. **Database Seed Monotonicity & Baseline Preservation (Constitution Invariants 4 & 7, FR-11)**:
   - `createDb` in `src/db.js` inspects seeded events and calculates `nextEventId = Math.max(events.length, maxNumericSuffix) + 1`. This eliminates duplicate ID issuance by `recordEvent` while strictly preserving baseline `nextEventId` for empty, mixed, and non-`evt_` seeds (explicitly tested with `[{ id: 'legacy_1' }, { id: 'legacy_2' }]` yielding 3). For all datasets with unique event IDs and finite numeric timestamps, 100% record retention is guaranteed.
4. **Unified Event ID Comparison & Overflow Protection (Constitution Invariants 1 & 7)**:
   - A single comparison function `compareEventIds(a, b)` (`a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)`) is defined in `src/events.js`.
   - Serving as the single source of truth for both the sorting comparator and cursor successor filtering, it preserves baseline insertion order for all runtime records and prevents tie-breaking inversion when IDs scale beyond 8 digits (`evt_100000000`).
5. **Unified Cursor Error Factory & Fail-Closed Validation (Constitution Invariants 1, 2, & 4)**:
   - `invalidCursorError()` is exported from `src/cursor.js`, creating an `Error('invalid cursor')` with `status = 400`.
   - Used identically in `decodeCursor` and `listEvents` to eliminate duplicate error construction.
   - Decoded cursors are strictly validated in `listEvents` (must be a non-null object with string `id` and finite numeric `createdAt`). Corrupted base64, null literals (`'bnVsbA'`), empty objects (`'e30'`), primitive numbers (`'MQ'`), and `{ id }`-only cursors from `listUsers` immediately throw with `status: 400`. Non-`evt_` IDs from seeded legacy databases are accepted.
   - Non-numeric / non-finite timestamps (ISO strings, Date objects, undefined) are explicitly placed Out of Scope for walk completion guarantees; walks on such seeds fail closed with status 400 upon advancing past page 1 rather than silently omitting records or returning partial arrays.
6. **Route Argument Forwarding Parity with `listUsers`**:
   - `src/routes.js` accepts `(db, { orgId }, query = {})` and forwards arguments using `query.limit ? Number(query.limit) : undefined`, ensuring identical defaulting behavior (e.g. `{ limit: '' }` defaults to 50 items on orgs with $\ge 51$ events).
7. **Complete Compliance CSV Export**:
   - `exportEventsCsv` in [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js) walks `listEvents` with `limit: MAX_LIMIT` across all pages until completion, guaranteeing 100% data fidelity on unique-ID datasets with finite numeric timestamps and baseline order parity for compliance audits.

## Architectural Integrity & Safety Guarantees
- **Strict Invariant Compliance**: Directly honors all 9 Constitution Invariants and Project Engineering Standards (00 Manifest and 02 Coding Practices).
- **Zero New Dependencies**: Implemented purely using Node.js built-in runtime modules.
- **Red-First Automated Verification**: Comprehensive reproduction, unit, edge-case, baseline golden-order parity, seeded DB collision, mixed-seed fallback, non-`evt_` seed fallback, non-`evt_` ID walks, non-numeric timestamp fail-closed boundary, width overflow, and multi-page regression tests in `test/events.test.js`, `test/users.test.js`, and `test/export.test.js`.
- **Immediate Reversibility**: Stateless application change with zero database migrations; instant rollback via `git revert`.

## Council Deliberation & Sign-Off Status
- **Council Lead (Principal PM & Staff Systems Co-Pilot)**: Deliberation Round 7 revisions completed; all 2 Chief Engineer Round 6 objections adopted in full with verified codebase evidence.
- **Chief Engineer (Claude Code)**: Issued `VERDICT: SHIP WITH CHANGES` with 2 open objections in Round 6; Draft v7 resolves both objections in full with empirical code evidence.
- **Chief Architect (Grok)**: Binding Ruling R1 incorporated into the specification.

The specification is undergoing final Council sign-off; per the Project Constitution and Council protocol, it will be presented to the human Operator only after all three seats (Council Lead, Chief Engineer, Chief Architect) have signed off with zero open objections or concerns.


## Council Lead's Rationale
# Response to Objections

### Objection 1: Non-Numeric / Non-Finite `createdAt` Timestamps on Exhaustive Walks
- **Chief Engineer's Finding**: Baseline `recordEvent` ([src/events.js:10-11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L10-L11)) and `createDb` ([src/db.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L5)) store `createdAt` as passed by the caller without type validation, while baseline `listEvents` ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)) returns all matching rows regardless of type. If a seeded event or custom write has a non-finite or non-numeric `createdAt` (e.g., ISO string, `Date` object, `undefined`, `NaN`, `Infinity`), the first page succeeds and serializes that value into `nextCursor`. On the subsequent page, FR-6 fail-closed cursor validation rejects the decoded cursor, causing the exhaustive walk on the no-query route or `exportEventsCsv` to throw `Error('invalid cursor')` with `status: 400`. This directly contradicted FR-11 criterion 3 which promised that for all seeded events with unique IDs, the no-query array length strictly equals the org's event count.
- **Council Lead Verdict & Action**: **Adopt Option (a) in full.**
  1. **Scope Boundary**: In Part A "Explicitly Out of Scope", Part A "Success Metrics" (guardrails), Part A "Risks & Mitigations", Part B "Functional Requirements" (FR-9 and FR-11 criterion 3), and Part B "Non-Functional Requirements" (Zero Data Omission), we explicitly limit R1 parity, full-count accumulation, and data retention guarantees to event datasets whose `createdAt` values are finite numbers. Datasets containing non-finite or non-numeric `createdAt` values are declared explicitly out of scope, alongside pre-existing duplicate `(createdAt, id)` tuples and non-monotonic pre-seeded IDs with tied timestamps.
  2. **Fail-Closed Boundary Assertion**: To satisfy Constitution Invariant 2 (Guards Wrap Outcomes) and Invariant 4 (Verifiable Telemetry: no silent truncation), we specify and test that walking a seeded dataset with non-numeric `createdAt` (exceeding `MAX_LIMIT = 200`) throws `status === 400` with `message === 'invalid cursor'` and **does not return a partial or shortened array**.
  3. **Automated Verification**: Added test `test('no-query route throws 400 on seeded events with non-numeric createdAt without returning partial data')` to `test/events.test.js`, mapped to FR-9 and FR-11 in the Traceability table.

### Objection 2: Evidence-Based Reporting Discrepancy Regarding Seeded Non-`evt_` ID Test
- **Chief Engineer's Finding**: In the Round 5 response, the Council Lead stated that `test/events.test.js` verifies that non-`evt_` seeds `[{ id: 'legacy_1' }, { id: 'legacy_2' }]` yield `nextEventId === 3`. However, Draft v6's Reproduction Test 3 and Traceability table contained only the `evt_00000002` → `evt_00000003` case and the mixed seed `[{ id: 'a' }, { id: 'b' }, { id: 'evt_00000001' }]` → 4 case, omitting the explicit non-`evt_` assertion.
- **Council Lead Verdict & Action**: **Adopt in full.**
  1. **Reproduction Test 3 Updated**: Added the explicit check: seed `db3 = createDb({ events: [{ id: 'legacy_1' }, { id: 'legacy_2' }] })` and assert `db3.nextEventId === 3`, proving that `maxNumericSuffix` defaults to 0 when no `evt_` IDs are present and that `Math.max(2, 0) + 1 === 3`.
  2. **Traceability & Test Suite Alignment**: Updated the Test Plan description in `test/events.test.js` and the FR-11 row in the Traceability table to explicitly list the `legacy_1`/`legacy_2` → 3 assertion.

### Response to Notes (Not Objections)
- **Test File Size & Co-Location (02 Coding Practices §3 & §6)**:
  - We fully endorse the Chief Engineer's proactive recommendation to split test files if `test/events.test.js` approaches the 250-line limit during implementation. Specifically, extracting `createDb` tests into an adjacent `test/db.test.js` (per S-02 §6) or extracting route tests into `test/events-routes.test.js` cleanly adheres to S-02 §3 (File-Size Limits) and S-02 §1 (Single Responsibility).

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

I checked this against commit `7f398b9` (clean tree). The baseline suite passes: `npm test` reports 3 tests, 3 passed, 0 failed. To test the draft's algorithm I ran it from the walk benchmark's `listEventsMock` (FR-5/FR-6 comparator, cursor validation and successor filter) against the real `src/cursor.js`. Both fixes from Round 6 are in place: the `legacy_1`/`legacy_2` → `nextEventId === 3` assertion is in Reproduction Test 3 and Traceability, and non-numeric timestamps are now listed as out of scope. Objection 1 below is new and empirical. It shows that one of the guarantees v7 added is false for most inputs.

1. **The "100% fail-closed, no silent truncation" guarantee is false when an org mixes good and bad timestamps. The walk silently returns duplicated or missing rows, and the new test does not catch it.** (Constitution §4 Verifiable Telemetry; §2 Guards Wrap Outcomes; §5 Fixed Means Tested)
   - **Claims in the draft:** the Success Metrics guardrail says "100% fail-closed rate (HTTP 400 `invalid cursor`) for paginated walks on seeded datasets containing non-finite numeric timestamps, preventing silent truncation". Out of Scope says "cursor decoding fails closed with `status: 400` upon advancing past page 1 rather than silently returning shortened or corrupt arrays". FR-9 says the walk "MUST throw `invalidCursorError()` … rather than silently emitting incomplete CSV output". §4 says "walks fail closed with status 400 rather than silently truncating".
   - **What the code does:** baseline `recordEvent` (`src/events.js:10-11`) and `createDb` (`src/db.js:5`) store any `createdAt` without checking it.
     - The FR-5 comparator `b.createdAt - a.createdAt` returns `NaN` for such a row, so `Array.prototype.sort` gets an inconsistent comparator and the order it produces is not defined.
     - The FR-6 successor filter evaluates `e.createdAt < parsed.createdAt` and `===` as false for that row, so it is filtered out on every later page.
     - The cursor only fails to decode if the bad row happens to be the last item on a page.
   - **Measured:** 205 events in one org with `createdAt = i+1`. I replaced the timestamp at each position (0–204) in turn with `'2026-11-17T00:00:00Z'`, `undefined` or `NaN`, then walked with `limit: 200`. All three values gave the same results:
     - **1 of 205 positions:** walk complete (205 rows).
     - **1 of 205 positions (index 199):** threw 400.
     - **198 positions:** returned 206 to 403 rows, i.e. silent duplicates.
     - **5 positions (indices 200–204):** returned 200 rows, i.e. 5 audit events silently dropped.
   - **Why the planned test passes anyway:** in "no-query route throws 400 on seeded events with non-numeric createdAt…", every row has the same ISO string. Equal values make the comparator fall through to `compareEventIds`, so the sort stays consistent and row 200 carries the bad cursor. That fixture is the one shape where the claim holds. Baseline `listEvents` (`src/events.js:4-8`) returns each row exactly once even when the order is undefined. So the draft brings in a duplication and omission defect that baseline does not have, on the compliance export path (`src/export.js:7-8`, "It has to contain every event the org has"). Listing the case as out of scope does not remove the defect.
   - **Required change:**
     - (a) In `listEvents`, after the `orgId` filter and before the cursor filter and sort, check every matching row for `Number.isFinite(e.createdAt)`. If any row fails, throw a typed error.
     - (b) Make the guardrail, FR-9, the Out of Scope text and §4 say "fails closed before returning any page" instead of "upon advancing past page 1".
     - (c) Add a test that fails before the fix: 205 events where a single row at index 100 has `createdAt: '2026-11-17T00:00:00Z'`. Assert that both the no-query route and `exportEventsCsv` throw, and that the route returns no array.
     - (d) Say plainly that this guard is a behaviour change from baseline for orgs with ≤200 events that contain a bad timestamp, which today return successfully. The Chief Architect has to rule on that tradeoff (question below).
   - QUESTION FOR ARCHITECT: When `listEvents` finds a stored event for the requested org whose `createdAt` is not a finite number, which is required? (a) Throw a typed data-integrity error before returning any page, on every path including no-query orgs with ≤200 events that baseline currently returns successfully. If so, what `status` does it carry? 400 says the client made a mistake, but the bad data is stored server-side, and no standard or ruling defines a status for stored-data integrity failures. Or (b) something else that still meets Constitution §4 and Ruling R1 ("a JSON array of every event for that org").

2. **The NaN and Infinity cursor cases in the test plan cannot be built as written, so nothing tests the `Number.isFinite` check.** (Verification Rule 4, testable as written; §5)
   - **The case as written:** "Base64url encoding `{ id: 'evt_1', createdAt: NaN }` or `{ id: 'evt_1', createdAt: Infinity }`".
   - **Measured:** `decodeCursor(encodeCursor({id:'evt_1',createdAt:NaN}))` and the same call with `Infinity` both return `{ id: 'evt_1', createdAt: null }`, because `JSON.stringify` turns both values into `null`. The `typeof … === 'number'` check rejects those cursors, so the `Number.isFinite` check is never reached and could be deleted without any test failing.
   - **The only way to reach it:** `JSON.parse` overflowing to Infinity. `decodeCursor(Buffer.from('{"id":"evt_1","createdAt":1e999}').toString('base64url'))` returns `createdAt: Infinity` (measured).
   - **Required change:** in FR-6 and the malformed-cursor test, replace the NaN/Infinity case with the raw base64url of `{"id":"evt_1","createdAt":1e999}`. Keep a separate `createdAt: null` case to cover the `typeof` check.

Not checked:
- Production telemetry and the cause of the timeouts. No HTTP server or adapter exists in this repo, and the `err.status → HTTP 400` mapping (`src/routes.js:5`) is still unverified.
- The benchmark timings in the draft. I did not re-run them; they are labelled non-gating.
- Seeded events that have no `id`. `compareEventIds` would throw a `TypeError` on `undefined.length` when timestamps tie. I did not run this, and I am not raising it this round.
- Reachability of `importHistory` from outside, and any callers outside this checkout.
- Line counts after implementation. These are estimates until the code is written.
- `.council/`. I did not read it; it is session metadata.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Does the Operator's instruction to match listUsers authorise a non-additive change to the GET /orgs/:orgId/events response, from Event[] to { items, nextCursor }? If not, which §7-compliant shape is required?
  RULING: No. With neither limit nor cursor, GET /orgs/:orgId/events MUST return a JSON array of every event for that org, built by exhausting listEvents until nextCursor === null; with limit or cursor present, it MUST return exactly { items, nextCursor } using the listUsers limits (DEFAULTLIMIT = 50, MAXLIMIT = 200, clamp Math.min(Math.max(1, limit | 0), MAXLIMIT)). listEvents MUST return that envelope, exportEventsCsv MUST walk it to completion, the PRD MUST name an ISO-8601 sunset and MUST state that the no-query path stays unbounded until then, this change MUST leave the no-query array in place, and tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope. — Constitution §7 requires a published interface to change additively, with a deprecation path and a sunset timeline, so matching listUsers defines the opt-in pagination contract while the existing array response stays in force until that sunset. A shortened bare array would omit audit events and still look like the old contract (Invariant 4, verifiable telemetry).
- R2 (asked by chief_engineer, round 7): When listEvents finds a stored event for the requested org whose createdAt is not a finite number, which is required? (a) Throw a typed data-integrity error before returning any page, on every path including no-query orgs with ≤200 events that baseline currently returns successfully. If so, what status does it carry? 400 says the client made a mistake, but the bad data is stored server-side, and no standard or ruling defines a status for stored-data integrity failures. Or (b) something else that still meets Constitution §4 and Ruling R1 ("a JSON array of every event for that org").
  RULING: When a stored event for the requested org has a createdAt that is not a finite number, listEvents MUST still return it and MUST NOT throw: the no-query route MUST return one JSON array of every org event by exhausting listEvents until nextCursor === null, and exportEventsCsv MUST include every such event. Encode a page boundary whose createdAt is not a finite number as the cursor { id: <string, createdAt: null }, and order with one comparator — finite numbers by createdAt DESC, then every non-finite value as a single tie group ordered only by compareEventIds — so the next listEvents call MUST accept that server-minted cursor. invalidCursorError() with status 400 stays limited to decode failure or a payload that is not a non-null, non-array object with a string id and a present createdAt that is either a finite number or null (a listUsers { id } cursor, which has no createdAt, still fails closed). A test that seeds 205 unique-id events with createdAt '2026-11-17T00:00:00Z' MUST show the no-query route returns those 205 ids and does not throw, page 2 accepts page 1's nextCursor, and exportEventsCsv emits those 205 ids; the draft's expectation that this call throws 400 is void. — Ruling R1 and Constitution §4 require every event in the legacy array, while RFC 9457 reserves 400 for a bad client request, so aborting the page would drop a result baseline already returns. A JSON null sentinel plus one comparator lets a server-minted cursor round-trip (Invariants 1 and 3) and needs no new status.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.