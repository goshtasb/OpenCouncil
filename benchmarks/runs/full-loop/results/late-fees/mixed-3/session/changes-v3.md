# Response to Objections

The Council Lead has reviewed the Chief Engineer's verdict on Draft v2 (**SHIP WITH CHANGES**, 7 open objections) alongside binding Chief Architect Ruling R4. All 7 objections are conceded based on empirical codebase evidence and architectural rulings, and are resolved in Draft v3 as detailed below.

---

### Objection 1: Concurrency Safety Claims & `Promise.all` Test (Constitution §4, §2; Ruling R4)
- **Chief Engineer's Finding**: Simulation against `src/store.js:9` demonstrated that `save(inv)` replaces the entire document without version checking, causing concurrent runs under `Promise.all` to report `lateFeesAssessed: 2` while storing only 1 line (falsifying telemetry per Constitution §4). Furthermore, any payment or dispute recorded between `store.all()` and `store.save()` would be overwritten.
- **Council Lead Evaluation & Chief Architect Ruling R4**: The Chief Engineer's simulation is empirically indisputable. Whole-document replacement in `createStore` cannot support safe concurrent execution. Chief Architect Ruling R4 binds re-runs as strictly sequential based on `README.md:23-24` ("If a run fails, ops re-runs it by hand, so a day can see more than one run"). Ruling R4 establishes that adding optimistic locking or compare-and-swap semantics to the store interface (`{ all, get, save }`) is a disproportionate expansion of scope beyond the late fee feature (Constitution §1).
- **Resolution in Draft v3**:
  1. Deleted the `Promise.all` acceptance criterion, the "parallel execution tests verify concurrency safety" claim, and the "structural deduplication across storage adapters" assertion.
  2. Retained and focused the test suite on sequential re-run idempotency: `test('nightly job is strictly idempotent on sequential re-runs')`.
  3. Added explicit boundary declarations under "Explicitly Out of Scope" and "Risks & Mitigations" noting that concurrent executions of `runNightly` and mid-run writes (payments/disputes arriving after read) are out of scope per Ruling R4, and are mitigated operationally via sequential cron scheduling and serial manual invocations.

---

### Objection 2: Silent Due-Date Guard Failure & Telemetry Contract (Constitution §4)
- **Chief Engineer's Finding**: `lateFeeLine` returning `null` on `dueDate < 1e12` caused `runNightly` to report `lateFeesAssessed: 0`, which is indistinguishable from an invoice having nothing to charge. If production timestamps were in seconds as claimed in `README.md:13-14`, the feature would fail silently in production with zero operational signal.
- **Council Lead Evaluation**: Validated. Silent degradation violates Constitution §4 (Verifiable & Observable Telemetry: "Logged state, metrics, and event emissions must match what actually executed in the runtime. Never report simulated success when an operation was bypassed or failed silently").
- **Resolution in Draft v3**:
  1. Expanded the `runNightly` telemetry contract to return:
     `{ changed, lateFeesAssessed, lateFeesSkippedInvalidDueDate }`.
  2. Implemented fail-closed detection in `assessLateFee` and `runNightly` that tracks open, non-disputed invoices failing the millisecond timestamp guard (`dueDate < 1e12` or non-integer) and increments `lateFeesSkippedInvalidDueDate`.
  3. Added an explicit Given/When/Then acceptance criterion and an automated integration test in `test/nightly.test.js` verifying that an open invoice with `dueDate: 1769817600` produces `lateFeesSkippedInvalidDueDate: 1` and `lateFeesAssessed: 0`.
  4. Reworded the `README.md` documentation update to state that runtime code enforces millisecond epoch timestamps, avoiding unverified assertions about external database formats.

---

### Objection 3: Line Shape Invariant & Redundant Line ID (Constitution §1; Ruling R2)
- **Chief Engineer's Finding**: Chief Architect Ruling R2 explicitly ordered that assessment MUST append only `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }`. Injecting `id: `${invoice.id}:late_fee`` violated R2, introduced redundant duplicate checks (`kind === 'late_fee' || id === ...`), and created a potential failure mode where an arbitrary non-fee line bearing that ID would block late fee assessment.
- **Council Lead Evaluation**: Conceded. Ruling R2 is binding on line shape. The `id` property is unnecessary for deduplication in a document-based store.
- **Resolution in Draft v3**:
  1. Stripped `id` from the late fee line schema. The line item generated and appended is strictly `{ kind: 'late_fee', description: 'Late fee (1.5%)', amount }`.
  2. Standardized deduplication across all modules to: `!invoice.lines.some(l => l.kind === 'late_fee')`.
  3. Removed `id?` from NFR-4 and 12-point checklist item 10.

---

### Objection 4: Half-Cent Rounding Test Cases & Risk Framing (ISO/IEC 25010)
- **Chief Engineer's Finding**: In FR-1, the test basis of 105 cents ($105 \times 0.015 = 1.575$ cents) was not a half-cent boundary and evaluated to 2 cents under all standard rounding modes, failing to verify `roundMoney`'s round-half-away-from-zero behavior. Furthermore, testing across all bases from 1 to $10^8$ cents proved exact parity with integer arithmetic, making "floating-point drift" a mischaracterized risk.
- **Council Lead Evaluation**: Conceded. Mathematical rigor demands testing actual half-cent boundaries to verify rounding behavior against truncation and round-to-even (Banker's rounding).
- **Resolution in Draft v3**:
  1. Replaced the 105-cent test case with true half-cent boundaries:
     - Basis 100 cents ($1.00): $100 \times 0.015 = 1.5$ cents $\rightarrow$ rounds half away from zero to `2` cents ($0.02).
     - Basis 300 cents ($3.00): $300 \times 0.015 = 4.5$ cents $\rightarrow$ rounds half away from zero to `5` cents ($0.05), definitively proving round-half-away-from-zero against Banker's rounding (which would round 4.5 to 4).
  2. Reframed Risk 5 from "floating-point drift" to "Fractional Half-Cent Currency Rounding", citing the empirical verification that `roundMoney` handles integer cent arithmetic deterministically.

---

### Objection 5: Unverifiable Metrics & Gating CI Claims (Constitution §4; Review Contract Rule 4)
- **Chief Engineer's Finding**: The repository has no CI configuration (no `.github/`) and no coverage tooling configured in `package.json:5`. Citing "100% branch coverage" and "$\le 120$ ms total suite runtime" as "gating CI checks" violated Constitution §4 and review contract rule 4.
- **Council Lead Evaluation**: Conceded. The council cannot define gating thresholds that cannot be enforced or verified within the repository.
- **Resolution in Draft v3**:
  1. Removed "100% branch coverage" and "$\le 120$ ms suite runtime" as gating criteria.
  2. Established zero test failures (`npm test` exits code 0 across all unit and integration tests) as the sole gating quality metric.
  3. Identified `node --test --experimental-test-coverage` and native test runner execution duration (~50–60 ms) as informative, non-gating diagnostic signals.

---

### Objection 6: Unverified Status Claims & Timezone Assumptions (Constitution §4)
- **Chief Engineer's Finding**: The Executive Summary in v2 claimed the Chief Engineer found "all 13 objections addressed" and that the draft was "rigorously validated" prior to council agreement. In addition, Unverified Claims 3 and 4 asserted that in-memory tests proved behavior for external Postgres adapters, and the deployment plan specified "02:00 UTC" when `README.md:23` omits timezone.
- **Council Lead Evaluation**: Conceded. Precision and transparency in council status are mandatory.
- **Resolution in Draft v3**:
  1. Updated Executive Summary council sign-off status to accurately state: "Chief Engineer v2 verdict: SHIP WITH CHANGES (7 objections raised, resolved in v3); v3 review pending."
  2. Retained Unverified Claims 3 and 4 as active unverified operational assumptions and external risks, explicitly removing claims that in-memory tests prove Postgres adapter semantics.
  3. Removed "UTC" from the deployment narrative, recording cron timezone as an unverified operational assumption.

---

### Objection 7: Test Co-Location & Module Boundaries (02 Coding Practices §6)
- **Chief Engineer's Finding**: Placing tests for `src/ledger.js` (Account 4100 mapping and `monthEndExport`) in `test/reminders.test.js` violated 02 Coding Practices §6, which mandates that tests live adjacent to the module under test and maintain focused behavioral scope.
- **Council Lead Evaluation**: Conceded. High cohesion requires dedicated test suites corresponding to domain modules.
- **Resolution in Draft v3**:
  1. Planned the creation of `test/ledger.test.js` as an explicit deliverable in Phase 1 (expand phase).
  2. Moved the existing ledger test (`test/reminders.test.js:13-16`) into `test/ledger.test.js`.
  3. Added tests for Account 4100 mapping, export success with late fee lines, and unmapped line kind error handling to `test/ledger.test.js`.
  4. Preserved `test/reminders.test.js` exclusively for reminder notification and dispute hold validation.
  5. Updated the Test Plan and Traceability Matrix to reflect `test/ledger.test.js`.

---