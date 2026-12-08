VERDICT: SHIP IT
OPEN OBJECTIONS: 0

I have no open objections. Both Round 9 rulings are adopted in Draft v10. Ruling 1 (`BASE_COUPON`) is used throughout FR-01 to FR-08 and Tests 2 to 18. Ruling 2 is covered by KV contract Tests 3 and 4, which now start with `kv = await makeKv()`, and Test 4 seeds `kv.set('k', { val: 1 })` and expects `{ val: 2 }`. I checked the draft against the code at `13bb8fedf198b5d8da39bbbc35feda4c99034dea`:

**Checklist**

1. **Tests that cover the changed code.** `npm test` gives 3 passing and 0 failing on Node v26.10.0, matching the draft's baseline. The tests are `test/coupons.test.js:8-17` and the wallet race test.
2. **Lint, typecheck, format.** The repo enforces none. `package.json` has only the `test` script, and I found no ESLint or Prettier config in the repo root (`ls` shows only `package.json`, `src`, `test`). So there is nothing extra to run.
3. **The problem reproduces on current code.** With `NOW = Date.UTC(2026,10,1,12)`:
   - `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }`, though the coupon expired at 07:00Z (`src/coupons.js:17`, `test/fixtures.js:8`).
   - `now = null` and `now = '2026-12-01'` on BLACKFRIDAY both return `{ ok: true, discountCents: 1500 }`.

   So FR-03's red-first tests will fail before the fix, as Constitution §5 requires.
4. **The requirements can be tested as written.** I ran a throwaway copy of the FR-03 `isExpired` algorithm under `node --test`, outside the worktree, and deleted it afterwards. Results:
   - HALLOWEEN15 at NOW is expired.
   - `ISO_Z` (15:00Z) is not expired.
   - `'2026-11-01T14:00:00+02:00'` is not expired at NOW−1 and is expired at NOW.
   - `'2026-02-30T00:00:00Z'` is expired.
   - A cross-realm `Date(NOW)` is accepted; a cross-realm `Date(NaN)` and the `Symbol.toStringTag` spoof both fail closed without throwing.
   - After `structuredClone`, as done at `src/kv.js:25,27`, an own `__proto__` key written with `Object.defineProperty` stays an own property, and the prototype is still `Object.prototype`. This is what Test 13 relies on.
   - Under `t.mock.timers.enable({ apis: ['Date'], now: NOW })`, `Date.now()` returns NOW and `Date.UTC` still works.
   - An `async (kv, code, userId, now = Date.now())` has `length === 3` and `constructor.name === 'AsyncFunction'` (FR-01).
   - The KV contract tests match what `src/kv.js:21-32` does: updates are serialized per key, returning `undefined` aborts the write, `update` resolves to what `fn` returned, and the queue keeps working after a throw because of `.catch` at `src/kv.js:30`.
   - NFR-01 can be checked with a counting wrapper. NFR-05 is checked by line count, and if `test/coupons.test.js` grows past 250 lines it falls back to a written justification or a file split.
5. **Safe to land.** The change is code only and additive, with no KV migration. `userUses` is added without changing existing fields, so a git revert is safe. No dependencies are added: `node:util`, `node:vm`, `node:test` and `node:assert` are all built in. No secrets are involved. The draft promises no telemetry beyond the `{ ok, reason }` return values, and that matches Constitution §4.

**Non-blocking notes** (cheap to adopt; I am not raising them as objections):

- **N1.** Test 10 does not say which `userId` to use. `CORRUPT_USER_USES_STR` and `CORRUPT_USER_USES_ARR` need a valid string, or step 5 returns `user_required` first. `CORRUPT_USER_COUNT` (`userUses: { u1: 'x' }`) must be called with `'u1'`. Any other id finds no own key, counts 0, and the redemption succeeds. Suggest stating `userId = 'u1'` for those three cases.
- **N2.** FR-09's Given/When/Then uses the fixture `BLACKFRIDAY` (`perUser: 2`), but Test 18 uses a synthetic `MULTI_USE` coupon. Either works under Ruling R1, but the acceptance text and the test should name the same coupon.

**Unverified claims.** These are still external dependencies, and the draft lists them with verification gates. They cannot be verified from this repository:

- The production Redis adapter matching this interface (`src/kv.js:6-7`) and running as a Lua script (`src/kv.js:17`). The gate is `runKvContract` in that adapter's repo.
- Caller retry and compensation, which Ruling R1 assigns to the caller.
- The admin tool saving dates as ISO strings (`test/fixtures.js:7`). The fail-closed parsing in FR-03 handles this whether or not the claim is true.

None of these leaves a defect inside this repository's code.

Not checked:
- `src/wallet.js` and `test/wallet.test.js`, beyond confirming that the wallet race test passes. Neither file is in scope.
- The production Redis adapter, the upstream checkout handler and the admin tool; they are not in this checkout.
- Whether the projected line counts in NFR-05 are accurate, since nothing has been implemented yet.
- Behaviour on Node versions other than v26.10.0. `package.json` has no `engines` field.