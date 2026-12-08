VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 11

Context: I read every file at `4603b42`. `npm test` passes 3 of 3. I reproduced the preview bug: `previewCoupon(kv, 'HALLOWEEN15', 5000, NOW)` returns `{ ok: true, discountCents: 750 }`. Every result marked "verified" below came from running `node` against this checkout.

1. **The epoch constants in FR-5 and Test Plan §2 are wrong, so a correct implementation would fail its own tests.** Verified: `Date.parse('2026-11-01T07:00:00.000Z') === 1793516400000`, and `NOW` (`test/fixtures.js:2`) is `1793534400000`. The draft says the HALLOWEEN15 parse is `1761980400000` and uses `1761998400000` as a finite timestamp. Both are 2025 values, one year early. A correct `expiresAtMs` returns `1793516400000`, so the assertion `expiresAtMs('2026-11-01T07:00:00.000Z') === 1761980400000` fails.
   *Change:* Replace the hardcoded literals with `Date.UTC(2026, 10, 1, 7)` and `NOW`, or with the correct numbers `1793516400000` and `1793534400000`.

2. **The tests import `expiresAtMs`, but the specified exports leave it out.** Test Plan §2 calls `expiresAtMs(...)` directly. S-01 Rule 2.3 compliance says the module exports only `{ getCoupon, previewCoupon, redeemCoupon }`, and today's exports are at `src/coupons.js:21`. As written, the §2 tests cannot import the helper.
   *Change:* Either add `expiresAtMs` to the exports (an additive change under Law 7) and list it in the S-01 section, or drop §2 and test the helper's cases through `previewCoupon` and `redeemCoupon`.

3. **A plain property lookup on `userUses[userId]` finds inherited prototype properties, which breaks per-user accounting.** `userId` is untrusted (Law 9). Verified:
   - `({})['constructor']` is a function, so FR-4 condition 5 returns `invalid_coupon` for a user named `constructor`, `toString` and so on. A legitimate user is refused with a misleading token, which conflicts with Law 4.
   - `({})['__proto__']` is `Object.prototype`, so the same thing happens.
   - The write in FR-9 (`userUses[userId] = …` on a copy) with `userId = '__proto__'` creates no own property. Verified: `Object.hasOwn(n, '__proto__') === false`. If the read uses `hasOwn`, that user's count is never stored, and `perUser` stops working for them.
   
   R2 already says "**own** `userUses[userId]`". FR-4, FR-8 and FR-9 say "present", which is ambiguous. NFR-4 claims the design prevents "property injection", but nothing in the draft delivers that.
   *Change:*
   - FR-4, FR-8 and FR-9 read with `Object.hasOwn(userUses, userId) ? userUses[userId] : 0`.
   - FR-9 writes with a computed key in an object literal: `{ ...userUses, [userId]: n }`. Verified: this creates an own `__proto__` property, and `structuredClone` keeps it (`src/kv.js:27`).
   - Add tests for `userId` values `'constructor'` and `'__proto__'` with `perUser: 1`: the first call succeeds, the second returns `user_limit_reached`.

4. **The race-test assertions fail deterministically as written.** Test Plan §6 says "Asserts sorted results equal `[{ ok: false … }, { ok: true … }]`". Verified: calling `.sort()` on an array of objects without a comparator leaves it unchanged. `kv.update` runs queued calls in order (`src/kv.js:22-23`), so the first call wins and the result is `[{ok:true}, {ok:false}]`. The assertion fails.
   *Change:* Copy the pattern in `test/wallet.test.js:10`: compare `[a.ok, b.ok].sort()` to `[false, true]`, and check the failing call's `reason` separately. Alternatively, sort with an explicit comparator on `ok`.

5. **The draft states R5 differently in two places, and NFR-2 contradicts R1.** "Key Assumptions R5" checks `userUses` and `userUses[userId]` on every coupon. The ruling and FR-4 (conditions 4–5) only check them when `perUser != null`. That is two different statements of one rule, which conflicts with Law 1. NFR-2 says coupons with `perUser: null` "MUST NOT persist `userUses`". R1 only says "do not create or update". A legacy document that has `perUser: null` and an existing `userUses` will keep it through the shallow copy, so NFR-2 is false for those documents.
   *Change:* Make Key Assumptions R5 match the ruling's `perUser != null` condition word for word. Reword NFR-2 to "MUST NOT create or modify `userUses`", and add a test showing an existing `userUses` is carried over unchanged.

6. **The single combined malformed-document test cannot show that each FR-4 branch works.** Test Plan §4 seeds `uses: 1.5`, `maxUses: -1`, `perUser: NaN` and `userUses: {u1:"1"}` all at once. An implementation that only checks `uses` would pass it. The other four checks would have no coverage, so FR-4 is not testable as mapped.
   *Change:* Keep the combined case R5 prescribes. Add one case per condition, each with only that field corrupt:
   - `uses`: `1.5` / `-1` / `'3'`
   - `maxUses`: `-1` / `1.5`
   - `perUser`: `NaN` / `-1`
   - `userUses`: an array / `new Map()`-like / a string
   - `userUses.u1`: `"1"`
   
   Each case asserts `invalid_coupon` and that the document is deep-equal to the seed.

7. **Several requirements have no test or are mapped to the wrong test.**
   - R4's compliance clause says HALLOWEEN15 at NOW must be "expired for both preview **and redeem**". No `redeemCoupon` HALLOWEEN15 test exists; the order test uses SUMMER25.
   - FR-5's unparseable `expiresAt` (`'garbage'`) is only tested on the helper, never through `redeemCoupon`.
   - FR-2 says "without accessing KV", but no test checks that. It needs a spy `kv` whose `get` and `update` throw.
   - FR-3 says "no data in KV may be modified", but no test checks that the key was not created.
   
   *Change:* Add these four tests and update the traceability matrix.

8. **The draft says `now` is validated, but no requirement validates it, and invalid values let expired coupons through.** The Law 9 section says "All arguments (`code`, `userId`, `now`) are … type-checked." No FR does this. Verified: `null >= 1793516400000` is `false`. A caller passing `now = null` or `'2026-11-16'` would bypass the expiry check in both preview and redeem, the same failure that `expiresAtMs` was introduced to fix. Only `undefined` falls back to the default (`src/coupons.js:14`).
   *Change:* Either remove `now` from the Law 9 claim, or specify the handling once the Architect rules (question below).

9. **`percentOff` is never validated, so a corrupt discount still uses up quota.** FR-9 returns `percentOff: c.percentOff` and increments the counters. If a document has `percentOff` of `'30'`, `undefined` or `150`, the call consumes a use and hands the caller an unusable or excessive discount. The same exposure exists in preview's arithmetic at `src/coupons.js:18`. R5's list does not cover this field, so I cannot pick a rule (question below).

10. **FR-1's "exactly four parameters" cannot be checked the obvious way.** Verified: `async function f(kv, code, userId, now = Date.now()) {}` has `f.length === 3`, so a test asserting `length === 4` fails against the specified signature. The test FR-1 is mapped to never checks the signature at all.
    *Change:* State how FR-1 is verified, matching R6's compliance clause: inspect `src/coupons.js` source, plus an exported-function test asserting `typeof redeemCoupon === 'function'` and `redeemCoupon.length === 3`.

11. **Metrics and claims promise verification this repository does not contain.**
    - The North Star is "Post-Deployment … Defect Rate" measured by "automated tests". Pre-release tests cannot measure a post-deployment rate.
    - Unverified Claims 1–2 say production parity "requires running integration tests against the staging Redis instance". This repo has no staging harness, Redis client or Lua script.
    - The production atomicity claim at `src/kv.js:17` ("a Lua script in production") cannot be verified here. All of FR-10 depends on it.
    
    *Change:* Rename the North Star to a pre-release gate ("0 over-allocations in `test/coupons.test.js` race tests"). Present `test/kv-contract.test.js` as the only in-repo pin of the `kv.update` contract. State that the production client must pass that same contract suite before rollout, as an explicit precondition that is not delivered by this change. Delete the "Verified locally" wording on the production claims.

QUESTION FOR ARCHITECT: When `now` passed to `redeemCoupon` or `previewCoupon` is not a finite number (for example `null`, a string or `NaN`), what should happen? Options: fail closed as `{ ok: false, reason: 'expired' }`, return a new token such as `invalid_now`, or throw because it is caller programmer error? At HEAD, `null >= expiresAt` is `false`, so an invalid `now` lets expired coupons through.

QUESTION FOR ARCHITECT: R5 does not cover `percentOff`. Should `redeemCoupon` fail closed with `invalid_coupon` (document unchanged, before `expired`) when `percentOff` is not a finite number in `[0, 100]`? Or is `percentOff` trusted and returned as stored?

Not checked:
- The `.council/` directory contents (config, personas, references), beyond listing it.
- Any production Redis client or Lua script; none exists in this checkout.
- Calling order or checkout services; none exist here.
- Lint and format rules; `package.json` defines no linter and I found no lint config.
- Node version pinning; there is no `engines` field or `.nvmrc`. All probes ran on the local `node`.
- Mutation or property-based testing of the proposed validation; there is no implementation yet.