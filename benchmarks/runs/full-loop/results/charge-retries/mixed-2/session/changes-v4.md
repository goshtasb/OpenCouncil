# Response to Objections

### 1. Attaching `err.idempotencyKey` on Non-Extensible or Non-Object Errors (FR-2, FR-3; Constitution Law 4; S-02 §5)
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**: In JavaScript strict mode (`'use strict'`), attempting to assign properties to primitives (e.g. string literals thrown by unvetted transports: `'use strict'; const e = 'boom'; e.k = 1`) or frozen objects (`Object.freeze(new Error())`) throws an unhandled `TypeError: Cannot create property 'k' on string 'boom'`. Because `GatewayClient.charge` at [src/gateway.js#L24](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/gateway.js#L24) passes through whatever the underlying transport throws (`throw err;`), an unhandled primitive or frozen error would mask the real transport failure under an irrelevant `TypeError`, violating Constitution Law 4 (Verifiable Telemetry) and losing the idempotency key.
- **Resolution in Draft v4**:
  - `chargeCustomer` checks `err !== null && typeof err === 'object' && Object.isExtensible(err)`.
  - If extensible, it directly sets `err.idempotencyKey = idempotencyKey` and rethrows `err`.
  - If not extensible or primitive, it wraps the error in `new Error('gateway call failed', { cause: err })`, sets `wrapped.idempotencyKey = idempotencyKey`, and throws `wrapped`. This preserves the original failure via standard ES2022 `cause` while guaranteeing safe key attachment.
  - Added Test 8 in the PRD Test Plan asserting that a non-Error transport throw (`'boom'`) results in an `Error('gateway call failed')` with `cause === 'boom'` and `err.idempotencyKey` attached.

### 2. Unhandled Promise Rejection from Asynchronous `onRetry` Hook (FR-5; Risk "Observer Hook Exception")
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**: In Node.js (verified on v26.10.0), a synchronous `try { f() } catch {}` block only catches synchronous exceptions. If an observer hook is an `async` function or returns a Promise that subsequently rejects, an unhandled rejection is emitted (`UnhandledPromiseRejection`), crashing the server process with exit code 1.
- **Resolution in Draft v4**:
  - In FR-5, `chargeCustomer` executes `options.onRetry` within a synchronous `try/catch`.
  - If the returned value is a thenable (`res !== null && (typeof res === 'object' || typeof res === 'function') && typeof res.then === 'function'`), `chargeCustomer` attaches `.then(undefined, () => {})` to swallow any asynchronous rejection without awaiting it or stalling the retry pipeline.
  - Added Test 18 in the PRD Test Plan featuring an `async () => { throw new Error('async error') }` hook, asserting that a test-scoped `process.on('unhandledRejection')` spy is never triggered and that the charge completes successfully.

### 3. Renewal Key Limits, Operational Guidance, and Test Specification (FR-6; Risks; Unverified Claims)
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**:
  - *(a) Operational Advice*: A recurring cron job executing daily at a fixed UTC hour runs at ~24-hour intervals, which sits right on the edge of the 24-hour deduplication window documented in [docs/gateway.md#L16](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/docs/gateway.md#L16). Furthermore, subscription dunning spans up to 4 consecutive days ([src/renewals.js#L6-L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/src/renewals.js#L6-L7)), meaning attempts on Days 2, 3, and 4 occur far outside the 24-hour window. Deleted the misleading operational advice recommending "<24-hour intervals". Explicitly documented that deduplication applies only to in-run retries and same-day re-runs starting within 24 hours of the first attempt; multi-day dunning past 24 hours remains an identical residual risk to existing behavior.
  - *(b) Undocumented Decline Replay Assumption*: If the gateway replays a prior 402 `CardDeclinedError` or 5xx error upon receiving a duplicate key within 24 hours, a same-day renewal re-attempt after a card update will fail. Documented this behavior under Unverified Claim 4 and under Risks, confirming that it fails closed safely under Constitution Law 2 (resulting in a delayed renewal, never a duplicate charge).
  - *(c) Test 16 Specification*: Test 16 now explicitly specifies that both Run 1 and Run 2 receive `{ sleepFn: async () => {} }`, with Run 1 also passing `{ idempotencyKey: 'caller-override' }`. Documented that this test verifies deterministic in-repo key generation and forwarding, and per Chief Architect Ruling R1 is not cited as verification of external gateway deduplication.

### 4. Backoff Delay Clamping Against Unchecked `randomFn` Outputs (FR-5; NFR Performance Budget)
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**: If an injected `randomFn` returns a value outside $[0, 1)$ (such as `5`, negative numbers, or `NaN`), the unclamped expression $\lfloor \text{randomFn}() \times D_k \rfloor$ violates the 1000ms ceiling, can inject non-finite values into `sleepFn`, and breaks the 700ms total backoff latency budget.
- **Resolution in Draft v4**:
  - In FR-5, delay calculation is strictly clamped: let `r = randomFn()`. If `typeof r !== 'number' || !Number.isFinite(r)`, delay defaults to $D_k$.
  - Otherwise, delay is computed as `Math.min(D_k, Math.max(0, Math.floor(r * D_k)))`.
  - Added Test 16 in the PRD Test Plan asserting that `randomFn = () => 5` and `randomFn = () => NaN` yield clamped delays of `[100, 200]`.

### 5. Repository Alignment: Pinned Toolchain, FR-3 Self-Contradiction, and Observability Telemetry (Evidence-Based Reporting)
- **Verdict**: Adopted.
- **Evidence & Codebase Analysis**:
  - *(a) Pinned Toolchain Claim*: [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.SAIGmC/h/projects/app-1ffc8d61/worktree/package.json#L1-L6) has no `engines` field, and no `.nvmrc` or `.node-version` exists. Removed the inaccurate "Pinned Node toolchain" assertion and explicitly added `"engines": { "node": ">=18.0.0" }` to `package.json` as a tracked modification (establishing the minimum runtime floor for `node:test`, `randomUUID`, and `Error.cause`).
  - *(b) FR-3 Contradiction*: Removed "validation errors" from FR-3's list of errors attaching `idempotencyKey`. Validation errors reject synchronously with 0 transport calls prior to key binding and do not attach `idempotencyKey`.
  - *(c) Observability Hook in `renewDue`*: Updated `renewDue` to default `onRetry` to call its `log` parameter (`log(\`renewal ${sub.id} retry ${attempt}: ${error.name}\`)`) when `options.onRetry` is omitted. Clarified in the Runbook and PRD that checkout callers must provide `options.onRetry` for telemetry, while `renewDue` logs retries by default. Added Test 21 asserting that `renewDue` logs retry events via `log`.