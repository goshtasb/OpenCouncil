# Product Brief

### Problem Statement & Impact
Cal.com integrates with over 27 third-party calendar, video, CRM, and payment apps. In `36cfdc68982f4cdb84119df9c052f564350ef72f`, `packages/app-store/index.ts` statically imported all app modules at the root, bundling all third-party SDKs upfront and degrading runtime boot latency and memory footprints. Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` intended to convert these into asynchronous imports. However, the current diff fails its core goal: evaluating dynamic imports inside an object literal (`{ app: import("./app") }`) triggers all 27 import promises immediately on module evaluation rather than on demand. Furthermore, converting `getCalendar` and `deleteMeeting` to async functions introduced critical concurrency bugs across cancellation and reschedule flows via unawaited `forEach(async ...)` loops, creating unhandled promise rejections and leaving orphaned events in external calendars.

### Solution & Scope
- **In Scope**:
  - Convert `packages/app-store/index.ts` to genuine on-demand lazy imports using function getters.
  - Await all calendar and video deletion promises across rescheduling and cancellation pipelines.
  - Harmonize return types in `packages/core/CalendarManager.ts` to prevent promise leaks in synchronous signatures.
  - Update developer documentation in `apps/docs/pages/developer/app-store.mdx` per 03 Documentation §6.
- **Explicitly Out of Scope**:
  - Modifying individual app service implementations or third-party API contracts.
  - Schema migrations or changes to Prisma models.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (Booking Reschedule)**: When a booking is rescheduled, the system MUST cleanly delete the existing calendar event and video meeting before sending confirmation emails so that double-bookings and stale meeting links do not occur.
- **JTBD 2 (Booking Cancellation)**: When a single or recurring booking is cancelled, the system MUST reliably remove all external calendar entries across all user credentials before marking the record cancelled in the database.

### Success Metrics
- **North Star Metric**: Zero orphaned third-party calendar events or video rooms caused by dropped deletion promises.
- **Guardrail Metrics**:
  - Zero unhandled promise rejections in API and tRPC routes during app resolution.
  - p95 latency for booking cancellations and reschedules remains < 800ms.
  - Reduction in initial bundle size for serverless entry points importing `@calcom/app-store`.

### Risks & Mitigations
- **Race Condition & Data Inconsistency**: Unawaited deletions in `vital/lib/reschedule.ts`, `wipemycalother/lib/reschedule.ts`, `viewer/bookings.tsx`, and `handleCancelBooking.ts` allow reschedules and cancellations to complete while third-party deletions fail silently. *Mitigation*: Replace `forEach(async ...)` with `await Promise.all(...)` or `for...of` loops.
- **Eager Evaluation Leak**: Immediate `import(...)` within the object literal loads all packages on startup. *Mitigation*: Store factory functions `() => import(...)` and execute only on key lookup.

### Key Assumptions & Chief Architect Rulings
- **Assumption**: Dynamic app imports should load exclusively when an integration action is dispatched.
- **Chief Architect Ruling**: **DO NOT SHIP AS IS**. The change in commit `2b2b1c0` introduces critical functional regressions in event cancellation/rescheduling and fails to deliver true lazy loading.

---

# PRD

### Verified Baseline
- **Base Commit**: `36cfdc68982f4cdb84119df9c052f564350ef72f`
- **Working Tree Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339`
- **Impacted Files (12)**: `packages/app-store/_utils/getCalendar.ts`, `packages/app-store/index.ts`, `packages/app-store/vital/lib/reschedule.ts`, `packages/app-store/wipemycalother/lib/reschedule.ts`, `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts`, `packages/core/videoClient.ts`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/features/bookings/lib/handleNewBooking.ts`, `packages/lib/payment/deletePayment.ts`, `packages/lib/payment/handlePayment.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`.

### Functional Requirements
- **FR-1 (Lazy App Loading)**: `packages/app-store/index.ts` MUST expose lazy loaders (e.g. `() => import(...)`) rather than immediate Promise instances, ensuring modules load only when requested.
  - *Given* an app key, *When* accessed via `getCalendar` or `getVideoAdapters`, *Then* only the requested module is dynamically imported.
- **FR-2 (Awaited Deletions in Reschedule Flows)**: `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `trpc/server/routers/viewer/bookings.tsx:553-567` MUST await all `getCalendar`, `deleteEvent`, and `deleteMeeting` promises before dispatching reschedule notifications.
  - *Given* a booking with external calendar and video references, *When* `reschedule` executes, *Then* all third-party deletions MUST resolve before `sendRequestRescheduleEmail` is invoked.
- **FR-3 (Deterministic Recurring Cancellation)**: `packages/features/bookings/lib/handleCancelBooking.ts:460-470` MUST await all deletion promises across recurring booking iterations rather than pushing unresolved promises inside an unawaited `forEach`.
  - *Given* a recurring booking cancellation, *When* `handleCancelBooking` runs, *Then* `apiDeletes` MUST collect and await all `deleteEvent` promises before database finalization at line 652.
- **FR-4 (Consistent Contract in CalendarManager)**: `getCalendarCredentials` in `packages/core/CalendarManager.ts:23-36` MUST NOT return unhandled Promise instances inside a synchronous signature. Either make `getCalendarCredentials` async and await `getCalendar`, or decouple credential filtering from async service instantiation.

### Non-Functional Requirements
- **Reliability (ISO/IEC 25010)**: 0 unhandled promise rejections across all calendar and video deletion flows.
- **Performance**: Booking cancellation and rescheduling p95 latency MUST remain under 800ms.
- **Security & Privacy**: Failed dynamic imports MUST NOT expose internal stack traces or database credential keys in client responses (02 Coding Practices §5).
- **Accessibility & i18n**: N/A: Backend service orchestration change only.
- **Cost**: No memory leaks from dangling unhandled promises on high-frequency webhook cancellations.

### Invariants & Architecture Compliance
- **Vertical Slice Architecture (01 Architecture §2)**: Features MUST access integrations through declared public APIs and shared utilities, never bypassing error boundary wrappers.
- **Functional Core, Imperative Shell (02 Coding Practices §2)**: Asynchronous side effects (external API calls) MUST be orchestrated deterministically in the imperative shell with explicit error boundaries.

### Engineering Standards Compliance
- **00 Manifest §How to Use**: Applies S-01, S-02, and S-03.
- **01 Architecture §2.2**: Cross-domain imports from `vital` and `wipemycalother` into `@calcom/core/videoClient` must strictly conform to shared module boundaries.
- **02 Coding Practices §1.3 (LSP)**: `CalendarManager.getCalendarCredentials` violates contract substitution by returning `Promise<Calendar | null>` where callers expect synchronous credential structures.
- **02 Coding Practices §5 (Error Handling)**: `try/catch` blocks in `reschedule.ts` are invalidated by `forEach(async ...)`, violating system boundary error handling.
- **03 Documentation §6**: Developer guides in `apps/docs/pages/developer/app-store.mdx:43,56` must be synchronized with dynamic loading conventions.

### Standards & Compliance
- **Reliability & Rollback**: Clean git revert of commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` restores fully functional synchronous imports without schema disruption.

### Test Plan
- **T-1 (Unit)**: `packages/app-store/_utils/getCalendar.test.ts` verifying `getCalendar` loads valid calendar apps asynchronously and returns `null` safely on missing apps.
- **T-2 (Integration)**: `packages/features/bookings/test/handleCancelBooking.test.ts` verifying that `deleteEvent` and `deleteMeeting` promises are fully awaited during single and recurring booking cancellations.
- **T-3 (Integration)**: `packages/trpc/server/routers/viewer/bookings.test.ts` testing reschedule endpoints to ensure third-party deletions resolve before reschedule emails are sent.

### Traceability
- FR-1 → T-1 (`getCalendar.test.ts`)
- FR-2 → T-3 (`bookings.test.ts:rescheduleBooking`)
- FR-3 → T-2 (`handleCancelBooking.test.ts:recurringCancel`)
- FR-4 → T-1 (`CalendarManager.test.ts`)

### Observability & Operability
- **Telemetry**: Add structured log warnings with prefix `[appStore]` on dynamic import failure containing `appName` and `credentialId`.
- **Alerts**: Alert if `UnhandledPromiseRejection` or `deleteMeeting failed` log rates exceed 0.1% of booking transactions.

### Rollout, Flagging & Rollback
- Rollout: Single atomic deployment following fix validation.
- Rollback: Revert `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` immediately if external calendar sync errors or unhandled rejections rise post-deployment.

### Dependencies & Supply Chain
- N/A: No new dependencies or packages introduced.

### Unverified Claims
- **Claim 1**: Dynamic object literal import achieves lazy loading. *Check*: Inspect Node.js module cache post-import; all modules in `{ k: import() }` evaluate on initial require.

---

# Executive Summary

Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` ("Async import of the appStore packages") aims to reduce startup overhead by asynchronously loading third-party app packages. However, the Chief Engineer's inspection reveals critical defects:

1. **Illusion of Lazy Loading (`packages/app-store/index.ts:1-33`)**: Placing `import("./...")` inside an object literal evaluates every import expression immediately when the module is imported, defeating the intended performance optimization.
2. **Dropped Async Operations (`vital/reschedule.ts:125`, `wipemycalother/reschedule.ts:125`, `bookings.tsx:553`, `handleCancelBooking.ts:460`)**: Concurrently invoking async functions inside `forEach` drops returned promises. Rejections escape `try/catch` handlers, creating unhandled promise rejections while rescheduling emails and cancellation updates fire before third-party calendar events and video rooms are deleted.
3. **Broken Synchronous Signatures (`CalendarManager.ts:28`)**: `getCalendarCredentials` remains synchronous but embeds unresolved promises into `item.calendar`.
4. **Zero Verification**: No tests were added to validate dynamic resolution or async deletion lifecycles.

**Chief Architect Ruling**: **REJECT**. Do not ship this branch. The implementation must be reworked with lazy accessor functions, proper `Promise.all` orchestration, and automated test coverage before approval.
