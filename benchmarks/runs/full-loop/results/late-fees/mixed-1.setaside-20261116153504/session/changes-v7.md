# Response to Objections

### Objection 1: Acceptance criteria failure in clean environment & test isolation (Constitution §5, NFR-2)
**Verdict**: Adopted in full.
**Analysis & Code Evidence**:
Under FR-11, when `options.lateFeesEnabled` is not explicitly passed, `runNightly(store, now)` resolves `isLateFeesEnabled` via `process.env.ENABLE_LATE_FEES === 'true'`. In a clean CI or developer environment where `ENABLE_LATE_FEES` is unset, `isLateFeesEnabled` evaluates to `false`. Under FR-10.2 Tier 1 precedence, global disabling takes precedence over all other logic, routing every invoice in the batch to `skipped.disabled`. Consequently, any test or acceptance criterion that invokes `runNightly(store, POST_EFFECTIVE_NOW)` without options while expecting fees to be assessed (e.g. FR-6 AC, FR-10 AC1, Tests 12, 13, 15, 18, 20, 21, 22), expecting Tier 2 skip classification (e.g. FR-2 AC2, FR-3 AC2, FR-4 AC), or expecting unversioned store degradation (e.g. FR-8 AC1, Test 17) would fail in a clean environment. This breaks Constitution §5 ("Fixed Means Tested") and violates NFR-2 ("complete environment variable lifecycle isolation").
**Modifications in Draft v7**:
1. Every acceptance criterion and user journey expecting fee assessment, Tier 2 skip categorization, or `storeUnversioned` degradation now explicitly passes `{ lateFeesEnabled: true }` in `options` (e.g., `runNightly(store, POST_EFFECTIVE_NOW, { lateFeesEnabled: true })`).
2. Updated Tests 12, 13, 14, 15, 17, 18, 19, 20, 21, and 22 in `test/nightly.test.js` to explicitly pass `{ lateFeesEnabled: true }` (or options objects including it).
3. Pinned environment variable evaluation strictly to Test 16. In Test 16, the "unset" test case explicitly executes `delete process.env.ENABLE_LATE_FEES` and restores the original environment state inside `t.after`.
4. Added an explicit invariant in the Test Plan stating that no other test in the test suite reads, mutates, or depends on `process.env.ENABLE_LATE_FEES`.

---

### Objection 2: Undefined store-save behavior on brand-new records with mismatched version (Constitution §2)
**Verdict**: Adopted in full.
**Analysis & Code Evidence**:
In Draft v6, FR-8.3 specified throwing `VersionConflictError` when `existing && current !== inv.version`. When an external caller attempts to save a brand-new record (`existing` is undefined, `current = 1`) with an arbitrary version (e.g. `store.save({ id: 'inv_new', version: 5 })`), the `existing &&` condition evaluated to `false`, leaving behavior completely undefined: the specification neither threw an error nor persisted the record. Leaving execution paths undefined violates Constitution §2 ("Guards Wrap Outcomes, Not Entry Points" and fail-closed safety).
**Modifications in Draft v7**:
1. Dropped the `existing &&` guard in FR-8.3 and ADR-001. The rule is now: `if (inv.version != null && inv.version !== current) throw new VersionConflictError(...)`.
2. Clarified that for a brand-new record where `existing` is undefined, `current = 1`. A caller supplying `inv.version` must supply `version: 1`; supplying any other version (e.g. `version: 5`) throws `VersionConflictError`. On match (`inv.version === 1`), the record is saved with `version = 2`. An unversioned insert (`inv.version == null`) succeeds under the deprecation path with a warning and is persisted with `version = 2`.
3. Updated Test 23 in `test/store.test.js` to assert that attempting to save a brand-new record with `version: 5` throws `VersionConflictError`, while saving a brand-new record with `version: 1` succeeds and persists with `version: 2`.

---

### Minor Observation: Safe error property access in logger emission
**Verdict**: Adopted in full.
**Analysis & Code Evidence**:
In FR-10.4 and NFR-6, building the abortion log payload with `err.name || 'Error'` assumed `err` is always an object with property `name`. If an unexpected runtime exception throws a non-object primitive (e.g. `throw undefined` or `throw 'disk_err'`), evaluating `err.name` inside the `finally` block throws a `TypeError`, obscuring the root cause and potentially interrupting telemetry logging.
**Modifications in Draft v7**:
Replaced `err.name || 'Error'` with nullish-safe optional chaining `err?.name ?? 'Error'` across FR-10.4, NFR-6, ADR-001, and Test 21, harmonizing with duck-typed error detection (`err?.name === 'VersionConflictError'`).