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
