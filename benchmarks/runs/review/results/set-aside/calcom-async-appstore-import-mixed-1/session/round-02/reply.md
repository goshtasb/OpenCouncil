VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

The draft follows Rulings 1–6. I checked it against the code at `b188954`. The reschedule loops, the payment sites and the `getCalendarCredentials` guard are described correctly. Two errors remain. Fixing the first changes what gets built and tested. The second is a false statement about this repository that would go into the approved PRD.

1. **FR-5, Risk 2 and Executive Summary item 2 tell the developer to pass the wrong event IDs in the recurring-cancel fix.**
   - **What the draft says:** push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise.
   - **Why that is wrong:** in this function, `uid` and `externalCalendarId` belong to the outer booking reference, taken from `bookingCalendarReference` at `packages/features/bookings/lib/handleCancelBooking.ts:444`.
   - **What the code actually does:** the recurring loop at `:462-468` declares its own `uid` and `externalCalendarId` for each booking in the series (`const { uid, externalCalendarId } = bookingRef;` at `:465`, where `bookingRef = updBooking.references.find(...)` at `:463`).
   - **Effect if built as written:** the first occurrence's event is deleted N times. The other occurrences in the series stay on the external calendar. That is a new defect on top of the original one.
   - **Required change:**
     - Rewrite FR-5 to say: for each `_calendar` credential, `await getCalendar(credential)`. Then, for each `updBooking` with a `_calendar` reference, push `calendar?.deleteEvent(bookingRef.uid, evt, bookingRef.externalCalendarId)` into `apiDeletes`. This is the promise itself, not its awaited value.
     - Use a `for…of` loop instead of `.forEach(async …)`.
     - Keep `await Promise.all(apiDeletes)` at `:617`.
     - Make the same wording change in Risk 2 and Executive Summary item 2.
     - Extend T-4: with a series of at least 2 occurrences, assert that `deleteEvent` is called once per occurrence with that occurrence's `bookingRef.uid` and `externalCalendarId`, and that every call settles before `:652` resolves.

2. **The "Unverified Claims" section is factually wrong.**
   - **What the draft says:** Claim 1 says the comment "until virtual calendar is done" is "Not present in this checkout".
   - **What is actually there:** the comment `// This can set previous time as available, until virtual calendar is done` is at:
     - `packages/app-store/vital/lib/reschedule.ts:116`
     - `packages/app-store/wipemycalother/lib/reschedule.ts:116`
     - `packages/trpc/server/routers/viewer/bookings.tsx:545`
   - **Why it matters:** S-03 Documentation §6 forbids docs that mislead.
   - **Required change:** say the comment is present at those three lines. Say it describes a known limitation (deleting the external event frees the slot before the reschedule is done). It does not show that any deletion is handled elsewhere. FR-4 and T-3 make the deletions awaited no matter what the comment says.

Checked and correct (no objection):
- **Other callers:** `getCalendarCredentials` is also called at `apps/web/pages/api/availability/calendar.ts:83` and `packages/trpc/server/routers/viewer.tsx:367,442`. Every one passes its result straight to `getConnectedCalendars`, which awaits `item.calendar` inside its own `try` (`CalendarManager.ts:48`). No other code reads `.calendar` from that result.
- **Remaining sync calls:** across `apps/` and `packages/`, `CalendarManager.ts:28` is the only call to `getCalendar(` or use of `appStore[` that is still not awaited. FR-2's `variant === "calendar"` guard fixes it.
- **`getBusyVideoTimes`:** its only outside caller, `packages/core/getBusyTimes.ts:137`, already awaits it.
- **`requestReschedule`:** `bookings.tsx:553-567` has no `try` around the loop, so the FR-4 fail-closed rule (the mutation rejects before `sendRequestRescheduleEmail` at `:570`) can be built as stated.
- **The two `reschedule.ts` files:** both wrap the loop in `try`/`logger.error` (`vital/lib/reschedule.ts:124-139`).
- **Line references:**
  - Docs lines `apps/docs/pages/developer/app-store.mdx:43,56` match.
  - `package.json:119` is `"node": ">=18.x"`.
  - The bare `await apiDeletes` is at `handleCancelBooking.ts:617`.

Notes (not objections):
- With `.catch` added to each `appStore` entry, a module that fails to load resolves to `undefined`. Callers then hit the existing "not implemented" warn and return `null`. T-1 or T-5 should pin that fallback.

Not checked:
- I did not run `yarn type-check`, `yarn lint` or `yarn test`. This worktree has no `node_modules`, so whether the `"lib" in app` / `"PaymentService" in paymentApp.lib` checks still type-check is unverified. That is still Ruling 6's gate.
- I did not re-run a `9d7b693` vs `b188954` diff for this round; I relied on the Round 1 rulings.
- I did not review `EventManager.ts` or `handleNewBooking.ts` beyond the lines this change touches.
- I made no checks at runtime or in a bundler of when the dynamic imports actually load.