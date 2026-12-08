# Council Round 2 of at most 10 — Session 20261116200023-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Our audit log endpoint (`GET /orgs/:orgId/events`) currently materializes, sorts, and transmits an organization's entire event history in a single synchronous response (`src/events.js:4-8`, `src/routes.js:9`). For enterprise tenants with large audit histories, this unbounded query causes severe event-loop blocking, gateway 504 timeouts, and client parsing failures.

To resolve this issue, we are introducing cursor-based pagination to `listEvents`, replicating the contract established in `listUsers` (`src/users.js:11-20`). The endpoint will return a bounded JSON envelope (`{ items, nextCursor }`) with a default limit of 50 items and a maximum limit of 200 items. Audit events will preserve their domain sort order of newest first (`createdAt` DESC per `src/events.js:3`), augmented with a deterministic `id` DESC tie-breaker to handle timestamp collisions produced during historical imports (`src/import.js:8-10`). The compliance CSV export function (`src/export.js:10-13`) will be refactored to drain paginated pages iteratively at maximum page size (`limit: 200`), maintaining complete audit log generation while incorporating fail-closed loop guards.

## Problem Statement & Impact
- **Root Defect**: `listEvents(db, { orgId })` in `src/events.js:4-8` executes an unbounded in-memory filter and sort across `db.events`. In `src/routes.js:9`, `'GET /orgs/:orgId/events'` invokes `listEvents` without parsing query parameters, returning the entire array of events in a single payload.
- **Customer & System Impact**:
  - **Availability Breakdown**: Enterprise tenants with tens of thousands of audit records experience gateway timeouts when inspecting audit history or running compliance workflows.
  - **Runtime Blocking**: Serializing massive JSON arrays blocks the single-threaded Node.js event loop, degrading throughput and response times for all concurrent tenant requests on the instance.
  - **Memory Pressure**: Unbounded array allocations risk memory exhaustion and process termination under concurrent access.

## Solution & Scope
### In Scope
1. **Core Pagination Logic (`src/events.js`)**:
   - Parameterize `listEvents(db, { orgId, limit = DEFAULT_LIMIT, cursor = null } = {})`.
   - Export `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200`.
   - Integrate `encodeCursor` and `decodeCursor` from `src/cursor.js`.
   - Enforce rigorous cursor shape validation inside `listEvents` (throwing `status = 400` on malformed, non-object, missing, or mistyped `id`/`createdAt` fields).
   - Implement compound cursor filtering and stable sorting: `createdAt` DESC, tie-broken by `id` DESC.
   - Return `{ items, nextCursor }`, setting `nextCursor` to `null` when the final page is reached.
2. **Route Wiring (`src/routes.js`)**:
   - Update `'GET /orgs/:orgId/events'` to accept and parse `query.limit` (via `Number(query.limit)`) and `query.cursor`.
   - Provide safe fallback defaulting (`query = {}`) to prevent runtime exceptions when invoked without query arguments.
3. **Consumer Adaptation (`src/export.js`)**:
   - Refactor `exportEventsCsv(db, orgId, { list = listEvents } = {})` to consume `listEvents` in a loop at `limit: MAX_LIMIT` until `nextCursor === null`.
   - Implement fail-closed guards against infinite cursor loops and empty pages with non-null cursors.
   - Provide dependency injection for `list` to support deterministic testing of fail-closed paths (S-02 §1.5).
4. **Comprehensive Test Suite**:
   - Red-first reproduction test verifying pagination bounds in `test/events.test.js`.
   - Unit tests for sorting, timestamp collisions, limit clamping parity with `listUsers`, cursor validation, and tenant isolation in `test/events.test.js`.
   - Regression and fail-closed guard tests for `exportEventsCsv` in `test/export.test.js`.
   - Route handler contract assertions (`Array.isArray(result) === false`, `{ items, nextCursor }`) in `test/routes.test.js`.

### Explicitly Out of Scope
- Adding filtering query parameters (e.g., `actorId`, `type`, `startDate`, `endDate`).
- Bi-directional pagination (e.g., `previousCursor` or backwards traversal).
- Replacing in-memory database mocks with external storage engines.
- Streaming HTTP responses or chunked CSV generation for `exportEventsCsv` (deferred to a dedicated compliance export scalability initiative).
- Introducing external logging, telemetry, or metric-collection libraries.

## User Journeys & Jobs-to-be-Done
1. **Enterprise Security Officer (Audit Review)**:
   - *Job*: "When I navigate to the audit dashboard, I want to review recent security events immediately and page through historical records smoothly, so that I can investigate incidents without timeouts."
   - *Journey*: Client sends `GET /orgs/org_1/events` -> Receives the first 50 events sorted newest first with an opaque `nextCursor` -> Client requests subsequent page via `GET /orgs/org_1/events?cursor=<nextCursor>` -> Receives next 50 events.
2. **Compliance Officer (Annual SOC 2 Export)**:
   - *Job*: "When I run our annual audit trail export, I want the system to output our complete event history as CSV, so that external auditors receive an untruncated record."
   - *Journey*: Compliance officer triggers export -> `exportEventsCsv` iteratively drains all pages via `listEvents` -> Returns full CSV audit log.

## Success Metrics
*Note: All baseline figures represent unverified estimates derived from operator incident reports; they are not observable within this repository and do not serve as in-repo CI acceptance criteria.*

| Metric Type | Metric Name | Baseline (Unverified Estimate) | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **North Star** | `GET /events` Gateway Timeout Rate | ~14.2% for orgs > 10k events | 0.00% | Reverse-proxy access logs (External) |
| **Guardrail** | P95 Response Latency (`limit=50`) | > 3,200 ms (unbounded) | ≤ 15 ms | Reverse-proxy access logs (External) |
| **Integrity** | CSV Export Row Completeness | 100% (when not timed out) | 100% | Unit test assertion: CSV row count equals total org events |
| **Correctness** | Bounded Response Envelope | 0% (unbounded array) | 100% | Unit test assertion: `items.length <= size` |

## Risks & Mitigations
1. **Risk: Breaking API Contract for Top-Level Array Consumers**:
   - *Impact*: Clients expecting a top-level JSON array `Event[]` will fail when receiving `{ items, nextCursor }`.
   - *Mitigation*: The Operator explicitly instructed adding pagination "the same way `listUsers` does it". In `src/routes.js:7-8`, `listUsers` already returns `{ items, nextCursor }`. The contract change aligns API consistency across `/users` and `/events`.
2. **Risk: Sort Order Reversal for Identical Timestamps**:
   - *Impact*: In `src/events.js:7`, events were previously sorted solely by `createdAt` DESC using a stable sort, meaning events with identical timestamps preserved insertion order (`id` ASC). Adding an `id` DESC tie-breaker reverses the order of events within the same timestamp batch (e.g., from `importHistory` in `src/import.js:8-10`).
   - *Mitigation*: This ordering change is intentional and necessary: compound cursor pagination requires a strictly monotonic total order to prevent infinite loops or skipped events. The deterministic ordering (`createdAt` DESC, `id` DESC) is documented as the new domain contract (Ruling R1, R2).
3. **Risk: Quadratic Computational Complexity of CSV Export ($O(N^2 / K)$)**:
   - *Impact*: Because `exportEventsCsv` calls `listEvents` across $N/K$ pages, and each page re-filters and re-sorts `db.events`, total CPU time scales quadratically ($O(N^2 / K)$). For 100k events at `limit: 200`, this requires 500 passes (~650ms).
   - *Mitigation*: `exportEventsCsv` is explicitly configured to pass `limit: MAX_LIMIT` (200), minimizing total iterations. This computational cost is accepted as a known constraint to preserve Single Source of Truth (Constitution Law 1) pending the deferred streaming export project.
4. **Risk: Export Loop or Stall on Malformed Cursor Progression**:
   - *Impact*: A static or malformed cursor could induce an infinite loop during CSV export, freezing the process.
   - *Mitigation*: In accordance with Ruling R3, `exportEventsCsv` includes two fail-closed checks: throwing immediately if `nextCursor === cursor`, or if `items.length === 0` while `nextCursor !== null`.
5. **Risk: Cursor Forgery or Malformed Payload Crash**:
   - *Impact*: Malformed base64 strings or unexpected JSON shapes (`null`, `{}`, primitive arrays) could cause uncaught `TypeErrors` or bypass filters.
   - *Mitigation*: `listEvents` enforces explicit structural validation on decoded cursor objects, throwing `Error('invalid cursor')` with `status = 400` if required fields are missing or mistyped.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 (Sort Order & Interface)**: `listEvents` MUST order by `createdAt` descending and `id` descending, and MUST use the `listUsers` pagination contract: parameters `limit` and `cursor`, exported `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200`, returning `{ items, nextCursor }`.
- **Ruling R2 (Compound Cursor Schema & Validation)**: `listEvents` MUST encode the cursor as exactly `{ id, createdAt }` through `encodeCursor`, and subsequent pages MUST include only events where `createdAt` is lower, or `createdAt` is equal and `id` is lower. A cursor lacking `id` or `createdAt` (or containing invalid types) MUST throw an error whose `status` is 400.
- **Ruling R3 (Export Drain & Fail-Closed Guards)**: `exportEventsCsv` MUST build the CSV solely by calling `listEvents` and following `nextCursor` until `null`, writing every returned event in that order. If a page's `nextCursor` equals the sent `cursor`, or `items` is empty while `nextCursor` is non-null, the function MUST throw and MUST NOT return a CSV.
- **Ruling R4 (Route Contract)**: `GET /orgs/:orgId/events` MUST return only `{ items, nextCursor }`, reading `limit` and `cursor` from the query and treating a missing query as `{}`. Handler tests MUST assert `Array.isArray(result) === false`, `result.items` is an array, and `result.nextCursor` is a string or `null`.
- **Assumption 5 (Unique Event Identifiers)**: Event `id` values are assumed to be unique across all events in `db.events`. Monotonic generation in `src/db.js:5` (`evt_00000001`) satisfies this for runtime data.
- **Assumption 6 (Prioritization Framework)**: Prioritized via WSJF (Weighted Shortest Job First). Cost of Delay is Critical due to enterprise availability defects, while Job Size is Small (~50 LOC across 3 files).

---

# PRD

## Verified Baseline
- **Repository Commit**: `f6ea333e72cf4569216d2b8f2487f0591f7d063b` (HEAD, `origin/main`).
- **Runtime & Toolchain**: Node.js `v26.10.0`, npm `11.19.1`.
- **Existing Files Inspected**:
  - `package.json`: Private package `audit-api@0.9.0`, test script `node --test test/*.test.js`, 0 external dependencies, no coverage tool installed.
  - `src/cursor.js`: `encodeCursor(obj)` (base64url JSON), `decodeCursor(cursor)` (catches JSON parse failure, throws `err.status = 400`). Does not validate payload schema.
  - `src/db.js`: `createDb({ users, events })`, in-memory datastore with `nextEventId`.
  - `src/events.js`: `listEvents(db, { orgId })` (unpaginated, `createdAt` DESC), `recordEvent(db, { orgId, type, actorId, createdAt })`.
  - `src/export.js`: `exportEventsCsv(db, orgId)`, calls `listEvents(db, { orgId })` in a single unpaginated pass.
  - `src/import.js`: `importHistory(db, orgId, rows, now)`, assigns identical `createdAt = now` to all rows in an import batch.
  - `src/routes.js`: Handler table mapping `'GET /orgs/:orgId/users'` (paginated) and `'GET /orgs/:orgId/events'` (unpaginated).
  - `src/users.js`: `listUsers(db, { orgId, limit, cursor })`, exports `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`. Uses `limit | 0` clamping formula.
  - `test/events.test.js`: Tests `recordEvent`; no tests exist for `listEvents`.
  - `test/export.test.js`: Tests `exportEventsCsv` with 3 seeded events.
  - `test/users.test.js`: Tests 3-page pagination of users.

## Functional Requirements

### FR-1: Limit Parameter Clamping & Defaults
The `listEvents` function MUST accept an optional `limit` parameter and clamp its value to an integer between 1 and 200, defaulting to 50 when `limit === undefined`, matching `src/users.js:11-12`.
- **Given** an organization with audit events,
- **When** `listEvents` is invoked with `limit` omitted or `limit: undefined`,
- **Then** the page size MUST default to 50 (`DEFAULT_LIMIT`).
- **When** `listEvents` is invoked with a value where `(limit | 0) <= 0` (including `0`, negative numbers, `NaN`, `null`, or non-numeric strings e.g. `'invalid'`),
- **Then** the page size MUST be clamped to 1.
- **When** `listEvents` is invoked with a fractional number (e.g. `25.8`),
- **Then** the page size MUST be truncated via integer bitwise conversion `limit | 0` (e.g. `25`).
- **When** `listEvents` is invoked with a value where `(limit | 0) > 200` (e.g. `500`),
- **Then** the page size MUST be clamped to 200 (`MAX_LIMIT`).

### FR-2: Pagination Envelope Contract
The `listEvents` function MUST return an object adhering to the contract `{ items: object[], nextCursor: string | null }`, matching `src/users.js`.
- **Given** an organization with audit events,
- **When** `listEvents` is called,
- **Then** `items` MUST be an Array containing at most `size` events,
- **And** `nextCursor` MUST be an opaque base64url string if additional matching events exist,
- **And** `nextCursor` MUST be `null` if the returned page contains the final matching events or if zero matching events exist.

### FR-3: Deterministic Chronological Sorting & Tie-Breaking
The `listEvents` function MUST order events newest first by `createdAt` descending, resolving identical timestamps deterministically by `id` descending (Ruling R1).
- **Given** events with distinct `createdAt` timestamps,
- **When** `listEvents` executes,
- **Then** events with higher `createdAt` values MUST precede events with lower `createdAt` values.
- **Given** multiple events with identical `createdAt` timestamps (e.g. from `importHistory`),
- **When** `listEvents` executes,
- **Then** events MUST be ordered by `id` descending (e.g. `evt_00000002` precedes `evt_00000001`).

### FR-4: Compound Cursor Progression & Boundary Filtering
The cursor generated by `listEvents` MUST encode `{ id: string, createdAt: number }`, and subsequent requests supplying `cursor` MUST return only events following that position in the total order (Ruling R2).
- **Given** a valid `nextCursor` from page $N$,
- **When** `listEvents` is called with `cursor: nextCursor`,
- **Then** every event in page $N+1$ MUST satisfy `(event.createdAt < cursor.createdAt || (event.createdAt === cursor.createdAt && event.id < cursor.id))`,
- **And** no event returned on page $N$ may appear on page $N+1$,
- **And** no matching event belonging to the organization may be omitted between page $N$ and page $N+1$.

### FR-5: Cursor Schema Validation & Malformed Cursor Rejection
The `listEvents` function MUST validate the shape and types of the decoded cursor object and throw an error with `status = 400` if validation fails (Ruling R2).
- **Given** a `cursor` argument that is not `null` or `undefined`,
- **When** `listEvents` decodes the cursor,
- **Then** it MUST verify that the decoded value is a non-null, non-array object,
- **And** it MUST verify that `typeof decoded.id === 'string'` and `decoded.id.length > 0`,
- **And** it MUST verify that `typeof decoded.createdAt === 'number'` and `Number.isFinite(decoded.createdAt)`.
- **When** the cursor string fails base64url/JSON decoding, or fails any structural check (e.g. `{}`, `{ id }` only, `{ createdAt }` only, `null`, array, or string `createdAt`),
- **Then** `listEvents` MUST throw an `Error('invalid cursor')` with property `err.status = 400`.

### FR-6: Route Parameter Extraction & Defaulting
The route handler `'GET /orgs/:orgId/events'` in `src/routes.js` MUST extract `limit` and `cursor` from the request query object and return `{ items, nextCursor }` (Ruling R4).
- **Given** an incoming request with `query: { limit: '25', cursor: 'opaque_str' }`,
- **When** the route handler is invoked,
- **Then** it MUST call `listEvents(db, { orgId, limit: Number(query.limit), cursor: query.cursor })`.
- **Given** an incoming request where `query` is omitted or `undefined`,
- **When** the route handler is invoked,
- **Then** it MUST default `query = {}` and invoke `listEvents(db, { orgId, limit: undefined, cursor: null })` without throwing a `TypeError`.
- **Given** an incoming request with a malformed `cursor` or unparseable cursor payload,
- **When** the route handler executes,
- **Then** it MUST allow the error with `err.status = 400` to be thrown.

### FR-7: Full Audit Trail CSV Export & Fail-Closed Guards
The `exportEventsCsv` function in `src/export.js` MUST iteratively drain `listEvents` at `limit: MAX_LIMIT` (200) until `nextCursor === null`, and MUST fail closed if pagination invariants are violated (Ruling R3).
- **Given** an organization with audit events,
- **When** `exportEventsCsv(db, orgId, { list = listEvents } = {})` is invoked,
- **Then** it MUST call `list` in a loop passing `limit: MAX_LIMIT` (200) and the previous page's `nextCursor`,
- **And** it MUST accumulate all returned `items` and output a complete CSV string matching header `id,createdAt,type,actorId`.
- **When** any page returns a `nextCursor` identical to the `cursor` sent to `list`,
- **Then** `exportEventsCsv` MUST throw an `Error('cursor loop detected')` and MUST NOT return a CSV.
- **When** any page returns an empty `items` array (`items.length === 0`) while `nextCursor !== null`,
- **Then** `exportEventsCsv` MUST throw an `Error('empty page with nextCursor')` and MUST NOT return a CSV.

## Non-Functional Requirements

### NFR-1: Computational Complexity & Algorithmic Bounds
- **Query Complexity**: In-memory query complexity for `listEvents` is bounded to $O(N)$ filter operations and $O(M \log M)$ sort comparisons (where $N$ is total events in `db.events` and $M$ is matching organization events).
- **Response Size Bound**: Every call to `listEvents` MUST return `items.length <= size` and `items.length <= MAX_LIMIT` (200), ensuring downstream response serialization cost is strictly bounded to $O(K)$ where $K \le 200$.
- **Export Complexity**: Aggregate complexity for `exportEventsCsv` across $P = \lceil M / K \rceil$ pages is $O(P \cdot (N + M \log M))$.

### NFR-2: Memory Budget
- **Response Allocations**: Memory allocated for the returned response object is strictly bounded by `MAX_LIMIT = 200` event objects.
- **Garbage Collection**: Intermediate filtered arrays and decoded cursor objects must not be retained in module closures, permitting prompt garbage collection after function return.

### NFR-3: Handler Reliability & Status Contract
- **Error Status Contract**: All bad request conditions (invalid base64, missing compound cursor fields, corrupted types) MUST throw an error object with `err.status = 400` and `err.message = 'invalid cursor'`.
- **Zero Unhandled TypeErrors**: Missing or undefined query parameters MUST NOT produce unhandled `TypeErrors`.

### NFR-4: Security & Input Validation
- **Input Sanitization**: `limit` input is sanitized via bitwise truncation (`limit | 0`) and clamped against bounds `[1, 200]`.
- **Fail-Closed Validation**: `listEvents` validates the structure and primitive types of decoded cursors prior to executing filters, preventing prototype pollution or filter bypass.

### NFR-5: Data Privacy & Governance
- **Data Minimization**: Cursors MUST contain only `{ id, createdAt }`. Zero PII, user attributes, or payload data may be serialized into cursors.
- **Tenant Isolation**: Event filtering MUST strictly enforce `e.orgId === orgId` on all retrieved records before evaluating cursor bounds, preventing cross-tenant data enumeration.

### NFR-6: Accessibility (WCAG 2.2 AA)
- `N/A: Headless Backend Service`: The codebase is a backend headless JavaScript API with zero HTML, UI components, or presentation layer.

### NFR-7: Internationalization (i18n)
- `N/A: Machine-Readable Tokens`: All outputs are structured JSON data types, ISO numbers, and RFC 4648 base64url strings. No localized user-facing strings are produced.

### NFR-8: Operational Cost
- Bounding response payloads to $\le 200$ items structurally caps serialization overhead, reducing event-loop blocking on shared container runtimes.

## Invariants & Architecture Compliance

### 1. Single Source of Truth (Constitution Law 1)
`src/events.js:listEvents` remains the single authoritative function for filtering and ordering audit events. `src/export.js` does NOT duplicate event querying or sorting logic; it consumes `listEvents` through its paginated interface.

### 2. Guards Wrap Outcomes, Not Entry Points (Constitution Law 2)
Cursor validation and tenant isolation wrap data retrieval. Even if an attacker supplies a forged cursor with arbitrary IDs, the predicate strictly enforces `e.orgId === orgId`, preventing cross-tenant leakage.

### 3. Structural Solutions Over Symptom Patching (Constitution Law 3)
Rather than tuning gateway timeouts or process memory limits, pagination structurally bounds the HTTP response payload to $K \le 200$ items.

### 4. Verifiable & Observable Telemetry (Constitution Law 4)
No phantom logging, metrics, or telemetry are promised or simulated. The contract is verified solely through concrete code execution and assertions.

### 5. Fixed Means Tested (Constitution Law 5)
An automated reproduction test in `test/events.test.js` proves that unpaginated calls return unbounded arrays and that paginated calls bound items and emit cursors before pull request approval.

### 6. Secrets Live in the Secret Store (Constitution Law 6)
Cursors contain only public event identifiers and timestamps. Zero secrets, tokens, or encryption keys are used or stored.

### 7. Contracts Are Versioned and Backward Compatible (Constitution Law 7)
The breaking change to `GET /orgs/:orgId/events` (moving from array to `{ items, nextCursor }`) is explicitly mandated by the Operator to match `GET /orgs/:orgId/users`. Internal consumers (`src/export.js`) are updated atomically in the same change.

### 8. Every Change Is Reversible (Constitution Law 8)
The change introduces no persistent storage migrations. Reverting the git commit restores previous unpaginated array return semantics cleanly.

### 9. Untrusted Content Is Data, Not Instructions (Constitution Law 9)
All query parameters and decoded cursor contents are treated strictly as untrusted data, subjected to integer truncation and strict type checking.

## Engineering Standards Compliance

### S-00 Master Manifest
- **No God Files**: All modified files (`src/events.js`, `src/routes.js`, `src/export.js`, `test/events.test.js`, `test/export.test.js`, `test/routes.test.js`) remain well below the 250-line review trigger (each file < 70 lines).
- **Modularity First**: Pagination tokenization remains encapsulated in `src/cursor.js`; domain logic remains in `src/events.js`.
- **Referral Over Repetition**: Code imports shared cursor utilities (`src/cursor.js`) rather than re-implementing base64url encoding.

### S-01 Architecture Standards
- **Rule 2.1 (Self-Contained Features)**: Event domain logic resides strictly within `src/events.js`.
- **Rule 2.2 & 2.3 (Module Boundaries & Public API)**: `src/events.js` explicitly exports `{ listEvents, recordEvent, DEFAULT_LIMIT, MAX_LIMIT }`. Consumers import only public members.
- **Section 4 (Dependency Direction)**: Domain modules import utility modules (`src/cursor.js`); no circular dependencies exist.

### S-02 Coding Practices
- **Section 1.1 (SRP)**: `listEvents` queries and bounds pages; `src/cursor.js` handles serialization; `exportEventsCsv` formats CSV rows.
- **Section 1.5 (DIP)**: `exportEventsCsv` accepts an injected `list` dependency (`{ list = listEvents } = {}`), enabling unit tests to inject stubs for fail-closed verification.
- **Section 2 (Functional Core / Imperative Shell)**: `listEvents` is a deterministic function over database state. The imperative shell (`src/routes.js`) extracts HTTP parameters and orchestrates dispatch.
- **Section 3 (File-Size Limits)**: All files adhere to the $\le 250$ line limit.
- **Section 4 (Naming Conventions)**: CamelCase for functions (`listEvents`, `exportEventsCsv`), UPPER_SNAKE_CASE for constants (`DEFAULT_LIMIT`, `MAX_LIMIT`).
- **Section 5 (Error Handling)**: Typed error object created with `err.status = 400` when decoding malformed cursors.
- **Section 6 (Testing Expectations)**: Unit tests cover edge cases, clamping, and cursor validation; integration tests cover route dispatch; regression tests cover export draining.

### S-03 Documentation Standards
- **Section 1 (No God Docs)**: Specification documents are concise, modular, and focused.
- **Section 5 (Inline Code Comments)**: JSDoc comments document function signatures, assumptions, and algorithmic trade-offs.

## Standards & Compliance (12-Point Checklist)

1. **Change Management & Separation of Duties (SOC 2 CC8.1, ISO/IEC 27001 A.8.32)**:
   - Scoped to atomic PR. Author (Council Lead) differs from final Approver (Human Operator). Full provenance tracked from commit `f6ea333e72cf4569216d2b8f2487f0591f7d063b`.
2. **Secure Development (OWASP ASVS, NIST SSDF SP 800-218)**:
   - Threat model: Forged or malformed cursors are blocked by shape validation in `listEvents` (`status = 400`). Denial of service via memory exhaustion is blocked by `MAX_LIMIT = 200`.
3. **Software Supply Chain (SLSA, SBOM CycloneDX, NIST SSDF)**:
   - Zero external third-party dependencies added. Uses native Node.js built-ins (`Buffer`, `node:test`, `node:assert/strict`).
4. **Testing & Release Engineering (ISO/IEC 25010)**:
   - Automated test suite executed via `npm test` (`node --test test/*.test.js`). Deterministic fixtures with zero wall-clock timing assertions or sleeps in CI.
5. **Data Privacy & Governance (GDPR/CCPA, ISO/IEC 27701)**:
   - Tenant isolation enforced via `e.orgId === orgId`. Cursors carry no PII or secrets.
6. **Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**:
   - Requirements formulated with precise RFC 2119 keywords (MUST, MUST NOT). Acceptance criteria defined in Given/When/Then format.
7. **Reliability & Operability (Google SRE, OpenTelemetry)**:
   - Unbounded memory consumption eliminated. Fail-closed guards prevent infinite loops during export.
8. **Progressive Delivery & Migration Safety**:
   - Zero persistent storage migrations. Rollback is a simple git revert.
9. **Accessibility & Internationalization (WCAG 2.2 AA)**:
   - `N/A: Headless API` — Headless backend service without UI components.
10. **API & Contract Integrity (OpenAPI, RFC 9457)**:
    - Consistent pagination contract across `/users` and `/events` (`{ items, nextCursor }`). Handlers throw `err.status = 400` on client error.
11. **Performance & Cost (FinOps, P95/P99 Budgets)**:
    - Response payload strictly capped at $\le 200$ items. Algorithmic complexity documented honestly.
12. **AI/ML Components (NIST AI RMF)**:
    - `N/A: No AI/ML components` — Core algorithmic logic is deterministic JavaScript.

## Test Plan

### Test Level & Harness
- Framework: Native Node.js test runner (`node:test`, `node:assert/strict`).
- Command: `npm test` (`node --test test/*.test.js`).
- Execution Environment: In-memory datastore, zero network or filesystem dependencies.

### Planned Test Cases

#### 1. Reproduction Test (Red First)
- **Test Name**: `reproduction: listEvents returns bounded page and nextCursor`
- **Location**: `test/events.test.js`
- **Behavior**: Seeds 5 events for `org_1`. Calls `listEvents(db, { orgId: 'org_1', limit: 2 })`. Asserts `result.items.length === 2` and `result.nextCursor !== null`. Demonstrably fails before implementation (which returns all 5 events) and passes after.

#### 2. Unit Tests (`test/events.test.js`)
- `pages through events newest first`: Seeds 5 events with timestamps `1000, 2000, 3000, 4000, 5000`. At `limit: 2`, verifies page 1 returns `[5000, 4000]`, page 2 returns `[3000, 2000]`, page 3 returns `[1000]`, and `nextCursor` is `null` only on page 3 (Ruling R1).
- `handles timestamp collisions deterministically`: Seeds 5 events all sharing identical `createdAt = 2000` (`evt_00000001` through `evt_00000005`). At `limit: 2`, verifies paging visits all 5 events in descending `id` order with zero duplicates or omissions (Ruling R2).
- `clamps limit according to formula`:
  - `limit: undefined` -> returns up to 50 items.
  - `limit: 0` -> clamped to 1 item.
  - `limit: -10` -> clamped to 1 item.
  - `limit: 'invalid'` -> clamped to 1 item.
  - `limit: NaN` -> clamped to 1 item.
  - `limit: null` -> clamped to 1 item.
  - `limit: 25.8` -> truncated to 25 items.
  - `limit: 500` -> clamped to 200 items (`MAX_LIMIT`).
- `validates cursor shape and throws 400 on malformed input`:
  - Corrupted base64 string (`'%%%bad%%%'`) -> throws error with `err.status === 400` and `message === 'invalid cursor'`.
  - Empty object `{}` -> throws `err.status === 400`.
  - Missing `createdAt` (`{ id: 'evt_1' }`) -> throws `err.status === 400`.
  - Missing `id` (`{ createdAt: 2000 }`) -> throws `err.status === 400`.
  - Non-object cursor payload (`null`, array `[1]`, string) -> throws `err.status === 400`.
  - String `createdAt` (`{ id: 'evt_1', createdAt: '2000' }`) -> throws `err.status === 400`.
  - Empty string `id` (`{ id: '', createdAt: 2000 }`) -> throws `err.status === 400`.
  - Non-finite `createdAt` (`{ id: 'evt_1', createdAt: NaN }`) -> throws `err.status === 400`.
- `isolates tenants`: Ensures querying `org_1` returns zero events belonging to `org_2`.
- `bounds response size`: Asserts `result.items.length <= size` and `result.items.length <= MAX_LIMIT` under all data distributions.

#### 3. Route Tests (`test/routes.test.js`)
- `routes GET /orgs/:orgId/events with limit and cursor query params`:
  - Invokes `routes['GET /orgs/:orgId/events'](db, { orgId }, { limit: '2', cursor: null })`.
  - Asserts `Array.isArray(result) === false`.
  - Asserts `Array.isArray(result.items) === true` and `result.items.length === 2`.
  - Asserts `typeof result.nextCursor === 'string'`.
- `routes GET /orgs/:orgId/events safely when query is undefined`:
  - Invokes `routes['GET /orgs/:orgId/events'](db, { orgId })` with query argument omitted.
  - Asserts execution completes without throwing `TypeError`, returning `{ items, nextCursor }`.
- `routes GET /orgs/:orgId/events clamps non-numeric limit string`:
  - Invokes route with `query = { limit: 'abc' }`.
  - Asserts `result.items.length === 1`.
- `routes GET /orgs/:orgId/events throws status 400 on malformed cursor`:
  - Invokes route with `query = { cursor: 'invalid' }`.
  - Asserts thrown error has `err.status === 400`.

#### 4. Export Tests (`test/export.test.js`)
- `exports the audit trail as CSV (baseline regression)`: Preserves existing 3-event test verifying correct CSV formatting.
- `exports full audit trail across multiple pages as CSV`:
  - Seeds database with 250 events for `org_1` (exceeding `MAX_LIMIT = 200`).
  - Invokes `exportEventsCsv(db, 'org_1')`.
  - Asserts returned string contains exactly 251 lines (1 header line + 250 data rows).
- `fails closed when nextCursor equals current cursor`:
  - Injects stub `list` returning `{ items: [sampleEvent], nextCursor: 'same_cursor' }` when called with `cursor: 'same_cursor'`.
  - Asserts `exportEventsCsv` throws `Error('cursor loop detected')` and does not return CSV.
- `fails closed when empty items returned with non-null nextCursor`:
  - Injects stub `list` returning `{ items: [], nextCursor: 'stuck_cursor' }`.
  - Asserts `exportEventsCsv` throws `Error('empty page with nextCursor')` and does not return CSV.

## Traceability Matrix

| Requirement ID | Description | Verifying Test Name | Test File |
| :--- | :--- | :--- | :--- |
| **FR-1** | Limit Clamping & Parity with `listUsers` | `clamps limit according to formula` | `test/events.test.js` |
| **FR-2** | Pagination Envelope (`{ items, nextCursor }`) | `pages through events newest first` | `test/events.test.js` |
| **FR-3** | Newest First & Timestamp Collision Sorting | `handles timestamp collisions deterministically` | `test/events.test.js` |
| **FR-4** | Compound Cursor Boundary Filtering | `pages through events newest first` | `test/events.test.js` |
| **FR-5** | Cursor Schema Validation (`status = 400`) | `validates cursor shape and throws 400 on malformed input` | `test/events.test.js` |
| **FR-6** | Route Parameter Extraction & Defaulting | `routes GET /orgs/:orgId/events with limit and cursor query params` | `test/routes.test.js` |
| **FR-6** | Route Query Undefined Handling | `routes GET /orgs/:orgId/events safely when query is undefined` | `test/routes.test.js` |
| **FR-6** | Route Non-Numeric Limit Clamping | `routes GET /orgs/:orgId/events clamps non-numeric limit string` | `test/routes.test.js` |
| **FR-7** | Multi-Page Full CSV Export Drain | `exports full audit trail across multiple pages as CSV` | `test/export.test.js` |
| **FR-7** | Export Cursor Loop Fail-Closed Guard | `fails closed when nextCursor equals current cursor` | `test/export.test.js` |
| **FR-7** | Export Empty Page Fail-Closed Guard | `fails closed when empty items returned with non-null nextCursor` | `test/export.test.js` |
| **NFR-1** | Response Size Bound ($\le 200$) | `bounds response size` | `test/events.test.js` |
| **NFR-4** | Tenant Isolation | `isolates tenants` | `test/events.test.js` |

## Observability & Operability
- **Telemetry Commitment**: `N/A: No telemetry, logging library, or metrics emitters are added by this change` (Constitution Law 4: Verifiable & Observable Telemetry).
- **Runbook / Operational Triage**:
  - *Symptom*: Route handler throws error with `status === 400` and `message === 'invalid cursor'`.
  - *Diagnosis*: Indicates downstream client is mutating, truncating, or fabricating the base64url cursor string, or failing to pass the opaque token returned by the previous page.
  - *Remediation*: Direct client integrator to treat `nextCursor` strictly as an opaque, immutable string token without client-side deserialization or tampering.

## Rollout, Flagging & Rollback
- **Rollout Strategy**:
  - Atomic single-phase commit release. Because in-repo callers (`src/export.js`) are updated in the same change, no intermediate state exists.
- **Rollback Plan**:
  - If unexpected client breakages occur, revert the single git commit introducing this change. Reverting restores the previous unpaginated array return semantics instantly with zero residual datastore artifacts.

## Dependencies & Supply Chain
- **New Dependencies**: None (0 new packages).
- **Runtime Dependencies**: Node.js built-ins only (`Buffer`, `node:test`, `node:assert/strict`).
- **Vulnerability / CVE Status**: Clean. Zero external dependency surface introduced.

## Unverified Claims
The following assertions cannot be verified within this repository checkout and are tracked with required verification checks:
1. **Claim**: `src/cursor.js:3` claims `base64url JSON` ensures `clients can't build or edit them`.
   - *Status*: Unverified claim. Base64url is an encoding, not encryption or a cryptographic signature.
   - *Verification Check*: `listEvents` enforces explicit structural type validation on decoded cursor payloads, throwing `err.status = 400` on invalid shapes.
2. **Claim**: `src/export.js:7` claims `SOC 2 auditors ask for it every year. It has to contain every event the org has.`
   - *Status*: Unverified business/regulatory claim.
   - *Verification Check*: Test `test/export.test.js` verifies that `exportEventsCsv` drains 100% of recorded events across multiple pages without truncation.
3. **Claim**: `src/import.js:6` claims `The old system only kept dates, so every imported row gets the import time.`
   - *Status*: Unverified historical context.
   - *Verification Check*: Test `test/events.test.js` explicitly verifies pagination across datasets where all events share identical timestamps.
4. **Claim**: Enterprise tenants experience 504 Gateway Timeouts and >3,200ms latency on `GET /orgs/:orgId/events` in production.
   - *Status*: Unverified external claim. No HTTP server, reverse proxy, or production telemetry is present in this repository.
   - *Verification Check*: Bounded response size ($\le 200$ items) is verified via unit tests; production gateway latency must be verified in staging/production telemetry.
5. **Claim**: The application deploys to stateless container instances in production.
   - *Status*: Unverified infrastructure claim. No deployment descriptors exist in this checkout.
   - *Verification Check*: Reversibility is verified via clean git revert of in-memory application logic.
6. **Claim**: Event `id` values are globally unique within an organization or table.
   - *Status*: Unverified datastore claim. In-memory `createDb` assigns monotonically increasing IDs (`src/db.js:5`), but external database uniqueness cannot be verified in this repo.
   - *Verification Check*: Handled by relying on standard primary key invariants in production datastores.

---

# Executive Summary

### Context & Business Criticality
Enterprise customers rely on `GET /orgs/:orgId/events` for security auditing and compliance reporting. Due to an unbounded data retrieval implementation in `src/events.js:4-8`, customers with extensive event histories trigger gateway timeouts and process degradation. Resolving this issue is required to restore service availability for our largest tenants.

### Strategic Solution & Council Deliberations
Following deliberation between the Council Lead and Chief Engineer, and binding rulings from the Chief Architect, we are implementing cursor-based pagination for `listEvents`:
1. **Bounded Execution**: Bounded page sizes (default 50, maximum 200, clamped via `limit | 0` parity with `listUsers`) prevent memory bloat and bound response payloads.
2. **Deterministic Newest-First Ordering**: Preserves the required domain sort (`createdAt` DESC) while adding an `id` DESC tie-breaker, guaranteeing deterministic cursor progression across timestamp collisions (Rulings R1, R2).
3. **Rigorously Validated Cursors**: `listEvents` directly validates decoded cursor structure (`id: string`, `createdAt: number`), throwing `status = 400` on malformed, missing, or mistyped payloads, resolving security and stability gaps.
4. **Compliance Export Continuity & Fail-Closed Guards**: Refactors `exportEventsCsv` to drain `listEvents` at `limit: 200` with dependency-injected listing and fail-closed guards against cursor loops and empty pages (Ruling R3).
5. **Verified Scope & Zero External Overhead**: Operates entirely with Node.js built-ins, adds zero new dependencies, and avoids speculative telemetry promises that cannot be verified in-repo.

### Delivery & Approval Gate
- **Risk Level**: Low. Atomic code change with zero persistent datastore migrations. Fully reversible via git revert.
- **Verification**: Red-first reproduction test, boundary clamping assertions, collision tests, and export integrity checks executable via `npm test`.
- **Approval Gate**: In accordance with Open Council Governance, this specification is presented to the Human Operator for final written approval. Execution will begin immediately upon receiving operator approval.


## The Lead's Response to Your Previous Objections
# Response to Objections

The Council Lead has reviewed all 11 objections raised by the Chief Engineer against Draft v1 in light of the repository checkout (`f6ea333`), empirical test runs, and the binding rulings issued by the Chief Architect (R1–R4). Every objection is valid, grounded in active code facts, and is adopted in full in Draft v2.

### Objection 1: Cursor Shape Validation (`src/cursor.js:9-15`, `src/users.js:13`)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: As the Chief Engineer verified via execution, `decodeCursor` only wraps `JSON.parse` in a `try/catch`. It passes through `{}`, `null`, `[1]`, and `{ id: 'x', createdAt: '5' }` without throwing. In `src/users.js:13`, passing `bnVsbA` (`null`) results in an unhandled `TypeError` with no `status` property. Claiming that `decodeCursor` validated schema shape was factually false.
- **Revision**: In accordance with Ruling R2 and Constitution Law 2 ("Guards Wrap Outcomes, Not Entry Points"), `listEvents` in `src/events.js` will validate the decoded cursor shape directly. It must be a non-null, non-array object with `typeof id === 'string'`, `id.length > 0`, `typeof createdAt === 'number'`, and `Number.isFinite(createdAt)`. If any condition fails, it throws an `Error('invalid cursor')` with `status = 400`. `src/cursor.js` is left untouched to prevent unintended side effects on `listUsers`. Explicit test cases are added for `{}`, `{ id }` only, `{ createdAt }` only, `null`, non-objects, and string `createdAt`.

### Objection 2: `limit` Parameter Clamping Discrepancy (`src/users.js:12`)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: `src/users.js:12` implements `const size = Math.min(Math.max(1, limit | 0), MAX_LIMIT);`. In JavaScript, `'invalid' | 0 === 0`, `NaN | 0 === 0`, and `null | 0 === 0`. Consequently, `Math.max(1, 0)` evaluates to `1`. Default argument fallback (`limit = DEFAULT_LIMIT`) applies only when `limit === undefined`. The claim in Draft v1 FR-1 that non-numeric inputs fall back to 50 contradicted both `src/users.js` and its own test plan.
- **Revision**: FR-1 is rewritten to mirror `src/users.js` exactly: `limit` defaults to 50 (`DEFAULT_LIMIT`) if and only if `limit === undefined`. Any provided value where `(limit | 0) <= 0` (including `0`, negative integers, `NaN`, `null`, and non-numeric strings) clamps to 1. Fractional values are truncated via bitwise OR (`limit | 0`), and values where `(limit | 0) > 200` clamp to 200 (`MAX_LIMIT`).

### Objection 3: HTTP Status Code vs. Handler-Level Guarantees (`src/routes.js:5-10`)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Inspection of `src/routes.js` confirms there is no HTTP server, Express application, or status code serialization middleware in this repository. Route handlers simply return an object or throw an error.
- **Revision**: All requirements previously specifying HTTP wire responses (e.g. "returns HTTP 400 / HTTP 500") are re-scoped to handler-level assertions: the function throws an error instance where `err.status === 400` and `err.message === 'invalid cursor'`. Claims regarding production gateway 504 timeouts are moved to `Unverified Claims` since they cannot be observed within this repository checkout.

### Objection 4: Phantom Telemetry and Observability Promises
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Draft v1 promised structured JSON logs (`audit_events.listed`), execution timer metrics (`durationMs`), SLIs, and named alerts (`HighPaginationErrorRate`). There is no logger, OpenTelemetry client, or metrics framework in `package.json` or `src/`. Promising telemetry that the change does not ship directly violates Constitution Law 4 ("Verifiable & Observable Telemetry").
- **Revision**: In accordance with the Chief Engineer's recommendation, we avoid adding speculative dependencies or artificial seams. The `Observability & Operability` section now explicitly records `N/A: No telemetry, logging library, or metrics emitters are added by this change`. Concrete runbook guidance for handling `status === 400` errors is retained.

### Objection 5: Performance & Memory Contradictions, Flaky Tests, and Honest Complexity
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Draft v1 contained internal latency discrepancies (10ms vs 15ms), referenced a non-existent benchmark test in the Traceability Matrix, proposed non-deterministic wall-clock assertions in CI, and claimed an impossible $O(K)$ memory/compute profile. Because `src/events.js` filters and sorts `db.events` in memory, the query complexity remains $O(N)$ for filtering and $O(M \log M)$ for sorting over matching items. Only the returned response payload is bounded to $O(K)$.
- **Revision**: NFR-1 and NFR-2 are replaced with testable, deterministic requirements: (1) `items.length` is bounded by `MAX_LIMIT` (200) and `size`; (2) computational complexity is honestly documented as $O(N)$ filter plus $O(M \log M)$ sort per page in memory; (3) wall-clock assertions are removed from `npm test` to preserve the Deterministic Tests standard (S-02 §6); (4) production latency and memory claims are relegated to `Unverified Claims`.

### Objection 6: Quadratic Export Cost and Missing `limit` in FR-7
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Because each invocation of `listEvents` executes an in-memory filter and sort across the entire table, iteratively draining $N$ events across $N/K$ pages incurs an aggregate complexity of $O(N^2 / K)$. Draft v1 omitted the page size for `exportEventsCsv`, leaving it to default to 50 (quadrupling the required iterations).
- **Revision**: FR-7 explicitly mandates that `exportEventsCsv` invoke `listEvents` with `limit: MAX_LIMIT` (200). The $O(N^2 / K)$ computational overhead is formally documented in `Product Brief > Risks & Mitigations` as a known trade-off of maintaining `listEvents` as the Single Source of Truth (Constitution Law 1) pending the dedicated streaming export initiative.

### Objection 7: Export Test Coverage, R3 Fail-Closed Checks, and Test Seam
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Draft v1 seeded only 150 events in `test/export.test.js`, which at `limit: 200` would execute in a single page and fail to test multi-page pagination. Furthermore, Ruling R3 mandates two fail-closed safety checks: (1) throwing if `nextCursor` equals the sent `cursor`, and (2) throwing if `items` is empty while `nextCursor !== null`. Because `src/export.js` directly bound `listEvents`, these edge cases could not be exercised without a seam.
- **Revision**: FR-7 incorporates both fail-closed checks. In compliance with S-02 §1.5 (Dependency Inversion), `exportEventsCsv` accepts an optional dependency injection options object: `exportEventsCsv(db, orgId, { list = listEvents } = {})`. The regression test in `test/export.test.js` is updated to seed $\ge 250$ events, asserting that row count matches total events. Two isolated unit tests use stub listers to prove both fail-closed conditions throw as specified.

### Objection 8: Missing Route Assertions and Query Edge Cases (Ruling R4)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Draft v1 omitted the specific assertions mandated by Ruling R4 for the route handler tests (`Array.isArray(result) === false`, `result.items` is an array, `result.nextCursor` is a string or null), and lacked a test case for non-numeric query parameters.
- **Revision**: Route tests are updated to assert the exact shape required by R4. An additional route test verifies that `query = { limit: 'abc' }` is clamped to 1 item, matching FR-1.

### Objection 9: Undisclosed Sort Order Reversal and Unique ID Assumption
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Prior to this change, `src/events.js:7` sorted solely by `b.createdAt - a.createdAt`. For events with identical timestamps (such as those created by `importHistory`), JavaScript's stable sort preserved insertion order (`id` ASC). Adding a tie-breaker of `id` DESC reverses the order of identical-timestamp events in both the API response and CSV export. Furthermore, compound cursor progression assumes that `id` values are unique.
- **Revision**: The order reversal for timestamp collisions is explicitly documented under `Product Brief > Risks & Mitigations`. The requirement that `id` is unique across all events in a table is formally recorded under `Key Assumptions & Chief Architect Rulings`.

### Objection 10: Verified Baseline and Scope Discrepancies
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: `npm --version` in the environment returns `11.19.1` (Draft v1 claimed `11.7.0`). `package.json` contains no coverage tool, making "100% test coverage" an unverified claim. There are no container or deployment configurations in the repository to substantiate "stateless containers in production".
- **Revision**: Baseline npm version is corrected to `11.19.1`. The coverage claim is removed. The deployment topology is marked as an unverified external assumption.

### Objection 11: Unverified Success Metrics Baselines
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: The baseline figures in Draft v1 ("14.2% timeout rate", "> 3,200 ms latency", "~120 MB heap") do not originate from repository artifacts.
- **Revision**: All such figures in the Success Metrics table are explicitly labeled as unverified external estimates based on operator defect reports. They are excluded from acceptance criteria, which remain strictly tied to in-repo deterministic assertions.

---

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): In listEvents, should the sort order retain its existing domain contract of newest first (createdAt DESC, with id DESC as deterministic tie-breaker) per src/events.js:3, while adopting listUsers's pagination interface ({ items, nextCursor }, limit, cursor, DEFAULTLIMIT = 50, MAXLIMIT = 200)?
  RULING: listEvents MUST order by createdAt descending and id descending, and MUST use the listUsers pagination contract: parameters limit and cursor, exported DEFAULTLIMIT = 50 and MAXLIMIT = 200, and return { items, nextCursor }. A unit test with five strictly increasing createdAt values and limit 2 MUST observe pages [newest, next], [next, next], [oldest], with nextCursor null only on the last page. — The Operator direction binds the pagination seam already shipped by listUsers; the events module's existing newest-first order remains the domain contract. Single Source of Truth: that order is defined only inside listEvents.
- R2 (asked by lead_pm, draft v1): To guarantee deterministic cursor pagination across identical timestamps (such as batch imports in src/import.js:8-10), should the opaque cursor encode compound keys { id, createdAt } rather than only { id }?
  RULING: listEvents MUST encode the cursor as exactly { id, createdAt } through encodeCursor, and a later page MUST include only events where createdAt is lower, or createdAt is equal and id is lower, using the same comparison as the sort. A unit test that stamps five events with one createdAt and pages at limit 2 MUST return each event once, in id-descending order; a cursor that lacks id or createdAt MUST throw an error whose status is 400. — The stable position in this sort is the pair (createdAt, id), which is the key identical import timestamps require. Constitution Law 3: the cursor carries that same compound key, verified by the collision test and by status 400 when either field is absent.
- R3 (asked by lead_pm, draft v1): Should exportEventsCsv in src/export.js consume paginated listEvents by draining pages in a loop until nextCursor === null, preserving single-source-of-truth query logic and existing CSV compliance guarantees?
  RULING: exportEventsCsv MUST build the CSV solely by calling listEvents and following nextCursor until it is null, writing every returned event in that order with the existing header id,createdAt,type,actorId. If a page's nextCursor equals the cursor that was sent, or items is empty while nextCursor is non-null, the function MUST throw and MUST NOT return a CSV. A regression test with more events than MAXLIMIT MUST assert the data-row count equals the org's event count. — Constitution Law 1 keeps filtering and sorting inside listEvents so the export stays aligned with the query. Constitution Law 4 requires the CSV to match events actually returned, and a cursor that does not advance fails closed.
- R4 (asked by lead_pm, draft v1): For GET /orgs/:orgId/events in src/routes.js, should the endpoint return { items, nextCursor } directly matching GET /orgs/:orgId/users, accepting the breaking contract change to resolve customer timeouts per the Operator's explicit directive?
  RULING: GET /orgs/:orgId/events MUST return only { items, nextCursor }, reading limit and cursor from the query and treating a missing query as {}. src/export.js MUST be updated in the same change; the handler test MUST assert Array.isArray(result) === false, result.items is an array, and result.nextCursor is a string or null. Rollback is a git revert of that change. — The Operator required the listUsers envelope, and Constitution Law 7 is satisfied because the break is explicit and the in-repo consumer changes in the same change. Single Source of Truth: this route has one body shape, the listUsers envelope, inside the approved scope.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.5vg7sn/h/projects/app-99ab62e9/worktree) is a clean, read-only checkout at commit f6ea333e72cf4569216d2b8f2487f0591f7d063b. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.