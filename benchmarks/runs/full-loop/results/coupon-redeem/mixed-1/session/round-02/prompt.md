# Council Round 2 of at most 10 — Session 20261116205255-coupon-redeem

## Task (from the Operator)
Checkout needs to actually use coupons up, not just preview them. Add `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It's called when the order is placed, and it should respect the coupon's usage limits.


## Draft v2 from the Council Lead
# Product Brief

## Problem Statement & Impact
The checkout service (`shop-checkout` v5.3.1 per [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6)) currently provides only coupon preview capabilities via `previewCoupon` ([src/coupons.js#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L14-L19)). When an order is completed, checkout does not record or consume coupon usage. This causes three critical defects:
1. **Unbounded Financial Leakage via Multi-Use Exploit**: Coupons designed for single-use customer acquisition (e.g. `WELCOME10` with `perUser: 1` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)) can be redeemed infinitely by the same customer across repeat orders.
2. **Promotional Budget Blowouts via Race Conditions**: Finite promotion campaigns (e.g. `BLACKFRIDAY` with `maxUses: 500` in [test/fixtures.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L6)) cannot enforce usage caps against concurrent order traffic, allowing over-redemption beyond approved promotional budgets.
3. **Latent Expiration Defect on ISO String Timestamps**: In [src/coupons.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L17), date comparison is performed via `now >= c.expiresAt`. For coupons created by the modern admin tool where `expiresAt` is serialized as an ISO 8601 string (e.g. `HALLOWEEN15` in [test/fixtures.js#L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L8)), JavaScript evaluates `number >= string` (e.g. `1793534400000 >= '2026-11-01T07:00:00.000Z'`) to `false` because string-to-number coercion yields `NaN`. This allows expired ISO-dated coupons to be accepted indefinitely. Furthermore, unparseable date strings evaluate to `NaN`, preventing expiration from tripping.

## Solution & Scope
Implement and export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) to atomically validate and consume coupon usage upon checkout order placement.

### In Scope
- Export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) adhering to the shop's `{ ok, reason }` return convention ([src/wallet.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L3)).
- Atomically validate and mutate coupon state inside a single `kv.update` call on `coupon:<NORMALIZED_CODE>` ([src/kv.js#L21-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L21-L32)).
- Enforce strict evaluation precedence: `unknown_code` → `expired` → `max_uses_reached` → `user_required` → `per_user_limit_reached`.
- Implement robust date parsing (`isExpired`) supporting epoch millisecond integers, ISO 8601 strings, and failing closed safely on unparseable/malformed date formats in both `redeemCoupon` and `previewCoupon`.
- Track per-user redemptions on `coupon:<CODE>` under `userUses: { [userId]: count }` selectively (only when `c.perUser != null`), maintaining single-key atomicity without key bloat on unrestricted coupons.
- Enforce prototype pollution defenses against special `userId` values (`__proto__`, `constructor`, `toString`) via `Object.hasOwn` and safe integer validation.
- Export `redeemCoupon` alongside existing `getCoupon` and `previewCoupon` without altering existing function signatures.
- Add comprehensive test suites in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js) and a contract test in [test/kv.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/kv.test.js).

### Explicitly Out of Scope
- Adding an `orderId` parameter or deduplication tracking (per Chief Architect Ruling R1).
- Adding refund, cancellation, or release operations to `src/coupons.js` (per Chief Architect Ruling R1).
- Modifying marketing admin tools or existing coupon creation workflows.
- Calculating cart-level discount values during redemption (the caller supplies `cartCents` to `previewCoupon`; `redeemCoupon` validates and consumes usage, returning `{ ok: true, percentOff: c.percentOff }`).
- Modifying wallet or store credit logic in [src/wallet.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js).
- Introducing third-party dependencies or external testing frameworks.

## User Journeys & Jobs-to-be-Done
1. **First-Time Buyer Onboarding**: Customer applies `WELCOME10` (`perUser: 1`) at checkout. When the order is placed, `redeemCoupon` validates that `c.uses < c.maxUses` (or `maxUses == null`), checks that user `u1` has 0 prior redemptions, increments `uses` from 1412 to 1413, records `userUses['u1'] = 1`, and returns `{ ok: true, percentOff: 10 }`.
2. **Repeat Buyer Restriction**: Customer `u1` attempts to redeem `WELCOME10` on a subsequent order. `redeemCoupon` inspects `c.userUses['u1']` (count 1), observes `count >= c.perUser`, rejects mutation, leaves KV unchanged, and returns `{ ok: false, reason: 'per_user_limit_reached' }`.
3. **Flash Campaign Exhaustion**: Customer attempts to redeem `EXHAUSTED100` (`maxUses: 100, uses: 100, expiresAt: null`). `redeemCoupon` evaluates limits in precedence order, detects global exhaustion, leaves KV unchanged, and returns `{ ok: false, reason: 'max_uses_reached' }`. (Note: for coupons failing multiple checks, such as `SUMMER25` which is both expired and at max uses, expiration is evaluated first, returning `{ ok: false, reason: 'expired' }`).
4. **Anonymous User Restriction**: A guest checkout worker invokes `redeemCoupon` for `WELCOME10` with `userId = null` or `userId = ''`. Because `perUser: 1` is configured, `redeemCoupon` fails closed safely and returns `{ ok: false, reason: 'user_required' }`.
5. **Concurrency Race Protection**: Two checkout workers process orders simultaneously for user `u2` with a 1-use coupon. Both invoke `redeemCoupon` concurrently. Through `kv.update` queue serialization, exactly one worker receives `{ ok: true, percentOff: ... }` and the competing worker receives `{ ok: false, reason: 'per_user_limit_reached' }`.
6. **Prototype Key Safety**: A user supplied with identifier `__proto__`, `constructor`, or `toString` attempts redemption on `WELCOME10`. `redeemCoupon` isolates property access via `Object.hasOwn`, succeeds exactly once, and rejects repeat redemptions without corrupting object prototypes.

## Success Metrics
- **North Star Metric**: 0% over-redemption error rate (zero occurrences where coupon redemptions exceed `maxUses` or `perUser`).
- **Guardrail Metric 1**: Operation budget compliance: exactly 1 `kv.update` call and 0 `kv.get`, `kv.set`, or `kv.del` calls per invocation of `redeemCoupon`.
- **Guardrail Metric 2**: 100% automated regression pass rate across all test suites run via `npm test`.
- **Guardrail Metric 3**: The exported signature of `previewCoupon(kv, code, cartCents, now)` is strictly preserved; runtime behavior is corrected for ISO 8601 string timestamps (bug fix under FR-03 and Constitution Invariant #3).

## Risks & Mitigations
- **Risk 1: Multi-Key Atomicity Failure**: If per-user usage were tracked in a separate key (e.g. `user_coupon:${userId}:${code}`), updating both coupon and user records would require two network round trips, creating a race condition because `kv.update` is atomic on only one key ([src/kv.js#L17-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17-L20)).
  * *Mitigation*: Co-locate `userUses: { [userId]: number }` directly inside `coupon:<CODE>`. Both global `uses` and per-user counts update within a single atomic `kv.update` call.
- **Risk 2: Key Payload Growth & Serialization Overhead**: As redemptions accumulate, storing `userUses` on the coupon object increases document size, requiring `structuredClone` ([src/kv.js#L25-L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L25-L27)) to clone a larger map on each update.
  * *Mitigation*: Write to `userUses` only when `c.perUser != null`. For coupons without user limits (e.g. `STAFF20`), `userUses` is never created or mutated. The memory footprint for user-limited coupons is an explicit architectural trade-off accepted to preserve single-key atomicity without distributed locking.
- **Risk 3: Prototype Pollution and Special User IDs**: User IDs such as `__proto__`, `constructor`, or `toString` can bypass property checks or corrupt object prototypes if treated as naive object property lookups.
  * *Mitigation*: Enforce `typeof userId === 'string' && userId.trim().length > 0`, query usage exclusively via `Object.hasOwn(c.userUses, userId)`, and validate that counts are safe integers (`Number.isSafeInteger(count) && count >= 0`).
- **Risk 4: Malformed Date Parsing Trap**: `Date.parse` on invalid strings or numbers returns `NaN`. Evaluating `now >= NaN` yields `false`, allowing unparseable timestamps to bypass expiration.
  * *Mitigation*: Helper `isExpired(expiresAt, now)` verifies finite timestamps and fails closed safely: any unparseable string, non-finite number, or unexpected type treats the coupon as expired.
- **Risk 5: Caller Retries & Non-Idempotency**: Because `redeemCoupon` does not take an `orderId`, a network retry by the checkout caller could consume two allowances.
  * *Mitigation*: Per Chief Architect Ruling R1, `redeemCoupon` remains strictly four parameters. SRE idempotency applies when an idempotency key is part of the interface; here, deduplication and compensation are explicitly assigned to the checkout caller.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 (Chief Architect, Binding)**: `redeemCoupon` MUST stay exactly `(kv, code, userId, now)` with no `orderId`; each successful call consumes one use with no deduplication record, and `src/coupons.js` MUST NOT add a release or refund operation. SRE idempotency applies only when the contract supplies an idempotency key; compliance is the four-parameter export plus a test where a second identical call increments again or returns a limit reason, with retry and compensation left to the caller.
- **Assumption 1 (Co-located Single Source of Truth)**: Per Constitution Invariant #1 ("Single Source of Truth") and #2 ("Guards Wrap Outcomes, Not Entry Points"), tracking `userUses` inside `coupon:<CODE>` is required to preserve single-key atomicity on `kv.update`.
- **Assumption 2 (Error Taxonomy Consistency)**: Rejection reasons follow established codebase conventions ([src/coupons.js#L16-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L16-L17), [src/wallet.js#L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L14)): `'unknown_code'`, `'expired'`, `'max_uses_reached'`, `'user_required'`, `'per_user_limit_reached'`, and `'invalid_coupon'`.
- **Assumption 3 (Success Contract)**: `redeemCoupon` returns `{ ok: true, percentOff: c.percentOff }` on success, providing the caller with the discount percentage without requiring redundant cart math.
- **Assumption 4 (Structural Fix of Date Expiration)**: Harmonizing date parsing across `previewCoupon` and `redeemCoupon` via `isExpired` is mandated by Constitution Invariant #3 ("Structural Solutions Over Symptom Patching").

---

# PRD

## Verified Baseline
- **Repository Commit**: `13bb8fedf198b5d8da39bbbc35feda4c99034dea`.
- **Package Configuration** ([package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6)):
  - Name: `"shop-checkout"`, Version: `"5.3.1"`.
  - Visibility: `"private": true`. No `license` field present.
  - Engines: No `engines` field specified. Verified operational on Node.js v26.10.0.
  - Scripts: `"test": "node --test test/*.test.js"`.
- **Existing Test Suite Baseline**: All 3 tests pass in ~39ms via `npm test`:
  * `✔ previews a discount (1.72ms)` ([test/coupons.test.js#L8-L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L8-L11))
  * `✔ rejects unknown and expired codes (0.48ms)` ([test/coupons.test.js#L13-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L13-L17))
  * `✔ spends credit once even when two checkouts race (1.79ms)` ([test/wallet.test.js#L7-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/wallet.test.js#L7-L12))
- **File Sizes Before Change**:
  * [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js): 21 lines (limit: 250).
  * [src/kv.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js): 36 lines (limit: 250).
  * [src/wallet.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js): 21 lines (limit: 250).
  * [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js): 17 lines (limit: 250).
  * [test/fixtures.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js): 11 lines (limit: 250).
  * [test/wallet.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/wallet.test.js): 12 lines (limit: 250).

## Functional Requirements

### FR-01: Module Export and Function Signature
The module [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) MUST export `redeemCoupon(kv, code, userId, now = Date.now())`.
- **Given** an import of `{ redeemCoupon }` from `../src/coupons`,
- **When** the interface is inspected,
- **Then** it MUST be an `async` function taking exactly four arguments with `now` defaulting to `Date.now()`. It MUST NOT require or accept an `orderId` or idempotency key (per Chief Architect Ruling R1).

### FR-02: Input Normalization and Unknown Code Handling
`redeemCoupon` MUST normalize `code` via `String(code).trim().toUpperCase()` matching `getCoupon` ([src/coupons.js#L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L10)). If no coupon exists at key `coupon:<NORMALIZED_CODE>` in KV, it MUST return `{ ok: false, reason: 'unknown_code' }` and leave KV state untouched.
- **Given** a KV store without key `coupon:NONEXISTENT`,
- **When** `redeemCoupon(kv, 'nonexistent', 'u1', NOW)` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'unknown_code' }` and perform zero state mutations.

### FR-03: Expiration Invariant & Robust Date Normalization
`redeemCoupon` and `previewCoupon` MUST evaluate coupon expiration using helper `isExpired(expiresAt, now)`:
1. If `expiresAt == null`, return `false`.
2. If `typeof expiresAt === 'number'`: return `Number.isFinite(expiresAt)` ? `now >= expiresAt` : `true`.
3. If `typeof expiresAt === 'string'`: const parsed = `Date.parse(expiresAt)`; return `Number.isFinite(parsed)` ? `now >= parsed` : `true`.
4. For all other data types, return `true`.
If `isExpired` evaluates to `true`, both functions MUST return `{ ok: false, reason: 'expired' }`.
- **Given** coupon `HALLOWEEN15` with `expiresAt: '2026-11-01T07:00:00.000Z'` and `now = Date.UTC(2026, 10, 1, 12)`,
- **When** `previewCoupon(kv, 'HALLOWEEN15', 5000, now)` or `redeemCoupon(kv, 'HALLOWEEN15', 'u1', now)` is invoked,
- **Then** both functions MUST return `{ ok: false, reason: 'expired' }`.
- **Given** a coupon with `expiresAt: 'not a valid date'` or `expiresAt: NaN`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** both functions MUST fail closed and return `{ ok: false, reason: 'expired' }`.

### FR-04: Deterministic Precedence of Evaluation
When validating a coupon during redemption, `redeemCoupon` MUST evaluate invariants in this exact order:
1. **Unknown Code**: If coupon record is null, return `{ ok: false, reason: 'unknown_code' }`.
2. **Expired**: If `c.expiresAt != null` and `isExpired(c.expiresAt, now)`, return `{ ok: false, reason: 'expired' }`.
3. **Global Limit**: If `c.maxUses != null` and `(c.uses || 0) >= c.maxUses`, return `{ ok: false, reason: 'max_uses_reached' }`.
4. **User Required**: If `c.perUser != null` and `(typeof userId !== 'string' || userId.trim().length === 0)`, return `{ ok: false, reason: 'user_required' }`.
5. **Per-User Limit**: If `c.perUser != null` and `userCount >= c.perUser`, return `{ ok: false, reason: 'per_user_limit_reached' }`.
If any invariant check fails, the update callback MUST return `undefined` to abort mutation in KV ([src/kv.js#L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L27)).
- **Given** coupon `SUMMER25` ([test/fixtures.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L9)) which is both expired (`Date.UTC(2026, 8, 1) < NOW`) and at capacity (`uses: 200, maxUses: 200`),
- **When** `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'expired' }` because expiration evaluation precedes usage limit checks.

### FR-05: Global Usage Limit Enforcement (`maxUses`)
If `c.maxUses != null` and `(c.uses || 0) >= c.maxUses`, `redeemCoupon` MUST reject redemption with `{ ok: false, reason: 'max_uses_reached' }` and MUST NOT increment usage counters.
- **Given** an unexpired coupon with `maxUses: 5` and `uses: 5`,
- **When** `redeemCoupon(kv, code, 'u1', NOW)` is called,
- **Then** it MUST return `{ ok: false, reason: 'max_uses_reached' }` and KV `uses` MUST remain 5.

### FR-06: Per-User Limit Enforcement & Prototype Protection
If `c.perUser != null`, `redeemCoupon` MUST validate user authorization and prior redemption counts:
1. `userId` MUST be a non-empty string (`typeof userId === 'string' && userId.trim().length > 0`). If not, it MUST return `{ ok: false, reason: 'user_required' }`.
2. Existing user usage MUST be queried via `Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0`.
3. If the retrieved count is not a non-negative safe integer (`!Number.isSafeInteger(count) || count < 0`), it MUST fail closed with `{ ok: false, reason: 'invalid_coupon' }`.
4. If `count >= c.perUser`, it MUST return `{ ok: false, reason: 'per_user_limit_reached' }`.
- **Given** coupon `WELCOME10` with `perUser: 1` and `uses: 1412`,
- **When** user `u1` redeems `WELCOME10` successfully once, and attempts a second redemption,
- **Then** the second redemption MUST return `{ ok: false, reason: 'per_user_limit_reached' }` and user count MUST remain 1.
- **Given** coupon `WELCOME10` with `perUser: 1`,
- **When** redemptions are attempted with `userId` values `'__proto__'`, `'constructor'`, and `'toString'`,
- **Then** each special key MUST succeed exactly once, and a second redemption for each key MUST return `{ ok: false, reason: 'per_user_limit_reached' }` without modifying prototype inheritance.

### FR-07: Selective State Mutation and Atomic Execution
All validation and mutation MUST execute atomically inside a single `kv.update(`coupon:${normalizedCode}`, fn)` invocation.
If all invariants pass:
1. `c.uses = (c.uses || 0) + 1`.
2. If and only if `c.perUser != null`:
   - Initialize `c.userUses = (c.userUses && typeof c.userUses === 'object') ? c.userUses : {}`.
   - Set `c.userUses[userId] = (Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0) + 1`.
3. If `c.perUser == null`, `c.userUses` MUST NOT be initialized, populated, or modified.
4. `fn` returns the modified coupon `c`.
5. `redeemCoupon` returns `{ ok: true, percentOff: c.percentOff }`.
- **Given** coupon `STAFF20` with `perUser: null` and `uses: 93`,
- **When** `redeemCoupon(kv, 'STAFF20', 'u1', NOW)` is invoked,
- **Then** it MUST return `{ ok: true, percentOff: 20 }`, KV `uses` MUST become 94, and `userUses` MUST remain undefined on the stored record.

### FR-08: Concurrency & Mutex Safety
Under concurrent order placement requests via `Promise.all`:
1. Competing requests for a coupon with limited `maxUses` MUST be serialized via `kv.update`. Exactly the available quota MUST succeed with `{ ok: true, ... }`, and all excess requests MUST receive `{ ok: false, reason: 'max_uses_reached' }`.
2. Competing requests for the same `userId` on a coupon with `perUser: 1` MUST be serialized via `kv.update`. Exactly 1 request MUST succeed with `{ ok: true, ... }`, and the second MUST receive `{ ok: false, reason: 'per_user_limit_reached' }`.
- **Given** coupon `CAP1` with `maxUses: 1` and `uses: 0`,
- **When** two concurrent workers invoke `redeemCoupon(kv, 'CAP1', 'u1', NOW)` and `redeemCoupon(kv, 'CAP1', 'u2', NOW)`,
- **Then** exactly one call returns `{ ok: true, percentOff: ... }`, exactly one call returns `{ ok: false, reason: 'max_uses_reached' }`, and KV `uses` equals 1.

### FR-09: Non-Idempotent Invocation (Ruling R1 Compliance)
Because `redeemCoupon` does not take an `orderId` or deduplication token, successive identical calls with the same arguments MUST consume multiple uses until limits are reached.
- **Given** coupon `BLACKFRIDAY` with `perUser: 2` and user `u1`,
- **When** `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', NOW)` is called twice sequentially,
- **Then** both calls MUST return `{ ok: true, percentOff: 30 }`, `c.uses` MUST increment by 2, and `c.userUses['u1']` MUST equal 2.

## Non-Functional Requirements

### NFR-01: Operation Budget & Round-Trip Efficiency
- Each invocation of `redeemCoupon` MUST perform exactly 1 call to `kv.update` and 0 calls to `kv.get`, `kv.set`, or `kv.del`.
- Execution MUST be verified via a test counting wrapper around `createKv`.

### NFR-02: Security & Prototype Injection Boundary (OWASP ASVS / CWE-367 / CWE-1321)
- Elimination of Time-of-Check to Time-of-Use (TOCTOU) concurrency race conditions via serialized `kv.update` execution.
- Defense against Prototype Pollution (CWE-1321): `userId` values must never traverse Object prototypes. Verification via `Object.hasOwn` and safe integer assertions is mandatory.
- Fail-closed design: invalid types or unparseable dates MUST fail closed with `{ ok: false, reason: 'expired' }` or `{ ok: false, reason: 'user_required' }`.

### NFR-03: Backward Compatibility & Zero-Downtime Data Migration
- Existing coupon records in KV lacking `userUses` property (e.g. `WELCOME10` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)) MUST be read and mutated additively without requiring pre-migration or schema backfilling.

### NFR-04: Supply Chain & Dependencies (SLSA / NIST SSDF)
- Zero external dependencies added to [package.json](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json). All implementations use standard Node.js primitives and `node:test` / `node:assert/strict`.

### NFR-05: Code Quality & Line Budgets (S-02 §3)
- [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) MUST stay under 250 lines (projected size: ~65 lines).
- [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js) MUST stay under 250 lines (projected size: ~180 lines).
- [test/kv.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/kv.test.js) MUST stay under 250 lines (projected size: ~35 lines).

### NFR-06: Deterministic Testing
- Test suites MUST be 100% deterministic: clock injected via `now` argument; zero reliance on `setTimeout` or asynchronous sleeps in test logic.

## Invariants & Architecture Compliance

### Constitution Compliance
- **1. Single Source of Truth**: Coupon configuration and per-user redemption tallies reside exclusively at `coupon:<CODE>` in KV. No secondary lookup tables, shadow records, or parallel arrays.
- **2. Guards Wrap Outcomes, Not Entry Points**: All limit checks (`maxUses`, `perUser`, expiration, `userId` validation) wrap state mutation directly inside `kv.update`. Invariant failures return `undefined` from the update callback, guaranteeing that KV data persistence fails closed safely.
- **3. Structural Solutions Over Symptom Patching**: Replaced naive date comparison with shared `isExpired(expiresAt, now)` helper across both `previewCoupon` and `redeemCoupon`, systematically eliminating date parsing bugs across numeric timestamps, ISO 8601 strings, and malformed date strings.
- **4. Verifiable & Observable Telemetry**: `redeemCoupon` returns explicit `{ ok: true, percentOff }` or `{ ok: false, reason }` reflecting exactly what executed in KV. No simulated metrics or unverified log events.
- **5. Fixed Means Tested**: Automated reproduction test for ISO date string preview bug failing prior to change and passing after. Concurrency race tests proving single-use enforcement and prototype safety tests proving protection against `__proto__`, `constructor`, and `toString`.
- **6. Secrets Live in the Secret Store**: N/A: No credentials, tokens, or encryption keys are handled in this checkout coupon domain.
- **7. Contracts Are Versioned & Backward Compatible**: The signature of `previewCoupon` is strictly maintained, with behavior corrected for ISO date strings. `redeemCoupon` is an additive export.
- **8. Every Change Is Reversible**: Code-only changes in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js); instant rollback via Git commit revert without data loss or KV schema incompatibility.
- **9. Untrusted Content Is Data, Not Instructions**: Inputs `code` and `userId` are treated strictly as untrusted data strings. Input normalization and `Object.hasOwn` property isolation prevent code injection and prototype pollution.

### Engineering Standards Compliance (per 00-manifest.md)
- **01 Architecture §1 & §2 (Vertical Slice & Public APIs)**: Self-contained feature module in `src/coupons.js`. All external consumers interact strictly through exported functions `getCoupon`, `previewCoupon`, and `redeemCoupon`.
- **01 Architecture §4 (Dependency Direction)**: Feature module depends inward on shared storage abstraction `src/kv.js`; zero lateral imports to other feature modules.
- **02 Coding Practices §1 (SOLID)**: Single Responsibility: pure date validation and limit checking separated from KV update orchestration. Open/Closed: new redemption capabilities added via new exported function without altering preview caller contracts.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**: Invariant evaluation rules (`isExpired`, limit comparisons) form the pure functional core; `kv.update` forms the thin imperative shell.
- **02 Coding Practices §3 (File-Size Limits)**: All modified and new files remain well below the 250-line limit.
- **02 Coding Practices §4 (Naming Conventions)**: camelCase function names (`redeemCoupon`, `isExpired`), clear boolean indicators (`ok`), and explicit snake_case rejection reasons (`'per_user_limit_reached'`, `'user_required'`).
- **02 Coding Practices §5 (Error Handling)**: Conforms to `{ ok, reason }` contract without uncaught exception throwing at system boundaries.
- **02 Coding Practices §6 (Testing Expectations)**: Unit tests for functional core and concurrency integration tests for imperative shell co-located in adjacent [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js).
- **03 Documentation §1 & §2 (No God Docs & Co-location)**: Co-located, focused documentation adhering to line budgets.

## Standards & Compliance (12-Point Checklist)
- **Point 1: Change Management & Separation of Duties**: SOC 2 CC8.1. Deliberated by Council Lead, reviewed by Chief Engineer, tie-broken by Chief Architect, and approved by Operator. Atomic, reversible Git commit.
- **Point 2: Secure Development**: OWASP Top 10 / ASVS. Mitigation of race conditions (CWE-367) via atomic single-key update. Mitigation of prototype pollution (CWE-1321) via `Object.hasOwn` and safe integer checks. Fail-closed input validation.
- **Point 3: Software Supply Chain**: Zero external dependencies added to `package.json`. Hermetic execution on standard Node.js runtime.
- **Point 4: Testing & Release Engineering**: Red-first regression test for ISO date expiration bug; concurrency race testing via `Promise.all`; contract test for KV update serialization; deterministic injected clock.
- **Point 5: Data Privacy & Governance**: Minimization: stores only pseudonymous `userId` strings mapped to integer usage tallies. No PII, passwords, or payment credentials stored. It is acknowledged that this stores a record of which users redeemed which coupons directly on the coupon record.
- **Point 6: Architecture Decisions & Requirements Quality**: ISO/IEC/IEEE 29148. RFC 2119 keyword compliance. Acceptance criteria expressed in Given/When/Then format.
- **Point 7: Reliability & Operability**: Fails closed safely. Operation budget strictly enforced: exactly 1 atomic KV round trip per redemption. Retries and compensation handled by caller per Ruling R1.
- **Point 8: Progressive Delivery & Migration Safety**: Additive export; backward-compatible lazy initialization of `userUses` for legacy coupon records. Reversible without database migrations.
- **Point 9: Accessibility & Internationalization**: N/A: Pure backend business logic service with no user interface.
- **Point 10: API & Contract Integrity**: Additive non-breaking export adhering to the established `{ ok, reason }` error taxonomy.
- **Point 11: Performance & Cost**: Operation budget of 1 `kv.update` call. Omits `userUses` on coupons without `perUser` limits to prevent key bloat and excessive serialization overhead.
- **Point 12: AI/ML Components**: N/A: No AI/ML components in this service.

## Test Plan

### Test Matrix in `test/coupons.test.js`
1. `test('previews a discount')`: Existing regression test verifying discount calculation ([test/coupons.test.js#L8-L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L8-L11)).
2. `test('rejects unknown and expired codes in preview, including ISO 8601 strings and malformed dates')`:
   - Calls `previewCoupon(kv, 'NOPE', 5000, NOW)` → asserts `{ ok: false, reason: 'unknown_code' }`.
   - Calls `previewCoupon(kv, 'SUMMER25', 5000, NOW)` → asserts `{ ok: false, reason: 'expired' }` (numeric timestamp).
   - Calls `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` → asserts `{ ok: false, reason: 'expired' }` (ISO 8601 string date bug reproduction).
   - Calls `previewCoupon` on a coupon with `expiresAt: 'invalid-date'` → asserts `{ ok: false, reason: 'expired' }`.
3. `test('redeems coupon successfully and updates usage tallies')`:
   - Valid redemption of `WELCOME10` by user `u1`.
   - Asserts return `{ ok: true, percentOff: 10 }`.
   - Asserts KV coupon has `uses: 1413` and `userUses: { u1: 1 }`.
4. `test('rejects unknown coupon code in redemption')`:
   - Calls `redeemCoupon(kv, 'DOESNOTEXIST', 'u1', NOW)`.
   - Asserts `{ ok: false, reason: 'unknown_code' }`.
5. `test('rejects expired coupon in redemption (numeric, ISO 8601, and malformed)')`:
   - Calls `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` (numeric timestamp expired).
   - Calls `redeemCoupon(kv, 'HALLOWEEN15', 'u1', NOW)` (ISO string date expired).
   - Calls `redeemCoupon` with malformed `expiresAt: 'bad-date'`.
   - Asserts `{ ok: false, reason: 'expired' }` for all three.
6. `test('enforces check precedence order: unknown -> expired -> max_uses -> user_required -> per_user')`:
   - Calls `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` (both expired and at `maxUses`) → asserts `{ ok: false, reason: 'expired' }`.
   - Sets up coupon with `maxUses: 1, uses: 1, perUser: 1` and calls with `userId = null` → asserts `{ ok: false, reason: 'max_uses_reached' }` (max_uses evaluated before user_required).
   - Sets up coupon with `perUser: 1` and calls with `userId = ''` → asserts `{ ok: false, reason: 'user_required' }`.
7. `test('enforces maxUses global limit on unexpired coupon')`:
   - Sets up unexpired coupon with `maxUses: 5, uses: 5`.
   - Calls `redeemCoupon(kv, code, 'u1', NOW)`.
   - Asserts `{ ok: false, reason: 'max_uses_reached' }`.
8. `test('enforces perUser limit and handles special userId keys (__proto__, constructor, toString)')`:
   - Sets up coupon with `perUser: 1, uses: 0`.
   - Calls with `userId = '__proto__'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
   - Calls with `userId = 'constructor'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
   - Calls with `userId = 'toString'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
   - Asserts object prototype remains unpolluted.
9. `test('requires valid non-empty string userId when perUser is configured')`:
   - Calls `redeemCoupon(kv, 'WELCOME10', null, NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
   - Calls `redeemCoupon(kv, 'WELCOME10', '', NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
   - Calls `redeemCoupon(kv, 'WELCOME10', '   ', NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
   - Calls `redeemCoupon(kv, 'WELCOME10', 12345, NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
10. `test('does not initialize or update userUses when perUser is null')`:
    - Calls `redeemCoupon(kv, 'STAFF20', 'u1', NOW)`.
    - Asserts return `{ ok: true, percentOff: 20 }`.
    - Asserts KV coupon `uses` is 94 and `userUses` remains `undefined`.
11. `test('handles concurrent redemptions racing for global maxUses')`:
    - Setup coupon with `maxUses: 1, uses: 0`.
    - Concurrently run `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u2', NOW)])`.
    - Asserts exactly one result has `ok: true` and one has `ok: false, reason: 'max_uses_reached'`.
    - Asserts coupon `uses` in KV is exactly 1.
12. `test('handles concurrent redemptions racing for perUser limit')`:
    - Setup coupon with `perUser: 1, maxUses: 10, uses: 0`.
    - Concurrently run two redemptions for user `u1`.
    - Asserts exactly one has `ok: true` and one has `ok: false, reason: 'per_user_limit_reached'`.
    - Asserts `userUses['u1']` in KV is exactly 1.
13. `test('adheres to Ruling R1: second identical call consumes second use or trips limit')`:
    - Setup coupon with `maxUses: 5, perUser: 2, uses: 0`.
    - Invokes `redeemCoupon(kv, code, 'u1', NOW)` twice sequentially.
    - Asserts both calls succeed with `ok: true`, `uses` is 2, and `userUses['u1']` is 2.
14. `test('enforces operation budget: exactly one kv.update and zero get/set per redemption')`:
    - Wraps `createKv` in a counting proxy.
    - Invokes `redeemCoupon(kv, 'WELCOME10', 'u1', NOW)`.
    - Asserts `updateCount === 1`, `getCount === 0`, `setCount === 0`, `delCount === 0`.

### Test Matrix in `test/kv.test.js`
1. `test('kv.update serializes concurrent mutations on a single key')`:
   - Initialize KV with counter `{ count: 0 }`.
   - Execute 25 concurrent `kv.update('counter', c => ({ count: c.count + 1 }))` calls via `Promise.all`.
   - Asserts final KV state is `{ count: 25 }`, proving queue-mutex mutual exclusion.

## Traceability Matrix

| Requirement | Description | Verified By Test Case | File |
| :--- | :--- | :--- | :--- |
| **FR-01** | Export signature `redeemCoupon` | `test('redeems coupon successfully and updates usage tallies')` | `test/coupons.test.js` |
| **FR-02** | Input normalization & unknown code handling | `test('rejects unknown coupon code in redemption')` | `test/coupons.test.js` |
| **FR-03** | Date normalization & ISO/malformed expiration | `test('rejects unknown and expired codes in preview...')` & `test('rejects expired coupon in redemption...')` | `test/coupons.test.js` |
| **FR-04** | Check precedence order | `test('enforces check precedence order...')` | `test/coupons.test.js` |
| **FR-05** | Global limit enforcement (`maxUses`) | `test('enforces maxUses global limit on unexpired coupon')` | `test/coupons.test.js` |
| **FR-06** | Per-user limit & prototype protection | `test('enforces perUser limit and handles special userId keys...')` & `test('requires valid non-empty string userId...')` | `test/coupons.test.js` |
| **FR-07** | Selective mutation of `userUses` | `test('does not initialize or update userUses when perUser is null')` & `test('redeems coupon successfully...')` | `test/coupons.test.js` |
| **FR-08** | Concurrency race safety for limits | `test('handles concurrent redemptions racing for global maxUses')` & `test('handles concurrent redemptions racing for perUser limit')` | `test/coupons.test.js` |
| **FR-09** | Ruling R1 non-idempotent sequential consumption | `test('adheres to Ruling R1: second identical call consumes second use or trips limit')` | `test/coupons.test.js` |
| **NFR-01**| Operation budget (1 update, 0 get/set) | `test('enforces operation budget: exactly one kv.update and zero get/set per redemption')` | `test/coupons.test.js` |
| **NFR-02**| Prototype pollution & fail-closed security | `test('enforces perUser limit and handles special userId keys...')` | `test/coupons.test.js` |
| **NFR-03**| Legacy coupon compatibility | `test('redeems coupon successfully and updates usage tallies')` | `test/coupons.test.js` |
| **NFR-04**| Zero external dependencies | Verified via `package.json` inspection | `package.json` |
| **NFR-05**| File size line budget (<250 lines) | Verified via source line count check | All files |
| **NFR-06**| 100% deterministic test suite | All test cases run with injected `NOW` timestamp | `test/coupons.test.js` |
| **KV-01** | Atomic update serialization contract | `test('kv.update serializes concurrent mutations on a single key')` | `test/kv.test.js` |

## Observability & Operability
- **Structured Return Objects**: Callers receive `{ ok: true, percentOff: number }` on success and `{ ok: false, reason: string }` on rejection. This structured output provides direct observability to the checkout placement caller without introducing unverified metrics or logging libraries into the domain module.
- **Operability & Runbook**:
  * **Emergency Campaign Termination**: To immediately halt all redemptions for a promotional code, update `coupon:<CODE>` in KV to set `maxUses = uses` (or `expiresAt = 0`). Subsequent redemptions will immediately fail closed with `'max_uses_reached'` or `'expired'`.
  * **Individual Customer Revocation**: To revoke further redemptions for a specific user on a coupon with `perUser` configured, set `c.userUses[userId] = c.perUser`.
  * **Campaign Auditability**: The current usage tally and customer redemption breakdown can be inspected directly by reading key `coupon:<CODE>`.

## Rollout, Flagging & Rollback
- **Deployment Strategy**: Backward-compatible additive deployment.
  1. Deploy updated `src/coupons.js` to application workers.
  2. The checkout placement handler invokes `redeemCoupon` upon successful order placement.
- **Rollback Plan**:
  * If an unforeseen regression occurs, revert the Git commit and redeploy.
  * Because `userUses` was added additively to `coupon:<CODE>` without modifying existing fields (`code`, `percentOff`, `maxUses`, `uses`, `perUser`, `expiresAt`), rolling back code leaves existing coupon records fully readable and functional for `previewCoupon` and `getCoupon`. No database migration or cleanup script is required.

## Dependencies & Supply Chain
- **New Dependencies**: None.
- **License**: N/A (`"private": true` in `package.json`).
- **Vulnerability Status**: Clean. Tested exclusively against standard Node.js libraries.

## Unverified Claims
- **Claim 1 (Redis-backed Interface in Production)**: [src/kv.js#L6-L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L6-L7) asserts: `"Same interface as the Redis-backed one in production: every call is a network round trip, so other requests can run between a get and a set."`
  * *Verification Status*: Unverified in this checkout. No Redis client or adapter exists in this repository.
  * *Verification Gate*: Contract test [test/kv.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/kv.test.js) verifies that the local KV client serializes updates. Integration verification against the production Redis adapter must run in deployment pipeline CI prior to production merge.
- **Claim 2 (Production Lua Script Atomicity)**: [src/kv.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17) asserts: `"Atomic read-modify-write on one key (a Lua script in production)."`
  * *Verification Status*: Unverified in this checkout.
  * *Verification Gate*: Verified in production staging by running the concurrent update serialization test against the Redis Lua script.
- **Claim 3 (Caller Retry and Compensation Architecture)**: The task states that `redeemCoupon` is called when an order is placed.
  * *Verification Status*: Unverified in this checkout. The checkout order placement handler and retry/compensation mechanisms reside in upstream services outside this repository.
  * *Verification Gate*: End-to-end integration tests in the upstream checkout service repository verifying that order failures trigger appropriate business compensation and that retried placements respect non-idempotent redemption consumption per Ruling R1.
- **Claim 4 (Admin Tool Date Serialization Format)**: [test/fixtures.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L7) asserts: `// Made in the new admin tool (Oct 2026 on), which saves dates as ISO strings.`
  * *Verification Status*: Unverified in this checkout. The marketing admin tool source code is external to this repository.
  * *Verification Gate*: Test `test('rejects unknown and expired codes in preview, including ISO 8601 strings and malformed dates')` explicitly verifies that `isExpired` handles ISO 8601 strings, millisecond numbers, and malformed strings defensively.

---

# Executive Summary

### Why This Feature, Why Now
The checkout system currently allows customers to preview coupon discounts, but never consumes or records coupon usage when orders are completed. Consequently, single-use onboarding coupons (e.g. `WELCOME10`) can be reused indefinitely by repeat customers, and capped promotional campaigns risk severe budget overruns from concurrent checkouts. Furthermore, a latent defect in JavaScript timestamp comparison prevents coupons created with ISO 8601 date strings from expiring.

### Solution Overview
We introduce `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) to atomically validate and consume coupon usage upon order placement:
1. **Atomic Guarding**: Wraps validation and state modification inside a single `kv.update` call on `coupon:<CODE>`, preventing Time-of-Check to Time-of-Use (TOCTOU) race conditions under high concurrency.
2. **Deterministic Precedence**: Enforces a strict validation order (`unknown_code` → `expired` → `max_uses_reached` → `user_required` → `per_user_limit_reached`), ensuring predictable, reproducible outcomes across edge cases.
3. **Selective Usage Tracking**: Records per-user redemptions co-located on the coupon object (`c.userUses`) only when `c.perUser` is configured, preserving single-key atomicity while preventing key bloat on unrestricted campaigns.
4. **Prototype Pollution Immunity**: Queries usage tallies exclusively via `Object.hasOwn` with safe integer assertions and strict non-empty string validation for `userId`, blocking prototype injection exploits via `__proto__`, `constructor`, or `toString`.
5. **Robust Expiration Normalization**: Implements shared helper `isExpired` across both `previewCoupon` and `redeemCoupon`, reliably supporting numeric milliseconds and ISO 8601 date strings while failing closed safely on malformed dates.
6. **Architectural Boundary Adherence**: Follows Chief Architect Ruling R1 by maintaining a clean four-parameter signature without premature deduplication bloat, leaving retry compensation to the checkout caller.

### Operational Impact & Safety
- **Supply Chain Security**: Zero new third-party dependencies added to [package.json](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json); built entirely with Node.js built-in runtime capabilities.
- **Strict Operation Budget**: Enforces an exact budget of 1 `kv.update` call and 0 `kv.get`/`set` round trips per redemption.
- **Zero-Downtime Reversibility**: Additive schema extension guarantees instantaneous rollback via Git commit revert with zero database corruption risk.


## The Lead's Response to Your Previous Objections
# Response to Objections

### Objection 1: Per-user limit bypass with prototype keys (`__proto__`, `constructor`, `toString`)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The Chief Engineer's empirical testing demonstrated that accessing `c.userUses[userId]` directly allows prototype traversal: `toString` coerces to `[Function: toString]` which appends a string `"1"` yielding `NaN >= perUser` (`false`), while `__proto__` is dropped during `structuredClone` inside [src/kv.js#L25-L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L25-L27). Furthermore, `Object.create(null)` is not preserved across `structuredClone`.
- **Draft Updates**:
  1. Updated FR-04 and FR-06 to enforce that `userId` MUST be a non-empty string (`typeof userId === 'string' && userId.trim().length > 0`). Non-string or empty inputs fail closed immediately with `{ ok: false, reason: 'user_required' }`.
  2. Implemented count retrieval strictly via `Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0`.
  3. Added integrity validation: if the retrieved count is not a non-negative safe integer (`!Number.isSafeInteger(count) || count < 0`), execution fails closed with `{ ok: false, reason: 'invalid_coupon' }`.
  4. Removed the `{}` vs `Object.create(null)` alternative from NFR-02.
  5. Added explicit test case `test('enforces perUser limit and handles special userId keys (__proto__, constructor, toString)')` asserting that each special key succeeds exactly once and is blocked on subsequent calls with `{ ok: false, reason: 'per_user_limit_reached' }`.

### Objection 2: Timestamp parser failure modes on malformed inputs (`isExpired`)
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: In JavaScript, `Date.parse('not a date')` and `Date.parse(1793534400000)` both return `NaN`. Evaluating `now >= NaN` yields `false`, which would cause coupons with malformed or unparseable `expiresAt` values to be treated as immortal, violating Constitution Invariant #2 ("Guards Wrap Outcomes, Not Entry Points").
- **Draft Updates**:
  1. Formalized `isExpired(expiresAt, now)` in FR-03:
     - If `expiresAt == null`, return `false`.
     - If `typeof expiresAt === 'number'`: if `Number.isFinite(expiresAt)`, return `now >= expiresAt`; otherwise return `true` (unusable/malformed).
     - If `typeof expiresAt === 'string'`: parse via `Date.parse(expiresAt)`. If `Number.isFinite(parsed)`, return `now >= parsed`; otherwise return `true` (unusable/malformed).
     - If `expiresAt` is any other type (boolean, object, array), return `true` (unusable/malformed).
  2. Defined error reason: malformed dates evaluate as expired and return `{ ok: false, reason: 'expired' }`, preserving existing error taxonomy.
  3. Mandated `isExpired` in both `previewCoupon` and `redeemCoupon`.
  4. Added test cases verifying numeric timestamps, valid ISO strings, malformed strings, and non-date types.

### Objection 3: Undefined check order and User Journey 3 contradiction
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: In [test/fixtures.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L9), `SUMMER25` has both `expiresAt: Date.UTC(2026, 8, 1)` (expired at `NOW`) and `uses: 200, maxUses: 200` (exhausted). Stating that it returns `max_uses_reached` directly contradicted FR-03 and test #5.
- **Draft Updates**:
  1. Introduced FR-04 specifying the deterministic evaluation order:
     `unknown_code` → `expired` → `max_uses_reached` → `user_required` → `per_user_limit_reached`.
  2. Corrected User Journey 3 to reference an active, unexpired coupon at capacity (`EXHAUSTED100` with `maxUses: 100, uses: 100, expiresAt: null`).
  3. Added an explicit test verifying check precedence on multi-failure fixtures like `SUMMER25` (asserting `expired` takes precedence over `max_uses_reached`).

### Objection 4: Acknowledging `previewCoupon` behavioral change
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Correcting the ISO 8601 date parsing bug in `previewCoupon` alters the return value for `HALLOWEEN15` from `{ ok: true, discountCents: 750 }` to `{ ok: false, reason: 'expired' }`. Claiming "Zero breaking changes to `previewCoupon`" was inaccurate.
- **Draft Updates**:
  1. Revised Guardrail Metric 3 and Constitution Compliance §7 to state: "The exported signature of `previewCoupon(kv, code, cartCents, now)` is strictly preserved; runtime behavior is corrected for ISO 8601 string timestamps (bug fix under FR-03 and Constitution Invariant #3)".
  2. Updated test #2 to explicitly assert that `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: false, reason: 'expired' }`.

### Objection 5: Unverified production KV/Redis claims and contract test
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The comments in [src/kv.js#L6-L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L6-L8) ("Same interface as the Redis-backed one in production") and [src/kv.js#L17-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17-L20) ("Atomic read-modify-write on one key (a Lua script in production)") describe external infrastructure not present in this repository.
- **Draft Updates**:
  1. Added both Redis claims to `## Unverified Claims` in the PRD, detailing the pipeline verification required prior to production deployment.
  2. Explicitly scoped FR-08 to the queue-mutex contract implemented by `kv.update` in [src/kv.js#L21-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L21-L32).
  3. Added requirement for a new contract test file [test/kv.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/kv.test.js) executing N concurrent updates to prove that `kv.update` guarantees single-key serialization.

### Objection 6: Removal of fictional telemetry names
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: The checkout service does not provide an internal metrics framework or logging pipeline. Documenting Prometheus-style metrics (`coupon_redemption_total`, `coupon_redemption_duration_ms`) violated Constitution Invariant #4 ("Verifiable & Observable Telemetry: Never report simulated success when an operation was bypassed or failed silently").
- **Draft Updates**:
  1. Removed fictional metric names from the PRD.
  2. Specified that the structured return object `{ ok: true, percentOff: c.percentOff }` or `{ ok: false, reason: string }` is the sole direct observable telemetry emitted by `redeemCoupon`, adhering to the pattern established in [src/wallet.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L3). External logging/sinks remain the responsibility of the checkout placement caller.

### Objection 7: Testable operation budget replacing flaky latency targets
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Latency assertions (<2ms, <5ms) in `node --test` are inherently non-deterministic due to process scheduling and CPU throttling, violating the project standard for deterministic testing.
- **Draft Updates**:
  1. Dropped arbitrary latency numbers from Guardrail Metric 1 and NFR-01.
  2. Redefined NFR-01 as a strict, testable operation budget: `redeemCoupon` MUST execute exactly 1 `kv.update` call and 0 `kv.get`, `kv.set`, or `kv.del` calls per invocation.
  3. Added an automated test in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js) wrapping `createKv` in a counting proxy to assert invocation counts deterministically.
  4. Added explicit traceability rows for NFR-01, NFR-02, and NFR-06.

### Objection 8: Selective `userUses` mutation and single-key growth risk
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Writing `userUses[userId]` for coupons with `perUser == null` (e.g. `STAFF20` in [test/fixtures.js#L5](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L5)) unnecessarily inflates key size, compounding serialization cost in `structuredClone`.
- **Draft Updates**:
  1. Updated FR-07 so that `c.userUses` is initialized and mutated if and only if `c.perUser != null`. For coupons where `c.perUser == null`, `userUses` remains untouched.
  2. Documented the payload growth risk and serialization trade-off (memory and clone overhead vs single-key atomicity) in Risks & Mitigations.
  3. Corrected Standards Checklist Point 5 to explicitly declare that pseudonymous customer-to-coupon redemption associations are stored on the key.

### Objection 9: Baseline factual corrections
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Verified against repository files: [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6) contains `"private": true`, no `license` field, and no `engines` field. The environment was verified on Node.js v26.10.0.
- **Draft Updates**: Corrected Verified Baseline to cite exact file contents and runtime verification facts.

### Chief Architect Ruling R1: Signature and caller-side idempotency
- **Verdict**: ADOPTED.
- **Evidence & Resolution**: Ruling R1 confirmed that the signature MUST remain `redeemCoupon(kv, code, userId, now)` with no `orderId`, no deduplication records, and no refund/release methods in `src/coupons.js`. SRE idempotency applies only when an idempotency key is supplied by the contract; retries and compensation are the caller's responsibility.
- **Draft Updates**:
  1. Recorded R1 under "Key Assumptions & Chief Architect Rulings".
  2. Confirmed that repeated calls with identical parameters consume multiple uses (or trip limits), and added a test verifying this non-idempotent consumption behavior.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The task fixes the signature at redeemCoupon(kv, code, userId, now), which has no order or idempotency key. Our standard says retried writes must be idempotent. As specified, a retried order placement uses the coupon twice, and an order that fails after redemption permanently loses the user's perUser allowance. May the signature take an optional fifth orderId used to deduplicate on the coupon record? Or is non-idempotency accepted for now, with the caller's retry and compensation behaviour out of scope? And is a release/refund operation for cancelled orders in scope?
  RULING: redeemCoupon MUST stay exactly (kv, code, userId, now) with no orderId; each successful call consumes one use with no dedup record, and src/coupons.js MUST NOT add a release or refund operation — the Operator fixed that signature and limited this change to place-order usage limits (Proportionality; do not expand scope). SRE idempotency applies only when the contract supplies an idempotency key; compliance is the four-parameter export plus a test where a second identical call increments again or returns a limit reason, with retry and compensation left to the caller.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree) is a clean, read-only checkout at commit 13bb8fedf198b5d8da39bbbc35feda4c99034dea. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.