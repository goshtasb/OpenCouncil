VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**What I verified at `bafe2c9`.** I ran `npm test`: 7 of 7 tests pass in about 51 ms. I also ran each acceptance criterion below against the real code with `node -e`.
- **FR-1 rounding:** `roundMoney(b*0.015)` gives 6750 for 450000, 1575 for 105000, 2 for 100 and 5 for 300. I also checked every half-cent basis (`b = 100 + 200j`) up to 2×10⁷ cents against exact integer math (`(15b+500)/1000`). None of them differ, so the floating-point concern does not hold in that range.
- **FR-5 output:** `formatInvoice` returns `"Late fee (1.5%)                  $67.50"` and `"Total                            $4,567.50"` exactly as specified (`src/invoices.js:19-23`).
- **FR-8 output:** `remindersDue` at day 45 with `remindersSent: 2` returns the subject `"Invoice inv_1: $4,567.50 is 45 days overdue"` (`src/reminders.js:15-17`).
- **Seconds-based due dates:** `dueDate: 1769817600` evaluated against `NOW` gives `daysPastDue = 20506`. That confirms the risk behind FR-0.
- **Rulings R1–R4:** each has a named test in the Test Plan and a row in the Traceability Matrix. My three objections to v4 are resolved.

1. **The "Disputed Invoice Fee Incidents" guardrail contradicts Ruling R1, so no test can satisfy both (Constitution §4; review contract point 6, which requires each requirement to be testable).**
   - **The conflict:** The Success Metrics row says the measurement is an "Automated test assertion: zero `late_fee` lines on invoices where `status === 'disputed'`." Ruling R1 says the opposite for one case: a saved `late_fee` line is immutable once the invoice becomes `'disputed'`. FR-4's test (`'preserves existing late fee line unchanged when invoice becomes disputed per Ruling R1'`) must end with a disputed invoice that still has a `late_fee` line. Any data audit run against this definition would also report every fee-then-dispute invoice as a false incident.
   - **Change required:** Redefine the guardrail as "zero `late_fee` lines *appended* while `status === 'disputed'`."
     - Measure it with a test that seeds a disputed invoice 45 days overdue with no fee line, runs `runNightly(store, NOW)`, and asserts `lateFeesAssessed === 0` and no `late_fee` line in the store.
     - Map the guardrail to that test in the Traceability Matrix next to FR-3.

2. **The 12-Point Checklist §1 misstates who approves what (Constitution §4, which requires reports to match what actually happens; checklist point 1, separation of duties).**
   - **The error:** The draft says "Operator approves before production merge."
   - **What the repo says:** `.council/DELEGATION.md:4-5` says the Operator's single act is "approving the final **Product Brief + PRD** before coding begins". `.council/DELEGATION.md:22-25` says the harness runs the verification gates, then opens the PR and may enable GitHub auto-merge.
   - **Why it matters:** An auditor reading §1 would expect a human check before merge, and the process does not provide one. The draft's own "Operator Decision" section already describes the process correctly, so the document also contradicts itself.
   - **Change required:** Replace the sentence with: "Council Lead authors the specification; Chief Engineer reviews it and implements it in an isolated clone; Chief Architect gives independent sign-off; the Operator approves the final PRD before coding begins; harness verification gates (`npm test`) must pass before the PR is opened."

**Not checked:**
- Anything outside this repository: the production Postgres store adapter (`src/store.js:3`), the cron schedule and its timezone, and the manual re-run procedure (`README.md:23-24`). R4 places these out of scope.
- The mailer wiring claimed at `src/reminders.js:7`. `src/jobs/nightly.js:5-16` does not call `remindersDue`.
- The external accounting system's handling of account 1200 (`docs/chart-of-accounts.md:7`).
- Whether the North Star ≥45% target is achievable or its baseline is realistic. That is a product judgement, not code.
- Lint and typecheck: the project defines neither (`package.json:5` has only a test script).
- Dependency scan: there are no dependencies and no lockfile.
- The `.council/` files other than the review contract and the delegation file.