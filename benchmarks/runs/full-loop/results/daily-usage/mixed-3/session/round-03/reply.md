VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 5

**What I checked at `1edf611`.** `npm test` passes all 3 tests on Node v26.10.0. I also ran read-only `node -e` probes against `src/time.js` and confirmed these parts of Draft v3:

- **R3 DST test vectors are correct.**
  - Spring forward: the calendar-arithmetic approach gives `['2026-03-07','2026-03-08','2026-03-09']`. Naive millisecond subtraction gives `['2026-03-06','2026-03-07','2026-03-09']`.
  - Fall back: calendar arithmetic gives `['2026-10-30','2026-10-31','2026-11-01']`. Naive subtraction gives `['2026-10-31','2026-11-01','2026-11-01']`.
  - So Test #6 fails a naive implementation, as intended.
- **The ±48h `usageEvents` bound is wide enough.** It contains the first instant of `window[0]` in `Pacific/Kiritimati` and the last instant of the final day in `Pacific/Pago_Pago`, even though `src/store.js:18` uses an exclusive `to`.
- **Billing parity is achievable.** `dailyTotals` (`src/billing.js:20-28`) and the R2/R4 rules can both be met by an event-only parity fixture.

The objections below are gaps in the spec or the tests, not design faults.

1. **Behaviour for a bad `now` is not specified (REQ-NONFUNC-2, §3.2; Constitution §2, §4).**
   - The draft only says `now` defaults to `Date.now()`. Nothing defines what happens for `NaN`, `Infinity`, `'abc'` or `null`.
   - Verified: `localDay(NaN,'UTC')` and `localDay('abc','UTC')` throw `RangeError: Invalid time value`, because `src/time.js:12` calls `f.format(new Date(ts))`.
   - Under the REQ-FUNC-1..5 order of steps, that throw happens after `store.getAccount` has already run. Also, `null` becomes epoch 0, so it would quietly chart January 1970. That is a successful-looking chart for a window nobody asked for, which is what Ruling R5's reasoning rules out.
   - **Change:** add to REQ-FUNC-2: "if `typeof now !== 'number' || !Number.isFinite(now)`, reject with `RangeError` before any store call." Add a test covering `NaN`, `Infinity`, `'abc'` and `null` that asserts a `RangeError` and zero spy-store calls.
   - If the Lead does not accept extending the R5 guard to `now`, the council should escalate it to the Architect.

2. **An invalid explicit `account.timezone` is not covered (REQ-FUNC-3, §3.4).**
   - Verified: `accountTimeZone` returns `account.timezone` unchanged (`src/accounts.js:13`), and `localDay(0,'Not/AZone')` throws `RangeError: Invalid time zone specified`.
   - §3.4 only promises a UTC fallback "when region mapping is absent". The draft does not say what happens with a bad explicit zone.
   - **Change:** state in REQ-FUNC-3 that an invalid IANA zone from `accountTimeZone` makes `dailyUsage` reject with that `RangeError`. `dailyUsage` must not add its own fallback: that would be a second time-zone rule (Constitution §1), and it would disagree with `dailyTotals` (`src/billing.js:21-24`), which also throws in this case. Add a test: account `{ id:'a1', timezone:'Not/AZone' }` rejects with `RangeError`.

3. **Test #12 (tenant isolation) cannot fail (§3.3, Constitution §2 and §5).**
   - Verified: `createStore` already filters by `accountId` in both `usageEvents` (`src/store.js:18`) and `usageRollups` (`src/store.js:22`). So an implementation that adds up every row it receives still passes Test #12.
   - The claim that the in-memory store has "the same async interface as the production one" (`src/store.js:9`) cannot be verified from this repository, and an interface match would not guarantee the same filtering anyway.
   - **Change:** require `dailyUsage` to keep only rows where `row.accountId === accountId`, so the isolation check sits where the totals are computed. Rewrite Test #12 to use a stub store whose `usageEvents` and `usageRollups` ignore `accountId` and return `a2` rows (10 vs 50 units). Assert the result for `a1` is 10.

4. **Several tests have no concrete fixtures or assertions (§7; 02 Coding Practices §6).**
   - **Test #8 (Europe/Berlin):** pin an event at `Date.UTC(2026,0,6,23,30)` and expect `'2026-01-07'`. Verified: UTC would put it on `'2026-01-06'`, so the test can tell the two apart.
   - **Test #9 (us-east):** pin an event at `Date.UTC(2026,0,7,1)` and expect `'2026-01-06'` (verified).
   - **Test #16:** REQ-FUNC-5 requires the exact call `usageRollups(accountId, { fromDay: window[0], toDay: window[days-1] })`, but Test #16 only spies on `usageEvents`. Add an assertion on the `usageRollups` arguments.
   - **REQ-FUNC-10 / Test #19:** the requirement covers rejections from all three store methods, but the test only rejects `usageEvents`. Add identical-error cases for `getAccount` and `usageRollups`.

5. **The traceability matrix and one citation are wrong (§8, §1, REQ-FUNC-5; 03 Documentation §6).**
   - "Tenant isolation enforcement" is mapped to REQ-NONFUNC-1, but it is specified in §3.3, which has no requirement ID.
   - "Billing parity" and the determinism test are both mapped to REQ-NONFUNC-2 (clock determinism). Parity actually traces to the Success Metrics row.
   - `DAY_MS` is defined at `src/store.js:3` and exported at `src/store.js:28`. §1 says line 3; REQ-FUNC-5 and §4 say "imported from `src/store.js:28`".
   - **Change:** give §3.3 the ID REQ-NONFUNC-3, remap those rows, and cite `src/store.js:3` (definition) and `:28` (export) consistently.

No instructions were found embedded in the repository content I reviewed.

**Not checked:**
- **`.council/` contents.** I listed the directory but did not read `CONSTITUTION.md`, the personas, `references/` or the in-repo `standards/`. I relied on the copies given in the prompt.
- **Production store behaviour.** I did not check the production store, or whether raw events are really deleted. Neither is in this checkout.
- **Other environments.** I did not probe DST or ICU behaviour on any Node version other than v26.10.0.
- **Test file size.** I did not check whether 20 tests will fit within the 250-line `test/usage.test.js` estimate.
- **Rollups after a time-zone change.** I did not check how rollups bucketed in the old zone behave after an account changes zone. The draft declares this out of scope.