# Response to Objections

1. **Objection 1 & Ruling 1 (Adopted)**: Agreed. On `main` (`9d7b693`), `bookingRefsFiltered.forEach(...)` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` already discarded the promises returned by `calendar?.deleteEvent` and `deleteMeeting`. The new regression introduced by `b188954` is that marking the `forEach` callbacks `async` converts synchronous exceptions inside `getCalendar(credential)` (such as `new CalendarService(credential)` failing on a malformed key) into unhandled rejections that bypass the surrounding `try/catch` (`logger.error`) in both `reschedule.ts` files and fail to reject the `requestReschedule` mutation in `bookings.tsx`. Problem Statement, Risk 1, and FR-4 are updated to state this accurately and require `await Promise.all(bookingRefsFiltered.map(async ...))` in all three sites, preserving `try`/`logger.error` in both `reschedule.ts` files while letting `requestReschedule` fail closed.
2. **Objection 2 & Ruling 2 (Adopted)**: Agreed. On `main` (`9d7b693`), `packages/features/bookings/lib/handleCancelBooking.ts:458-470` already used `.forEach(async (credential) => ...)` and `await apiDeletes` (`:616`, `:617` on `b188954`). Problem Statement, Risk 2, FR-5, and T-4 now explicitly label this as an opportunistic fix of a pre-existing defect while these lines are open: each `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise (not its resolved value) must be pushed into `apiDeletes` before `:617`/`:652`, `:617` must be `await Promise.all(apiDeletes)`, and T-4 must fail on both `9d7b693` and `b188954` before the fix.
3. **Objection 3 & Ruling 3 (Adopted)**: Agreed. Because `tests/config/singleton.ts:7` auto-mocks `@calcom/core/CalendarManager` and no test exercises the modified paths, FRs and the Test Plan now mandate that T-1 through T-5 be implemented and green before merge, stubbing `appStore` entries as promises and asserting in T-3 that a rejection from `getCalendar` itself is caught in `reschedule.ts` and fails closed in `requestReschedule`.
4. **Objection 4 & Ruling 4 (Adopted)**: Agreed. The PRD locks option (b): `packages/app-store/index.ts:3-30` keeps eager `import("./...")` promises (preserving the `await appStore[k]` caller contract across the diff), drops any lazy/on-demand load claim, attaches a `.catch` error logger to each entry so unawaited keys cannot trigger `UnhandledPromiseRejection`, and updates `apps/docs/pages/developer/app-store.mdx:43,56` to match.
5. **Objection 5 & Ruling 5 (Adopted)**: Agreed. `performance.mark("getBusyCalendarTimesStart")` (`CalendarManager.ts:143,168`) measures network `getAvailability` after calendar resolution, and `getVideoAdapters` has no timing mark. NFR-2 and the 5 ms p95 guardrail metric are removed.
6. **Objection 6 & Ruling 6 (Adopted)**: Agreed. No `node_modules` exists in this worktree. Rollout and NFR-2 now require attached green output of `yarn type-check`, `yarn lint`, and `yarn test` (including TypeScript narrowing of `"lib" in app` and `"PaymentService" in paymentApp.lib` over `Awaited` dynamic-import unions) on the final commit before merge approval.

=== REVISED DOCUMENT ===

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