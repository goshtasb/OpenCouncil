# Response to Objections

## Objection 1: Upper Bound for `now` Consistency and Testability (FR-2.4, ADR-001, Test 7)
- **Code Evidence & Evaluation**: The Chief Engineer correctly demonstrated that `Date.UTC(9999, 11, 30)` evaluates to `253402128000000` (`9999-12-30T00:00:00.000Z`), whereas `253402214400000` is `Date.UTC(9999, 11, 31)` (`9999-12-31T00:00:00.000Z`). Stating both expressions created an internal contradiction for timestamps between `253402128000001` and `253402214400000`.
- **Resolution**: Adopted in full.
  - Unified the maximum timestamp across all occurrences on `MAX_NOW_MS = Date.UTC(9999, 11, 31)` (`253402214400000`). This aligns the calculation with the standard error message `RangeError('now must be between 0 and 253402214400000')`.
  - Updated in: Product Brief (Solution & Scope, Risk 4), PRD (FR-1, FR-2.4, NFR-4, Standards & Compliance Point 2, ADR-001 Decision 6, Error Taxonomy, Traceability Matrix), and Executive Summary (Council Alignment Point 1).
  - Test 7 is enhanced with explicit boundary test cases:
    * `now = 253402214400000` resolves without error.
    * `now = 253402214400001` rejects with `RangeError('now must be between 0 and 253402214400000')`.
    * `now = 0` resolves without error.
    * `now = -1` rejects with `RangeError('now must be between 0 and 253402214400000')`.

## Objection 2: Complexity Requirement Measurement and Test 9 Scope (NFR-1, FR-6.2/3, Test 9)
- **Code Evidence & Evaluation**: The Chief Engineer correctly observed that Test 9 in Draft v4 tested only that `usageRollups` and `usageEvents` were called once and did not overflow the call stack. A naive implementation using `calendarDays.includes(r.day)` would be $O(D)$ per record ($O(D \cdot (R + E))$ overall), but would still pass Test 9. Furthermore, Test 9 did not verify behavioral correctness (aggregated sums).
- **Resolution**: Adopted in full across three coordinated vectors:
  - (a) **Algorithmic Enforcement in Functional Requirements**: Updated FR-6.2 and FR-6.3 to explicitly mandate that calendar sequence day lookups MUST be performed via constant-time $O(1)$ lookups against a `Set` (or `Map`) keyed by `day`, and rollup presence checks for raw events MUST be performed via constant-time $O(1)$ lookups against a `Map` keyed by `${day}|${metric}`. This structurally precludes $O(D \cdot (R + E))$ nested iteration.
  - (b) **Traceability Verification Realignment**: Updated NFR-1's verification in the Traceability Matrix to: *"Code review of `src/usage.js`: no nested iteration over `calendarDays` per record ($O(1)$ Set/Map lookups) and bounded $O(D \cdot M)$ allocations; verified call count, non-recursion, and data scaling via Test 9"*. Auxiliary memory complexity $O(D \cdot M)$ is similarly verified by code review.
  - (c) **Behaviorally Pinned Scaling Test (Test 9)**: Updated Test 9 to execute against a deterministic dataset: 366 rollups across 2026 (5 units of `api_calls` per day) and 10,000 raw usage events across a 30-day window (`2026-01-01` to `2026-01-30`). The 10,000 raw events contain 5,000 `api_calls` events (suppressed by rollups per Ruling R1) and 5,000 `storage_gb` events on `2026-01-30` (1 unit each). Test 9 asserts:
    1. `store.usageRollups` is called exactly once.
    2. `store.usageEvents` is called exactly once.
    3. Completes without stack overflow or recursion error.
    4. The returned array has length 30: days `2026-01-01` through `2026-01-29` have `units: 5` each (from rollups; raw `api_calls` suppressed), and day `2026-01-30` has `units: 5005` (5 from rollup + 5000 from raw `storage_gb`).

## Objection 3: Documentation Accuracy for Generated Calendar Year Range (1968–9999)
- **Code Evidence & Evaluation**: The Chief Engineer demonstrated that for `now = 0` in `Etc/GMT+12` (UTC−12), `localDay(0, 'Etc/GMT+12')` evaluates to `1969-12-31`. Stepping back 365 days for `days = 366` yields `1968-12-31`. Hence, the lower bound of calendar years in generated sequences is 1968, not 1969.
- **Resolution**: Adopted in full.
  - Updated all references to generated calendar year ranges from "1969–9999" to "1968–9999" (or 4-digit Gregorian years) in: Product Brief (Solution & Scope: In Scope), PRD (FR-4.3, NFR-4), and Executive Summary (Council Alignment Point 1 and Point 3).
  - Clarified in FR-4.3 that while `today`'s year is guaranteed to be $\ge 1969$, stepping back generates 4-digit Gregorian years in the range 1968–9999, ensuring `Date.UTC` always receives a 4-digit year.
  - Complies with S-03 §6 by eliminating all misleading documentation statements.