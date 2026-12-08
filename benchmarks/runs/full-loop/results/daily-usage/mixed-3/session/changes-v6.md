# Response to Objections

### Objection 1: Baseline citations point at incorrect line numbers (03 Documentation §6)
- **Status**: Adopted and corrected throughout the document against checkout baseline `1edf61131bcdd47cdbfecea89f0615b0f46b1dfe`.
- **Evidence & Adjustments**:
  1. `PRICE_PER_UNIT_CENTS`: Verified in `src/billing.js`. Line 4 is blank; constant declaration `const PRICE_PER_UNIT_CENTS = 2;` resides at `src/billing.js:5`. Updated PRD §1 (Verified Baseline) and Part A "Explicitly Out of Scope" from `src/billing.js:4` to `src/billing.js:5`.
  2. `localDay`: Verified in `src/time.js`. The function declaration `function localDay(ts, timeZone = 'UTC')` starts at line 6 and spans through line 13 (`src/time.js:6-13`). The caching branch spans lines 8–11 (`if (!f) { ... formatters.set(timeZone, f); }`), with `Intl.DateTimeFormat` at line 9. Updated PRD §1, PRD §3.4, and PRD §4 from `src/time.js:8-13` / `9-12` to `src/time.js:6-13` (with lines 8–11 for formatter caching).
  3. `usageCharge`: Verified in `src/billing.js`. Line 11 is JSDoc comment; function definition `function usageCharge(events)` spans lines 12–14 (`src/billing.js:12-14`). Updated PRD §1 from `src/billing.js:11-13` to `src/billing.js:12-14`.
  4. All other citations (`src/store.js:3,6,13-26,28`, `src/accounts.js:4-15`, `src/billing.js:7,13,20-28,25`, `src/jobs/rollup.js:6-7,9-20,16`) were re-verified against the active worktree.

### Objection 2: Test-file line count forecast vs. enforceable rule (02 Coding Practices §3)
- **Status**: Adopted completely per 02 Coding Practices §3.
- **Evidence & Adjustments**:
  - Replaced the speculative estimate ("will expand to ~240 lines, safely under the 250-line limit") in PRD §5 (Engineering Standards Compliance) with an explicit normative rule.
  - Because Chief Architect Rulings R1 through R6 mandate that all 25 test assertions reside in `test/usage.test.js`, splitting test cases into multiple files would violate binding rulings.
  - Standardized the rule: If implementing the 25 required test cases, parameter matrices, and fixtures causes `test/usage.test.js` to exceed 250 lines, line 1 of `test/usage.test.js` MUST contain the one-line justification comment required by 02 §3: `// Deliberately exceeds 250: Rulings R1–R6 require these assertions in this file.`
  - Mandated that shared spy and stub store builders MUST reside as local helpers directly within `test/usage.test.js` to avoid creating untracked or unnamed modules.
  - Reviewers can evaluate compliance against this rule deterministically regardless of final line count.