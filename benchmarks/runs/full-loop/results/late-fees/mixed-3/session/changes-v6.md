# Response to Objections

## Objection 1: Disputed Invoice Fee Incidents Guardrail Contradiction with Ruling R1
- **Verdict**: **ADOPTED IN FULL**.
- **Evidence & Analysis**: The Chief Engineer's objection exposes a direct logical and constitutional contradiction in Draft v5. Under Chief Architect Ruling R1, a saved `late_fee` line is strictly immutable: once an invoice transitions to `'disputed'`, `assessLateFee` and `runNightly` MUST leave the line and its amount unchanged. An invoice that is assessed a fee at day 30 and subsequently disputed at day 35 will legitimately possess both `status: 'disputed'` and a `late_fee` line. Defining the guardrail metric as "zero `late_fee` lines on invoices where `status === 'disputed'`" made it impossible for any test suite or runtime audit to satisfy both the guardrail and Ruling R1 simultaneously, directly violating Constitution §4 and review contract testability requirements.
- **Modifications in Draft v6**:
  1. Redefined the guardrail metric in the **Success Metrics** table as: "zero `late_fee` lines *appended* while `status === 'disputed'`."
  2. Defined its instrumentation: evaluated on disputed accounts via an automated integration test that seeds a disputed invoice 45 days overdue with no fee line, executes `runNightly(store, NOW)`, and asserts `res.lateFeesAssessed === 0`, `res.changed === 0`, and zero `late_fee` lines on the invoice in the store.
  3. Added the explicit test case `test('does not append late fee to disputed invoice during nightly run')` to `test/nightly.test.js` in the **Test Plan**.
  4. Mapped the guardrail metric to this test in the **Traceability Matrix** directly alongside FR-3.

## Objection 2: Separation of Duties & Operator Approval Boundary in Checklist §1
- **Verdict**: **ADOPTED IN FULL**.
- **Evidence & Analysis**: The Chief Engineer correctly cites `.council/DELEGATION.md:5-7,22-25`. The Operator has exactly one act in the autonomous lifecycle: approving the final **Product Brief + PRD** before coding begins. Following approval, execution is fully autonomous: the Chief Engineer implements the change in an isolated clone, and the harness executes verification gates (`npm test`) before pushing the branch and opening a pull request with auto-merge. Stating that the Operator approves before production merge misstated the separation of duties, violated Constitution §4 by reporting a human gate that does not exist in runtime operations, and contradicted the PRD's own "Operator Decision" section.
- **Modifications in Draft v6**:
  1. Updated the **Standards & Compliance (12-Point Checklist) §1** text to the exact required formulation:
     > "Autonomous pipeline enforces strict separation of duties: Council Lead authors the specification; Chief Engineer reviews it and implements it in an isolated clone; Chief Architect gives independent sign-off; the Operator approves the final PRD before coding begins; harness verification gates (`npm test`) must pass before the PR is opened."
  2. Updated the **Autonomous Council Sign-Off Status** table and **Operator Decision** in the Executive Summary to reflect the adoption of Draft v5 objections and set Draft v6 status for final review.