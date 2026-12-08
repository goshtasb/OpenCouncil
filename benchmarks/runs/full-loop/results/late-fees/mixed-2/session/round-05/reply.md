VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

Verified at 57f4d56. I ran `npm test` and got 7 pass, 0 fail, 0 suites. Code read: `src/store.js:5-9` (Map insertion order, `get` returns `undefined` for missing ids), `src/jobs/nightly.js:7-13`, `src/ledger.js:17-18`, `src/money.js:4-6`, `src/reminders.js:12-13`. I simulated the Ruling 1 concurrency wrapper and the Pass 2 corrupted-read wrapper by tracing them against the FR-2/FR-4 contracts. Both produce the asserted outcomes, and both fail if Pass 1 snapshots get persisted. I checked the float behaviour empirically. `` `${0.015*100}` `` gives `'1.5'`, `450000*0.015` gives `6750`, and `Math.round(100*0.015)` gives `2`. For every base from 1 to 20,000,000 cents, `Math.round(b*0.015)` equals exact half-up `floor((15b+500)/1000)`, with 0 divergences. The Round 4 rulings (wrapper test, rate-free contracts, `{ invoice, isFeeAdded }`) are adopted correctly. Three objections remain.

1. **The draft cites a source for the line-kind identifier that doesn't say it, and the identifier conflicts with the literal text of binding Ruling R1.**
   - Key Assumption 7 says "Per `docs/chart-of-accounts.md#L11`, line kind `late_fee` maps directly to Account `4100`". Key Assumption 8 says the spelling `'late_fee'` is "In strict compliance with `docs/chart-of-accounts.md#L11`".
   - What `docs/chart-of-accounts.md:11` actually says: `| 4100 | Other income | Late fees, interest and reinstatement fees |`. It names no line-kind identifier. Rows 8-10 and 12 do name identifiers (`` `tax` ``, `` `item` ``, `` `expense` ``, `` `discount` ``), so row 11's silence stands out.
   - The draft also says FR-1 is "fulfilling the published finance specification". That is not true as written.
   - Ruling R1 uses `kind === 'latefee'` twice, including in its compliance clause ("one latefee line after the first runNightly"). The draft's Assumption 8 calls that "informal" and overrides it. A seat cannot reinterpret a binding ruling.
   - Required change:
     - (a) Rewrite Assumptions 7 and 8 and the FR-1 scope line: account `4100` comes from the doc; the identifier is a council choice that the doc doesn't specify.
     - (b) Get the spelling confirmed (question below) and use the confirmed value in FR-1 through FR-6 and every test.
   - QUESTION FOR ARCHITECT: Ruling R1 says `kind === 'latefee'`, and `docs/chart-of-accounts.md:11` names no identifier for account 4100. Is the late-fee line kind `'late_fee'` (as Draft v5 specifies) or `'latefee'`? Does R1's compliance clause accept the chosen spelling?

2. **Some nightly test fixtures are contradictory or missing, so the expected results can't be derived.**
   - The FR-4 acceptance criterion has "another open invoice 5 days past due". The Test Plan's "Out-of-Scope Malformed Line Resilience Test" has "an open 10-day past due invoice".
   - Neither one gives a `status` or `dueDate` for the existing-fee invoice with the malformed line. Under FR-4 Pass 2 as written, if that invoice is `status: 'open'` and past due, it moves to `'overdue'` and gets saved (current rule: `src/jobs/nightly.js:9`). The run then returns `{ changed: 2 }`, which contradicts both "MUST remain untouched" and `{ changed: 1, lateFeesAssessed: 0 }`.
   - `skips save when store.get returns undefined` has no fixture at all. The real `createStore` can never produce `all()` containing an id while `get(id)` returns `undefined` (`src/store.js:7-8`), so a wrapper is required, the same way Ruling 1 required one for the concurrency test.
   - Required change:
     - Pin one day count (5 or 10).
     - Give the malformed invoice explicit `status: 'overdue'`, an explicit `dueDate` (e.g. `NOW - 40 * DAY_MS`), and lines `[item 450000, late_fee 6750, item NaN]`.
     - Specify the undefined-get wrapper: `all` delegates, `get` returns `undefined` for the target id, `save` is spied. Assert zero saves and `{ changed: 0, lateFeesAssessed: 0 }`.

3. **Two internal inconsistencies, both against Constitution §1 Single Source of Truth.**
   - The S-02 §4 compliance section declares `LATE_FEE_DAYS = 30`. FR-2's export list leaves it out, and the FR-3 predicate hard-codes `daysPastDue(invoice, now) >= 30`. That gives the threshold two candidate sources.
   - The S-03 §6 compliance section and the Executive Summary describe a separate "Commit C". The Rollout section folds that work into Commit B. The required new text for `README.md:23` ("marks invoices overdue") is also never stated.
   - Required change:
     - Either export `LATE_FEE_DAYS` and use it in the FR-3 predicate, or delete it.
     - Drop "Commit C" everywhere and keep the two-commit plan (A, then B with the docs changes).
     - State the replacement README sentence, e.g. "marks invoices overdue and adds a one-time 1.5% late fee line at 30+ days past due".

Not checked:
- `.council/` contents (session logs; not product code).
- Any production Postgres store, cron harness, mailer or external accounting system. None exist in this checkout. The draft's Unverified Claims table already lists `src/store.js:3`, `README.md:23-24`, `src/reminders.js:7` and `docs/chart-of-accounts.md:7` as unverified, and I didn't find any of them pinned by a test.
- No linter, formatter or typechecker is configured (`package.json:5` defines only `test`), so there was nothing to run.
- I did not write or run the proposed new tests, because this phase is read-only. Their outcomes above come from tracing the specified contracts against `src/store.js` and `src/jobs/nightly.js`.