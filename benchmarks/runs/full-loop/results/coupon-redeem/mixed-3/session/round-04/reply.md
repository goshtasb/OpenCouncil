VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

QUESTION FOR ARCHITECT: When the caller passes a `now` that is not a finite number (for example `null`, `NaN`, or a string), what should `redeemCoupon` and `previewCoupon` do? Today `null` skips the default parameter and `NaN >= x` is false, so expiry is never enforced. R3 decides how `expiresAt` is normalized but says nothing about `now`, and the R1/R7/R8 reason list has no reason for this case. The options are: (a) treat it as expired and return `{ ok: false, reason: 'expired' }`; (b) add a new reason such as `invalid_now`; or (c) throw a `TypeError` as a programmer error, since `src/wallet.js:3` limits `{ ok, reason }` to "expected failures".

**What I verified at `6ab10ff`**
- `npm test` passes 3/3 on Node v26.10.0.
- The HALLOWEEN15 defect reproduces. `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }` (`src/coupons.js:17`, `test/fixtures.js:8`).
- `kv.update` is a single-key queue, and returning `undefined` means no write (`src/kv.js:21-32`).
- `redeemCoupon.length === 3` holds with `now = Date.now()`.
- A computed `['__proto__']` key in an object literal becomes an own property, and `structuredClone` keeps it with the prototype unchanged (checked in node). The NFR-004 mitigation works on this KV.
- The order of rules 1–7 in FR-006 matches R1, R7 and R8.
- The project has no lint, typecheck or format tooling configured (`package.json:5` has only `test`).

1. **Fail-open expiry when `now` is not finite (Constitution §2, Guards Wrap Outcomes; §3, Structural Solutions).**
   - **Verified:** `previewCoupon(kv,'SUMMER25',5000,null)` and `previewCoupon(kv,'SUMMER25',5000,NaN)` both return `{ ok: true, discountCents: 1250 }` for a coupon that expired on 2026-09-01. The default `now = Date.now()` only applies when `now` is `undefined`.
   - FR-003 step 5 (`return now >= expiryTimestamp`) keeps this hole in both functions, so the fix for the NaN defect class is incomplete.
   - **Change required:** add an FR that applies the Architect's ruling inside `isExpired` or the closure. Add tests in FR-003/FR-008 for `now = null`, `NaN` and `'2026-11-01'` against SUMMER25 and BLACKFRIDAY, each followed by a `kv.get` read-back.
   - This objection stays open until the question above is ruled on.

2. **The schema comment will go stale (03 Documentation §6; Constitution §1, Single Source of Truth).**
   - `src/coupons.js:3-7` is the only schema declaration in the repo: `{ code, percentOff, maxUses, uses, perUser, expiresAt }`, with "A null maxUses or perUser means no limit."
   - The draft adds `userUses`, changes what counts as uncapped (R2: non-finite means uncapped), and accepts `expiresAt` as a number or an ISO string. None of its FRs updates this comment.
   - **Change required:**
     - Commit 1 updates the comment to say `expiresAt` is epoch ms or an ISO-8601 string, and that anything else fails closed.
     - Commit 2 adds `userUses: { [trimmedUserId]: integer }` (created on first write, R6) and changes "null means no limit" to "a non-finite value means no limit" (R2).

3. **The ADR compliance claim is false (03 Documentation §4, ADRs).**
   - The PRD says "03 Documentation §1, §4, §5: Co-located ADRs in PRD". §4 says ADRs "live in `/docs/adrs/`", and this checkout has no `docs/` directory (`ls docs` returns "No such file or directory").
   - ADR-001 (counters stored on the coupon document) is exactly the "difficult or expensive to reverse" decision §4 names. Permanently consumed increments (R5) and the `userUses` shape both outlive any revert.
   - **Change required:**
     - Commit 1 adds `docs/adrs/ADR-002-shared-expiry-helper.md`.
     - Commit 2 adds `docs/adrs/ADR-001-coupon-counters-on-document.md` and `docs/adrs/ADR-003-staged-delivery.md`. Use the §4 template and keep each under 150 lines.
     - Change the compliance line to cite the files.

**Minor wording fixes that must land in the next revision (not counted as objections)**
- **(a) Weak assertion in FR-005 step 6.** "`assert.equal('userUses' in after, false)` if absent before, or `after.userUses === undefined`" is an OR, so it would pass an implementation that deletes an existing ledger. R4 requires "leave userUses unchanged". Replace it with `assert.deepEqual(after, { ...before, uses: before.uses + 1 })`, run once with `userUses` absent and once with `userUses: { x: 1 }`.
- **(b) Justification comment for the test file.** The over-250 justification for `test/coupons.test.js` sits in the PRD. S-02 §3 needs it as a one-line comment at the top of the test file itself; say so in the Test Plan.
- **(c) NFR-002 fixture.** The per-user race does not name its coupon. State it, e.g. `maxUses: null` or `maxUses ≥ 20`, `expiresAt: null`, `perUser: 1`, so that exactly 19 calls return `user_limit_reached` and none return `usage_limit_reached`.
- **(d) Problem Statement 3 wording.** It says expired coupons can be "applied indefinitely". This checkout has no apply path; only preview exists. Say "previewed".

**Not checked:**
- `.council/config.yml`, `.council/DELEGATION.md`, `.council/personas/`, `.council/references/`.
- The production Redis/Lua `update` semantics (`src/kv.js:17`). This remains an unverified claim; the PRD's retry-stub gate is the right mitigation.
- The admin tool's date format (`test/fixtures.js:7`, unverified).
- Any order-placement caller of `redeemCoupon`. None exists in this repo, so the staged rollback order cannot be checked here.