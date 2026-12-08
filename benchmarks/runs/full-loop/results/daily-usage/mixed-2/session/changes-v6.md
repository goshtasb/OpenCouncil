# Response to Objections

### Objection 1: Test 9 Setup Leap-Year Discrepancy (02 Coding Practices §6; Constitution Law 5)
- **Status**: Adopted with empirical verification.
- **Analysis**: The Chief Engineer correctly identified that the Gregorian calendar year 2026 is a standard 365-day common year (`(Date.UTC(2027, 0, 1) - Date.UTC(2026, 0, 1)) / 86400000 === 365`). Specifying "366 rollups … across 2026 (`2026-01-01` to `2026-12-31`)" was mathematically flawed: seating 366 unique calendar dates within 2026 is impossible, forcing an implementer either to invent a 2027 entry or introduce an ambiguous duplicate date. If a duplicate were introduced within the 30-day query window (`2026-01-01` to `2026-01-30`), Test 3d's multi-rollup summation behavior would cause that day to sum to 10 rather than 5, causing an unintended test failure.
- **Draft Revisions**:
  - In `PRD -> Test Plan -> Test 9`: Updated the test setup from "366 rollups seeded across 2026 (`2026-01-01` to `2026-12-31`)" to "365 rollups seeded across 2026 (`2026-01-01` to `2026-12-31`), one per day, each with `{ accountId: 'a1', day, metric: 'api_calls', units: 5 }`".
  - In `Executive Summary -> Technical Excellence & Council Alignment -> Item 2`: Updated the description to state "scaling verification on 365 rollups (one per day across the 365-day non-leap year 2026) and 10,000 raw events across 30 days".
  - The mathematical assertions of Test 9 remain invariant and exact: days 0 through 28 (`2026-01-01` through `2026-01-29`) resolve to `units === 5`, and day 29 (`2026-01-30`) resolves to `units === 5005` (5 rollup `api_calls` + 5,000 unsuppressed raw `storage_gb` events). Under `src/store.js:21-22`, `fromDay: '2026-01-01'` and `toDay: '2026-01-30'` filter precisely the 30 window rows.

### Non-Blocking Note: Test 7 Await Synchronization
- **Status**: Adopted proactively.
- **Analysis**: Un-awaited `assert.rejects(...)` and `assert.doesNotReject(...)` promises in Node.js test suites can trigger unhandled rejection warnings or report assertion errors after the test runner has advanced to subsequent test lifecycle phases.
- **Draft Revisions**:
  - In `PRD -> Test Plan -> Test 7`: Explicitly specified `await` on every `assert.rejects(async () => ...)` and `assert.doesNotReject(async () => ...)` call, ensuring deterministic asynchronous test execution.