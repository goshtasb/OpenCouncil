# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `@calcom/app-store` (`packages/app-store/index.ts:1-33`) from static barrel imports (`import * as ...`) to dynamic `import("./...")` promises and updates downstream calendar, video, payment, and booking callers to `await` app-store resolution. However, the change is defective as written and **MUST NOT ship as is**:
1. `packages/app-store/index.ts:3-30` evaluates all 28 `import("./...")` calls eagerly at module load rather than lazily via thunks (`() => import("./...")`).
2. Four call sites (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`, `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`) pass `async` callbacks to `Array.prototype.forEach`, causing unawaited floating promises, bypassed `try/catch` blocks, and race conditions where `apiDeletes` is empty when `Promise.all` runs (`packages/features/bookings/lib/handleCancelBooking.ts:652`).

## Problem Statement & Impact
Static imports in `packages/app-store/index.ts:1-30` previously forced every server path importing `@calcom/app-store` to synchronously parse and evaluate all 28 app integrations. Making `appStore` asynchronous changes `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9`) and `getVideoAdapters` (`packages/core/videoClient.ts:21`) from synchronous functions to `Promise`-returning functions, requiring every caller across calendar, video, payment, and booking flows to properly `await` resolution.

## Solution & Scope
- **In Scope**:
  - Dynamic import map in `packages/app-store/index.ts:1-33` (remediated to lazy thunks or safely awaited promises).
  - Async propagation in `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-15`), `CalendarManager` (`packages/core/CalendarManager.ts:28-335`), `EventManager` (`packages/core/EventManager.ts:488`), `videoClient` (`packages/core/videoClient.ts:21-206`), payment helpers (`packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`), booking handlers (`packages/features/bookings/lib/handleCancelBooking.ts:243-589`, `packages/features/bookings/lib/handleNewBooking.ts:888`), tRPC bookings router (`packages/trpc/server/routers/viewer/bookings.tsx:553-967`), and app-store reschedule handlers (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`).
- **Out of Scope**:
  - Refactoring metadata generation in `packages/app-store-cli/src/build.ts` or altering external third-party API contracts.

## User Journeys & Jobs-to-be-Done
- **Booker / Attendee**: When creating, rescheduling, or cancelling a single or recurring booking (`packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts:243-589`), calendar events, video meetings, and payment refunds execute deterministically without orphaned external events.
- **Organizer**: When viewing connected calendars (`packages/core/CalendarManager.ts:38-115`) or requesting a reschedule (`packages/trpc/server/routers/viewer/bookings.tsx:550-567`), all linked calendar and video references are deleted before completion.

## Success Metrics
- **North Star Metric**: 100% completion of calendar/video deletion promises prior to booking cancellation or reschedule handler return (baseline: broken in 4 `.forEach(async ...)` paths → target: 100% awaited via `Promise.all` / `for...of`).
- **Guardrail Metrics**:
  - 0 unhandled promise rejections during booking cancellation, reschedule, and payment refund flows.
  - 0 regressions in calendar availability (`getConnectedCalendars`, `getCachedResults`) and video adapter resolution (`getVideoAdapters`).
- **Prioritization (WSJF)**: High cost of delay (orphaned calendar/video events and uncaught promise rejections on production booking flows) divided by minimal job size (fixing 4 loop constructs and lazy import thunks in existing diff files).

## Risks & Mitigations
- **Floating Promises in `.forEach(async ...)`**: `Array.prototype.forEach` discards returned promises in `handleCancelBooking.ts:460`, `bookings.tsx:553`, `vital/lib/reschedule.ts:125`, and `wipemycalother/lib/reschedule.ts:125`. *Mitigation*: Replace `.forEach(async ...)` with `await Promise.all(items.map(async ...))` or `for...of` loops pushing promises to `apiDeletes`.
- **Eager Import Evaluation**: `packages/app-store/index.ts:3-30` invokes `import("./...")` immediately upon module load. *Mitigation*: If on-demand loading is required, wrap imports in thunks `() => import("./...")` or ensure all callers handle rejected module promises.
- **Unnecessary Credential Resolution**: `packages/core/CalendarManager.ts:28` calls `getCalendar(credential)` before checking `app.variant === "calendar"`, and `packages/features/bookings/lib/handleCancelBooking.ts:452` awaits `getCalendar(calendarCredential)` before branching into recurring event loop `lines 458-470`. *Mitigation*: Guard `getCalendar` calls behind branch conditions.

## Key Assumptions & Chief Architect Rulings
- No external service or caller compensates for unawaited promises inside `handleCancelBooking.ts`, `bookings.tsx`, `vital/lib/reschedule.ts`, or `wipemycalother/lib/reschedule.ts`.

---

# PRD

## Verified Baseline
- **Head Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`Async import of the appStore packages`) against base `9d7b693`.
- **Modified Files (12)**: `packages/app-store/index.ts`, `packages/app-store/_utils/getCalendar.ts`, `packages/app-store/vital/lib/reschedule.ts`, `packages/app-store/wipemycalother/lib/reschedule.ts`, `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts`, `packages/core/videoClient.ts`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/features/bookings/lib/handleNewBooking.ts`, `packages/lib/payment/deletePayment.ts`, `packages/lib/payment/handlePayment.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`.

## Functional Requirements
- **FR-1 (App Store Module Resolution)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-15`), `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), and payment handlers (`packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, `packages/trpc/server/routers/viewer/bookings.tsx:967`) MUST `await` the dynamically imported app module from `packages/app-store/index.ts:1-33` before inspecting `"lib" in app`.
  - *Given* a valid credential for a calendar, video, or payment app, *When* the service factory is invoked, *Then* it resolves the module promise and instantiates `CalendarService`, `VideoApiAdapter`, or `PaymentService`.
- **FR-2 (Recurring Booking Cancellation Completeness)**: `packages/features/bookings/lib/handleCancelBooking.ts:458-470` MUST NOT use `.forEach(async ...)`. It MUST resolve `getCalendar(credential)` and push each `calendar.deleteEvent(uid, evt, externalCalendarId)` promise into `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` executes at `line 652` (and `line 617` MUST `await Promise.all(apiDeletes)`).
  - *Given* a recurring booking cancellation with `allRemainingBookings: true`, *When* `handleCancelBooking` runs, *Then* all `deleteEvent` promises for all remaining bookings are populated in `apiDeletes` and awaited before the handler returns.
- **FR-3 (Reschedule Deletion & Error Handling)**: `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` so that `getCalendar`, `calendar?.deleteEvent`, and `deleteMeeting` complete and any thrown errors are caught by the enclosing `try / catch` block.
  - *Given* a booking with `_calendar` and `_video` references being rescheduled, *When* reschedule runs, *Then* all external calendar and video deletions settle before reschedule emails are sent, and rejections in `vital` / `wipemycalother` are caught by `try / catch` (`lines 124-139`).
- **FR-4 (Conditional Calendar Instantiation)**: `packages/core/CalendarManager.ts:28-29` SHOULD only invoke `getCalendar(credential)` when `app.variant === "calendar"`, and `packages/features/bookings/lib/handleCancelBooking.ts:452-473` SHOULD only await `getCalendar(calendarCredential)` in the non-recurring `else` branch.
  - *Given* a non-calendar app variant or recurring booking cancellation, *When* credentials are mapped or deleted, *Then* redundant `getCalendar` promises are not created.

## Non-Functional Requirements
- **NFR-1 (Reliability & Error Budget)**: 0 unhandled promise rejections across all modified async paths; 100% of external deletion promises in `handleCancelBooking` and `reschedule` flows MUST settle prior to HTTP/tRPC response completion.
- **NFR-2 (Performance)**: `getCachedResults` (`packages/core/CalendarManager.ts:142`) MUST resolve `getCalendar` calls concurrently via `Promise.all` (O(1) batch wait across `N` credentials). `getVideoAdapters` (`packages/core/videoClient.ts:21-36`) SHOULD resolve adapter imports concurrently via `Promise.all`.
- **NFR-3 (Accessibility & i18n)**: `N/A: Backend-only module loading and integration service orchestration with no UI or locale changes.`

## Invariants & Architecture Compliance
- `getConnectedCalendars` (`packages/core/CalendarManager.ts:48-56`) preserves the credential-sanitization invariant (`cleanIntegrationKeys` at `lines 89, 105, 123-132`), never leaking `credential.key` to clients.
- `deleteEvent` (`packages/core/CalendarManager.ts:330-340`) and `deleteMeeting` (`packages/core/videoClient.ts:142-152`) preserve their `Promise<unknown>` return contract, resolving to `{}` when no adapter/calendar exists.

## Engineering Standards Compliance
- **00 Manifest**: Identifies `01 Architecture`, `02 Coding Practices`, and `03 Documentation` as applicable.
- **01 Architecture §2.2 & §2.3**: `packages/app-store/index.ts` acts as the public module map for app integrations, though callers importing `@calcom/app-store/_utils/getCalendar` bypass `index.ts` (pre-existing boundary debt).
- **02 Coding Practices §3 (File-Size Limits)**: Five modified files exceed the 250-line review trigger without top-of-file justifications (`CalendarManager.ts`: 341, `EventManager.ts`: 575, `handleCancelBooking.ts`: 687, `bookings.tsx`: 1,027, `handleNewBooking.ts`: 2,124). This PR must not expand logic sprawl in these files.
- **02 Coding Practices §5 (Error Handling)**: Violated in `packages/app-store/vital/lib/reschedule.ts:124-139` and `packages/app-store/wipemycalother/lib/reschedule.ts:124-139` where `try / catch` wraps `.forEach(async ...)`, failing to catch async rejections. Additionally, `console.warn` in `handleCancelBooking.ts:591`, `deletePayment.ts:18`, `handlePayment.ts:28`, and `bookings.tsx:969` interpolates `${paymentApp}` (resolved module/undefined) instead of the app `dirName`.
- **02 Coding Practices §6 (Testing Expectations)**: Violated — 0 unit or integration tests cover the async conversion of `getCalendar`, `getVideoAdapters`, or the modified booking cancellation/reschedule loops.
- **03 Documentation §6 (Documentation Maintenance)**: `apps/docs/pages/developer/app-store.mdx:43-56` still instructs developers to use static `import` syntax in `packages/app-store/index.ts` and requires updating if `index.ts` syntax changes.

## Standards & Compliance
- **Security & Privacy**: Credentials (`CredentialPayload`) remain server-side; `getConnectedCalendars` (`packages/core/CalendarManager.ts:49-56`) strips keys before returning.
- **Rollback**: Single-commit revert of `b188954d18b46aa107f071d67f428d321a347140` cleanly restores synchronous static imports with zero schema or data migrations.

## Test Plan
- **Unit Tests (Jest)**:
  - `getCalendar.test.ts`: Verify `await getCalendar(credential)` returns `CalendarService` instance for valid calendar and `*_other_calendar` credentials, and `null` for missing/unimplemented apps (`packages/app-store/_utils/getCalendar.ts:9-23`).
  - `videoClient.test.ts`: Verify `getVideoAdapters`, `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await async `appStore` entries (`packages/core/videoClient.ts:21-152`).
- **Integration Tests (Jest)**:
  - `handleCancelBooking.test.ts`: Verify recurring booking cancellation (`allRemainingBookings: true`) awaits all `calendar.deleteEvent` calls before resolving (`packages/features/bookings/lib/handleCancelBooking.ts:458-470, 652`).
  - `reschedule.test.ts`: Verify `bookings.requestReschedule` (`packages/trpc/server/routers/viewer/bookings.tsx:553-567`), `vital/lib/reschedule.ts:125-134`, and `wipemycalother/lib/reschedule.ts:125-134` await `deleteEvent` and `deleteMeeting` and catch rejections without unhandled promise rejections.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1 (`appStore` async resolution) | `getCalendar.test.ts`, `videoClient.test.ts` |
| FR-2 (Recurring `handleCancelBooking` awaiting) | `handleCancelBooking.test.ts` |
| FR-3 (`reschedule` awaiting & error catching) | `reschedule.test.ts` |
| FR-4 (Conditional `getCalendar` invocation) | `getCalendar.test.ts`, `handleCancelBooking.test.ts` |

## Observability & Operability
- Existing performance markers `getBusyCalendarTimesStart` / `getBusyCalendarTimesEnd` (`packages/core/CalendarManager.ts:143-173`) and `CalendarManager` / `videoClient` child loggers remain active. Fix `console.warn` in payment handlers (`deletePayment.ts:18`, `handlePayment.ts:28`, `handleCancelBooking.ts:591`, `bookings.tsx:969`) to log `dirName`.

## Rollout, Flagging & Rollback
- **Rollout**: Ship only after fixing FR-2, FR-3, and FR-4 defects and passing the automated test suite.
- **Rollback**: `git revert b188954d18b46aa107f071d67f428d321a347140` (stateless code change; zero database migrations).

## Dependencies & Supply Chain
`N/A: No new packages, licenses, or lockfile changes are introduced in this diff.`

## Unverified Claims
- `packages/features/bookings/lib/handleCancelBooking.ts:476, 503`: Inline comments claim *"For bookings made before the refactor we go through the old behaviour of running through each calendar/video credential"*. Verified only by testing legacy booking records without `credentialId` in `handleCancelBooking.test.ts`.
- `packages/app-store/vital/lib/reschedule.ts:116`, `packages/app-store/wipemycalother/lib/reschedule.ts:116`, `packages/trpc/server/routers/viewer/bookings.tsx:545`: Inline comments claim *"This can set previous time as available, until virtual calendar is done"*. Unverified external roadmap claim; deletion must be awaited directly in-process via `Promise.all`.

---

# Executive Summary
This change (`b188954d18b46aa107f071d67f428d321a347140`) converts `packages/app-store/index.ts` from static imports to dynamic `import("./...")` promises and updates `getCalendar`, `getVideoAdapters`, `CalendarManager`, `EventManager`, `videoClient`, payment helpers, and booking handlers to `await` app-store modules. **It must not ship as is.** Converting `getCalendar` and `deleteMeeting` to `async` introduced four broken `.forEach(async ...)` loops (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `packages/app-store/vital/lib/reschedule.ts:125-134`, and `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`) that drop returned promises, leave `apiDeletes` unpopulated when `Promise.all` executes on recurring booking cancellations, and bypass `try / catch` error handling. Additionally, `packages/app-store/index.ts:3-30` eagerly evaluates all 28 `import()` calls at module load time rather than on demand. Replacing the `.forEach(async ...)` loops with `Promise.all` / `for...of`, guarding redundant `getCalendar` calls, and adding unit/integration tests are required before merge.
