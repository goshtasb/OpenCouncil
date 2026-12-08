=== S1 (blocking finding) ===
1. **`packages/app-store/index.ts:3-30`**: the change does not do what the commit says ("Async import of the appStore packages"). Each value is written as `import("./x")`, which starts loading the module as soon as `index.ts` is first loaded. So all 28 app modules still load up front, exactly as the old static imports did. Nothing is deferred, and every caller now has to `await` for no gain. There is also a new risk. If one of these imports fails, the failure sits as a rejected promise that nothing handles until some code awaits that specific key, and Node can report it as an unhandled rejection. Before, the same failure was a normal load-time error. **Fix:** store functions instead, e.g. `applecalendar: () => import("./applecalendar")`, and call them at each use site: `await appStore[key]?.()`. That touches `getCalendar.ts:15`, `videoClient.ts:26`, `handleCancelBooking.ts:589`, `deletePayment.ts:16`, `handlePayment.ts:26` and `bookings.tsx:967`.

=== S2 (blocking finding) ===
2. **`packages/trpc/server/routers/viewer/bookings.tsx:553`, `packages/app-store/vital/lib/reschedule.ts:125`, `packages/app-store/wipemycalother/lib/reschedule.ts:125`**: the change turns the callback into `forEach(async …)` and adds `await getCalendar(...)` inside it. Before, if `getCalendar` or the `CalendarService` constructor threw, the error happened synchronously:
   - In vital and wipemycalother, the surrounding `try/catch` (lines 124/135) caught and logged it.
   - In `bookings.tsx`, it failed the tRPC mutation.

   Now `forEach` ignores the promises the callback returns. That `try/catch` can no longer catch anything. Any failure becomes an unhandled rejection, while the mutation reports success and the reschedule emails still go out. **Fix:** `await Promise.all(bookingRefsFiltered.map(async (bookingRef) => { … }))`, or a `for…of` loop with `await`. Either also makes the result of `deleteEvent`/`deleteMeeting` actually awaited.

=== S3 (blocking finding) ===
3. **No tests for any of this.** None of the 12 changed files has a test that exercises the new async paths: `getCalendar`, `getVideoAdapters`, `handlePayment`, `deletePayment`, or the reschedule and cancel flows. The only related test, `apps/web/test/lib/getSchedule.test.ts:21,1374`, replaces `CalendarManager` with a mock (`CalendarManagerMock`), so the new `await getCalendar` code never runs there. I also did not run `tsc` or the test suite in this review, so the change is not shown to typecheck or pass. **Fix:** at minimum, add tests that check `getCalendar` and `getVideoAdapters` return a working service/adapter for one known app and `null`/`[]` for an unknown type, and run type-check and the tests before merging.

=== S4 (non-blocking finding) ===
1. **`packages/core/CalendarManager.ts:28`**: `getCalendarCredentials` now puts an unawaited `Promise<Calendar | null>` in the `calendar` field. This silently changes what the exported function returns. The current callers (`viewer.tsx:367,442` and `apps/web/pages/api/availability/calendar.ts:83`) only pass it to `getConnectedCalendars`, which awaits it at line 48 inside its `try`, so they work. But `getCalendar` is called before the `app.variant === "calendar"` check. For apps that are not the calendar variant, the promise is thrown away, so a rejection there would be unhandled. **Fix:** call `getCalendar` only inside the variant branch, or drop the field and call `getCalendar` inside `getConnectedCalendars`.

=== S5 (non-blocking finding) ===
2. **`packages/features/bookings/lib/handleCancelBooking.ts:458-470`**: this bug existed before the change, but the diff edits this block. `forEach(async …)` pushes to `apiDeletes` only after an `await`, so the later `Promise.all(apiDeletes)` usually runs before anything has been pushed. Recurring-event calendar deletes are not awaited, and their errors are lost. Use `for…of` with `await`, like the change already does at lines 477-483.

=== S6 (non-blocking finding) ===
3. **`packages/core/videoClient.ts:24-33`**: `getVideoAdapters` now waits for each app one after another. This is harmless today because the imports are already in flight. Once fix 1 makes them truly lazy, it will load apps serially. Consider `Promise.all` at that point.

=== S7 (non-blocking finding) ===
4. **`packages/app-store/index.ts:2`**: the commented example now points to `./example`, but no such directory exists (the original comment referred to `./_example`). This is a cosmetic, stale comment.
