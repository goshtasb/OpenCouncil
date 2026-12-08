VERDICT: RETHINK
OPEN OBJECTIONS: 9

**What I verified at `ec5e99f`:** `npm test` passes all 7 tests. The draft's FR-2 rounding examples are correct: I compared `roundMoney(t*0.015)` against `roundMoney(t*15/1000)` for every t from 1 to 2,000,000 and found no difference. The two FR-6 strings match what `padEnd(32)` and `formatMoney` actually produce. Plan mode was on, so I edited nothing except a short note in the plan file.

1. **The timestamp unit conflicts, and if production uses seconds, every open invoice gets charged on the first run.** `README.md:13-14` says `dueDate` is a "Unix timestamp (seconds)". But `src/invoices.js:4` defines `DAY_MS` in milliseconds, `src/invoices.js:15-16` compares against `Date.now()` (milliseconds), and `test/helpers.js:3,6` uses milliseconds. I ran `daysPastDue({dueDate:1769817600}, Date.UTC(2026,2,15))` with the README's own example value and got **20506** days past due. So if the Postgres store holds seconds as the README says, every open, non-disputed invoice passes the `>= 30` check on the first run. The Postgres claim at `src/store.js:3` cannot be checked from this repository. The draft lists four unverified claims but leaves this one out.
   *Change:* add this claim to the Unverified Claims table. Make one module the single owner of the unit (a constant plus a check), and have the core function refuse (fail closed) any `dueDate` that cannot be a millisecond timestamp, for example `dueDate < 1e11`. Add a test that a seconds-valued `dueDate` gets no fee (Constitution §2, §1).

2. **The rollback plan is unsafe and contradicts the draft's own NFR-4.** The plan's first step is to revert the deployment commit, which removes `late_fee` from `KIND_ACCOUNTS`. Any invoice that already has a `late_fee` line then makes `ledgerEntries` throw (`src/ledger.js:17-18`), and `monthEndExport` fails as a whole (`src/ledger.js:23-25`, "One bad invoice fails the whole export"). Step 2 deletes fee lines, which breaks NFR-4 ("no deletion or destructive edits") and leaves the accounting system out of step with any fees already posted to account 4100.
   *Change:* follow expand-contract (Constitution §8).
   - Land the `KIND_ACCOUNTS.late_fee = '4100'` mapping in its own commit, first, and never revert it.
   - Gate the fee assessment behind a kill switch that is read through the injected config or store. Name its default.
   - Reverse a fee with a compensating line (for example a negative `late_fee`, or a `late_fee_waiver` mapped to 4100) instead of deleting it.
   - Give the rollback a test.

3. **The idempotency rests on a check-then-write over a store that replaces whole records.** `store.all()` hands out clones (`src/store.js:7`) and `save` overwrites the entire record (`src/store.js:9`). The README says ops re-run the job by hand (`README.md:23-24`), so two runs can overlap, and a payment can land between the read and the write. In that case the job saves the stale copy: it clears `paidAt`, charges a fee on an invoice that was paid, and the payment is silently lost. The draft's idempotency guarantee (Journey 2, FR-4, NFR-3) only covers runs one after another. Nothing in the repo shows how Postgres behaves here (`src/store.js:3`, unverified).
   *Change:* specify a conditional write (version or compare-and-set), or re-read with `get` and re-check eligibility just before saving. Add a test that changes the invoice between `all()` and `save()`. → Question for the Architect below.

4. **The draft decides product scope itself (Assumption 2 and Out-of-Scope 1).**
   - The fee base is `invoiceTotal`, which includes `tax` lines. Those post to 2200, Sales tax payable, a liability (`src/ledger.js:8`, `docs/chart-of-accounts.md:8`). It also includes `expense` rebills.
   - The draft is silent on fees for invoices already 30 or more days late when this ships. Journey 1 and the Problem Statement say such invoices exist, and the first run would charge all of them.
   *Change:* get Architect rulings (below), then write them into FR-1 and FR-2 with tests.

5. **The draft contains statements that are fabricated or that I cannot verify** (Constitution §4; evidence-based reporting).
   - The DSO "58 days", "34%", and "~5ms (test harness)" baselines have no source anywhere in this repository.
   - "Statutory 1.5%" is a legal claim with no support.
   - "All three council seats recommend immediate approval" is false. This seat has not ratified anything.
   *Change:* give each baseline a source, or mark it "unmeasured", and delete the recommendation sentence.

6. **The non-functional requirements can't be measured as written.**
   - NFR-1 (p99 under 50ms) relies on a "telemetry timer" that I did not find in `src/`, and a wall-clock check in `node --test` would be flaky.
   - The "Late Fee Billing Error Rate" metric counts "reversed" lines, but no reversal mechanism exists.
   - NFR-3's "fails validation" names no validation.
   *Change:* replace NFR-1 with a deterministic bound (at most one `save` per invoice, checked with a counting store stub). Define what "reversed" means (ties to #2). For NFR-3, list the exact invalid inputs and what the job does with each.

7. **The test plan and the traceability matrix don't match, and the eligibility guard is split across two places.**
   - The matrix cites three tests that the test plan never defines: 'appends late fee line item', 'rounds half-away-from-zero on fractional cents', and 'runNightly completes within performance budget'.
   - FR-2 has no exact half-cent case, which is the only case that actually tests half-away-from-zero rounding. For example, 100 cents gives a 1.5-cent fee, which must round to 2.
   - Nothing tests a total of zero or less.
   - The matrix puts the dispute check in `nightly.js` and the other checks in `invoices.js`.
   *Change:* put all five FR-1 checks in one pure function in `src/invoices.js`, which `runNightly` calls and nothing else (Constitution §1, §2). Make the two tables match, and add the half-cent, total of zero, and day-29/day-30 boundary tests.

8. **The runbook command doesn't work.** In `node -e "require('./src/jobs/nightly').runNightly(store)"`, `store` is undefined, so it throws at `src/jobs/nightly.js:7`. I did not find a CLI entrypoint or store factory for production in the repo.
   *Change:* remove the command, or put a real entrypoint in scope.

9. **The fee rate is written down twice (Constitution §1).** The rate lives in `LATE_FEE_RATE`, and `'Late fee (1.5%)'` repeats it as literal text.
   *Change:* build the description from the constant. Separately, the scope should also cover fixing the wrong comment at `src/invoices.js:6` ("dollars"), not just adding a test.

QUESTION FOR ARCHITECT: Should the 1.5% be charged on the whole invoice total (including `tax` lines posted to 2200, Sales tax payable, and `expense` rebills), or only on `item` lines after discounts?

QUESTION FOR ARCHITECT: Should invoices that are already 30 or more days past due when this ships be charged on the first run, or only invoices that cross day 30 after launch?

QUESTION FOR ARCHITECT: May the store interface (`all`/`get`/`save`, `src/store.js:4-10`) gain a versioned or conditional save so that a stale nightly write can't overwrite a payment? Or must the fix stay inside today's interface?

**Not checked:**
- The `.council/` files beyond the persona and standards text given in the prompt.
- Any Postgres adapter, cron configuration, mailer, or production deployment. None are in this checkout.
- Whether a late fee is legal or allowed by client contracts.
- Real performance at 1,000 invoices.
- Dependency and vulnerability scanning. `package.json` has no dependencies and there is no lockfile.