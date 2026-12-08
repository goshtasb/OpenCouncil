# Response to Objections

### Objection 1: Backward-Compatible Store Contract & Unversioned Store Capability (Constitution §7, §2)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. In [src/store.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/store.js), `createStore` explicitly declares `supportsVersionedSave: true`.
  2. In [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js), `runNightly` verifies `store.supportsVersionedSave === true` before assessing late fees. If this capability flag is absent or falsy, `runNightly` safely bypasses fee assessment, records `skipped.storeUnversioned`, and proceeds with standard overdue status transitions.
  3. Added an explicit unit test in `test/nightly.test.js` verifying that an unversioned store adapter (lacking `supportsVersionedSave`) receives zero `late_fee` lines and increments `skipped.storeUnversioned: 1`.
  4. Documented the `version` field as an additive contract enhancement in ADR-001, including an explicit deprecation note for external store adapters and payment workers that omit `version`.

### Objection 2: Telemetry Conservation Rule & Exact Bucket Mapping (Constitution §4, FR-10)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. Defined the strict conservation law: `lateFeesAssessed + Object.values(skipped).reduce((a, b) => a + b, 0) === totalInvoices`. Each invoice is categorized into exactly one mutually exclusive bucket.
  2. A version conflict on persistence overrides any prior evaluation classification: if `store.save` throws `VersionConflictError` (whether attempting an overdue status update, a fee line update, or both), that invoice is counted exclusively under `skipped.versionConflict`, without incrementing any other skip counter or `lateFeesAssessed`.
  3. Added `skipped.disabled` for batches where late fee assessment is disabled (`lateFeesEnabled !== true`).
  4. Formally codified the exact 1-to-1 `skipReason` string to telemetry counter mapping:
     * `'not_open'` → `skipped.notOpen`
     * `'invalid_timestamp_unit'` → `skipped.invalidTimestamp`
     * `'disputed'` → `skipped.disputed`
     * `'already_assessed'` → `skipped.alreadyAssessed`
     * `'not_due'` → `skipped.notDue`
     * `'pre_effective_date'` → `skipped.preEffectiveDate`
     * `'zero_fee'` → `skipped.zeroFee`
     * Store unversioned (`store.supportsVersionedSave !== true`) → `skipped.storeUnversioned`
     * Assessment disabled (`isLateFeesEnabled === false`) → `skipped.disabled`
     * Optimistic lock collision (`VersionConflictError`) → `skipped.versionConflict`
  5. Added integration tests asserting conservation for a `notDue` invoice whose overdue save encounters a `VersionConflictError`, and for a flag-disabled batch.

### Objection 3: Kill Switch Fails Closed (Constitution §2, §8; FR-11)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. Updated flag resolution to fail closed: fee assessment is active strictly when `options.lateFeesEnabled === true || (options.lateFeesEnabled === undefined && process.env.ENABLE_LATE_FEES === 'true')`.
  2. Any other value (`'false'`, `'FALSE'`, `'0'`, `'off'`, `undefined`, `null`, `false`) resolves to disabled (`false`).
  3. Added test cases in `test/nightly.test.js` validating behavior across unset, `'FALSE'`, `'0'`, and `'true'`.

### Objection 4: Grandfathering Gate Parameter Validation (Ruling R2, Constitution §2; FR-1 Step 6)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. `lateFeeLine(invoice, now, effectiveAt)` in [src/invoices.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/invoices.js) validates `effectiveAt` immediately and throws a `TypeError` unless `Number.isFinite(effectiveAt)`.
  2. Added unit test in `test/invoices.test.js` asserting that calling `lateFeeLine(invoice, now)` without `effectiveAt` throws `TypeError`.

### Objection 5: Rollback Remediation Path for Erroneously Assessed Fees (Constitution §8)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. Detailed the operational remediation path in the Rollout, Flagging & Rollback section and ADR-001: deactivating `ENABLE_LATE_FEES=false` halts new fee assessments, while erroneous fees already persisted to invoices are remediated by finance operations executing an administrative script invoking `lateFeeWaiverLine(invoice, feeAmount)` to append `{ kind: 'late_fee', description: 'Late fee waiver', amount: -feeAmount }` persisted via version-checked `store.save(inv)`.
  2. Stated explicitly in ADR-001 that automated bulk-waiver orchestration across historical records is an operational procedure outside the nightly batch job (which strictly leaves existing `late_fee` lines unchanged per Ruling R3).

### Objection 6: Telemetry Emission on Unexpected Errors & Mid-Batch Abortion (Constitution §4; FR-10, NFR-6)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. In [src/jobs/nightly.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.tlL0nm/h/projects/app-0576446d/worktree/src/jobs/nightly.js), structured telemetry emission via `options.log` is wrapped in a `finally` block.
  2. If an unexpected error aborts execution mid-batch, telemetry is populated with `aborted: true` and `error: err.name || 'Error'`, emitted to `options.log`, and the error is rethrown.
  3. Added integration test in `test/nightly.test.js` where `store.save` throws a non-conflict error on invoice 2, verifying that `options.log` records `changed: 1, aborted: true, error: 'Error'`.

### Objection 7: Named `POST_EFFECTIVE_NOW` in Acceptance Criteria
- **Verdict**: Adopted in full.
- **Resolution**:
  1. Replaced all ambiguous `NOW` references in FR acceptance criteria with explicit `POST_EFFECTIVE_NOW = Date.UTC(2026, 11, 20, 2, 0, 0)` (December 20, 2026), removing all confusion with `test/helpers.js:3:NOW` (March 15, 2026).

### Objection 8: File-Size Limits & Test Plan Alignment (Project Engineering Standards S-02 §3)
- **Verdict**: Adopted in full.
- **Resolution**:
  1. Revised NFR-7 to align directly with Project Engineering Standards S-02 §3: all source, test, and documentation files adhere to the standard maximum limit of 250 lines (with config files <= 100 lines).
  2. Modularized tests across focused test suites (`test/invoices.test.js`, `test/nightly.test.js`, `test/store.test.js`, `test/ledger.test.js`), ensuring all test files remain comfortably under 200 lines.