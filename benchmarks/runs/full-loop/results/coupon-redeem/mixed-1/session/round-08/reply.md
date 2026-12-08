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