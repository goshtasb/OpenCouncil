# Response to Objections

### Objection 1: Undefined Test Clock `POST_EFFECTIVE_NOW` and Fixture Defaults (Constitution §5, Contract Check 4)
- **Verdict**: ADOPTED WITH FULL CODEBASE GROUNDING.
- **Evidence & Analysis**: In `test/helpers.js:3`, the current test clock is pinned to `NOW = Date.UTC(2026, 2, 15, 2, 0, 0)` (March 15, 2026), which is exactly 245.9 days prior to `LATE_FEE_EFFECTIVE_AT = Date.UTC(2026, 10, 16)` (November 16, 2026). Furthermore, `helpers.invoice()` (`test/helpers.js:4-9`) defaults `dueDate` to `NOW - 10 * DAY_MS` (March 5, 2026). Any test evaluating `lateFeeLine` against default fixtures without an explicit post-effective `dueDate` will always evaluate to `pre_effective_date`.
- **Specification Changes**:
  1. In `test/helpers.js`, define and export `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` (`2026-12-20T02:00:00.000Z`) alongside `NOW` and `DAY_MS`. This timestamp sits 34.08 days past the effective date, matching the Day 30 post-effective timeline in User Journey 1.
  2. Keep `NOW` unchanged so that the 7 baseline unit and integration tests continue passing without alteration.
  3. Formally specify in FR-3, FR-10, and the Test Plan that `helpers.invoice()` defaults are pinned to `NOW`, and all post-effective test fixtures MUST explicitly override `dueDate` (e.g. `dueDate: POST_EFFECTIVE_NOW - 35 * DAY_MS`).

### Objection 2: Pluggable Store Adapter Error Matching for `VersionConflictError` (Constitution §2, 02 Coding Practices §5)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Relying on `err instanceof VersionConflictError` restricts error handling to instances sharing prototype identity with the class exported by `src/store.js`. In production, external adapters (such as the Postgres store referenced in `src/store.js:3`) frequently instantiate their own error classes. If prototype identity fails, the conflict is erroneously treated as an unexpected fatal error, causing `runNightly` to log `aborted: true` and rethrow, directly violating NFR-6 (batch fault tolerance).
- **Specification Changes**:
  1. In FR-8.6 and FR-10.2 (Tier 3), mandate that `runNightly` detects concurrency conflicts across store adapters using duck typing: `err?.name === 'VersionConflictError'`.
  2. In FR-8.6 and FR-10.4, mandate that any error where `err?.name !== 'VersionConflictError'` is treated as an unexpected error: `runNightly` logs `aborted: true` with `error: err.name || 'Error'` in its `finally` block and rethrows.
  3. In Test 18 (`test/nightly.test.js`), require the spy store to throw a generic `Error` object with `name = 'VersionConflictError'` (not an instance of `src/store.js:VersionConflictError`), proving cross-adapter interoperability. Add an explicit assertion that an error with any other name (e.g., `DatabaseError`) causes `runNightly` to log `aborted: true` and rethrow.

### Objection 3: Single Source of Truth for Missing Version on Seeded Records (Constitution §1, §2)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: In `src/store.js:5`, `createStore(invoices)` seeds records directly from input objects, which do not contain a `version` property. While FR-8.2 mandated that read methods return `version: existing.version ?? 1`, FR-8.3 checked `existing.version != null && existing.version !== inv.version`. For a newly seeded unversioned record, `existing.version` was `undefined`. Consequently, a write supplying a stale version (e.g., `inv.version: 7` or `inv.version: 2`) bypassed the version equality check and was stored as version 8, bifurcating the version truth between read and write paths.
- **Specification Changes**:
  1. In FR-8.3 and `store.save`, establish a single source of truth for current record version: `const current = existing ? (existing.version ?? 1) : 1`.
  2. When `inv.version != null`: If `existing && current !== inv.version`, `store.save` MUST throw `new VersionConflictError(...)`. On match (`current === inv.version`), it persists the record with `version = current + 1`.
  3. When `inv.version == null`: It persists the record with `version = (existing?.version ?? 1) + 1` under last-write-wins with the deprecation warning.
  4. In Test 23 (`test/store.test.js`), add a test case verifying that saving against an unversioned seeded record with `version: 2` throws `VersionConflictError`, while saving with `version: 1` succeeds and advances stored version to 2.

### Objection 4: Concrete Sunset Timeline and Clean Deprecation Warning Testing (Constitution §7, S-02 §5, S-02 §6)
- **Verdict**: ADOPTED.
- **Evidence & Analysis**: Constitution §7 requires "a deprecation path and sunset timeline" for backward-compatible interface changes. Draft v5 promised a sunset timeline but omitted a concrete milestone, date, or operational exit condition. Furthermore, emitting uncaptured `console.warn` calls pollutes test runner output and precludes deterministic assertions.
- **Specification Changes**:
  1. Define the concrete sunset timeline in FR-8.3, ADR-001, Invariants §7, and Rollout:
     - **Sunset Release**: Major version `v3.0.0` (scheduled for `2027-02-15`, establishing a 90-day migration window following v2.2.0 release).
     - **Sunset Exit Condition**: Upon completion of Unverified Claim 3(c) audit confirming all external writers (payment worker and Postgres store adapter) round-trip `version`, unversioned writes without `inv.version` will throw `TypeError('Invoice version is required as of v3.0.0')`.
     - **Deprecation Warning String**: `[DEPRECATION] Invoice saved without version; unversioned writes will be rejected in v3.0.0 (scheduled 2027-02-15). Caller should supply inv.version.`
  2. In Test 23 (`test/store.test.js`), intercept `console.warn` using Node.js test runner mocking (`t.mock.method(console, 'warn')`). Assert that `warnMock.mock.callCount() === 1`, and assert the logged message starts with `[DEPRECATION]` and contains `v3.0.0`.