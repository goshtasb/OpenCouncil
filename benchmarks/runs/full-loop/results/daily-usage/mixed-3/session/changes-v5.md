# Response to Objections

### 1. REQ-FUNC-2 Precedence Disambiguation (`days <= 0` vs. Invalid `now`)
- **Objection Assessment**: Fully valid. Under Draft v4, calling `dailyUsage(store, 'a1', 0, NaN)` or `dailyUsage(store, 'a1', -5, null)` triggered two conflicting requirements: resolving immediately to `[]` versus rejecting with `RangeError`. While the Solution Overview specified validating inputs first, this execution sequence was not codified as a normative RFC 2119 requirement, nor was it pinned by an automated test. Under Constitution §2 (Guards wrap outcomes, not entry points) and 02 Coding Practices §5 (Error Handling), parameter validity must be verified before evaluating domain boundary conditions like empty window short-circuiting.
- **Adopted Changes**:
  - Updated **REQ-FUNC-2** to mandate explicitly: *"Validation of `days` (R5) and of `now` both happen before the `days <= 0` check. An invalid `now` rejects with `RangeError` even when `days <= 0`."*
  - Expanded **Test #3** in the Test Plan (Section 7) to include explicit test vectors for `days = 0, now = NaN` and `days = -5, now = null`, asserting that both reject with `RangeError` and make zero store calls.
  - Updated the Traceability Matrix (Section 8), Solution Overview (Part A, Section 3), and Risks & Mitigations to reflect this strict evaluation order.

---

### 2. Finite Units Validation on Selected Store Rows (Ruling R6)
- **Objection Assessment**: Fully valid. In the checked-out codebase, `store.recordUsage` (`src/store.js:24`) pushes raw events without schema validation, and `rollupEvents` (`src/jobs/rollup.js:16`) accumulates `row.units += e.units` without type checking. If a selected billable event or rollup row contains `units: '5'`, JavaScript string concatenation evaluates `0 + '5' === '05'`. If `units` is `NaN` or `undefined`, the sum evaluates to `NaN`. Both cases violate Ruling R1 and Constitution §4 (Verifiable & Observable Telemetry: never report simulated success when data is corrupted).
- **Adopted Changes (Adopting Binding Chief Architect Ruling R6)**:
  - Recorded **Ruling R6** verbatim under *Key Assumptions & Chief Architect Rulings* (Part A, Section 7).
  - Added normative requirement **REQ-FUNC-11: Finite Units Validation & Fail-Closed Type Integrity (Ruling R6)**: any billable rollup or event selected by R2 and R4 whose `units` property fails `typeof units === 'number' && Number.isFinite(units)` (including `'5'`, `NaN`, `undefined`, `null`, and `Infinity`) MUST cause `dailyUsage` to reject the entire returned promise with `TypeError` before any series is resolved. That invalid value MUST remain uncoerced.
  - Specified boundary rules for R6: rows not selected by R2 and R4 (such as non-billable `synthetic_probe` events, or raw events shadowed by an authoritative rollup for that `accountId + day + metric`) stay outside the guard and do not trigger a rejection.
  - Documented the known divergence: `dailyUsage` fails closed with `TypeError` on non-finite units, whereas `usageCharge` and `dailyTotals` (`src/billing.js:13,25`) perform no type checks. Per Ruling R6, `src/billing.js` remains unchanged.
  - Added **Test #23** (selected event with non-finite units rejects with `TypeError` for `'5'`, `NaN`, `undefined`, `null`, `Infinity`), **Test #24** (selected rollup with non-finite units rejects with `TypeError` for the same five values), and **Test #25** (resolves successfully when non-finite units appear only on `synthetic_probe` or on raw events shadowed by a finite rollup).
  - Updated Section 13.3 (*Unverified Claims*) to document how Ruling R6 structurally mitigates unchecked store ingestion.