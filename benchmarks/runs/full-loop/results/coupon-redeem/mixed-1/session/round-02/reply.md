VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

I checked these at commit `13bb8fe`. The baseline `npm test` passes 3 of 3. I confirmed the ISO-date bug in the problem statement by running it: `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }` at `NOW = 1793534400000`.

1. **FR-06 step 2 throws on every legacy coupon. That breaks NFR-03 and the `{ ok, reason }` convention.** (verified)
   - FR-06.2 says to read the count with `Object.hasOwn(c.userUses, userId)`. FR-07.2 only creates `c.userUses` later, during mutation.
   - `WELCOME10` and the other fixtures have no `userUses` field (`test/fixtures.js:4-9`).
   - I ran it: `Object.hasOwn(undefined,'u1')` throws `TypeError: Cannot convert undefined or null to object`.
   - Inside `kv.update` (`src/kv.js:26`), a throw rejects the promise. So a user's first redemption of `WELCOME10` would throw instead of returning `{ ok: true }`. That contradicts User Journey 1, test #3, and `src/wallet.js:3`.
   - **Change:** Add one validated read step before FR-06.2:
     - If `c.userUses == null`, treat it as `{}`.
     - If `c.userUses` is a non-null, non-array plain object, use it.
     - Anything else returns `invalid_coupon` and leaves the record unchanged.
   - Use this same rule in FR-07.2. Today FR-07.2 quietly replaces a corrupt `userUses` (for example a string) with `{}`. That wipes every user's count, which fails open and violates Constitution §2.

2. **The FR-07.2 write does not work for `userId === '__proto__'`, so that user can redeem without limit.** (verified)
   - `c.userUses[userId] = n` with key `'__proto__'` calls the prototype setter. Setting it to a number is silently ignored.
   - I ran it: `o['__proto__']=1` gives `Object.hasOwn(o,'__proto__') === false` and `Object.keys(o)` is `[]`.
   - So every later call reads a count of 0 and succeeds. Test #8 would catch this, but an implementation that follows FR-07 exactly will fail test #8.
   - The Lead's round-1 explanation ("`__proto__` is dropped during `structuredClone`") is not the cause. A property created with `Object.defineProperty(o,'__proto__',{value,enumerable:true,writable:true,configurable:true})` survives `structuredClone`; I checked it returns own `true` and value `1`.
   - **Change:** FR-07.2 must write the count with `Object.defineProperty` using those descriptors, or with an equivalent own-property write. Test #8 should also check that `Object.hasOwn(stored.userUses,'__proto__')` is true and its value is 1.

3. **FR-04 and FR-07 trust `uses`, `maxUses` and `perUser` to be numbers. A string `uses` breaks counting.** (verified)
   - FR-03 validates the type of `expiresAt` because the new admin tool may write other types. The draft applies no such check to the counters.
   - I ran it: `uses: '41'` with `(c.uses || 0) + 1` gives `"411"`.
   - `'abc' >= 500` and `NaN >= 500` are both `false`, so a malformed `uses` or `maxUses` never reaches the cap. That fails open.
   - Constitution §3 calls for fixing the whole type-confusion class, not only the date field.
   - The schema comment (`src/coupons.js:4-6`, "Marketing creates them in the admin tool") is only a claim about what types the admin tool writes. Nothing in this repo enforces it.
   - **Change:** Add a validation step to FR-04, placed after `expired` and before `max_uses_reached`:
     - `uses` must be `null`/`undefined` (treated as 0) or a non-negative safe integer.
     - `maxUses` and `perUser` must each be `null` or a non-negative safe integer.
     - Anything else returns `{ ok: false, reason: 'invalid_coupon' }` with no change to the record.
   - Write `invalid_coupon` and its position into the FR-04 order. Today it appears only in FR-06.3 and Assumption 2, with no defined position.
   - Add a test with `uses: '41'` and one with `maxUses: 'abc'`.

4. **Under FR-03, an ISO string without a timezone expires at a time that depends on the server's timezone.** (verified)
   - `Date.parse` reads `'2026-11-01T07:00:00'` (no `Z` or offset) as local time.
   - In this sandbox (America/Los_Angeles) that gives `1793545200000`. With `Z` it gives `1793516400000`, an 8-hour difference.
   - `Date.parse` also accepts non-ISO formats in ways that depend on the implementation.
   - The expiry check would therefore differ between hosts, which breaks NFR-06's determinism requirement for the guard itself.
   - **Change:** FR-03.3 should accept only strings matching ISO 8601 with a `Z` or `±hh:mm` offset, then parse them. Every other string counts as expired, so it fails closed. Add a test with a timezone-less string.

5. **The test plan and traceability have gaps that let the specified behaviour go unverified.** (verified against the draft text)
   - (a) Test #8 does not give `maxUses` for its coupon. It needs `maxUses: null` or at least 3, or a `max_uses_reached` result could hide the per-user check.
   - (b) No test covers FR-06.3 (`invalid_coupon` for a non-integer count, e.g. `userUses: { u1: 'x' }`). No test covers FR-07's corrupt-`userUses` branch from objection 1.
   - (c) No test checks that the record is unchanged after a rejection. FR-02, FR-04 and FR-05 require "zero state mutations", but tests #4–#7 only check the returned reason. Each rejection test should compare the record against its pre-call state with `deepEqual`, for example using `kv.get`.
   - (d) NFR-02 lists only `expired` and `user_required` as fail-closed reasons. Add `invalid_coupon`.
   - (e) Problem Statement 2 says the system "cannot enforce usage caps against concurrent order traffic". At baseline there is no redemption path at all, so nothing is enforced under any traffic. Restate it that way so the problem statement stays factual.

**Not checked:**
- The production Redis/Lua adapter (`src/kv.js:6-7,17`). It is not in this repo, and the draft correctly lists it as unverified.
- The upstream checkout caller's retry and compensation behaviour, which Ruling R1 places out of scope.
- The admin tool's real serialization of counter fields.
- `.council/references/*`, beyond confirming it is not imported by `src/` or `test/`.
- I did not run or prototype the proposed implementation. The checkout is read-only, so I verified only the individual JavaScript behaviours with `node -e`.
- There is no linter, typechecker or formatter configured in `package.json:5`, so none was run.