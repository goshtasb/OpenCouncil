VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

**What I verified this round (clean checkout at `e0995f4fb4860bf73899f0804e0aebedbb7d0310`, Node v26.10.0)**
- `npm test`: 4 tests ran and 4 passed in 42.96 ms. That matches the Verified Baseline.
- **Ruling R7-1 is adopted.** Tests 8, 9 and 10 now check `assert.equal(err.cause, fakeTrans.thrown[0])`, and `fakeTransport` gets a `thrown` array. Cause identity holds on the real code path: `src/gateway.js:23-24` passes any non-`ETIMEDOUT` error on unchanged (`throw err`), so the value `fakeTransport` throws is the same object `chargeCustomer` catches.
- **Ruling R7-2 is adopted.** `src/gateway.js:17` is `async charge({ customerId, amountCents, idempotencyKey = randomUUID() }) {`, and the error mapping and return are on lines 19-28. The `#L17` and `#L17-L28` citations are correct.
- The line counts in the file baseline match the checkout: 12, 32, 13, 25, 17, 22 and 19 lines, and `package.json` is v1.4.0 with `"private": true`.

**Objections**

1. **FR-2's read-back check has no test, so an implementation without it passes the whole planned suite.** This breaks Constitution Law 5 (Fixed Means Tested) and the intent of binding Ruling R6-1, which names the discarding setter as a failure mode.
   - **Evidence (verified):** I ran `node -e` in strict mode, the same mode as `src/billing.js:1` (`'use strict'`), and tried `err.idempotencyKey = k` on each kind of error:
     - **The assignment throws `TypeError`** for: a non-writable property, a getter-only property, a Proxy whose `set` trap returns false, and a frozen object. Assigning to the primitive `'boom'` also throws under strict mode.
     - **The assignment does not throw** only for a discarding setter (`{ set() {}, get() { return undefined; } })`). The read-back then returns `undefined`, so this is the only input that reaches the read-back branch.
   - **The gap:** I ran a mutant that skips the read-back (`try { err.idempotencyKey = k; rethrow err } catch { wrap }`). It wraps the read-only and frozen errors correctly, so it passes Tests 8, 9 and 10. On the discarding-setter error it rethrows `err` with the key unset. The caller then loses the key, which is the exact failure R6-1 describes.
   - **The draft overstates its coverage:** the Law 5 section says "Every requirement, branch, and edge case … is backed by an automated regression test", and Checklist 4 says something similar. For this branch that is not true.
   - **Required change:**
     - **(a) Test harness:** add an outcome `'discarding_setter_throw'` to In Scope item 7 / `test/fake-transport.js`. It throws `Object.defineProperty(new Error('ds'), 'idempotencyKey', { set() {}, get() { return undefined; }, configurable: true })` and records it in `thrown`.
     - **(b) New test:** add a Test 10b, `preserves error cause identity and attaches idempotencyKey when transport throws error whose idempotencyKey setter discards writes`. It asserts:
       - the rejection is an `Error` with `message === 'gateway call failed'`
       - `err.code === undefined`
       - `assert.equal(err.cause, fakeTrans.thrown[0])`
       - `err.idempotencyKey === fakeTrans.calls[0].headers['Idempotency-Key']`
       - `fakeTrans.calls.length === 1`
     - **(c) Traceability:** add the test to the FR-2 row of the Traceability Matrix and add a matching Given/When/Then to the FR-2 acceptance criteria.
     - **(d) Wording:** either correct the Law 5 / Checklist 4 wording, or list the getter-only and Proxy cases as covered by the same assignment-throws branch as Test 10. My run shows they take that branch.

     This adds one fixture line and one test of about 10 lines. `test/billing.test.js` stays at or under roughly 245 lines, inside 02 Coding Practices §3.

**Not checked:**
- How the real gateway behaves: the 24-hour dedup, and whether it replays declines or 5xx errors on a reused key. Both stay unverified claims under Ruling R1.
- The checkout handler and dunning job outside this repo (`src/billing.js:5`, `src/renewals.js:6-7`). I have not checked that any caller actually reads `err.idempotencyKey` or `err.cause`.
- The planned implementation and tests. They are not written yet, so the line-count estimates (`billing.test.js` ~235 lines, ADR ~95 lines) are the Lead's projections, not measurements.
- Behaviour under Node versions other than v26.10.0.
- What happens with `options = null` (I expect destructuring to throw `TypeError` before any transport call) and with `sleepFn` or `randomFn` throwing. The draft's rule "any error after a transport call gets the key attached" covers these, but no test is planned and I am not raising them as objections.
- `.council/` contents, apart from the standards and constitution supplied in context.