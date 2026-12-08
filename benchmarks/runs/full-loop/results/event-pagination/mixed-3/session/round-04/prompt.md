# Council Round 4 of at most 10 — Session 20261117025014-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v4 from the Council Lead
# Product Brief

<!-- Deliberate comprehensive council specification covering Product Brief, technical PRD, and standards audit in a single unified deliverable per council harness requirements. -->

## Executive Overview
The `/orgs/:orgId/events` audit log endpoint currently retrieves and returns every event ever recorded for an organization in a single unbounded array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). For large enterprise customers with extensive audit trails, returning unbounded payloads risks severe serialization latency, network transfer overhead, and gateway timeouts.

This initiative introduces standardized, cursor-based pagination to `listEvents`, adopting the limit bounds and opaque cursor mechanics established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)). Per **Chief Architect Ruling R1**, this evolution is strictly additive to preserve backward compatibility (Constitution Invariant 7):
- Calls providing `limit` or `cursor` query parameters receive the standardized `{ items, nextCursor }` envelope, bounding response payloads to at most `MAX_LIMIT` (200) records.
- Calls without `limit` or `cursor` continue to return an unbounded `Event[]` array (assembled by exhausting `listEvents` internally) until an explicit sunset date of **`2027-06-01T00:00:00Z`**.
- **Performance & Architectural Reality**: Because `listEvents` filters and sorts the in-memory event array on each invocation, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. The unpaginated route exhausts `listEvents` across page boundaries in memory, incurring an in-memory compute regression ($O((N^2/\text{size}) \log N)$ vs baseline $O(N \log N)$) and receiving **no timeout relief** until clients opt in by passing `limit` or `cursor`. For paginated requests, timeout relief remains a working hypothesis evaluated through bounded response payload serialization.

To preserve backward compatibility for tied timestamps (such as bulk migrations via `importHistory`, [src/import.js:6-9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/import.js#L6-L9)), events are sorted primarily by `createdAt` DESC with a secondary tie-breaker of `id` ASC, strictly mirroring the stable insertion sort of baseline. Limit constants (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize`) are extracted into `src/pagination.js`, and an error factory `invalidCursorError()` is exported from `src/cursor.js` (Constitution Invariant 1). In parallel, `exportEventsCsv` ([src/export.js:10-14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L14)) is refactored to walk `listEvents` across page boundaries to completion, guaranteeing 100% data fidelity and baseline order parity for compliance audits.

## Problem Statement & Impact
1. **Unbounded Data Retrieval**: `listEvents` currently returns an unfiltered, unpaginated in-memory scan of all events for a given `orgId` ([src/events.js:5-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L5-L7)). In large organizations, transferring tens of thousands of records in a single payload introduces severe serialization overhead and risks gateway timeouts.
2. **Ignored Query Parameters**: The route handler `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards the `query` argument, preventing clients from requesting bounded slices or navigating pages.
3. **API Contract Inconsistency**: `GET /orgs/:orgId/users` ([src/routes.js:7-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L7-L8)) supports cursor pagination returning `{ items, nextCursor }`, whereas `/events` returns a bare array, creating divergent consumer patterns across the API.
4. **Contract Evolution & Backward Compatibility Risk**: A naive change of the route return shape from `Event[]` to `{ items, nextCursor }` violates Constitution Invariant 7 (additive contracts). Existing consumers would break immediately upon deployment.
5. **No-Query Path Compute Regression**: Under R1, maintaining the legacy `Event[]` array response requires walking `listEvents` page-by-page. Because each page iteration filters and sorts remaining records in memory, compute overhead increases from $O(N \log N)$ to $O((N^2/\text{size}) \log N)$. Legacy clients receive no timeout relief until they migrate to query parameters.
6. **Internal Consumer Fragility**: `exportEventsCsv` in [src/export.js:11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L11) directly invokes `listEvents` assuming an array return value. Updating `listEvents` without adapting `exportEventsCsv` would break compliance CSV export generation.

## Solution & Scope
### In Scope
- **Shared Pagination Module (`src/pagination.js`)**: Extract `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and pure function `clampPageSize(limit)` to serve as the single source of truth for pagination limits across `users` and `events` (Constitution Invariant 1). Re-export these from [src/users.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L5) to preserve its existing export contract.
- **Unified Cursor Error Factory (`src/cursor.js`)**: Export `invalidCursorError()` from `src/cursor.js` creating an `Error('invalid cursor')` with `status = 400`. Use it in `decodeCursor` and `listEvents` to eliminate duplicate error construction (Constitution Invariant 1).
- **`listEvents` Pagination Contract**: Refactor `listEvents(db, { orgId, limit, cursor })` in [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8) to return `{ items: Event[], nextCursor: string | null }`.
- **Fail-Closed Cursor Validation**: Decode cursors via [src/cursor.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/cursor.js#L8-L16) and strictly validate that the payload is a non-null, non-array object with a string `id` starting with `'evt_'` and a finite numeric `createdAt`. Any malformed or non-compliant cursor throws via `invalidCursorError()` with `status: 400` (Constitution Invariant 2).
- **Deterministic Reverse-Chronological Ordering with Parity Tie-Breaker**: Order events primarily by `createdAt` DESC with a secondary tie-breaker on `id` ASC (`a.id < b.id ? -1 : a.id > b.id ? 1 : 0`), strictly preserving baseline insertion order for ties (e.g. from `importHistory`) and preventing pagination drift across identical timestamps.
- **Additive Route Handler**: Update `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) to accept `query = {}` and match `routes.js:8` argument forwarding:
  - If `query.limit !== undefined || query.cursor !== undefined`: invoke `listEvents(db, { orgId, limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null })` and return `{ items, nextCursor }`.
  - If neither `query.limit` nor `query.cursor` is defined: return an `Event[]` array of all org events by exhausting `listEvents` with `limit: MAX_LIMIT` until `nextCursor === null` (Ruling R1).
- **Deprecation Constant & Versioning**: Export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` from `src/routes.js` with JSDoc `@deprecated`. Bump `package.json` to minor version `0.10.0` (Constitution Invariant 7).
- **Compliance Export Adapter**: Refactor `exportEventsCsv` in [src/export.js:10-14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L14) to page through `listEvents` using `limit: MAX_LIMIT` until exhaustion, assembling the complete historical CSV.
- **Automated Verification Suite**: Add exhaustive unit, edge-case, golden-order tie parity, and multi-page exhaustion tests in [test/events.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/events.test.js), [test/export.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/export.test.js), and [test/users.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/users.test.js).

### Explicitly Out of Scope
- Migrating `db.events` in [src/db.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/db.js#L4-L8) from in-memory arrays to an external relational or document database.
- Introducing external third-party dependencies into `package.json`.
- Restructuring the repository directory hierarchy into vertical slices (`src/features/`).
- Adding external HTTP servers, daemon runners, logging libraries, or Prometheus telemetry agents.
- Implementing event filtering (e.g. by `type` or date range) or search capabilities.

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
  - `exportEventsCsv` integrity: 0% data omission across pagination boundaries; 100% ordering parity with baseline.
  - Backward compatibility: 100% pass rate for legacy no-query calls, maintaining identical baseline element ordering.
  - Regression gates: 100% pass rate on `npm test` with zero flaky tests.

## Risks & Mitigations
- **Risk 1: Breaking API Changes for Legacy Consumers (Constitution Invariant 7)**:
  - *Mitigation*: Adopted Chief Architect Ruling R1. When called without `limit` or `cursor`, `GET /orgs/:orgId/events` returns `Event[]`, exhausting `listEvents` internally. A sunset date of `2027-06-01T00:00:00Z` is established.
- **Risk 2: Bypassing Validation on Malformed Cursors (Constitution Invariant 2)**:
  - *Mitigation*: Strict type and boundary checks wrap decoded cursor objects in `listEvents`. Malformed cursors (`bnVsbA`, `e30`, `MQ`, `{ id }`-only, or foreign `usr_` cursors) immediately throw via `invalidCursorError()` with `status: 400`, failing closed safely.
- **Risk 3: Timestamp Collision Drift & Baseline Ordering Disruption (Constitution Invariant 7)**:
  - *Mitigation*: Enforce deterministic composite ordering: primary sort `createdAt` DESC, secondary tie-breaker `id` ASC (`a.id < b.id ? -1 : a.id > b.id ? 1 : 0`). This ensures that tied events (such as bulk imports via `importHistory`) retain their exact insertion order, matching baseline behavior without breaking published consumer expectations.
- **Risk 4: In-Memory Iteration Compute Overhead on Unpaginated Path**:
  - *Mitigation*: The legacy no-query walk incurs $O((N^2/\text{size}) \log N)$ compute. For 100k events in memory, the walk requires ~620–960 ms vs ~2 ms for baseline single scan. Legacy clients receive no timeout relief until they migrate to query parameters. The sunset date (`2027-06-01T00:00:00Z`) establishes the hard boundary for phasing out this path.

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
  - `src/import.js` ([L6-L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/import.js#L6-L9)): `importHistory` imports audit history assigning identical `createdAt: now` to every imported row.
  - `src/routes.js` ([L6-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L6-L10)): Handler for `/users` forwards `limit` as `query.limit ? Number(query.limit) : undefined` and `cursor` as `query.cursor || null`. Handler for `/events` drops `query` entirely.
  - `src/export.js` ([L10-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L14)): `exportEventsCsv` maps over `listEvents(db, { orgId })` assuming a bare array return value.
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

- **FR-5: Deterministic Composite Ordering and Parity Tie-Breaking**
  - Events MUST be sorted primarily in descending order by `createdAt` (newest first).
  - When `createdAt` values are identical, events MUST be sub-sorted in ascending order by `id` (`a.id < b.id ? -1 : a.id > b.id ? 1 : 0`), preserving baseline insertion order (Constitution Invariant 7).
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_00000001` and `evt_00000002`, *When* retrieved, *Then* `evt_00000001` MUST precede `evt_00000002`.

- **FR-6: Fail-Closed Cursor Validation and Filtering**
  - When `cursor` is provided (truthy), `listEvents` MUST decode it using `decodeCursor(cursor)`.
  - `listEvents` MUST validate that the decoded result `parsed` is a non-null, non-array object, `typeof parsed.id === 'string'`, `parsed.id.startsWith('evt_')`, `typeof parsed.createdAt === 'number'`, and `Number.isFinite(parsed.createdAt)`.
  - If validation fails, `listEvents` MUST throw `invalidCursorError()`.
  - An event `e` strictly succeeds the cursor position if and only if:
    `e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id > parsed.id)`.
  - When `rows.length > size`, `nextCursor` MUST be generated via `encodeCursor({ id, createdAt })` using the last element of the returned `items`. If `rows.length <= size`, `nextCursor` MUST be `null`.
  - *Given* a malformed cursor (`'invalid!cursor'`, `'bnVsbA'`, `'e30'`, `'MQ'`, an `{ id }`-only cursor, or a `usr_` cursor), *When* passed to `listEvents`, *Then* an `Error('invalid cursor')` with `status: 400` MUST be thrown.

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
  - *Given* an organization with 205 events, *When* `exportEventsCsv` is executed, *Then* the resulting CSV string MUST contain all 205 event rows plus the header row, preserving baseline ordering.

- **FR-10: Strict Multi-Tenant Isolation**
  - `listEvents` MUST filter exclusively on `e.orgId === orgId`.
  - *Given* events belonging to `org_1` and `org_2`, *When* querying for `org_1`, *Then* zero events belonging to `org_2` SHALL appear in any result page or cursor iteration.

## Non-Functional Requirements
- **Performance Budget & Computational Complexity**:
  - Response Envelope Bound: Every paginated response body is strictly bounded to at most `MAX_LIMIT` (200) records.
  - Computational Complexity & Working Memory:
    - Paginated calls: Each page call filters into a new array of matching org rows ($O(N)$ working memory) and sorts them in $O(N \log N)$ compute.
    - Exhaustive walk (no-query route and `exportEventsCsv`): Walking $P = \lceil N/\text{size} \rceil$ pages in memory incurs $\sum_{k=0}^{P-1} O((N - k \cdot \text{size}) \log(N - k \cdot \text{size})) \approx O\left(\frac{N^2}{\text{size}} \log N\right)$ operations, compared to the baseline single scan of $O(N \log N)$ ([src/events.js:5-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L5-L7)).
  - Empirical Benchmark Measurements (Machine-Specific, Non-Gating):
    - *Walk Benchmark Command*:
      `node -e 'const { createDb } = require("./src/db"); const { recordEvent } = require("./src/events"); const { encodeCursor, decodeCursor } = require("./src/cursor"); function listEventsMock(db, { orgId, limit = 50, cursor = null } = {}) { const size = Math.min(Math.max(1, limit | 0), 200); let parsed = cursor ? decodeCursor(cursor) : null; const rows = db.events.filter(e => e.orgId === orgId && (parsed === null || (e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id > parsed.id)))).sort((a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); const items = rows.slice(0, size); const nextCursor = rows.length > size ? encodeCursor({ id: items[items.length - 1].id, createdAt: items[items.length - 1].createdAt }) : null; return { items, nextCursor }; } function walkAll(db, orgId) { const all = []; let cur = null; do { const page = listEventsMock(db, { orgId, limit: 200, cursor: cur }); all.push(...page.items); cur = page.nextCursor; } while (cur); return all; } for (const N of [10000, 100000]) { const db = createDb(); for (let i = 0; i < N; i++) recordEvent(db, { orgId: "org_1", type: "t", actorId: "u", createdAt: i }); const t0 = performance.now(); walkAll(db, "org_1"); const t1 = performance.now(); console.log(\`N=\${N}: \${(t1 - t0).toFixed(2)}ms\`); }'`
      - Walk Results: $N = 10,000$: ~7.5–7.9 ms walk vs ~0.26–0.46 ms baseline (~15–30× compute increase). $N = 100,000$: ~620–660 ms (distinct timestamps) and ~959 ms (tied timestamps) walk vs ~1.9–2.0 ms baseline (~300–500× compute increase).
    - *First-Page vs Baseline Benchmark Command (Testing Timeout Relief Hypothesis)*:
      `node -e 'const { createDb } = require("./src/db"); const { recordEvent } = require("./src/events"); const { encodeCursor, decodeCursor } = require("./src/cursor"); function listEventsMock(db, { orgId, limit = 50, cursor = null } = {}) { const size = Math.min(Math.max(1, limit | 0), 200); let parsed = cursor ? decodeCursor(cursor) : null; const rows = db.events.filter(e => e.orgId === orgId && (parsed === null || (e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id > parsed.id)))).sort((a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); const items = rows.slice(0, size); const nextCursor = rows.length > size ? encodeCursor({ id: items[items.length - 1].id, createdAt: items[items.length - 1].createdAt }) : null; return { items, nextCursor }; } for (const N of [10000, 100000]) { const db = createDb(); for (let i = 0; i < N; i++) recordEvent(db, { orgId: "org_1", type: "t", actorId: "u", createdAt: i }); const t0 = performance.now(); const b = db.events.filter(e => e.orgId === "org_1").sort((a, b) => b.createdAt - a.createdAt); const bJ = JSON.stringify(b); const t1 = performance.now(); const t2 = performance.now(); const p = listEventsMock(db, { orgId: "org_1", limit: 50 }); const pJ = JSON.stringify(p); const t3 = performance.now(); console.log(\`N=\${N}: Baseline+stringify=\${(t1 - t0).toFixed(2)}ms (\${bJ.length} bytes), FirstPage+stringify=\${(t3 - t2).toFixed(2)}ms (\${pJ.length} bytes)\`); }'`
      - First-Page Results ($N = 100,000$): Baseline + `JSON.stringify`: ~12.07 ms (payload: 8,088,891 bytes ~ 8.1 MB). First page (`limit: 50`) + `JSON.stringify`: ~2.19 ms (payload: 4,129 bytes ~ 4.1 KB).
  - Operational Interpretation: Bounding the response body to $\le 200$ records achieves an ~2,000× serialization reduction for 100k events. However, per-request working memory remains $O(N)$ and compute remains $O(N \log N)$. Timeout relief is an unverified hypothesis (see `## Unverified Claims`). Legacy no-query callers receive **no timeout relief** and incur higher latency until opting in to query parameters.
- **Reliability & Availability**:
  - Fail-Closed Safety: Malformed cursors or query inputs throw structured errors with `status = 400`, preventing corrupt state or unhandled exceptions.
  - Telemetry Accuracy: `nextCursor` accurately reflects whether additional records exist (`rows.length > size`), matching true storage state (Constitution Invariant 4).
- **Security & Input Validation**:
  - Trust Boundary Enforcement: Query parameters and cursor payloads are treated as untrusted data (Constitution Invariant 9).
  - Cursor Tampering: Base64url JSON cursors are parsed inside try/catch blocks and validated against strict schema rules before evaluation via `invalidCursorError()`.
- **Data Privacy & Governance**:
  - Multi-Tenant Boundary: Absolute isolation by `orgId`.
  - Audit Export Integrity: Complete historical export preservation guarantees zero data omission and zero reordering across page boundaries for compliance exports.
- **Accessibility & Internationalization**:
  - Accessibility: `N/A: Headless backend REST API; no graphical or HTML presentation layer.`
  - Internationalization: `N/A: Internal timestamps are Unix epochs; cursors are base64url strings; error taxonomy is fixed.`
- **Cost Envelope**:
  - Zero infrastructure cost impact. Reuses existing Node.js execution runtime.

## Invariants & Architecture Compliance
- **Constitution Invariant 1 (Single Source of Truth)**:
  - `src/pagination.js` is the sole source of truth for limit constants and clamping logic.
  - `src/cursor.js` is the sole source of truth for cursor encoding, decoding, and the `invalidCursorError()` factory.
  - `listEvents` in `src/events.js` is the sole source of truth for event filtering, sorting, and pagination. `exportEventsCsv` and `routes.js` consume `listEvents` directly without replicating query logic.
- **Constitution Invariant 2 (Guards Wrap Outcomes, Not Entry Points)**:
  - Cursor validation and limit clamping wrap `listEvents` directly. Even if internal callers invoke `listEvents` without passing through `routes.js`, invariants are enforced. Invalid states fail closed with status 400 via `invalidCursorError()`.
- **Constitution Invariant 3 (Structural Solutions Over Symptom Patching)**:
  - Solves the underlying scalability problem with composite cursor pagination (`createdAt` DESC, `id` ASC) rather than patching individual payload sizes or arbitrary timeouts.
- **Constitution Invariant 4 (Verifiable & Observable Telemetry)**:
  - `nextCursor` emission strictly matches underlying data availability. No simulated success or false pagination state.
- **Constitution Invariant 5 (Fixed Means Tested)**:
  - Automated reproduction tests demonstrate red failures on baseline and pass cleanly post-implementation.
- **Constitution Invariant 6 (Secrets Live in the Secret Store)**:
  - `N/A: Repository contains zero secrets, tokens, or credential stores.`
- **Constitution Invariant 7 (Contracts Are Versioned and Backward Compatible)**:
  - Preserves the existing `Event[]` route return shape when called without query parameters, establishing an exported constant `EVENTS_UNPAGINATED_SUNSET` and ISO-8601 sunset date (`2027-06-01T00:00:00Z`).
  - Preserves baseline insertion order for tied timestamps by using `id` ASC tie-breaking. Bumps `package.json` to minor version `0.10.0`.
- **Constitution Invariant 8 (Every Change Is Reversible)**:
  - Pure application-level refactoring with zero database migrations. Rollback via `git revert` is completely safe and non-destructive.
- **Constitution Invariant 9 (Untrusted Content Is Data, Not Instructions)**:
  - Cursors and query parameters are deserialized as inert data and subjected to schema validation.

## Engineering Standards Compliance
- **00 Manifest (S-00)**: Task is "Code writing / modification"; governed by `02-coding-practices.md`. The flat `src/` directory layout predates `01-architecture.md` (Vertical Slice Architecture) and is preserved without refactoring.
- **02 Coding Practices §1 (SOLID Principles)**:
  - *Single Responsibility*: `src/pagination.js` handles limits; `src/cursor.js` handles serialization and error creation; `src/events.js` handles query logic; `src/export.js` handles CSV encoding.
  - *Open/Closed*: `listEvents` ordering is open for comparator extension.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**:
  - Pure functional core: `clampPageSize`, `encodeCursor`, `invalidCursorError`, comparator logic, CSV string transformations.
  - Imperative shell: Route handlers in `src/routes.js` and iteration loops in `src/export.js`.
- **02 Coding Practices §3 (File-Size Limits)**:
  - All source and test files remain strictly below 250 lines:
    - `src/pagination.js`: ~15 lines (limit $\le 250$).
    - `src/cursor.js`: ~25 lines (limit $\le 250$).
    - `src/events.js`: ~50 lines (limit $\le 250$).
    - `src/routes.js`: ~30 lines (limit $\le 250$).
    - `src/export.js`: ~25 lines (limit $\le 250$).
    - `test/events.test.js`: ~190 lines (limit $\le 250$).
    - `test/export.test.js`: ~45 lines (limit $\le 250$).
    - `test/users.test.js`: ~35 lines (limit $\le 250$).
- **02 Coding Practices §4 (Naming Conventions)**:
  - Functions: camelCase (`listEvents`, `clampPageSize`, `invalidCursorError`, `exportEventsCsv`).
  - Constants: UPPER_SNAKE_CASE (`DEFAULT_LIMIT`, `MAX_LIMIT`, `EVENTS_UNPAGINATED_SUNSET`, `COLUMNS`).
- **02 Coding Practices §5 (Error Handling)**:
  - Errors thrown at system boundaries with typed properties (`err.status = 400`, `err.message = 'invalid cursor'`) via `invalidCursorError()`.
- **02 Coding Practices §6 (Testing Expectations)**:
  - Co-located unit and integration tests under `test/` verifying functional logic, error boundaries, baseline order parity, and multi-page exhaustion.
- **03 Documentation §1 & §5 (No God Docs & Inline Comments)**:
  - Inline code comments document the "why" of composite sorting (`createdAt` DESC, `id` ASC), the R1 backward-compatibility route branch, and the deprecation sunset constant.

## Standards & Compliance (12-Point Checklist)
- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Council Lead authors specification; Chief Engineer verifies and executes; Chief Architect audits; Operator approves. Small, atomic commit with instant rollback capability.
- ★ **2. Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**: Strict boundary validation for `limit` and `cursor`. Base64url JSON deserialization wrapped in fail-closed error handling with status 400 via `invalidCursorError()`.
- ★ **3. Software Supply Chain (SLSA, SBOM, Sigstore)**: Zero new external packages. Built entirely with Node.js standard built-ins (`Buffer`, `node:test`, `node:assert/strict`). Minor version bump to `0.10.0` in `package.json`.
- ★ **4. Testing & Release Engineering (Test Pyramid, ISO/IEC 25010)**: Red-first regression tests, deterministic test suites without sleeps or wall-clock dependencies, golden-order regression tests, 100% pass gate on `npm test`.
- ★ **5. Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**: Multi-tenant data isolation enforced by `orgId`. Full audit export integrity maintained for compliance reviews.
- ★ **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: All requirements use MUST/SHALL, given/when/then acceptance criteria, and cite exact baseline files.
- **7. Reliability & Operability (Google SRE, OpenTelemetry)**: Response payload bounded to $\le 200$ records; invalid inputs throw status 400; working memory is $O(N)$ and compute is $O(N \log N)$. (Prometheus metrics and log aggregators are N/A; out of scope for this library).
- **8. Progressive Delivery & Migration Safety**: Additive route design per Ruling R1; unpaginated path remains in place until `2027-06-01T00:00:00Z` via exported `EVENTS_UNPAGINATED_SUNSET`; reversible with zero persistent data risk.
- **9. Accessibility & Internationalization**: `POINT 9: N/A — Headless backend REST API; no graphical or HTML presentation layer.`
- **10. API & Contract Integrity (SemVer, OpenAPI, RFC 9457)**: Additive evolution matching `listUsers` conventions; baseline tie-breaking parity preserved; formal deprecation constant and sunset timeline; consistent error taxonomy.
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

### Regression Guards & Compatibility Verification
3. `exportEventsCsv regression guard`:
   - Run existing `test/export.test.js:8-14` on 2 events.
   - Assert exact CSV format matches baseline output.

### Automated Test Suite (`test/events.test.js`)
- `test('pages through events newest first')`:
  - Seed 7 events with timestamps 1000..7000 and IDs `evt_00000001`..`evt_00000007`.
  - Page 1 (`limit: 3`): returns events 7, 6, 5 with non-null `nextCursor`.
  - Page 2 (`limit: 3`, `cursor: page1.nextCursor`): returns events 4, 3, 2 with non-null `nextCursor`.
  - Page 3 (`limit: 3`, `cursor: page2.nextCursor`): returns event 1 with `nextCursor: null`.
- `test('handles identical timestamps deterministically with id ASC')`:
  - Seed 5 events with identical `createdAt: 5000` and IDs `evt_00000001`..`evt_00000005`.
  - Page through with `limit: 2`.
  - Verify strict ordering: `evt_00000001`, `evt_00000002`, `evt_00000003`, `evt_00000004`, `evt_00000005` with zero duplicates or omissions.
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
    - Base64url encoding `{ id: 'usr_1' }` (missing `createdAt`)
    - Base64url encoding `{ id: 'usr_1', createdAt: 1000 }` (foreign ID prefix)
    - Base64url encoding `{ id: 'evt_1', createdAt: 'abc' }` (non-numeric `createdAt`)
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
  - Seed at least 401 events for `org_1`, and seed `org_2` noise events.
  - MUST seed tied `createdAt` timestamps spanning the page boundary, specifically naming the boundary transition pair `(evt_00000200, evt_00000201)` across the 200-item boundary (where `evt_00000200` is the final item of page 1 and `evt_00000201` is the first item of page 2 under `id` ASC tie-breaker ordering).
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query argument.
  - Assert `Array.isArray(body)` is true.
  - Assert `body.length === 401`.
  - Assert zero events belonging to `org_2` appear.
  - Assert items appear in exact reverse-chronological and tie-breaker order (`createdAt` DESC, `id` ASC) with zero duplicates and zero omissions across the 3 exhausted pages.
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
| **FR-5** | Newest-first sorting with `id` ASC tie-breaker parity | `test/events.test.js` -> `handles identical timestamps deterministically with id ASC` & `preserves baseline golden order for tied events created via importHistory` |
| **FR-6** | Fail-closed cursor validation (status 400 via factory) | `test/events.test.js` -> `fails closed on malformed cursors with status 400` |
| **FR-7** | Additive route handler (`listUsers` parameter forwarding parity) | `test/events.test.js` -> `routes forward query and round-trips cursor` & `routes return full array when query omitted with page-boundary ties` |
| **FR-8** | Sunset constant export (`EVENTS_UNPAGINATED_SUNSET`) and SemVer bump | `test/events.test.js` -> `exports valid unpaginated route sunset date constant` & `package.json` |
| **FR-9** | Exhaustive multi-page CSV export (>200 events) | `test/export.test.js` -> `exports the audit trail as CSV across page boundaries` & `test/events.test.js` -> `preserves baseline golden order for tied events created via importHistory` |
| **FR-10** | Multi-tenant organization isolation | `test/events.test.js` -> `isolates events by organization` & `routes return full array when query omitted with page-boundary ties` |

## Observability & Operability
- **Error Propagation**: Boundary errors throw typed `Error` objects with `err.status = 400` and `err.message = 'invalid cursor'` instantiated via `invalidCursorError()`.
- **Deprecation Signaling**: Route handlers return only JSON body payloads directly ([src/routes.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L5)). In-band HTTP headers (`Sunset`, `Deprecation`) cannot be emitted by this library layer. The exported constant `EVENTS_UNPAGINATED_SUNSET` and release communications serve as the programmatic deprecation notice.
- **Infrastructure Scope**: Centralized logging daemons, Prometheus metrics scrapers, and alerting infrastructure are `N/A: Out of scope for this repository.`
- **Operational Guidance / Troubleshooting**:
  - *Symptom: Client reports `Error: invalid cursor` with status 400*: Verify client is not modifying, constructing, or tampering with the opaque base64url string. Ensure client is not passing a cursor obtained from `/users` into `/events`.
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
| `src/export.js:7-8` | "SOC 2 auditors ask for it every year. It has to contain every event the org has." | Unverified regulatory compliance claim. | Export completeness across page boundaries verified in `test/export.test.js` (asserting all seeded events are exported without omission or duplication). |

---

# Executive Summary

## Strategic Context & Root Cause
The audit log endpoint (`GET /orgs/:orgId/events`) retrieves an organization's entire historical audit trail in an unbounded in-memory array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)), while the route handler in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) completely discards query parameters. For enterprise organizations with extensive audit histories, returning unbounded arrays threatens system responsiveness and creates payload serialization bottlenecks.

## The Solution
This revised specification aligns `listEvents` with the pagination pattern established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)), fully adopting **Chief Architect Ruling R1** to guarantee additive contract compatibility and empirical rigor:
1. **Additive Contract Evolution (Constitution Invariant 7)**:
   - Calls to `GET /orgs/:orgId/events` with `limit` or `cursor` query parameters return the standardized `{ items, nextCursor }` envelope, strictly bounding response payloads to $\le 200$ records.
   - Calls without query parameters continue to return the full unpaginated `Event[]` array (assembled by exhausting `listEvents` internally).
   - **Performance Reality**: Exhausting pages in memory incurs $O((N^2/\text{size}) \log N)$ compute. Legacy no-query callers receive no timeout relief until they opt in by supplying `limit` or `cursor`. For paginated requests, working memory remains $O(N)$ and compute remains $O(N \log N)$; timeout relief is treated as a working hypothesis evaluated by reducing serialized JSON payloads (an ~2,000× payload reduction at $N = 100,000$).
   - An explicit sunset date of **`2027-06-01T00:00:00Z`** is established and exported via `EVENTS_UNPAGINATED_SUNSET` in `src/routes.js`. `package.json` is bumped to minor version `0.10.0`.
2. **Shared Pagination Infrastructure (Constitution Invariant 1)**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize(limit)` are extracted into a shared module `src/pagination.js`.
   - `src/users.js` re-exports these constants and uses `clampPageSize`, preserving its public contract and test stability.
3. **Unified Cursor Error Factory & Fail-Closed Validation (Constitution Invariants 1 & 2)**:
   - `invalidCursorError()` is exported from `src/cursor.js`, creating an `Error('invalid cursor')` with `status = 400`.
   - Used identically in `decodeCursor` and `listEvents` to eliminate duplicate error construction.
   - Decoded cursors are strictly validated in `listEvents` (must be a non-null object with `id` starting with `'evt_'` and a finite numeric `createdAt`). Corrupted base64, null literals (`'bnVsbA'`), empty objects (`'e30'`), primitive numbers (`'MQ'`), `{ id }`-only cursors, and foreign `usr_` cursors immediately throw with `status: 400`.
4. **Deterministic Ordering with Baseline Parity (Constitution Invariant 7)**:
   - Events are sorted primarily newest-first (`createdAt` DESC) with a secondary tie-breaker on `id` ASC (`a.id < b.id ? -1 : a.id > b.id ? 1 : 0`), strictly preserving baseline insertion ordering for tied timestamps (such as historical imports via `importHistory`).
5. **Route Argument Forwarding Parity with `listUsers`**:
   - `src/routes.js` accepts `(db, { orgId }, query = {})` and forwards arguments using `query.limit ? Number(query.limit) : undefined`, ensuring identical defaulting behavior (e.g. `{ limit: '' }` defaults to 50 items on orgs with $\ge 51$ events).
6. **Complete Compliance CSV Export**:
   - `exportEventsCsv` in [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js) walks `listEvents` with `limit: MAX_LIMIT` across all pages until completion, guaranteeing 100% data fidelity and baseline order parity for compliance audits.

## Architectural Integrity & Safety Guarantees
- **Strict Invariant Compliance**: Directly honors all 9 Constitution Invariants and Project Engineering Standards (00 Manifest and 02 Coding Practices).
- **Zero New Dependencies**: Implemented purely using Node.js built-in runtime modules.
- **Red-First Automated Verification**: Comprehensive reproduction, unit, edge-case, baseline golden-order parity, and multi-page regression tests in `test/events.test.js`, `test/users.test.js`, and `test/export.test.js`.
- **Immediate Reversibility**: Stateless application change with zero database migrations; instant rollback via `git revert`.

## Council Deliberation & Sign-Off Status
- **Council Lead (Principal PM & Staff Systems Co-Pilot)**: Deliberation Round 4 draft revisions completed; all 4 Chief Engineer Round 3 objections adopted in full with verified codebase evidence.
- **Chief Engineer (Claude Code)**: Issued `VERDICT: SHIP WITH CHANGES` with 4 open objections in Round 3; Draft v4 adopts all 4 objections. Round 4 Chief Engineer verdict pending.
- **Chief Architect (Grok)**: Binding Ruling R1 incorporated into the specification.

The specification is undergoing Council deliberation; per the Project Constitution and Council protocol, it will be presented to the human Operator only after all three seats (Council Lead, Chief Engineer, Chief Architect) have signed off with zero open objections or concerns.


## The Lead's Response to Your Previous Objections
# Response to Objections

## Objection 1: Secondary Sort Tie-Breaker and Baseline Order Parity (Constitution §7)
- **Finding & Empirical Verification**: The Chief Engineer's codebase finding is verified. In baseline `src/events.js:7`, sorting is performed via `.sort((a, b) => b.createdAt - a.createdAt)`. Because JavaScript's `Array.prototype.sort` is guaranteed to be stable (ECMAScript specification since ES2019 / Node.js 12+), events with identical timestamps retain their insertion order (`id` ASC, as generated by `recordEvent` in `src/events.js:11`). Furthermore, `importHistory` (`src/import.js:6-9`) assigns identical timestamps (`createdAt: now`) to all imported rows. Using an `id` DESC tie-breaker would invert the order of tied events in the legacy no-query route and in `exportEventsCsv` (`src/export.js:10-14`), violating Constitution Invariant 7 (Contracts Are Versioned and Backward Compatible).
- **Resolution**: Adopted in full.
  - The secondary tie-breaker comparator is changed to `id` ASC: `(a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)`.
  - The successor cursor predicate is updated to: `e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id > parsed.id)`.
  - Updated FR-5, FR-6, Risk 3, and the automated test plan in `test/events.test.js`.
  - Added a golden-order regression test seeding tied events via `importHistory` and asserting that both `routes['GET /orgs/:orgId/events']` and `exportEventsCsv` maintain exact baseline ordering (`evt_00000001` before `evt_00000002`).

## Objection 2: Acceptance Criteria Testability, Uncontested Re-exports, and Concrete Boundaries
- **Finding & Verification**:
  - *FR-7 vs Test*: FR-7 specified that `{ limit: '' }` returns 50 items, but the test step only seeded 5 events, making the 50-item expectation untestable in that step.
  - *FR-1 Test Coverage*: FR-1 required re-exporting `DEFAULT_LIMIT` and `MAX_LIMIT` from `src/users.js` and enforcing `clampPageSize`, but traceability mapped only to existing `test/users.test.js:9-18` which tested neither.
  - *Optional Page-Boundary Ties*: The 401-event test phrased page-boundary ties as "e.g. events 199 to 202", making a critical edge-case optional.
  - *Positional Labels*: Positional labels like "items 3 and 4 (`evt_00000003`, `evt_00000002`)" conflicted with chronological event IDs.
- **Resolution**: Adopted in full.
  - Updated FR-7 acceptance criteria and test plan to specify that `{ limit: '' }` returns the default limit of 50 items when evaluated on an organization with $\ge 51$ seeded events.
  - Added dedicated unit tests for `src/users.js` asserting `DEFAULT_LIMIT === 50`, `MAX_LIMIT === 200`, and verifying that `listUsers` with $>200$ users and `limit: 500` clamps to 200 items. Updated the Traceability matrix to link to these tests.
  - Made page-boundary ties mandatory in the 401-event test, specifically naming the boundary transition pair `(evt_00000200, evt_00000201)` across the 200-item boundary under `id` ASC tie-breaking.
  - Dropped ambiguous positional labels from the route round-trip test; assertions reference event IDs directly.

## Objection 3: Rigorous Memory and Timeout Qualification (Constitution §4 & Advisory Rule 4)
- **Finding & Empirical Verification**: The Chief Engineer is correct that `listEvents` operates in-memory by filtering `db.events` into a new array ($O(N)$ working memory) and sorting ($O(N \log N)$ compute). Claiming "bounded memory overhead", "prevents memory exhaustion", or "immediate timeout relief" conflates response body serialization with in-process execution. An empirical benchmark on Node.js v26.10.0 for $N = 100,000$ shows:
  - Baseline + `JSON.stringify`: ~12.07 ms (payload: 8,088,891 bytes ~ 8.1 MB).
  - First page (`limit: 50`) + `JSON.stringify`: ~2.19 ms (payload: 4,129 bytes ~ 4.1 KB).
  While the serialized payload is reduced by ~2,000× and execution time is lower, per-request working memory inside Node remains $O(N)$ and compute remains $O(N \log N)$. Timeout relief is therefore an unverified working hypothesis.
- **Resolution**: Adopted in full.
  - Reworded all claims across the Product Brief, PRD, Checklist, and Executive Summary to state that the response payload is bounded to $\le 200$ records, while per-request working memory remains $O(N)$ and compute remains $O(N \log N)$.
  - Removed "prevents memory exhaustion", "bounded memory overhead", and "eliminates potential gateway timeouts".
  - Documented the empirical benchmark command and measurements in the NFR section as machine-specific and non-gating.
  - Added the timeout relief hypothesis to `## Unverified Claims`.

## Objection 4: Premature Verdict Attribution & Operator Readiness
- **Finding & Verification**: Draft v3 stated the Chief Engineer's verdict before it was rendered and prematurely claimed readiness for Operator sign-off.
- **Resolution**: Adopted in full.
  - Updated the deliberation status in the Executive Summary to: "Chief Engineer (Claude Code): Issued `VERDICT: SHIP WITH CHANGES` with 4 open objections in Round 3; Draft v4 adopts all 4 objections. Round 4 Chief Engineer verdict pending."
  - Removed claims of Operator sign-off readiness, affirming that presentation to the Operator occurs only after all three seats have achieved zero open objections or concerns.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Does the Operator's instruction to match listUsers authorise a non-additive change to the GET /orgs/:orgId/events response, from Event[] to { items, nextCursor }? If not, which §7-compliant shape is required?
  RULING: No. With neither limit nor cursor, GET /orgs/:orgId/events MUST return a JSON array of every event for that org, built by exhausting listEvents until nextCursor === null; with limit or cursor present, it MUST return exactly { items, nextCursor } using the listUsers limits (DEFAULTLIMIT = 50, MAXLIMIT = 200, clamp Math.min(Math.max(1, limit | 0), MAXLIMIT)). listEvents MUST return that envelope, exportEventsCsv MUST walk it to completion, the PRD MUST name an ISO-8601 sunset and MUST state that the no-query path stays unbounded until then, this change MUST leave the no-query array in place, and tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope. — Constitution §7 requires a published interface to change additively, with a deprecation path and a sunset timeline, so matching listUsers defines the opt-in pagination contract while the existing array response stays in force until that sunset. A shortened bare array would omit audit events and still look like the old contract (Invariant 4, verifiable telemetry).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree) is a clean, read-only checkout at commit 7f398b9484feb2db49dbd91e150c0bdd5fec5416. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.