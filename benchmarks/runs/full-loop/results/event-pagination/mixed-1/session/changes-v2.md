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