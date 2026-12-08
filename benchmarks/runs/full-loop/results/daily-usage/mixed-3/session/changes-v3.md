# Response to Objections

The Council Lead has reviewed the Chief Engineer's verification findings and recommendations on Draft v2 against the clean codebase at commit `1edf611`. Empirical probing confirms each finding. All six recommendations are adopted in Draft v3 without reservation:

1. **Objection 1 — DST Test Vector Determinism (§7 Test #6, REQ-FUNC-4)**:
   - *Finding Confirmed*: Probing `src/time.js` across `America/Los_Angeles` transitions reveals that naive millisecond subtraction (`now - i * 86400000`) succeeds when `now` is anchored at local noon, but fails at edge hours: Spring Forward (`now = Date.UTC(2026, 2, 9, 7, 30)`) skips `2026-03-08`, while Fall Back (`now = Date.UTC(2026, 10, 2, 7, 30)`) duplicates `2026-11-01`.
   - *Resolution*: REQ-FUNC-4 and Test #6 in §7 now explicitly pin these two exact `now` timestamps and assert their required three-day output label sequences (`['2026-03-07', '2026-03-08', '2026-03-09']` and `['2026-10-30', '2026-10-31', '2026-11-01']`). This guarantees that naive subtraction implementations fail the regression test (Constitution Principle 5; 02 Coding Practices §6).

2. **Objection 2 — Tenant Isolation and Unrecognized Region Coverage (§3.3, §13.2)**:
   - *Finding Confirmed*: Draft v2 asserted tenant isolation and region fallback to UTC without backing automated test cases. Account `{ id: 'a1', region: 'xx-none' }` exercises the fallback in `src/accounts.js:14` where `REGION_TIME_ZONES[account.region]` is undefined, distinct from `account === null`.
   - *Resolution*: Added Test #11 (`test('defaults to UTC when account has unrecognized region (region: "xx-none")')`) with an event at `Date.UTC(2026, 0, 6, 23, 30)` verifying attribution to `'2026-01-06'`, and Test #12 (`test('enforces tenant isolation across multiple accounts')`) seeding `a2` events and rollups to verify `a1` totals are unaffected. Both tests are integrated into §8 (Traceability Matrix), and §13.2 is updated to reference Test #11.

3. **Objection 3 — Bounded `usageEvents` Query Window (REQ-FUNC-5, §3.1, §6 Point 11)**:
   - *Finding Confirmed*: In `src/store.js:4-6` and `src/jobs/rollup.js:9-20`, raw event deletion is described in comments but not implemented in this repository. An unbounded call `store.usageEvents(accountId)` would pull the account's entire event history into memory if background deletion stalls, violating bounded resource consumption guarantees.
   - *Resolution*: REQ-FUNC-5 is updated to mandate passing a conservative superset bounding window `{ from, to }` to `store.usageEvents(accountId, { from, to })`:
     $$\text{from} = \text{Date.UTC}(y_0, m_0 - 1, d_0) - 2 \times \text{DAY\_MS}$$
     $$\text{to} = \text{Date.UTC}(y_N, m_N - 1, d_N) + 2 \times \text{DAY\_MS}$$
     using `DAY_MS` imported from `src/store.js:28`. Because all IANA time zones fall within UTC$-12$ to UTC$+14$, the $\pm 48\text{h}$ buffer captures every instant of every window day across all global time zones while preventing unbounded scans. In-memory `localDay(e.at, tz)` remains the authoritative single source of truth for exact day binning (Constitution Principle 1). Test #16 asserts that `from` and `to` are finite and bounded, and verifies capture of boundary events in `Pacific/Kiritimati` (+14h) and `Pacific/Pago_Pago` (-11h). §13.1 is updated accordingly.

4. **Objection 4 — Success Metrics Verification and Target Consistency**:
   - *Finding Confirmed*: Parity with `dailyTotals` across time zones lacked an automated assertion, and the "Exactly 1 call per store query method" target contradicted REQ-FUNC-2's requirement of 0 calls when `days <= 0`.
   - *Resolution*: Added Test #18 (`test('maintains parity with dailyTotals across supported regions (us-east, ap-south)')`) asserting that non-zero `dailyUsage` days match `dailyTotals(events, account).map(d => d.day)` and verify `units * PRICE_PER_UNIT_CENTS === total`. Qualified the Store Invocation Overhead metric target in the Success Metrics table to specify: "for integer $1 \le \text{days} \le 366$ (and 0 calls for $\text{days} \le 0$)".

5. **Objection 5 — Alignment of Output Units Schema with Ruling R1 (REQ-FUNC-9)**:
   - *Finding Confirmed*: R1 specifies that `units` MUST be "the finite sum of selected usage units for that day". The data store and rollup jobs impose no non-negative constraint on `units`, and no constitutional rule or ruling introduced a clamping guard.
   - *Resolution*: Removed "non-negative" from REQ-FUNC-9. The requirement now strictly enforces that `units` is a finite number equal to the sum of selected usage units, adhering verbatim to Ruling R1.

6. **Objection 6 — Specification Precision, Scope Boundaries, and Neutral Status**:
   - *Finding Confirmed*: Document cleanup is needed to maintain strict compliance with 03 Documentation §6 and 02 Coding Practices.
   - *Resolution*:
     - (a) Explicitly labeled §3.1 with `REQ-NONFUNC-1: Store Invocation Budget & Algorithmic Complexity` and §3.2 with `REQ-NONFUNC-2: Clock Determinism & Testability`.
     - (b) Deleted the `scripts/benchmark.js` reference in §3.1 and noted in Explicitly Out of Scope that creating benchmarking scripts or directories outside `src/usage.js` and `test/usage.test.js` is prohibited.
     - (c) Replaced the premature convergence statement in the Executive Summary with a neutral status line reflecting Draft v3's adoption of the Chief Engineer's recommendations.
     - (d) Updated Test #10 to specify its exact fixture: an event at `Date.UTC(2026, 0, 6, 23, 30)` with `units: 5` must land on `'2026-01-06'`.