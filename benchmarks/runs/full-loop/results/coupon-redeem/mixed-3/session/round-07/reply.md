VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**Verified at `6ab10ff`.** These are things I checked directly:
- `npm test` (`node --test test/*.test.js`) passes 3 of 3, with 0 failing. Two tests are in `test/coupons.test.js` and one is in `test/wallet.test.js:7`.
- **Repro 2 holds.** `previewCoupon(kv,'HALLOWEEN15',5000,NOW)` returns `{ ok: true, discountCents: 750 }`. The check at `src/coupons.js:17` compares a number with an ISO string, and that comparison is always false.
- **Repro 3 holds.** `previewCoupon(kv,'SUMMER25',5000,null)` returns `{ ok: true, discountCents: 1250 }`. Passing `null` skips the default at `src/coupons.js:14`, and `null >= epoch` is false, so expiry is never applied.
- **Repro 1 holds.** `typeof redeemCoupon === 'undefined'` and the module exports only `['getCoupon','previewCoupon']` (`src/coupons.js:21`).
- **`kv.update` behaves as the draft relies on.** It runs one call at a time per key, deep-copies the value with `structuredClone`, writes nothing when the closure returns `undefined`, and resolves to the closure's return value (`src/kv.js:21-32`). That matches the closure and outcome-variable design in FR-006/FR-007 and the pattern at `src/wallet.js:10-18`.
- **`redeemCoupon.length === 3` is correct.** A parameter with a default does not count toward a function's arity.
- **`docs/` does not exist today** (`ls docs` returns "No such file or directory"). So FR-011 really does create `docs/adrs/`, and `ADR-001` is the right first number.
- **The v6 objection is resolved.** Each test now has an explicit Commit column. Commit 1 includes no test that needs `redeemCoupon`, and `test/kvStubs.js` lands in Commit 1, so Commit 1's tests can pass without Commit 2.

1. **The test counts in the pass criteria disagree with the test matrix and with what `npm test` will actually report, so they can't be checked as written.** (Constitution §5 Fixed Means Tested; advisory contract verification rule 4.) The draft says Commit 1 passes "5/5 tests passing: 2 existing + Repro 2 + Repro 3 + preview clock 0-I/O test" and Commit 2 passes "all 30 tests". It says this in Success Metrics, in the Test Plan's Reproduction section, in Rollout, and in the Executive Summary. The actual numbers are different:
   - **`npm test` also runs the wallet test.** The script in `package.json:5` runs `node --test test/*.test.js`, which picks up `test/wallet.test.js`. At baseline that already makes 3 tests, not 2.
   - **Commit 1 rows:** the Automated Test Matrix lists 5 tests in `test/coupons.test.js`:
     - the 2 existing tests
     - Repro 2
     - Repro 3, which is itself the 0-I/O counting test
     - `allows omitted or undefined now in previewCoupon...`

     The prose instead describes the 0-I/O test as a separate test and leaves out the "omitted/undefined" test. With the wallet test, `npm test` will report **6**, not 5.
   - **Commit 2 rows:** the matrix lists **27** new tests. The Lead's response also counts 3 named tests plus a "24-case" matrix, which is 27. That gives 5 + 27 = **32** tests in `test/coupons.test.js`, and **33** under `npm test`, not 30.

   An executor checking "5/5" or "30 pass" would see a mismatch even with a correct implementation. Either a matrix test gets dropped to hit the number, or the stated pass criterion is quietly broken.

   A smaller ambiguity is in the same area. The Constitution §5 compliance text and the Repro 1 protocol say to run Repro 1 red "against unmodified `src/coupons.js` at `6ab10ff`". Elsewhere the draft says to run it "against `src/coupons.js` before applying Commit 2's modification", and at that point the file is in its Commit 1 state, not `6ab10ff`. Both states lack `redeemCoupon`, so Repro 1 fails either way, but the executor needs one defined procedure.

   **Required change:**
   - Replace each count with the numbers the matrix produces:
     - Commit 1: `test/coupons.test.js` has 5 tests and `npm test` reports 6 pass, 0 fail.
     - Commit 2: `test/coupons.test.js` has 32 tests and `npm test` reports 33 pass, 0 fail.
   - Or drop the counts and require "every matrix row for that commit is present and `npm test` reports 0 failing".
   - Make the Commit 1 prose list the same 5 tests as the matrix.
   - State one Repro 1 red-run state. The Commit 1 tree before `src/coupons.js` is edited is the accurate one.

Not checked:
- The production Redis/Lua implementation of `update` behind the claim at `src/kv.js:17`. It cannot be verified from this repository, and the draft correctly lists it under Unverified Claims, protected by the retry-stub test.
- The admin tool behind the ISO-date claim at `test/fixtures.js:7`, which is not in this repository.
- Any upstream order-placement caller, which is needed for the staged rollback's "callers stop calling `redeemCoupon` first" step. It is not in this repository.
- The contents of the three ADRs. The draft only summarises them, so whether each one follows the 03 Documentation §4 template and stays under 150 lines can only be checked once they are written.
- The Node.js version in use (needed for `Object.hasOwn` and `structuredClone`). There is no `engines` field or `.nvmrc`. The local toolchain ran the suite successfully.
- No linter or formatter is configured in `package.json`, so none was run.