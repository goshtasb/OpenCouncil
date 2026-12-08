# Response to Objections

The Council Lead has reviewed the Chief Engineer's technical verdict (`VERDICT: SHIP WITH CHANGES`, 12 objections) at commit `6ab10ffaa5d0105e0e57d0110e666b5fc43fc0fd` alongside the Chief Architect's binding rulings (R1 through R7). Every objection has been audited against the codebase and resolved with empirical citations. Below is the detailed response to each objection by number.

### 1. Shared Expiry Helper & `previewCoupon` Defect Resolution
- **Verdict**: Accepted in full.
- **Evidence**: Probe execution of `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` against [test/fixtures.js:8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L8) confirms the active bug: at `NOW = 1793534400000`, the coupon (which expired at `1793516400000`) is evaluated via `now >= c.expiresAt` (`1793534400000 >= '2026-11-01T07:00:00.000Z'`), which coerces the ISO string to `NaN` and evaluates to `false`, returning `{ ok: true, discountCents: 750 }`.
- **Modifications**: Per Chief Architect Ruling R3 and Constitution §1 (Single Source of Truth) and §3 (Structural Solutions Over Symptom Patching), an internal shared helper `isExpired(expiresAt, now)` is specified in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js). Scope has been updated to explicitly include modifying `previewCoupon` ([src/coupons.js:14-19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L14-L19)) to replace its raw comparison with `isExpired(c.expiresAt, now)`. Functional requirement FR-008 and a regression test in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js) have been added (Constitution §5).

### 2. Strict Fail-Closed Expiration Evaluation (R3)
- **Verdict**: Accepted in full.
- **Evidence**: `NOW >= Date.parse('garbage')` evaluates to `false` because `Date.parse('garbage')` yields `NaN`. Evaluating `now >= NaN` fails open, treating corrupt or unparseable expiration values as unexpired.
- **Modifications**: FR-003 and `isExpired` have been rewritten to strictly mirror Chief Architect Ruling R3 word-for-word: `expiresAt == null` (`null` or `undefined`) indicates no expiration; a finite number is treated as epoch milliseconds; a string is parsed via `Date.parse(expiresAt)`; any other type or any non-finite parsed millisecond value is immediately treated as expired (`isExpired === true`). Expiration is satisfied when `now >= expiryMs`. Automated unit tests for non-string, non-numeric, `NaN`, `Infinity`, and unparseable date strings have been incorporated (Constitution §2).

### 3. Prototype Pollution and Security Guard at `userId` Boundary
- **Verdict**: Accepted in full.
- **Evidence**: In JavaScript, reading `userUses['__proto__']` on an object literal traverses `Object.prototype`, and assignment `userUses['__proto__'] = 1` invokes the prototype setter rather than creating an own property. Under `Number.isFinite(n) ? n : 0`, this evaluates to 0 on every call, permitting infinite redemptions on `perUser: 1` coupons and leaving `Object.keys(userUses)` empty. Similarly, keys such as `'constructor'` and `'toString'` collide with prototype properties.
- **Modifications**: FR-005, FR-007, and NFR-004 now mandate secure-by-construction property access: reads MUST execute via `Object.hasOwn(userUses, id) && Number.isFinite(userUses[id]) ? userUses[id] : 0`, and writes MUST construct a new object via object spread with computed property name `{ ...userUses, [id]: count + 1 }`. Automated security tests in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js) asserting that `'__proto__'`, `'constructor'`, and `'toString'` cannot bypass `perUser: 1` quotas have been added.

### 4. Limit Type-Sanitization, Precedence Order & R1/R2/R4/R7 Alignment
- **Verdict**: Accepted in full.
- **Evidence**: The expression `"200" || 0` returns `"200"`, and `"200" + 1` produces `"2001"`, corrupting the counter. Rejecting "falsy" user IDs erroneously rejects valid non-empty inputs like `"0"`.
- **Modifications**: FR-004, FR-005, and FR-006 have been rewritten to implement R1, R2, R4, and R7:
  1. Counters start strictly from `Number.isFinite(n) ? n : 0`.
  2. Only a finite number (`Number.isFinite`) in `maxUses` or `perUser` establishes an operational ceiling; `null`, `undefined`, or non-finite values represent uncapped limits.
  3. The evaluation precedence inside the `kv.update` closure is strictly ordered:
     1. `unknown_code`: `!c`
     2. `expired`: `isExpired(c.expiresAt, now)`
     3. `usage_limit_reached`: `Number.isFinite(c.maxUses) && currentUses >= c.maxUses`
     4. `user_limit_reached`: `Number.isFinite(c.perUser) && isUsableUserId && currentUserUses >= c.perUser`
     5. `missing_user_id`: `Number.isFinite(c.perUser) && !isUsableUserId`
     6. `invalid_percent_off`: `typeof c.percentOff !== 'number' || !Number.isFinite(c.percentOff)` (Ruling R7)
  4. Per R4, usable `userId` is strictly a string with non-empty `trim()`; `null`, `undefined`, `''`, whitespace-only strings, and all non-strings are classified as missing.
  5. Tests covering string counter coercion, `perUser: undefined`, evaluation order precedence, and non-finite `percentOff` have been incorporated.

### 5. Uniform Code Key Normalization via Shared Builder
- **Verdict**: Accepted in full.
- **Evidence**: `getCoupon` ([src/coupons.js:10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/coupons.js#L10)) uses `String(code).trim().toUpperCase()`, producing key `coupon:NULL` for `null`, while `String(code ?? '')` produces `coupon:`. Having divergent normalization violates Constitution §1.
- **Modifications**: Standardized code lookup onto a single shared helper `couponKey(code) { return 'coupon:' + String(code).trim().toUpperCase(); }` used identically by `getCoupon`, `previewCoupon`, and `redeemCoupon`. The `?? ''` variant has been deleted.

### 6. Function Arity Correction & Traceability Alignment
- **Verdict**: Accepted in full.
- **Evidence**: In ECMAScript, default parameters do not count toward `Function.prototype.length`; `async function(kv, code, userId, now = Date.now()){}.length` is exactly `3`, not `4`.
- **Modifications**: FR-001 has been corrected to specify `redeemCoupon.length === 3` and `typeof redeemCoupon === 'function'`. The Traceability Matrix now maps FR-001 to a dedicated export assertion test.

### 7. Optimistic Concurrency, Closure Purity & Multi-Execution Safety
- **Verdict**: Accepted in full.
- **Evidence**: [src/kv.js:17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/kv.js#L17) notes Lua scripts in production, but JS closures cannot execute inside Redis Lua scripts directly. Production key stores typically execute optimistic WATCH/MULTI retry loops where `fn(cur)` may run multiple times before committing.
- **Modifications**:
  1. Unverified claims regarding production Redis Lua atomicity have been relocated from ADR-001/Risks to `## Unverified Claims`.
  2. FR-007 now mandates that the `fn` closure passed to `kv.update` must be pure with respect to external state, confining side effects strictly to assigning the local variable `outcome` (last run wins, mirroring [src/wallet.js:11-18](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/src/wallet.js#L11-L18)).
  3. Added an automated test in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/coupons.test.js) with a retry-simulating KV stub that executes `fn` twice to verify counter and outcome consistency.

### 8. Non-Idempotent Commit Contract & Permanent Consumption (R5)
- **Verdict**: Accepted in full.
- **Evidence**: The Operator specified the fixed signature `redeemCoupon(kv, code, userId, now)`. There is no idempotency key or order ID parameter.
- **Modifications**: Per Chief Architect Ruling R5, `redeemCoupon` is formally specified as non-idempotent: each committed call permanently burns one usage entitlement. If an order placement engine retries checkout with identical parameters after a committed redemption, it constitutes a new redemption that will consume an additional use or fail with `'user_limit_reached'`. `releaseCoupon`, idempotency keys, and order identifiers MUST NOT be added. Compensation for cancelled/failed orders is explicitly deferred as a future task. Added compliance test asserting sequential calls consume separate uses.

### 9. Out-of-Scope Caller Assumptions & Zero-Telemetry Contract
- **Verdict**: Accepted in full.
- **Evidence**: `git ls-files` reveals only `src/coupons.js`, `src/kv.js`, and `src/wallet.js`. No order engines, checkout sagas, feature flags, or telemetry frameworks exist in the repository.
- **Modifications**:
  1. In strict compliance with Constitution §4 (Verifiable Telemetry), the PRD states that `src/coupons.js` ships zero telemetry or logging.
  2. All external assumptions (caller logging, `ENABLE_COUPON_REDEMPTION` feature flag, saga compensation handlers) have been removed from operational requirements and relocated to `## Unverified Claims`.

### 10. Legacy Usage History, Expand-on-Write & Accepted Risk (R6)
- **Verdict**: Accepted in full.
- **Evidence**: [test/fixtures.js:4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js#L4) (`WELCOME10`) has `uses: 1412, perUser: 1`, but no `userUses` ledger exists. No historical per-user transaction log exists to reconstruct prior redeemer identities.
- **Modifications**: Adopted Chief Architect Ruling R6 under Constitution §8 (Every Change Is Reversible). An expand-on-write architecture is adopted: no backfill migration runs, stored `uses` remains the global counter, and customers with no existing `userUses` entry may redeem up to `perUser` once more after launch. This one-time under-enforcement is formally documented as an accepted business risk. Added compliance test verifying a pre-populated coupon with `uses: 1412` and no `userUses` redeems successfully once and initializes `userUses[userId] === 1`.

### 11. Quantified Deterministic I/O Bounds & Reconciled Concurrency Scale
- **Verdict**: Accepted in full.
- **Evidence**: Sub-millisecond execution times and network p99 latencies cannot be asserted within `node:test` without infrastructure benchmarks. Concurrency test targets in v1 differed between the narrative (50) and NFR-002 (20).
- **Modifications**:
  1. Replaced hardware/network latency assertions with deterministic I/O bounds: `redeemCoupon` MUST perform exactly 1 `kv.update` call and 0 `kv.get` calls per invocation.
  2. Standardized concurrency requirements to 20 concurrent invocations across all sections, matching R2 and test harness capacity.
  3. Added an automated test with a counting KV spy to assert exact call counts.

### 12. Isolated Concurrency Fixtures, Read-Back Assertions & Full Traceability
- **Verdict**: Accepted in full.
- **Evidence**: Existing fixtures in [test/fixtures.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.xGQafs/h/projects/app-82c4f2fb/worktree/test/fixtures.js) do not contain a coupon with exactly 1 remaining `maxUses` slot. Read-backs were not systematically asserted across all rejection modes. Comments were improperly classified as verified evidence.
- **Modifications**:
  1. Concurrency tests now define dedicated, isolated inline fixtures (`maxUses: 10, uses: 9, perUser: null` raced by 20 distinct users; `perUser: 1` raced by 20 concurrent calls from the same user).
  2. Mandated `kv.get` read-back assertions across every single rejection test (proving the stored document in KV remains completely untouched).
  3. Expanded the Traceability Matrix to 100% coverage across all 8 Functional Requirements, Non-Functional Requirements, edge cases, read-backs, and race tests.
  4. Relocated fixture comment assumptions to `## Unverified Claims`.