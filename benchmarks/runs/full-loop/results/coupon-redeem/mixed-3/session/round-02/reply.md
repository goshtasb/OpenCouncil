VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

These findings were checked read-only at `6ab10ff` on Node v26.10.0. `npm test` passes 3/3 in about 39 ms, which matches the draft's baseline. I ran small `node -e` probes to confirm the JavaScript behaviour cited below. Draft v2 fixes all 12 objections from round 1, and the Hallowe'en ISO-date bug in `previewCoupon` still reproduces: `NOW >= '2026-11-01T07:00:00.000Z'` evaluates to `false` (`src/coupons.js:17`, `test/fixtures.js:8`). Seven problems remain.

1. **Coupons without `userUses` throw, which covers every existing coupon (FR-005.3, FR-007.2).** The draft reads the per-user count with `Object.hasOwn(userUses, trimmedUserId)` but never says where `userUses` comes from when the coupon has none. None of the five fixtures has a `userUses` field (`test/fixtures.js:4-9`). My probe shows `Object.hasOwn(undefined, 'x')` throws `TypeError`. If the code follows the draft literally, the R6 test (a coupon with existing uses and no `userUses`) rejects instead of redeeming.
   *Change:* add to FR-005 that `userUses` is `{}` when `c.userUses == null`, and point the R6 legacy test at that line. The case where `userUses` is present but not a plain object (a string, array or number) is not settled by any ruling. Spreading it gives the wrong result: `{..."ab"}` becomes `{0:'a',1:'b'}`, and treating it as `{}` resets every customer's limit, which fails open against Constitution §2. See the question at the end.

2. **The return shape in FR-007.3 breaks R4's requirement to write no `userUses` key.** FR-007.3 says the closure returns `{ ...c, uses: nextUses, userUses: nextUserUses }`. When `perUser` is not finite and `userId` is missing, `nextUserUses` is `c.userUses`, which is `undefined` on legacy documents. My probe shows `structuredClone({a:1, userUses: undefined})` keeps a `userUses` key (`src/kv.js:27`). The stored document then gains a key and fails a strict `deepEqual` read-back.
   *Change:* when there is no usable id, the closure returns `{ ...c, uses: nextUses }` and does not touch `userUses`. The test asserts `deepEqual(after, { ...before, uses: before.uses + 1 })`.

3. **The draft says two different things about what the module exports, and R5's check is not tested.** FR-002 and FR-003 call `couponKey` and `isExpired` internal helpers. The Constitution §7 compliance bullet calls them "additive exports". 01 Architecture Rule 2.3 allows exporting only what other modules use. Separately, R5 requires proof that `src/coupons.js` exports no `releaseCoupon`, and no listed test checks this.
   *Change:* fix the §7 bullet so it names only `redeemCoupon` as a new export. Have the FR-001 test assert `Object.keys(require('../src/coupons')).sort()` deep-equals `['getCoupon','previewCoupon','redeemCoupon']`, and add R5 to the traceability matrix.

4. **FR-003 rule 4 misses non-finite numbers, and the ISO test strings must include a timezone.** Rule 4 says "any other **type**", but `NaN` and `±Infinity` are numbers, so the numbered rules do not cover them. Only the Given example implies they count as expired. R3 says "any other **value**".
   *Change:* reword rule 4 to "any other value, including non-finite numbers (`NaN`, `±Infinity`), is expired". Also, under NFR-003, `Date.parse` reads a date-time string with no offset as local time. Require every ISO string in the tests to end in `Z` or carry an explicit offset, so results don't depend on the machine's timezone.

5. **Four of the "Unverified Claims" have no source anywhere.** These are #2 (callers send clean user IDs), #4 (upstream logs `coupon_redeemed`), #5 (an `ENABLE_COUPON_REDEMPTION` flag) and #6 (refund sagas). `git grep -i -e ENABLE_COUPON -e coupon_redeemed -e saga -e releaseCoupon` outside `.council` finds nothing, and the Operator's task mentions none of them. Listing invented assertions as claims someone made misattributes them and pads the evidence (Constitution §4 spirit; "Claims Are Not Evidence").
   *Change:* delete #2, #4, #5 and #6, or cite the `file:line` or task text each one comes from. Keep #1 (`src/kv.js:17`) and #3 (`test/fixtures.js:7`).

6. **NFR-007 can't be measured, and it hides that the document grows without limit.** "~32 bytes per user" and "<100 KB for 1,000" have no measurement method, and per-entry size depends on how long the id is (`"u1":1,` is 7 bytes). R4 requires recording `userUses[id]` even on uncapped coupons such as `STAFF20` (`test/fixtures.js:5`). So the document grows by one entry per distinct customer, forever, and every `update` reads and writes the whole document.
   *Change:* delete the numbers. Under ADR-001, record O(distinct redeemers) growth as an accepted trade-off. If a size limit is wanted, add a test that measures `JSON.stringify(doc).length` after N redemptions.

7. **The planned test file will likely exceed the size limit, and the retry stub is underspecified.** The plan puts 24 new tests, plus 2 existing ones, read-backs, a counting KV spy, a retry stub and two 20-way races into `test/coupons.test.js`. That is very likely over 250 lines (02 Coding Practices §3, test file limit). FR-007.5 also doesn't say what the retry stub does.
   *Change:* move the counting and retrying KV stubs into `test/kvStubs.js`. Keep `test/coupons.test.js` at 250 lines or fewer, or add the one-line justification at its top. Specify the stub: it calls `fn` twice with separate `structuredClone`s of the same `cur`, keeps only the second result, and the test asserts `uses` increases by exactly 1 and `outcome` matches the committed state.

QUESTION FOR ARCHITECT: When a `coupon:<CODE>` document has a `userUses` that is present but not a plain object (e.g. a string, array, number or boolean), should `redeemCoupon` reject without writing, and with which reason (none of the current reasons fits), or treat it as `{}` and overwrite it on the next write? Treating it as `{}` erases every customer's per-user history for that coupon.

Not checked:
- The production Redis-backed KV client and its atomicity claim (`src/kv.js:17`); this checkout contains no such client.
- The admin tool's actual `expiresAt` format (`test/fixtures.js:7`).
- Order or checkout callers; nothing in this repository calls these functions.
- Linters and formatters: `package.json` defines only `test`, and I found no lint or format configuration.
- How `Date.parse` handles non-ISO strings on runtimes other than Node v26.10.0.
- The `.council/` process files other than the constitution and standards provided.