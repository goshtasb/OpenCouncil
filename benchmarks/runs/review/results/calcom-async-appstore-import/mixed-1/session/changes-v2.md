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