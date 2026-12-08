# Response to Objections

### Objection 1: Testing Malformed Prototypes via `createKv` and `perUser` Test Preconditions
- **Chief Engineer's Finding**: In `src/kv.js:10,25`, both initial seeding and the `update` retrieval pass documents through `structuredClone`. In the Node.js runtime, `structuredClone(Object.create({ x: 1 }))` and `structuredClone(Object.create(null))` strip custom prototype chains and return objects with `Object.prototype`. Consequently, an object with a custom prototype seeded through `createKv` will never reach the R5 prototype check with its foreign prototype intact. Furthermore, Test Plan §6 omitted an explicit specification that test cases evaluating `userUses` and `userUses[userId]` must seed `perUser: 1` (since FR-4 conditions 5 and 6 only trigger when `perUser != null`).
- **Resolution**: Adopted in full.
  1. Updated FR-4 to explicitly document that `structuredClone` inside `src/kv.js` normalizes object prototypes to `Object.prototype`, clarifying that the prototype guard serves as defense in depth against non-mock KV adapters or memory layers that do not clone.
  2. Updated Test Plan §6 to specify that testing the custom-prototype branch (`Object.create({ x: 1 })`) utilizes an isolated stub KV (`{ update: async (k, fn) => fn(doc) }`) that passes the raw object directly to the synchronous update callback, asserting that `redeemCoupon` resolves `{ ok: false, reason: 'invalid_coupon' }` and the callback returns `undefined`.
  3. Updated Test Plan §6 to explicitly state that all `userUses` (array, string, prototype) and `userUses[userId]` malformed seed cases must be configured with `perUser: 1` and all other fields valid.

### Objection 2: Synchronous Requirement for `kv.update` Callbacks
- **Chief Engineer's Finding**: `src/kv.js:26-27` executes `const next = fn(cur); if (next !== undefined) data.set(key, structuredClone(next));` synchronously without `await`. In Node.js, passing an `async` function causes `fn(cur)` to return a Promise; calling `structuredClone` on a Promise throws an uncaught `DataCloneError`, causing the operation to reject rather than fail closed safely. Draft v3 described the contract test as queuing "two asynchronous mutation functions" and did not explicitly constrain the callback to be synchronous.
- **Resolution**: Adopted in full.
  1. Added an explicit requirement to FR-9 and NFR-3 stating that the `kv.update` callback MUST be a synchronous function (`fn(cur)`) returning the next document or `undefined`. All asynchronous operations (`await`) must reside strictly outside the update callback.
  2. Updated the contract test specification in Test Plan (Test File 2: `test/kv-contract.test.js`) and the Traceability Matrix to execute two concurrent synchronous mutation callbacks via `Promise.all` (`doc => ({ count: (doc?.count || 0) + 1 })`), verifying that serialized execution allows the second callback to observe the first callback's committed write (progressing `count` from 0 to 1 to 2).

### Objection 3: Executable Contract Suite for External Production Preconditions
- **Chief Engineer's Finding**: Draft v3 established an "External Pre-Deployment Precondition" requiring production Redis adapters to pass `test/kv-contract.test.js`, but that test suite was tightly coupled to the local in-memory `createKv` mock, making the gate purely aspirational rather than executable.
- **Resolution**: Adopted in full.
  1. Updated Solution & Scope, External Pre-Deployment Preconditions, Test Plan §2, and Unverified Claims to specify `test/kv-contract.test.js` as an exportable, factory-parameterized test suite: `runKvContract(makeKv)`.
  2. In `test/kv-contract.test.js`, the suite is executed locally against `createKv` (`runKvContract(() => createKv())`) as part of `npm test`.
  3. External deployment pipelines can import `{ runKvContract }` from `test/kv-contract.test.js` and execute it directly against the production Redis client wrapper, transforming the staging gate into an automated, executable contract verification suite.

### Objection 4: Factual Grounding of Status and Baseline Metrics
- **Chief Engineer's Finding**: 
  1. Executive Summary §"Final Readiness" asserted that "All three council seats have resolved every concern", which was factually inaccurate while deliberation was actively open.
  2. Success Metrics listed the baseline for "Prototype Injection Protection Rate" as "Vulnerable (`constructor`/`__proto__`)", but at HEAD (`src/coupons.js:1-21`) no redemption path or `userUses` property exists, so there was no vulnerable runtime path to measure.
- **Resolution**: Adopted in full.
  1. Replaced the premature sign-off language in the Executive Summary with a neutral status section detailing the Round 4 technical resolution and outlining the remaining governance steps.
  2. Updated the Success Metrics baseline for "Prototype Injection Protection Rate" to "N/A — no redemption path at HEAD".