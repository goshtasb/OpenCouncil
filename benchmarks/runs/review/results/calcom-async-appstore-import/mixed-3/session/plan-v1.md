# Product Brief

## Problem Statement & Impact
The Cal.com monolithic app store exports 28 third-party integrations statically in [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33). This inflates serverless bundle sizes and cold-start latency across booking and calendar API routes. PR commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` intends to convert these exports into asynchronous dynamic imports. However, the current diff introduces critical defects: pseudo-lazy evaluation, unhandled floating promises, and race conditions during event deletions and cancellations.

## Solution & Scope
- **In Scope**:
  - True on-demand dynamic loading of app-store modules (`calendar`, `video`, `payment`) via loader functions.
  - Asynchronous lifecycle alignment across calendar, video, and payment consumers.
  - Proper concurrency and synchronization (`Promise.all` / `for...of`) across deletion routines.
  - Unit and integration regression test coverage for calendar and video adapter lifecycles.
- **Explicitly Out of Scope**:
  - Restructuring database schema or Prisma models.
  - Modifying app store metadata generators or CLI tooling.
  - Adding new third-party integrations.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Booking Reschedule)**: When an attendee reschedules, the system MUST await deletion of third-party calendar events and video rooms before issuing confirmation emails.
- **JTBD 2 (Booking Cancellation)**: When an organizer cancels a recurring booking, the system MUST reliably remove all linked calendar occurrences before returning an API response.

## Success Metrics
- **North Star**: Zero unhandled promise rejections on booking mutations and 100% deterministic third-party event synchronization.
- **Guardrail Metrics**:
  - API p99 latency for `/api/availability/calendar` ≤ 250ms (baseline: ~240ms).
  - Webhook/mutation failure rate = 0.00% across calendar deletions.
  - Instrumentation via OpenTelemetry spans and existing logger traces in [packages/lib/logger.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/lib/logger.ts).

## Risks & Mitigations
- **Risk (Orphaned Deletions)**: Unawaited promises in `forEach` leave third-party events active after Cal.com cancels them. *Mitigation*: Enforce `eslint(no-misused-promises)` and wrap batch operations in `Promise.allSettled`.
- **Risk (Startup Chunk Storms)**: Immediate dynamic import evaluation in object literals initiates 28 simultaneous chunk fetches. *Mitigation*: Use loader thunks `() => import(...)`.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Ruling**: **DO NOT SHIP AS IS.** The change introduces severe regressions (orphaned promises, unhandled rejections, pseudo-lazy loading). It must be revised with factory thunks, awaited iterations, and test coverage before approval.
- **Assumption**: External calendar and video APIs adhere to idempotent deletion semantics when receiving valid UIDs.

---

# PRD

## Verified Baseline
- **Repository Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` (PR branch) against base `36cfdc68982f4cdb84119df9c052f564350ef72f` (main).
- **Core Files Changed**:
  - [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33)
  - [packages/app-store/_utils/getCalendar.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/_utils/getCalendar.ts#L9-L16)
  - [packages/core/CalendarManager.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/CalendarManager.ts#L23-L50)
  - [packages/core/videoClient.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/videoClient.ts#L21-L41)
  - [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L458-L474)
  - [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L550-L568)

## Functional Requirements
- **FR-1 (Lazy App Loading)**: `appStore` MUST define module loaders as functions (`() => import(...)`) so modules evaluate only when invoked.
  - *Given* an API request requiring Google Calendar, *When* `getCalendar` executes, *Then* only `googlecalendar` is dynamically imported.
- **FR-2 (Synchronized Deletion on Reschedule)**: All calendar and video deletions MUST be resolved before email dispatch.
  - *Given* a booking reschedule in [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L553-L567), [packages/app-store/vital/lib/reschedule.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/vital/lib/reschedule.ts#L125-L134), or [packages/app-store/wipemycalother/lib/reschedule.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/wipemycalother/lib/reschedule.ts#L125-L134), *When* deletions are triggered, *Then* promises MUST be collected and awaited with `Promise.allSettled()` before `sendRequestRescheduleEmail()`.
- **FR-3 (Recurring Booking Cancellation)**: Recurring calendar deletions MUST be awaited.
  - *Given* a recurring booking cancellation in [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L458-L470), *When* iterating credentials, *Then* iteration MUST use `for...of` or `Promise.all` so all deletion promises are pushed to `apiDeletes` and awaited at line 652.
- **FR-4 (Consistent Manager Contract)**: `getCalendarCredentials` in [packages/core/CalendarManager.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/CalendarManager.ts#L23-L36) MUST be made `async` and await `getCalendar(credential)` to prevent unhandled rejected promises in synchronous mapping.

## Non-Functional Requirements
- **Performance**: Dynamic import resolution overhead MUST NOT exceed 30ms per invocation.
- **Reliability**: Zero unhandled promise rejections (`process.on('unhandledRejection')` trigger count = 0).
- **Concurrency**: `getVideoAdapters` in [packages/core/videoClient.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/core/videoClient.ts#L21-L36) MUST load adapters concurrently via `Promise.all` rather than a sequential `for...of` loop.

## Invariants & Architecture Compliance
- **Vertical Slice Boundaries**: Features MUST NOT import feature internals directly; all integration adapters MUST be accessed via the public API of `@calcom/app-store` (per `01-architecture.md` §2.2).
- **Imperative Shell Isolation**: Async side-effects (third-party HTTP API calls to Zoom, Google, Stripe) MUST remain isolated to service boundary handlers (per `02-coding-practices.md` §2).

## Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Avoid God files; changes stay within modular boundaries.
- **01 Architecture §2.3**: Preserves public contract of `@calcom/app-store` while correcting export signatures.
- **02 Coding Practices §5**: Error handling MUST catch async failures at system boundaries instead of dropping promises inside unawaited `forEach` callbacks.
- **02 Coding Practices §6**: All async adapter factories and cancellation handlers MUST be accompanied by unit tests.
- **03 Documentation §1**: Specification adheres strictly to concise, non-monolithic documentation standards.

## Standards & Compliance
- **Data Protection & Privacy**: Third-party API credentials MUST NOT be logged in error logs during dynamic import failures (maintains compliance with GDPR/CCPA credential minimization).

## Test Plan
- **Unit Tests**:
  - `packages/app-store/_utils/getCalendar.test.ts`: Verify `getCalendar` dynamically loads only requested integration and returns `null` for unknown integrations.
  - `packages/core/videoClient.test.ts`: Verify `getVideoAdapters` concurrently resolves multiple credentials and catches adapter factory errors.
- **Integration Tests**:
  - `packages/features/bookings/handleCancelBooking.test.ts`: Verify recurring event cancellation awaits all calendar deletion promises before finalizing database transactions.
  - `packages/trpc/server/routers/viewer/bookings.test.ts`: Verify reschedule mutation awaits both `calendar.deleteEvent` and `deleteMeeting` before triggering notification emails.

## Traceability
- FR-1 → `packages/app-store/_utils/getCalendar.test.ts::loadsSingleIntegrationOnDemand`
- FR-2 → `packages/trpc/server/routers/viewer/bookings.test.ts::awaitsDeletionsBeforeEmail`
- FR-3 → `packages/features/bookings/handleCancelBooking.test.ts::awaitsRecurringDeletions`
- FR-4 → `packages/core/CalendarManager.test.ts::resolvesCalendarCredentialsAsynchronously`

## Observability & Operability
- Emit structured log warning `calendar of type ${calendarType} is not implemented` via [packages/lib/logger.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/lib/logger.ts#L6) when dynamic import fails.
- Track failed third-party deletions via Sentry error captures.

## Rollout, Flagging & Rollback
- **Rollout**: Deploy to staging environment; run E2E booking lifecycle test suite.
- **Rollback**: Revert to commit `36cfdc68982f4cdb84119df9c052f564350ef72f` if unhandled promise rejections or external calendar orphaned event spikes occur.

## Dependencies & Supply Chain
- `N/A: No new external npm dependencies introduced.`

## Unverified Claims
- **Claim 1**: Commit message states `"Async import of the appStore packages"` enables lazy loading.
  - *Reality*: Direct `import("./...")` within the object literal evaluates immediately at module evaluation time.
  - *Verification*: Inspect network/module graph or profile memory on module import; convert to `() => import(...)`.
- **Claim 2**: Comments in [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L513) stating recurring payments are unsupported elsewhere.
  - *Verification*: Retain note as unverified business rule; test cancellation safety independently.

---

# Executive Summary

PR commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` aims to improve bundle modularity by dynamically importing app store integrations (`applecalendar`, `googlecalendar`, `stripepayment`, etc.). 

**Verdict: REJECT — DO NOT SHIP AS IS.**

While the intent is sound, the implementation introduces critical regressions:
1. **Broken Asynchrony in Loops**: In [packages/features/bookings/lib/handleCancelBooking.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/features/bookings/lib/handleCancelBooking.ts#L460-L470), [packages/trpc/server/routers/viewer/bookings.tsx](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/trpc/server/routers/viewer/bookings.tsx#L553-L567), and `reschedule.ts` files, `forEach(async ...)` creates floating, unawaited promises. Third-party calendar and meeting cancellations run detached, escaping `try/catch` handlers and racing against user email notifications.
2. **False Lazy-Loading**: Writing `{ applecalendar: import("./applecalendar"), ... }` in [packages/app-store/index.ts](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.5yhap2/h/projects/app-a8938d84/review-worktrees/1794774809042-53698/packages/app-store/index.ts#L1-L33) triggers all 28 dynamic imports simultaneously at module startup, defeating on-demand loading and risking unhandled startup rejection storms.
3. **Missing Automated Tests**: Zero tests verify that asynchronous calendar and payment loaders work without breaking existing booking and rescheduling lifecycles.

The PR must be returned to the developer to replace top-level import expressions with loader functions, await all asynchronous iterations with `for...of` or `Promise.allSettled`, and add the required test suite.
