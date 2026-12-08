# Response to Objections

1. **Objection 1 (Attribution of Defects — Pre-Existing vs. Introduced)**: **Adopted** per Ruling 1. 
   - *Baseline on main (`36cfdc6`)*: Dropped deletion promises were already present in `packages/features/bookings/lib/handleCancelBooking.ts:458-470` (`forEach(async ...)`), and in `packages/app-store/vital/lib/reschedule.ts:124-134` and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` (unawaited promises before `sendRequestRescheduleEmail`).
   - *Delta in `2b2b1c0`*: `getCalendar` was converted from synchronous to async. Inside `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `viewer/bookings.tsx:553-567`, `getCalendar` now executes inside `forEach(async ...)`. If dynamic import or a constructor throws, the rejection escapes the enclosing `try/catch`. In Node 18 (`.nvmrc`, `package.json:118-119`), unhandled promise rejections terminate the process.
   - *Action taken*: Problem Statement, Risks, Summary, FR-2, and FR-3 explicitly distinguish the pre-existing dropped promises from the commit's fatal unhandled rejections, while closing both in touched lines using `await Promise.all(...)` and `for...of`.

2. **Objection 2 (CalendarManager Contract & Defect Framing)**: **Adopted** per Ruling 2.
   - Removed the citation of 02 Coding Practices §1.3 (LSP) and the claim of a broken synchronous signature (`getConnectedCalendars` already awaits `item.calendar` at `packages/core/CalendarManager.ts:48`).
   - Identified the real defect added at `CalendarManager.ts:28-29`: `getCalendar(credential)` is called before the `app.variant === "calendar"` filter. For non-calendar credentials, the returned promise is discarded unawaited, leaking unhandled rejections if it fails.
   - *Action taken*: FR-4 rewritten to filter on `app.variant === "calendar"` before calling `getCalendar`, and explicitly type `item.calendar` as `Promise<Calendar | null>`.

3. **Objection 3 (Lazy Loading Call Sites, Guards & Test Coverage)**: **Adopted** per Ruling 3.
   - Enumerated all 6 call sites requiring factory execution: `packages/app-store/_utils/getCalendar.ts:15`, `packages/core/videoClient.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, `packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, and `packages/trpc/server/routers/viewer/bookings.tsx:967`.
   - Added undefined-key guard requirements (`appStore[key]?.()`) for payment lookups where `dirName` can be undefined.
   - Added test T-1 mocking two app modules to assert only the invoked factory evaluates.

4. **Objection 4 (Invented Governance Outputs)**: **Adopted** per Ruling 4.
   - Removed unauthorized "Chief Architect Ruling: DO NOT SHIP / REJECT" and references to the Chief Engineer's inspection.
   - Formulated all findings as the Lead's evidence-backed claims for Council evaluation per 03 Documentation §6.

5. **Objection 5 (Unmeasurable Metrics & Scope Control)**: **Adopted** per Ruling 5.
   - Replaced unmeasurable latency and alert thresholds with checkable in-repo criteria: zero `unhandledRejection` events captured via `process.on('unhandledRejection')` in the test harness.
   - Moved production latency SLOs and APM alerting to "Follow-ups (not in this change)".

6. **Objection 6 (Measured In-Repo Test Paths & Singleton Mocking)**: **Adopted** per Ruling 6.
   - Measured: `git ls-files` confirmed that `packages/app-store/_utils/*.test.ts`, `packages/features/bookings/test/**`, `packages/trpc/server/routers/viewer/*.test.*`, and `CalendarManager.test.ts` do not exist.
   - Read `jest.config.ts`: test collection is rooted in `apps/web/test/lib/` using `tests/config/singleton.ts` (which already mocks `CalendarManager` and Prisma).
   - Re-anchored T-1 through T-4 under `apps/web/test/lib/` with controllable promise mocks, removed the phantom `CalendarManager.test.ts` citation, and bound verification to `yarn type-check` and `yarn test`.

7. **Objection 7 (Scope Creep & Follow-ups)**: **Adopted** per Ruling 7.
   - Moved `[appStore]` logger changes, 0.1% external alerting, and the 800ms SLO out of core PRD requirements into "Follow-ups (not in this change)".

=== REVISED DOCUMENT ===

# Product Brief

### Executive Summary
Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` attempts to convert 28 third-party integration imports in `packages/app-store/index.ts` to dynamic imports. However, evaluating `import()` expressions inside an object literal triggers all 28 imports immediately on module load, defeating lazy loading. Furthermore, converting `getCalendar` to an async function causes unhandled promise rejections within `vital/lib/reschedule.ts`, `wipemycalother/lib/reschedule.ts`, and `viewer/bookings.tsx` due to unawaited `forEach(async ...)` loops, crashing Node 18. This review specifies lazy loader factories `() => import(...)`, proper promise orchestration, and unhandled-rejection elimination.

### Problem Statement & Impact
- **Eager Dynamic Import**: `packages/app-store/index.ts:1-33` executes 28 `import()` promises upon module evaluation, failing to defer package resolution.
- **Unhandled Promise Rejections in Reschedule**: In `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `viewer/bookings.tsx:553-567`, `getCalendar` was made `async` inside `forEach(async ...)`. If dynamic import or service initialization throws, the rejection escapes the `try/catch` block. On Node 18 (`.nvmrc`), unhandled rejections terminate the process.
- **Pre-Existing Dropped Promises**: Reschedule loops and recurring booking cancellations (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`) already dropped `deleteEvent` and `deleteMeeting` promises on main (`36cfdc6`); converting callers to async without awaiting them leaves external events orphaned.
- **Discarded Non-Calendar Promises**: `packages/core/CalendarManager.ts:28-29` invokes `getCalendar(credential)` before checking `app.variant === "calendar"`. Non-calendar credentials discard the pending promise unawaited, leaking rejections if resolution fails.

### Solution & Scope
- **In Scope**:
  - Convert `packages/app-store/index.ts` to export lazy loader functions `() => import(...)` across all 28 apps.
  - Update all 6 appStore access sites with undefined guards (`appStore[key]?.()`).
  - Await calendar and video deletions in `vital`, `wipemycalother`, `viewer/bookings.tsx`, and `handleCancelBooking.ts` via `Promise.all` and `for...of`.
  - Gate `getCalendar` behind `app.variant === "calendar"` in `packages/core/CalendarManager.ts`.
  - Synchronize `apps/docs/pages/developer/app-store.mdx:43,56` per 03 Documentation §6.
- **Explicitly Out of Scope**: Modifying app business logic, database migrations, or third-party SDK behavior.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (Reschedule)**: When rescheduling a booking, the system MUST await calendar and video deletions before dispatching notifications so that stale calendar invites and double-bookings do not occur.
- **JTBD 2 (Cancellation)**: When cancelling a single or recurring booking, the system MUST await external calendar deletions across all credentials before finalizing database cancellation.

### Success Metrics
- **North Star**: Zero process crashes from unhandled promise rejections during app loading, rescheduling, or cancellations.
- **Guardrail Metrics**:
  - Zero unhandled promise rejections across the Jest test suite (`process.on('unhandledRejection')` listener assertion).
  - Passing type checks via `yarn type-check` and green test suite via `yarn test`.

### Risks & Mitigations
- **Process Termination Risk**: Unhandled async rejections in `forEach(async ...)` crash Node 18. *Mitigation*: Replace with `await Promise.all(...)` wrapped in existing error boundaries.
- **Undefined Factory Access**: Missing app keys (e.g., `paymentAppCredential?.app?.dirName`) throw `TypeError` if invoked directly. *Mitigation*: Mandatory optional chaining `appStore[key]?.()`.

### Key Assumptions & Chief Architect Rulings
- **Rulings Incorporated**: Chief Architect Rulings 1–7 bindingly applied: separating baseline bugs from commit regressions, fixing discarded promises in `CalendarManager.ts`, specifying lazy factories with guards, removing unanchored metrics, and using in-repo test infrastructure.

---

# PRD

### Verified Baseline
- **Base Commit**: `36cfdc68982f4cdb84119df9c052f564350ef72f`
- **Working Tree Commit**: `2b2b1c00f4f53f81b32c6d009dc46514d1b63339`
- **Impacted Files (12)**: `packages/app-store/_utils/getCalendar.ts`, `packages/app-store/index.ts`, `packages/app-store/vital/lib/reschedule.ts`, `packages/app-store/wipemycalother/lib/reschedule.ts`, `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts`, `packages/core/videoClient.ts`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/features/bookings/lib/handleNewBooking.ts`, `packages/lib/payment/deletePayment.ts`, `packages/lib/payment/handlePayment.ts`, `packages/trpc/server/routers/viewer/bookings.tsx`.

### Functional Requirements
- **FR-1 (Lazy App Store Loader Factories)**: `packages/app-store/index.ts` MUST export an object where each of the 28 app keys maps to a function returning a dynamic import promise (`() => import("./<app>")`).
  - Consumers MUST invoke the factory using optional chaining `appStore[key]?.()` across all 6 call sites:
    1. `packages/app-store/_utils/getCalendar.ts:15`
    2. `packages/core/videoClient.ts:26`
    3. `packages/features/bookings/lib/handleCancelBooking.ts:589`
    4. `packages/lib/payment/deletePayment.ts:16`
    5. `packages/lib/payment/handlePayment.ts:26`
    6. `packages/trpc/server/routers/viewer/bookings.tsx:967`
  - *Given* an app key, *When* accessed, *Then* the underlying module MUST NOT evaluate until the factory function is invoked.
- **FR-2 (Awaited Reschedule Deletions)**: In `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, the system MUST replace `forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` within the `try/catch` block before sending reschedule emails.
  - *Given* a booking with external integrations, *When* rescheduled, *Then* all calendar and video deletion promises MUST be awaited and any rejection MUST be caught by the enclosing `catch` block.
- **FR-3 (Deterministic Cancellation Deletions)**: In `packages/features/bookings/lib/handleCancelBooking.ts:458-472`, the system MUST await recurring booking deletions using `for...of` loops and collect all returned promises into `apiDeletes`, which MUST be awaited via `await Promise.all(apiDeletes)` prior to database record cancellation.
  - *Given* a recurring booking cancellation, *When* processed, *Then* all external calendar deletions MUST resolve before finalizing the database transaction.
- **FR-4 (Gated Calendar Credential Resolution)**: `packages/core/CalendarManager.ts:28-29` MUST evaluate `app.variant === "calendar"` before invoking `getCalendar(credential)`. If `app.variant !== "calendar"`, `getCalendar` MUST NOT be called. `item.calendar` MUST be explicitly typed as `Promise<Calendar | null>`.
  - *Given* credentials containing non-calendar integrations, *When* `getCalendarCredentials` runs, *Then* no dynamic import promise for a non-calendar app is instantiated or discarded.

### Non-Functional Requirements
- **Reliability (ISO/IEC 25010)**: Zero unhandled promise rejections during module loading, booking rescheduling, or booking cancellations.
- **Performance**: Third-party app dependencies MUST NOT evaluate upon importing `@calcom/app-store`.
- **Security & Privacy**: N/A: No credentials or authentication payloads are logged or exposed.
- **Accessibility & i18n**: N/A: Backend service orchestration change only.
- **Cost**: Eliminates memory overhead of prematurely importing 28 SDK modules on serverless/API boot.

### Invariants & Architecture Compliance
- **Vertical Slice Architecture (01 Architecture §2.3)**: App store public API contracts in `packages/app-store/index.ts` MUST maintain uniform export typing.
- **Functional Core, Imperative Shell (02 Coding Practices §2)**: The imperative shell MUST deterministically await external API side-effects and handle rejection boundaries explicitly.

### Engineering Standards Compliance
- **00 Manifest §How to Use**: Applies S-01, S-02, and S-03.
- **01 Architecture §2.3**: `packages/app-store/index.ts` serves as the public interface contract for integration access.
- **02 Coding Practices §2**: Eliminates unawaited side-effects in imperative handlers.
- **02 Coding Practices §5**: Eliminates unhandled promise rejections escaping error handling boundaries at system entry points.
- **02 Coding Practices §6**: All tests collocated and integrated into existing Jest harness.
- **03 Documentation §6**: Developer documentation at `apps/docs/pages/developer/app-store.mdx:43,56` MUST be updated from `import your app` to `add your app as a lazy import factory () => import(...)`.

### Standards & Compliance
- **Reliability & Rollback**: Reverting commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` cleanly restores working static imports without schema migrations or data loss.

### Test Plan
- **T-1 (Unit - Lazy Loading Verification)**: `apps/web/test/lib/appStoreLazy.test.ts`. Use `jest.mock` on two apps (`applecalendar`, `googlecalendar`). Import `@calcom/app-store`. Assert neither mock evaluated. Invoke `appStore.applecalendar()`. Assert only `applecalendar` evaluated.
- **T-2 (Integration - Reschedule Rejection Handling)**: `apps/web/test/lib/rescheduleDeletions.test.ts`. Mock `getCalendar` returning a rejecting promise. Invoke `reschedule` logic from `vital` and `viewer/bookings.tsx`. Assert error is caught in `try/catch` and `process.on('unhandledRejection')` captures 0 rejections.
- **T-3 (Integration - Cancellation Promise Awaiting)**: `apps/web/test/lib/cancelDeletions.test.ts`. Mock `deleteEvent` with delayed promise resolution. Verify `handleCancelBooking` awaits all deletions before executing DB delete operations.
- **T-4 (Unit - Calendar Credential Filtering)**: `apps/web/test/lib/calendarCredentialsFilter.test.ts`. Pass credential payload with `app.variant !== "calendar"`. Assert `getCalendar` is not invoked and no dangling promises are generated.
- **Automated Gates**: `yarn type-check` and `yarn test` must pass with zero failures.

### Traceability
- FR-1 → T-1 (`apps/web/test/lib/appStoreLazy.test.ts`)
- FR-2 → T-2 (`apps/web/test/lib/rescheduleDeletions.test.ts`)
- FR-3 → T-3 (`apps/web/test/lib/cancelDeletions.test.ts`)
- FR-4 → T-4 (`apps/web/test/lib/calendarCredentialsFilter.test.ts`)

### Observability & Operability
- **Process Safety**: Registering a global `unhandledRejection` listener during test execution verifies rejection containment. Runbook: Any uncaught rejection in Node 18 indicates missing `await` or missing error wrapper in an imperative shell caller.

### Rollout, Flagging & Rollback
- **Rollout**: Atomic pull request merge following validation of `yarn type-check` and Jest suite.
- **Rollback**: `git revert 2b2b1c00f4f53f81b32c6d009dc46514d1b63339` restores static imports with zero database or configuration side-effects.

### Dependencies & Supply Chain
- N/A: No new dependencies or third-party packages introduced.

### Unverified Claims
- **Claim 1**: Next.js / Webpack build successfully chunks each `() => import(...)` into a separate bundle. *Verification*: Execute `yarn build` and verify separate chunk emission for `@calcom/app-store` integrations.
- **Claim 2**: Third-party calendar SDKs never throw synchronously before returning promises. *Verification*: T-2 tests both synchronous throw and rejected promise scenarios.

### Follow-ups (not in this change)
- Add structured `[appStore]` logger metrics for tracking dynamic import load latencies and failures.
- Establish APM alerting if external calendar API deletion failures exceed 0.1% of cancellations.
- Instrument p95 latency benchmarks for booking reschedule endpoints.

---

# Executive Summary

Commit `2b2b1c00f4f53f81b32c6d009dc46514d1b63339` ("Async import of the appStore packages") aims to reduce startup overhead by dynamically loading third-party integration packages. Council deliberation reveals two distinct categories of defects:

1. **Defects Introduced by `2b2b1c0`**:
   - **Eager Import Evaluation (`packages/app-store/index.ts:1-33`)**: Immediate `import()` statements inside an object literal evaluate on module load, failing to defer the loading of 28 integration packages.
   - **Unhandled Rejection Crashes (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `viewer/bookings.tsx:553`)**: Making `getCalendar` async inside unawaited `forEach(async ...)` loops allows import or constructor rejections to bypass enclosing `try/catch` handlers. On Node 18, this crashes the process.
   - **Discarded Promises (`packages/core/CalendarManager.ts:28-29`)**: `getCalendar` is called before filtering by `app.variant === "calendar"`, discarding unhandled promises for non-calendar credentials.
2. **Pre-Existing Baseline Defects**:
   - Unawaited deletion promises during recurring cancellations (`handleCancelBooking.ts:458-470`) and reschedule loops existed on main (`36cfdc6`).

**Lead Recommendation**: Do not ship in its current form. Rework `packages/app-store/index.ts` to export factory functions `() => import(...)`, guard lookups with optional chaining (`appStore[key]?.()`), await all deletion operations using `Promise.all` and `for...of`, gate calendar credentials before invoking `getCalendar`, update developer docs, and enforce zero unhandled rejections across `yarn type-check` and `yarn test`.