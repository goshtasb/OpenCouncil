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

=== S2 (Chief Architect questions-01) ===
The ruling turns on whether those loops were already dropping work or whether this diff made that drop worse. I'll read the modified callbacks and their callers before deciding what must block merge.ANSWER 1: A defect on a line this diff modifies blocks merge when the new text changes when the side effect starts or which try/Promise.all observes its rejection; vital/lib/reschedule.ts, wipemycalother/lib/reschedule.ts, and packages/trpc/server/routers/viewer/bookings.tsx must replace bookingRefsFiltered.forEach(async …) with await Promise.all(bookingRefsFiltered.map(async …)) that returns each deleteEvent/deleteMeeting promise into that Promise.all inside the existing try, and handleCancelBooking.ts:458-470 must replace forEach(async …) with for…of or Promise.all that awaits getCalendar and places every following deleteEvent/updateEvent promise on apiDeletes before the handler’s existing Promise.all(apiDeletes) runs; a pre-existing defect on a modified line whose start timing and error observer are unchanged is recorded as a follow-up and stays outside this merge gate. Compliance: git diff main shows no forEach(async at those four sites, and a test in which deleteEvent rejects reaches the reschedule catch or is present in the apiDeletes array passed to Promise.all. — Outcome-Wrapped Guards and 02 Coding Practices §5: the added await inside forEach moves deleteEvent/deleteMeeting past the enclosing try and past Promise.all, so this edit must wrap that outcome (Root-Cause Closures). Proportionality records an unchanged failure mode as a follow-up so the gate stays on that regression.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 6

=== S4 (Chief Engineer round-01, objection) ===
1. **The draft blames this change for four broken `.forEach(async …)` loops. Three of them were already broken before it, and the regression the change actually introduces is not named.**
   - **Already present in base `9d7b693`:**
     - The recurring-cancel loop already used `forEach(async (credential) => {… await calendar?.deleteEvent …; apiDeletes.push(…)})` (`git show 9d7b693:packages/features/bookings/lib/handleCancelBooking.ts`, lines 460-469).
     - `await apiDeletes;` (awaiting an array) is at base line 616 and is now `handleCancelBooking.ts:617`.
     - The base reschedule loops already discarded the promises from `deleteEvent` and `deleteMeeting` (base `vital/lib/reschedule.ts:125-134`, base `bookings.tsx:553-567`).
   - **New in this diff:** `getCalendar` used to throw synchronously, and now it rejects. The CalDAV-family constructor runs `JSON.parse(symmetricDecrypt(credential.key …))` synchronously (`packages/lib/CalendarService.ts:95`), and `getCalendar` calls it at `packages/app-store/_utils/getCalendar.ts:22`.
     - In base, a bad key threw out of `forEach`. The `try/catch` at `vital/lib/reschedule.ts:124-139` and `wipemycalother/lib/reschedule.ts:124-139` caught it. In `bookings.tsx` it failed the tRPC mutation.
     - Now the error is an unhandled rejection inside a dropped callback. The flow continues and sends reschedule emails (`bookings.tsx:570`).
     - On Node 18 (`.nvmrc` = `v18`) the default `--unhandled-rejections=throw` terminates the process unless a host-level handler exists. I did not find such a handler in this checkout, and the draft's "Key Assumptions" line asserts it without evidence.
   - **Change required:**
     - Rewrite the Executive Summary and Risks so they separate "introduced by b188954" (the sync-throw becoming an unhandled rejection at `vital:128`, `wipemycalother:128` and `bookings.tsx:556`) from "pre-existing" (`handleCancelBooking.ts:458-470` and `:617`).
     - FR-3's test must assert this exact case: a credential whose `CalendarService` constructor throws is logged or surfaced, with no `unhandledRejection` event.

=== S5 (Chief Engineer round-01, objection) ===
2. **FR-2 and line 617 fix pre-existing defects, and the Operator said "Do not invent scope the diff does not show."** The diff does edit line 461 inside the broken loop, so this sits on the boundary.
   QUESTION FOR ARCHITECT: Are defects that predate this commit, on lines this diff modifies (`handleCancelBooking.ts:458-470`, and the dropped-promise behaviour of the three reschedule loops), required fixes before merge? Or should they be recorded as pre-existing follow-ups, with the gate limited to regressions the diff introduces (objection 1)?

=== S6 (Chief Engineer round-01, objection) ===
3. **Eager `import()` in `index.ts:3-30` is not a correctness defect, and the repo already uses the same pattern.** `packages/app-store/apps.server.generated.ts:6-8` builds the same map of `import("./x/api")` promises, and `apps/web/pages/api/integrations/[...args].ts:56` consumes it.
   - The commit message ("Async import of the appStore packages") gives no goal such as lazy loading, cold-start time or bundle size, so "defective because eager" is a requirement the draft invented.
   - **Change required:** either move this to Notes, or state the goal with a measurement (for example, which modules are loaded after `import "@calcom/app-store"` without any key being accessed) and a test. Do not ask for thunks without a stated requirement.

=== S7 (Chief Engineer round-01, objection) ===
4. **NFR-2 cannot be tested as written.**
   - "O(1) batch wait across N credentials" is not a measurable quantity.
   - Every module promise is already started at module load (`index.ts:3-30`), so the sequential `for … await` in `videoClient.ts:24-35` waits on promises that are already in flight. Switching to `Promise.all` would not change latency in a way you could see.
   - **Change required:** delete NFR-2, or name a metric, a harness and a threshold.

=== S8 (Chief Engineer round-01, objection) ===
5. **FR-4 gives the wrong reason for its `CalendarManager.ts:28` change, and its `handleCancelBooking.ts:452` change is out of scope.**
   - Both call sites existed in base. As a performance "SHOULD", FR-4 is scope the diff does not show.
   - The real issue at `CalendarManager.ts:28-29` is correctness: a promise created for a credential that is not a `"calendar"` variant is never awaited, so if it rejects, the rejection is unhandled. The consumers (`viewer.tsx:367`, `viewer.tsx:442`, `apps/web/pages/api/availability/calendar.ts:83`) await only the items that are returned.
   - **Change required:** restate FR-4 for `CalendarManager.ts` as "no promise is created unless it is awaited", with a test that makes the rejection happen. Drop the `handleCancelBooking.ts:452` part.

=== S9 (Chief Engineer round-01, objection) ===
6. **The test plan and done-gate are incomplete.**
   - **No typecheck gate:** `getCalendar`'s signature changed, and `getCalendarCredentials()[n].calendar` is now `Promise<Calendar|null>`. The draft has no typecheck or lint gate, and I could not run one (no `node_modules` in this checkout).
   - **No co-located tests:** the proposed tests have no locations. 02 Coding Practices §6 requires them adjacent to the code, for example `packages/app-store/_utils/getCalendar.test.ts`. No existing test covers any changed file: the unit tests I found are `apps/web/test/lib/*`, `packages/lib/*` and `packages/app-store/closecom/test/…`, and none of them references `getCalendar` or `appStore`.
   - **NFR-1 has no measurement:** it says "0 unhandled rejections" but not how that is checked.
   - **Change required:**
     - Add `yarn type-check` and `yarn lint` passing as a merge gate.
     - Give each test's path.
     - Measure NFR-1 with a `process.on("unhandledRejection")` spy that is asserted to have no calls in each test.
     - Mock `appStore` entries as `Promise.resolve({ lib: … })`, so the tests exercise the new async shape.

=== S10 (Chief Engineer round-01, notes) ===
Notes (not objections):
- The `console.warn(... ${paymentApp} ...)` lines (`deletePayment.ts:18`, `handlePayment.ts:28`, `handleCancelBooking.ts:591`, `bookings.tsx:969`) printed the module or `undefined` in base too. This is pre-existing.
- The documentation claim checks out. `apps/docs/pages/developer/app-store.mdx:43` and `:56` still say to "import your app" into `index.ts`, so a one-line doc update is reasonable under 03 Documentation §6.
- If any app module fails to evaluate, the eager map at `index.ts` now produces a rejected promise that nothing has awaited yet. In base the whole import failed instead. Both end in a crash on Node 18. I did not measure which behaviour is worse.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked and found to be correct.** I ran `git grep` for `getCalendar(`, `appStore[` and `import appStore` across the `*.ts`/`*.tsx` files. Every caller in the repository is in the 12 changed files, and each one awaits, except `packages/core/CalendarManager.ts:28`, which FR-4 covers. The two places that call `getCalendarCredentials` (`apps/web/pages/api/availability/calendar.ts:83-85` and `packages/trpc/server/routers/viewer.tsx:367-374` and `:442-443`) hand the result straight to `getConnectedCalendars` with no `await` in between. That function attaches `await item.calendar` inside a `try` on the same tick (`CalendarManager.ts:47-49`). So the only floating-promise risk is the non-calendar branch, which FR-4 already names. The other facts in the draft also hold:
- `.nvmrc` is `v18`.
- `handleCancelBooking.ts:617` (`await apiDeletes;`) and `:652` (`Promise.all(prismaPromises.concat(apiDeletes))`) match the draft.
- The file sizes are 341, 687 and 1,027 lines.
- The doc text at `apps/docs/pages/developer/app-store.mdx:43,56` still says "import your app" into `index.ts`.

=== S12 (Chief Engineer round-02, objection) ===
1. **None of the test files in the plan would run under the project's Jest config, so FR-1 to FR-4 and NFR-1 cannot be verified.**
   - `package.json:71` runs `jest`. The `projects` in `jest.config.ts` only cover four roots: `apps/web` (`:8`), `packages/lib` (`:36`), `packages/app-store/closecom` (`:50`) and `packages/app-store/routing-forms` (`:62`).
   - The `apps/web` project also restricts matches to `**/test/lib/**` or `**/__tests__/**` (`:20`).
   - None of the seven test paths in the plan falls under those roots, so `yarn test` would report green without running any of them: `packages/app-store/_utils/getCalendar.test.ts`, `packages/core/CalendarManager.test.ts`, `packages/core/videoClient.test.ts`, `packages/features/bookings/lib/handleCancelBooking.test.ts`, `packages/app-store/{vital,wipemycalother}/lib/reschedule.test.ts` and `packages/trpc/server/routers/viewer/bookings.test.ts`.
   - The traceability table therefore has no execution path, which breaks 02 Coding Practices §6.
   - **Change needed:**
     - Add an FR/merge-gate item: a `node`-environment, `ts-jest` project in `jest.config.ts` whose roots cover `packages/core`, `packages/app-store/_utils`, `packages/app-store/vital`, `packages/app-store/wipemycalother`, `packages/features/bookings` and `packages/trpc/server`.
     - `jest.config.ts` is exactly 100 lines, the config ceiling in 02 Coding Practices §3. Either merge the new roots into one project or put the one-line justification at the top of the file.
     - The gate must require that `yarn test` output lists every test file in the traceability table as executed, not only that the run exits 0.

=== S13 (Chief Engineer round-02, objection) ===
2. **FR-3 does not say what should happen in `bookings.tsx`, and the fix it requires changes what users see.**
   - Unlike vital/wipemycal (`vital/lib/reschedule.ts:124-139`), `bookings.tsx:553-567` has no `try`. R1 requires the `Promise.all` "inside the existing try", but there isn't one here.
   - In base, a `deleteEvent` rejection there was dropped, and the mutation went on to `sendRequestRescheduleEmail` (`bookings.tsx:570`).
   - With `await Promise.all(...)` and nothing catching it, the same rejection fails the mutation and skips the reschedule emails. A provider 404 for an event that is already gone would now block the request-reschedule flow.
   - FR-3's Then clause ("tRPC handler catches the rejection") does not pin down either result, so nobody can write a pass/fail assertion for it.
   - **Change needed:** state the outcome. My proposal is to wrap the `Promise.all` in a `try/catch` that calls `logger.error` and continues, which matches `vital/lib/reschedule.ts:135-139`. The test in `bookings.test.ts` would then assert three things:
     - the mutation resolves;
     - `sendRequestRescheduleEmail` is called exactly once;
     - the `unhandledRejection` spy records 0 calls.

   If the Chief Architect wants the mutation to fail instead, FR-3 must say so, and the test must assert the TRPC error and 0 email calls.

=== S14 (Chief Engineer round-02, objection) ===
3. **FR-2's `deleteEvent(uid, evt, externalCalendarId)` uses the wrong arguments and leaves out the `await` that has to go.**
   - Inside the recurring loop, `uid` and `externalCalendarId` are shadowed by each `updBooking`'s `bookingRef` (`handleCancelBooking.ts:463-465`). If someone implements the call with the outer `uid` and `externalCalendarId` from `:445`, every iteration deletes the same event.
   - The current code pushes an already-awaited result onto `apiDeletes` (`:466-467`): `const deletedEvent = await calendar?.deleteEvent(...)`, then `push(deletedEvent)`. Swapping only `forEach` for `for…of` keeps that `await`. That serialises the deletions and puts resolved values on the array, not promises.
   - **Change needed:** FR-2 must require pushing `calendar?.deleteEvent(bookingRef.uid, evt, bookingRef.externalCalendarId)` for each `updBooking` without awaiting it first. The `handleCancelBooking.test.ts` case should use at least 2 `updatedBookings` with different `uid`s. It should assert that `deleteEvent` is called once per `uid` and that `apiDeletes` holds that many pending promises when the `Promise.all` at `:652` runs.

=== S15 (Chief Engineer round-02, notes) ===
**Notes (not blocking):**
- The co-location wording under 02 Coding Practices §6 is fine once objection 1 is fixed.
- The `console.warn` interpolating `${paymentApp}` now prints `undefined`, the same as before, so it is correctly listed as a follow-up.

=== S16 (Chief Architect tiebreak-01) ===
RULING 1: STANDS — Evidence Over Rhetoric and 02 Coding Practices §5: the Executive Summary must separate this diff's regression (a synchronous throw inside `getCalendar` becomes an unhandled rejection in the new `forEach(async …)` at `vital/lib/reschedule.ts:128`, `wipemycalother/lib/reschedule.ts:128`, and `bookings.tsx:556`, and the added `await` inside the existing `forEach` at `handleCancelBooking.ts:458-470`) from the pre-existing discarded-promise shape. FR-3's test must force a `CalendarService` constructor throw, assert the reschedule `try/catch` observes it, and assert no `unhandledRejection`, while R1 still keeps those four sites inside the merge gate.

RULING 2: STANDS — R1 and Outcome-Wrapped Guards: a defect on a line this diff modifies blocks merge when the edit changes when the side effect starts or which `try`/`Promise.all` observes the rejection, so `handleCancelBooking.ts:458-470` and the three reschedule loops stay in the gate and the unchanged `await apiDeletes` at line 617 is a follow-up outside it. FR-2 must drop the line-617 `Promise.all` mandate and keep the gate wider than the sync-throw case named in objection 1.

RULING 3: STANDS — Proportionality and Evidence Over Rhetoric: commit `b188954` and `index.ts:3-30` only replace static imports with eagerly evaluated `import()` promises, so the lazy-thunk mandate moves to Notes unless the draft names a measurement and a test for which modules evaluate on importing `@calcom/app-store` with no key accessed. A requirement the commit does not state is manufactured scope.

RULING 4: STANDS — ISO/IEC/IEEE 29148 and SRE SLI practice: NFR-2's "O(1) batch wait" states no metric, harness, or threshold, and `videoClient.ts:24-35` only awaits `import()` promises already started at `index.ts:3-30`, so switching that loop to `Promise.all` has no stated latency effect. Delete NFR-2 or replace it with a named metric, harness, and threshold.

RULING 5: STANDS — Outcome-Wrapped Guards and 02 Coding Practices §5: `CalendarManager.ts:28-29` now creates a `getCalendar` promise before the variant check, and `getConnectedCalendars` awaits only returned calendar items, so FR-4 must require that every created promise is awaited and must include a test that forces a non-calendar rejection with no `unhandledRejection`. Moving `handleCancelBooking.ts:452` is a performance preference on an unchanged branch structure and stays outside the gate under Proportionality and R1.

RULING 6: STANDS — 02 Coding Practices §6 and Rulings Must Be Checkable: `getCalendar` now returns `Promise<Calendar | null>`, so the merge gate is `yarn type-check` and `yarn lint` passing, and each new test is co-located with its source, including `packages/app-store/_utils/getCalendar.test.ts`. NFR-1 is measured by a `process.on("unhandledRejection")` spy that must record no calls, with `appStore` entries mocked as `Promise.resolve({ lib: … })`.

SUMMARY: The draft must name this diff's unhandled-rejection regression separately from pre-existing dropped promises, keep R1's four-site await fixes in the merge gate, drop the invented thunk and O(1) requirements, restate FR-4 as no floating `getCalendar` promise, and gate merge on typecheck, lint, and co-located tests that spy on `unhandledRejection`.

=== S17 (Lead PM final draft (plan-v2.md)) ===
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

=== S18 (council review summary, finding credited to Chief Engineer) ===
1. **Eager `import()` in `index.ts:3-30` is not a correctness defect, and the repo already uses the same pattern.** (`index.ts:3-30`)  
   `packages/app-store/apps.server.generated.ts:6-8` builds the same map of `import("./x/api")` promises, and `apps/web/pages/api/integrations/[...args].ts:56` consumes it.
   _Chief Engineer, round 1_

=== S19 (council review summary, finding credited to Chief Engineer) ===
2. **FR-4 gives the wrong reason for its `CalendarManager.ts:28` change, and its `handleCancelBooking.ts:452` change is out of scope.** (`CalendarManager.ts:28`)  
   Both call sites existed in base. As a performance "SHOULD", FR-4 is scope the diff does not show.
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
3. **None of the test files in the plan would run under the project's Jest config, so FR-1 to FR-4 and NFR-1 cannot be verified.** (`package.json:71`)  
   `package.json:71` runs `jest`. The `projects` in `jest.config.ts` only cover four roots: `apps/web` (`:8`), `packages/lib` (`:36`), `packages/app-store/closecom` (`:50`) and `packages/app-store/routing-forms` (`:62`).
   _Chief Engineer, round 2_

=== S21 (council review summary, finding credited to Chief Engineer) ===
4. **FR-3 does not say what should happen in `bookings.tsx`, and the fix it requires changes what users see.** (`vital/lib/reschedule.ts:124-139`)  
   Unlike vital/wipemycal (`vital/lib/reschedule.ts:124-139`), `bookings.tsx:553-567` has no `try`. R1 requires the `Promise.all` "inside the existing try", but there isn't one here.
   _Chief Engineer, round 2_

=== S22 (council review summary, finding credited to Chief Engineer) ===
5. **FR-2's `deleteEvent(uid, evt, externalCalendarId)` uses the wrong arguments and leaves out the `await` that has to go.** (`handleCancelBooking.ts:463-465`)  
   Inside the recurring loop, `uid` and `externalCalendarId` are shadowed by each `updBooking`'s `bookingRef` (`handleCancelBooking.ts:463-465`). If someone implements the call with the outer `uid` and `externalCalendarId` from `:445`, every iteration deletes the same event.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
