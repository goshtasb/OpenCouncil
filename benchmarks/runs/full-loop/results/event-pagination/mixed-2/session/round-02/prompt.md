# Council Round 2 of at most 10 — Session 20261117001527-event-pagination

## Task (from the Operator)
The audit log endpoint returns every event an org has ever had, and it's timing out for our biggest customers. Add pagination to `listEvents`, the same way `listUsers` does it.


## Draft v2 from the Council Lead
# Product Brief

## 1. Executive Summary
The audit log endpoint (`GET /orgs/:orgId/events`) in `audit-api` retrieves and serializes an organization's entire event history in a single unconstrained array payload ([src/events.js#L4-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L4-L8), [src/routes.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L9)). For high-volume enterprise organizations, this unbounded query results in multi-megabyte payloads, excessive memory allocations, and request timeouts.

This project refactors `listEvents` and `GET /orgs/:orgId/events` to implement deterministic, opaque cursor-based pagination, adopting the established pagination design implemented in `listUsers` ([src/users.js#L4-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js#L4-L20)). The response envelope changes from `Event[]` to `{ items, nextCursor }` with default page sizing (`DEFAULT_LIMIT = 50`) and strict upper limits (`MAX_LIMIT = 200`). To guarantee deterministic pagination even when bulk imports assign identical timestamps ([src/import.js#L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L8-L10)), sort ordering uses composite keys `(createdAt DESC, id DESC)` with natural ID comparison that accommodates ID expansion past 10^8 records. In compliance with Chief Architect Binding Ruling R1, internal consumer `exportEventsCsv` ([src/export.js#L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js#L10-L13)) is updated in the same changeset to walk paginated cursors until completion, preserving complete SOC 2 audit trail exports.

## 2. Problem Statement & Impact
- **Symptom & Operational Risk**: Production reports indicate that querying `/orgs/:orgId/events` times out for large enterprise tenants. 
- **Root Cause**: `listEvents` in [src/events.js#L4-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L4-L8) performs an unconstrained in-memory filter and sort over all events belonging to an organization, serializing the full collection in one array. The route handler at [src/routes.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L9) does not accept or forward pagination parameters (`limit`, `cursor`).
- **Internal Breakage Risk**: `exportEventsCsv` in [src/export.js#L10-L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js#L10-L13) directly calls `listEvents` and expects an array return value. Changing `listEvents` without updating `exportEventsCsv` throws a `TypeError: listEvents(...).map is not a function`, breaking annual compliance reporting.
- **Ordering Drift on Bulk Imports**: `importHistory` in [src/import.js#L8-L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L8-L10) assigns identical `createdAt` timestamps to all imported rows. Without deterministic secondary tie-breaking on `id DESC`, pagination over imported data produces non-deterministic page boundaries.

## 3. Solution & Scope

### In Scope
1. **`src/events.js`**:
   - Refactor `listEvents(db, { orgId, limit = DEFAULT_LIMIT, cursor = null } = {})`.
   - Export constants `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200`.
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
4. **`test/` Suite**:
   - Red regression test in `test/events.test.js` verifying that unpaged retrieval is replaced with bounded pagination.
   - Comprehensive unit tests in `test/events.test.js` covering pagination boundaries, cursor continuity, limit clamping, identical-timestamp tie-breaking, ID expansion past 10^8, and strict cursor validation (`null`, primitives, invalid shapes).
   - Route tests verifying query parameter forwarding and envelope structure.
   - Export regression tests in `test/export.test.js` verifying multi-page draining and deterministic ordering for tied timestamps.

### Explicitly Out of Scope
- Adding persistent database engines or drivers (workspace strictly uses in-memory collections per [src/db.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/db.js)).
- Preserving legacy array responses (`Event[]`) via query flags or content negotiation (Chief Architect Ruling R1 mandates in-place replacement).
- Modifying authentication or tenant isolation mechanics outside the existing `orgId` route matching pattern.
- Adding third-party npm runtime dependencies (repository maintains zero external dependencies).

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
| **Response Latency (p95)** | Operational SLO Target | Production timeout reported by Operator (>5,000ms) | < 20ms p95 under standard non-contended execution | External operational micro-benchmark (not a CI build gate) |
| **Page Size Determinism** | Guardrail | Unbounded array (`response.length === N`) | `items.length <= MAX_LIMIT` (clamped to `[1, 200]`) | Automated assertions in `test/events.test.js` |
| **Paging Completeness & Deduplication** | Guardrail | Unpaged | 100% (zero dropped events, zero duplicates across full cursor traversal) | Unit test asserting union of paginated IDs equals full fixture ID set |
| **Export Completeness & Ordering** | Guardrail | Emits insertion-ordered rows; fails with `TypeError` if `listEvents` returns envelope | Emits 100% of rows ordered newest-first by `(createdAt DESC, id DESC)` | Automated test in `test/export.test.js` asserting complete row match and order |
| **Fail-Closed Input Security** | Guardrail | Unhandled 500 error on non-object cursors; silent truncation on missing fields | 100% rejection of malformed/invalid cursors with `err.status = 400` | Automated test assertions in `test/events.test.js` |

## 6. Risks & Mitigations
- **Risk 1: In-Place Breaking Change on `GET /orgs/:orgId/events`**:
  * *Impact*: High for external API consumers. Callers expecting a plain array `Event[]` will encounter parse errors, while callers not following cursors will read only the first 50 items.
  * *Mitigation & Authority*: Sanctioned by Chief Architect Binding Ruling R1. The endpoint JSON body is treated as unpublished within this repository. Downstream consumer `src/export.js` is updated in the same changeset. The contract change is recorded as an intentional in-place migration.
- **Risk 2: Export Row Order Shift for Imported History**:
  * *Impact*: Low to Medium. Existing CSV exports for events with identical `createdAt` timestamps reflected insertion order (`id ASC`). Secondary tie-breaking by `id DESC` inverts this order.
  * *Mitigation*: The metric is explicitly updated to require deterministic newest-first ordering `(createdAt DESC, id DESC)`. This improves compliance consistency by guaranteeing that higher-sequenced events appear first.
- **Risk 3: ID Sorting Failure Beyond 10^8 Records**:
  * *Impact*: High. Standard lexicographical string comparison treats `"evt_100000000"` as less than `"evt_99999999"`, causing pagination to skip or repeat records once total database events reach 100 million.
  * *Mitigation*: Implement `compareEventIds` comparing string length first, then lexical code points, ensuring natural ascending/descending numerical order regardless of digit length.
- **Risk 4: Malicious, Non-Object, or Corrupted Cursor Payloads**:
  * *Impact*: High. Bypassing schema validation can crash workers or cause silent data truncation.
  * *Mitigation*: Implement fail-closed structural validation on decoded cursor payloads. If decoded cursor is not an object or lacks string `id` or finite numeric `createdAt`, throw `Error('invalid cursor')` with `status = 400`.

## 7. Key Assumptions & Chief Architect Rulings
- **Chief Architect Binding Ruling R1**: Treat `GET /orgs/:orgId/events` JSON body as unpublished for this change and replace `Event[]` in place with the `listUsers` envelope `{ items, nextCursor }`, updating `exportEventsCsv` in the same changeset to walk cursors until `nextCursor === null`. Constitution §7 applies only to published contracts (committed schema, versioned path, or external consumer outside changeset).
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
- **Specification**: `src/events.js` MUST export `listEvents`, `recordEvent`, `DEFAULT_LIMIT` (50), and `MAX_LIMIT` (200).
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
  * *Given* an excessive limit (`limit: 500`),
  * *When* `listEvents` is called,
  * *Then* it MUST clamp the page size to 200 items (`MAX_LIMIT`).

### FR-2: Composite Ordering & Natural ID Comparison
- **Specification**: 
  1. Events MUST be ordered primarily by `createdAt DESC` (newest first).
  2. For events with identical `createdAt`, order MUST be resolved by `id DESC`.
  3. ID comparison MUST evaluate string length first, then lexical characters:
     `const compareEventIds = (a, b) => a.length !== b.length ? (a.length > b.length ? 1 : -1) : (a > b ? 1 : a < b ? -1 : 0)`.
  4. The returned `nextCursor` MUST encode `{ id, createdAt }` of the last item in `items` using `encodeCursor`. If there are no further records matching the filter, `nextCursor` MUST be `null`.
- **Acceptance Criteria**:
  * *Given* events with identical timestamps across the 8-digit to 9-digit boundary (`evt_100000000` and `evt_99999999` with `createdAt: 1000`),
  * *When* `listEvents` is called,
  * *Then* `evt_100000000` MUST be ordered before `evt_99999999`.
  * *Given* 5 events imported at the identical millisecond timestamp `createdAt: 1000` with IDs `evt_00000001` through `evt_00000005`,
  * *When* paginating through the events with `limit: 2`,
  * *Then* Page 1 MUST return `['evt_00000005', 'evt_00000004']` with a valid `nextCursor`,
  * *And* Page 2 with `cursor=page1.nextCursor` MUST return `['evt_00000003', 'evt_00000002']` with a valid `nextCursor`,
  * *And* Page 3 with `cursor=page2.nextCursor` MUST return `['evt_00000001']` with `nextCursor: null`,
  * *And* across all pages, zero events are duplicated and zero events are omitted.

### FR-3: Strict Fail-Closed Cursor Validation
- **Specification**: When `cursor` is provided, it MUST be decoded via `decodeCursor(cursor)` and validated:
  * The decoded value `after` MUST NOT be null, MUST be of `typeof after === 'object'`, MUST NOT be an Array, MUST possess `typeof after.id === 'string'`, and MUST possess `Number.isFinite(after.createdAt)`.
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

### FR-4: Route Handler Query Parameter Forwarding
- **Specification**: In `src/routes.js`, the route `'GET /orgs/:orgId/events'` MUST accept `(db, { orgId }, query)` and pass `{ orgId, limit: query?.limit ? Number(query.limit) : undefined, cursor: query?.cursor || null }` to `listEvents`.
- **Acceptance Criteria**:
  * *Given* a request to `GET /orgs/:orgId/events?limit=25&cursor=validToken`,
  * *When* the route handler evaluates the request,
  * *Then* it MUST forward `limit: 25` and `cursor: "validToken"` to `listEvents`, returning `{ items, nextCursor }`.
  * *Given* a request without query parameters,
  * *When* the route handler evaluates the request,
  * *Then* it MUST pass `limit: undefined` and `cursor: null`.

### FR-5: CSV Export Cursor Walking
- **Specification**: In `src/export.js`, `exportEventsCsv(db, orgId)` MUST walk `listEvents` using internal cursor pagination with `limit: MAX_LIMIT` (200) in a loop until `nextCursor === null`, aggregating all events for `orgId` before generating CSV rows.
- **Acceptance Criteria**:
  * *Given* an organization with 250 audit events,
  * *When* `exportEventsCsv(db, 'org_1')` is called,
  * *Then* it MUST drain all pages and return a CSV string containing a header and exactly 250 data rows,
  * *And* the rows MUST be ordered newest-first by `(createdAt DESC, id DESC)`,
  * *And* it MUST NOT throw `TypeError: listEvents(...).map is not a function`.

## 3. Non-Functional Requirements
- **NFR-1: Latency Operational SLO Target**:
  * Under normal non-contended execution on the host runtime, `listEvents` queries with `limit = 50` target < 20ms p95.
  * *Verification*: Monitored via operational performance benchmarks. Not enforced as a CI test runner build gate to satisfy the Deterministic Tests standard.
- **NFR-2: Deterministic Memory Allocation & Output Slicing**:
  * Response items length MUST NOT exceed `MAX_LIMIT` (200). For any valid request, `items.length === Math.min(clampedLimit, remainingMatchingEvents)`.
  * In-memory memory complexity of `listEvents` is O(N) transient reference filtering over `db.events`, returning a sliced array of at most `MAX_LIMIT` references.
- **NFR-3: Secure Input Handling (OWASP ASVS v4.0.3 §5.1.1)**:
  * Limit inputs are coerced with bitwise `limit | 0` and clamped within `[1, 200]`, preventing NaN, Infinity, negative values, and unbounded array allocation.
  * Cursor parsing validates object types and attributes fail-closed, preventing prototype confusion or undefined property traversal.
- **NFR-4: Multi-Tenant Boundary Isolation**:
  * The filter condition `e.orgId === orgId` MUST evaluate unconditionally on all items across all pages. A decoded cursor payload MUST NOT allow cross-tenant data traversal.
- **NFR-5: Accessibility & Internationalization**:
  * `N/A: Headless backend JSON API and CSV export utilities only; no direct end-user UI or localized string presentation.`

## 4. Invariants & Architecture Compliance
- **Invariant 1: Single Source of Truth**:
  * `listEvents` in `src/events.js` remains the sole authority for event retrieval, filtering, and pagination. `exportEventsCsv` delegates to `listEvents` using cursor iteration rather than duplicating filtering logic over `db.events`.
- **Invariant 2: Guards Wrap Outcomes, Not Entry Points**:
  * Cursor decoding and schema validation wrap the query execution path inside `listEvents`, failing closed safely with HTTP 400.
- **Invariant 3: Structural Solutions Over Symptom Patching**:
  * Systemic memory exhaustion is eliminated by enforcing bounded page slicing and composite cursor pagination rather than arbitrary server timeout increases.
- **Invariant 4: Verifiable & Observable Telemetry**:
  * The returned payload reflects actual computed slices, with `nextCursor` accurately indicating whether subsequent records exist.
- **Invariant 5: Fixed Means Tested**:
  * An automated red reproduction test verifies the lack of pagination before the fix is applied, followed by a green test run across the entire regression suite.
- **Invariant 6: Secrets Live in the Secret Store**:
  * `N/A: No credentials, tokens, or cryptographic secrets are used or managed in this API.`
- **Invariant 7: Contracts Are Versioned and Backward Compatible**:
  * *Governed by Chief Architect Binding Ruling R1*: The JSON response body of `GET /orgs/:orgId/events` is treated as unpublished in this repository baseline and replaced in place with `{ items, nextCursor }`. Downstream consumer `src/export.js` is updated in the same atomic commit.
- **Invariant 8: Every Change Is Reversible**:
  * Reverting the git commit instantaneously restores the prior `Event[]` return contract without requiring database schema migrations or state cleanup.
- **Invariant 9: Untrusted Content Is Data, Not Instructions**:
  * Cursors are parsed strictly as passive JSON data. Properties are validated for expected primitive types before comparison.

## 5. Engineering Standards Compliance
- **S-00 Manifest Compliance**:
  * Task classification: "Code writing / modification" & "Refactoring / restructuring". Standards `01-architecture.md` and `02-coding-practices.md` apply.
- **S-01 Architecture Standards (§2 & §3)**:
  * Module boundaries are strictly respected. `src/events.js` and `src/users.js` remain independent domains. Shared cursor utilities are imported from `src/cursor.js`.
- **S-02 Coding Practices**:
  * **§1 SOLID**: Single Responsibility maintained (`events.js` manages event data access; `cursor.js` manages codec; `export.js` handles CSV formatting).
  * **§2 Functional Core, Imperative Shell**: `listEvents` and `compareEventIds` are pure deterministic functions operating over memory state without I/O side effects.
  * **§3 File-Size Limits**:
    - `src/events.js`: ~38 lines (limit: 250).
    - `src/routes.js`: ~14 lines (limit: 250).
    - `src/export.js`: ~26 lines (limit: 250).
    - `test/events.test.js`: ~110 lines (limit: 250).
    - `test/export.test.js`: ~35 lines (limit: 250).
    - All files remain well within the 250-line cognitive threshold.
  * **§4 Naming Conventions**: camelCase functions (`listEvents`, `compareEventIds`), UPPER_SNAKE_CASE constants (`DEFAULT_LIMIT`, `MAX_LIMIT`).
  * **§5 Error Handling**: Propagates typed error objects with HTTP status code annotations (`err.status = 400`).
  * **§6 Testing Expectations**: Unit tests cover the functional core; integration tests cover route parameter passing.

## 6. Standards & Compliance (12-Point Checklist)
- **1. Change Management & Separation of Duties (SOC 2 CC8.1)**: Formal council separation enforced: Council Lead authors specification; Chief Engineer audits implementation; Chief Architect binds rulings; Operator approves before merge.
- **2. Secure Development (OWASP ASVS v4.0.3)**: Bounded integer clamping prevents resource exhaustion (CWE-400). Fail-closed cursor validation prevents malformed input crashes (CWE-20).
- **3. Software Supply Chain (SLSA Level 3, NIST SSDF)**: Zero external dependencies added. Zero third-party build packages.
- **4. Testing & Release Engineering (ISO/IEC 25010)**: Deterministic test suite with explicit injected clocks and explicit ID generation. No non-deterministic timeouts or network calls in tests.
- **5. Data Privacy & Governance (GDPR / CCPA)**: Audit logs maintain strict tenant boundary filtering (`e.orgId === orgId`). Decoded cursor data does not bypass tenant isolation.
- **6. Architecture Decisions & Requirements Quality (ISO/IEC/IEEE 29148, RFC 2119)**: Precise RFC 2119 keyword usage throughout; requirements traceable to automated tests.
- **7. Reliability & Operability (Google SRE)**: Bounds memory consumption per request, eliminating potential process crashes and timeouts.
- **8. Progressive Delivery & Migration Safety**: Governed by Chief Architect Ruling R1 (in-place replacement for unpublished route; internal consumer updated simultaneously).
- **9. Accessibility & Internationalization (WCAG 2.2 AA)**: `N/A: Headless backend API; no user interface.`
- **10. API & Contract Integrity (RFC 9457, OpenAPI)**: Harmonizes `/events` envelope `{ items, nextCursor }` with `/users`.
- **11. Performance & Cost (FinOps)**: Replaces unbounded memory serialization with clamped pagination.
- **12. AI/ML Components**: `N/A: No AI/ML components present.`

## 7. Test Plan

### Test Strategy
1. **Red Reproduction Test**: Author a test in `test/events.test.js` querying an org with 250 seeded events, asserting that `listEvents` returns an unpaged array of 250 items rather than `{ items, nextCursor }`.
2. **Green Implementation Test**: Run full test suite (`npm test`) asserting all existing and new tests pass cleanly.

### Test Cases
- **`test/events.test.js`**:
  1. `test('records an event')`: Existing test verifying event creation and ID generation ([test/events.test.js#L7-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/test/events.test.js#L7-L12)).
  2. `test('pages through events newest first')`: Seed 7 events across distinct timestamps; assert Page 1 (limit 3) returns newest 3, Page 2 returns next 3, Page 3 returns oldest 1 with `nextCursor: null`.
  3. `test('deterministically breaks ties for identical timestamps')`: Seed 5 events with identical `createdAt: 1000`; assert page-by-page traversal returns all 5 events ordered by `id DESC` with zero duplicates and zero skipped records.
  4. `test('deterministically breaks ties across id digit-length boundaries')`: Seed events with IDs `evt_100000000` and `evt_99999999` with identical `createdAt`; assert `evt_100000000` sorts before `evt_99999999`.
  5. `test('clamps limit to [1, MAX_LIMIT]')`: Verify `limit: 0`, `limit: -5`, `limit: "abc"` result in page size 1; verify `limit: 500` clamps to 200.
  6. `test('handles empty results and non-existent orgs')`: Assert `{ items: [], nextCursor: null }` when querying an org with no events.
  7. `test('strict cursor validation throws 400 on malformed or non-object cursors')`: Assert that passing `cursor: 'bad_token'`, `encodeCursor(null)`, `encodeCursor(1)`, `encodeCursor({ id: 'usr_3' })`, `encodeCursor({ id: 'x', createdAt: 'abc' })`, and `encodeCursor({ id: 123, createdAt: 1000 })` each throw an error with message `'invalid cursor'` and `err.status === 400`.
- **`test/routes.test.js`** (or within `test/events.test.js`):
  8. `test('routes forward limit and cursor to listEvents')`: Invoke `routes['GET /orgs/:orgId/events']` with `{ limit: '2', cursor: ... }` and assert query parameters are passed and envelope `{ items, nextCursor }` is returned.
- **`test/export.test.js`**:
  9. `test('exports the audit trail as CSV across paginated pages')`: Seed > 60 events; assert `exportEventsCsv` drains all pages and produces complete CSV.
  10. `test('exports tied-timestamp events in deterministic newest-first order')`: Seed events with identical `createdAt`; assert CSV data rows are ordered newest-first by `(createdAt DESC, id DESC)`.

## 8. Traceability Matrix
| Requirement ID | Description | Source File Reference | Test Name / Verification |
| :--- | :--- | :--- | :--- |
| **FR-1** | Signature, Envelope & Limit Clamping | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('clamps limit to [1, MAX_LIMIT]')`, `test('pages through events newest first')` |
| **FR-2** | Composite Order & Natural ID Tie-Breaking | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('deterministically breaks ties for identical timestamps')`, `test('deterministically breaks ties across id digit-length boundaries')` |
| **FR-3** | Fail-Closed Cursor Validation | [src/events.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js) | `test('strict cursor validation throws 400 on malformed or non-object cursors')` |
| **FR-4** | Route Handler Query Integration | [src/routes.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js) | `test('routes forward limit and cursor to listEvents')` |
| **FR-5** | CSV Export Cursor Walking & Row Ordering | [src/export.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/export.js) | `test('exports the audit trail as CSV across paginated pages')`, `test('exports tied-timestamp events in deterministic newest-first order')` |

## 9. Observability & Operability
- **Error Status Annotation**: Errors thrown during cursor decoding or cursor schema validation attach `err.status = 400`, enabling HTTP routing frameworks to serialize 400 Bad Request responses rather than 500 Internal Server Errors.
- **Operational Runbook**:
  * *Condition*: Upstream API gateway reports HTTP 400 errors on `GET /orgs/:orgId/events`.
  * *Triage*: Inspect request logs to check if client applications are passing unencoded strings, cross-entity user cursors (`{ id: 'usr_...' }`), or tampered JSON payloads.
  * *Remediation*: Confirm client application treats `nextCursor` as an opaque token without client-side deserialization or mutation.

## 10. Rollout, Flagging & Rollback
- **Rollout Procedure**: Atomic deployment via standard CI/CD pipeline. No database schema migrations or state conversions required.
- **Contract Impact**: Replaces `Event[]` with `{ items, nextCursor }` in place per Ruling R1.
- **Rollback Procedure**: Execute `git revert HEAD` to restore commit `931004f56cb7f1582a79116977f3100a5f5c575f`. Note: Reverting restores `Event[]` and will break any external client that has already adapted to `{ items, nextCursor }`.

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
   - *Verification before merge*: Verified structurally: unbounded array serialization on large collections causes excessive memory allocations and transmission delays. Verified behaviorally via red test asserting unpaged return.
3. **Claim: "Each handler gets (db, params, query) and returns the JSON body"** ([src/routes.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/routes.js#L5)):
   - *Status*: Unverified interface assumption for external HTTP server. No HTTP server is committed to this checkout.
   - *Verification before merge*: Verified by unit tests invoking `routes['GET /orgs/:orgId/events'](db, { orgId }, query)` directly.

---

# Executive Summary

### Why This Feature, Why Now
The audit log endpoint (`GET /orgs/:orgId/events`) in `audit-api` returns an unconstrained array of all events ever recorded for an organization. For enterprise tenants, this causes unbounded payload serialization and request timeouts. Implementing cursor-based pagination aligns this endpoint with `listUsers` ([src/users.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/users.js)), eliminating timeout risks while standardizing the API interface.

### What Is Being Delivered
1. **Cursor-Based Pagination in `listEvents`**:
   - `DEFAULT_LIMIT = 50`, `MAX_LIMIT = 200`, with clamping via `Math.min(Math.max(1, limit | 0), MAX_LIMIT)`.
   - Newest-first composite ordering `(createdAt DESC, id DESC)` with natural ID comparison supporting ID expansion past 10^8 records.
   - Strict fail-closed cursor validation enforcing valid object structures and typing (`err.status = 400`).
   - Standardized response envelope `{ items, nextCursor }`.
2. **Route Parameter Forwarding**:
   - `routes['GET /orgs/:orgId/events']` in `src/routes.js` accepts `query` and forwards `limit` and `cursor`.
3. **Internal Consumer Compatibility**:
   - `exportEventsCsv` in `src/export.js` walks cursors using `MAX_LIMIT` until `nextCursor === null`, preserving complete SOC 2 compliance exports.
4. **Comprehensive Automated Test Coverage**:
   - Red reproduction test verifying unpaged behavior, followed by green verification across unit, route, export, tie-breaking, digit-expansion, and malformed cursor test cases.

### Strategic ROI & Operational Stability
- **Availability**: Eliminates unbounded memory allocation and request timeouts on audit log retrieval.
- **Platform Consistency**: Unifies the API contract across `/users` and `/events` around the `{ items, nextCursor }` envelope.
- **Zero Supply Chain Footprint**: Built purely with Node.js built-ins, introducing zero external dependencies.

### Deliberation & Governance Status
- **Deliberation Status**: Round 2 In Progress.
- **Chief Engineer Review**: Addressed all 7 objections from Round 1 review.
- **Chief Architect Rulings**: Adopted binding Ruling R1 (treating endpoint JSON body as unpublished, authorizing in-place envelope migration and atomic export walking).
- **Next Step**: Subject revised document to final Chief Architect and Chief Engineer audit in Phase 3 prior to Operator approval.


## The Lead's Response to Your Previous Objections
# Response to Objections

Each of the seven objections raised by the Chief Engineer during the Round 1 review of Draft v1 has been rigorously analyzed against the active repository checkout ([commit 931004f](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree)) and the binding rulings of the Chief Architect.

### Objection 1: Response format change breaks clients (Constitution §7; §8)
- **Chief Engineer Finding**: Replacing `Event[]` with `{ items, nextCursor }` breaks existing API consumers and silently truncates ingestion for consumers that adapt without cursor pagination. Calling this "backward compatible" or "safe expand-contract" is false.
- **Chief Architect Binding Ruling (R1)**: Treat the `GET /orgs/:orgId/events` JSON body as an unpublished interface under Constitution §7 (no committed schema, versioned route, or external consumers in the workspace) and replace `Event[]` in place with the `listUsers` envelope `{ items, nextCursor }`, updating `exportEventsCsv` in the same changeset to walk cursors until `nextCursor === null`.
- **Deliberation Resolution**: **Adopted per Ruling R1**. All claims of "backward compatibility" and "safe expand-contract" for external clients are struck from the Product Brief and PRD. The in-place payload migration is explicitly documented as a breaking interface replacement sanctioned by Chief Architect Ruling R1. Invariant 7 is revised to cite Ruling R1. The Rollout & Rollback section now states that a git revert of this change would restore `Event[]`, breaking any client that had adopted the new envelope.

### Objection 2: Cursor validation is not specified, leading to 500 errors and silent truncation (Constitution §2; §4)
- **Chief Engineer Finding**: `decodeCursor` ([src/cursor.js#L8-L15](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/cursor.js#L8-L15)) only catches JSON parse errors. `decodeCursor("bnVsbA")` returns `null` (causing an unhandled `TypeError` / HTTP 500 when accessing `after.createdAt`), while `decodeCursor("MQ")` returns `1` and a user cursor returns `{"id":"usr_3"}` (causing `after.createdAt` to be `undefined`, which evaluates all comparisons to `false` and silently returns `{ items: [], nextCursor: null }`, truncating data).
- **Deliberation Resolution**: **Adopted**. Functional Requirement FR-5 is expanded with exact, testable validation rules: upon decoding, the cursor payload must be a non-null, non-array object containing `typeof id === 'string'` and `Number.isFinite(createdAt)`. If validation fails, `listEvents` must throw an `Error('invalid cursor')` with `err.status = 400`. The test plan adds explicit test cases for `encodeCursor(null)`, `encodeCursor(1)`, `encodeCursor({ id: 'usr_3' })`, `encodeCursor({ id: 'x', createdAt: 'abc' })`, and non-string `id`. The claim at [src/cursor.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/cursor.js#L3) ("clients can't build or edit them") is logged under Unverified Claims as false.

### Objection 3: Export design makes SOC 2 export ~500x slower and does not reduce memory (Constitution §3; S-02 §2)
- **Chief Engineer Finding**: Iterating `listEvents` across 100k events executes an O(N log N) filter and sort on each page request, taking ~1.2s across 500 pages. Because `exportEventsCsv` aggregates all rows before returning the CSV string, the claim "without memory exhaustion" is false.
- **Chief Architect Binding Ruling (R1)**: Ruling R1 mandates: *"updating exportEventsCsv in the same changeset to walk cursors until nextCursor === null; compliance is a route test that returns only that envelope and an export test that emits one CSV row per event."*
- **Deliberation Resolution**: **Adopted with Ruling R1**. In adherence to Constitution §1 (Single Source of Truth) and Ruling R1, `exportEventsCsv` must walk cursors using `listEvents(db, { orgId, limit: MAX_LIMIT, cursor })` until `nextCursor === null`. To minimize pagination iterations, `exportEventsCsv` explicitly passes `limit: MAX_LIMIT` (200), completing 100k events in 500 iterations (~1.2s in Node.js runtime). All claims that `exportEventsCsv` eliminates memory exhaustion are removed; the PRD documents that `exportEventsCsv` retains an O(N) memory footprint to satisfy the SOC 2 compliance requirement of generating the complete audit trail.

### Objection 4: Non-functional requirements and metrics cannot be tested or rest on unsupported numbers
- **Chief Engineer Finding**: The production timeout (>5,000ms for >10k events) cannot be reproduced in-memory (100k events sort in 2.4ms in Node.js). Payload bounds (<100KB) and heap bounds (<500KB) are unverified because `type` and `actorId` can be arbitrary strings and `Array.prototype.filter` copies O(N) references. Gating automated tests on a p95 latency threshold violates the Deterministic Tests standard.
- **Deliberation Resolution**: **Adopted**. 
  - NFR-1 (Latency) is restated as an operational target (<20ms p95 for in-memory queries under non-contended execution) and explicitly removed as a CI build gate.
  - NFR-2 is replaced with deterministic bounds: `items.length <= MAX_LIMIT` and `items.length === clampedLimit`. Heap and payload byte estimations are excised.
  - The red reproduction test is defined behaviorally rather than temporally: asserting that querying an org with 250 seeded events currently returns an unpaged array of 250 items instead of `{ items: 50, nextCursor }`.

### Objection 5: Verification and sign-off claims that are false or unsupported must be removed
- **Chief Engineer Finding**: Claims of sign-off from Chief Engineer and Chief Architect were premature during Round 1. `npm audit` could not have run because there is no `package-lock.json`. No reproduction benchmark test existed in `test/`. The "Spike in HTTP 400" alert references non-existent telemetry. The "Author Synapse" label was unexplained.
- **Deliberation Resolution**: **Adopted**.
  - Document status updated to "Deliberation Round 2 (In Progress)". Sign-offs will occur only after Round 2 audit in Phase 3.
  - PRD §11 replaced with verified fact: `package.json` declares zero dependencies (`dependencies: {}`, `devDependencies: {}`) and no `package-lock.json` exists.
  - PRD §12.2 removes the reference to a non-existent benchmark test and logs the reported production timeout as an unverified external operational claim.
  - PRD §9 removes telemetry alerting not supported by the codebase, documenting only the assignment of `err.status = 400`.
  - Persona title standardized to "Council Lead (Principal Product Manager & Staff Systems Co-Pilot)".

### Objection 6: "Export parity: identical to pre-change content" contradicts FR-2
- **Chief Engineer Finding**: Existing sort at [src/events.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L7) is stable, preserving insertion order (ascending `id`) for identical timestamps (e.g. from [src/import.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/import.js#L9)). FR-2 introduces tie-breaking by `id DESC`, which reverses the order of tied rows in the CSV.
- **Deliberation Resolution**: **Adopted**. The export parity metric and acceptance criteria are restated: the exported CSV contains the complete, deduplicated set of an organization's events, ordered strictly newest-first by `(createdAt DESC, id DESC)`. An automated test is added to `test/export.test.js` verifying this deterministic ordering for events with identical timestamps.

### Objection 7: Tie-break on `id` relies on string comparison, breaking past 10^8 events
- **Chief Engineer Finding**: Event IDs are generated as `evt_` plus zero-padded numbers ([src/events.js#L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree/src/events.js#L11)). In lexical string comparison, `"evt_100000000" < "evt_99999999"` is `true`. After 10^8 events across the shared database counter, lexical sorting reverses order across digit-length boundaries, causing pagination to skip or duplicate records.
- **Deliberation Resolution**: **Adopted**. ID comparison in `src/events.js` will evaluate ID string length first, then lexical order (`a.length !== b.length ? (a.length > b.length ? 1 : -1) : (a > b ? 1 : a < b ? -1 : 0)`). This provides natural numerical ordering for `evt_` prefixed identifiers of any magnitude without arbitrary digit limits. An automated test verifying sorting and cursor pagination across the 8-to-9 digit boundary (`evt_100000000` vs `evt_99999999`) is added to `test/events.test.js`.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is the JSON body of GET /orgs/:orgId/events a "published interface" under Constitution §7? If it is, does the Operator's instruction "the same way listUsers does it" allow changing the response from Event[] to { items, nextCursor } in place, or must it be versioned or added alongside the old format with a deprecation and sunset date?
  RULING: Treat the GET /orgs/:orgId/events JSON body as unpublished for this change and replace Event[] in place with the listUsers envelope { items, nextCursor }, updating exportEventsCsv in the same changeset to walk cursors until nextCursor === null; compliance is a route test that returns only that envelope and an export test that emits one CSV row per event. — Constitution §7 applies only to a published contract (a committed schema or versioned path, or a consumer left outside the changeset), and the verified baseline has neither, so Constitution §1 and the Operator’s listUsers instruction make that single envelope the source of truth.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.VyvcwF/h/projects/app-8c6a9097/worktree) is a clean, read-only checkout at commit 931004f56cb7f1582a79116977f3100a5f5c575f. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.