# Council Tie-Break — Session 20261116205255-coupon-redeem, Round 8

## Task
Checkout needs to actually use coupons up, not just preview them. Add `redeemCoupon(kv, code, userId, now)` to `src/coupons.js`. It's called when the order is placed, and it should respect the coupon's usage limits.


## Current Draft
# Product Brief

<!-- Architectural Justification per S-03 §1: This unified Product Brief and PRD intentionally exceeds 250 lines to maintain atomic coherence and complete traceability across requirements, edge cases, and test specifications without fracturing. -->

## Problem Statement & Impact
The checkout service (`shop-checkout` v5.3.1 per [package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6)) currently provides only coupon preview capabilities via `previewCoupon` ([src/coupons.js#L14-L19](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L14-L19)). When an order is completed, checkout does not record or consume coupon usage. This causes three critical defects:
1. **Unbounded Financial Leakage via Multi-Use Exploit**: Coupons designed for single-use customer acquisition (e.g. `WELCOME10` with `perUser: 1` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)) can be redeemed infinitely by the same customer across repeat orders because usage tallies are never decremented or tracked. *(Known Limitation: For redemptions executed prior to this deployment, historical user usage was never recorded; per-user enforcement starts fresh at zero for all users upon post-deployment order placements).*
2. **Promotional Budget Blowouts via Lack of Consumption Enforcement**: Finite promotion campaigns (e.g. `BLACKFRIDAY` with `maxUses: 500` in [test/fixtures.js#L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L6)) have no redemption path at checkout; because usage is never tracked or decremented upon order completion, promotional caps cannot be enforced under any traffic (sequential or concurrent), allowing unchecked redemptions beyond approved marketing budgets.
3. **Latent Expiration Defect on ISO String Timestamps, Rollover Dates & Non-Finite Clocks**: In [src/coupons.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L17), date comparison is performed via `now >= c.expiresAt`. For coupons created by the modern admin tool where `expiresAt` is serialized as an ISO 8601 string (e.g. `HALLOWEEN15` in [test/fixtures.js#L8](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L8)), JavaScript evaluates `number >= string` (e.g. `1793534400000 >= '2026-11-01T07:00:00.000Z'`) to `false` because string-to-number coercion yields `NaN`. This allows expired ISO-dated coupons to be accepted indefinitely. Furthermore, timezone-less strings parsed via naive `Date.parse` evaluate against the host server's local timezone, impossible calendar dates (such as `'2026-02-30T00:00:00Z'`) silently roll over to subsequent months, non-finite numeric `expiresAt` values (such as `NaN` or `Infinity`) evaluate `now >= NaN` to `false`, and passing a non-finite or non-numeric `now` argument (such as `null`, `'2026-12-01'`, `NaN`, or an invalid Date) evaluates `nonFinite >= expiresAt` to `false`, allowing expired coupons to be accepted indefinitely unless both caller clock and coupon timestamps are strictly validated to fail closed.

## Solution & Scope
Implement and export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) to atomically validate and consume coupon usage upon checkout order placement.

### In Scope
- Export `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) adhering to the shop's `{ ok, reason }` return convention ([src/wallet.js#L3](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L3)).
- Atomically validate and mutate coupon state inside a single `kv.update` call on `coupon:<NORMALIZED_CODE>` ([src/kv.js#L21-L32](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L21-L32)).
- Enforce strict evaluation precedence: `unknown_code` → `expired` → `invalid_coupon` → `max_uses_reached` → `user_required` → `per_user_limit_reached`.
- Enforce strict defensive schema validation:
  * `percentOff`: MUST be a finite number between 0 and 100 inclusive (`typeof c.percentOff === 'number' && Number.isFinite(c.percentOff) && c.percentOff >= 0 && c.percentOff <= 100`).
  * `uses`: MUST be `null`, `undefined`, or a safe non-negative integer (`Number.isSafeInteger(c.uses) && c.uses >= 0`).
  * `maxUses`: MUST be strictly `null` (unlimited) or a safe non-negative integer (`Number.isSafeInteger(c.maxUses) && c.maxUses >= 0`). Absent/`undefined` fails closed as `invalid_coupon`.
  * `perUser`: MUST be strictly `null` (unlimited) or a safe non-negative integer (`Number.isSafeInteger(c.perUser) && c.perUser >= 0`). Absent/`undefined` fails closed as `invalid_coupon`.
  * Any violation fails closed with `{ ok: false, reason: 'invalid_coupon' }`.
- Implement robust date parsing, cross-realm clock normalization, and integer-coerced rollover checking (`isExpired`):
  * Step 1: Clock normalization & validation: `if (now instanceof Date || Object.prototype.toString.call(now) === '[object Date]') now = now.getTime();`. If `!Number.isFinite(now)`, return `true`. Fails closed immediately on `null`, strings, `NaN`, non-Date objects, and invalid Date objects (where `getTime()` is `NaN`), while supporting cross-realm Date instances seamlessly.
  * Step 2: If `expiresAt == null`, return `false`.
  * Step 3: If `typeof expiresAt === 'number'`: return `Number.isFinite(expiresAt) ? now >= expiresAt : true;`. Fails closed on `NaN`, `Infinity`, and `-Infinity`.
  * Step 4: String ISO 8601 validation: Match against strict ECMA-262 ISO 8601 pattern: `/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(?:Z|([+-]\d{2}):(\d{2}))$/`. If non-matching (e.g. timezone-less, non-standard offset format, unparseable), fail closed and return `true`. Parse captured component strings to integers via `parseInt(..., 10)`: `year = parseInt(y, 10)`, `month = parseInt(mon, 10)`, `day = parseInt(d, 10)`, `hour = parseInt(h, 10)`, `minute = parseInt(min, 10)`, `second = parseInt(s, 10)`, `ms = frac ? parseInt(frac, 10) : 0`. Validate numeric bounds: `month >= 1 && month <= 12 && hour <= 23 && minute <= 59 && second <= 59`. If timestamp ends in `Z`, treat as valid UTC (offset 0); if numeric offset `([+-]\d{2}):(\d{2})` is present, parse `offHour = parseInt(offsetHour, 10)` and `offMinute = parseInt(offsetMinute, 10)` and validate `Math.abs(offHour) <= 23 && offMinute <= 59`, returning `true` on range violation. Validate UTC calendar date components against month rollover: `const dt = new Date(Date.UTC(year, month - 1, day));` requiring strict numeric equality `dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day`. If invalid (e.g. `'2026-02-30T00:00:00Z'`), fail closed and return `true`. Compute the exact epoch millisecond instant deterministically: `let targetEpoch = Date.UTC(year, month - 1, day, hour, minute, second, ms);` if offset is present, `const sign = offsetHour[0] === '-' ? -1 : 1; const offsetMs = sign * (Math.abs(offHour) * 60 + offMinute) * 60000; targetEpoch -= offsetMs;`. Return `now >= targetEpoch`.
  * Step 5: For all other types, return `true`.
- Track per-user redemptions on `coupon:<CODE>` under `userUses: { [userId]: count }` selectively (only when `c.perUser !== null`), maintaining single-key atomicity without key bloat on unrestricted coupons.
- Defend against prototype pollution and prototype setter bypasses (`__proto__`, `constructor`, `toString`) by reading via `Object.hasOwn`, handling missing `userUses` on legacy records safely, and writing via `Object.defineProperty`.
- Guarantee zero state mutations in KV upon any validation rejection.
- Export `redeemCoupon` alongside existing `getCoupon` and `previewCoupon` without altering existing function signatures.
- Add comprehensive test suites in [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js), pin clock for default parameter verification via `t.mock.timers.enable`, isolate the reusable contract test runner `runKvContract` in `test/kvContract.js` (seeding exclusively via `kv.set`), and execute it against `createKv` in `test/kv.test.js`.

### Explicitly Out of Scope
- Adding an `orderId` parameter or deduplication tracking (per Chief Architect Ruling R1).
- Adding refund, cancellation, or release operations to `src/coupons.js` (per Chief Architect Ruling R1).
- Backfilling historical user redemptions from external order databases prior to deploy.
- Modifying marketing admin tools or existing coupon creation workflows.
- Calculating cart-level discount values during redemption (the caller supplies `cartCents` to `previewCoupon`; `redeemCoupon` validates and consumes usage, returning `{ ok: true, percentOff: c.percentOff }`).
- Modifying wallet or store credit logic in [src/wallet.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js).
- Introducing third-party dependencies or external testing frameworks.

## User Journeys & Jobs-to-be-Done
1. **First-Time Buyer Onboarding**: Customer applies `WELCOME10` (`perUser: 1`) at checkout. When the order is placed, `redeemCoupon` validates that `c.uses < c.maxUses` (or `maxUses === null`), safely treats absent `c.userUses` as `{}` without throwing, checks that user `u1` has 0 prior redemptions, increments `uses` from 1412 to 1413, records `userUses['u1'] = 1` via `Object.defineProperty`, and returns `{ ok: true, percentOff: 10 }`.
2. **Repeat Buyer Restriction**: Customer `u1` attempts to redeem `WELCOME10` on a subsequent order. `redeemCoupon` inspects `c.userUses['u1']` (count 1), observes `count >= c.perUser`, rejects mutation, leaves KV unchanged, and returns `{ ok: false, reason: 'per_user_limit_reached' }`.
3. **Flash Campaign Exhaustion**: Customer attempts to redeem `EXHAUSTED100` (`maxUses: 100, uses: 100, expiresAt: null`). `redeemCoupon` evaluates limits in precedence order, detects global exhaustion, leaves KV unchanged, and returns `{ ok: false, reason: 'max_uses_reached' }`. (Note: for coupons failing multiple checks, such as `SUMMER25` which is both expired and at max uses, expiration is evaluated first, returning `{ ok: false, reason: 'expired' }`).
4. **Corrupt Coupon Data Isolation**: A coupon record contains an invalid percentage (e.g. `percentOff: '10'` or `percentOff: 150`), a missing percentage (`delete coupon.percentOff`), a malformed counter (e.g. `uses: '41'`, `maxUses: 'abc'`), a missing limit field (`delete maxUses`, `delete perUser`), or corrupt `userUses` structure (e.g. `userUses: 'corrupted'`). `redeemCoupon` catches the schema violation before updating, leaves KV untouched, and returns `{ ok: false, reason: 'invalid_coupon' }`.
5. **Anonymous User Restriction**: A guest checkout worker invokes `redeemCoupon` for `WELCOME10` with `userId = null` or `userId = ''`. Because `perUser: 1` is configured, `redeemCoupon` fails closed safely, leaves KV untouched, and returns `{ ok: false, reason: 'user_required' }`.
6. **Concurrency Race Protection**: Two checkout workers process orders simultaneously for user `u2` with a 1-use coupon. Both invoke `redeemCoupon` concurrently. Through `kv.update` queue serialization, exactly one worker receives `{ ok: true, percentOff: ... }` and the competing worker receives `{ ok: false, reason: 'per_user_limit_reached' }`.
7. **Prototype Key Safety**: A user supplied with identifier `__proto__`, `constructor`, or `toString` attempts redemption on `WELCOME10`. `redeemCoupon` isolates property access via `Object.hasOwn`, writes via `Object.defineProperty`, succeeds exactly once, and rejects repeat redemptions without corrupting object prototypes.
8. **Non-Finite Clock & Timestamp Protection**: An upstream worker invokes `previewCoupon` or `redeemCoupon` passing `now = null`, `now = '2026-12-01'`, `now = NaN`, or `now = new Date(NaN)`, or queries a coupon with `expiresAt: NaN` or `expiresAt: Infinity`. `isExpired` detects non-finite numbers, fails closed immediately, leaves KV untouched, and returns `{ ok: false, reason: 'expired' }`.
9. **Unexpired ISO 8601 & Offset Time Boundary**: An order completes using a coupon with `expiresAt: '2026-11-01T15:00:00.000Z'` or with timezone offset `'2026-11-01T14:00:00+02:00'`. `redeemCoupon` parses string components to integers, validates calendar components without string-to-number mismatch, computes exact UTC instants from captured parts, accepts the redemption prior to the boundary, correctly transitions to expired at the boundary, and updates KV state safely.
10. **Caller Clock as Native or Cross-Realm `Date` Instance**: An upstream checkout caller invokes `previewCoupon` or `redeemCoupon` passing a native or cross-realm `Date` object (`now = new Date(NOW)`). `isExpired` normalizes the instance via `.getTime()`, validates finiteness, accurately compares against `c.expiresAt`, and returns `{ ok: true, ... }` for active coupons or `{ ok: false, reason: 'expired' }` for expired coupons, honoring Constitution Invariant #7.

## Success Metrics
- **North Star Metric**: 0% over-redemption error rate among redemptions processed post-deployment, verified deterministically across automated concurrency and limit test gates (FR-05, FR-06, FR-08). External production observability is uninstrumented within this domain module and deferred to upstream checkout order placement telemetry.
- **Guardrail Metric 1**: Operation budget compliance: exactly 1 `kv.update` call and 0 `kv.get`, `kv.set`, or `kv.del` calls per invocation of `redeemCoupon`.
- **Guardrail Metric 2**: 100% automated regression pass rate across all test suites run via `npm test`.
- **Guardrail Metric 3**: The exported signature of `previewCoupon(kv, code, cartCents, now)` is strictly preserved; runtime behavior is corrected for ISO 8601 string timestamps, valid `Z` and `±hh:mm` offsets, invalid calendar dates, non-finite numeric `expiresAt`, non-finite `now` timestamps, and native/cross-realm `Date` caller clocks (bug fix under FR-03 and Constitution Invariants #2, #3, and #7).

## Risks & Mitigations
- **Risk 1: Multi-Key Atomicity Failure**: If per-user usage were tracked in a separate key (e.g. `user_coupon:${userId}:${code}`), updating both coupon and user records would require two network round trips, creating a race condition because `kv.update` is atomic on only one key ([src/kv.js#L17-L20](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17-L20)).
  * *Mitigation*: Co-locate `userUses: { [userId]: number }` directly inside `coupon:<CODE>`. Both global `uses` and per-user counts update within a single atomic `kv.update` call.
- **Risk 2: Key Payload Growth & Serialization Overhead**: As redemptions accumulate, storing `userUses` on the coupon object increases document size, requiring `structuredClone` ([src/kv.js#L25-L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L25-L27)) to clone a larger map on each update.
  * *Mitigation*: Write to `userUses` only when `c.perUser !== null`. For coupons without user limits (e.g. `STAFF20`), `userUses` is never created or mutated. The memory footprint for user-limited coupons is an explicit architectural trade-off accepted to preserve single-key atomicity without distributed locking. *(Follow-up Backlog Item: If future promotional campaigns exceed tens of thousands of unique users on a single coupon, architectural evaluation should consider partitioned user-usage keys or Redis hashes).*
- **Risk 3: Prototype Pollution and Special User IDs**: User IDs such as `__proto__`, `constructor`, or `toString` can bypass property checks or fail to write via naive property setters.
  * *Mitigation*: Enforce `typeof userId === 'string' && userId.trim().length > 0`, query usage exclusively via `Object.hasOwn`, validate that counts are safe integers, and persist counts using `Object.defineProperty(c.userUses, userId, { value, enumerable: true, writable: true, configurable: true })`.
- **Risk 4: Malformed Date Parsing, Timezone Ambiguity, Calendar Rollover & Caller Clocks**: `Date.parse` on invalid strings returns `NaN`. Evaluating `now >= NaN` yields `false`, allowing unparseable timestamps to bypass expiration. Evaluating `nonFinite >= expiresAt` (e.g. `null >= number`) also yields `false`. Furthermore, non-finite numeric `expiresAt` (`NaN`, `Infinity`) fail open on naive comparisons, parsing ISO strings lacking timezone offsets defaults to server local time, and strings with impossible dates (such as February 30) roll over silently to March.
  * *Mitigation*: Helper `isExpired(expiresAt, now)` normalizes same-realm and cross-realm `Date` instances via `.getTime()`, validates `!Number.isFinite(now)` as Step 1, checks `Number.isFinite(expiresAt)` for numeric types, requires explicit ECMA-262 `Z` or `±hh:mm` timezone offsets for ISO strings, converts all captured string components to integers via `parseInt(..., 10)` before numeric comparisons, validates integer ranges, validates UTC calendar rollover via numeric strict equality `dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day`, computes UTC epochs directly from captured components, and fails closed safely: any unparseable string, timezone-less string, impossible calendar date, non-finite number, or non-finite `now` value treats the coupon as expired.
- **Risk 5: Type Confusion on Counter, Percentage & Limit Fields**: Serializing `percentOff`, `uses`, `maxUses`, or `perUser` as strings or objects causes comparison failures that fail open, or causes usage to be consumed while returning an invalid discount.
  * *Mitigation*: Defensive schema validation verifies that `percentOff` is a finite number between 0 and 100, `uses` is a safe non-negative integer or null/undefined, and `maxUses` and `perUser` are strictly null or safe non-negative integers. Any missing limit/percentage field or type mismatch fails closed safely with `invalid_coupon`.
  * *(Follow-up Backlog Item)*: `previewCoupon` historically did not perform schema validation on `percentOff` beyond JavaScript math coercion, and does not check `maxUses` or `perUser`. To keep `previewCoupon` strictly backward compatible with existing cart preview callers while preventing scope creep, schema validation and usage cap enforcement are added to `redeemCoupon`. Extending schema validation (`invalid_coupon`) to `previewCoupon` is tracked as a separate follow-up enhancement to avoid breaking existing cart flows.
- **Risk 6: Caller Retries & Non-Idempotency**: Because `redeemCoupon` does not take an `orderId`, a network retry by the checkout caller could consume two allowances.
  * *Mitigation*: Per Chief Architect Ruling R1, `redeemCoupon` remains strictly four parameters. SRE idempotency applies when an idempotency key is part of the interface; here, deduplication and compensation are explicitly assigned to the checkout caller.
- **Risk 7 (Known Limitation): Historical Redemptions Prior to Deployment**: Existing coupon records (e.g. `WELCOME10` with `uses: 1412`) have no associated `userUses` history in this repository.
  * *Mitigation & Transparency*: Per-user usage counting begins at zero upon deployment for each user. Historical order data is not maintained in checkout KV, so backfilling from this repository is impossible. Marketing and operations must account for this boundary condition during rollout.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 (Chief Architect, Binding)**: `redeemCoupon` MUST stay exactly `(kv, code, userId, now)` with no `orderId`; each successful call consumes one use with no deduplication record, and `src/coupons.js` MUST NOT add a release or refund operation. SRE idempotency applies only when the contract supplies an idempotency key; compliance is the four-parameter export plus a test where a second identical call increments again or returns a limit reason, with retry and compensation left to the caller.
- **Assumption 1 (Co-located Single Source of Truth)**: Per Constitution Invariant #1 ("Single Source of Truth") and #2 ("Guards Wrap Outcomes, Not Entry Points"), tracking `userUses` inside `coupon:<CODE>` is required to preserve single-key atomicity on `kv.update`.
- **Assumption 2 (Error Taxonomy Consistency)**: Rejection reasons follow established codebase conventions ([src/coupons.js#L16-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L16-L17), [src/wallet.js#L14](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/wallet.js#L14)): `'unknown_code'`, `'expired'`, `'invalid_coupon'`, `'max_uses_reached'`, `'user_required'`, and `'per_user_limit_reached'`.
- **Assumption 3 (Success Contract)**: `redeemCoupon` returns `{ ok: true, percentOff: c.percentOff }` on success, providing the caller with the discount percentage without requiring redundant cart math.
- **Assumption 4 (Structural Fix of Date Expiration, Clock Interoperability & Validation)**: Harmonizing date parsing, cross-realm Date instance coercion, and clock validation across `previewCoupon` and `redeemCoupon` via `isExpired` is mandated by Constitution Invariant #2 ("Guards Wrap Outcomes, Not Entry Points"), Invariant #3 ("Structural Solutions Over Symptom Patching"), and Invariant #7 ("Contracts Are Versioned and Backward Compatible").

---

# PRD

## Verified Baseline
- **Repository Commit**: `13bb8fedf198b5d8da39bbbc35feda4c99034dea`.
- **Package Configuration** ([package.json#L1-L6](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json#L1-L6)):
  - Name: `"shop-checkout"`, Version: `"5.3.1"`.
  - Visibility: `"private": true`. No `license` field present.
  - Engines: No `engines` field specified. Verified operational on Node.js v26.10.0.
  - Scripts: `"test": "node --test test/*.test.js"`.
- **Existing Test Suite Baseline**: All 3 tests pass in ~45ms via `npm test`:
  * `✔ previews a discount (1.84ms)` ([test/coupons.test.js#L8-L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L8-L11))
  * `✔ rejects unknown and expired codes (0.43ms)` ([test/coupons.test.js#L13-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L13-L17))
  * `✔ spends credit once even when two checkouts race (1.86ms)` ([test/wallet.test.js#L7-L12](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/wallet.test.js#L7-L12))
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
- **Then** `redeemCoupon.constructor.name === 'AsyncFunction'` and `redeemCoupon.length === 3` (three positional parameters prior to the defaulted `now`). It MUST NOT require or accept an `orderId` or idempotency key (per Chief Architect Ruling R1). Calling `redeemCoupon` with three arguments MUST evaluate `now` defaulting to `Date.now()`.
- **Given** the clock is pinned to `NOW` via `t.mock.timers.enable({ apis: ['Date'], now: NOW })`,
- **When** `redeemCoupon(kv, 'AT_BOUNDARY', 'u1')` is invoked without passing `now` for a coupon with `expiresAt: NOW`,
- **Then** it MUST evaluate `now` using `Date.now()`, return `{ ok: false, reason: 'expired' }`, and perform zero state mutations in KV.
- **Given** the clock is pinned to `NOW` via `t.mock.timers.enable({ apis: ['Date'], now: NOW })`,
- **When** `redeemCoupon(kv, 'UNEXPIRED_CODE', 'u1')` is invoked without passing `now` for a coupon with `expiresAt: NOW + 1`,
- **Then** it MUST evaluate `now` using `Date.now()`, return `{ ok: true, percentOff: 10 }`, and increment KV `uses` from 0 to 1.

### FR-02: Input Normalization and Unknown Code Handling
`redeemCoupon` MUST normalize `code` via `String(code).trim().toUpperCase()` matching `getCoupon` ([src/coupons.js#L10](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js#L10)). If no coupon exists at key `coupon:<NORMALIZED_CODE>` in KV, it MUST return `{ ok: false, reason: 'unknown_code' }` and leave KV state untouched.
- **Given** an existing coupon `coupon:WELCOME10` in KV,
- **When** `redeemCoupon(kv, ' welcome10 ', 'u1', NOW)` is invoked,
- **Then** it MUST normalize the code to `'WELCOME10'`, successfully mutate `coupon:WELCOME10` in KV, and return `{ ok: true, percentOff: 10 }`.
- **Given** a KV store without key `coupon:NONEXISTENT`,
- **When** `redeemCoupon(kv, 'nonexistent', 'u1', NOW)` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'unknown_code' }` and perform zero state mutations in KV.

### FR-03: Expiration Invariant, Robust Date Normalization & Caller Clock Validation
`redeemCoupon` and `previewCoupon` MUST evaluate coupon expiration using helper `isExpired(expiresAt, now)`:
1. **Caller Clock Guard & Normalization**:
   - If `now instanceof Date || Object.prototype.toString.call(now) === '[object Date]'`, set `now = now.getTime()`.
   - If `!Number.isFinite(now)`, return `true`. Fails closed immediately on non-finite or non-numeric timestamps (`null`, `'string'`, `NaN`, `Infinity`, `-Infinity`, objects, and invalid `Date` instances where `getTime()` yields `NaN`), while supporting cross-realm Date instances seamlessly.
2. If `expiresAt == null`, return `false`.
3. If `typeof expiresAt === 'number'`: return `Number.isFinite(expiresAt) ? now >= expiresAt : true;`. (Fails closed to `true` on non-finite numbers such as `NaN`, `+Infinity`, and `-Infinity`).
4. If `typeof expiresAt === 'string'`:
   - Match against an explicit ECMA-262 ISO 8601 pattern requiring a UTC `Z` or `±hh:mm` timezone offset: `/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(?:Z|([+-]\d{2}):(\d{2}))$/`.
   - If it does not match (e.g. timezone-less `'2026-11-01T07:00:00'`, bad formats, or non-colon offsets), fail closed and return `true` (expired).
   - Coerce captured string groups to integers via `parseInt(..., 10)`:
     ```js
     const [_, y, mon, d, h, min, s, frac, offsetHour, offsetMinute] = match;
     const year = parseInt(y, 10);
     const month = parseInt(mon, 10);
     const day = parseInt(d, 10);
     const hour = parseInt(h, 10);
     const minute = parseInt(min, 10);
     const second = parseInt(s, 10);
     const ms = frac ? parseInt(frac, 10) : 0;
     ```
   - Validate numeric ranges: `month >= 1 && month <= 12 && hour <= 23 && minute <= 59 && second <= 59`. If any component is out of bounds, return `true`.
   - Validate UTC calendar date components against month rollover via strict numeric equality:
     ```js
     const dt = new Date(Date.UTC(year, month - 1, day));
     if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
       return true;
     }
     ```
     If invalid (e.g. `'2026-02-30T00:00:00Z'`), fail closed and return `true` (expired).
   - Compute exact UTC instant deterministically from components:
     ```js
     let targetEpoch = Date.UTC(year, month - 1, day, hour, minute, second, ms);
     if (offsetHour !== undefined) {
       const offH = parseInt(offsetHour, 10);
       const offM = parseInt(offsetMinute, 10);
       if (Math.abs(offH) > 23 || offM > 59) return true;
       const sign = offsetHour[0] === '-' ? -1 : 1;
       const offsetMs = sign * (Math.abs(offH) * 60 + offM) * 60000;
       targetEpoch -= offsetMs;
     }
     ```
   - Return `now >= targetEpoch`.
5. For all other data types, return `true`.
If `isExpired` evaluates to `true`, both functions MUST return `{ ok: false, reason: 'expired' }` and leave KV state untouched.
- **Given** coupon `HALLOWEEN15` with `expiresAt: '2026-11-01T07:00:00.000Z'` and `now = Date.UTC(2026, 10, 1, 12)`,
- **When** `previewCoupon(kv, 'HALLOWEEN15', 5000, now)` or `redeemCoupon(kv, 'HALLOWEEN15', 'u1', now)` is invoked,
- **Then** both functions MUST return `{ ok: false, reason: 'expired' }` and perform zero state mutations in KV.
- **Given** coupon `UNEXPIRED_Z` with `expiresAt: '2026-11-01T15:00:00.000Z'` and `now = Date.UTC(2026, 10, 1, 12)`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** `previewCoupon` MUST return `{ ok: true, discountCents: ... }` and `redeemCoupon` MUST succeed with `{ ok: true, percentOff: ... }`, incrementing usage in KV.
- **Given** a coupon with `expiresAt: '2026-11-01T14:00:00+02:00'` (equivalent to UTC 12:00:00),
- **When** tested with `now = Date.UTC(2026, 10, 1, 11, 59, 59, 999)`, it MUST succeed with `ok: true`; when tested with `now = Date.UTC(2026, 10, 1, 12, 0, 0, 0)`, both functions MUST return `{ ok: false, reason: 'expired' }` and leave KV state untouched.
- **Given** coupon `BLACKFRIDAY` with `expiresAt: Date.UTC(2026, 10, 30)` and caller passing a valid Date `now = new Date(NOW)` (or cross-realm Date instance),
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** `previewCoupon` MUST return `{ ok: true, discountCents: 1500 }` and `redeemCoupon` MUST return `{ ok: true, percentOff: 30 }`, incrementing usage in KV.
- **Given** coupon `SUMMER25` with `expiresAt: Date.UTC(2026, 8, 1)` and caller passing a valid Date `now = new Date(NOW)`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** both functions MUST return `{ ok: false, reason: 'expired' }` and perform zero state mutations in KV.
- **Given** coupon `BLACKFRIDAY` with `now = null`, `now = '2026-12-01'`, `now = NaN`, or `now = new Date(NaN)`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** both functions MUST fail closed, return `{ ok: false, reason: 'expired' }`, and perform zero state mutations in KV.
- **Given** a coupon with `expiresAt: NaN`, `expiresAt: Infinity`, or `expiresAt: -Infinity`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** both functions MUST fail closed, return `{ ok: false, reason: 'expired' }`, and perform zero state mutations in KV.
- **Given** a coupon with `expiresAt: '2026-11-01T07:00:00'` (no timezone offset), `expiresAt: '2026-02-30T00:00:00Z'` (impossible calendar date), or `expiresAt: 'not a valid date'`,
- **When** `previewCoupon` or `redeemCoupon` is invoked,
- **Then** both functions MUST fail closed, return `{ ok: false, reason: 'expired' }`, and perform zero state mutations in KV.

### FR-04: Deterministic Precedence of Evaluation
When validating a coupon during redemption, `redeemCoupon` MUST evaluate invariants in this exact order:
1. **Unknown Code**: If coupon record is null, return `{ ok: false, reason: 'unknown_code' }`.
2. **Expired / Caller Clock Validation**: If `isExpired(c.expiresAt, now)`, return `{ ok: false, reason: 'expired' }`. (Evaluates clock normalization and validity guard before inspecting coupon limit fields).
3. **Counter, Limit, and Discount Schema Validation**:
   - Check `c.percentOff`: MUST be a finite number between 0 and 100 inclusive (`typeof c.percentOff === 'number' && Number.isFinite(c.percentOff) && c.percentOff >= 0 && c.percentOff <= 100`). (Missing/`undefined` fails closed).
   - Check `c.uses`: MUST be `null`, `undefined`, or a safe non-negative integer (`Number.isSafeInteger(c.uses) && c.uses >= 0`).
   - Check `c.maxUses`: MUST be strictly `null` or a safe non-negative integer (`Number.isSafeInteger(c.maxUses) && c.maxUses >= 0`). (Missing/`undefined` fails closed).
   - Check `c.perUser`: MUST be strictly `null` or a safe non-negative integer (`Number.isSafeInteger(c.perUser) && c.perUser >= 0`). (Missing/`undefined` fails closed).
   - If any schema check fails, return `{ ok: false, reason: 'invalid_coupon' }`.
4. **Global Limit**: If `c.maxUses !== null` and `(c.uses || 0) >= c.maxUses`, return `{ ok: false, reason: 'max_uses_reached' }`.
5. **User Required**: If `c.perUser !== null` and `(typeof userId !== 'string' || userId.trim().length === 0)`, return `{ ok: false, reason: 'user_required' }`.
6. **Per-User Limit**: If `c.perUser !== null`:
   - Inspect `c.userUses`: if `c.userUses == null`, count is `0`. If `c.userUses` is a non-null, non-array object (`typeof c.userUses === 'object' && !Array.isArray(c.userUses)`), proceed. Otherwise, return `{ ok: false, reason: 'invalid_coupon' }`.
   - Read user count: `Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0`.
   - If count is not a non-negative safe integer (`!Number.isSafeInteger(count) || count < 0`), return `{ ok: false, reason: 'invalid_coupon' }`.
   - If `count >= c.perUser`, return `{ ok: false, reason: 'per_user_limit_reached' }`.
If any invariant check fails, the update callback MUST return `undefined` to abort mutation in KV ([src/kv.js#L27](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L27)).
- **Given** coupon `SUMMER25` ([test/fixtures.js#L9](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L9)) which is both expired (`Date.UTC(2026, 8, 1) < NOW`) and at capacity (`uses: 200, maxUses: 200`),
- **When** `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'expired' }` because expiration evaluation precedes usage limit checks, leaving KV state untouched.
- **Given** a coupon with `perUser: 0`, `maxUses: null`, `uses: 0`, and `userId: null`,
- **When** `redeemCoupon` is invoked,
- **Then** it MUST return `{ ok: false, reason: 'user_required' }` because `user_required` evaluation (Step 5) precedes `per_user_limit_reached` evaluation (Step 6).

### FR-05: Global Usage Limit Enforcement (`maxUses`)
If `c.maxUses !== null` and `(c.uses || 0) >= c.maxUses`, `redeemCoupon` MUST reject redemption with `{ ok: false, reason: 'max_uses_reached' }`, leave KV state completely unchanged, and MUST NOT increment usage counters.
- **Given** an unexpired coupon with `maxUses: 5` and `uses: 5`,
- **When** `redeemCoupon(kv, code, 'u1', NOW)` is called,
- **Then** it MUST return `{ ok: false, reason: 'max_uses_reached' }` and KV `uses` MUST remain 5.

### FR-06: Per-User Limit Enforcement & Legacy Compatibility
If `c.perUser !== null`, `redeemCoupon` MUST validate user authorization and prior redemption counts:
1. `userId` MUST be a non-empty string (`typeof userId === 'string' && userId.trim().length > 0`). If not, it MUST return `{ ok: false, reason: 'user_required' }`.
2. Existing user usage MUST be queried safely:
   - If `c.userUses == null`, count is `0`.
   - If `typeof c.userUses !== 'object' || c.userUses === null || Array.isArray(c.userUses)`, it MUST return `{ ok: false, reason: 'invalid_coupon' }`.
   - Otherwise, `count = Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0`.
3. If the retrieved count is not a non-negative safe integer (`!Number.isSafeInteger(count) || count < 0`), it MUST fail closed with `{ ok: false, reason: 'invalid_coupon' }`.
4. If `count >= c.perUser`, it MUST return `{ ok: false, reason: 'per_user_limit_reached' }`.
- **Given** coupon `WELCOME10` with `perUser: 1` and `uses: 1412` and no `userUses` property,
- **When** user `u1` redeems `WELCOME10` successfully once, and attempts a second redemption,
- **Then** the first redemption MUST succeed with `{ ok: true, percentOff: 10 }`, and the second redemption MUST return `{ ok: false, reason: 'per_user_limit_reached' }` with user count remaining 1.
- **Given** coupon `WELCOME10` with `perUser: 1` and `maxUses: null`,
- **When** redemptions are attempted with `userId` values `'__proto__'`, `'constructor'`, and `'toString'`,
- **Then** each special key MUST succeed exactly once, a second redemption for each key MUST return `{ ok: false, reason: 'per_user_limit_reached' }`, and object prototypes MUST remain unpolluted (`Object.getPrototypeOf(c.userUses) === Object.prototype` and `Object.getOwnPropertyNames(Object.prototype)` remains identical before and after).

### FR-07: Selective State Mutation and Atomic Execution
All validation and mutation MUST execute atomically inside a single `kv.update(`coupon:${normalizedCode}`, fn)` invocation.
If all invariants pass:
1. `c.uses = (c.uses || 0) + 1`.
2. If and only if `c.perUser !== null`:
   - If `c.userUses == null`, initialize `c.userUses = {}`.
   - Else if `typeof c.userUses !== 'object' || Array.isArray(c.userUses)`, abort mutation and return `{ ok: false, reason: 'invalid_coupon' }`.
   - Calculate `nextCount = (Object.hasOwn(c.userUses, userId) ? c.userUses[userId] : 0) + 1`.
   - Write property via `Object.defineProperty(c.userUses, userId, { value: nextCount, enumerable: true, writable: true, configurable: true })` to guarantee own-property creation and immunity against prototype setter traps.
3. If `c.perUser === null`, `c.userUses` MUST NOT be initialized, populated, or modified.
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
- Defense against Prototype Pollution (CWE-1321) and prototype setter traps: `userId` property writes MUST use `Object.defineProperty` and property reads MUST use `Object.hasOwn`. Verified via `Object.getOwnPropertyNames(Object.prototype)` deep equality before and after redemptions.
- Fail-closed design: invalid types, non-finite `now` values, invalid `Date` objects, non-finite numeric `expiresAt` values, unparseable dates, timezone-less ISO strings, impossible calendar dates (such as February 30), corrupt structures, missing limits/percentages, or out-of-range percentage/counter numbers MUST fail closed with `{ ok: false, reason: 'expired' }`, `{ ok: false, reason: 'user_required' }`, or `{ ok: false, reason: 'invalid_coupon' }`.

### NFR-03: Backward Compatibility & Zero-Downtime Data Migration
- Existing coupon records in KV lacking `userUses` property (e.g. `WELCOME10` in [test/fixtures.js#L4](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L4)) MUST be read and mutated additively without throwing `TypeError` and without requiring pre-migration or schema backfilling.
- Callers passing native or cross-realm `Date` objects to `now` MUST continue to be supported seamlessly via `.getTime()`, honoring Constitution Invariant #7.

### NFR-04: Supply Chain & Dependencies (SLSA / NIST SSDF)
- Zero external dependencies added to [package.json](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json). All implementations use standard Node.js primitives and `node:test` / `node:assert/strict`.

### NFR-05: Code Quality & Line Budgets (S-02 §3)
- [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) MUST stay under 250 lines (projected size: ~95 lines).
- `test/kvContract.js` (new file) MUST stay under 250 lines (projected size: ~50 lines).
- `test/kv.test.js` (new file) MUST stay under 250 lines (projected size: ~15 lines).
- [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js) is projected at ~245 lines (trigger limit: 250 lines). If implementation of edge cases causes the file to exceed 250 lines, the team MUST either include the S-02 §3 top-of-file justification or split the file modularly along the natural boundary into `test/couponsRedeem.test.js` and `test/couponsExpiry.test.js`.

### NFR-06: Deterministic Testing & Guard Execution
- Test suites MUST be 100% deterministic: clock injected via `now` argument or pinned via built-in timer mock `t.mock.timers.enable({ apis: ['Date'], now: NOW })`; zero reliance on `setTimeout` or asynchronous sleeps in test logic.
- Date parsing guards MUST behave identically regardless of host server timezone by validating UTC calendar components directly and rejecting timezone-less ISO strings.

## Invariants & Architecture Compliance

### Constitution Compliance
- **1. Single Source of Truth**: Coupon configuration and per-user redemption tallies reside exclusively at `coupon:<CODE>` in KV. No secondary lookup tables, shadow records, or parallel arrays.
- **2. Guards Wrap Outcomes, Not Entry Points**: All limit checks (`maxUses`, `perUser`, expiration, schema counter, limit, and percentage validation, `userId` validation, caller clock validation, and numeric `expiresAt` validation) wrap state mutation directly inside `kv.update`. Invariant failures return `undefined` from the update callback, guaranteeing that KV data persistence fails closed safely.
- **3. Structural Solutions Over Symptom Patching**: Replaced naive date comparison with shared `isExpired(expiresAt, now)` helper across both `previewCoupon` and `redeemCoupon`, systematically eliminating date parsing bugs across numeric timestamps, ISO 8601 strings with valid UTC `Z` and `±hh:mm` timezone offsets, timezone-less strings, impossible calendar dates, non-finite numeric `expiresAt` (`NaN`, `Infinity`), cross-realm `Date` caller clocks, and non-finite caller timestamps (`now = null`, `'string'`, `NaN`). Systematically validated all schema fields (`percentOff`, `uses`, `maxUses`, `perUser`) against type confusion and missing fields.
- **4. Verifiable & Observable Telemetry**: `redeemCoupon` returns explicit `{ ok: true, percentOff }` or `{ ok: false, reason }` reflecting exactly what executed in KV. No simulated metrics or unverified log events.
- **5. Fixed Means Tested**: Automated reproduction tests for ISO date string, impossible calendar date, non-finite numeric `expiresAt`, Date instance coercion, and non-finite `now` expiration bugs failing prior to change and passing after. Concurrency race tests proving single-use enforcement, prototype safety tests proving protection against `__proto__`, `constructor`, and `toString` via prototype key snapshots, and tests proving post-rejection KV immutability.
- **6. Secrets Live in the Secret Store**: N/A: No credentials, tokens, or encryption keys are handled in this checkout coupon domain.
- **7. Contracts Are Versioned & Backward Compatible**: The signature of `previewCoupon` is strictly maintained; callers passing native or cross-realm `Date` objects are fully preserved via `.getTime()`, with behavior corrected for ISO date strings, valid `Z` and `±hh:mm` offsets, calendar rollover, non-finite numeric `expiresAt`, and non-finite clocks. `redeemCoupon` is an additive export.
- **8. Every Change Is Reversible**: Code-only changes in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js); instant rollback via Git commit revert without data loss or KV schema incompatibility.
- **9. Untrusted Content Is Data, Not Instructions**: Inputs `code` and `userId` are treated strictly as untrusted data strings. Input normalization, `Object.hasOwn` property isolation, and `Object.defineProperty` own-property writes prevent code injection, prototype setter bypasses, and prototype pollution.

### Engineering Standards Compliance (per 00-manifest.md)
- **01 Architecture §1 & §2 (Vertical Slice & Public APIs)**: Self-contained feature module in `src/coupons.js`. All external consumers interact strictly through exported functions `getCoupon`, `previewCoupon`, and `redeemCoupon`.
- **01 Architecture §4 (Dependency Direction)**: Feature module depends inward on shared storage abstraction `src/kv.js`; zero lateral imports to other feature modules.
- **02 Coding Practices §1 (SOLID)**: Single Responsibility: pure date/clock validation and limit checking separated from KV update orchestration; contract runner decoupled into `test/kvContract.js`. Open/Closed: new redemption capabilities added via new exported function without altering preview caller contracts.
- **02 Coding Practices §2 (Functional Core, Imperative Shell)**: Invariant evaluation rules (`isExpired`, limit comparisons, counter and discount checks) form the pure functional core; `kv.update` forms the thin imperative shell.
- **02 Coding Practices §3 (File-Size Limits)**: All modified and new files adhere strictly to line budgets.
- **02 Coding Practices §4 (Naming Conventions)**: camelCase function names (`redeemCoupon`, `isExpired`), clear boolean indicators (`ok`), and explicit snake_case rejection reasons (`'per_user_limit_reached'`, `'user_required'`, `'invalid_coupon'`).
- **02 Coding Practices §5 (Error Handling)**: Conforms to `{ ok, reason }` contract without uncaught exception throwing at system boundaries.
- **02 Coding Practices §6 (Testing Expectations)**: Unit tests for functional core and concurrency integration tests for imperative shell co-located in adjacent [test/coupons.test.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js). Reusable KV contract tests isolated in dedicated `test/kvContract.js` and instantiated in `test/kv.test.js`.
- **03 Documentation §1 & §2 (No God Docs & Co-location)**: Co-located, focused documentation adhering to line budgets.

## Standards & Compliance (12-Point Checklist)
- **Point 1: Change Management & Separation of Duties**: SOC 2 CC8.1. Deliberated by Council Lead, reviewed by Chief Engineer, tie-broken by Chief Architect, and approved by Operator. Atomic, reversible Git commit.
- **Point 2: Secure Development**: OWASP Top 10 / ASVS. Mitigation of race conditions (CWE-367) via atomic single-key update. Mitigation of prototype pollution (CWE-1321) and prototype setter traps via `Object.hasOwn` and `Object.defineProperty`. Fail-closed input, schema, caller clock, non-finite numeric `expiresAt`, and integer-parsed calendar date validation.
- **Point 3: Software Supply Chain**: Zero external dependencies added to `package.json`. Hermetic execution on standard Node.js runtime.
- **Point 4: Testing & Release Engineering**: Red-first regression tests for ISO date expiration, valid `Z` and `±hh:mm` offsets, calendar rollover, non-finite numeric `expiresAt`, Date instance coercion (including cross-realm), and non-finite `now` bugs; concurrency race testing via `Promise.all`; dedicated export signature testing with clock mocking (`t.mock.timers.enable`); reusable decoupled contract suite for KV update serialization and mutation abort semantics; deterministic injected clock; state immutability verification on rejections.
- **Point 5: Data Privacy & Governance (GDPR / CCPA / ISO/IEC 27701)**:
  * *Minimization*: Stores only pseudonymous `userId` strings mapped to integer usage tallies. No PII, passwords, or payment credentials stored.
  * *Retention*: User identifiers in `userUses` are retained for the operational lifetime of the coupon record. Deleting the `coupon:<CODE>` record in KV (via `kv.del`) permanently purges all tallies and customer redemption records. Setting `expiresAt` (e.g. to 0 in Immediate Campaign Expiration) halts further redemptions while retaining historical usage tallies and user identifiers for promotional auditing. Erasure of a single customer's identifiers is handled exclusively by the dedicated GDPR/CCPA runbook that rebuilds `userUses` omitting that specific user.
  * *Right to be Forgotten (Erasure)*: Full erasure of an individual customer is supported via an atomic runbook operation on `coupon:<CODE>` that strips the user's key from `userUses` without data corruption.
  * *(Operational Consequence)*: Because usage counts are erased along with the identifier to comply with the Right to be Forgotten, a customer whose data has been erased becomes eligible to redeem the coupon again up to `perUser` times if they place subsequent orders with the same identifier.
- **Point 6: Architecture Decisions & Requirements Quality**: ISO/IEC/IEEE 29148. RFC 2119 keyword compliance. Acceptance criteria expressed in Given/When/Then format.
- **Point 7: Reliability & Operability**: Fails closed safely. Operation budget strictly enforced: exactly 1 atomic KV round trip per redemption. Retries and compensation handled by caller per Ruling R1. Runbook mandates atomic `kv.update` commands.
- **Point 8: Progressive Delivery & Migration Safety**: Additive export; backward-compatible defensive initialization of `userUses` for legacy coupon records. Reversible without database migrations. Documented known limitation for historical redemptions.
- **Point 9: Accessibility & Internationalization**: N/A: No user interface is introduced or changed, so WCAG 2.2, EN 301 549, ARIA, and ICU/CLDR do not apply.
- **Point 10: API & Contract Integrity**: Additive non-breaking export adhering to the established `{ ok, reason }` error taxonomy. Native and cross-realm `Date` instances passed to `now` supported across both preview and redeem.
- **Point 11: Performance & Cost**: Operation budget of 1 `kv.update` call. Omits `userUses` on coupons without `perUser` limits to prevent key bloat and excessive serialization overhead.
- **Point 12: AI/ML Components**: N/A: The change is deterministic coupon accounting with no model, tools, or prompts.

## Test Plan

### Test Matrix in `test/coupons.test.js`
1. `test('previews a discount')`: Existing regression test verifying discount calculation ([test/coupons.test.js#L8-L11](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/coupons.test.js#L8-L11)).
2. `test('rejects unknown, expired, non-finite now, and non-finite numeric expiresAt in preview, including ISO 8601 strings, impossible calendar dates, and malformed dates')`:
   - Calls `previewCoupon(kv, 'NOPE', 5000, NOW)` → asserts `{ ok: false, reason: 'unknown_code' }`.
   - Calls `previewCoupon(kv, 'SUMMER25', 5000, NOW)` → asserts `{ ok: false, reason: 'expired' }` (numeric timestamp).
   - Calls `previewCoupon(kv, 'SUMMER25', 5000, new Date(NOW))` → asserts `{ ok: false, reason: 'expired' }` (Date instance expired).
   - Calls `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` → asserts `{ ok: false, reason: 'expired' }` (ISO 8601 string date bug reproduction).
   - Calls `previewCoupon` with timezone-less string `'2026-11-01T07:00:00'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon` with impossible calendar date `'2026-02-30T00:00:00Z'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon` with malformed `expiresAt: 'invalid-date'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon(kv, 'BLACKFRIDAY', 5000, null)` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon(kv, 'BLACKFRIDAY', 5000, '2026-12-01')` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon(kv, 'BLACKFRIDAY', 5000, NaN)` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `previewCoupon(kv, 'BLACKFRIDAY', 5000, new Date(NaN))` → asserts `{ ok: false, reason: 'expired' }`.
   - Sets up coupons with numeric non-finite `expiresAt: NaN`, `expiresAt: Infinity`, `expiresAt: -Infinity` → asserts `{ ok: false, reason: 'expired' }`.
3. `test('previews unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances at boundaries')`:
   - Calls `previewCoupon(kv, 'BLACKFRIDAY', 5000, new Date(NOW))` → asserts `{ ok: true, discountCents: 1500 }`.
   - Sets up coupon `ISO_Z` with `expiresAt: '2026-11-01T15:00:00.000Z'` and calls `previewCoupon(kv, 'ISO_Z', 5000, NOW)` (where `NOW` is `Date.UTC(2026, 10, 1, 12)`) → asserts `{ ok: true, discountCents: 500 }`.
   - Sets up coupon `ISO_OFFSET` with `expiresAt: '2026-11-01T14:00:00+02:00'` (UTC instant 12:00:00):
     * Calls with `now = Date.UTC(2026, 10, 1, 11, 59, 59, 999)` → asserts `{ ok: true, discountCents: 500 }`.
     * Calls with `now = Date.UTC(2026, 10, 1, 12, 0, 0, 0)` → asserts `{ ok: false, reason: 'expired' }`.
4. `test('adheres to FR-01 module export and signature contract, including default now pinned via mock timers')`:
   - Asserts `redeemCoupon.constructor.name === 'AsyncFunction'`.
   - Asserts `redeemCoupon.length === 3`.
   - Pins clock via `t.mock.timers.enable({ apis: ['Date'], now: NOW })`.
   - Sets up coupon `AT_BOUNDARY` with `expiresAt: NOW, maxUses: null, perUser: null, percentOff: 10, uses: 0`.
   - Calls `redeemCoupon(kv, 'AT_BOUNDARY', 'u1')` without passing `now` → asserts `{ ok: false, reason: 'expired' }` and KV `uses` remains 0.
   - Sets up coupon `UNEXPIRED_CODE` with `expiresAt: NOW + 1, maxUses: null, perUser: null, percentOff: 10, uses: 0`.
   - Calls `redeemCoupon(kv, 'UNEXPIRED_CODE', 'u1')` without passing `now` → asserts `{ ok: true, percentOff: 10 }` and KV `uses` increments from 0 to 1.
5. `test('normalizes coupon code (trimming and uppercase) in redemption and updates correct KV key')`:
   - Calls `redeemCoupon(kv, '  welcome10  ', 'u1', NOW)`.
   - Asserts `{ ok: true, percentOff: 10 }`.
   - Asserts KV coupon at key `coupon:WELCOME10` has `uses: 1413` and `userUses: { u1: 1 }`.
6. `test('rejects unknown coupon code in redemption and does not mutate KV')`:
   - Calls `redeemCoupon(kv, 'DOESNOTEXIST', 'u1', NOW)`.
   - Asserts `{ ok: false, reason: 'unknown_code' }`.
   - Asserts KV contains no key `coupon:DOESNOTEXIST`.
7. `test('redeems unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances, updating KV')`:
   - Calls `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', new Date(NOW))` → asserts `{ ok: true, percentOff: 30 }` and KV `uses: 1`.
   - Sets up coupon `ISO_Z` with `expiresAt: '2026-11-01T15:00:00.000Z'`.
   - Calls `redeemCoupon(kv, 'ISO_Z', 'u1', NOW)` → asserts `{ ok: true, percentOff: 10 }` and asserts KV `uses: 1`.
   - Sets up coupon `ISO_OFFSET` with `expiresAt: '2026-11-01T14:00:00+02:00'`.
   - Calls with `now = Date.UTC(2026, 10, 1, 11, 59, 59, 999)` → asserts `{ ok: true, percentOff: 10 }` and KV `uses: 1`.
   - Calls with `now = Date.UTC(2026, 10, 1, 12, 0, 0, 0)` → asserts `{ ok: false, reason: 'expired' }` and asserts KV state remains unchanged.
8. `test('rejects expired coupon, non-finite now, Date(NaN), and non-finite numeric expiresAt in redemption without mutating KV')`:
   - Calls `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` (numeric timestamp expired) → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'SUMMER25', 'u1', new Date(NOW))` (Date instance expired) → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'HALLOWEEN15', 'u1', NOW)` (ISO string date expired) → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon` with timezone-less string `'2026-11-01T07:00:00'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon` with impossible calendar date `'2026-02-30T00:00:00Z'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon` with malformed `expiresAt: 'bad-date'` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', null)` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', '2026-12-01')` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', NaN)` → asserts `{ ok: false, reason: 'expired' }`.
   - Calls `redeemCoupon(kv, 'BLACKFRIDAY', 'u1', new Date(NaN))` → asserts `{ ok: false, reason: 'expired' }`.
   - Sets up coupons with numeric `expiresAt: NaN`, `expiresAt: Infinity`, `expiresAt: -Infinity` → asserts `{ ok: false, reason: 'expired' }`.
   - Asserts `assert.deepEqual(await kv.get(key), originalRecord)` for each test coupon.
9. `test('redeems coupon successfully and updates usage tallies on legacy records lacking userUses')`:
   - Valid redemption of `WELCOME10` (no initial `userUses` field) by user `u1`.
   - Asserts return `{ ok: true, percentOff: 10 }`.
   - Asserts KV coupon has `uses: 1413` and `userUses: { u1: 1 }`.
10. `test('rejects malformed counters, invalid percentOff, missing fields, and corrupt userUses structures with invalid_coupon without mutating KV')`:
    - Sets up coupon with missing `percentOff` (`delete coupon.percentOff`) → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `percentOff: '10'` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `percentOff: 150` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `percentOff: -5` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with missing `maxUses` (`delete coupon.maxUses`) → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with missing `perUser` (`delete coupon.perUser`) → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `uses: '41'` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `maxUses: 'abc'` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with `perUser: -1` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with corrupt `userUses: 'corrupted'` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with corrupt `userUses: [1, 2, 3]` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Sets up coupon with non-integer count `userUses: { u1: 'x' }` → asserts `{ ok: false, reason: 'invalid_coupon' }`.
    - Asserts KV coupon matches pre-call snapshot via `assert.deepEqual` for every case.
11. `test('enforces check precedence order: unknown -> expired -> invalid_coupon -> max_uses -> user_required -> per_user')`:
    - Calls `redeemCoupon(kv, 'SUMMER25', 'u1', NOW)` (both expired and at `maxUses`) → asserts `{ ok: false, reason: 'expired' }`.
    - Sets up coupon with `expiresAt: 0, maxUses: 'bad'` → asserts `{ ok: false, reason: 'expired' }` (expired precedes counter validation).
    - Sets up unexpired coupon with `uses: 'bad', maxUses: 1` → asserts `{ ok: false, reason: 'invalid_coupon' }` (invalid_coupon precedes max_uses).
    - Sets up unexpired coupon with `maxUses: 1, uses: 1, perUser: 1` and calls with `userId = null` → asserts `{ ok: false, reason: 'max_uses_reached' }` (max_uses precedes user_required).
    - Sets up coupon with `perUser: 0, maxUses: null, uses: 0` and calls with `userId = null` → asserts `{ ok: false, reason: 'user_required' }` (proves user_required precedes per_user_limit_reached).
    - Sets up coupon with `perUser: 1` and calls with `userId = ''` → asserts `{ ok: false, reason: 'user_required' }`.
    - Asserts KV coupon matches pre-call snapshot via `assert.deepEqual` for all rejections.
12. `test('enforces maxUses global limit on unexpired coupon and leaves KV unchanged')`:
    - Sets up unexpired coupon with `maxUses: 5, uses: 5`.
    - Calls `redeemCoupon(kv, code, 'u1', NOW)`.
    - Asserts `{ ok: false, reason: 'max_uses_reached' }`.
    - Asserts KV coupon `uses` remains 5 and matches pre-call state via `assert.deepEqual`.
13. `test('enforces perUser limit and isolates special userId keys (__proto__, constructor, toString) with maxUses null')`:
    - Captures `const protoKeysBefore = Object.getOwnPropertyNames(Object.prototype);`.
    - Sets up coupon with `perUser: 1, maxUses: null, uses: 0`.
    - Calls with `userId = '__proto__'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
    - Calls with `userId = 'constructor'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
    - Calls with `userId = 'toString'`: 1st call succeeds (`ok: true`), 2nd call rejected with `{ ok: false, reason: 'per_user_limit_reached' }`.
    - Asserts `Object.hasOwn((await kv.get(key)).userUses, '__proto__') === true` and value is `1`.
    - Asserts `Object.getPrototypeOf((await kv.get(key)).userUses) === Object.prototype`.
    - Asserts `assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), protoKeysBefore)`, proving zero property mutation on `Object.prototype`.
14. `test('requires valid non-empty string userId when perUser is configured and leaves KV unchanged')`:
    - Calls `redeemCoupon(kv, 'WELCOME10', null, NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
    - Calls `redeemCoupon(kv, 'WELCOME10', '', NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
    - Calls `redeemCoupon(kv, 'WELCOME10', '   ', NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
    - Calls `redeemCoupon(kv, 'WELCOME10', 12345, NOW)` → asserts `{ ok: false, reason: 'user_required' }`.
    - Asserts KV coupon matches pre-call state via `assert.deepEqual`.
15. `test('does not initialize or update userUses when perUser is null')`:
    - Calls `redeemCoupon(kv, 'STAFF20', 'u1', NOW)`.
    - Asserts return `{ ok: true, percentOff: 20 }`.
    - Asserts KV coupon `uses` is 94 and `userUses` remains `undefined`.
16. `test('handles concurrent redemptions racing for global maxUses')`:
    - Setup coupon with `maxUses: 1, uses: 0`.
    - Concurrently run `Promise.all([redeemCoupon(kv, code, 'u1', NOW), redeemCoupon(kv, code, 'u2', NOW)])`.
    - Asserts exactly one result has `ok: true` and one has `ok: false, reason: 'max_uses_reached'`.
    - Asserts coupon `uses` in KV is exactly 1.
17. `test('handles concurrent redemptions racing for perUser limit')`:
    - Setup coupon with `perUser: 1, maxUses: 10, uses: 0`.
    - Concurrently run two redemptions for user `u1`.
    - Asserts exactly one has `ok: true` and one has `ok: false, reason: 'per_user_limit_reached'`.
    - Asserts `userUses['u1']` in KV is exactly 1.
18. `test('adheres to Ruling R1: second identical call consumes second use or trips limit')`:
    - Setup coupon with `maxUses: 5, perUser: 2, uses: 0`.
    - Invokes `redeemCoupon(kv, code, 'u1', NOW)` twice sequentially.
    - Asserts both calls succeed with `ok: true`, `uses` is 2, and `userUses['u1']` is 2.
19. `test('enforces operation budget: exactly one kv.update and zero get/set per redemption')`:
    - Wraps `createKv` in a counting proxy.
    - Invokes `redeemCoupon(kv, 'WELCOME10', 'u1', NOW)`.
    - Asserts `updateCount === 1`, `getCount === 0`, `setCount === 0`, `delCount === 0`.

### Test Matrix in `test/kvContract.js` and `test/kv.test.js`
The reusable contract test runner is exported from `test/kvContract.js` as `runKvContract(name, makeKv)` (importing only `node:test` and `node:assert/strict` with zero local application dependencies), seeding state strictly via `await kv.set(key, ...)`, and executed in `test/kv.test.js` via `runKvContract('in-memory createKv', () => createKv())`:
1. `test(`${name}: kv.update serializes concurrent mutations on a single key`)`:
   - Instantiate `kv = await makeKv()`, seed `{ count: 0 }` via `await kv.set('counter', { count: 0 })`.
   - Execute 25 concurrent `kv.update('counter', c => ({ count: c.count + 1 }))` calls via `Promise.all`.
   - Asserts final KV state is `{ count: 25 }`, proving queue-mutex mutual exclusion.
2. `test(`${name}: returning undefined from update leaves key unchanged and missing key absent`)`:
   - Instantiate `kv = await makeKv()`, seed `{ existing: { val: 1 } }` via `await kv.set('existing', { val: 1 })`.
   - Update with `() => undefined`. Asserts update returns `undefined`, and KV retains `{ val: 1 }`.
   - Updates nonexistent key `'missing'` with `() => undefined`.
   - Asserts update returns `undefined`, and `await kv.get('missing')` remains `null`.
3. `test(`${name}: update resolves to fn return value`)`:
   - Updates key with `() => ({ val: 42 })`.
   - Asserts update resolves directly to `{ val: 42 }`.
4. `test(`${name}: throwing in update rejects but does not jam subsequent updates`)`:
   - Queues an update that throws `new Error('fail')`.
   - Asserts rejection with `/fail/`.
   - Immediately executes subsequent update `c => ({ val: c.val + 1 })`.
   - Asserts subsequent update resolves cleanly and mutates state, proving queue unjammed.

## Traceability Matrix

| Requirement | Description | Verified By Test Case | File |
| :--- | :--- | :--- | :--- |
| **FR-01** | Export signature `redeemCoupon` & default `now` verified via clock mock | `test('adheres to FR-01 module export and signature contract, including default now pinned via mock timers')` | `test/coupons.test.js` |
| **FR-02** | Input normalization (trimming/uppercase) & unknown code handling | `test('normalizes coupon code (trimming and uppercase) in redemption and updates correct KV key')` & `test('rejects unknown coupon code in redemption and does not mutate KV')` | `test/coupons.test.js` |
| **FR-03** | Date normalization, valid `Z` & `±hh:mm` offsets, calendar rollover with parsed integers, non-finite numeric `expiresAt`, Date instance coercion (same and cross-realm) & caller clock guard | `test('rejects unknown, expired, non-finite now, and non-finite numeric expiresAt in preview...')`, `test('previews unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances at boundaries')`, `test('redeems unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances, updating KV')`, & `test('rejects expired coupon, non-finite now, Date(NaN), and non-finite numeric expiresAt in redemption...')` | `test/coupons.test.js` |
| **FR-04** | Check precedence order (including `user_required` before `per_user`) & schema validation | `test('enforces check precedence order...')` & `test('rejects malformed counters, invalid percentOff, missing fields...')` | `test/coupons.test.js` |
| **FR-05** | Global limit enforcement (`maxUses`) | `test('enforces maxUses global limit on unexpired coupon and leaves KV unchanged')` | `test/coupons.test.js` |
| **FR-06** | Per-user limit, legacy compatibility, concrete prototype protection | `test('enforces perUser limit and isolates special userId keys...')` & `test('requires valid non-empty string userId...')` | `test/coupons.test.js` |
| **FR-07** | Selective mutation & `Object.defineProperty` write | `test('does not initialize or update userUses when perUser is null')` & `test('redeems coupon successfully and updates usage tallies on legacy records lacking userUses')` | `test/coupons.test.js` |
| **FR-08** | Concurrency race safety for limits | `test('handles concurrent redemptions racing for global maxUses')` & `test('handles concurrent redemptions racing for perUser limit')` | `test/coupons.test.js` |
| **FR-09** | Ruling R1 non-idempotent sequential consumption | `test('adheres to Ruling R1: second identical call consumes second use or trips limit')` | `test/coupons.test.js` |
| **NFR-01**| Operation budget (1 update, 0 get/set) | `test('enforces operation budget: exactly one kv.update and zero get/set per redemption')` | `test/coupons.test.js` |
| **NFR-02**| Prototype pollution, setter traps & fail-closed security | `test('enforces perUser limit and isolates special userId keys...')` & `test('rejects malformed counters, invalid percentOff, missing fields...')` | `test/coupons.test.js` |
| **NFR-03**| Legacy coupon compatibility & Date object support | `test('redeems coupon successfully and updates usage tallies on legacy records lacking userUses')` & `test('redeems unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances, updating KV')` | `test/coupons.test.js` |
| **NFR-04**| Zero external dependencies | Verified via `package.json` inspection | `package.json` |
| **NFR-05**| File size line budget (<250 lines) | Verified via source line count check | All files |
| **NFR-06**| 100% deterministic testing & clock mock execution | Dedicated contract test and pinned mock timer tests | `test/coupons.test.js` & `test/kvContract.js` |
| **KV-01** | Atomic update serialization contract | `test('in-memory createKv: kv.update serializes concurrent mutations on a single key')` | `test/kvContract.js` / `test/kv.test.js` |
| **KV-02** | Abort on undefined guarantee | `test('in-memory createKv: returning undefined from update leaves key unchanged and missing key absent')` | `test/kvContract.js` / `test/kv.test.js` |
| **KV-03** | Update return resolution guarantee | `test('in-memory createKv: update resolves to fn return value')` | `test/kvContract.js` / `test/kv.test.js` |
| **KV-04** | Queue unjammed after exception | `test('in-memory createKv: throwing in update rejects but does not jam subsequent updates')` | `test/kvContract.js` / `test/kv.test.js` |

## Observability & Operability
- **Structured Return Objects**: Callers receive `{ ok: true, percentOff: number }` on success and `{ ok: false, reason: string }` on rejection. This structured output provides direct observability to the checkout placement caller without introducing unverified metrics or logging libraries into the domain module.
- **Operability & Runbook**:
  * **CRITICAL OPERABILITY RULE**: Manual `kv.get` followed by `kv.set` is strictly prohibited in production operations; concurrent `kv.update` calls running during that window would be overwritten, resulting in lost usage tallies. All operational modifications MUST execute through `kv.update`.
  * **Emergency Campaign Termination**: To immediately halt all redemptions for a promotional code, update `coupon:<CODE>` in KV atomically:
    ```js
    await kv.update('coupon:' + normalizedCode, c => c ? { ...c, maxUses: c.uses ?? 0 } : undefined);
    ```
  * **Immediate Campaign Expiration**: To expire a coupon immediately while retaining historical usage tallies and user records for promotional auditing:
    ```js
    await kv.update('coupon:' + normalizedCode, c => c ? { ...c, expiresAt: 0 } : undefined);
    ```
  * **Permanent Campaign Deletion**: To permanently remove a coupon and purge all associated customer redemption tallies from KV:
    ```js
    await kv.del('coupon:' + normalizedCode);
    ```
  * **Individual Customer Revocation**: To revoke further redemptions for a specific user on a coupon with `perUser` configured, update via `Object.defineProperty`:
    ```js
    await kv.update('coupon:' + normalizedCode, c => {
      if (!c || c.perUser === null) return undefined;
      const u = c.userUses ? { ...c.userUses } : {};
      Object.defineProperty(u, userId, { value: c.perUser, enumerable: true, writable: true, configurable: true });
      return { ...c, userUses: u };
    });
    ```
  * **GDPR/CCPA User Erasure (Right to be Forgotten)**: To erase all recorded redemptions for a specific user from a coupon key without altering other customer counts:
    ```js
    await kv.update('coupon:' + normalizedCode, c => {
      if (!c || !c.userUses || !Object.hasOwn(c.userUses, userId)) return undefined;
      const nextUserUses = {};
      for (const key of Object.keys(c.userUses)) {
        if (key !== userId) {
          Object.defineProperty(nextUserUses, key, {
            value: c.userUses[key],
            enumerable: true,
            writable: true,
            configurable: true
          });
        }
      }
      return { ...c, userUses: nextUserUses };
    });
    ```
    *(Operational Note)*: Erasing a user's usage record resets their counted redemptions to 0, making them eligible to redeem the coupon again up to `perUser` times if they place future orders under that identifier.
  * **Campaign Auditability**: The current usage tally and customer redemption breakdown can be inspected directly by reading key `coupon:<CODE>`.

## Rollout, Flagging & Rollback
- **Deployment Strategy**: Backward-compatible additive deployment.
  1. Deploy updated `src/coupons.js`, `test/kvContract.js`, and `test/` suites to application workers.
  2. The upstream checkout order placement handler begins invoking `redeemCoupon` upon successful order completion.
- **Known Limitation & Customer Communication**:
  * Because historical redemptions prior to this deployment (e.g. `uses: 1412` on `WELCOME10`) have no recorded customer mapping, all customers begin with zero recorded usages post-deployment.
- **Rollback Plan**:
  * If an unforeseen regression occurs, revert the Git commit and redeploy.
  * Because `userUses` was added additively to `coupon:<CODE>` without modifying existing fields (`code`, `percentOff`, `maxUses`, `uses`, `perUser`, `expiresAt`), rolling back code leaves existing coupon records fully readable and functional for `previewCoupon` and `getCoupon`. No database migration or cleanup script is required.

## Dependencies & Supply Chain
- **New Dependencies**: None.
- **License**: N/A (`"private": true` in `package.json`).
- **Vulnerability Status**: Clean. Tested exclusively against standard Node.js libraries.

## Unverified Claims
- **Claim 1 (Production Redis Adapter)**: [src/kv.js#L6-L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L6-L7) asserts: `"Same interface as the Redis-backed one in production: every call is a network round trip, so other requests can run between a get and a set."`
  * *Status*: Open external dependency. No Redis client or adapter exists in this repository.
  * *Verification Gate*: The consumer-driven contract suite `runKvContract(name, makeKv)` decoupled into `test/kvContract.js` MUST be imported and executed against the production Redis adapter in that adapter's repository CI pipeline prior to production release.
- **Claim 2 (Production Redis Lua Script Atomicity)**: [src/kv.js#L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/kv.js#L17) asserts: `"Atomic read-modify-write on one key (a Lua script in production)."`
  * *Status*: Open external dependency.
  * *Verification Gate*: The production Redis Lua script implementation MUST be verified in its owning repository by executing `runKvContract` from `test/kvContract.js` to confirm that it fulfills all four contract guarantees: concurrency serialization, no-mutation on `undefined`, return value resolution, and exception non-blocking.
- **Claim 3 (Caller Retry and Compensation Architecture)**: The task states that `redeemCoupon` is called when an order is placed.
  * *Status*: Open external dependency. The checkout order placement handler and retry/compensation mechanisms reside in upstream services outside this repository.
  * *Verification Gate*: End-to-end integration tests in the upstream checkout service repository verifying that order failures trigger appropriate business compensation and that retried placements respect non-idempotent redemption consumption per Ruling R1.
- **Claim 4 (Admin Tool Date Serialization Format)**: [test/fixtures.js#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/test/fixtures.js#L7) asserts: `// Made in the new admin tool (Oct 2026 on), which saves dates as ISO strings.`
  * *Status*: Open external dependency. The marketing admin tool source code is external to this repository.
  * *Verification Gate*: Tests `test('previews unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances at boundaries')` and `test('redeems unexpired ISO 8601 coupons with Z and ±hh:mm timezone offsets, and Date instances, updating KV')` explicitly verify that `isExpired` handles ISO 8601 strings with valid UTC `Z` and `±hh:mm` timezone offsets, rejects timezone-less strings, parses components to integers to validate calendar rollover, handles millisecond numbers, fails closed on non-finite numeric `expiresAt`, handles native and cross-realm `Date` caller clocks, fails closed on non-finite `now` timestamps, and fails closed on malformed strings defensively.

---

# Executive Summary

### Why This Feature, Why Now
The checkout system currently allows customers to preview coupon discounts, but never consumes or records coupon usage when orders are completed. Consequently, single-use onboarding coupons (e.g. `WELCOME10`) can be reused indefinitely by repeat customers, and capped promotional campaigns risk severe budget overruns because checkout lacks any redemption consumption mechanism. Furthermore, a latent defect in JavaScript timestamp comparison prevents coupons created with ISO 8601 date strings from expiring, timezone-less strings risk non-deterministic expiration gates across differing server timezones, impossible calendar dates silently roll over into future months, non-finite numeric timestamps (`NaN`, `Infinity`) fail open on comparison, and callers passing non-finite or non-numeric timestamps (`null`, strings, `NaN`, invalid `Date` instances) cause unvalidated comparisons to fail open.

### Solution Overview
We introduce `redeemCoupon(kv, code, userId, now = Date.now())` in [src/coupons.js](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/src/coupons.js) to atomically validate and consume coupon usage upon order placement:
1. **Atomic Guarding & Zero-Mutation Invariants**: Wraps validation and state modification inside a single `kv.update` call on `coupon:<CODE>`, preventing Time-of-Check to Time-of-Use (TOCTOU) race conditions under high concurrency and guaranteeing zero KV state mutations on any validation rejection.
2. **Deterministic Precedence**: Enforces a strict validation order (`unknown_code` → `expired` → `invalid_coupon` → `max_uses_reached` → `user_required` → `per_user_limit_reached`), ensuring predictable, reproducible outcomes across edge cases.
3. **Defensive Schema Validation**: Validates `percentOff` (finite number 0–100; absent fails closed), `uses` (safe non-negative integer or null/undefined), and strictly validates `maxUses` and `perUser` (safe non-negative integer or strictly null; absent fields fail closed as `invalid_coupon`).
4. **Selective Usage Tracking & Legacy Compatibility**: Records per-user redemptions co-located on the coupon object (`c.userUses`) strictly when `c.perUser !== null`. Safely treats absent `userUses` on legacy records as `{}` without throwing `TypeError`.
5. **Prototype Pollution & Setter Trap Immunity**: Queries usage tallies via `Object.hasOwn` with safe integer assertions, and persists per-user counts using `Object.defineProperty`, completely blocking prototype setter traps and prototype pollution exploits for special IDs like `'__proto__'`, `'constructor'`, and `'toString'`, verified via prototype key snapshots.
6. **Robust Expiration Normalization, Valid UTC `Z` / Offset Boundaries, Rollover Prevention & Clock Interoperability**: Implements shared helper `isExpired` coercing native and cross-realm `Date` objects via `.getTime()`, validating `!Number.isFinite(now)` as Step 1 to fail closed against invalid caller clocks, validating numeric `expiresAt` against `Number.isFinite`, parsing ISO string components to integers via `parseInt(..., 10)`, eliminating host-dependent timezone discrepancies, preventing calendar rollover (e.g. February 30) via strict numeric equality, computing exact UTC instant numbers directly from captured components, and failing closed safely on malformed or timezone-less dates across both `previewCoupon` and `redeemCoupon`.
7. **Architectural Boundary Adherence & Contract Decoupling**: Follows Chief Architect Ruling R1 by maintaining a clean four-parameter signature without premature deduplication bloat, leaving retry compensation to the checkout caller. Isolates `runKvContract` into `test/kvContract.js` to enable external production Redis adapters to execute contract verification without local file dependencies.

### Operational Impact & Safety
- **Supply Chain Security**: Zero new third-party dependencies added to [package.json](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/fl.ORUW4R/h/projects/app-fe51202b/worktree/package.json); built entirely with Node.js built-in runtime capabilities.
- **Strict Operation Budget**: Enforces an exact budget of 1 `kv.update` call and 0 `kv.get`/`set` round trips per redemption.
- **Safe Operability & Privacy Runbooks**: Runbook mandates atomic `kv.update` operations, explicitly forbids unsafe `kv.get` + `kv.set` sequences, distinguishes between setting `expiresAt: 0` (halting redemptions while preserving tallies for audits) and deleting the key (purging tallies), and provides an atomic GDPR/CCPA erasure command to purge individual customer records from `userUses`.
- **Consumer-Driven KV Contract**: Exports `runKvContract` from `test/kvContract.js` to verify mutex serialization, abort semantics on `undefined`, return value resolution, and exception non-blocking across local and production adapters, seeding state exclusively through the public KV interface.
- **Zero-Downtime Reversibility**: Additive schema extension guarantees instantaneous rollback via Git commit revert with zero database corruption risk.


## Council Lead's Rationale
# Response to Objections

### Item 1: Concern 1 (Chief Architect, REQUIRED — Checklist Point 4 & Point 6)
- **Concern**: The rollover predicate `dt.getUTCFullYear() === y && dt.getUTCDate() === d` strictly compares UTC numbers with regex capture groups, which are strings. Consequently, `2026 === "2026"` and `1 === "01"` evaluate to `false`, causing every well-formed ISO instant (including unexpired `Z` and `+02:00` timestamps) to fail calendar validation and be rejected as expired before `targetEpoch` can be computed.
- **Resolution**: Adopted in full. In Solution & Scope, FR-03, NFR-02, and the Test Plan, regex captured groups (`y`, `mon`, `d`, `h`, `min`, `s`, `frac`, `offsetHour`, `offsetMinute`) are explicitly coerced to integers via `parseInt(..., 10)` before invocation of `Date.UTC` and before running strict equality checks against `dt.getUTCFullYear() === year`, `dt.getUTCMonth() === month - 1`, and `dt.getUTCDate() === day`. Range boundaries (`month >= 1 && month <= 12`, `hour <= 23`, `minute <= 59`, `second <= 59`, `Math.abs(offHour) <= 23`, `offMinute <= 59`) are strictly enforced on the parsed numeric components.

### Item 2: Concern 2 (Chief Architect, REQUIRED — Checklist Point 5: Retention & Deletion vs Expiration)
- **Concern**: The retention policy claimed that expiring a coupon permanently purges `userUses`, but the Immediate Campaign Expiration runbook only sets `expiresAt: 0` on the coupon record, preserving the document and its customer identifiers intact.
- **Resolution**: Adopted in full. Clarified across Solution & Scope, Risks & Mitigations, Standards & Compliance (Point 5), and Observability & Operability that setting `expiresAt: 0` (via the Immediate Campaign Expiration runbook) halts future redemptions while intentionally preserving historical tallies and customer identifiers in `userUses` for promotional auditing. Deleting the `coupon:<CODE>` record via `kv.del` permanently purges the coupon and its entire redemption map. Selective erasure of an individual customer's identifiers without purging the coupon is performed exclusively through the dedicated GDPR/CCPA user erasure runbook, which atomically rebuilds `userUses` omitting that user.

### Item 3: Chief Engineer Note 1 (Cross-Realm `Date` Clock Instances)
- **Observation**: Callers passing a `Date` object instantiated inside a separate `vm` context fail `now instanceof Date` due to prototype realm isolation, whereas current codebase coercion `now >= c.expiresAt` permits it.
- **Resolution**: Adopted. Step 1 of `isExpired` evaluates `(now instanceof Date || Object.prototype.toString.call(now) === '[object Date]')`, extracting `.getTime()` and asserting `Number.isFinite(now)` before expiration checks. This provides complete cross-realm interoperability at zero performance overhead while continuing to fail closed on `new Date(NaN)` and non-date types.

### Item 4: Chief Engineer Note 2 (`test/kv.test.js` and `test/kvContract.js` Link Formatting)
- **Observation**: `test/kv.test.js` and `test/kvContract.js` were referenced with file links as if they existed in the clean baseline worktree, whereas they are new files to be added by the implementation.
- **Resolution**: Adopted. Removed pre-emptive hyperlink formatting on new files (`test/kv.test.js` and `test/kvContract.js`), retaining explicit file links only for existing files in the repository baseline.

### Item 5: Chief Engineer Note 3 (Test File Line Budget S-02 §3)
- **Observation**: With 19 test cases, `test/coupons.test.js` will likely approach or exceed 250 lines.
- **Resolution**: Reaffirmed. NFR-05 and Test Plan explicitly document that if the implemented suite exceeds 250 lines, the team must either include the mandatory S-02 §3 top-of-file justification comment or split the suite along its natural boundary into `test/couponsRedeem.test.js` and `test/couponsExpiry.test.js`.

### Item 6: Chief Architect Ruling R1 Compliance
- **Ruling**: `redeemCoupon` remains strictly four parameters `(kv, code, userId, now = Date.now())` without an `orderId` or deduplication token, and without release/refund functions. Non-idempotent sequential consumption is accepted and verified by test.
- **Resolution**: Fully upheld across all requirements and test specifications (FR-01, FR-09, Test 18).

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

**Checks run against commit `13bb8fe`:**
- **Baseline:** `npm test` passes 3 of 3 on Node v26.10.0. The file sizes the draft gives (21/36/21/17/11/12 lines) match `cat -n`. Every existing-file `file:line` citation in the draft points at the code it describes.
- **Defect 3 reproduces:** `NOW = Date.UTC(2026,10,1,12) = 1793534400000`. At `src/coupons.js:17`, `now >= '2026-11-01T07:00:00.000Z'` is `false`, so HALLOWEEN15 previews as valid today.
- **Architect's v7 Concern 1 is fixed:** I ran the v8 `isExpired` algorithm as written (scratch run, no repository changes). It returns:
  - `'…07:00:00.000Z'` @NOW → `true` (expired)
  - `'…15:00:00.000Z'` @NOW → `false`
  - `'…14:00:00+02:00'` → `false` at 11:59:59.999 and `true` at 12:00
  - `'…07:00:00-05:00'` → `false` at NOW−1
  - timezone-less, `'2026-02-30T00:00:00Z'` and `'x'` → `true`
  - `'2028-02-29T00:00:00Z'` → `false`
- **Prototype keys:** an own `__proto__` key written with `defineProperty` survives `structuredClone` (`src/kv.js:25,27`), object spread and a JSON round trip, and the prototype stays `Object.prototype`. The FR-06 and Test 13 assertions can therefore be met with the in-memory KV.
- **Mock timers:** `t.mock.timers.enable({ apis: ['Date'], now: NOW })` pins `Date.now()`, leaves `setImmediate` in `src/kv.js:3` real (so `kv.update` still resolves), and `Date.UTC` still works. FR-01 can be tested as written.
- **Architect's v7 Concern 2:** retention text and the expiration runbook now agree.

1. **Many acceptance criteria and test fixtures will fail as written, because the draft's own strict schema rejects them (contract verification rule 4: testable as written; 02 Coding Practices §6).**
   - FR-04 step 3 and FR-07 make a missing `percentOff`, `maxUses` or `perUser` return `invalid_coupon`.
   - Several Givens leave out those fields:
     - FR-05: "`maxUses: 5` and `uses: 5`"
     - FR-08: CAP1 "`maxUses: 1` and `uses: 0`"
     - Tests 12, 16, 17 and 18
     - Test 13: `perUser: 1, maxUses: null, uses: 0`, with no `percentOff`
     - Test 11: the `perUser: 0` case
     - Tests 3 and 7: `ISO_Z` / `ISO_OFFSET` give only `expiresAt`, yet expect `discountCents: 500` / `percentOff: 10`
   - Built literally, each of these returns `{ ok: false, reason: 'invalid_coupon' }` instead of the asserted result. For example, FR-08 would produce two `invalid_coupon` results with `uses` staying at 0.
   - The fields that already exist (`test/fixtures.js:4-9`) are always complete, so only the new synthetic coupons are affected.
   - **Required change:** in the Test Plan, define one canonical base record and build every synthetic coupon as `{ ...BASE_COUPON, code, ...overrides }`:
     ```js
     const BASE_COUPON = { percentOff: 10, maxUses: null, uses: 0, perUser: null, expiresAt: null };
     ```
     Each FR Given that names a synthetic coupon should state that it is built from `BASE_COUPON`.

2. **Cross-realm `Date` support is claimed as verified but no test covers it, and the chosen brand check throws instead of failing closed (Constitution #5 Fixed Means Tested; 02 Coding Practices §5).**
   - **Claimed but untested:**
     - FR-03 ("or cross-realm Date instance")
     - NFR-03
     - the Traceability row for FR-03 ("same and cross-realm")
     - Unverified Claim 4's gate
     - no test in Tests 1–19 builds a Date in another realm.
   - **The check can be spoofed:** `Object.prototype.toString.call(now) === '[object Date]'` passes for `{ [Symbol.toStringTag]: 'Date' }`. In my run, `isExpired(null, { [Symbol.toStringTag]: 'Date' })` threw `TypeError: now.getTime is not a function`. Inside the `kv.update` callback, that makes `redeemCoupon` reject its promise instead of returning `{ ok: false, reason: 'expired' }`. This contradicts:
     - FR-03 step 1 ("Fails closed immediately on … non-Date objects")
     - NFR-02
     - the 02 Coding Practices §5 compliance line ("without uncaught exception throwing")
   - A spoof that also supplies a `getTime` is accepted with any clock value it returns.
   - **Required change:**
     - Replace the check with `require('node:util').types.isDate(now) ? Date.prototype.getTime.call(now) : now`. This is a Node built-in, so NFR-04 still holds. I verified it returns `true` for `vm.runInNewContext('new Date()')` and `false` for the spoof.
     - Add test cases to Tests 2, 3, 7 and 8:
       - `now = vm.runInNewContext(\`new Date(${NOW})\`)` → BLACKFRIDAY succeeds
       - `vm.runInNewContext('new Date(NaN)')` → `expired`
       - `{ [Symbol.toStringTag]: 'Date', getTime: () => 0 }` → `expired`, with no rejection and KV unchanged.

**Notes (not objections):**
- `src/kv.js:17` says "a Lua script in production". A Lua script cannot run a JavaScript `fn`, so the production adapter probably uses a different mechanism, such as optimistic retry, that may call `fn` more than once. The draft's capture-in-closure pattern (`src/wallet.js:11-18`) stays correct as long as `outcome` is overwritten on every call. This is worth one line in FR-07: "the update callback must be pure apart from overwriting the captured outcome."
- The draft's `test/kvContract.js` gate is the strongest boundary pin this repository can carry, so I accept it.

**Not checked:**
- The production Redis adapter and its Lua script (not in this repository).
- The upstream checkout caller, its retry and compensation behaviour, and the admin tool's real date format (only the `fixtures.js:7` comment and one sample exist).
- I did not implement the full v8 `redeemCoupon` or the 19-test suite. My execution covered the `isExpired` algorithm, the clone/spread behaviour of `__proto__`, the mock-timer interaction with `src/kv.js`, and the baseline suite.
- The real line count of `test/coupons.test.js` once written; NFR-05's fallback (a top-of-file justification or a split) covers it.
- No linter, typechecker or formatter is configured in `package.json:5`, so none was run.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): The task fixes the signature at redeemCoupon(kv, code, userId, now), which has no order or idempotency key. Our standard says retried writes must be idempotent. As specified, a retried order placement uses the coupon twice, and an order that fails after redemption permanently loses the user's perUser allowance. May the signature take an optional fifth orderId used to deduplicate on the coupon record? Or is non-idempotency accepted for now, with the caller's retry and compensation behaviour out of scope? And is a release/refund operation for cancelled orders in scope?
  RULING: redeemCoupon MUST stay exactly (kv, code, userId, now) with no orderId; each successful call consumes one use with no dedup record, and src/coupons.js MUST NOT add a release or refund operation — the Operator fixed that signature and limited this change to place-order usage limits (Proportionality; do not expand scope). SRE idempotency applies only when the contract supplies an idempotency key; compliance is the four-parameter export plus a test where a second identical call increments again or returns a limit reason, with retry and compensation left to the caller.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | MINOR | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
MINOR means the objection is right but should not block shipping: naming, style, wording, a nice-to-have test. Use STANDS only for a defect that should block: wrong behaviour, a broken caller, a security or data-loss risk, a missing test for a changed behaviour.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.