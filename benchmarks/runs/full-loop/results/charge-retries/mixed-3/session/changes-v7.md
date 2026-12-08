# Response to Objections

### Objection 1: Test 11b Does Not Fail When the Async-Logger Guard Is Missing (Constitution §5 & 02 Coding Practices §6)
- **Verdict**: **ADOPTED**.
- **Evidence & Analysis**: As demonstrated by the Chief Engineer's empirical testing on Node v26.10.0 and independently re-verified, `node:test` does not fail an `async` test when an unhandled rejection occurs unless an active process listener records the event and asserts on it, or unless the unhandled rejection actively aborts a tracked promise. Without an explicit `process.on('unhandledRejection')` listener and an event-loop yield, removing `.then(undefined, () => {})` produces a test run reporting `✔ pass` (0 failures), merely logging an asynchronous diagnostic. Consequently, the test in Draft v6 failed to act as an automated reproduction test for the missing async-rejection guard, in direct violation of Constitution §5 ("Fixed Means Tested") and 02 Coding Practices §6.
- **Draft Modifications**:
  1. **Test Plan Item 13 (Test 11b)**: Explicitly specified the test mechanics:
     - Register an active process rejection trap before `chargeCustomer` invocation: `const seen = []; const h = e => seen.push(e); process.on('unhandledRejection', h); t.after(() => process.off('unhandledRejection', h));`.
     - After `await chargeCustomer(...)`, yield execution to the macrotask queue via `await new Promise(r => setImmediate(r));`.
     - Explicitly assert `seen.length === 0` (verifying zero unhandled rejections occurred) and `t.calls.length === 2`.
  2. **Traceability Matrix (`FR-6 (Isolation, async)`)**: Updated the test description to specifically cite the active `process.on('unhandledRejection')` listener and `setImmediate` macrotask yield as the verification mechanism.
  3. **PRD § Functional Requirements (`FR-6`)**: Strengthened the acceptance criteria to explicitly require that rejected promises from async loggers neither interrupt the retry loop nor trigger an unhandled rejection event on the process.
  4. **Engineering Standards Compliance (02 Coding Practices §3 & §6)**: Clarified test file size budgeting (~210–235 lines), stipulating that if comprehensive coverage pushes `test/billing.test.js` slightly past 250 lines, it will carry the required top-of-file exception comment per S-02 §3 rather than fragmenting cohesive test cases across sibling files.