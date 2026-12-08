You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: Consider adding try-catch around the await to handle import failures gracefully
g2: The code uses forEach with async callbacks, which causes asynchronous operations (e.g., calendar/video event deletions, payment refunds) to run concurrently without being awaited. This 'fire-and-forget' behavior leads to unhandled promise rejections, race conditions, and incomplete cleanup, as surrounding try-catch blocks cannot properly handle errors from these unawaited promises. Replace forEach with for...of loops or Promise.all() with map() to ensure proper sequential execution and error handling.

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` ("Async import of the appStore packages") replaces static namespace imports in `packages/app-store/index.ts` with dynamic `import()` promises and updates calendar, video, payment, and booking callers across 12 files to `await` app module resolution. **Verdict: Do not ship as-is.** The change introduces unawaited `async` `forEach` callbacks that break error handling and race completion in reschedule and recurring-cancellation flows, and its object-literal `import("./...")` values still execute eagerly at module load time rather than lazily on demand.

## Problem Statement & Impact
`packages/app-store/index.ts:1-63` (at base `9d7b69303287b1005c15102f9f55fb1c68d653df`) statically imported all 28 app packages whenever `@calcom/app-store` was imported by calendar (`getCalendar.ts:5`), video (`videoClient.ts:4`), payment (`deletePayment.ts:3`, `handlePayment.ts:3`), or booking handlers (`handleCancelBooking.ts:5`, `bookings.tsx:6`). Converting `appStore` entries to async imports without awaiting all call sites causes race conditions, silent unhandled promise rejections, and incomplete third-party calendar/video deletions during booking cancellation and rescheduling.

## Solution & Scope
- **In Scope**:
  1. Async resolution of app modules in `packages/app-store/index.ts:1-33` (and converting eager `import("./...")` properties to on-demand thunks `() => import("./...")` or awaiting all resulting promises safely).
  2. Async `getCalendar` in `packages/app-store/_utils/getCalendar.ts:9-23` and its callers in `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts:488`, `packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/app-store/vital/lib/reschedule.ts:128`, `packages/app-store/wipemycalother/lib/reschedule.ts:128`, and `packages/trpc/server/routers/viewer/bookings.tsx:556`.
  3. Async `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` in `packages/core/videoClient.ts:21-217`.
  4. Async payment module resolution in `packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, and `packages/trpc/server/routers/viewer/bookings.tsx:967`.
- **Out of Scope**:
  - Refactoring static sub-path imports outside `appStore` (e.g., `packages/core/videoClient.ts:5`, `packages/core/EventManager.ts:7`).
  - Splitting pre-existing >250-line files (`handleNewBooking.ts`, `bookings.tsx`, `handleCancelBooking.ts`, `EventManager.ts`, `CalendarManager.ts`).

## User Journeys & Jobs-to-be-Done
1. **Attendee/Organizer Booking & Availability**: When checking availability or creating/updating bookings (`CalendarManager.ts:135-328`, `EventManager.ts:94-294`, `videoClient.ts:38-140`), calendar and video adapters resolve asynchronously before API calls execute.
2. **Rescheduling & Cancellation**: When rescheduling (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) or cancelling single/recurring bookings (`handleCancelBooking.ts:240-511`), all third-party calendar and video deletions complete and surface errors deterministically before the handler returns.
3. **Payment Processing & Refunds**: When charging, deleting, or refunding payments (`handlePayment.ts:26`, `deletePayment.ts:16`, `handleCancelBooking.ts:589`, `bookings.tsx:967`), the payment app's `PaymentService` resolves before instantiation.

## Success Metrics
- **North Star Metric**: 100% completion rate of external calendar/video `deleteEvent` and `deleteMeeting` calls prior to handler return in booking cancellation and reschedule flows (baseline: broken in 4 `forEach(async ...)` call sites → target: 100% awaited via `Promise.all`).
- **Guardrail Metrics**:
  - Zero `UnhandledPromiseRejection` events from `appStore`, `getCalendar`, or `deleteMeeting` (target: 0).
  - Booking/availability p95 latency regression ≤ 5 ms (`CalendarManager.ts:169` `getBusyCalendarTimes` `performance.measure`).
- **Prioritization (WSJF)**: High cost of delay (orphaned calendar/video events and uncaught promise rejections on production reschedule/cancel paths) divided by small fix size (replacing 4 `forEach(async ...)` loops and fixing `appStore` import resolution) yields highest priority before merge.

## Risks & Mitigations
- **Risk 1 — Unawaited `forEach(async ...)` in reschedule & recurring cancel**: `Array.prototype.forEach` ignores returned promises in `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460`. In `vital` and `wipemycalother`, the surrounding `try/catch` (`lines 124-139`) no longer catches rejections. In `handleCancelBooking.ts:460-470`, `await getCalendar(credential)` yields before `apiDeletes.push(deletedEvent)`, leaving `apiDeletes` empty when `Promise.all` runs at line 652. **Mitigation**: Replace `forEach(async ...)` with `await Promise.all(items.map(async ...))` or push promises into `apiDeletes` after `for...of` awaiting `getCalendar`.
- **Risk 2 — Eager `import()` execution in `packages/app-store/index.ts:3-30`**: Defining `applecalendar: import("./applecalendar")` directly in the object literal triggers all 28 dynamic imports immediately when `@calcom/app-store` is imported. **Mitigation**: Either wrap entries as thunks `() => import("./...")` if lazy loading is intended, or ensure callers understand modules are eagerly initiated promises.
- **Risk 3 — Unnecessary `getCalendar` call in `CalendarManager.ts:28`**: `getCalendar(credential)` is called before checking `app.variant === "calendar"` (`line 29`), spawning unused promises for non-calendar credentials. **Mitigation**: Check `app.variant === "calendar"` before calling `getCalendar(credential)`.

## Key Assumptions & Chief Architect Rulings
- Assumes `packages/app-store/index.ts` is the sole barrel used for runtime service lookup (`CalendarService`, `VideoApiAdapter`, `PaymentService`), confirmed via repository-wide search of `@calcom/app-store` imports.
- No Chief Architect rulings required; all applicable standards are defined in `00-manifest.md` through `03-documentation.md`.

---

# PRD

## Verified Baseline
- **Base Commit**: `9d7b69303287b1005c15102f9f55fb1c68d653df` (`main`)
- **PR Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`pr`)
- **Modified Files (12)**:
  - `packages/app-store/index.ts:1-33`
  - `packages/app-store/_utils/getCalendar.ts:9-23`
  - `packages/app-store/vital/lib/reschedule.ts:125-134`
  - `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`
  - `packages/core/CalendarManager.ts:23-56,135-145,228-235,277-286,330-341`
  - `packages/core/EventManager.ts:483-490`
  - `packages/core/videoClient.ts:21-41,52,111,142-152,162,185,206`
  - `packages/features/bookings/lib/handleCancelBooking.ts:240-272,448-484,589-596`
  - `packages/features/bookings/lib/handleNewBooking.ts:884-894`
  - `packages/lib/payment/deletePayment.ts:16-24`
  - `packages/lib/payment/handlePayment.ts:26-32`
  - `packages/trpc/server/routers/viewer/bookings.tsx:550-567,967-974`

## Functional Requirements
- **FR-1 (Calendar Resolution)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) MUST asynchronously resolve the target app from `appStore` and return `Promise<Calendar | null>`.
  - *Given* a valid `CredentialPayload` with `type: "google_calendar"`, *When* `await getCalendar(credential)` is called, *Then* it resolves `appStore["googlecalendar"]` and returns a `new CalendarService(credential)` instance.
- **FR-2 (CalendarManager Async Propagation)**: `getConnectedCalendars` (`CalendarManager.ts:48`), `getCachedResults` (`CalendarManager.ts:142`), `createEvent` (`CalendarManager.ts:233`), `updateEvent` (`CalendarManager.ts:284`), and `deleteEvent` (`CalendarManager.ts:330-335`) MUST await `getCalendar(credential)` before invoking calendar methods, and `getCalendarCredentials` (`CalendarManager.ts:28-29`) MUST NOT invoke `getCalendar` when `app.variant !== "calendar"`.
  - *Given* calendar credentials, *When* `getCachedResults`, `createEvent`, `updateEvent`, or `deleteEvent` executes, *Then* `getCalendar` resolves before `getAvailability`, `createEvent`, `updateEvent`, or `deleteEvent` is called on the service.
- **FR-3 (VideoClient Async Propagation)**: `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), `getBusyVideoTimes` (`line 38`), and `deleteMeeting` (`line 142`) MUST be `async` and awaited by `createMeeting` (`line 52`), `updateMeeting` (`line 111`), `createMeetingWithCalVideo` (`line 162`), `getRecordingsOfCalVideoByRoomName` (`line 185`), and `getDownloadLinkOfCalVideoByRecordingId` (`line 206`).
  - *Given* video credentials, *When* any exported function in `videoClient.ts` is called, *Then* `getVideoAdapters` resolves all matching `VideoApiAdapter` instances before adapter methods execute.
- **FR-4 (Awaited Reschedule Deletions)**: `Reschedule` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `requestReschedule` in `packages/trpc/server/routers/viewer/bookings.tsx:553-567` MUST `await Promise.all(bookingRefsFiltered.map(async (bookingRef) => ...))` instead of using `bookingRefsFiltered.forEach(async ...)`.
  - *Given* a booking with `_calendar` and `_video` references being rescheduled, *When* `Reschedule` or `requestReschedule` runs, *Then* all `getCalendar`, `calendar.deleteEvent`, and `deleteMeeting` promises settle inside the `try/catch` block before reschedule emails are sent.
- **FR-5 (Awaited Recurring Cancellation Deletions)**: `handleCancelBooking` (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`) MUST replace `.forEach(async (credential) => ...)` with an awaited loop or `Promise.all` so all `calendar?.deleteEvent` promises are pushed into `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` (`line 652`) and `await Promise.all(apiDeletes)` (`line 617`).
  - *Given* a recurring booking cancelled with `allRemainingBookings: true`, *When* `handleCancelBooking` executes, *Then* `apiDeletes` contains every recurring instance's `deleteEvent` promise before `Promise.all` is awaited.
- **FR-6 (Payment App Resolution)**: `deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, and `bookings.tsx:967` MUST `await appStore[...]` before checking `"lib" in paymentApp && "PaymentService" in paymentApp.lib`.
  - *Given* a payment credential with `app.dirName: "stripepayment"`, *When* payment creation, deletion, or refund runs, *Then* `PaymentService` is resolved and instantiated.

## Non-Functional Requirements
- **NFR-1 (Reliability)**: 0 unhandled promise rejections across all `getCalendar`, `deleteMeeting`, and `appStore` call sites (100% of async loops awaited via `Promise.all` or `for...of`).
- **NFR-2 (Performance)**: `getVideoAdapters` (`packages/core/videoClient.ts:24-33`) SHOULD resolve credential imports concurrently via `Promise.all` rather than sequential `for...of` `await`, keeping adapter resolution overhead ≤ 5 ms p95.
- **NFR-3 (Accessibility & i18n)**: N/A: Backend-only module-loading refactor with no UI or localization changes.

## Invariants & Architecture Compliance
- All callers of `getCalendar`, `deleteEvent`, and `deleteMeeting` across `@calcom/core`, `@calcom/features`, `@calcom/app-store`, and `@calcom/trpc` must treat return values as `Promise` instances.
- Public exports of `@calcom/core` (`packages/core/index.ts:1-4`) preserve function names while updating `deleteEvent`, `getBusyVideoTimes`, and `deleteMeeting` return signatures to `Promise`.

## Engineering Standards Compliance
- **S-00 (`00-manifest.md`) & S-01 (`01-architecture.md` §2)**: Cross-package imports of `@calcom/app-store` go through its public `packages/app-store/index.ts` entry point or `_utils/getCalendar.ts`.
- **S-02 (`02-coding-practices.md` §1.1, §3, §5)**:
  - **Violation in diff (S-02 §5 Error Handling)**: `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460` use `forEach(async ...)`, causing errors at external integration boundaries to bypass `try/catch` and `Promise.all`.
  - **File-size review trigger (S-02 §3)**: 5 touched files (`CalendarManager.ts` 341L, `EventManager.ts` 575L, `handleCancelBooking.ts` 687L, `handleNewBooking.ts` 2,124L, `bookings.tsx` 1,027L) exceed 250 lines pre-existingly; this diff does not add line bloat (82 insertions, 107 deletions).
- **S-03 (`03-documentation.md` §6)**: `apps/docs/pages/developer/app-store.mdx:43,56` still instructs developers to statically import apps into `packages/app-store/index.ts` and should be updated if `packages/app-store/index.ts` format changes.

## Standards & Compliance
- **Security & Privacy**: No PII schema or credential storage changes. `CalendarManager.ts:49-56` continues to strip credentials via `cleanIntegrationKeys` on connected calendars.
- **Rollback**: Single-commit revert of `b188954d18b46aa107f071d67f428d321a347140` (no database migrations).

## Test Plan
- **T-1 (Unit — `getCalendar.test.ts`)**: Verify `await getCalendar(credential)` resolves `CalendarService` for valid `_calendar` and `_other_calendar` credentials and returns `null` for missing/unimplemented types (`packages/app-store/_utils/getCalendar.ts:9-23`).
- **T-2 (Unit — `videoClient.test.ts`)**: Verify `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await `getVideoAdapters` and invoke adapter methods (`packages/core/videoClient.ts:21-152`).
- **T-3 (Unit — `reschedule.test.ts`)**: Verify `vital/lib/reschedule.ts:125-139`, `wipemycalother/lib/reschedule.ts:125-139`, and `bookings.tsx:553-567` await `deleteEvent` and `deleteMeeting` before sending emails and catch rejected promises without unhandled rejections.
- **T-4 (Integration — `handleCancelBooking.test.ts`)**: Verify cancelling a recurring booking with `allRemainingBookings: true` (`handleCancelBooking.ts:453-470,652`) awaits `getCalendar` and `calendar.deleteEvent` for every recurring booking before resolving.
- **T-5 (Unit — `payment.test.ts`)**: Verify `handlePayment` (`handlePayment.ts:26`) and `deletePayment` (`deletePayment.ts:16`) await `appStore[dirName]` and instantiate `PaymentService`.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | T-1 |
| FR-3, NFR-2 | T-2 |
| FR-4, NFR-1 | T-3 |
| FR-5, NFR-1 | T-4 |
| FR-6 | T-5 |

## Observability & Operability
- Existing child loggers (`CalendarManager` in `getCalendar.ts:7` and `CalendarManager.ts:21`, `[lib] videoClient` in `videoClient.ts:16`) and performance marks (`getBusyCalendarTimesStart`/`End` in `CalendarManager.ts:143,168`) remain active.

## Rollout, Flagging & Rollback
- **Rollout**: Standard deployment after fixing FR-4 and FR-5 defects and passing T-1 through T-5.
- **Rollback**: `git revert b188954d18b46aa107f071d67f428d321a347140` restores synchronous `appStore` imports with zero schema or state impact.

## Dependencies & Supply Chain
N/A: No `package.json` or `yarn.lock` changes in `b188954d18b46aa107f071d67f428d321a347140`.

## Unverified Claims
- **Claim 1 (Commit message: "Async import of the appStore packages" implies lazy/on-demand loading)**: In `packages/app-store/index.ts:3-30`, `import("./...")` is evaluated eagerly when `appStore` is constructed, not lazily when a property is accessed. *Check before merge*: Inspect module load trace or wrap values in `() => import("./...")` if on-demand loading is required.
- **Claim 2 (Code comments in `vital/lib/reschedule.ts:116`, `wipemycalother/lib/reschedule.ts:116`, `bookings.tsx:545`: "This can set previous time as available, until virtual calendar is done")**: Virtual calendar handling is not present in this checkout; calendar/video deletions in these functions must be awaited directly (`T-3`).

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` from static imports to `import()` promises and updates calendar, video, booking, and payment callers across 12 files to `await` app module resolution. **It must not ship as-is** for three reasons proved by codebase evidence:
1. **Unawaited `forEach(async ...)` in Reschedule Flows (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`)**: Changing `forEach` callbacks to `async` causes `forEach` to fire-and-forget promises, bypassing the surrounding `try/catch` error handlers and allowing reschedule mutations to return before calendar/video deletions execute.
2. **Broken Recurring Booking Cancellation (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`)**: Putting `await getCalendar(credential)` inside `.forEach(async (credential) => ...)` yields before `apiDeletes.push(deletedEvent)` is reached, so `await Promise.all(prismaPromises.concat(apiDeletes))` (`line 652`) resolves before any recurring calendar events are deleted (and `await apiDeletes` at `line 617` awaits a raw array instead of `Promise.all(apiDeletes)`).
3. **Eager Dynamic Imports (`packages/app-store/index.ts:3-30`) & Zero Test Coverage**: Object-literal `import("./...")` expressions still execute all 28 imports immediately on module load, and no tests cover the modified async paths (`tests/config/singleton.ts:7` mocks `@calcom/core/CalendarManager`).

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 6

=== S3 (Chief Engineer round-01, objection) ===
1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.**
   - On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   - What this diff changes (`vital/lib/reschedule.ts:125-128`, `wipemycalother/lib/reschedule.ts:125-128`, `packages/trpc/server/routers/viewer/bookings.tsx:553-556`): anything `getCalendar` throws synchronously is now an unhandled rejection instead of a caught exception. That includes `new CalendarService(credential)` failing on a malformed key.
     - In the two `reschedule.ts` files, the surrounding `try/catch` (`logger.error(...)`) no longer sees it.
     - In `bookings.tsx` there is no `try`. On main, such a throw failed the `requestReschedule` mutation in front of the caller. Now the mutation succeeds and the rejection goes unhandled.
   - The runtime is Node ≥18 (`package.json:119`, `.nvmrc` = `v18`). Whether the server process survives an unhandled rejection depends on Next.js / host handlers. I found no `unhandledRejection` handler under `apps/web` or `packages`, so I cannot verify it here.
   - **Required change:** in all three sites, replace `forEach(async …)` with `await Promise.all(bookingRefsFiltered.map(async …))` inside the existing `try`. In `bookings.tsx`, add the same `try/catch` + `logger.error` pattern the other two use, or explicitly decide to let the mutation fail.
   - FR-4's wording is fine. The Problem Statement and Risk 1 must be corrected to "pre-existing unawaited deletes, plus a new loss of sync-error handling". The PRD should not present this as a regression that the diff introduced in delete completion.

=== S4 (Chief Engineer round-01, objection) ===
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

=== S5 (Chief Engineer round-01, objection) ===
3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.**
   - The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   - I found no test of `getCalendar`, `videoClient`, `handleCancelBooking`, the `reschedule` files, or `handlePayment`/`deletePayment`.
   - **Required change:** T-1…T-5 must be written and green before merge, with these specifics:
     - T-3 asserts on a rejection *from `getCalendar`*, not only from `deleteEvent`, because that is the actual regression in objection 1.
     - Each test stubs `appStore` entries as resolved promises, so the tests also pin the new contract.

=== S6 (Chief Engineer round-01, objection) ===
4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.**
   - Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   - So all 28 app modules still load on the first import. Nothing in the checkout shows a cold-start or bundle benefit.
   - A new failure mode also appears: if any app module throws during evaluation, the rejection is unhandled until someone awaits that key. If nobody awaits it, it stays unhandled.
   - **Required change:** the PRD must state the goal (lazy loading vs. code-splitting vs. something else) and pick one design:
     - (a) thunks `key: () => import("./x")`, with every `await appStore[k]` becoming `await appStore[k]?.()`; or
     - (b) keep eager promises, drop any "lazy/on-demand" claim, and attach a `.catch` / log per entry.
   - The draft's FR text currently allows either ("or awaiting all resulting promises safely"), which cannot be tested.
   - Whatever metric backs the goal (cold start, bundle size) needs a named measurement method, or it is not an NFR.

=== S7 (Chief Engineer round-01, objection) ===
5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.**
   - `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   - The `performance.mark` calls in `CalendarManager.ts:143,168` time `getAvailability` over the network, not adapter resolution. A 5 ms change cannot be told apart from third-party API variance with that instrument, and there is no baseline.
   - **Required change:** either drop the numeric targets, or specify a benchmark harness: stubbed adapters, N iterations, baseline recorded on 9d7b693, run in CI. Given objection 4, the sequential `await` inside `for…of` costs only microtasks once the promises have settled, so I recommend dropping NFR-2.

=== S8 (Chief Engineer round-01, objection) ===
6. **Toolchain checks were not run (contract item 2).**
   - There is no `node_modules` in this worktree, so I could not run `tsc`, ESLint or Jest.
   - One spot needs checking in particular. `"lib" in calendarApp` / `"PaymentService" in paymentApp.lib` now narrows over `Awaited<Promise<typeof import(...)>>` unions. The cast `appStore[x as keyof typeof appStore]` on an `undefined` `dirName` is only safe because `await undefined` resolves.
   - **Required change:** `yarn type-check`, `yarn lint` and the Jest suite must be green on the final commit, with the output attached to the PRD before approval.

**Corrections to the draft**

=== S9 (Chief Engineer round-01, notes) ===
**Notes (not objections)**
- Risk 3 (`CalendarManager.ts:28` calls `getCalendar` before the `variant` check) is wasteful but harmless. In that one case the promise is dropped, and a failure there would be an unhandled rejection. Moving the check is a cheap fix.
- The S-03 §6 doc drift at `apps/docs/pages/developer/app-store.mdx:43,56` should be resolved in the same change once objection 4 settles the format.
- The comment "until virtual calendar is done" (`vital/lib/reschedule.ts:116`, `bookings.tsx:545`) cannot be verified here and does not affect objection 1.

=== S10 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft follows Rulings 1–6. I checked it against the code at `b188954`. The reschedule loops, the payment sites and the `getCalendarCredentials` guard are described correctly. Two errors remain. Fixing the first changes what gets built and tested. The second is a false statement about this repository that would go into the approved PRD.

=== S11 (Chief Engineer round-02, objection) ===
1. **FR-5, Risk 2 and Executive Summary item 2 tell the developer to pass the wrong event IDs in the recurring-cancel fix.**
   - **What the draft says:** push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise.
   - **Why that is wrong:** in this function, `uid` and `externalCalendarId` belong to the outer booking reference, taken from `bookingCalendarReference` at `packages/features/bookings/lib/handleCancelBooking.ts:444`.
   - **What the code actually does:** the recurring loop at `:462-468` declares its own `uid` and `externalCalendarId` for each booking in the series (`const { uid, externalCalendarId } = bookingRef;` at `:465`, where `bookingRef = updBooking.references.find(...)` at `:463`).
   - **Effect if built as written:** the first occurrence's event is deleted N times. The other occurrences in the series stay on the external calendar. That is a new defect on top of the original one.
   - **Required change:**
     - Rewrite FR-5 to say: for each `_calendar` credential, `await getCalendar(credential)`. Then, for each `updBooking` with a `_calendar` reference, push `calendar?.deleteEvent(bookingRef.uid, evt, bookingRef.externalCalendarId)` into `apiDeletes`. This is the promise itself, not its awaited value.
     - Use a `for…of` loop instead of `.forEach(async …)`.
     - Keep `await Promise.all(apiDeletes)` at `:617`.
     - Make the same wording change in Risk 2 and Executive Summary item 2.
     - Extend T-4: with a series of at least 2 occurrences, assert that `deleteEvent` is called once per occurrence with that occurrence's `bookingRef.uid` and `externalCalendarId`, and that every call settles before `:652` resolves.

=== S12 (Chief Engineer round-02, objection) ===
2. **The "Unverified Claims" section is factually wrong.**
   - **What the draft says:** Claim 1 says the comment "until virtual calendar is done" is "Not present in this checkout".
   - **What is actually there:** the comment `// This can set previous time as available, until virtual calendar is done` is at:
     - `packages/app-store/vital/lib/reschedule.ts:116`
     - `packages/app-store/wipemycalother/lib/reschedule.ts:116`
     - `packages/trpc/server/routers/viewer/bookings.tsx:545`
   - **Why it matters:** S-03 Documentation §6 forbids docs that mislead.
   - **Required change:** say the comment is present at those three lines. Say it describes a known limitation (deleting the external event frees the slot before the reschedule is done). It does not show that any deletion is handled elsewhere. FR-4 and T-3 make the deletions awaited no matter what the comment says.

Checked and correct (no objection):

=== S13 (Chief Engineer round-02, notes) ===
Notes (not objections):
- With `.catch` added to each `appStore` entry, a module that fails to load resolves to `undefined`. Callers then hit the existing "not implemented" warn and return `null`. T-1 or T-5 should pin that fallback.

=== S14 (Chief Architect tiebreak-01) ===
The objections turn on whether the diff introduced the fire-and-forget paths or only changed how errors surface. I will check those call sites against main and this branch before ruling.RULING 1: STANDS — S-02 Coding Practices §5 and Outcome-Wrapped Guards: the pre-change `forEach` already discarded `deleteEvent`, and the new `async` callback turns `getCalendar` failures (including `CalendarService` construction) into unhandled rejections that the vital/wipemycalother `try` and the `requestReschedule` caller never see. Rewrite the Problem Statement and Risk 1 as pre-existing unawaited deletes plus this new loss of synchronous-error handling, and replace all three loops with `await Promise.all(bookingRefsFiltered.map(async …))`, propagating rejection so `requestReschedule` fails closed while the two `reschedule.ts` handlers keep their existing `try`/`logger.error`.

RULING 2: STANDS — The recurring `.forEach(async …)` is unchanged context and this diff only adds `await getCalendar`, so FR-5 is an opportunistic fix of a defect already on `9d7b693` (Root-Cause Closures while these lines are open). S-02 Coding Practices §5 and §6: push each `deleteEvent` promise before `Promise.all(prismaPromises.concat(apiDeletes))`, replace the bare `await apiDeletes` with `await Promise.all(apiDeletes)`, and T-4 must fail on `9d7b693` and on `b188954` and pass only after that fix.

RULING 3: STANDS — S-02 Coding Practices §6, at payment and calendar blast radius (Proportionality): T-1 through T-5 must be written and green on the merge commit, because `tests/config/singleton.ts` auto-mocks `@calcom/core/CalendarManager` and no test executes `getCalendar`, `videoClient`, the reschedule paths, `handleCancelBooking`, or the payment helpers. T-3 must assert a rejection raised by `getCalendar` itself, and every test must stub `appStore` entries as promises so the suite pins the new contract.

RULING 4: STANDS — S-02 Coding Practices §5: every `import("./…")` in the `appStore` object literal starts when `@calcom/app-store` is first imported, and a rejection on a key nobody awaits is unhandled. ISO/IEC/IEEE 29148 and S-03 Documentation §6: the PRD must commit to exactly one of (a) `key: () => import("./…")` invoked as `await appStore[k]()` or (b) eager promises with a `.catch` log on every entry and no lazy-load claim, and `apps/docs/pages/developer/app-store.mdx` must match that choice; a load-time or bundle goal without a named measurement command is not an NFR.

RULING 5: STANDS — Verifiable Telemetry: `performance.mark("getBusyCalendarTimesStart")` runs after calendar resolution and times `getAvailability`, and `getVideoAdapters` has no mark, so the ≤5 ms p95 figures are not SLIs for this change. Drop NFR-2 and that guardrail; a numeric target may return only with a stubbed N-iteration harness, a recorded `9d7b693` baseline, and a CI run (ISO/IEC/IEEE 29148).

RULING 6: STANDS — Evidence Over Rhetoric and S-02 Coding Practices §6: approval requires the attached green output of `yarn type-check`, `yarn lint`, and the Jest suite on the final commit. Any failure, including `"lib" in app` / `"PaymentService" in app.lib` narrowing over the `Awaited` dynamic-import union, blocks ship until that command is green; an empty `node_modules` does not pass the gate.

SUMMARY: Withhold ship of b188954 until the reschedule and recurring-cancel paths await every delete and preserve fail-closed errors, the PRD tells that history truthfully and locks one testable appStore design, the 5 ms targets are removed or actually measured, and type-check, lint, and T-1–T-5 are green.

=== S15 (Lead PM final draft (plan-v2.md)) ===
# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` ("Async import of the appStore packages") replaces static namespace imports in `packages/app-store/index.ts` with dynamic `import()` promises and updates calendar, video, payment, and booking callers across 12 files to `await` app module resolution. **Verdict: Do not ship as-is.** Converting `forEach` callbacks to `async` in three reschedule paths turns synchronous `getCalendar` errors into unhandled promise rejections, pre-existing unawaited deletes in reschedule and recurring-cancellation flows remain open on modified lines, eager `import()` entries in `appStore` lack rejection handlers, and zero tests or toolchain runs verify the changed code paths.

## Problem Statement & Impact
`packages/app-store/index.ts:1-63` (on `main` `9d7b69303287b1005c15102f9f55fb1c68d653df`) statically imported all 28 app packages. Commit `b188954` converts `appStore` values to `import("./...")` promises (`packages/app-store/index.ts:3-30`) and makes `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9`), `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21,38,142`) asynchronous. However:
1. In `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `deleteEvent`/`deleteMeeting` promises inside `forEach` were already unawaited on `main`, and making the callback `async` causes synchronous `getCalendar` throws (e.g., `new CalendarService(credential)` failing on a bad key) to become unhandled rejections that bypass `try/catch` in `reschedule.ts` and let `requestReschedule` succeed instead of failing closed.
2. In `packages/features/bookings/lib/handleCancelBooking.ts:458-470`, recurring cancellation already used an unawaited `.forEach(async ...)` and bare `await apiDeletes` (`:617`) on `main`; editing line 461 without fixing the loop leaves recurring `deleteEvent` calls unawaited when `Promise.all` runs (`:652`).
3. In `packages/app-store/index.ts:3-30`, all 28 `import("./...")` calls still start eagerly on module load; if an unawaited app module rejects during evaluation, the rejection is unhandled.

## Solution & Scope
- **In Scope**:
  1. Keep eager `import("./...")` promises in `packages/app-store/index.ts:3-30` with a `.catch` logger per entry and update `apps/docs/pages/developer/app-store.mdx:43,56` to match.
  2. Async `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) and callers in `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts:488`, `packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/app-store/vital/lib/reschedule.ts:128`, `packages/app-store/wipemycalother/lib/reschedule.ts:128`, and `packages/trpc/server/routers/viewer/bookings.tsx:556`.
  3. Replace `forEach(async ...)` in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and recurring cancel (`handleCancelBooking.ts:458-470,617`) so all deletes and rejections are awaited.
  4. Async `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21-217`) and `await appStore[...]` in payment handlers (`deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, `bookings.tsx:967`).
- **Out of Scope**:
  - Converting `appStore` to lazy thunks `() => import("./...")` or refactoring direct sub-path imports (`videoClient.ts:5`, `EventManager.ts:7`).
  - Splitting pre-existing >250-line files (`CalendarManager.ts`, `EventManager.ts`, `handleCancelBooking.ts`, `handleNewBooking.ts`, `bookings.tsx`).

## User Journeys & Jobs-to-be-Done
1. **Booking & Availability**: Calendar and video adapters resolve via `Promise` before availability, creation, or update calls (`CalendarManager.ts:48,142,233,284,335`, `EventManager.ts:488`, `videoClient.ts:38-206`).
2. **Rescheduling & Cancellation**: Reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and cancellation (`handleCancelBooking.ts:240-652`) await all calendar/video deletions and handle `getCalendar` failures deterministically.
3. **Payments**: Payment handlers (`handlePayment.ts:26`, `deletePayment.ts:16`, `handleCancelBooking.ts:589`, `bookings.tsx:967`) await `appStore` resolution before instantiating `PaymentService`.

## Success Metrics
- **North Star Metric**: 100% of external calendar/video delete promises in touched reschedule and cancellation paths awaited prior to handler completion (baseline: 0% in 3 reschedule loops and 1 recurring-cancel loop on `9d7b693`/`b188954` → target: 100% verified by T-3 and T-4).
- **Guardrail Metrics**:
  - Zero `UnhandledPromiseRejection` events from `appStore`, `getCalendar`, `deleteEvent`, or `deleteMeeting` in unit/integration tests T-1–T-5.
  - Zero errors in `yarn type-check`, `yarn lint`, and `yarn test`.
- **Prioritization (WSJF)**: Highest priority before merge due to high cost of delay (unhandled rejections on Node ≥18 (`package.json:119`) and unawaited calendar/video deletes) divided by minimal fix effort across 5 files.

## Risks & Mitigations
- **Risk 1 — Loss of sync-error handling & unawaited deletes in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Pre-existing unawaited deletes plus new unhandled rejections when `getCalendar` throws. **Mitigation**: Use `await Promise.all(bookingRefsFiltered.map(async ...))`; keep `try`/`logger.error` in both `reschedule.ts` files and let `requestReschedule` (`bookings.tsx:553`) fail closed.
- **Risk 2 — Pre-existing unawaited recurring cancellation (`handleCancelBooking.ts:458-470,617`)**: `.forEach(async ...)` pushes resolved values after `Promise.all` (`:652`), and `:617` awaits an array directly. **Mitigation**: Await `getCalendar` per credential and push each `calendar?.deleteEvent(...)` promise into `apiDeletes` before `await Promise.all(apiDeletes)` (`:617`) and `await Promise.all(prismaPromises.concat(apiDeletes))` (`:652`).
- **Risk 3 — Unawaited promises in `appStore` (`packages/app-store/index.ts:3-30`) and `getCalendarCredentials` (`CalendarManager.ts:28-29`)**: Unawaited failing imports or non-calendar `getCalendar` calls cause unhandled rejections. **Mitigation**: Attach a `.catch` logger to each `appStore` promise and check `app.variant === "calendar"` before calling `getCalendar(credential)` in `CalendarManager.ts:28-29`.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1**: Rewrite reschedule loops with `await Promise.all(bookingRefsFiltered.map(async ...))`; `requestReschedule` fails closed while `vital`/`wipemycalother` log in `try/catch`.
- **Ruling 2**: Fix pre-existing recurring-cancel `.forEach(async ...)` and `await Promise.all(apiDeletes)` in `handleCancelBooking.ts:458-470,617`; T-4 must fail on `9d7b693` and `b188954` before the fix.
- **Ruling 3**: Implement T-1–T-5 stubbing `appStore` entries as promises; T-3 must test `getCalendar` rejection.
- **Ruling 4**: Lock eager `import("./...")` promises with `.catch` logging in `packages/app-store/index.ts:3-30`, drop lazy-load claims, and update `apps/docs/pages/developer/app-store.mdx:43,56`.
- **Ruling 5**: Drop unmeasured 5 ms latency NFR/guardrail.
- **Ruling 6**: Require green `yarn type-check`, `yarn lint`, and `yarn test` output before approval.

---

# PRD

## Verified Baseline
- **Base Commit**: `9d7b69303287b1005c15102f9f55fb1c68d653df` (`main`)
- **PR Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`pr`)
- **Modified Files (12)**: `packages/app-store/index.ts:1-33`, `packages/app-store/_utils/getCalendar.ts:9-23`, `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/core/CalendarManager.ts:23-56,135-145,228-235,277-286,330-341`, `packages/core/EventManager.ts:483-490`, `packages/core/videoClient.ts:21-41,52,111,142-152,162,185,206`, `packages/features/bookings/lib/handleCancelBooking.ts:240-272,448-484,589-596`, `packages/features/bookings/lib/handleNewBooking.ts:884-894`, `packages/lib/payment/deletePayment.ts:16-24`, `packages/lib/payment/handlePayment.ts:26-32`, `packages/trpc/server/routers/viewer/bookings.tsx:550-567,967-974`.

## Functional Requirements
- **FR-1 (`appStore` Promise Map & Docs)**: `packages/app-store/index.ts:3-30` MUST export `appStore` with `import("./<app>")` promises that each attach a `.catch` error logger, and `apps/docs/pages/developer/app-store.mdx:43,56` MUST document adding `import("./<app>")` entries to `appStore`.
  - *Given* `@calcom/app-store` is imported, *When* an app entry rejects while unawaited, *Then* its `.catch` handler logs the error without an `UnhandledPromiseRejection`.
- **FR-2 (Calendar Resolution & `CalendarManager`)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) MUST `await appStore[...]` and return `Promise<Calendar | null>`. `CalendarManager.ts` callers (`:48,142,233,284,335`), `EventManager.ts:488`, and `handleNewBooking.ts:888` MUST `await getCalendar(credential)`, and `getCalendarCredentials` (`CalendarManager.ts:28-29`) MUST check `app.variant === "calendar"` before calling `getCalendar(credential)`.
  - *Given* a non-calendar credential in `getCalendarCredentials`, *When* it executes, *Then* `getCalendar` is not called.
- **FR-3 (`videoClient` Async Propagation)**: `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), `getBusyVideoTimes` (`:38`), and `deleteMeeting` (`:142`) MUST be `async` and awaited by all `videoClient.ts` callers (`:52,111,162,185,206`).
  - *Given* video credentials, *When* any exported `videoClient` function runs, *Then* `getVideoAdapters` resolves before adapter methods execute.
- **FR-4 (Awaited Reschedule Deletions & Fail-Closed Error Handling)**: `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))`.
  - *Given* `getCalendar` or `deleteEvent`/`deleteMeeting` rejects during reschedule, *When* `vital`/`wipemycalother` `Reschedule` runs, *Then* the `try/catch` logs via `logger.error`; *When* `requestReschedule` (`bookings.tsx:553`) runs, *Then* the mutation rejects (fails closed) before sending reschedule emails.
- **FR-5 (Opportunistic Fix of Pre-Existing Recurring Cancel Defect)**: `handleCancelBooking.ts:458-470` MUST await `getCalendar(credential)` for each `_calendar` credential, push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise into `apiDeletes` before `:617` and `:652`, and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
  - *Given* a recurring booking cancelled with `allRemainingBookings: true`, *When* `handleCancelBooking` runs, *Then* all recurring `deleteEvent` promises settle before `:617`/`:652` complete.
- **FR-6 (Payment App Resolution)**: `deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, and `bookings.tsx:967` MUST `await appStore[...]` before checking `"lib" in paymentApp && "PaymentService" in paymentApp.lib`.
  - *Given* a valid payment credential, *When* payment handling, deletion, or refund runs, *Then* `PaymentService` resolves and executes.

## Non-Functional Requirements
- **NFR-1 (Reliability)**: 0 `UnhandledPromiseRejection` events across all `appStore`, `getCalendar`, and `deleteMeeting` paths on Node ≥18 (`package.json:119`).
- **NFR-2 (Toolchain Verification Gate)**: `yarn type-check`, `yarn lint`, and `yarn test` MUST exit with code 0 on the final commit, with output attached prior to approval.
- **NFR-3 (Performance, Accessibility & i18n)**: N/A: Backend async wiring with no UI/i18n surface and no lazy-load or latency claim.

## Invariants & Architecture Compliance
- All callers of `getCalendar`, `deleteEvent`, `getBusyVideoTimes`, and `deleteMeeting` treat return values as `Promise` instances.

## Engineering Standards Compliance
- **S-01 (`01-architecture.md` §2)**: Cross-package imports use `@calcom/app-store` public entry points.
- **S-02 (`02-coding-practices.md` §3, §5, §6)**: Fixes S-02 §5 boundary error-handling defects in `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460,617`; satisfies S-02 §6 with unit/integration tests T-1–T-5. Pre-existing >250-line files are not expanded.
- **S-03 (`03-documentation.md` §6)**: Updates `apps/docs/pages/developer/app-store.mdx:43,56` alongside `packages/app-store/index.ts`.

## Standards & Compliance
- **Security, Privacy & Rollback**: Credential stripping in `CalendarManager.ts:49-56` (`cleanIntegrationKeys`) is preserved; single-commit `git revert` with no schema changes.

## Test Plan
All tests MUST stub `appStore` entries as promises and run green in Jest before merge:
- **T-1 (`getCalendar.test.ts` — Unit)**: Verifies `await getCalendar(credential)` resolves `CalendarService`, handles `_other_calendar`, and `getCalendarCredentials` skips non-calendar variants (`getCalendar.ts:9-23`, `CalendarManager.ts:28-29`).
- **T-2 (`videoClient.test.ts` — Unit)**: Verifies `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await `getVideoAdapters` (`videoClient.ts:21-152`).
- **T-3 (`reschedule.test.ts` — Unit)**: Asserts that a rejection from `getCalendar` itself (and from `deleteEvent`/`deleteMeeting`) is caught and logged by `logger.error` in `vital/lib/reschedule.ts:125-139` and `wipemycalother/lib/reschedule.ts:125-139`, and fails closed (rejects the mutation before `sendRequestRescheduleEmail`) in `bookings.tsx:553-572`.
- **T-4 (`handleCancelBooking.test.ts` — Integration)**: Verifies recurring cancellation (`allRemainingBookings: true`, `handleCancelBooking.ts:453-470,617,652`) awaits all `deleteEvent` promises before resolving. Must fail on `9d7b693` and `b188954` and pass after FR-5.
- **T-5 (`payment.test.ts` — Unit)**: Verifies `handlePayment` (`handlePayment.ts:26`) and `deletePayment` (`deletePayment.ts:16`) await `appStore[dirName]` and invoke `PaymentService`.

## Traceability
| Requirement | Verification |
| --- | --- |
| FR-1, FR-2 | T-1, `yarn type-check`, `yarn lint` |
| FR-3 | T-2 |
| FR-4, NFR-1 | T-3 |
| FR-5, NFR-1 | T-4 |
| FR-6, NFR-2 | T-5, `yarn type-check`, `yarn lint`, `yarn test` |

## Observability & Operability
- Existing loggers (`CalendarManager` in `getCalendar.ts:7`, `[lib] videoClient` in `videoClient.ts:16`, `logger.error` in `vital/lib/reschedule.ts:137` and `wipemycalother/lib/reschedule.ts:137`) plus `.catch` logging on `packages/app-store/index.ts:3-30` surface integration and module-load failures.

## Rollout, Flagging & Rollback
- **Rollout**: Merge only after FR-1 through FR-6 and T-1 through T-5 are implemented and green output of `yarn type-check`, `yarn lint`, and `yarn test` is attached.
- **Rollback**: `git revert` of the merge commit (stateless, zero migrations).

## Dependencies & Supply Chain
N/A: No `package.json` or `yarn.lock` changes in `b188954d18b46aa107f071d67f428d321a347140`.

## Unverified Claims
- **Claim 1 (Comments in `vital/lib/reschedule.ts:116`, `wipemycalother/lib/reschedule.ts:116`, `bookings.tsx:545`: "until virtual calendar is done")**: Not present in this checkout; deletions are awaited directly via FR-4 and verified by T-3.

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` entries to `import("./...")` promises and updates 12 files to `await` app resolution. **Withhold ship until four required changes are completed and verified:**
1. **Reschedule Error Handling & Awaited Deletes (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Replace `forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` so `getCalendar` and delete rejections are caught by `try/catch` in `reschedule.ts` and fail closed in `requestReschedule`.
2. **Opportunistic Fix of Recurring Cancellation (`handleCancelBooking.ts:458-470,617`)**: Push each recurring `calendar?.deleteEvent` promise into `apiDeletes` before `:617`/`:652` and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
3. **Safe Eager Promise Map & Docs (`packages/app-store/index.ts:3-30`, `CalendarManager.ts:28-29`, `apps/docs/pages/developer/app-store.mdx:43,56`)**: Attach `.catch` logging to each `appStore` promise, guard `getCalendar` behind `app.variant === "calendar"`, and update developer docs.
4. **Tests & Toolchain Gate**: Add unit/integration tests T-1–T-5 (stubbing `appStore` entries as promises) and attach green `yarn type-check`, `yarn lint`, and `yarn test` output.

=== S16 (council review summary, finding credited to Chief Engineer) ===
1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.** (`packages/app-store/vital/lib/reschedule.ts:125-129`)  
   On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   _Chief Engineer, round 1_

=== S17 (council review summary, finding credited to Chief Engineer) ===
2. **The draft's FR-5 claim that this diff breaks recurring cancellation (`handleCancelBooking.ts:458-470`) is incorrect; that defect is pre-existing.** (`handleCancelBooking.ts:458-470`)  
   On main (`9d7b693` `handleCancelBooking.ts:458-470`), the code was already `.forEach(async (credential) => { … const deletedEvent = await calendar?.deleteEvent(...); apiDeletes.push(deletedEvent); })`.
   _Chief Engineer, round 1_

=== S18 (council review summary, finding credited to Chief Engineer) ===
3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.** (`tests/config/singleton.ts:7`)  
   The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   _Chief Engineer, round 1_

=== S19 (council review summary, finding credited to Chief Engineer) ===
4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.** (`packages/app-store/index.ts:3-30`)  
   Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.** (`videoClient.ts:21-36`)  
   `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
