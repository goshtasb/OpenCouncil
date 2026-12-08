# Product Brief

### Problem Statement & Impact
Cal.com statically imports 27 third-party integrations inside `packages/app-store/index.ts`. This monolithic aggregation bloats cold-start bundle sizes and memory footprints across API endpoints, TRPC routers, and background jobs. Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` attempts to convert integration imports into asynchronous operations. However, the change executes `import()` calls immediately at module load time, failing to achieve lazy loading while introducing severe unhandled promise rejections and race conditions into booking cancellation and rescheduling workflows.

### Solution & Scope
- **In Scope**:
  - Transform `appStore` from an eager promise map into genuine on-demand lazy imports.
  - Properly await asynchronous `getCalendar`, `deleteMeeting`, and `deleteEvent` invocations across core managers and booking flows.
  - Settle all external third-party deletions before database state transitions and notification dispatches.
- **Explicitly Out of Scope**:
  - Adding or modifying third-party integration feature sets or API schemas.
  - Reworking database schema or unrelated booking lifecycle business logic.

### User Journeys & Jobs-to-be-Done
- **Organizer Reschedules Booking**: When an organizer reschedules a booking, the system MUST await external calendar and video meeting deletions before sending confirmation emails and completing the request.
- **Organizer Cancels Recurring Booking**: When an organizer cancels recurring bookings, all external calendar event cancellations MUST be awaited deterministically before the request returns success.
- **Serverless Endpoint Execution**: When an endpoint that does not require video or CRM integrations executes, those integration bundles MUST NOT be loaded or evaluated.

### Success Metrics
- **North Star Metric**: Cold-start latency for lightweight endpoints (e.g. `/api/availability`) reduced by ≥ 30% without regressions in booking state integrity.
- **Guardrail Metrics**: Zero unhandled promise rejections in runtime logs; 100% synchronization rate for third-party calendar/video event deletions on cancellation.
- **Instrumentation**: Pino logger outputs (`prefix: ["CalendarManager"]`, `["[lib] videoClient"]`) and Vercel/Node OpenTelemetry request metrics.

### Risks & Mitigations
- **Concurrency & Silent Deletion Failure**: `Array.prototype.forEach` with `async` callbacks leaves promises floating. *Mitigation*: Replace all instances with `Promise.all(items.map(...))` and explicit error handling.
- **Eager Promise Rejection at Startup**: Bare dynamic `import()` calls evaluate immediately at parse time. *Mitigation*: Wrap each dynamic import in a function thunk (`() => import(...)`).

### Key Assumptions & Chief Architect Rulings
- **Assumption**: Asynchronous integration loading should defer disk/network evaluation until an integration is explicitly invoked.
- **Chief Architect Ruling**: The PR fails to achieve lazy loading and introduces data integrity defects; it must NOT ship in its current state.

---

# PRD

### Verified Baseline
- **Base Commit**: `36cfdc6 (main)`
- **Working Tree Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339`
- **Changed Files (12)**:
  - `packages/app-store/_utils/getCalendar.ts`
  - `packages/app-store/index.ts`
  - `packages/app-store/vital/lib/reschedule.ts`
  - `packages/app-store/wipemycalother/lib/reschedule.ts`
  - `packages/core/CalendarManager.ts`
  - `packages/core/EventManager.ts`
  - `packages/core/videoClient.ts`
  - `packages/features/bookings/lib/handleCancelBooking.ts`
  - `packages/features/bookings/lib/handleNewBooking.ts`
  - `packages/lib/payment/deletePayment.ts`
  - `packages/lib/payment/handlePayment.ts`
  - `packages/trpc/server/routers/viewer/bookings.tsx`
- **Dependencies**: No new external dependencies added.

### Functional Requirements
- **FR-1**: `packages/app-store/index.ts` MUST NOT instantiate dynamic imports at module evaluation time. Every app entry MUST be defined as a lazy loader function (`() => import(...)`) or dynamic getter.
  - *Given* `packages/app-store/index.ts` is imported, *When* no app property is invoked, *Then* no app module promises shall be created or evaluated.
- **FR-2**: Rescheduling handlers in `vital`, `wipemycalother`, and TRPC `bookings.tsx` MUST await all external calendar deletions and video meeting deletions before sending notification emails.
  - *Given* a booking with active integration references, *When* a reschedule request is processed, *Then* `deleteEvent` and `deleteMeeting` MUST resolve before `sendRequestRescheduleEmail` is invoked.
- **FR-3**: In `handleCancelBooking.ts`, calendar deletions for recurring events MUST be collected as active promises and awaited by `Promise.all` before database mutations finalize.
  - *Given* a recurring booking cancellation, *When* `handleCancelBooking` executes, *Then* all external `deleteEvent` promises MUST be awaited within `apiDeletes`.
- **FR-4**: `getCalendarCredentials` in `packages/core/CalendarManager.ts` MUST handle asynchronous resolution cleanly without returning dangling unresolved promises in credential structures.
  - *Given* a list of credentials, *When* retrieved, *Then* consumers receive fully resolved or explicitly promised calendar instances.

### Non-Functional Requirements
- **Performance Budget**: First module load overhead for any requested integration MUST be ≤ 50ms p95; subsequent invocations from cache MUST be ≤ 1ms.
- **SLO Impact**: Booking cancellation reliability MUST maintain ≥ 99.99% availability without silent background rejections.
- **Security & Privacy**: Integration credentials passed to dynamic loaders MUST NOT be leaked into log outputs or client responses.
- **Accessibility (a11y)**: N/A: Backend orchestration logic only.
- **Internationalization (i18n)**: N/A: No UI or localized strings altered.
- **Cost Envelope**: Neutral to positive (reduces memory consumption on serverless instances by deferring unused package loads).

### Invariants & Architecture Compliance
- **System Invariant**: All third-party I/O MUST be deterministic and awaited within the HTTP request boundary.
- **Vertical Slice Boundaries (S-01 §1, §2.2)**: Module access to app packages must pass through defined public interfaces without cross-slice side-effects.

### Engineering Standards Compliance
- **00 Manifest §Guiding Principles**: Preserves modularity and loose coupling across integrations.
- **01 Architecture §2.2 & §2.3**: `packages/app-store/index.ts` must serve as an explicit public API; eager promise execution violates module boundary isolation.
- **02 Coding Practices §2 & §5**: Violates §5 in current state by dropping errors inside unawaited `forEach` callbacks. All async operations must be awaited with structured error handling.
- **03 Documentation §1**: Keeps technical specification modular and within length limits.

### Standards & Compliance
- **Reliability**: Zero unhandled promise rejections permitted in Node.js runtime.
- **Rollback Safety**: Instant revert of the diff safely returns the codebase to working static imports.

### Test Plan
- **Unit Tests**:
  - `packages/app-store/test/index.test.ts`: Verify that importing `appStore` does not trigger module resolution until an app getter is called.
  - `packages/core/test/CalendarManager.test.ts`: Test that `getConnectedCalendars` and `getCachedResults` await async calendar instances without unhandled rejections.
- **Integration Tests**:
  - `packages/features/bookings/test/handleCancelBooking.test.ts`: Verify that recurring event calendar deletions resolve before response completion.
  - `packages/trpc/server/routers/viewer/test/bookings.reschedule.test.ts`: Verify `deleteEvent` and `deleteMeeting` complete before `sendRequestRescheduleEmail` fires.
- **Regression Gates**: `pnpm type-check` and full unit test suite must pass before merge.

### Traceability
- FR-1 → `packages/app-store/test/index.test.ts`
- FR-2 → `packages/trpc/server/routers/viewer/test/bookings.reschedule.test.ts`
- FR-3 → `packages/features/bookings/test/handleCancelBooking.test.ts`
- FR-4 → `packages/core/test/CalendarManager.test.ts`

### Observability & Operability
- **Telemetry**: Add debug logs with resolution latency when dynamic app modules are imported.
- **Alerts**: Alert on any Node.js `unhandledRejection` event originating from `getCalendar` or `videoClient`.
- **Runbook**: If dynamic module import fails in production, check bundler code-splitting chunks in `next.config.js`.

### Rollout, Flagging & Rollback
- **Rollout**: Staged canary deployment (10% → 50% → 100%).
- **Kill Switch**: N/A: Build-time import structure; controlled via atomic deployment rollback.
- **Rollback Plan**: Revert commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` immediately if unhandled promise rejections occur.

### Dependencies & Supply Chain
- N/A: No new third-party dependencies or external licenses introduced.

### Unverified Claims
- **Claim 1 (Commit message 2b2b1c0)**: "Async import of the appStore packages" creates lazy loading.
  - *Verification Check*: Code inspection of `packages/app-store/index.ts:3-30` proves bare `import()` in object literals executes immediately at startup. This claim is false until converted to thunks.
- **Claim 2 (Reschedule try/catch blocks)**: That errors during cancellation in `vital/lib/reschedule.ts:135-139` are safely caught.
  - *Verification Check*: Async callbacks inside `forEach` execute detached from the synchronous `try/catch` block. This claim is false.

---

# Executive Summary

### Lead PM Assessment
The change intends to reduce memory and cold-start overhead by asynchronously loading third-party app packages. However, the implementation is fundamentally flawed:
1. It does not achieve lazy loading. Evaluating `applecalendar: import("./applecalendar")` at the top level of `packages/app-store/index.ts` fires all 27 import promises immediately when the module is imported.
2. It breaks existing cancellation and rescheduling flows. Because `getCalendar` and `deleteMeeting` became asynchronous, the PR author wrapped callers in `forEach(async ...)` loops across multiple critical files. `Array.prototype.forEach` does not await promises, causing calendar and meeting deletions to run detached as floating background promises.
3. Users will experience race conditions where rescheduling and cancellation are confirmed while external calendar entries and video rooms remain orphaned.

### Chief Engineer Objections (Code Citations)
1. **Pseudo-Lazy Imports (`packages/app-store/index.ts:3-30`)**: Defining `{ applecalendar: import("./applecalendar"), ... }` evaluates every `import()` call eagerly at parse time. To achieve on-demand loading, entries must be functions: `applecalendar: () => import("./applecalendar")`.
2. **Un-Awaited Deletions in Reschedule (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`)**: `bookingRefsFiltered.forEach(async (bookingRef) => ...)` ignores returned promises. External calendar and video deletions are not awaited before `sendRequestRescheduleEmail` fires. The surrounding `try/catch` block in `vital` (lines 135–139) cannot catch rejections, generating unhandled promise rejections.
3. **Broken Concurrency in Cancellation (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`)**: The async callback in `bookingToDelete.user.credentials.filter(...).forEach(async ...)` does not populate `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` executes on line 652. Deletions for recurring bookings execute detached and un-awaited.
4. **Type Incoherence (`packages/core/CalendarManager.ts:23, 28`)**: `getCalendarCredentials` remains synchronous but embeds `calendar: getCalendar(credential)` (a `Promise<Calendar | null>`), leaking unresolved promises into credential objects.
5. **Lack of Test Coverage**: Zero automated tests verify async resolution, leaving critical booking mutations unprotected.

### Chief Architect Binding Ruling
**VERDICT: REJECT / DO NOT SHIP.**
The pull request is blocked. Before this change can merge:
1. `packages/app-store/index.ts` must export lazy loader thunks (`() => import(...)`) or an asynchronous getter method.
2. Every instance of `forEach(async ...)` in `vital/lib/reschedule.ts`, `wipemycalother/lib/reschedule.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`, and `packages/features/bookings/lib/handleCancelBooking.ts` must be refactored to `Promise.all(...)` or `for ... of` loops and properly awaited.
3. Automated unit and integration tests must be added to prove that all external deletions settle before responses and notifications are dispatched.
