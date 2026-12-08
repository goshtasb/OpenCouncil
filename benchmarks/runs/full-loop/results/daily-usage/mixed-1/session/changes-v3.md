# Response to Objections

### Objection 1: `days === 0` skips the account check, and validation order is unspecified
**Verdict**: Concur.
**Analysis & Action**: In Draft v2, allowing `days === 0` to return `[]` immediately bypassed account verification, allowing missing accounts to return simulated success (`[]`) instead of failing closed with `AccountNotFoundError`. This violated Project Constitution §2 ("Guards Wrap Outcomes, Not Entry Points") and Constitution §4 ("Never report simulated success"). Furthermore, the lack of an explicit validation sequence left ambiguity regarding whether invalid `now` values (such as `NaN`) or invalid `days` take precedence over account lookups.
**Revisions Made**:
- Updated **FR-2** and **FR-4** to define an explicit, deterministic 5-step execution pipeline for `dailyUsage`:
  1. Validate `days`: If `typeof days !== 'number'`, `!Number.isInteger(days)`, `days < 0`, or `days > 3650`, reject with `RangeError`.
  2. Validate and normalize `now`: If not `undefined`, valid `Date` instance with finite epoch timestamp, or finite `number`, reject with `TypeError`.
  3. Query `store.getAccount(accountId)`: If `null` or `undefined`, reject with `new AccountNotFoundError(accountId)`.
  4. Validate account time zone: If `new Intl.DateTimeFormat('en-CA', { timeZone })` throws, reject with `new InvalidAccountTimeZoneError(accountId, timeZone)`.
  5. Check `days === 0`: If `days === 0`, return `[]` immediately without invoking `store.usageRollups` or `store.usageEvents`.
- Updated **Test Plan #7** and added **Test Plan #10** to verify:
  - `dailyUsage(store, 'missing', 0, now)` rejects with `AccountNotFoundError`.
  - `dailyUsage(store, 'a1', 0, NaN)` rejects with `TypeError`.
  - For existing accounts with `days === 0`, `dailyUsage` resolves to `[]` and a store spy proves zero calls to `usageRollups` and `usageEvents`.

### Objection 2: `FR-2` does not cover every type of `now`
**Verdict**: Concur.
**Analysis & Action**: Draft v2 defined behavior only for `undefined`, `Date`, and finite `number`. Unspecified types (e.g., `null`, strings like `'invalid'` or `'2026-01-01'`, booleans, plain objects `{}`, arrays, or `10n`) made the requirement untestable as written under ISO/IEC/IEEE 29148.
**Revisions Made**:
- Updated **FR-2** to mandate explicitly that any type or value for `now` other than `undefined`, a finite `number`, or a valid `Date` instance (yielding a finite millisecond timestamp) MUST reject with `TypeError`. This explicitly includes `null`, valid or invalid date strings, booleans, objects, arrays, and `BigInt`.
- Expanded **Test Plan #7** to assert that `null`, `'invalid'`, `'2026-01-01'`, `NaN`, `new Date('invalid')`, `{}`, and `10n` all reject with `TypeError`.

### Objection 3: Bad account time zone produces a `RangeError` that looks like bad caller input
**Verdict**: Concur.
**Analysis & Action**: `accountTimeZone(account)` in [`src/accounts.js#L11-L15`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/accounts.js#L11-L15) returns `account.timezone` unchecked. When passed an invalid IANA time zone (e.g. `'Not/AZone'`), `localDay` throws a `RangeError` from `new Intl.DateTimeFormat`. In Draft v2, the Observability section instructed callers to map `RangeError` to HTTP 400 Bad Request, causing a persisted account data defect to be misattributed as a client input error. This violated 02 Coding Practices §5 (handling errors at boundaries with typed errors) and Constitution §4.
**Revisions Made**:
- Introduced and exported `InvalidAccountTimeZoneError` (subclassing `Error`) from [`src/usage.js`](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.GUYwDf/h/projects/app-c7975a6c/worktree/src/usage.js) with properties `name = 'InvalidAccountTimeZoneError'`, `accountId`, and `timeZone`.
- Updated **FR-1** to export `InvalidAccountTimeZoneError`.
- Updated **FR-4** to validate the resolved time zone via `Intl.DateTimeFormat` upon retrieval and reject with `new InvalidAccountTimeZoneError(accountId, timeZone)` if formatting fails.
- Updated **Observability & Operability** to codify the error taxonomy:
  - Caller argument defects (`RangeError`, `TypeError`) map to HTTP 400 Bad Request.
  - Missing account resource (`AccountNotFoundError`) maps to HTTP 404 Not Found.
  - Stored account configuration defects (`InvalidAccountTimeZoneError`) map to HTTP 500 Internal Server Error (or 502 Bad Gateway), never HTTP 400.
- Added **Test Plan #11** to assert that an account with `timezone: 'Not/AZone'` rejects with `InvalidAccountTimeZoneError` containing the account ID and invalid time zone string.

### Objection 4: Unmeasurable parts of NFR-1 and overreaching traceability claims
**Verdict**: Concur.
**Analysis & Action**: Draft v2 stated heap delta and latency targets as normative MUST requirements without an automated CI measurement harness, violating Verification Rule 4. Additionally, the Traceability Matrix claimed Test #9 verified "linear single-pass map execution", which a call-count spy cannot prove.
**Revisions Made**:
- In **NFR-1**, downgraded working heap delta (< 1MB) and latency percentiles (p95 < 5ms, p99 < 15ms) to explicit non-normative operational guidelines / targets.
- Retained as normative MUST requirements only what is structurally verifiable:
  - Bounded store query counts: `getAccount`, `usageRollups`, and `usageEvents` MUST each be invoked at most once per execution.
  - Algorithmic structure: The implementation MUST NOT perform nested loops over days and store entries ($O(D \times (N+M))$) and MUST use single-pass `Map` aggregation.
- In the **Traceability Matrix**, updated the Test #9 verification method to state: "Spy store asserts call count = 1 per query method and verified argument bounds `{ fromDay, toDay }`, `{ from, to }`." Added an explicit note that algorithmic linearity ($O(N+M+D)$) and absence of nested scanning are verified via static code review / inspection gates.

### Objection 5: Non-deterministic default-`now` test near midnight
**Verdict**: Concur.
**Analysis & Action**: Testing `dailyUsage(store, accountId, days)` without passing `now` against the unmocked wall clock can flake if the test computes its assertion boundary across a local calendar midnight transition, violating ISO/IEC 25010 and the deterministic testing standard.
**Revisions Made**:
- Updated **Test Plan #7** to specify the exact deterministic mocking mechanism using Node.js built-in `node:test` mock timers: `t.mock.timers.enable({ apis: ['Date'], now: <fixed ms> })`.
- Pinned `<fixed ms> = Date.UTC(2026, 2, 9, 12, 0, 0)` in Test Plan #7. The test asserts that the final day equals `localDay(<fixed ms>, tz)` and that the returned array strictly matches the output of a call with `<fixed ms>` passed explicitly as an argument.

### Objection 6: Missing inputs in Givens across FRs and Test Plan items
**Verdict**: Concur.
**Analysis & Action**: Incomplete Given clauses across FR-3, FR-4, FR-5, FR-6, FR-7 and Test Plans #1, #3, #8, and #9 omitted account time zones, reference timestamps, and days, creating ambiguity.
**Revisions Made**:
- Hermetically pinned all Givens across all Functional Requirements and Test Plan items:
  - **FR-3 Given**: Account `{ id: 'a1', timezone: 'America/Los_Angeles' }`, `accountId = 'a1'`, `days = 3`, `now = Date.parse('2026-03-09T07:30:00Z')` (`00:30 PDT`).
  - **FR-4 Given**: Store with zero accounts, `accountId = 'missing'`, `days = 5`, `now = Date.UTC(2026, 0, 5, 12)`.
  - **FR-5 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 1`, `now = Date.UTC(2026, 0, 5, 23, 0, 0)`, and on day `'2026-01-05'`, raw events with `api_calls: 10`, `build_minutes: 5`, and `synthetic_probe: 60`.
  - **FR-6 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 1`, `now = Date.UTC(2026, 0, 5, 12)`, and on day `'2026-01-05'`, a billable rollup of 100 units (`api_calls`) and a raw event of 999 units (`api_calls`).
  - **FR-7 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `accountId = 'a1'`, `days = 7`, `now = Date.UTC(2026, 0, 7, 12)`.
  - **Test Plan #1 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 5, 12)`, `days = 3`, events on day `2026-01-03` (`Date.UTC(2026, 0, 3, 12)`) and day `2026-01-05` (`Date.UTC(2026, 0, 5, 12)`), with no usage on day `2026-01-04`.
  - **Test Plan #2 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 10, 12)`, `days = 10`, with explicit pinned events/rollups across all 4 R1 cases.
  - **Test Plan #3 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 6, 12)`, `days = 2`, day 1 events at `Date.UTC(2026, 0, 5, 12)` and day 2 rollups on `'2026-01-06'`.
  - **Test Plan #4 Given**: Pinned `now = Date.UTC(2026, 0, 2, 12)`, `days = 2`, with three explicit accounts: `{ id: 'a1', timezone: 'America/Los_Angeles' }`, `{ id: 'a2', region: 'us-east' }`, and `{ id: 'a3' }` (no timezone/region), each with an event at `Date.UTC(2026, 0, 2, 3, 0, 0)`.
  - **Test Plan #8 Given**: Accounts `{ id: 'a1', timezone: 'UTC' }` and `{ id: 'a2', timezone: 'UTC' }`, `now = Date.UTC(2026, 0, 5, 12)`, `days = 1`, with seeded usage on `'2026-01-05'`.
  - **Test Plan #9 Given**: Account `{ id: 'a1', timezone: 'UTC' }`, `now = Date.parse('2026-03-09T12:00:00Z')`, `days = 3`. Expected `dayList[0] = '2026-03-07'`, expected `from = Date.UTC(2026, 2, 7) - 14 * 60 * 60 * 1000`, and expected `to = now + 1`.