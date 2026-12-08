VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 7

**Checked against the code at `13bb8fe`:**
- `npm test` passes 3 of 3 (about 45 ms) on Node v26.10.0, matching the draft's baseline.
- Running `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }`. That reproduces Problem Statement #3: `src/coupons.js:17` compares `1793534400000 >= '2026-11-01T07:00:00.000Z'`, which evaluates to `false`.
- After `Object.defineProperty`, an own `__proto__` key survives both `structuredClone` and a JSON round-trip. This confirms the Lead's fix for my earlier Objection 2.
- Prior Objections 1–5 are addressed in the draft text.

---

**1. FR-01 cannot be tested as written: the function's `length` is 3, not 4.**
- **Evidence:** `async function f(a,b,c,now=Date.now()){}` gives `f.length === 3`. JavaScript's `length` counts only the parameters before the first default. Any test that asserts "exactly four arguments" through `.length` will fail.
- **Second gap:** the Traceability Matrix maps FR-01 to the legacy-redeem success test, which never checks the signature. R1 requires "the four-parameter export", so its compliance is currently unverified.
- **Change:**
  - Rewrite FR-01's *Then* clause to say: `redeemCoupon.constructor.name === 'AsyncFunction'`, and `redeemCoupon.length === 3` (three required parameters plus the defaulted `now`).
  - Add a dedicated test. It should cover a call that omits `now`, made deterministic with `expiresAt: 0` (expired) and with `expiresAt: Number.MAX_SAFE_INTEGER` (not expired), so no clock stub is needed.
  - Map FR-01 to that test.

**2. FR-03 lets impossible calendar dates through, but the draft says they fail closed.**
- **Evidence:** `Date.parse('2026-02-30T00:00:00Z')` returns `1772409600000`, which is 2026-03-02. That string matches the FR-03 regex, so `isExpired` silently uses a rolled-over date.
- **Contradiction:** Risk 4 and NFR-02 promise that "malformed date formats … fail closed". Only out-of-range values such as `'2026-13-01T00:00:00Z'` return `NaN` and fail closed.
- **Change:**
  - In FR-03.3, capture the `YYYY-MM-DD` fields and require `new Date(Date.UTC(y, m-1, d)).getUTCDate() === d` and `getUTCMonth() === m-1`. Also require hour ≤ 23, minute ≤ 59 and second ≤ 59. Otherwise return `true` (expired).
  - Add `'2026-02-30T00:00:00Z'` to test cases 2 and 5, expecting `expired`.

**3. FR-04.3 is ambiguous about `undefined` versus `null` for `maxUses` and `perUser`.**
- **Evidence:**
  - FR-04.3 explicitly lets `uses` be "`null`, `undefined`", but says `maxUses` and `perUser` "MUST be `null`".
  - FR-04.4, 04.5 and 04.6, plus FR-07, test with loose `!= null`.
  - So a record with no `maxUses` field could be read either way: as `invalid_coupon` (step 3) or as unlimited (step 4).
  - `src/coupons.js:5-6` documents every field as present, with only `null` meaning "no limit".
- **Change:** state the comparison explicitly. I recommend strict `=== null` for `maxUses` and `perUser`, with absent → `invalid_coupon` (fail closed, Constitution #2). Add a test case to test 6 with the `maxUses` key deleted.

**4. `percentOff` is never validated, yet it is returned on success after a use has been consumed.**
- **Evidence:** FR-07.5 returns `{ ok: true, percentOff: c.percentOff }` after incrementing `uses`. FR-04.3 checks `uses`, `maxUses` and `perUser` against type confusion, but not the one field the success contract returns.
- **Result:** a record with `percentOff: '10'`, `undefined` or `150` permanently uses up the customer's allowance and hands the caller an unusable discount. The draft says it applied Constitution #3 to "the whole class of type-confusion defects" (Lead's response, Obj. 3), and this case falls in that class.
- **Change:** add to FR-04.3: `Number.isFinite(c.percentOff) && c.percentOff >= 0 && c.percentOff <= 100`, otherwise `invalid_coupon`. Add `percentOff: '10'` and `percentOff: 150` cases to test 6 with the usual pre-call snapshot assertion.

**5. Per-user limits do not apply to redemptions made before deploy, and the draft does not say so.**
- **Evidence:** `test/fixtures.js:4` shows `WELCOME10` with `uses: 1412` and no `userUses`. Nothing in this repository says which users made those 1412 redemptions, so after deploy every one of those customers can redeem `perUser: 1` coupons one more time.
- **Overstatement:** Problem Statement #1 and the North Star ("0% over-redemption … `perUser`") imply the exploit is closed. In fact only redemptions made after deploy are counted.
- **North Star is unmeasurable:** it names no measurement source, and the spec ships no telemetry.
- **Change:**
  - Add a "Known Limitation" under Risks and Rollout: per-user counts start from zero at deploy, and no backfill is possible from this repository.
  - Restate the North Star as "zero over-redemptions among redemptions made after deploy, verified by FR-05/06/08 tests". Do not imply production measurement.

**6. The runbook tells operators to make non-atomic edits that can lose data.**
- **Evidence:**
  - "update `coupon:<CODE>` … set `maxUses = uses`" and "set `c.userUses[userId] = c.perUser`" describe a read-then-write.
  - `src/kv.js:6-7` warns that other requests run between a `get` and a `set`. A concurrent `kv.update` redemption in that gap is overwritten, so `uses` and `userUses` drop.
  - Plain assignment for `userId === '__proto__'` is silently ignored; the Lead demonstrated this in the previous round's Objection 2.
- **Change:** the runbook must say to apply every edit through `kv.update`. For example, `kv.update(key, c => ({ ...c, maxUses: c.uses ?? 0 }))`, and use `Object.defineProperty` when writing a `userUses` entry. It should explicitly forbid `kv.get` followed by `kv.set`.

**7. The KV contract test pins only serialization, not the other semantics that the zero-mutation guarantee depends on.**
- **What `redeemCoupon` relies on:**
  - (a) Returning `undefined` means no write, including a missing key staying missing (`src/kv.js:18-19,27`).
  - (b) The update resolves to `fn`'s return value.
  - (c) A throwing `fn` does not jam the queue for later updates (`src/kv.js:30`).
- **Unverifiable here:** "Redis-backed one in production" (`src/kv.js:6`) and "a Lua script in production" (`src/kv.js:17`) cannot be checked from this repository. The draft's "Verification Gate" in an external CI is unverifiable too.
- **Change:**
  - Extend `test/kv.test.js` with (a), (b) and (c).
  - Write it as `runKvContract(name, makeKv)`, invoked here with `createKv`, so the production adapter's repository can run the same consumer-driven contract.
  - Reword Claims 1–2 to say the production adapter is an open external dependency. They should not read as gated by a check this repository performs.

---

**Not checked:**
- **Production code outside this repository:** the Redis adapter and Lua script, the upstream checkout order-placement caller and its retry/compensation behaviour, and the marketing admin tool's real date format. None of these are in this checkout.
- **Lint and static analysis:** none are configured. `git ls-files` shows no linter or formatter config, and `package.json:5` defines only `test`.
- **Payload growth:** I did not benchmark how `userUses` growth on high-volume `perUser` coupons affects `structuredClone` or Redis serialization cost. Risk 2 accepts it, and no latency requirement is stated.
- **`.council/` files:** I did not review any `.council/` files beyond the standards and contracts supplied in the prompt.