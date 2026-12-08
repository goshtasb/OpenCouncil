# Response to Objections

### Objection 1: Synthetic Coupon Fixtures and Acceptance Criteria Schema Consistency (Ruling 1)
**Adopted**: The draft's acceptance criteria and test fixtures previously omitted default fields (`percentOff`, `maxUses`, `perUser`, `uses`, `expiresAt`) across several synthetic coupon definitions (FR-05, FR-08, and Tests 3, 7, 11, 12, 13, 16, 17, 18). Under the strict defensive schema validation mandated in FR-04 Step 3, these omitted fields would have caused `redeemCoupon` to reject with `{ ok: false, reason: 'invalid_coupon' }`, contradicting the asserted outcomes.
Per Chief Architect Ruling 1 (STANDS), we have established a canonical base coupon record:
```js
const BASE_COUPON = { percentOff: 10, maxUses: null, uses: 0, perUser: null, expiresAt: null };
```
All synthetic coupon fixtures and acceptance criteria across the PRD and Test Plan are now explicitly defined as overrides on `BASE_COUPON` (e.g. `{ ...BASE_COUPON, code: '...', ... }`). Only tests specifically exercising schema defects (Test 10 and FR-04 Step 3) intentionally omit or malform fields. This guarantees 100% testability as written, strictly aligning the schema invariants with the acceptance criteria per ISO/IEC/IEEE 29148, Constitution Invariant #1, and S-02 §6.

### Objection 2: Cross-Realm Date Verification and Fail-Closed Brand Check (Ruling 2)
**Adopted**: The previous check `Object.prototype.toString.call(now) === '[object Date]'` was vulnerable to spoofing via `{ [Symbol.toStringTag]: 'Date' }`. Invoking `now.getTime()` on such an object throws `TypeError: now.getTime is not a function` inside the `kv.update` callback, causing `redeemCoupon` to reject with an unhandled exception rather than failing closed safely with `{ ok: false, reason: 'expired' }`. This violated Constitution Invariant #2 (fail closed) and S-02 §5 (error handling without uncaught exceptions). Furthermore, cross-realm `Date` instances were claimed but lacked test coverage.
Per Chief Architect Ruling 2 (STANDS), we have replaced the clock check with Node.js built-in `node:util` `types.isDate`:
```js
require('node:util').types.isDate(now) ? Date.prototype.getTime.call(now) : now
```
If `now` is not a genuine `Date` instance (such as a `Symbol.toStringTag` spoof), `types.isDate` returns `false`, bypassing `getTime()` and leaving `now` as-is, where `!Number.isFinite(now)` fails closed safely as `expired` without throwing. We have also augmented Tests 2, 3, 7, and 8 with explicit coverage for cross-realm `Date(NOW)` via `vm.runInNewContext`, cross-realm `Date(NaN)`, and a `Symbol.toStringTag` spoof, verifying zero state mutations in KV.

### Chief Engineer Note: Pure Callback in `kv.update`
**Adopted**: Added explicit wording in FR-07 specifying that the update callback passed to `kv.update` must be pure apart from overwriting the captured outcome variable, ensuring deterministic safety under optimistic retry mechanisms in production adapters.