# Response to Objections

### Objection 1: Reproduction Test Strategy (Constitution §5; Persona "Fixed Means Tested")
- **Verdict**: ADOPTED.
- **Resolution**: In Draft v2, step 1 incorrectly asserted existing buggy behavior (which passed at `931004f` and would fail after the fix). This has been inverted into true red-first regression tests that assert the intended fix:
  1. In `test/events.test.js`: Seed 250 `org_1` events, call `listEvents(db, { orgId: 'org_1' })`, and assert `result.items.length === 50` and `typeof result.nextCursor === 'string'`. At baseline commit `931004f`, this demonstrably fails with `TypeError: Cannot read properties of undefined (reading 'length')` because `listEvents` returns an array where `items` is undefined. Following implementation, this test passes cleanly.
  2. In route testing: Call `routes['GET /orgs/:orgId/events'](db, { orgId: 'org_1' })` and assert `result.items.length === 50` and `typeof result.nextCursor === 'string'`. This demonstrably fails at `931004f` and passes after implementation.
- **Draft Updates**: Updated PRD §7 (Test Strategy & Test Cases) and PRD §8 (Traceability Matrix).

### Objection 2: Export & Route Page Boundary Assertions per Ruling R1
- **Verdict**: ADOPTED.
- **Resolution**:
  1. In `test/export.test.js`, Test 12 now seeds 401 events for `org_1` (with `MAX_LIMIT = 200`), forcing `exportEventsCsv` to walk across three distinct pages (200 + 200 + 1). The test asserts that the resulting CSV contains exactly 402 lines (1 header + 401 data rows), that the set of emitted IDs matches the seeded set exactly, and that there are zero duplicates.
  2. Added an exact full-page export test (Test 13) seeding exactly 200 events, asserting 201 lines (1 header + 200 data rows) to verify that `exportEventsCsv` drains exactly one full page and terminates without executing an extraneous empty page.
  3. Added an exact page-boundary test in `test/events.test.js` (Test 3) seeding 6 events with `limit: 3`. Page 1 returns 3 items with a non-null cursor; Page 2 returns the remaining 3 items with `nextCursor === null`, pinning the `rows.length > size` boundary logic.
  4. In `test/routes.test.js` (Test 10), updated the route assertion to explicitly verify that the returned envelope contains only the allowed keys: `assert.deepEqual(Object.keys(body).sort(), ['items', 'nextCursor'])`, strictly satisfying Ruling R1.
- **Draft Updates**: Updated Brief §3, PRD §2 (FR-4, FR-5), PRD §7 (Test Cases 3, 10, 12, 13), and PRD §8.

### Objection 3: Unsubstantiated Claims, Metrics, and NFR-1 Measurement (Constitution §4)
- **Verdict**: ADOPTED.
- **Resolution**:
  1. *Latency Baseline*: Removed the ungrounded ">5,000ms" baseline from Brief §5. The baseline is stated strictly as "Production request timeouts reported by Operator (unquantified external incident)".
  2. *NFR-1 Measurement*: Removed the synthetic external latency SLA target (`p95 < 20ms`), as no network stack, HTTP server, or benchmark harness exists in this repository. Redefined NFR-1 around algorithmic execution complexity: in-memory execution is bounded by O(N) array filtering and O(k log k) page sorting over matching events, returning an array of at most `MAX_LIMIT` (200) references. Explicitly noted that end-to-end network latency percentiles are governed at the hosting gateway tier.
  3. *SLSA Claim*: Removed "SLSA Level 3" claim from §6 item 3. Stated: "Zero external dependencies added. Zero third-party runtime or build packages (package.json:1-6). SLSA provenance is not claimed as no CI/CD or build pipeline is committed to this repository."
  4. *Approval Timing*: Corrected §6 item 1 to state: "Operator approves the PRD before coding starts."
  5. *Runbook Infrastructure*: Marked request log inspection in PRD §9 as relying on external hosting/gateway infrastructure not verified in this repository, and added it to PRD §12 (Unverified Claims).
  6. *Fail-Closed Baseline*: Corrected Brief §5 baseline for fail-closed input security to "No cursor input accepted (`listEvents` ignores `cursor` parameter entirely)".
  7. *Rollback Procedure*: Corrected PRD §10 rollback wording from "`git revert HEAD` to restore commit 931004f" to "revert the commit(s) of this change".
- **Draft Updates**: Updated Brief §5, PRD §3 (NFR-1), PRD §6 (Items 1 & 3), PRD §9, PRD §10, and PRD §12.

### Objection 4: Preconditions on Stored Events & Data Integrity
- **Verdict**: ADOPTED (Option B).
- **Resolution**: Modifying write-path logic in `recordEvent` or `importHistory` would expand scope beyond the Operator's read-path pagination directive. Therefore:
  1. Added an explicit precondition in Brief §7 and PRD §1: "Precondition: Stored events possess a finite numeric `createdAt` (epoch milliseconds, as produced by `Date.now()`) and an `id` string that is unique within `db.events`."
  2. Explicitly noted in Brief §3 and PRD §1 that write-path schema validation in `recordEvent` and `importHistory` is out of scope.
  3. Softened the 100% completeness and deduplication metric in Brief §5 and PRD §3 to be explicitly conditioned on this precondition.
  4. Documented the data integrity assumption under PRD §12 (Unverified Claims).
- **Draft Updates**: Updated Brief §3, Brief §5, Brief §7, PRD §1, PRD §3, and PRD §12.

### Objection 5: Traceability for NFR-2, NFR-3, NFR-4 and Multi-Tenant Isolation
- **Verdict**: ADOPTED.
- **Resolution**:
  1. Seeded secondary organization (`org_2`) records in Test 2 (`pages through events newest first`) and in the export tests.
  2. Added a dedicated multi-tenant isolation unit test (Test 9) in `test/events.test.js`: verifies that passing an `org_1` cursor to an `org_2` query returns only `org_2` events, proving that cursor pagination cannot leak cross-tenant records.
  3. Added explicit rows for NFR-2 (memory allocation & clamping), NFR-3 (secure input handling & fail-closed cursor validation), and NFR-4 (multi-tenant boundary isolation) to PRD §8 (Traceability Matrix).
- **Draft Updates**: Updated Brief §5, PRD §7 (Tests 2, 9, 12), and PRD §8.

### Objection 6: FR-4 Acceptance Criteria Observable Behaviors
- **Verdict**: ADOPTED.
- **Resolution**: Restated FR-4 acceptance criteria purely in terms of observable route handler behaviors without assuming internal function spies or unencoded tokens:
  1. Invoking `routes['GET /orgs/:orgId/events']` without query or with `query: undefined` returns the default first page (`items.length === Math.min(50, N)`) and does not throw.
  2. Invoking with `{ limit: '2' }` returns `items.length === 2` and a non-null `nextCursor`.
  3. Invoking with `{ limit: '2', cursor: page1.nextCursor }` returns page 2 items.
  4. Invoking with `{ cursor: 'bad_token' }` throws an error with `status === 400` and message `'invalid cursor'`.
  5. The returned body strictly contains only `['items', 'nextCursor']` keys.
- **Draft Updates**: Updated PRD §2 (FR-4).

### Chief Architect Rulings R1 & R2 Integration
- **Ruling R1**: Applied to Invariant 7, Risk 1, PRD §2 (FR-4, FR-5), PRD §7, and PRD §10 (authorizing in-place envelope migration and atomic export walking, verified by exact key and row count tests).
- **Ruling R2**: Applied to Brief §1, Brief §7, PRD §2 (FR-1), PRD §4 (Invariant 1), and PRD §5 (S-01 §2.2, §3, §4; S-02 §1). Keeping `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 200` plus the clamp expression local to `src/events.js` is ruled compliant with Constitution §1 and respects vertical module isolation.