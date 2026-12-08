# Response to Objections

The Council Lead has reviewed the Chief Engineer's verdict (`RETHINK`) and evaluated all 10 objections against the active codebase, the Project Constitution, the Project Engineering Standards, and binding **Chief Architect Ruling R1**. Every objection has been resolved with empirical code evidence and concrete specification updates below.

### 1. Multi-Source Double Counting & Split Boundary Day (FR-6)
- **Chief Engineer Objection**: FR-6 stated that daily usage sums rollups *plus* raw events. Because raw event deletion in [`src/store.js#L4-L5`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/store.js#L4-L5) and [`src/jobs/rollup.js#L7-L8`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/jobs/rollup.js#L7-L8) cannot be verified in this repository, any day existing in both stores would be double-counted. Furthermore, a day spanning the 7-day cutoff could be split across rollups and raw events.
- **Resolution**: Fully adopted **Chief Architect Ruling R1**. For each `accountId` and local calendar day, `dailyUsage` MUST determine `usage` as follows:
  1. If `usageRollups` contains at least one billable rollup row for that account and day, `usage` is the sum of `BILLABLE_METRICS` units from `usageRollups` for that day, and `usageEvents` for that day are completely ignored.
  2. If `usageRollups` contains zero billable rollup rows for that day (including when rollups contain only non-billable rows like `synthetic_probe`, or no rows at all), `usage` is the sum of `BILLABLE_METRICS` units from `usageEvents` whose `localDay` matches that day.
  3. If neither source contains billable units for that day, `usage` is `0`.
  4. Non-billable rollup rows MUST NOT be counted and MUST NOT by themselves suppress raw event inspection.
  5. [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) MUST NOT reference `RAW_RETENTION_DAYS`.
- Four explicit test assertions required by Ruling R1 have been added to the Test Plan and Traceability Matrix.

### 2. Unbounded Store Range Queries & Complexity (NFR-1)
- **Chief Engineer Objection**: `store.usageEvents` and `store.usageRollups` accept range options (`{ from, to }` and `{ fromDay, toDay }`), but Draft v1 omitted range bounds, making NFR-1 untestable and causing full table scans.
- **Resolution**: Adopted. Defined explicit store query bounds calculated from the generated calendar sequence:
  - For `usageRollups`: `fromDay = dayList[0]` (the oldest day in the sequence) and `toDay = dayList[dayList.length - 1]` (`today`).
  - For `usageEvents`: `from = Date.UTC(oldY, oldM - 1, oldD) - 14 * 60 * 60 * 1000` (accounting for the maximum possible UTC offset of $+14\text{h}$ so no local midnight is missed) and `to = ts + 1` (encompassing all events up to the effective timestamp).
  - Raw events are then partitioned by `localDay(event.at, tz)` matching the set of target days.
  - Added Test Plan item #9 asserting these exact range parameters using a spy store.

### 3. DST Test Case Passing Naive Implementations
- **Chief Engineer Objection**: Naive millisecond stepping (`24 * 60 * 60 * 1000`) happens to pass across DST boundaries when tested at `15:00Z`, violating Constitution §5 ("Fixed Means Tested") by passing buggy code.
- **Resolution**: Adopted. Pinned deterministic test timestamps to the exact moments where naive stepping fails:
  - US Spring Forward: `now = Date.parse('2026-03-09T07:30:00Z')` (`00:30 PDT` in `America/Los_Angeles`). Naive stepping yields `['2026-03-06', '2026-03-07', '2026-03-09']` (skipping `2026-03-08`), whereas UTC calendar math yields `['2026-03-07', '2026-03-08', '2026-03-09']`.
  - US Fall Back: `now = Date.parse('2026-11-02T07:30:00Z')` (`23:30 PST` on `2026-11-01`). Naive stepping repeats `2026-11-01`, whereas UTC calendar math yields `['2026-10-30', '2026-10-31', '2026-11-01']`.
  - Both cases are codified in Test Plan item #5.

### 4. Unknown Account Handling vs Simulated Success
- **Chief Engineer Objection**: Returning an array of zeros for an unknown `accountId` simulates success, contradicting Constitution §4 ("Never report simulated success") and §2 ("Guards Wrap Outcomes, Not Entry Points"), while conflicting with `accountTimeZone(null)` returning `'UTC'` and querying orphaned events.
- **Resolution**: Adopted. In accordance with 02 Coding Practices §5 (typed error handling) and Constitution §4, when `await store.getAccount(accountId)` returns `null`, `dailyUsage` MUST reject by throwing a typed `AccountNotFoundError` (subclassing `Error`, exported from [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js)). Codified in FR-1, FR-4, and Test Plan item #6.

### 5. Input Validation & Error Typing (FR-2, NFR-3)
- **Chief Engineer Objection**: Returning `[]` for negative or non-integer `days` hides caller defects. Non-finite or invalid `now` values throw unhandled `RangeError` deep in `localDay`. Behavior for `days > 3650` was unspecified.
- **Resolution**: Adopted. Input validation is now strictly typed:
  - `days === 0` returns `[]`.
  - Non-integer, negative, non-number, or `days > 3650` throws `RangeError`.
  - `now === undefined` defaults to `Date.now()`.
  - `now instanceof Date` is normalized via `now.getTime()`.
  - If the resulting timestamp is non-finite or `NaN`, throws `TypeError`.
  - Codified in FR-2 and verified in Test Plan item #7.

### 6. NFR-1 Relying on Wall-Clock Timings
- **Chief Engineer Objection**: Wall-clock latency assertions (`p95 < 5ms`) in `node --test` are non-deterministic and violate the Deterministic Tests standard.
- **Resolution**: Adopted. Complexity and performance are asserted *structurally* in the automated gating suite: verifying exactly one call to `store.getAccount`, exactly one bounded call to `store.usageRollups`, exactly one bounded call to `store.usageEvents`, and single-pass $O(N + M + D)$ aggregation. Latency and memory figures are retained as operational SLO targets, decoupled from blocking CI assertions.

### 7. Non-Existent Telemetry, Alerts, and Flags
- **Chief Engineer Objection**: Draft v1 promised structured logging, 0.1% alert thresholds, client feature flags, an unsourced "18% ticket reduction" metric, and cited SemVer 3.1.0 on a private 3.0.2 package without scheduled version bumps.
- **Resolution**: Adopted.
  - Deleted the unsourced 18% support ticket figure.
  - Removed fictitious logging frameworks, alerting infrastructure, and client-side feature flag promises. Clarified that `usage-service` is an internal private package ([`package.json#L3-L4`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/package.json#L3-L4)) and `dailyUsage` is an in-memory asynchronous query function.
  - Telemetry and Operability sections now accurately document error propagation via typed errors and library boundary contracts.

### 8. "Usage" Unit Definition & Fallback Discrepancy
- **Chief Engineer Objection**: `BILLABLE_METRICS` contains mixed units (`api_calls`, `storage_gb`, `build_minutes`). Draft v1 did not explicitly state that `usage` sums units across metric types. Furthermore, claiming `totalUsage` as a 1:1 fallback is invalid because `totalUsage` counts `synthetic_probe` and reads raw events only.
- **Resolution**: Adopted.
  - Explicitly specified in FR-5 that `usage` is the sum of total billable units across all billable metrics, mirroring the unit-based aggregation model in [`src/billing.js#L11`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/billing.js#L11) ("Every billable metric bills by units").
  - Added Test Plan item #3 asserting that mixed billable metrics on the same day are summed together.
  - Removed the claim that `totalUsage` serves as a direct fallback.

### 9. Traceability Matrix Mismatch & Missing Tests
- **Chief Engineer Objection**: The matrix listed tests not in the plan (`benchmark dailyUsage 30-day query latency`, `isolates usage by accountId`), FR-1 lacked a `typeof` assertion, and `synthetic_probe` filtering was not tested on rollups.
- **Resolution**: Adopted. Reconciled Test Plan and Traceability Matrix to 1:1 synchronization across 9 named, deterministic test cases covering `typeof` verification, rollup probe exclusion, tenant isolation, store bounds spying, DST transitions, error typing, and Chief Architect Ruling R1 store deduplication.

### 10. Unsupported Node.js Engine Claim
- **Chief Engineer Objection**: Claiming "Node.js v20+" is unsupported because `package.json` contains no `engines` field, and the repository is verified on Node.js v26.10.0.
- **Resolution**: Adopted. Baseline updated to state the empirical runtime environment: Node.js v26.10.0 (the active environment executing `npm test`). Removed unverified engine claims.