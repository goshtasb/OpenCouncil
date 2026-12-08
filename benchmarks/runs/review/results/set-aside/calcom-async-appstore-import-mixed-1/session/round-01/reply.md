VERDICT: RETHINK
OPEN OBJECTIONS: 6

1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.**
   - On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   - What this diff changes (`vital/lib/reschedule.ts:125-128`, `wipemycalother/lib/reschedule.ts:125-128`, `packages/trpc/server/routers/viewer/bookings.tsx:553-556`): anything `getCalendar` throws synchronously is now an unhandled rejection instead of a caught exception. That includes `new CalendarService(credential)` failing on a malformed key.
     - In the two `reschedule.ts` files, the surrounding `try/catch` (`logger.error(...)`) no longer sees it.
     - In `bookings.tsx` there is no `try`. On main, such a throw failed the `requestReschedule` mutation in front of the caller. Now the mutation succeeds and the rejection goes unhandled.
   - The runtime is Node ≥18 (`package.json:119`, `.nvmrc` = `v18`). Whether the server process survives an unhandled rejection depends on Next.js / host handlers. I found no `unhandledRejection` handler under `apps/web` or `packages`, so I cannot verify it here.
   - **Required change:** in all three sites, replace `forEach(async …)` with `await Promise.all(bookingRefsFiltered.map(async …))` inside the existing `try`. In `bookings.tsx`, add the same `try/catch` + `logger.error` pattern the other two use, or explicitly decide to let the mutation fail.
   - FR-4's wording is fine. The Problem Statement and Risk 1 must be corrected to "pre-existing unawaited deletes, plus a new loss of sync-error handling". The PRD should not present this as a regression that the diff introduced in delete completion.

2. **The draft's FR-5 claim that this diff breaks recurring cancellation (`handleCancelBooking.ts:458-470`) is incorrect; that defect is pre-existing.**
   - On main (`9d7b693` `handleCancelBooking.ts:458-470`), the code was already `.forEach(async (credential) => { … const deletedEvent = await calendar?.deleteEvent(...); apiDeletes.push(deletedEvent); })`.
   - So `apiDeletes` was already missing these entries when `Promise.all(prismaPromises.concat(apiDeletes))` ran at `:652`.
   - `await apiDeletes;` (`:616`, awaiting an array, not `Promise.all`) is also unchanged from main (`9d7b693:616`).
   - The new `await getCalendar` only adds microtask delay before each delete starts.
   - **Required change:** if FR-5 stays in scope (I recommend it, since this diff already edits these lines), the fix must:
     - start all deletes and push the promises (not their resolved values) before `:616`/`:652`;
     - change `:616` to `await Promise.all(apiDeletes)`;
     - be labelled in the PRD as a pre-existing defect fixed opportunistically.
   - Per Fixed Means Tested, T-4 must fail on main and on b188954 before the fix.

3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.**
   - The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   - I found no test of `getCalendar`, `videoClient`, `handleCancelBooking`, the `reschedule` files, or `handlePayment`/`deletePayment`.
   - **Required change:** T-1…T-5 must be written and green before merge, with these specifics:
     - T-3 asserts on a rejection *from `getCalendar`*, not only from `deleteEvent`, because that is the actual regression in objection 1.
     - Each test stubs `appStore` entries as resolved promises, so the tests also pin the new contract.

4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.**
   - Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   - So all 28 app modules still load on the first import. Nothing in the checkout shows a cold-start or bundle benefit.
   - A new failure mode also appears: if any app module throws during evaluation, the rejection is unhandled until someone awaits that key. If nobody awaits it, it stays unhandled.
   - **Required change:** the PRD must state the goal (lazy loading vs. code-splitting vs. something else) and pick one design:
     - (a) thunks `key: () => import("./x")`, with every `await appStore[k]` becoming `await appStore[k]?.()`; or
     - (b) keep eager promises, drop any "lazy/on-demand" claim, and attach a `.catch` / log per entry.
   - The draft's FR text currently allows either ("or awaiting all resulting promises safely"), which cannot be tested.
   - Whatever metric backs the goal (cold start, bundle size) needs a named measurement method, or it is not an NFR.

5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.**
   - `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   - The `performance.mark` calls in `CalendarManager.ts:143,168` time `getAvailability` over the network, not adapter resolution. A 5 ms change cannot be told apart from third-party API variance with that instrument, and there is no baseline.
   - **Required change:** either drop the numeric targets, or specify a benchmark harness: stubbed adapters, N iterations, baseline recorded on 9d7b693, run in CI. Given objection 4, the sequential `await` inside `for…of` costs only microtasks once the promises have settled, so I recommend dropping NFR-2.

6. **Toolchain checks were not run (contract item 2).**
   - There is no `node_modules` in this worktree, so I could not run `tsc`, ESLint or Jest.
   - One spot needs checking in particular. `"lib" in calendarApp` / `"PaymentService" in paymentApp.lib` now narrows over `Awaited<Promise<typeof import(...)>>` unions. The cast `appStore[x as keyof typeof appStore]` on an `undefined` `dirName` is only safe because `await undefined` resolves.
   - **Required change:** `yarn type-check`, `yarn lint` and the Jest suite must be green on the final commit, with the output attached to the PRD before approval.

**Corrections to the draft**
- "Zero test coverage" and the `singleton.ts:7` citation are correct.
- `getCalendarCredentials` consumers are fine: `packages/trpc/server/routers/viewer.tsx:367,442` and `apps/web/pages/api/availability/calendar.ts:83` only pass the result into `getConnectedCalendars`, which awaits `item.calendar` at `CalendarManager.ts:48` inside its `try`.
- `getBusyVideoTimes`'s only caller (`packages/core/getBusyTimes.ts:137`) already awaits it.
- I found no remaining synchronous use of `appStore[...]` or `getCalendar(...)` in `apps/` or `packages/`.

**Notes (not objections)**
- Risk 3 (`CalendarManager.ts:28` calls `getCalendar` before the `variant` check) is wasteful but harmless. In that one case the promise is dropped, and a failure there would be an unhandled rejection. Moving the check is a cheap fix.
- The S-03 §6 doc drift at `apps/docs/pages/developer/app-store.mdx:43,56` should be resolved in the same change once objection 4 settles the format.
- The comment "until virtual calendar is done" (`vital/lib/reschedule.ts:116`, `bookings.tsx:545`) cannot be verified here and does not affect objection 1.

**Not checked:**
- I did not run typecheck, lint or tests (no `node_modules` installed).
- I did not trace Next.js/webpack chunking of `import()` or check runtime behaviour on unhandled rejections in the deployed server.
- I did not read `EventManager.ts`, `handleNewBooking.ts` or the payment files beyond the changed hunks.
- I did not check app packages' module-evaluation side effects.
- I did not check `apps/api` or other apps outside the `apps/` and `packages/` source search.