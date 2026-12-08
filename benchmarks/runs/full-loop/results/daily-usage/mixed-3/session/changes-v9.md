# Response to Objections

### Objection 1: Optional Year-0 Assertion in Test Plan (Chief Engineer Objection 1 / Round 8 Ruling 1 — ADOPTED)
- **Finding & Ruling**: Chief Architect Ruling 1 (Round 8) ruled **STANDS**. Ruling R7 strictly requires `test/usage.test.js` to assert `RangeError` and zero store calls for a `now` in UTC year 0 built with `setUTCFullYear(0, 0, 1)`. The phrasing in §7 Test 4 (`(or now in UTC year 999...)`) introduced an unintentional disjunction that allowed an implementation covering only year 999 to pass the written plan while violating R7 and Constitution §5 (Fixed Means Tested). Furthermore, as confirmed on Node v26.10.0, year 0 formats via `localDay` as `1-01-01` (exercising the 1-digit era/BC formatting path and `Date.UTC` 0–99 remap risk), whereas year 999 formats as `999-06-01` (exercising the 3-digit unpadded year path). Both represent distinct edge cases.
- **Modifications Adopted in Draft v9**:
  1. In **PRD §7 (Test Plan, Test 4)**: Replaced the disjunction with two separate, required sub-bullet assertions:
     - `now` in UTC year 0 built with `setUTCFullYear(0, 0, 1)`
     - `now` in UTC year 999 (`localDay` gives `999-06-01`)
     Both are mandatory assertions requiring `RangeError` and zero store calls.
  2. In **PRD §2 (REQ-FUNC-2)**: Updated the Gregorian envelope failure criteria to explicitly cite both year 0 (`setUTCFullYear(0, 0, 1)`) and year 999 (`localDay` gives `999-06-01`) as distinct rejecting inputs.
  3. In **PRD §8 (Traceability Matrix, Row 4)**: Updated the requirement description to explicitly mandate both test cases: `Input validation on now Gregorian envelope (year 0, year 999, year 10000) & Invalid Date (R7, Ruling 1)`.
  4. In **Product Brief §7 (R7)**: Updated the text to explicitly require both year 0 and year 999 assertions in `test/usage.test.js`.