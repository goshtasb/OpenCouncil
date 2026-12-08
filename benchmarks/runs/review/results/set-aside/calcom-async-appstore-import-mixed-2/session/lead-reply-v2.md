# Response to Objections

1. **Objection 1 (Adopted per RULING 1 & R1)**: Rewrote the Executive Summary, Problem Statement, and Risks to distinguish regressions introduced by `b188954` (converting `getCalendar` from synchronous throw to async rejection inside `.forEach(async ...)` at `vital/lib/reschedule.ts:128`, `wipemycalother/lib/reschedule.ts:128`, and `bookings.tsx:556`, plus adding an extra `await` inside `handleCancelBooking.ts:458-470`) from pre-existing discarded-promise patterns in base `9d7b693`. Updated FR-3 and its test to force a `CalendarService` constructor throw (`packages/lib/CalendarService.ts:95`), assert `try/catch` / mutation error handling observes it, and assert zero `unhandledRejection` events.
2. **Objection 2 (Adopted per RULING 2 & R1)**: Removed the pre-existing `await apiDeletes` (`handleCancelBooking.ts:617`) fix from FR-2 (recorded as a non-blocking follow-up) while retaining `handleCancelBooking.ts:458-470` and the three reschedule loops in the merge gate per R1.
3. **Objection 3 (Adopted per RULING 3)**: Removed the claim that eager `import()` in `packages/app-store/index.ts:3-30` is a defect and dropped the lazy-thunk mandate, noting consistency with `packages/app-store/apps.server.generated.ts:6-8`.
4. **Objection 4 (Adopted per RULING 4)**: Deleted the unquantified "O(1) batch wait" NFR-2 and removed the `getVideoAdapters` `Promise.all` mandate.
5. **Objection 5 (Adopted per RULING 5)**: Restated FR-4 strictly as a correctness requirement on `packages/core/CalendarManager.ts:28-29` so `getCalendar(credential)` is never called for non-`"calendar"` variants (preventing unawaited rejecting promises), added a rejection test, and dropped `handleCancelBooking.ts:452`.
6. **Objection 6 (Adopted per RULING 6)**: Added `yarn type-check` and `yarn lint` to the merge gate, specified co-located test paths (`02 Coding Practices §6`), mocked `appStore` entries as `Promise.resolve({ lib: ... })`, and defined NFR-1 verification via a `process.on("unhandledRejection")` spy asserting 0 calls.

=== REVISED DOCUMENT ===

# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `@calcom/app-store` (`packages/app-store/index.ts:1-33`) from static imports to dynamic `import("./...")` promises (matching `packages/app-store/apps.server.generated.ts:6-8`) and updates calendar, video, payment, and booking callers to `await` resolution. **It must not ship as is.** Making `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) `async` introduces unhandled-rejection regressions across four `.forEach(async ...)` loops (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `packages/features/bookings/lib/handleCancelBooking.ts:458-470`) and creates unawaited `getCalendar` promises for non-calendar credentials in `packages/core/CalendarManager.ts:28-29`.

## Problem Statement & Impact
In base `9d7b693`, `getCalendar` executed synchronously: if a `CalendarService` constructor threw (e.g., `JSON.parse(symmetricDecrypt(credential.key, ...))` at `packages/lib/CalendarService.ts:95`, called at `getCalendar.ts:22`), it threw synchronously out of `.forEach` and was caught by `try/catch` (`vital/lib/reschedule.ts:124-139`, `wipemycalother/lib/reschedule.ts:124-139`) or failed the tRPC mutation (`bookings.tsx:553-567`) before sending reschedule emails (`bookings.tsx:570`). Converting those callbacks to `async` turns constructor throws into unhandled rejections on Node 18 (`.nvmrc` = `v18`), while adding `await getCalendar(credential)` inside the pre-existing `forEach(async ...)` at `handleCancelBooking.ts:461` delays `deleteEvent` past `Promise.all(prismaPromises.concat(apiDeletes))` (`line 652`). Additionally, `CalendarManager.ts:28-29` now creates a `getCalendar` promise before checking `app.variant === "calendar"`, leaving non-calendar rejections unawaited.

## Solution & Scope
- **In Scope**:
  - Async `appStore` resolution in `packages/app-store/index.ts:1-33`, `getCalendar.ts:9-15`, `CalendarManager.ts:28-335`, `EventManager.ts:488`, `videoClient.ts:21-206`, `deletePayment.ts:16`, `handlePayment.ts:26`, `handleNewBooking.ts:888`, `handleCancelBooking.ts:243-589`, `bookings.tsx:553-967`, `vital/lib/reschedule.ts:125-134`, and `wipemycalother/lib/reschedule.ts:125-134`.
  - Remediating the four modified `.forEach(async ...)` loops and the unawaited promise in `CalendarManager.ts:28-29`.
- **Out of Scope**:
  - Converting `packages/app-store/index.ts:3-30` to lazy thunks.
  - Pre-existing follow-ups outside R1: `await apiDeletes` (`handleCancelBooking.ts:617`), branch ordering (`handleCancelBooking.ts:452`), and `console.warn` formatting (`deletePayment.ts:18`, `handlePayment.ts:28`, `handleCancelBooking.ts:591`, `bookings.tsx:969`).

## User Journeys & Jobs-to-be-Done
- **Booker / Attendee**: Cancelling or rescheduling a booking (`handleCancelBooking.ts:243-589`, `bookings.tsx:553-567`) awaits external calendar/video deletions without unhandled rejections.
- **Organizer**: Viewing connected calendars (`CalendarManager.ts:38-115`) resolves calendar adapters without leaking credentials or floating promises.

## Success Metrics
- **North Star Metric**: 100% of `getCalendar`, `deleteEvent`, and `deleteMeeting` promises in modified flows are awaited before handler completion (0 calls to `process.on("unhandledRejection")` spy).
- **Guardrail Metrics**: `yarn type-check` and `yarn lint` exit with code 0; 0 regressions in calendar/video adapter resolution.
- **Prioritization (WSJF)**: High cost of delay (Node 18 process termination on unhandled rejections and orphaned calendar events) divided by minimal job size (fixing 5 call sites and adding co-located tests).

## Risks & Mitigations
- **Sync Throws Becoming Unhandled Rejections (New in `b188954`)**: `getCalendar` rejections inside `.forEach(async ...)` bypass `try/catch` in `vital/lib/reschedule.ts:124-139`, `wipemycalother/lib/reschedule.ts:124-139`, and `bookings.tsx:553-567`. *Mitigation*: Replace `.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))`.
- **Delayed Deletion in Recurring Cancel (`handleCancelBooking.ts:458-470`)**: Pre-existing `.forEach(async ...)` worsened by `await getCalendar(credential)` at `line 461`. *Mitigation*: Replace with `for...of` or `Promise.all` pushing `deleteEvent` promises to `apiDeletes` before `line 652`.
- **Floating Non-Calendar Promise (`CalendarManager.ts:28-29`)**: `getCalendar(credential)` runs before `app.variant === "calendar"`. *Mitigation*: Call `getCalendar(credential)` only when `app.variant === "calendar"`.

## Key Assumptions & Chief Architect Rulings
- **R1 & RULINGS 1–6**: Defects on lines modified by this diff that alter side-effect timing or error observers (`vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, `bookings.tsx:553-567`, `handleCancelBooking.ts:458-470`, `CalendarManager.ts:28-29`) block merge. Unchanged defects (`handleCancelBooking.ts:617`) are non-blocking follow-ups.

---

# PRD

## Verified Baseline
- **Head Commit**: `b188954d18b46aa107f071d67f428d321a347140` against base `9d7b693` (12 modified files).

## Functional Requirements
- **FR-1 (Async App-Store Resolution)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-15`), `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), and payment handlers (`packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, `packages/trpc/server/routers/viewer/bookings.tsx:967`) MUST `await` the module promise from `packages/app-store/index.ts:1-33` before checking `"lib" in app`.
  - *Given* a credential for a calendar, video, or payment app, *When* the factory runs, *Then* it resolves the `appStore` promise and instantiates the service.
- **FR-2 (Recurring Cancel `apiDeletes` Population)**: `packages/features/bookings/lib/handleCancelBooking.ts:458-470` MUST replace `.forEach(async ...)` with `for...of` or `Promise.all` that awaits `getCalendar(credential)` and pushes each `calendar.deleteEvent(uid, evt, externalCalendarId)` promise onto `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` runs at `line 652`.
  - *Given* a recurring booking cancellation (`allRemainingBookings: true`), *When* `handleCancelBooking` runs, *Then* every `deleteEvent` promise is in `apiDeletes` when `Promise.all` executes at `line 652`.
- **FR-3 (Reschedule Promise Wrapping & Error Observation)**: `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` returning each `deleteEvent` / `deleteMeeting` promise into `Promise.all` inside the enclosing `try` (or mutation handler).
  - *Given* a reschedule where `CalendarService` constructor throws (`packages/lib/CalendarService.ts:95`) or `deleteEvent` rejects, *When* reschedule runs, *Then* the enclosing `try/catch` (`vital:124-139`, `wipemycalother:124-139`) or tRPC handler catches the rejection with 0 `unhandledRejection` events.
- **FR-4 (No Unawaited Non-Calendar Promises)**: `packages/core/CalendarManager.ts:28-29` MUST NOT call `getCalendar(credential)` unless `app.variant === "calendar"`.
  - *Given* a credential whose `app.variant !== "calendar"` that would reject in `getCalendar`, *When* `getCalendarCredentials` and `getConnectedCalendars` run, *Then* `getCalendar` is not called for that credential and 0 `unhandledRejection` events occur.

## Non-Functional Requirements
- **NFR-1 (Zero Unhandled Rejections)**: 0 invocations of a `process.on("unhandledRejection", spy)` listener across all unit and integration tests when `getCalendar`, `CalendarService`, `deleteEvent`, or `deleteMeeting` rejects.
- **NFR-2 (Static Verification Gate)**: `yarn type-check` and `yarn lint` MUST complete with exit code 0 across all workspaces.
- **NFR-3 (Accessibility, i18n, Performance & Cost)**: `N/A: Backend module-loading refactor with no UI, locale, or measurable latency/cost change.`

## Invariants & Architecture Compliance
- `getConnectedCalendars` (`packages/core/CalendarManager.ts:48-56, 123-132`) strips `credential.key` via `cleanIntegrationKeys`.
- `deleteEvent` (`CalendarManager.ts:330-340`) and `deleteMeeting` (`videoClient.ts:142-152`) preserve `Promise<unknown>` return types.

## Engineering Standards Compliance
- **00 Manifest**: Applies `01 Architecture`, `02 Coding Practices`, and `03 Documentation`.
- **01 Architecture §2.3**: `packages/app-store/index.ts` serves as the public module map.
- **02 Coding Practices §3 (File-Size Limits)**: Five modified files exceed 250 lines (`CalendarManager.ts`: 341, `EventManager.ts`: 575, `handleCancelBooking.ts`: 687, `bookings.tsx`: 1,027, `handleNewBooking.ts`: 2,124); fixes must remain minimal in-place edits.
- **02 Coding Practices §5 (Error Handling)**: Enforced by FR-3 and FR-4 so rejections reach system-boundary `try/catch` blocks.
- **02 Coding Practices §6 (Testing Expectations)**: Co-located `*.test.ts` files adjacent to modified modules.
- **03 Documentation §6 (Documentation Maintenance)**: Update `apps/docs/pages/developer/app-store.mdx:43-56` to reflect `import("./...")` in `packages/app-store/index.ts`.

## Standards & Compliance
- **Security & Privacy**: No credential exposure changes; `CredentialPayload` remains server-only.
- **Rollback**: Stateless code change reversible via `git revert b188954d18b46aa107f071d67f428d321a347140`.

## Test Plan
All tests mock `appStore` entries as `Promise.resolve({ lib: ... })` and assert `expect(unhandledRejectionSpy).not.toHaveBeenCalled()` via `process.on("unhandledRejection", unhandledRejectionSpy)`:
- `packages/app-store/_utils/getCalendar.test.ts`: Unit test `getCalendar` resolving `CalendarService`, handling `*_other_calendar`, returning `null` for unimplemented apps, and rejecting when `CalendarService` constructor throws.
- `packages/core/CalendarManager.test.ts`: Unit test `getCalendarCredentials` + `getConnectedCalendars` verifying `getCalendar` is not called when `app.variant !== "calendar"` (even if `getCalendar` would reject).
- `packages/core/videoClient.test.ts`: Unit test `getVideoAdapters`, `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` awaiting async `appStore` entries.
- `packages/features/bookings/lib/handleCancelBooking.test.ts`: Integration test verifying recurring cancellation (`allRemainingBookings: true`) populates `apiDeletes` with `deleteEvent` promises before `Promise.all` at `line 652`.
- `packages/app-store/vital/lib/reschedule.test.ts`, `packages/app-store/wipemycalother/lib/reschedule.test.ts`, and `packages/trpc/server/routers/viewer/bookings.test.ts`: Integration tests forcing a `CalendarService` constructor throw and a `deleteEvent` rejection, asserting the reschedule `try/catch` / mutation catches them with 0 `unhandledRejection` events.

## Traceability
| Requirement | Co-Located Verification Test |
| --- | --- |
| FR-1 (`appStore` async resolution) | `packages/app-store/_utils/getCalendar.test.ts`, `packages/core/videoClient.test.ts` |
| FR-2 (Recurring `handleCancelBooking` `apiDeletes`) | `packages/features/bookings/lib/handleCancelBooking.test.ts` |
| FR-3 (`reschedule` `Promise.all` & error catching) | `packages/app-store/vital/lib/reschedule.test.ts`, `packages/app-store/wipemycalother/lib/reschedule.test.ts`, `packages/trpc/server/routers/viewer/bookings.test.ts` |
| FR-4 (Guard `getCalendar` by `app.variant`) | `packages/core/CalendarManager.test.ts` |

## Observability & Operability
- Existing `CalendarManager` (`packages/core/CalendarManager.ts:21, 143-173`) and `videoClient` (`packages/core/videoClient.ts:17`) loggers and performance marks remain unchanged.

## Rollout, Flagging & Rollback
- **Merge Gate**: `git diff main` contains no `forEach(async` at the four FR-2/FR-3 sites; `yarn type-check`, `yarn lint`, and all co-located Jest tests pass.
- **Rollback**: `git revert b188954d18b46aa107f071d67f428d321a347140`.

## Dependencies & Supply Chain
`N/A: No new dependencies or lockfile changes.`

## Unverified Claims
- `packages/features/bookings/lib/handleCancelBooking.ts:476, 503`: Comments claim legacy bookings without `credentialId` iterate all credentials; verified by testing legacy booking fixtures in `packages/features/bookings/lib/handleCancelBooking.test.ts`.
- `packages/app-store/vital/lib/reschedule.ts:116`, `packages/app-store/wipemycalother/lib/reschedule.ts:116`, `packages/trpc/server/routers/viewer/bookings.tsx:545`: Comments reference an unimplemented "virtual calendar"; deletions must be awaited in-process via FR-3.

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` to a map of `import("./...")` promises and updates calendar, video, payment, and booking callers to `await` resolution. **It must not ship as is.** Making `getCalendar` asynchronous turns synchronous `CalendarService` constructor throws (`packages/lib/CalendarService.ts:95`) into unhandled promise rejections inside `.forEach(async ...)` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, adds an unawaited `await getCalendar` tick inside the pre-existing `.forEach(async ...)` at `packages/features/bookings/lib/handleCancelBooking.ts:458-470`, and creates unawaited `getCalendar` promises for non-calendar credentials at `packages/core/CalendarManager.ts:28-29`. Before merge, those four loops must be replaced with `Promise.all` / `for...of`, `CalendarManager.ts:28-29` must guard `getCalendar` behind `app.variant === "calendar"`, and `yarn type-check`, `yarn lint`, and co-located tests asserting zero `unhandledRejection` events must pass.