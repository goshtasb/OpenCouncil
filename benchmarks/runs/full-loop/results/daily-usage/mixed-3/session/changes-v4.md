# Response to Objections

### Objection 1: Behaviour for a bad `now` is not specified (REQ-NONFUNC-2, §3.2; Constitution §2, §4)
- **Verdict**: ADOPTED.
- **Evidence & Code Facts**: In Node.js / V8, `localDay(NaN, 'UTC')` and `localDay('abc', 'UTC')` throw `RangeError: Invalid time value` inside `Intl.DateTimeFormat.prototype.format(new Date(ts))` (`src/time.js:12`). Under the prior execution sequence, this failure occurred late after `store.getAccount(accountId)` had already executed. Furthermore, passing explicit `null` coerced to `new Date(null)` (epoch 0, `1970-01-01`), producing a misleading, synthetic chart series for January 1970 that was never requested. Per Constitution §4 (Verifiable Telemetry), simulated success on invalid parameters is prohibited, and per Constitution §2 (Guards Wrap Outcomes), validation must fail closed safely at the boundary.
- **Specification & Test Updates**:
  - Updated **REQ-FUNC-2** to mandate: "If `typeof now !== 'number' || !Number.isFinite(now)`, `dailyUsage` MUST return a promise that rejects with a `RangeError`, MUST NOT coerce, truncate, or clamp `now`, and MUST NOT call any store method." Note that omitting `now` or passing `undefined` activates the default parameter `now = Date.now()`.
  - Added dedicated automated test **Test #3**: `test('rejects with RangeError and makes zero store calls when now is not a finite number (NaN, Infinity, "abc", null)')` asserting rejection with `RangeError` and verifying zero invocations on a spy store.

---

### Objection 2: An invalid explicit `account.timezone` is not covered (REQ-FUNC-3, §3.4)
- **Verdict**: ADOPTED.
- **Evidence & Code Facts**: In `src/accounts.js:13`, `accountTimeZone(account)` returns `account.timezone` directly without validating that it is a recognized IANA time zone identifier. When an invalid identifier is passed to `localDay(0, 'Not/AZone')` (`src/time.js:10-12`), `new Intl.DateTimeFormat('en-CA', { timeZone })` throws `RangeError: Invalid time zone specified: Not/AZone`. In `src/billing.js:21-24`, `dailyTotals` performs no catch or fallback; it allows the `RangeError` to throw immediately. Introducing an ad-hoc fallback to `'UTC'` in `dailyUsage` for an invalid explicit timezone would violate Constitution §1 (Single Source of Truth) by fabricating a secondary, unaligned timezone resolution rule and masking invalid account state.
- **Specification & Test Updates**:
  - Clarified **REQ-FUNC-3** and **§3.4** to state that an invalid IANA time zone identifier in `account.timezone` MUST cause `dailyUsage` to reject with `RangeError: Invalid time zone specified`. `dailyUsage` MUST NOT fall back to `'UTC'` when an explicit timezone is present on the account object.
  - Added dedicated automated test **Test #13**: `test('rejects with RangeError when account has invalid explicit timezone ("Not/AZone")')`.

---

### Objection 3: Test #12 (tenant isolation) cannot fail (§3.3, Constitution §2 and §5)
- **Verdict**: ADOPTED.
- **Evidence & Code Facts**: Inspection of `src/store.js:18,22` reveals that `createStore` filters by `accountId` in-memory. Consequently, a naive implementation of `dailyUsage` that blindly sums all records returned by the store would pass the original Test #12. Furthermore, comments claiming the in-memory store mirrors production behavior (`src/store.js:9`) are unverified in this repository checkout. Per Constitution §2 ("Guards Wrap Outcomes, Not Entry Points"), isolation validation must wrap the point of calculation and data aggregation. Per Constitution §5 ("Fixed Means Tested"), every test must be structured so that a defect in the guarded logic demonstrably fails the test.
- **Specification & Test Updates**:
  - Updated **REQ-FUNC-5**, **REQ-FUNC-7**, and **REQ-NONFUNC-3** to require that `dailyUsage` defensively verify `row.accountId === accountId` on every rollup row and raw event prior to binning or summing units.
  - Restructured **Test #14** (formerly Test #12) to inject a stub store whose `usageEvents` and `usageRollups` methods intentionally ignore `accountId` and return records for both `a1` (10 units) and `a2` (50 units). The test asserts that `dailyUsage(store, 'a1', ...)` yields strictly 10 units, proving that the defensive tenant isolation guard in `dailyUsage` functions correctly regardless of store-layer filtering.

---

### Objection 4: Several tests have no concrete fixtures or assertions (§7; 02 Coding Practices §6)
- **Verdict**: ADOPTED.
- **Evidence & Code Facts**: Vague test descriptions without explicit input vectors allow implementation drift. Probing the active codebase at commit `1edf611` confirms:
  1. `Date.UTC(2026, 0, 6, 23, 30)` evaluates to `2026-01-07` in `Europe/Berlin` (UTC+1) and `2026-01-06` in `UTC`.
  2. `Date.UTC(2026, 0, 7, 1, 0)` evaluates to `2026-01-06` in `America/New_York` (UTC-5) and `2026-01-07` in `UTC`.
  3. `REQ-FUNC-5` mandates specific argument shapes for both `store.usageRollups` (`{ fromDay, toDay }`) and `store.usageEvents` (`{ from, to }`).
  4. `REQ-FUNC-10` mandates transparent error propagation across all underlying store query methods.
- **Specification & Test Updates**:
  - **Test #9 (Europe/Berlin)**: Pinned event at `Date.UTC(2026, 0, 6, 23, 30)` with `units: 10`, query with `now = Date.UTC(2026, 0, 7, 12, 0)`, `days = 2`. Asserts `'2026-01-07'` contains `units: 10` and `'2026-01-06'` contains `units: 0`.
  - **Test #10 (us-east / America/New_York)**: Pinned event at `Date.UTC(2026, 0, 7, 1, 0)` with `units: 10`, query with `now = Date.UTC(2026, 0, 7, 12, 0)`, `days = 2`. Asserts `'2026-01-06'` contains `units: 10` and `'2026-01-07'` contains `units: 0`.
  - **Test #18 (formerly #16)**: Added explicit assertions on `store.usageRollups` arguments verifying it is called with `(accountId, { fromDay: window[0], toDay: window[days - 1] })`, in addition to verifying `store.usageEvents` is called with `(accountId, { from, to })`.
  - **Test #21 (formerly #19)**: Expanded to explicitly test error propagation across all three store methods (`store.getAccount`, `store.usageRollups`, and `store.usageEvents`), proving each rejected error object propagates unchanged without wrapping or swallowing.

---

### Objection 5: Traceability matrix and one citation are wrong (§8, §1, REQ-FUNC-5; 03 Documentation §6)
- **Verdict**: ADOPTED.
- **Evidence & Code Facts**: In Draft v3, §3.3 lacked a formal requirement identifier, causing tenant isolation to be misattributed to `REQ-NONFUNC-1` in the traceability matrix. Billing parity was mapped to clock determinism (`REQ-NONFUNC-2`). `DAY_MS` is defined at `src/store.js:3` (`const DAY_MS = 24 * 60 * 60 * 1000;`) and exported at `src/store.js:28` (`module.exports = { createStore, RAW_RETENTION_DAYS, DAY_MS };`).
- **Specification & Test Updates**:
  - Assigned formal requirement ID **REQ-NONFUNC-3: Security, Multi-Tenancy & Privacy (OWASP ASVS)** to Section 3.3.
  - Corrected Traceability Matrix (§8): mapped tenant isolation test to `REQ-NONFUNC-3`, mapped deterministic execution test to `REQ-NONFUNC-2`, and mapped billing parity test to `Success Metric: Timezone & Billing Parity` (and `REQ-FUNC-6`).
  - Standardized citation of `DAY_MS` across Section 1, REQ-FUNC-5, and Section 4 as "defined at `src/store.js:3` and exported at `src/store.js:28`".