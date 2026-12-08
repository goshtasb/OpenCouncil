VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 10

Baseline check: at commit `abc83b1` I ran `npm test` and all 7 tests pass. The project has no lint or typecheck scripts (`package.json:5`). I checked the rounding numbers with `node -e`. Every finding below is something I saw in this checkout, unless I mark it as unverified.

1. **Where `LATE_FEE_EFFECTIVE_AT` lives creates a circular import, and the draft's dependency claim is wrong (01 Architecture §4; 02 Coding Practices §2).**
   - Ruling R2 puts the constant in `src/jobs/nightly.js`.
   - In Scope item 1 puts the "effective date threshold" check inside `lateFeeLine` in `src/invoices.js`.
   - `nightly.js:2` already imports `../invoices`. If `invoices.js` imported the constant back from `jobs/nightly.js`, the two files would import each other. That contradicts the draft's line "Dependencies flow inward: `nightly.js` -> `invoices.js`. Zero circular dependencies."
   - The draft also never says what `lateFeeLine` returns when the effective date blocks a fee. FR-1 and FR-3 list no `skipReason` for that case.
   - **Change:** define the function as `lateFeeLine(invoice, now, effectiveAt)`. `runNightly` passes `LATE_FEE_EFFECTIVE_AT`, which stays the single exported definition required by R2. The function returns `{ skipReason: 'pre_effective_date' }`. Add a unit test for it in `test/invoices.test.js`.

2. **FR-7 departs from binding Ruling R3, and the test R3 requires is missing.**
   - R3 says "N ≤ the sum of the current late_fee amounts", which means the net of fees and earlier waivers. FR-7 says "sum(existing positive late_fee amounts)". Under FR-7, an invoice with fee 195 and waiver −195 accepts a second `lateFeeWaiverLine(invoice, 195)`. The net late-fee amount becomes −195, which is a credit R3 forbids.
   - R3 also requires a specific test: fee 195 plus waiver −195, `runNightly` run twice, both lines still present, net 0, and `ledgerEntries` posting 4100 for both lines with no throw.
     - No test in the Test Plan does this.
     - The traceability table maps FR-7 to nightly Test 5, which is the R1 tax test.
   - **Change:**
     - Bound N by the net sum of `late_fee` amounts.
     - List the R3 test as its own test in `test/nightly.test.js`.
     - Add unit cases that must throw: a second waiver after a full waiver, N = 0, N = 1.5, N = NaN, and an invoice with no fee.

3. **The rollback flag `ENABLE_LATE_FEES` is never defined (Constitution §8).**
   - Rollback depends on this flag, but no FR says where it is read from or what its default is. The repository has no config or environment mechanism I can find in `src/`, and no test covers flag-off behaviour.
   - The alternative rollback, "or disabling the nightly cron job", would also stop the overdue marking in `nightly.js:9-13`, which is existing behaviour.
   - **Change:** add an FR that names the source (for example, an injected `options.lateFeesEnabled` read from a named environment variable at the entry point) and its default. Add a test that, with the flag off:
     - an eligible invoice gets no `late_fee` line;
     - the invoice is still marked `overdue`;
     - an invoice that already has a `late_fee` line still exports through `monthEndExport`.
   - Remove "disable the cron job" as a rollback option.

4. **The concurrency (version-check) behaviour is contradictory and underspecified (Constitution §2, §4, §7).**
   - **Contradiction:** FR-8's acceptance criterion says `runNightly` "MUST throw `VersionConflictError`". That abandons the rest of the batch, so no fees or overdue marks happen for the remaining invoices, and no telemetry is returned. NFR-6 and the Lead's response instead describe "abort stale saves" and carrying on.
   - **Missing semantics:**
     - Today `save` simply inserts or replaces (`store.js:9`). The draft doesn't say what happens to a record with no `version`; current fixtures (`test/helpers.js:4-8`) have none.
     - It doesn't say what happens on a first insert.
     - It doesn't say whether `save` changes the caller's object. Without that, a second save of the same object would conflict with itself.
     - It doesn't say that the overdue status change and the fee are written in one save.
   - **Interface change:** the version check changes the store's contract for every writer, and the payment writer is not in this repository. The claim at `store.js:3` that production uses "the Postgres one with the same interface" cannot be verified here. That means the guardrail "Concurrent Payment Overwrite Rate 0%" cannot be measured from this code.
   - **Change:**
     - `runNightly` catches `VersionConflictError` for each invoice, counts it in `skipped.versionConflict`, and continues with the next invoice. Any other error still propagates.
     - Specify `version ?? 1` on read. Specify that `save` returns the new version and does not change the caller's object.
     - Require exactly one save per changed invoice.
     - Add tests for: a conflict on one invoice while the others still process; a legacy record with no `version`; and an invoice going from `open` to `overdue` and getting its fee in the same run.
     - Reword the guardrail so it only covers the in-memory store, and keep the Postgres behaviour listed as an unverified pre-release gate.

5. **The FR-10 acceptance example cannot pass, and the counters are not well defined.**
   - Existing code marks every `open` invoice with `daysPastDue > 0` as overdue (`nightly.js:9-12`). In the draft's fixture, the eligible, pre-effective and "non-delinquent" invoices are all past due (the non-delinquent one is under 30 days late), so all three get saved. That makes `changed` 3, not the asserted 1, unless their status is already `overdue`, which the fixture doesn't specify.
   - The draft does not say:
     - what `changed` counts;
     - which counter wins when an invoice matches two skip reasons (for example disputed and pre-effective);
     - where paid or void invoices are counted. There is no `notOpen` counter.
   - **Change:**
     - Define `changed` as the number of invoices saved.
     - Fix the order of checks: not open → invalid timestamp → disputed → already assessed → not due → pre-effective → zero fee.
     - Add `notOpen` and `versionConflict` counters.
     - Require `lateFeesAssessed` plus the sum of all `skipped` counters to equal the number of invoices.
     - Rewrite the example fixture with explicit statuses and the correct expected object.

6. **Invoices with a zero or negative total would get a non-positive "late fee" line that permanently blocks the real fee (Constitution §3).**
   - `invoiceTotal` can be ≤ 0, because discount lines are negative (`test/reminders.test.js:14`).
   - I measured `roundMoney(-5000*0.015) = -75`, `roundMoney(0) = 0` and `roundMoney(10*0.015) = 0`. In each case a `late_fee` line with an amount ≤ 0 gets appended. FR-4 then treats the invoice as already assessed forever.
   - **Change:** skip when the computed fee is < 1 cent, with `skipReason: 'zero_fee'` and a matching counter. Add unit tests for totals of 10, 0 and −5000.

7. **The telemetry is returned but never sent anywhere (Constitution §4).**
   - `runNightly` only returns an object (`nightly.js:15`). The cron entry point mentioned in `README.md:23` is not in this repository, so nothing records the counts.
   - The draft's guardrails depend on "`monthEndExport` exception monitoring" and a "telemetry audit". Neither exists in this checkout.
   - **Change:** pick one:
     - inject a `log` function (default `console.log`) and emit one structured JSON summary line per run, with a test that asserts the emitted line matches the return value; or
     - reword every metric's measurement to "return value asserted in tests", and list production emission as an unverified dependency with a named owner.

8. **The test plan's fixtures don't match the existing test helper.**
   - `test/helpers.js:3` sets `NOW = 2026-03-15`, which is before `LATE_FEE_EFFECTIVE_AT = 2026-11-16`. With that helper, Test 1 ("45 days past due → 195") would be skipped as pre-effective.
   - A fee of 195 also needs a total of 12999. The helper's default line is 450000, which gives a fee of 6750.
   - **Change:** for each test, state its `now` (on or after `LATE_FEE_EFFECTIVE_AT + 30*DAY_MS`) and its line fixtures. Also state that the existing `NOW` stays unchanged, so the current 7 tests remain valid. Add the tests required by objections 2–7 to the Test Plan and the traceability table.

9. **Several non-functional requirements have no measurable test (advisory contract, verification rule 4).**
   - **NFR-1:** cites a "non-gating benchmark suite" that doesn't exist. Replace it with a test asserting `save` call count equals `changed`, using a spy store.
   - **NFR-3:** "heap inspection" has no procedure or threshold. Delete it, or define a test.
   - **NFR-4 and NFR-5:** name no measurement. Tie NFR-4 to the FR-2 and FR-7 input-rejection tests, or drop it.
   - **NFR-7:** says "<100 lines" while the compliance table says "<70". Pick one limit and check it with `wc -l`.

10. **Documentation fixes are missing from scope, and some claims are unsupported (03 Documentation §6).**
    - The comment at `invoices.js:6`, "Line amounts are in dollars", is wrong. `money.js:8` documents amounts as integer cents, and the test at `test/invoices.test.js:16` formats 450000 as $4,500.00. The draft says this but schedules no fix.
    - The Lead's response promises to correct `README.md:13-14`. That fix isn't in scope either, and it should only happen after the pre-deployment epoch check confirms milliseconds.
    - **Change:** add both to In Scope, with the README change conditional on that check.
    - Remove the following:
      - "resolves all 10 Chief Engineer objections";
      - "Confidence 95% … verified against … tests" (no tests exist yet);
      - the reference to "unanimous sign-off".

Not checked:
- The production Postgres adapter, schema, constraints and stored timestamp units. None of these are in this repository.
- The cron entry point and the mailer.
- The payment write path that would call `store.save`.
- The downstream accounting import.
- Behaviour under Node versions other than the locally installed one.
- The `.council/` directory contents.