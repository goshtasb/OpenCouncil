# Council Round 4 of at most 10 — Session 20261117001527-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v4 from the Council Lead
# Product Brief
<!-- S-03 / S-02 §3 Justified Exception: Deliberately exceeds 250 lines to maintain a single, cohesive, unified Product Brief and PRD specification without fracturing cross-cutting architectural and verification requirements across multiple files. -->

## 1. Executive Summary
The audit log endpoint (`GET /orgs/:orgId/events`) in `audit-api` retrieves and serializes an organization's entire event history in a single unconstrained array payload ([src/events.js#L4-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L4-L8), [src/routes.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L9)). For high-volume enterprise organizations, this unbounded query results in multi-megabyte payloads, excessive memory allocations, and request timeouts.

This project refactors `listEvents` and `GET /orgs/:orgId/events` to implement deterministic, opaque cursor-based pagination, adopting the established pagination model implemented in `listUsers` ([src/users.js#L4-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js#L4-L20)). The response envelope changes in place from `Event[]` to `{ items, nextCursor }` with default page sizing (`DEFAULT_LIMIT = 50`) and strict upper limits (`MAX_LIMIT = 200`). In compliance with Chief Architect Binding Ruling R2, these constants and the clamping logic are defined locally within `src/events.js` to preserve module independence and avoid premature shared extraction.

To guarantee deterministic pagination even when bulk imports assign identical timestamps ([src/import.js#L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L8-L10)), sort ordering uses composite keys `(createdAt DESC, id DESC)` with natural ID comparison that accommodates ID expansion past 10^8 records. In compliance with Chief Architect Binding Rulings R1 and R3, internal consumer `exportEventsCsv` ([src/export.js#L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js#L10-L13)) is updated in the same changeset to walk paginated cursors via `listEvents(db, { orgId, limit: MAX_LIMIT, cursor })` until `nextCursor === null`. Per Ruling R3, single-pass unpaged retrieval and direct `db.events` access are strictly forbidden in `src/export.js` under Constitution §1 (Single Source of Truth), and compliance is enforced through full-page traversal verification and structural AST checks rather than wall-clock latency gates.

## 2. Problem Statement & Impact
- **Symptom & Operational Risk**: Production reports indicate that querying `/orgs/:orgId/events` times out for large enterprise tenants.
- **Root Cause**: `listEvents` in [src/events.js#L4-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L4-L8) performs an unconstrained in-memory filter and sort over all events belonging to an organization, serializing the full collection in one array. The route handler at [src/routes.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L9) does not accept or forward pagination parameters (`limit`, `cursor`).
- **Internal Breakage Risk**: `exportEventsCsv` in [src/export.js#L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js#L10-L13) directly calls `listEvents` and expects an array return value. Changing `listEvents` without updating `exportEventsCsv` throws a `TypeError: listEvents(...).map is not a function`, breaking annual compliance reporting.
- **Ordering Drift on Bulk Imports**: `importHistory` in [src/import.js#L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L8-L10) assigns identical `createdAt` timestamps to all imported rows. Without deterministic secondary tie-breaking on `id DESC`, pagination over imported data produces non-deterministic page boundaries.

## 3. Solution & Scope

### In Scope
1. **`src/events.js`**:
   - Refactor `listEvents(db, { orgId, limit = DEFAULT_LIMIT, cursor = null } = {})`.
   - Export constants `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200` defined locally per Ruling R2.
   - Clamp `limit` via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`.
   - Implement length-aware ID comparison `compareEventIds(idA, idB)` to prevent lexical sorting failures across 10^8 digit-length boundaries.
   - Enforce composite ordering: primary sort `createdAt DESC`, secondary sort `id DESC`.
   - Implement strict fail-closed validation for decoded cursors: `cursor` must decode to an object with `typeof id === 'string'` and `Number.isFinite(createdAt)`. Malformed, non-object, or invalid cursors throw `Error('invalid cursor')` with `status = 400`.
   - Filter items strictly after cursor in reverse chronological order: `e.createdAt < after.createdAt || (e.createdAt === after.createdAt && compareEventIds(e.id, after.id) < 0)`.
   - Return `{ items, nextCursor }` matching the `listUsers` pagination contract in [src/users.js#L18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js#L18).
2. **`src/routes.js`**:
   - Update `'GET /orgs/:orgId/events'` to accept `(db, { orgId }, query)` and forward `{ orgId, limit: query?.limit ? Number(query.limit) : undefined, cursor: query?.cursor || null }`.
3. **`src/export.js`**:
   - Update `exportEventsCsv(db, orgId)` to walk paginated pages using `listEvents(db, { orgId, limit: MAX_LIMIT, cursor })` in a `do...while` loop until `nextCursor === null`, aggregating all items to emit complete CSV audit trails.
   - Strictly prohibit direct reads from `db.events` or unpaged retrieval per Ruling R3.
4. **`test/` Suite**:
   - Red reproduction tests in `test/events.test.js` and route tests verifying that unpaged retrieval fails and bounded pagination succeeds.
   - Comprehensive unit tests covering pagination boundaries, exact page matches (`nextCursor === null`), cursor continuity, limit clamping (with ≥ 201 events to verify `MAX_LIMIT`), identical-timestamp tie-breaking, ID expansion past 10^8, strict cursor validation (`null`, primitives, invalid shapes), and multi-tenant isolation.
   - Route tests verifying query parameter forwarding, graceful handling of undefined query, and strict envelope validation (`assert.deepEqual(Object.keys(body).sort(), ['items', 'nextCursor'])`) per Ruling R1.
   - Export regression tests in `test/export.test.js` verifying multi-page draining (401 events across exactly 3 pages via call counter), exact single full-page draining (200 events in exactly 1 call without extra empty page fetches), and deterministic ordering for tied timestamps.

### Explicitly Out of Scope
- Adding persistent database engines or drivers (workspace strictly uses in-memory collections per [src/db.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/db.js)).
- Preserving legacy array responses (`Event[]`) via query flags or content negotiation (Chief Architect Ruling R1 mandates in-place replacement).
- Adding unpaged retrieval modes or internal helper bypasses to optimize `exportEventsCsv` (Chief Architect Ruling R3 strictly mandates cursor walking and forbids bypassing `listEvents`).
- Enforcing runtime write-path schema validation in `recordEvent` or `importHistory` (precondition on stored event data is documented; write-path modifications are out of scope).
- Modifying authentication or tenant isolation mechanics outside the existing `orgId` route matching pattern.
- Adding third-party npm runtime or build dependencies (repository maintains zero external dependencies).

## 4. User Journeys & Jobs-to-be-Done
- **JTBD 1: Security Analyst inspecting recent audit logs**
  * *When* I query `GET /orgs/org_1/events` without query parameters,
  * *I want* to receive the most recent 50 audit events immediately inside an envelope with a `nextCursor`,
  * *So that* I can view current activity without request timeouts.
- **JTBD 2: Compliance SIEM Ingestion Service traversing audit history**
  * *When* I query `GET /orgs/org_1/events?limit=200&cursor=<token>`,
  * *I want* to fetch consecutive slices of historical events until `nextCursor` is null,
  * *So that* I can ingest the complete event log into external systems without duplicate or omitted records.
- **JTBD 3: Auditor generating annual compliance report**
  * *When* `exportEventsCsv(db, orgId)` executes for SOC 2 evaluation,
  * *I want* the export function to exhaustively page through all audit records internally,
  * *So that* the resulting CSV includes every audit record ordered newest-first by `(createdAt DESC, id DESC)`.

## 5. Success Metrics
| Metric | Type | Baseline | Target | Instrumentation / Measurement |
| :--- | :--- | :--- | :--- | :--- |
| **Bounded Memory & Slicing** | Guardrail | Unbounded array (`response.length === N`) | `items.length <= MAX_LIMIT` (clamped to `[1, 200]`) | Automated assertions in `test/events.test.js` |
| **Paging Completeness & Deduplication** (given precondition) | Guardrail | Unpaged | 100% (zero dropped events, zero duplicates across full cursor traversal) | Unit test asserting union of paginated IDs equals full fixture ID set |
| **Export Completeness & Ordering** (given precondition) | Guardrail | Emits rows sorted by `createdAt DESC` with tied-timestamp rows in insertion order (`id ASC`); fails with `TypeError` if `listEvents` returns envelope | Emits 100% of rows (header + 1 row per event) ordered newest-first by `(createdAt DESC, id DESC)` with tied timestamps ordered by `id DESC` | Multi-page test (401 events) in `test/export.test.js` asserting complete row match and order |
| **Export Traversal Efficiency & Page Bounds** | Guardrail | Single unpaged pass (1 call to `listEvents`) | Deterministic cursor walk executing exactly $\lceil k / \text{MAX\_LIMIT} \rceil$ calls (e.g. exactly 3 calls for 401 events, exactly 1 call for 200 events) without extra empty page fetches | Instrumented `db.events.filter` invocation counter in `test/export.test.js` |
| **Fail-Closed Input Security** | Guardrail | No cursor input accepted (`listEvents` ignores `cursor` parameter entirely) | 100% rejection of malformed/invalid cursors with `err.status = 400` | Automated unit tests in `test/events.test.js` |
| **Multi-Tenant Boundary Isolation** | Guardrail | Route-level filtering only | 100% isolation (foreign org cursors never reveal foreign events) | Automated assertion in `test/events.test.js` |

## 6. Risks & Mitigations
- **Risk 1: In-Place Breaking Change on `GET /orgs/:orgId/events`**:
  * *Impact*: High for external API consumers. Callers expecting a plain array `Event[]` will encounter parse errors, while callers not following cursors will read only the first 50 items.
  * *Mitigation & Authority*: Sanctioned by Chief Architect Binding Ruling R1. The endpoint JSON body is treated as unpublished within this repository. Downstream consumer `src/export.js` is updated in the same changeset. The contract change is recorded as an intentional in-place migration.
- **Risk 2: Export Row Order Shift for Imported History**:
  * *Impact*: Low to Medium. Existing CSV exports for events with identical `createdAt` timestamps reflected insertion order (`id ASC`) due to stable sorting. Secondary tie-breaking by `id DESC` inverts this order.
  * *Mitigation*: The metric is explicitly updated to require deterministic newest-first ordering `(createdAt DESC, id DESC)`. This improves compliance consistency by guaranteeing that higher-sequenced events appear first.
- **Risk 3: ID Sorting Failure Beyond 10^8 Records**:
  * *Impact*: High. Standard lexicographical string comparison treats `"evt_100000000"` as less than `"evt_99999999"`, causing pagination to skip or repeat records once total database events reach 100 million.
  * *Mitigation*: Implement `compareEventIds` comparing string length first, then lexical code points, ensuring natural ascending/descending numerical order regardless of digit length.
- **Risk 4: Malicious, Non-Object, or Corrupted Cursor Payloads**:
  * *Impact*: High. Bypassing schema validation can crash workers or cause silent data truncation.
  * *Mitigation*: Implement fail-closed structural validation on decoded cursor payloads. If decoded cursor is not an object or lacks string `id` or finite numeric `createdAt`, throw `Error('invalid cursor')` with `status = 400`.
- **Risk 5: Precondition Violation on Stored Event Data**:
  * *Impact*: High if external callers bypass type conventions when calling `recordEvent` or `importHistory` with non-numeric timestamps (e.g. `Date` objects), causing cursor serialization to stringify dates and fail `Number.isFinite`.
  * *Mitigation*: Precondition explicitly documented in §7. Stored events must have finite numeric timestamps. Enforcement on write path is out of scope for this read-path pagination task.
- **Risk 6: Computational Cost of Multi-Page Export Walking**:
  * *Impact*: Medium to High for large in-memory collections. Because `listEvents` filters and sorts `db.events` on every page request, walking `listEvents` at `limit: MAX_LIMIT` (200) costs $\lceil k / \text{MAX\_LIMIT} \rceil$ full scans over `db.events` ($O(k \cdot N / \text{MAX\_LIMIT})$ total operations).
  * *Mitigation & Authority*: Governed by Chief Architect Binding Ruling R3. Bypassing `listEvents` or reading `db.events` directly from `src/export.js` is strictly forbidden by Constitution §1 (Single Source of Truth). Ruling R3 confirms that wall-clock execution time is not a merge gate (the repository contains no benchmarking harness), and that in-memory rescan costs remain within the approved read-path scope. Compliance is verified deterministically by asserting exact page fetch counts (Test 12 and Test 13) and enforcing the architectural boundary (`rg -n "db\.events" src/export.js` returns 0).

## 7. Key Assumptions & Chief Architect Rulings
- **Chief Architect Binding Ruling R1**: Treat `GET /orgs/:orgId/events` JSON body as unpublished for this change and replace `Event[]` in place with the `listUsers` envelope `{ items, nextCursor }`, updating `exportEventsCsv` in the same changeset to walk cursors until `nextCursor === null`; compliance is a route test that returns only that envelope and an export test that emits one CSV row per event. — Constitution §7 applies only to a published contract (a committed schema or versioned path, or a consumer left outside the changeset), and the verified baseline has neither, so Constitution §1 and the Operator’s listUsers instruction make that single envelope the source of truth.
- **Chief Architect Binding Ruling R2**: Duplicating `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200` plus the inline clamp `Math.min(Math.max(1, limit | 0), MAX_LIMIT)` in `src/events.js` is not a Constitution §1 duplicate configuration map; keep both constants and the clamp local to `src/events.js`, do not import them from `src/users.js`, and do not move them to `src/cursor.js` or any shared module — check with `rg -n "DEFAULT_LIMIT|MAX_LIMIT" src` (definitions only in `src/events.js` and `src/users.js`; `src/events.js` has no users import; `src/cursor.js` exports no page-size symbols). — Page size is each endpoint’s own contract, so two equal literals are parallel policy rather than one shadowed configuration map (Constitution §1). A lateral import would break S-01 Architecture Rule 2.2 and §4, and S-01 §3 plus proportionality forbid a shared extraction until a third feature needs the same limits.
- **Chief Architect Binding Ruling R3**: R1 allows only the cursor walk and forbids restoring the single-pass path: `exportEventsCsv` MUST call `listEvents(db, { orgId, limit: MAX_LIMIT, cursor })` until `nextCursor === null`, and MUST NOT add an unpaged `listEvents` mode, read `db.events` itself, or duplicate the filter/sort to avoid the $O(k^2/\text{MAX\_LIMIT})$ rescan; the 474 ms / 50000-event figure is not a merge gate and no test may assert a wall-clock budget — compliance is the 401-event export test (402 lines, one row per org event, newest-first) plus `rg -n "db\.events" src/export.js` showing no direct read. — R1 binds completeness and the cursor walk, not latency, and NFR-1 already omits latency SLOs because this repo has no benchmark harness. Constitution §1 forbids a second retrieval path, and proportionality keeps a batch in-memory rescan inside the approved read-path scope.
- **Precondition on Stored Events**: Stored events possess a finite numeric `createdAt` (epoch milliseconds, as produced by `Date.now()`) and an `id` string that is unique within `db.events`.
- **Assumption 1**: Chronological sort order for audit logs must remain newest-first ([src/events.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L3)), sorting by `(createdAt DESC, id DESC)`.
- **Assumption 2**: In-memory database array `db.events` remains the backing store for test and development execution in this repository.

---

# PRD

## 1. Verified Baseline
- **Repository Commit**: `931004f56cb7f1582a79116977f3100a5f5c575f`
- **Working Tree**: Clean (`git status` reports working tree clean).
- **Toolchain & Runtime**:
  * Node.js native test runner (`node --test test/*.test.js`) per [package.json#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/package.json#L5).
  * Zero external dependencies declared (`package.json:1-6`: `dependencies: {}`, `devDependencies: {}`). No `package-lock.json` present.
- **Active Code Reference Baseline**:
  * [src/events.js#L4-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L4-L8): `listEvents(db, { orgId } = {})` returns unconstrained `db.events.filter(...).sort(...)`.
  * [src/users.js#L4-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js#L4-L20): Canonical pagination model (`DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, clamping via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`, envelope `{ items, nextCursor }`).
  * [src/cursor.js#L4-L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/cursor.js#L4-L16): Base64url JSON encoder/decoder with `err.status = 400` on JSON parse failure.
  * [src/routes.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L9): `'GET /orgs/:orgId/events': (db, { orgId }) => listEvents(db, { orgId })`.
  * [src/export.js#L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js#L10-L13): Direct map over `listEvents` array return.
  * [src/import.js#L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L8-L10): Bulk importer producing identical `createdAt` timestamps.

## 2. Functional Requirements

### FR-1: `listEvents` Signature & Limit Sanitization
- **Specification**: `src/events.js` MUST export `listEvents`, `recordEvent`, `DEFAULT_LIMIT` (50), and `MAX_LIMIT` (200). In compliance with Ruling R2, `DEFAULT_LIMIT` and `MAX_LIMIT` MUST be defined locally in `src/events.js`.
- **Signature**: `listEvents(db, { orgId, limit = DEFAULT_LIMIT, cursor = null } = {})`.
- **Clamping Logic**: The page size MUST be calculated as `const size = Math.min(Math.max(1, limit | 0), MAX_LIMIT)`.
- **Envelope**: `listEvents` MUST return an object of the exact shape `{ items, nextCursor }`.
- **Acceptance Criteria**:
  * *Given* an organization with 250 seeded events,
  * *When* `listEvents(db, { orgId })` is called without `limit`,
  * *Then* it MUST return `items` with length 50, and `nextCursor` as a non-null base64url string.
  * *Given* an invalid limit (`limit: 0`, `limit: -10`, `limit: "invalid"`),
  * *When* `listEvents` is called,
  * *Then* it MUST clamp the page size to 1 item.
  * *Given* an organization with 205 seeded events,
  * *When* `listEvents(db, { orgId, limit: 500 })` is called,
  * *Then* it MUST clamp the page size to 200 items (`items.length === 200`) and return a non-null `nextCursor` string (`typeof nextCursor === 'string'`).

### FR-2: Composite Ordering & Natural ID Comparison
- **Specification**:
  1. Events MUST be ordered primarily by `createdAt DESC` (newest first).
  2. For events with identical `createdAt`, order MUST be resolved by `id DESC`.
  3. ID comparison MUST evaluate string length first, then lexical characters:
     `const compareEventIds = (a, b) => a.length !== b.length ? (a.length > b.length ? 1 : -1) : (a > b ? 1 : a < b ? -1 : 0)`.
  4. The returned `nextCursor` MUST encode `{ id, createdAt }` of the last item in `items` using `encodeCursor`. If there are no further records matching the filter (`rows.length <= size`), `nextCursor` MUST be `null`.
- **Acceptance Criteria**:
  * *Given* events with identical timestamps across the 8-digit to 9-digit boundary (`evt_100000000` and `evt_99999999` with `createdAt: 1000`),
  * *When* `listEvents` is called,
  * *Then* `evt_100000000` MUST be ordered before `evt_99999999`.
  * *Given* 6 events seeded for `org_1` and page size `limit: 3`,
  * *When* Page 1 is fetched,
  * *Then* Page 1 MUST return 3 items and a non-null `nextCursor`,
  * *And* when Page 2 is fetched using `cursor: page1.nextCursor`,
  * *Then* Page 2 MUST return the remaining 3 items and `nextCursor: null`.
  * *Given* 5 events imported at the identical millisecond timestamp `createdAt: 1000` with IDs `evt_00000001` through `evt_00000005`,
  * *When* paginating through the events with `limit: 2`,
  * *Then* Page 1 MUST return `['evt_00000005', 'evt_00000004']` with a valid `nextCursor`,
  * *And* Page 2 with `cursor=page1.nextCursor` MUST return `['evt_00000003', 'evt_00000002']` with a valid `nextCursor`,
  * *And* Page 3 with `cursor=page2.nextCursor` MUST return `['evt_00000001']` with `nextCursor: null`,
  * *And* across all pages, zero events are duplicated and zero events are omitted.

### FR-3: Strict Fail-Closed Cursor Validation
- **Specification**: When `cursor` is provided, it MUST be decoded via `decodeCursor(cursor)` and validated:
  * The decoded value `after` MUST NOT be null, MUST be of `typeof after === 'object'`, MUST NOT be an Array (`!Array.isArray(after)`), MUST possess `typeof after.id === 'string'`, and MUST possess `Number.isFinite(after.createdAt)`.
  * If any validation condition is violated, `listEvents` MUST throw an `Error('invalid cursor')` with property `status = 400`.
- **Filter Evaluation**: An event `e` is included after cursor `after` if and only if:
  `e.createdAt < after.createdAt || (e.createdAt === after.createdAt && compareEventIds(e.id, after.id) < 0)`.
- **Acceptance Criteria**:
  * *Given* a cursor encoding `null` (`encodeCursor(null)`),
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.
  * *Given* a cursor encoding a primitive (`encodeCursor(1)`),
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.
  * *Given* a cursor from `listUsers` lacking `createdAt` (`encodeCursor({ id: 'usr_3' })`),
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.
  * *Given* a cursor with non-numeric `createdAt` (`encodeCursor({ id: 'x', createdAt: 'abc' })`),
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.
  * *Given* a cursor with non-string `id` (`encodeCursor({ id: 123, createdAt: 1000 })`),
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.
  * *Given* a malformed base64url string,
  * *When* `listEvents` is called,
  * *Then* it MUST throw `Error('invalid cursor')` with `status === 400`.

### FR-4: Route Handler Integration & Query Parameter Handling
- **Specification**: In `src/routes.js`, the route `'GET /orgs/:orgId/events'` MUST accept `(db, { orgId }, query)` and invoke `listEvents(db, { orgId, limit: query?.limit ? Number(query.limit) : undefined, cursor: query?.cursor || null })`.
- **Acceptance Criteria**:
  * *Given* an organization with 60 events,
  * *When* `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` is invoked with `query` undefined or omitted,
  * *Then* it MUST NOT throw and MUST return `{ items, nextCursor }` where `items.length === 50` and `nextCursor` is a string.
  * *Given* an organization with 60 events,
  * *When* invoked with `query = { limit: '2' }`,
  * *Then* it MUST return `items.length === 2` and a non-null `nextCursor`.
  * *Given* the `nextCursor` from the previous call (`page1.nextCursor`),
  * *When* invoked with `query = { limit: '2', cursor: page1.nextCursor }`,
  * *Then* it MUST return the next 2 distinct items for that organization.
  * *Given* `query = { cursor: 'bad_token' }`,
  * *When* the route handler is invoked,
  * *Then* it MUST throw an error with `status === 400` and message `'invalid cursor'`.
  * *Given* any successful call to the route handler,
  * *Then* `Object.keys(body).sort()` MUST deep-equal `['items', 'nextCursor']` per Ruling R1.

### FR-5: CSV Export Cursor Walking
- **Specification**: In `src/export.js`, `exportEventsCsv(db, orgId)` MUST walk `listEvents` using internal cursor pagination with `limit: MAX_LIMIT` (200) in a loop until `nextCursor === null`, aggregating all events for `orgId` before generating CSV rows. Per Chief Architect Ruling R3, `src/export.js` MUST NOT read `db.events` directly and MUST NOT implement or call an unpaged retrieval mode.
- **Acceptance Criteria**:
  * *Given* an organization with 401 seeded events,
  * *When* `exportEventsCsv(db, 'org_1')` is called,
  * *Then* it MUST walk through exactly 3 pages (200 + 200 + 1) by invoking `listEvents` (verified via `db.events.filter` invocation count of 3),
  * *And* return a CSV string containing a header and exactly 401 data rows (402 total lines),
  * *And* the emitted IDs MUST match the seeded event IDs exactly with zero duplicates,
  * *And* the rows MUST be ordered newest-first by `(createdAt DESC, id DESC)`,
  * *And* it MUST NOT throw `TypeError: listEvents(...).map is not a function`.
  * *Given* an organization with exactly 200 seeded events (one full page),
  * *When* `exportEventsCsv(db, 'org_1')` is called,
  * *Then* it MUST invoke `listEvents` exactly once (verified via `db.events.filter` invocation count of 1) and return a CSV string containing a header and exactly 200 data rows (201 total lines) without executing an extra empty page fetch.

## 3. Non-Functional Requirements
- **NFR-1: Algorithmic Complexity & Execution Budget**:
  * **Single-Page Complexity (`listEvents`)**: Computational complexity is $O(N)$ filtering over `db.events` references and $O(k \log k)$ sorting where $k$ is matching org events, returning a sliced array of at most `MAX_LIMIT` (200) references.
  * **Full Export Complexity (`exportEventsCsv`)**: Sequentially walks `listEvents` cursors with `limit = MAX_LIMIT` (200) until `nextCursor === null`, executing $\lceil k / \text{MAX\_LIMIT} \rceil$ calls to `listEvents`. Each invocation scans `db.events`, resulting in total work of $O(k \cdot N / \text{MAX\_LIMIT})$ (or $O(k^2 / \text{MAX\_LIMIT})$ when $N \approx k$). Per Chief Architect Ruling R3, single-pass unpaged retrieval or direct `db.events` reads in `src/export.js` are strictly prohibited under Constitution §1 (Single Source of Truth), wall-clock latency budgets are not merge gates, and complexity compliance is enforced by verifying exact page fetch counts (Test 12 and Test 13) and structural validation (`rg -n "db\.events" src/export.js` returns 0 occurrences).
  * **Network Latency**: End-to-end network latency percentiles (e.g. p95 < 20ms) are omitted as requirements because no HTTP server, network stack, or benchmark harness is committed to this repository. Latency budgets are governed at the external API gateway/service hosting tier.
- **NFR-2: Bounded Memory Allocation & Slicing**:
  * Response items length MUST NOT exceed `MAX_LIMIT` (200). For any valid request, `items.length === Math.min(clampedLimit, remainingMatchingEvents)`.
  * Eliminates memory exhaustion by replacing unconstrained full-table array serialization with bounded chunking.
- **NFR-3: Secure Input Handling (OWASP ASVS v4.0.3 §5.1.1)**:
  * Limit inputs are coerced with bitwise `limit | 0` and clamped within `[1, 200]`, preventing NaN, Infinity, negative values, and unbounded array allocation.
  * Cursor parsing validates object types and attributes fail-closed, preventing prototype confusion or undefined property traversal.
- **NFR-4: Multi-Tenant Boundary Isolation**:
  * The filter condition `e.orgId === orgId` MUST evaluate unconditionally on all items across all pages.
  * Decoded cursor payloads passed to a query MUST NOT allow cross-tenant data traversal or leak records from another organization.
- **NFR-5: Accessibility & Internationalization**:
  * `N/A: Headless backend JSON API and CSV export utilities only; no direct end-user UI or localized string presentation.`

## 4. Invariants & Architecture Compliance
- **Invariant 1: Single Source of Truth**:
  * `listEvents` in `src/events.js` remains the sole authority for event retrieval, filtering, and pagination. `exportEventsCsv` delegates to `listEvents` using cursor iteration rather than duplicating filtering logic over `db.events` or introducing an unpaged bypass mode (governed by Chief Architect Ruling R3).
  * *Governed by Chief Architect Binding Ruling R2*: Defining `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200` locally in `src/events.js` and `src/users.js` represents endpoint-specific policy rather than a duplicate configuration map under Constitution §1.
- **Invariant 2: Guards Wrap Outcomes, Not Entry Points**:
  * Cursor decoding and schema validation wrap the query execution path inside `listEvents`, failing closed safely with HTTP 400.
- **Invariant 3: Structural Solutions Over Symptom Patching**:
  * Systemic memory exhaustion is eliminated by enforcing bounded page slicing and composite cursor pagination rather than arbitrary server timeout increases.
- **Invariant 4: Verifiable & Observable Telemetry**:
  * The returned payload reflects actual computed slices, with `nextCursor` accurately indicating whether subsequent records exist.
- **Invariant 5: Fixed Means Tested**:
  * Automated red reproduction tests verify the failure of unpaged calls before the change, followed by clean passes across the full regression suite.
- **Invariant 6: Secrets Live in the Secret Store**:
  * `N/A: No credentials, tokens, or cryptographic secrets are used or managed in this API.`
- **Invariant 7: Contracts Are Versioned and Backward Compatible**:
  * *Governed by Chief Architect Binding Ruling R1*: The JSON response body of `GET /orgs/:orgId/events` is treated as unpublished in this repository baseline and replaced in place with `{ items, nextCursor }`. Downstream consumer `src/export.js` is updated in the same atomic commit.
- **Invariant 8: Every Change Is Reversible**:
  * Reverting the commit(s) of this change restores the prior `Event[]` return contract without requiring database schema migrations or state cleanup.
- **Invariant 9: Untrusted Content Is Data, Not Instructions**:
  * Cursors are parsed strictly as passive JSON data. Properties are validated for expected primitive types before comparison.

## 5. Engineering Standards Compliance
- **S-00 Manifest Compliance**:
  * Task classification: "Code writing / modification" & "Refactoring / restructuring". Standards `01-architecture.md` and `02-coding-practices.md` apply.
- **S-01 Architecture Standards (§2, §3 & §4)**:
  * Module boundaries are strictly respected. `src/events.js` and `src/users.js` remain independent domains. Lateral imports between features are prohibited per S-01 §2.2 and §4. Shared cursor utilities are imported from `src/cursor.js`. Constants are kept local to `src/events.js` per Ruling R2. Direct reads from `db.events` inside `src/export.js` are prohibited per Ruling R3.
- **S-02 Coding Practices**:
  * **§1 SOLID**: Single Responsibility maintained (`events.js` manages event data access; `cursor.js` manages codec; `export.js` handles CSV formatting).
  * **§2 Functional Core, Imperative Shell**: `listEvents` and `compareEventIds` are pure deterministic functions operating over memory state without I/O side effects.
  * **§3 File-Size Limits**:
    - `src/events.js`: ~38 lines (limit: 250).
    - `src/routes.js`: ~14 lines (limit: 250).
    - `src/export.js`: ~26 lines (limit: 250).
    - `test/events.test.js`: ~145 lines (limit: 250).
    - `test/export.test.js`: ~80 lines (limit: 250).
    - All files remain well within the 250-line cognitive threshold.
  * **§4 Naming Conventions**: camelCase functions (`listEvents`, `compareEventIds`), UPPER_SNAKE_CASE constants (`DEFAULT_LIMIT`, `MAX_LIMIT`).
  * **§5 Error Handling**: Propagates typed error objects with HTTP status code annotations (`err.status = 400`).
  * **§6 Testing Expectations**: Unit tests cover the functional core; integration tests cover route parameter passing.
- **S-03 Documentation Standards (§1)**:
  * Deliberate inclusion of justified exception comment at the top of the document immediately following '# Product Brief' to preserve end-to-end specification cohesion without fracturing across files.

## 6. Standards & Compliance (12-Point Checklist)
- **1. Change Management & Separation of Duties (SOC 2 CC8.1)**: Formal council separation enforced: Council Lead authors specification; Chief Engineer audits implementation; Chief Architect binds rulings; Operator approves the PRD before coding starts.
- **2. Secure Development (OWASP ASVS v4.0.3)**: Bounded integer clamping prevents resource exhaustion (CWE-400). Fail-closed cursor validation prevents malformed input crashes (CWE-20).
- **3. Software Supply Chain (NIST SSDF)**: Zero external runtime or dev dependencies added (package.json:1-6). SLSA provenance is not claimed as no CI/CD or build pipeline is committed to this repository.
- **4. Testing & Release Engineering (ISO/IEC 25010)**: Deterministic test suite with explicit injected clocks and explicit ID generation. Red-first regression tests prove defect resolution.
- **5. Data Privacy & Governance (GDPR / CCPA)**: Audit logs maintain strict tenant boundary filtering (`e.orgId === orgId`). Decoded cursor data does not bypass tenant isolation.
- **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: Precise RFC 2119 keyword usage throughout; requirements traceable to automated tests.
- **7. Reliability & Operability (Google SRE)**: Bounds memory consumption per request, eliminating potential process crashes and timeouts. Export walking adheres to cursor bounds mandated by Rulings R1 and R3.
- **8. Progressive Delivery & Migration Safety**: Governed by Chief Architect Ruling R1 (in-place replacement for unpublished route; internal consumer updated simultaneously).
- **9. Accessibility & Internationalization (WCAG 2.2 AA)**: `N/A: Headless backend API; no user interface.`
- **10. API & Contract Integrity (RFC 9457, OpenAPI)**: Harmonizes `/events` envelope `{ items, nextCursor }` with `/users`.
- **11. Performance & Cost (FinOps)**: Replaces unbounded memory serialization with clamped pagination. In-memory rescan costs for full exports accepted within read-path scope per Ruling R3.
- **12. AI/ML Components**: `N/A: No AI/ML components present.`

## 7. Test Plan

### Test Strategy
1. **Red Reproduction Tests**:
   - In `test/events.test.js`, author a test seeding 250 `org_1` events, calling `listEvents(db, { orgId: 'org_1' })`, and asserting `result.items.length === 50` and `typeof result.nextCursor === 'string'`. Demonstrably fails at baseline `931004f` (`TypeError: Cannot read properties of undefined (reading 'length')` because `result` is an array), and passes after the fix.
   - Author a route test calling `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })`, asserting `result.items.length === 50` and `typeof result.nextCursor === 'string'`. Demonstrably fails at baseline `931004f` and passes after the fix.
2. **Green Implementation Suite**: Execute `npm test` verifying all existing and new tests pass cleanly.

### Test Cases
- **`test/events.test.js`**:
  1. `test('records an event')`: Existing test verifying event creation and ID generation ([test/events.test.js#L7-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/test/events.test.js#L7-L12)).
  2. `test('pages through events newest first')`: Seed 7 events for `org_1` across distinct timestamps and 2 events for `org_2`; assert Page 1 (limit 3) returns newest 3, Page 2 returns next 3, Page 3 returns oldest 1 with `nextCursor: null`. Assert zero `org_2` events returned.
  3. `test('page boundary exact match produces null nextCursor')`: Seed exactly 6 events for `org_1`; query with `limit: 3`. Assert Page 1 returns 3 items with non-null `nextCursor`; Page 2 with `cursor: page1.nextCursor` returns 3 items with `nextCursor === null`.
  4. `test('deterministically breaks ties for identical timestamps')`: Seed 5 events with identical `createdAt: 1000`; assert page-by-page traversal with `limit: 2` returns all 5 events ordered by `id DESC` with zero duplicates and zero skipped records.
  5. `test('deterministically breaks ties across id digit-length boundaries')`: Seed events with IDs `evt_100000000` and `evt_99999999` with identical `createdAt`; assert `evt_100000000` sorts before `evt_99999999`.
  6. `test('clamps limit to [1, MAX_LIMIT]')`: Seed 205 events for `org_1`. Verify `limit: 0`, `limit: -5`, `limit: "abc"` result in page size 1 (`items.length === 1`). Verify `limit: 500` clamps to 200 items (`items.length === 200`) and returns `typeof nextCursor === 'string'`.
  7. `test('handles empty results and non-existent orgs')`: Assert `{ items: [], nextCursor: null }` when querying an org with no events.
  8. `test('strict cursor validation throws 400 on malformed or invalid cursors')`: Assert that passing `cursor: 'bad_token'`, `encodeCursor(null)`, `encodeCursor(1)`, `encodeCursor({ id: 'usr_3' })`, `encodeCursor({ id: 'x', createdAt: 'abc' })`, and `encodeCursor({ id: 123, createdAt: 1000 })` each throw an error with message `'invalid cursor'` and `err.status === 400`.
  9. `test('enforces multi-tenant isolation across cursor traversal')`: Seed events in `org_1` and `org_2`. Obtain a valid `nextCursor` from `org_1`. Query `listEvents(db, { orgId: 'org_2', cursor: org1Cursor })`. Assert that returned items contain only `org_2` events and zero `org_1` events.
- **Route Testing (`test/routes.test.js` or `test/events.test.js`)**:
  10. `test('route GET /orgs/:orgId/events returns exact envelope and handles parameters')`:
      - Invoke with no query or `query: undefined`: does not throw, returns `items.length === 50` and non-null `nextCursor`.
      - Invoke with `{ limit: '2' }`: returns `items.length === 2` and valid `nextCursor`.
      - Invoke with `{ limit: '2', cursor: page1.nextCursor }`: returns Page 2 items.
      - Invoke with `{ cursor: 'bad_token' }`: throws error with `status === 400` and message `'invalid cursor'`.
      - For any successful response, assert `assert.deepEqual(Object.keys(body).sort(), ['items', 'nextCursor'])` per Ruling R1.
- **`test/export.test.js`**:
  11. `test('exports the audit trail as CSV')`: Existing test verifying baseline CSV emission and escaping ([test/export.test.js#L7-L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/test/export.test.js#L7-L14)).
  12. `test('exports the audit trail across multiple paginated pages')`: Intercept `db.events.filter` with a call counter (`let filterCalls = 0; const origFilter = db.events.filter; db.events.filter = function(...args) { filterCalls++; return origFilter.apply(this, args); }`). Seed 401 events for `org_1` and 10 events for `org_2`. Call `exportEventsCsv(db, 'org_1')`. Assert returned CSV contains 402 lines (1 header + 401 data rows), that all 401 seeded `org_1` IDs are present with zero duplicates, that zero `org_2` records are included, and assert `filterCalls === 3`, verifying that exactly 3 pages were fetched (200 + 200 + 1). Structural check: verify `exportEventsCsv` does not read `db.events` directly.
  13. `test('exports exact single full page without extra traversal')`: Intercept `db.events.filter` with a call counter. Seed exactly 200 events for `org_1`. Call `exportEventsCsv(db, 'org_1')`. Assert returned CSV contains 201 lines (1 header + 200 data rows), that all records match with zero duplicates, and assert `filterCalls === 1`, verifying that pagination terminates immediately on the first page when `nextCursor === null` without making a redundant empty page request.
  14. `test('exports tied-timestamp events in deterministic newest-first order')`: Seed events with identical `createdAt`; assert CSV data rows are ordered newest-first by `(createdAt DESC, id DESC)`.

## 8. Traceability Matrix
| Requirement ID | Description | Source File Reference | Test Name / Verification |
| :--- | :--- | :--- | :--- |
| **FR-1** | Signature, Envelope & Limit Clamping | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('clamps limit to [1, MAX_LIMIT]')`, `test('pages through events newest first')` |
| **FR-2** | Composite Order & Natural ID Tie-Breaking | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('deterministically breaks ties for identical timestamps')`, `test('deterministically breaks ties across id digit-length boundaries')`, `test('page boundary exact match produces null nextCursor')` |
| **FR-3** | Fail-Closed Cursor Validation | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('strict cursor validation throws 400 on malformed or invalid cursors')` |
| **FR-4** | Route Handler Integration & Query Handling | [src/routes.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js) | `test('route GET /orgs/:orgId/events returns exact envelope and handles parameters')` |
| **FR-5** | CSV Export Cursor Walking & Multi-Page Traversal | [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js) | `test('exports the audit trail across multiple paginated pages')`, `test('exports exact single full page without extra traversal')`, `test('exports tied-timestamp events in deterministic newest-first order')` |
| **NFR-1** | Algorithmic Complexity & Execution Budget | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js), [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js) | `test('clamps limit to [1, MAX_LIMIT]')`, `test('exports the audit trail across multiple paginated pages')` (verifying `filterCalls === 3`), `rg -n "db\.events" src/export.js` (0 matches) |
| **NFR-2** | Bounded Memory Allocation & Slicing | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('clamps limit to [1, MAX_LIMIT]')` |
| **NFR-3** | Secure Input Handling & Type Validation | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('strict cursor validation throws 400 on malformed or invalid cursors')` |
| **NFR-4** | Multi-Tenant Boundary Isolation | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('enforces multi-tenant isolation across cursor traversal')`, `test('pages through events newest first')`, `test('exports the audit trail across multiple paginated pages')` |

## 9. Observability & Operability
- **Error Status Annotation**: Errors thrown during cursor decoding or cursor schema validation attach `err.status = 400`, enabling HTTP routing frameworks to serialize 400 Bad Request responses rather than 500 Internal Server Errors.
- **Operational Runbook**:
  * *Condition*: Upstream API gateway reports HTTP 400 errors on `GET /orgs/:orgId/events`.
  * *Triage*: Inspect request logs (reliant on external hosting/gateway infrastructure; see Unverified Claims) to check if client applications are passing unencoded strings, cross-entity user cursors (`{ id: 'usr_...' }`), or tampered JSON payloads.
  * *Remediation*: Confirm client application treats `nextCursor` as an opaque token without client-side deserialization or mutation.

## 10. Rollout, Flagging & Rollback
- **Rollout Procedure**: Atomic deployment via standard CI/CD pipeline. No database schema migrations or state conversions required.
- **Contract Impact**: Replaces `Event[]` with `{ items, nextCursor }` in place per Ruling R1.
- **Rollback Procedure**: Revert the commit(s) of this change. Note: Reverting restores `Event[]` and will break any external client that has already adapted to `{ items, nextCursor }`.

## 11. Dependencies & Supply Chain
- **New Dependencies**: Zero (0).
- **Declared Dependencies**: Zero runtime or development dependencies declared in [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/package.json#L1-L6) (`dependencies: {}`, `devDependencies: {}`). No `package-lock.json` exists in the repository.
- **Toolchain**: Native Node.js built-in modules only (`node:test`, `node:assert/strict`, `Buffer`).

## 12. Unverified Claims
The following assertions cannot be verified from repository code alone:
1. **Claim: "so clients can't build or edit them"** ([src/cursor.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/cursor.js#L3)):
   - *Status*: Factually false. Base64url encoding is obfuscation, not cryptographic signature or encryption. Clients can decode, modify, and re-encode cursor tokens.
   - *Verification & Defense*: Defended by FR-3 strict fail-closed schema validation in `listEvents`, rejecting non-object or invalid cursor structures with HTTP 400.
2. **Claim: "timing out for our biggest customers"** (Operator task prompt):
   - *Status*: External production incident claim. The in-memory test database does not exhibit timeouts.
   - *Verification before merge*: Verified structurally: unbounded array serialization on large collections causes excessive memory allocations and transmission delays. Verified behaviorally via red tests asserting unpaged return.
3. **Claim: "Each handler gets (db, params, query) and returns the JSON body"** ([src/routes.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L5)):
   - *Status*: Unverified interface assumption for external HTTP server. No HTTP server is committed to this checkout.
   - *Verification before merge*: Verified by unit tests invoking `routes['GET /orgs/:orgId/events'](db, { orgId }, query)` directly.
4. **Claim: "Inspect request logs"** (PRD §9 Observability & Operability):
   - *Status*: Unverified logging infrastructure assumption. No server or logger is committed to this checkout.
   - *Verification before merge*: Marked as an operational note applicable only when deployed inside an external gateway/logging harness.
5. **Claim: Stored events possess finite numeric `createdAt` and unique `id`** (PRD §1 Baseline Precondition):
   - *Status*: Unenforced assumption regarding data at rest in `db.events`. Write paths (`recordEvent`, `importHistory`) do not validate types.
   - *Verification before merge*: Verified that test fixtures honor this precondition, and documented that write-path schema enforcement is out of scope.

---

# Executive Summary

### Why This Feature, Why Now
The audit log endpoint (`GET /orgs/:orgId/events`) in `audit-api` returns an unconstrained array of all events ever recorded for an organization. For enterprise tenants, this causes unbounded payload serialization and request timeouts. Implementing cursor-based pagination aligns this endpoint with `listUsers` ([src/users.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js)), eliminating timeout risks while standardizing the API interface.

### What Is Being Delivered
1. **Cursor-Based Pagination in `listEvents`**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, with clamping via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`, kept local to `src/events.js` per Chief Architect Ruling R2.
   - Newest-first composite ordering `(createdAt DESC, id DESC)` with natural ID comparison supporting ID expansion past 10^8 records.
   - Strict fail-closed cursor validation enforcing valid object structures and typing (`err.status = 400`).
   - Standardized response envelope `{ items, nextCursor }`.
2. **Route Parameter Forwarding & Strict Envelope Contract**:
   - `routes['GET /orgs/:orgId/events']` in `src/routes.js` accepts `query`, handles undefined queries safely, forwards `limit` and `cursor`, and returns strictly `{ items, nextCursor }` per Ruling R1.
3. **Internal Consumer Compatibility**:
   - `exportEventsCsv` in `src/export.js` walks cursors using `MAX_LIMIT` until `nextCursor === null` per Rulings R1 and R3, preserving complete SOC 2 compliance exports across multiple pages (verified across 401 events via filter call counter) and exact single full pages (200 events in exactly 1 call without redundant empty page requests), with no direct access to `db.events`.
4. **Comprehensive Automated Test Coverage**:
   - Red reproduction tests demonstrating baseline failure before fix, followed by green verification across unit, route, export multi-page, tie-breaking, digit-expansion, malformed cursor, and multi-tenant isolation test cases.

### Strategic ROI & Operational Stability
- **Availability**: Eliminates unbounded memory allocation and request timeouts on audit log retrieval.
- **Platform Consistency**: Unifies the API contract across `/users` and `/events` around the `{ items, nextCursor }` envelope.
- **Zero Supply Chain Footprint**: Built purely with Node.js built-ins, introducing zero external dependencies.

### Deliberation & Governance Status
- **Deliberation Status**: Round 3 objections addressed by Lead; pending Chief Engineer verification and Chief Architect final audit.
- **Chief Engineer Review**: Round 2 and Round 3 objections addressed by Lead in Draft v4; pending Chief Engineer confirmation.
- **Chief Architect Rulings**: Adopted binding Rulings R1 (in-place envelope migration), R2 (local page limits in `src/events.js`), and R3 (cursor walk only, no unpaged export bypass, no wall-clock latency merge gate).
- **Next Step**: Subject revised document to final Chief Architect and Chief Engineer audit in Phase 3 prior to Operator approval.


## The Lead's Response to Your Previous Objections
# Response to Objections

### 1. Export Walk Complexity & Omission in NFR-1
- **Objection Assessment**: The Chief Engineer correctly observed that walking `listEvents` with `limit: MAX_LIMIT` (200) inside `exportEventsCsv` results in $\lceil k / 200 \rceil$ filter scans over `db.events`, exhibiting $O(k \cdot N / \text{MAX\_LIMIT})$ (or $O(k^2 / \text{MAX\_LIMIT})$ when $N \approx k$) computational growth. In Draft v3, NFR-1 covered only the single-page cost, and neither Brief §5 nor Brief §6 quantified this export overhead.
- **Chief Architect Binding Ruling R3**: Chief Architect Ruling R3 definitively resolves this question. Ruling R3 affirms that Ruling R1 allows only the cursor walk and strictly forbids restoring a single-pass path: `exportEventsCsv` MUST call `listEvents(db, { orgId, limit: MAX_LIMIT, cursor })` until `nextCursor === null`, and MUST NOT add an unpaged `listEvents` mode, read `db.events` directly, or duplicate filter/sort logic, because Constitution §1 (Single Source of Truth) forbids a second retrieval path. Furthermore, Ruling R3 explicitly establishes that the measured 474 ms / 50,000-event runtime is not a merge gate and that no test may assert a wall-clock budget (as the repository lacks a benchmark harness). Compliance is verified strictly via the 401-event export test (402 lines, one row per event, newest-first), exact page fetch counting, and a structural AST check (`rg -n "db\.events" src/export.js`).
- **Revisions Made**:
  1. Updated Product Brief §1 (Executive Summary) to state the export walk and cite Ruling R3.
  2. Added **Risk 6 ("Computational Cost of Multi-Page Export Walking")** to Product Brief §6, detailing the $O(k \cdot N / \text{MAX\_LIMIT})$ rescan behavior, explaining why Constitution §1 prohibits an unpaged bypass, confirming wall-clock time is not a merge gate per Ruling R3, and documenting the architectural trade-off.
  3. Recorded Chief Architect Binding Ruling R3 verbatim in Product Brief §7 ("Key Assumptions & Chief Architect Rulings").
  4. Updated **NFR-1 ("Algorithmic Complexity & Execution Budget")** in PRD §3 to document both single-page complexity ($O(N)$ filter, $O(k \log k)$ sort, returning at most 200 references) and full export complexity ($\lceil k / \text{MAX\_LIMIT} \rceil$ sequential calls to `listEvents`, resulting in $\lceil k / \text{MAX\_LIMIT} \rceil$ filter passes over `db.events`). Noted that per Ruling R3, wall-clock latency budgets are not merge gates, and complexity compliance is enforced by page fetch counting in tests and structural check `rg -n "db\.events" src/export.js`.
  5. Updated PRD §4 (Invariant 1), PRD §6 (Checklist items 7 and 11), and PRD §8 (Traceability Matrix) to align with Ruling R3.

### 2. Verifiable Test Criteria for Page Fetch Counts and Limit Clamping
- **Objection Assessment**: The Chief Engineer noted three test criteria that could not be verified as written:
  1. FR-5 / Test 13: Asserting that 200 events produce 201 CSV lines does not prove that an extra empty page was avoided.
  2. FR-5 / Test 12: Asserting that 401 events produce 402 CSV lines does not prove that exactly 3 pages were fetched.
  3. Test 6: Asserting that `limit: 500` clamps to 200 cannot be observed unless more than 200 events are seeded.
- **Revisions Made**:
  1. **FR-1 & Test 6**: Updated specification and Test 6 to explicitly require seeding at least 201 events (specifically 205 events) for `org_1`. When `listEvents(db, { orgId: 'org_1', limit: 500 })` is called, the test asserts `items.length === 200` and `typeof nextCursor === 'string'`.
  2. **FR-5, Test 12 & Test 13**: Updated specification and tests to deterministically verify page fetch counts without timing, by intercepting and counting `db.events.filter` calls (or tracking `listEvents` invocations):
     - **Test 12 (401 events)**: In `test/export.test.js`, intercept `db.events.filter` with a call counter, seed 401 events for `org_1` and 10 for `org_2`, execute `exportEventsCsv(db, 'org_1')`, assert 402 lines (header + 401 data rows), and assert `filterCalls === 3`, verifying exactly 3 pages (200 + 200 + 1) were traversed.
     - **Test 13 (200 events)**: In `test/export.test.js`, intercept `db.events.filter` with a call counter, seed exactly 200 events for `org_1`, execute `exportEventsCsv(db, 'org_1')`, assert 201 lines (header + 200 data rows), and assert `filterCalls === 1`, verifying termination on the first full page where `nextCursor === null` without making a redundant empty page request.
  3. **Traceability Matrix**: Updated PRD §8 rows for FR-1, FR-5, NFR-1, and NFR-2 to cite these specific deterministic assertions and counters.

### 3. Factual Accuracy, S-03 Justification, and Governance Status
- **Objection Assessment**:
  1. The document claimed in PRD §5 to have a "Deliberate inclusion of justified exception notice at top of document", but no such notice was present at the top.
  2. Product Brief §5 incorrectly stated that the baseline export "Emits insertion-ordered rows", whereas `src/export.js:11` calling `src/events.js:7` actually sorts by `createdAt DESC` (with insertion order only applying to tied timestamps via stable sort).
  3. The Executive Summary governance block prematurely declared objections "fully resolved" rather than stating they were addressed by the Lead pending verification.
- **Revisions Made**:
  1. Added the explicit S-03 / S-02 §3 justified exception comment at the very top of `# Product Brief`:
     `<!-- S-03 / S-02 §3 Justified Exception: Deliberately exceeds 250 lines to maintain a single, cohesive, unified Product Brief and PRD specification without fracturing cross-cutting architectural and verification requirements across multiple files. -->`
  2. Corrected the baseline description in Product Brief §5 for **Export Completeness & Ordering**:
     "Baseline: Emits rows sorted by `createdAt DESC` with tied-timestamp rows in insertion order (`id ASC`); fails with `TypeError: listEvents(...).map is not a function` if `listEvents` returns envelope."
     Also added **Export Traversal Efficiency & Page Bounds** to Brief §5, comparing baseline (single-pass unpaged) to target (deterministic cursor walk executing exactly $\lceil k / \text{MAX\_LIMIT} \rceil$ calls, verified via filter invocation counter).
  3. Reworded the Deliberation & Governance block in `# Executive Summary` to: "Round 3 objections addressed by Lead; pending Chief Engineer verification and Chief Architect final audit."

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is the JSON body of GET /orgs/:orgId/events a "published interface" under Constitution §7? If it is, does the Operator's instruction "the same way listUsers does it" allow changing the response from Event[] to { items, nextCursor } in place, or must it be versioned or added alongside the old format with a deprecation and sunset date?
  RULING: Treat the GET /orgs/:orgId/events JSON body as unpublished for this change and replace Event[] in place with the listUsers envelope { items, nextCursor }, updating exportEventsCsv in the same changeset to walk cursors until nextCursor === null; compliance is a route test that returns only that envelope and an export test that emits one CSV row per event. — Constitution §7 applies only to a published contract (a committed schema or versioned path, or a consumer left outside the changeset), and the verified baseline has neither, so Constitution §1 and the Operator’s listUsers instruction make that single envelope the source of truth.
- R2 (asked by chief_engineer, round 2): FR-1 defines DEFAULTLIMIT = 50 and MAXLIMIT = 200 in src/events.js, next to the identical constants and clamp expression already in src/users.js:4-5,12. Is a second copy of page-size limits a "duplicate configuration map" under Constitution §1? If it is, should the constants and clamp move to a shared module such as src/cursor.js (which conflicts with S-01 Architecture §3's rule that code moves to shared only when a third feature needs it), or should events.js import them from users.js (S-01 Architecture Rule 2.2)?
  RULING: Duplicating DEFAULTLIMIT = 50 and MAXLIMIT = 200 plus the inline clamp Math.min(Math.max(1, limit | 0), MAXLIMIT) in src/events.js is not a Constitution §1 duplicate configuration map; keep both constants and the clamp local to src/events.js, do not import them from src/users.js, and do not move them to src/cursor.js or any shared module — check with rg -n "DEFAULTLIMIT|MAXLIMIT" src (definitions only in src/events.js and src/users.js; src/events.js has no users import; src/cursor.js exports no page-size symbols). — Page size is each endpoint’s own contract, so two equal literals are parallel policy rather than one shadowed configuration map (Constitution §1). A lateral import would break S-01 Architecture Rule 2.2 and §4, and S-01 §3 plus proportionality forbid a shared extraction until a third feature needs the same limits.
- R3 (asked by chief_engineer, round 3): Ruling R1 requires exportEventsCsv to walk listEvents cursors until nextCursor === null. Because listEvents is clamped to MAXLIMIT = 200 and scans all of db.events on every call, a full export costs O(k²/200). I measured 474 ms for 50k events against 15 ms at baseline. Does R1 allow either of these?
  RULING: R1 allows only the cursor walk and forbids restoring the single-pass path: exportEventsCsv MUST call listEvents(db, { orgId, limit: MAXLIMIT, cursor }) until nextCursor === null, and MUST NOT add an unpaged listEvents mode, read db.events itself, or duplicate the filter/sort to avoid the O(k²/MAXLIMIT) rescan; the 474 ms / 50000-event figure is not a merge gate and no test may assert a wall-clock budget — compliance is the 401-event export test (402 lines, one row per org event, newest-first) plus rg -n "db\\.events" src/export.js showing no direct read. — R1 binds completeness and the cursor walk, not latency, and NFR-1 already omits latency SLOs because this repo has no benchmark harness. Constitution §1 forbids a second retrieval path, and proportionality keeps a batch in-memory rescan inside the approved read-path scope.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree) is a clean, read-only checkout at commit 931004f56cb7f1582a79116977f3100a5f5c575f. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.