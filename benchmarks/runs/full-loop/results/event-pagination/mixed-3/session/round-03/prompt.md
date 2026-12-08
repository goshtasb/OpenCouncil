# Council Round 3 of at most 10 — Session 20261117025014-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v3 from the Council Lead
# Product Brief

<!-- Deliberate comprehensive council specification covering Product Brief, technical PRD, and standards audit in a single unified deliverable per council harness requirements. -->

## Executive Overview
The `/orgs/:orgId/events` audit log endpoint currently retrieves and returns every event ever recorded for an organization in a single unbounded array ([src/events.js:4-8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L4-L8)). For large enterprise customers with extensive audit trails, returning unbounded payloads risks severe latency degradation, excessive memory allocation, and gateway timeouts.

This initiative introduces standardized, cursor-based pagination to `listEvents`, adopting the limit bounds and opaque cursor mechanics established in `listUsers` ([src/users.js:4-20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/users.js#L4-L20)). Per **Chief Architect Ruling R1**, this evolution is strictly additive to preserve backward compatibility (Constitution Invariant 7):
- Calls providing `limit` or `cursor` query parameters receive the standardized `{ items, nextCursor }` envelope, providing immediate timeout relief and bounded memory overhead.
- Calls without `limit` or `cursor` continue to return an unbounded `Event[]` array (assembled by exhausting `listEvents` internally) until an explicit sunset date of **`2027-06-01T00:00:00Z`**.
- **Critical Performance Note**: Because the unpaginated route exhausts `listEvents` across page boundaries in memory, callers using the legacy no-query path receive **no timeout relief** and incur an in-memory compute regression ($O((N^2/\text{size}) \log N)$ vs baseline $O(N \log N)$) until they opt in by passing `limit` or `cursor`.

To support this architecture safely and eliminate duplicate logic, limit constants (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize`) are extracted into `src/pagination.js`, and an error factory `invalidCursorError()` is exported from `src/cursor.js` (Constitution Invariant 1). In parallel, `exportEventsCsv` ([src/export.js:10-14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L14)) is refactored to walk `listEvents` across page boundaries to completion, guaranteeing 100% data fidelity for compliance audits.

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
- **Fail-Closed Cursor Validation**: Decode cursors via [src/cursor.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/cursor.js#L8-L16) and strictly validate that the payload is a non-null object with a string `id` starting with `'evt_'` and a finite numeric `createdAt`. Any malformed or non-compliant cursor throws via `invalidCursorError()` with `status: 400` (Constitution Invariant 2).
- **Deterministic Reverse-Chronological Ordering**: Order events by `createdAt` DESC with a deterministic tie-breaker on `id` DESC (`b.id < a.id ? -1 : b.id > a.id ? 1 : 0`) to eliminate pagination drift across identical timestamps.
- **Additive Route Handler**: Update `'GET /orgs/:orgId/events'` in [src/routes.js:9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L9) to accept `query = {}` and match `routes.js:8` argument forwarding:
  - If `query.limit !== undefined || query.cursor !== undefined`: invoke `listEvents(db, { orgId, limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null })` and return `{ items, nextCursor }`.
  - If neither `query.limit` nor `query.cursor` is defined: return an `Event[]` array of all org events by exhausting `listEvents` with `limit: MAX_LIMIT` until `nextCursor === null` (Ruling R1).
- **Deprecation Constant & Versioning**: Export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` from `src/routes.js` with JSDoc `@deprecated`. Bump `package.json` to minor version `0.10.0` (Constitution Invariant 7).
- **Compliance Export Adapter**: Refactor `exportEventsCsv` in [src/export.js:10-14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js#L10-L14) to page through `listEvents` using `limit: MAX_LIMIT` until exhaustion, assembling the complete historical CSV.
- **Automated Verification Suite**: Add exhaustive unit, edge-case, and multi-page exhaustion tests in [test/events.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/events.test.js) and [test/export.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/test/export.test.js).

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
   - *Job-to-be-Done*: When generating annual compliance reports, I need an exhaustive CSV export containing every recorded event for the organization.
   - *Journey*: The system calls `exportEventsCsv(db, 'org_1')`. The function walks `listEvents` across page boundaries to completion and outputs the full CSV.

## Prioritization & Value Justification
- **Framework**: RICE (Reach: 100% of large enterprise organizations; Impact: High [3.0] — resolves potential timeout/payload failures for paginated clients; Confidence: 100% [1.0] — leverages established pattern from `src/users.js`; Effort: Low [0.5 dev-days]).
- **RICE Score**: `(100 * 3.0 * 1.0) / 0.5 = 600`.
- **Cost of Delay**: Unbounded responses degrade event serialization performance and risk consumer timeouts as customer audit logs accumulate.

## Success Metrics
- **North Star Metric**: 100% of paginated queries bounded to $\le \text{MAX\_LIMIT}$ (200) records per response envelope.
- **Operational Reality**: 0% timeout relief on the unpaginated route path until consumers opt in via `limit` or `cursor`.
- **Guardrail Metrics**:
  - `exportEventsCsv` integrity: 0% data omission across pagination boundaries.
  - Backward compatibility: 100% pass rate for legacy no-query calls.
  - Regression gates: 100% pass rate on `npm test` with zero flaky tests.

## Risks & Mitigations
- **Risk 1: Breaking API Changes for Legacy Consumers (Constitution Invariant 7)**:
  - *Mitigation*: Adopted Chief Architect Ruling R1. When called without `limit` or `cursor`, `GET /orgs/:orgId/events` returns `Event[]`, exhausting `listEvents` internally. A sunset date of `2027-06-01T00:00:00Z` is established.
- **Risk 2: Bypassing Validation on Malformed Cursors (Constitution Invariant 2)**:
  - *Mitigation*: Strict type and boundary checks wrap decoded cursor objects in `listEvents`. Malformed cursors (`bnVsbA`, `e30`, `MQ`, `{ id }`-only, or foreign `usr_` cursors) immediately throw via `invalidCursorError()` with `status: 400`, failing closed safely.
- **Risk 3: Timestamp Collision Pagination Drift**:
  - *Mitigation*: Enforce deterministic composite ordering: primary sort `createdAt` DESC, secondary tie-breaker `id` DESC.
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
  - *Given* any caller importing `DEFAULT_LIMIT` and `MAX_LIMIT` from `src/users.js`, *When* evaluated, *Then* the values MUST remain `50` and `200` respectively.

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

- **FR-5: Deterministic Composite Ordering and Tie-Breaking**
  - Events MUST be sorted in descending order by `createdAt` (newest first).
  - When `createdAt` values are identical, events MUST be sub-sorted in descending order by `id` (`b.id < a.id ? -1 : b.id > a.id ? 1 : 0`).
  - *Given* two events with identical `createdAt: 5000` having IDs `evt_00000001` and `evt_00000002`, *When* retrieved, *Then* `evt_00000002` MUST precede `evt_00000001`.

- **FR-6: Fail-Closed Cursor Validation and Filtering**
  - When `cursor` is provided (truthy), `listEvents` MUST decode it using `decodeCursor(cursor)`.
  - `listEvents` MUST validate that the decoded result `parsed` is a non-null, non-array object, `typeof parsed.id === 'string'`, `parsed.id.startsWith('evt_')`, `typeof parsed.createdAt === 'number'`, and `Number.isFinite(parsed.createdAt)`.
  - If validation fails, `listEvents` MUST throw `invalidCursorError()`.
  - An event `e` strictly succeeds the cursor position if and only if:
    `e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id < parsed.id)`.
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
  - *Given* a call with `{ limit: '' }`, *Then* it MUST return `{ items, nextCursor }` with 50 items (default limit).

- **FR-8: Route Deprecation Constant and Sunset Timeline (`src/routes.js` & `package.json`)**
  - `src/routes.js` MUST export `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` accompanied by a JSDoc `@deprecated` notice documenting that the unpaginated route return will be removed after this date.
  - `package.json` MUST be bumped from version `"0.9.0"` to `"0.10.0"` reflecting an additive, backward-compatible interface expansion under SemVer.
  - *Given* caller inspecting `EVENTS_UNPAGINATED_SUNSET`, *When* evaluated, *Then* it MUST equal `'2027-06-01T00:00:00Z'` and parse as a valid ISO-8601 timestamp.

- **FR-9: Exhaustive Compliance CSV Export (`src/export.js`)**
  - `exportEventsCsv(db, orgId)` MUST walk `listEvents` using `limit: MAX_LIMIT` and successive `nextCursor` tokens until `nextCursor === null`.
  - It MUST map all accumulated events to CSV format matching `COLUMNS = ['id', 'createdAt', 'type', 'actorId']`.
  - *Given* an organization with 205 events, *When* `exportEventsCsv` is executed, *Then* the resulting CSV string MUST contain all 205 event rows plus the header row.

- **FR-10: Strict Multi-Tenant Isolation**
  - `listEvents` MUST filter exclusively on `e.orgId === orgId`.
  - *Given* events belonging to `org_1` and `org_2`, *When* querying for `org_1`, *Then* zero events belonging to `org_2` SHALL appear in any result page or cursor iteration.

## Non-Functional Requirements
- **Performance Budget & Computational Complexity**:
  - Response Envelope Bound: Every paginated response body is strictly bounded to at most `MAX_LIMIT` (200) records.
  - Computational Complexity:
    - Paginated calls: Each page call filters and sorts remaining events in memory in $O(N \log N)$ compute.
    - Exhaustive walk (no-query route and `exportEventsCsv`): Walking $P = \lceil N/\text{size} \rceil$ pages in memory incurs $\sum_{k=0}^{P-1} O((N - k \cdot \text{size}) \log(N - k \cdot \text{size})) \approx O\left(\frac{N^2}{\text{size}} \log N\right)$ operations, compared to the baseline single scan of $O(N \log N)$ ([src/events.js:5-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L5-L7)).
  - Empirical Benchmark Measurements (Machine-Specific, Non-Gating):
    - Reproducible command:
      `node -e 'const { createDb } = require("./src/db"); const { recordEvent } = require("./src/events"); const { encodeCursor, decodeCursor } = require("./src/cursor"); function listEventsMock(db, { orgId, limit = 50, cursor = null } = {}) { const size = Math.min(Math.max(1, limit | 0), 200); let parsed = cursor ? decodeCursor(cursor) : null; const rows = db.events.filter(e => e.orgId === orgId && (parsed === null || (e.createdAt < parsed.createdAt || (e.createdAt === parsed.createdAt && e.id < parsed.id)))).sort((a, b) => b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : (b.id < a.id ? -1 : b.id > a.id ? 1 : 0)); const items = rows.slice(0, size); const nextCursor = rows.length > size ? encodeCursor({ id: items[items.length - 1].id, createdAt: items[items.length - 1].createdAt }) : null; return { items, nextCursor }; } function walkAll(db, orgId) { const all = []; let cur = null; do { const page = listEventsMock(db, { orgId, limit: 200, cursor: cur }); all.push(...page.items); cur = page.nextCursor; } while (cur); return all; } for (const N of [10000, 100000]) { const db = createDb(); for (let i = 0; i < N; i++) recordEvent(db, { orgId: "org_1", type: "t", actorId: "u", createdAt: i }); const t0 = performance.now(); walkAll(db, "org_1"); const t1 = performance.now(); console.log(\`N=\${N}: \${(t1 - t0).toFixed(2)}ms\`); }'`
    - Results: $N = 10,000$: ~7.5–7.9 ms walk vs ~0.26–0.46 ms baseline (~15–30× compute increase). $N = 100,000$: ~620–660 ms (distinct timestamps) and ~959 ms (tied timestamps) walk vs ~1.9–2.0 ms baseline (~300–500× compute increase).
  - Unpaginated Path Timeout Behavior: Legacy no-query callers receive **no timeout relief** and experience slower response times until they migrate to supplying `limit` or `cursor` query parameters.
- **Reliability & Availability**:
  - Fail-Closed Safety: Malformed cursors or query inputs throw structured errors with `status = 400`, preventing corrupt state or unhandled exceptions.
  - Telemetry Accuracy: `nextCursor` accurately reflects whether additional records exist (`rows.length > size`), matching true storage state (Constitution Invariant 4).
- **Security & Input Validation**:
  - Trust Boundary Enforcement: Query parameters and cursor payloads are treated as untrusted data (Constitution Invariant 9).
  - Cursor Tampering: Base64url JSON cursors are parsed inside try/catch blocks and validated against strict schema rules before evaluation via `invalidCursorError()`.
- **Data Privacy & Governance**:
  - Multi-Tenant Boundary: Absolute isolation by `orgId`.
  - Audit Export Integrity: Complete historical export preservation guarantees zero data omission across page boundaries for compliance exports.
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
  - Solves the underlying scalability problem with composite cursor pagination (`createdAt` DESC, `id` DESC) rather than patching individual payload sizes or arbitrary timeouts.
- **Constitution Invariant 4 (Verifiable & Observable Telemetry)**:
  - `nextCursor` emission strictly matches underlying data availability. No simulated success or false pagination state.
- **Constitution Invariant 5 (Fixed Means Tested)**:
  - Automated reproduction tests demonstrate red failures on baseline and pass cleanly post-implementation.
- **Constitution Invariant 6 (Secrets Live in the Secret Store)**:
  - `N/A: Repository contains zero secrets, tokens, or credential stores.`
- **Constitution Invariant 7 (Contracts Are Versioned and Backward Compatible)**:
  - Preserves the existing `Event[]` route return shape when called without query parameters, establishing an exported constant `EVENTS_UNPAGINATED_SUNSET` and ISO-8601 sunset date (`2027-06-01T00:00:00Z`). Bumps `package.json` to minor version `0.10.0`.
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
    - `test/events.test.js`: ~175 lines (limit $\le 250$).
    - `test/export.test.js`: ~35 lines (limit $\le 250$).
- **02 Coding Practices §4 (Naming Conventions)**:
  - Functions: camelCase (`listEvents`, `clampPageSize`, `invalidCursorError`, `exportEventsCsv`).
  - Constants: UPPER_SNAKE_CASE (`DEFAULT_LIMIT`, `MAX_LIMIT`, `EVENTS_UNPAGINATED_SUNSET`, `COLUMNS`).
- **02 Coding Practices §5 (Error Handling)**:
  - Errors thrown at system boundaries with typed properties (`err.status = 400`, `err.message = 'invalid cursor'`) via `invalidCursorError()`.
- **02 Coding Practices §6 (Testing Expectations)**:
  - Co-located unit and integration tests under `test/` verifying functional logic, error boundaries, and multi-page exhaustion.
- **03 Documentation §1 & §5 (No God Docs & Inline Comments)**:
  - Inline code comments document the "why" of composite sorting (`createdAt` DESC, `id` DESC), the R1 backward-compatibility route branch, and the deprecation sunset constant.

## Standards & Compliance (12-Point Checklist)
- ★ **1. Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**: Council Lead authors specification; Chief Engineer verifies and executes; Chief Architect audits; Operator approves. Small, atomic commit with instant rollback capability.
- ★ **2. Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**: Strict boundary validation for `limit` and `cursor`. Base64url JSON deserialization wrapped in fail-closed error handling with status 400 via `invalidCursorError()`.
- ★ **3. Software Supply Chain (SLSA, SBOM, Sigstore)**: Zero new external packages. Built entirely with Node.js standard built-ins (`Buffer`, `node:test`, `node:assert/strict`). Minor version bump to `0.10.0` in `package.json`.
- ★ **4. Testing & Release Engineering (Test Pyramid, ISO/IEC 25010)**: Red-first regression tests, deterministic test suites without sleeps or wall-clock dependencies, 100% pass gate on `npm test`.
- ★ **5. Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**: Multi-tenant data isolation enforced by `orgId`. Full audit export integrity maintained for compliance reviews.
- ★ **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: All requirements use MUST/SHALL, given/when/then acceptance criteria, and cite exact baseline files.
- **7. Reliability & Operability (Google SRE, OpenTelemetry)**: Payloads bounded to 200 records; invalid inputs throw status 400; prevents memory exhaustion. (Prometheus metrics and log aggregators are N/A; out of scope for this library).
- **8. Progressive Delivery & Migration Safety**: Additive route design per Ruling R1; unpaginated path remains in place until `2027-06-01T00:00:00Z` via exported `EVENTS_UNPAGINATED_SUNSET`; reversible with zero persistent data risk.
- **9. Accessibility & Internationalization**: `POINT 9: N/A — Headless backend REST API; no graphical or HTML presentation layer.`
- **10. API & Contract Integrity (SemVer, OpenAPI, RFC 9457)**: Additive evolution matching `listUsers` conventions; formal deprecation constant and sunset timeline; consistent error taxonomy.
- **11. Performance & Cost (FinOps)**: Memory consumption bounded to $O(k)$ ($k \le 200$) for paginated responses; eliminates potential gateway timeouts for paginated callers.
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
- `test('handles identical timestamps deterministically with id DESC')`:
  - Seed 5 events with identical `createdAt: 5000` and IDs `evt_00000001`..`evt_00000005`.
  - Page through with `limit: 2`.
  - Verify strict ordering: `evt_00000005`, `evt_00000004`, `evt_00000003`, `evt_00000002`, `evt_00000001` with zero duplicates or omissions.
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
  - Seed 5 events for `org_1` (IDs `evt_00000001`..`evt_00000005`).
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' }, { limit: '2' })`.
  - Assert result has 2 items (`evt_00000005`, `evt_00000004`) and non-null `nextCursor`.
  - Call route again with `{ limit: '2', cursor: first.nextCursor }`.
  - Assert page 2 contains items 3 and 4 (`evt_00000003`, `evt_00000002`) and non-null `nextCursor`.
  - Call route again with `{ limit: '2', cursor: second.nextCursor }`.
  - Assert page 3 contains item 5 (`evt_00000001`) with `nextCursor: null`.
  - Call route with `{ cursor: first.nextCursor }` without `limit`: assert it returns remaining items (`evt_00000003`, `evt_00000002`, `evt_00000001`) with `nextCursor: null` (defaulting to limit 50).
  - Call route with `{ limit: '' }`: assert it returns envelope with 5 items (clamped/defaulted to 50) and `nextCursor: null`.
  - Call route with `{ cursor: 'invalid!cursor' }`: assert it throws `err.status === 400`.
- `test('routes return full array when query omitted')`:
  - Seed at least 401 events for `org_1`, including tied `createdAt` timestamps spanning page boundaries (e.g. events 199 to 202), and seed `org_2` noise events.
  - Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` with no query argument.
  - Assert `Array.isArray(body)` is true.
  - Assert `body.length === 401`.
  - Assert zero events belonging to `org_2` appear.
  - Assert items appear in exact reverse-chronological and tie-breaker order (`createdAt` DESC, `id` DESC) with zero duplicates and zero omissions across the 3 exhausted pages.
- `test('exports valid unpaginated route sunset date constant')`:
  - Assert `EVENTS_UNPAGINATED_SUNSET === '2027-06-01T00:00:00Z'`.
  - Assert `Number.isNaN(Date.parse(EVENTS_UNPAGINATED_SUNSET)) === false`.
- `test('isolates events by organization')`:
  - Seed events for `org_1` and `org_2`.
  - Verify querying `org_1` returns zero events belonging to `org_2`.

### Automated Export Test Suite (`test/export.test.js`)
- `test('exports the audit trail as CSV across page boundaries')`:
  - Seed 205 events for `org_1`.
  - Execute `exportEventsCsv(db, 'org_1')`.
  - Assert returned CSV string contains the header row plus exactly 205 comma-separated event rows in newest-first order.

## Traceability
| Requirement ID | Specification Description | Proving Automated Test Case |
|---|---|---|
| **FR-1** | Shared pagination constants and clamp helper | `test/users.test.js` -> `pages through users` & `test/events.test.js` -> `enforces limit clamping` |
| **FR-2** | Unified cursor error factory `invalidCursorError()` | `test/events.test.js` -> `fails closed on malformed cursors with status 400` |
| **FR-3** | Envelope `{ items, nextCursor }` and default limit | `test/events.test.js` -> `pages through events newest first` |
| **FR-4** | Clamping bounds ($1 \le \text{size} \le 200$) with $\ge 250$ events seeded | `test/events.test.js` -> `enforces limit clamping` |
| **FR-5** | Newest-first sorting with `id` DESC tie-breaker | `test/events.test.js` -> `handles identical timestamps deterministically with id DESC` |
| **FR-6** | Fail-closed cursor validation (status 400 via factory) | `test/events.test.js` -> `fails closed on malformed cursors with status 400` |
| **FR-7** | Additive route handler (`listUsers` parameter forwarding parity) | `test/events.test.js` -> `routes forward query and round-trips cursor` & `test/events.test.js` -> `routes return full array when query omitted` |
| **FR-8** | Sunset constant export (`EVENTS_UNPAGINATED_SUNSET`) and SemVer bump | `test/events.test.js` -> `exports valid unpaginated route sunset date constant` & `package.json` |
| **FR-9** | Exhaustive multi-page CSV export (>200 events) | `test/export.test.js` -> `exports the audit trail as CSV across page boundaries` |
| **FR-10** | Multi-tenant organization isolation | `test/events.test.js` -> `isolates events by organization` & `test/events.test.js` -> `routes return full array when query omitted` |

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
   - Calls to `GET /orgs/:orgId/events` with `limit` or `cursor` query parameters return the standardized `{ items, nextCursor }` envelope, providing immediate timeout relief and bounded memory overhead.
   - Calls without query parameters continue to return the full unpaginated `Event[]` array (assembled by exhausting `listEvents` internally).
   - **Performance Reality**: Exhausting pages in memory incurs $O((N^2/\text{size}) \log N)$ compute. Legacy no-query callers receive no timeout relief until they opt in by supplying `limit` or `cursor`.
   - An explicit sunset date of **`2027-06-01T00:00:00Z`** is established and exported via `EVENTS_UNPAGINATED_SUNSET` in `src/routes.js`. `package.json` is bumped to minor version `0.10.0`.
2. **Shared Pagination Infrastructure (Constitution Invariant 1)**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, and `clampPageSize(limit)` are extracted into a shared module `src/pagination.js`.
   - `src/users.js` re-exports these constants, preserving its public contract and test stability.
3. **Unified Cursor Error Factory & Fail-Closed Validation (Constitution Invariants 1 & 2)**:
   - `invalidCursorError()` is exported from `src/cursor.js`, creating an `Error('invalid cursor')` with `status = 400`.
   - Used identically in `decodeCursor` and `listEvents` to eliminate duplicate error construction.
   - Decoded cursors are strictly validated in `listEvents` (must be a non-null object with `id` starting with `'evt_'` and a finite numeric `createdAt`). Corrupted base64, null literals (`'bnVsbA'`), empty objects (`'e30'`), primitive numbers (`'MQ'`), `{ id }`-only cursors, and foreign `usr_` cursors immediately throw with `status: 400`.
4. **Deterministic Ordering**:
   - Events are sorted newest-first (`createdAt` DESC) with a secondary tie-breaker on `id` DESC (`b.id < a.id ? -1 : b.id > a.id ? 1 : 0`), preventing skipped records or duplicates during concurrent imports.
5. **Route Argument Forwarding Parity with `listUsers`**:
   - `src/routes.js` accepts `(db, { orgId }, query = {})` and forwards arguments using `query.limit ? Number(query.limit) : undefined`, ensuring identical defaulting behavior (e.g. `{ limit: '' }` defaults to 50 items).
6. **Complete Compliance CSV Export**:
   - `exportEventsCsv` in [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/export.js) walks `listEvents` with `limit: MAX_LIMIT` across all pages until completion, guaranteeing 100% data fidelity for compliance audits.

## Architectural Integrity & Safety Guarantees
- **Strict Invariant Compliance**: Directly honors all 9 Constitution Invariants and Project Engineering Standards (00 Manifest and 02 Coding Practices).
- **Zero New Dependencies**: Implemented purely using Node.js built-in runtime modules.
- **Red-First Automated Verification**: Comprehensive reproduction, unit, edge-case, and multi-page regression tests in `test/events.test.js` and `test/export.test.js`.
- **Immediate Reversibility**: Stateless application change with zero database migrations; instant rollback via `git revert`.

## Council Deliberation & Sign-Off Status
- **Council Lead (Principal PM & Staff Systems Co-Pilot)**: Deliberation Round 3 draft revisions completed; all 9 Chief Engineer objections adopted in full with verified codebase evidence.
- **Chief Engineer (Claude Code)**: Issued `VERDICT: SHIP WITH CHANGES` with 9 open objections in Round 2; Draft v3 addresses and resolves all 9 objections.
- **Chief Architect (Grok)**: Binding Ruling R1 incorporated into the specification.

The specification is complete, empirically grounded, and ready for council review and final operator sign-off.


## The Lead's Response to Your Previous Objections
# Response to Objections

The Council Lead has reviewed the Chief Engineer's Round 2 review (`VERDICT: SHIP WITH CHANGES, OPEN OBJECTIONS: 9`). Every objection has been empirically evaluated in the repository worktree (`7f398b9484feb2db49dbd91e150c0bdd5fec5416`) on Node.js `v26.10.0`. All 9 objections are adopted in full, with corresponding updates incorporated into Draft v3 below:

1. **Objection 1 (Performance NFR and Cost Formula on No-Query Path)**:
   - *Adopted*: The Council Lead confirms the empirical benchmark and complexity analysis. Under Chief Architect Ruling R1, walking `listEvents` across $P = \lceil N/\text{size} \rceil$ pages in memory re-filters and re-sorts remaining events on each step, resulting in a computational complexity of $\sum_{k=0}^{P-1} O((N - k \cdot \text{size}) \log (N - k \cdot \text{size})) \approx O\left(\frac{N^2}{\text{size}} \log N\right)$ compared to the baseline single scan of $O(N \log N)$ ([src/events.js:5-7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/events.js#L5-L7)).
   - The reproducible benchmark command (`node -e '...'`) and measured execution times (for 100k events: ~620–660 ms distinct timestamps, ~959 ms tied timestamps vs 1.9–2.0 ms baseline; for 10k events: ~7.5–7.9 ms vs 0.26–0.46 ms baseline) are formally documented in the PRD's Non-Functional Requirements and Risk 4, labeled as machine-specific and non-gating.
   - The Executive Overview, Problem Statement, Success Metrics, and Risk 4 now explicitly state that legacy no-query callers receive **zero timeout relief** and incur an in-memory compute regression until they migrate to supplying `limit` or `cursor` query parameters.

2. **Objection 2 (Route Round-Trip Test Assertion)**:
   - *Adopted*: In `test/events.test.js`, the second call in the pagination round-trip test has been updated to explicitly supply `{ limit: '2', cursor: first.nextCursor }`, proving that page 2 returns items 3 and 4 with a non-null `nextCursor`. A subsequent call with `{ limit: '2', cursor: second.nextCursor }` is added to prove page 3 returns item 5 with `nextCursor: null`. Additionally, a test step verifies that calling with `{ cursor: first.nextCursor }` without `limit` correctly defaults to `DEFAULT_LIMIT = 50`, returning all remaining items (3, 4, 5) with `nextCursor: null`.

3. **Objection 3 (No-Query Multi-Page Exhaustion Test Specification)**:
   - *Adopted*: `test('routes return full array when query omitted')` is explicitly added to the Automated Test Suite list and Traceability table. The test specification requires seeding at least 401 events for `org_1` (guaranteeing $\ge 3$ pages at `MAX_LIMIT = 200`), introduces tied `createdAt` timestamps spanning page boundaries, and adds `org_2` noise events. It asserts that `Array.isArray(body)` is true, `body.length === 401`, zero `org_2` events are returned, and all events appear in exact `createdAt` DESC, `id` DESC order with zero duplicates or omissions.

4. **Objection 4 (Limit Clamping Test Seed Specification)**:
   - *Adopted*: `test('enforces limit clamping')` in `test/events.test.js` is updated to explicitly require seeding at least 250 events for `org_1`, ensuring that `limit: 500` clamping to 200 items and default limit yielding 50 items are empirically observable and strictly proven.

5. **Objection 5 (Route Query Parameter Forwarding Parity with `listUsers`)**:
   - *Adopted*: The route handler signature and invocation in `src/routes.js` are updated to match [src/routes.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L8) exactly. The handler accepts `(db, { orgId }, query = {})` and branches on `query.limit !== undefined || query.cursor !== undefined`. When present, it forwards arguments via `limit: query.limit ? Number(query.limit) : undefined, cursor: query.cursor || null`. This ensures `{ limit: '' }` forwards `undefined` and defaults to 50 items. An automated test proving `{ limit: '' }` returns the envelope with 50 items is added to the test plan.

6. **Objection 6 (Deprecation Constant Artifact, Test, and SemVer Bump)**:
   - *Adopted*: `src/routes.js` defines and exports `EVENTS_UNPAGINATED_SUNSET = '2027-06-01T00:00:00Z'` with an accompanying JSDoc `@deprecated` notice. `test/events.test.js` adds `test('exports valid unpaginated route sunset date constant')` asserting the value and valid ISO-8601 parsing. `package.json` specifies a minor version bump from `0.9.0` to `0.10.0` (reflecting an additive, backward-compatible feature under SemVer). The PRD explicitly documents that because route handlers return body payloads directly ([src/routes.js:5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree/src/routes.js#L5)), this repository cannot deliver in-band HTTP `Sunset` or `Deprecation` response headers.

7. **Objection 7 (Accurate Council Deliberation Status in Executive Summary)**:
   - *Adopted*: The Council Deliberation & Sign-Off Status section in `# Executive Summary` has been updated to reflect the factual state: Round 3 deliberation incorporates resolutions for all 9 Chief Engineer objections from Round 2 (`VERDICT: SHIP WITH CHANGES, OPEN OBJECTIONS: 9`), alongside Chief Architect Binding Ruling R1.

8. **Objection 8 (Correction of Verification Gates and SOC 2 Citation)**:
   - *Adopted*: In `## Unverified Claims`, the Operator's timeout claim is reclassified as unverifiable within this repository (`Gate: N/A: Production telemetry external to repository`). The verification gate for `src/export.js:7-8` is reworded to "Export completeness across page boundaries verified in `test/export.test.js`." In Non-Functional Requirements, the incorrect reference to "SOC 2 Trust Services Criteria (CC8.1)" has been removed from the Data Privacy & Governance section.

9. **Objection 9 (Single-Source-of-Truth Cursor Error Factory)**:
   - *Adopted*: In accordance with Constitution Invariant 1, `src/cursor.js` defines and exports `invalidCursorError()`, constructing an `Error('invalid cursor')` with `status = 400`. `decodeCursor` uses this factory, and `src/events.js` imports and invokes `throw invalidCursorError();` for all schema validation failures, eliminating duplicate error construction and preventing message/status drift.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Does the Operator's instruction to match listUsers authorise a non-additive change to the GET /orgs/:orgId/events response, from Event[] to { items, nextCursor }? If not, which §7-compliant shape is required?
  RULING: No. With neither limit nor cursor, GET /orgs/:orgId/events MUST return a JSON array of every event for that org, built by exhausting listEvents until nextCursor === null; with limit or cursor present, it MUST return exactly { items, nextCursor } using the listUsers limits (DEFAULTLIMIT = 50, MAXLIMIT = 200, clamp Math.min(Math.max(1, limit | 0), MAXLIMIT)). listEvents MUST return that envelope, exportEventsCsv MUST walk it to completion, the PRD MUST name an ISO-8601 sunset and MUST state that the no-query path stays unbounded until then, this change MUST leave the no-query array in place, and tests MUST assert the no-query body is an array of every org event and that a limit or cursor query returns the envelope. — Constitution §7 requires a published interface to change additively, with a deprecation path and a sunset timeline, so matching listUsers defines the opt-in pagination contract while the existing array response stays in force until that sunset. A shortened bare array would omit audit events and still look like the old contract (Invariant 4, verifiable telemetry).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GSDqyC/h/projects/app-32212858/worktree) is a clean, read-only checkout at commit 7f398b9484feb2db49dbd91e150c0bdd5fec5416. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.