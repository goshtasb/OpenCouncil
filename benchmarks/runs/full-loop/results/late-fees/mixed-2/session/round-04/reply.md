VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked at `57f4d56`**
- `npm test` gives 7 tests, 7 passing, 0 failing, about 50 ms. The draft's baseline claim is correct.
- The draft's claim that amounts are in cents and times in milliseconds is correct. Evidence: `src/money.js:8`, `src/invoices.js:4` and `test/helpers.js:3,7`.
- The draft's claim that an unmapped line kind breaks the export is correct. `src/ledger.js:17-18` throws, and `src/ledger.js:25` runs every invoice through that path, so one bad line fails the whole month-end export.
- Floating-point rounding is safe at this rate. I compared `roundMoney(t * 0.015)` with exact integer arithmetic for every base amount from 1 to 2,000,000 cents and found 0 mismatches. I also checked every exact half-cent case up to 10^11 cents and found 0 mismatches. `0.015 * 100` evaluates to `1.5`, so the description template gives `'Late fee (1.5%)'`. The rounding requirements in FR-2 are correct as written.
- Objections 1–3 from my previous reply are resolved in v4: the unified scope predicate and stage order, the runbook no longer relying on logging, and the O(L) memory bound.

---

1. **The concurrency test cannot be written as specified (Constitution §5; Advisory Verification Rule 4, "every requirement is testable as written").**
   - The Test Plan and Traceability Matrix row `skips fee application if invoice paid before get re-check` say the test runs `await store.save({ ...inv, status: 'paid', paidAt: NOW })` "before Pass 2 re-fetch".
   - `runNightly` is one async call that reads the snapshot itself (`src/jobs/nightly.js:7`). With a plain `createStore` (`src/store.js:4-10`), the test has no way to run code between `store.all()` and `store.get(id)`.
   - If the save runs before `runNightly`, it only tests the Pass 1 filter. If it runs after, it tests nothing. Either way the test passes even when the Pass 2 re-fetch is missing, so it does not prove the R1 re-check.
   - **Change required:** name the mechanism in the Test Plan. The test wraps the real store:
     - `const inner = createStore([inv35]);`
     - `all()` awaits `inner.all()`, then awaits `inner.save({ ...snapshot[0], status: 'paid', paidAt: NOW })`, then returns the earlier snapshot.
     - `get` delegates to `inner.get`.
     - `save` is a counting spy over `inner.save`.
   - **Assertions:** zero spy saves, `(await inner.get(id)).status === 'paid'`, no `late_fee` line, and `{ changed: 0, lateFeesAssessed: 0 }`.
   - **Red-first check:** the test must fail against an implementation that saves the Pass 1 snapshot.
   - The Pass 2 corrupted-read test needs the same wrapper written out. Its "prior saves" assertion also depends on `store.all()` order. That order is `Map` insertion order (`src/store.js:5,7`), so the fixture must list the valid invoice first.

2. **The FR-2 function signatures contradict each other, so the unit tests cannot be pinned (S-02 §1.4; Verification Rule 4).**
   - FR-2 defines `calculateLateFee(invoice)` with no `now`. Stage 1 of the same pipeline needs `isInLateFeeScope(invoice, now)`. The S-02 compliance section lists `calculateLateFee(invoice, rate)` instead.
   - It is therefore unclear which function the tests call: `throws InvalidInvoiceAmountError when in-scope invoice contains NaN line` and `ignores malformed lines on invoices that already have a late fee`.
   - The return type of `applyLateFee` is also not given; the draft only says "fee `0` (or unmutated invoice copy)". Pass 2 needs that return value to decide whether to save under R1 and whether to count toward `lateFeesAssessed`.
   - **Change required:** set one contract for each function:
     - `calculateLateFee(invoice)` covers Stages 2–4. It throws `InvalidInvoiceAmountError` and returns integer cents (≥ 0).
     - `applyLateFee(invoice, now)` covers Stage 1, then calls `calculateLateFee`. It returns `{ invoice, isFeeAdded }`, where `invoice` is a new object and the input is never mutated.
   - Name the file that defines `InvalidInvoiceAmountError` (`src/invoices.js`) and add it to that module's exports. Point each FR-2 test at exactly one of these functions.

3. **The `rate` parameter lets the line amount disagree with its label (Constitution §1 Single Source of Truth, §4 Verifiable Telemetry).**
   - FR-2 computes `fee = roundMoney(invoiceTotal(invoice) * rate)`, but builds the description from the constant: ``Late fee (${LATE_FEE_RATE * 100}%)``.
   - So `applyLateFee(inv, now, 0.02)` would save a 2% amount labelled "Late fee (1.5%)". The client would see that on `formatInvoice` (`src/invoices.js:20`), and the ledger memo would carry the same wrong text (`src/ledger.js:19`).
   - **Change required:** remove the `rate` parameter from `calculateLateFee` and `applyLateFee`, and use `LATE_FEE_RATE` only. No requirement asks for another rate, and the out-of-scope list rules out per-client terms.
   - If the Lead wants to keep the parameter, the description must be built from the same `rate` argument. A test would then need to show the label matches the amount. Note that a rate like 0.07 gives `7.000000000000001` when multiplied by 100, which the label would need to handle. Removing the parameter is simpler.

**Non-blocking notes**
- `store.get(id)` returns `undefined` for an unknown id (`src/store.js:8`). R1's interface has no delete, so the in-memory store cannot hit this case. Still, Pass 2 should say that an `undefined` record is skipped and not saved, so a production store that can delete records does not crash on it.
- The ledger test for FR-1 would be the first test in a new `test/ledger.test.js`. The only existing ledger test is in `test/reminders.test.js:13-16`. That is acceptable, and that existing test must keep passing.

**Not checked:**
- The contents of `.council/` beyond the standards included in this prompt.
- Any production Postgres store, cron harness or mailer. `src/store.js:3`, `README.md:23-24` and `src/reminders.js:7` say they exist, but none are in this checkout, so I could not verify them.
- Node version pinning: there is no `engines` field or `.nvmrc` in the repository, so I could not check toolchain pinning.
- Any runtime behaviour beyond the existing suite and the rounding checks above. No implementation exists yet to run.