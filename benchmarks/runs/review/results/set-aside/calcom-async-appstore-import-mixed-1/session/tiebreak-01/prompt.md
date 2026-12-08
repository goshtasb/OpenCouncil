# Council Tie-Break — Session 20261115013833-review-pr, Round 1

## Task
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (12): packages/app-store/_utils/getCalendar.ts, packages/app-store/index.ts, packages/app-store/vital/lib/reschedule.ts, packages/app-store/wipemycalother/lib/reschedule.ts, packages/core/CalendarManager.ts, packages/core/EventManager.ts, packages/core/videoClient.ts, packages/features/bookings/lib/handleCancelBooking.ts, packages/features/bookings/lib/handleNewBooking.ts, packages/lib/payment/deletePayment.ts, packages/lib/payment/handlePayment.ts, packages/trpc/server/routers/viewer/bookings.tsx

```diff
diff --git a/packages/app-store/_utils/getCalendar.ts b/packages/app-store/_utils/getCalendar.ts
index 8a32948..10c60ed 100644
--- a/packages/app-store/_utils/getCalendar.ts
+++ b/packages/app-store/_utils/getCalendar.ts
@@ -6,13 +6,13 @@ import appStore from "..";
 
 const log = logger.getChildLogger({ prefix: ["CalendarManager"] });
 
-export const getCalendar = (credential: CredentialPayload | null): Calendar | null => {
+export const getCalendar = async (credential: CredentialPayload | null): Promise<Calendar | null> => {
   if (!credential || !credential.key) return null;
   let { type: calendarType } = credential;
   if (calendarType?.endsWith("_other_calendar")) {
     calendarType = calendarType.split("_other_calendar")[0];
   }
-  const calendarApp = appStore[calendarType.split("_").join("") as keyof typeof appStore];
+  const calendarApp = await appStore[calendarType.split("_").join("") as keyof typeof appStore];
   if (!(calendarApp && "lib" in calendarApp && "CalendarService" in calendarApp.lib)) {
     log.warn(`calendar of type ${calendarType} is not implemented`);
     return null;
diff --git a/packages/app-store/index.ts b/packages/app-store/index.ts
index 2aacc67..e232b9f 100644
--- a/packages/app-store/index.ts
+++ b/packages/app-store/index.ts
@@ -1,63 +1,33 @@
-// import * as example from "./_example";
-import * as applecalendar from "./applecalendar";
-import * as caldavcalendar from "./caldavcalendar";
-import * as closecom from "./closecom";
-import * as dailyvideo from "./dailyvideo";
-import * as exchange2013calendar from "./exchange2013calendar";
-import * as exchange2016calendar from "./exchange2016calendar";
-import * as exchangecalendar from "./exchangecalendar";
-import * as facetime from "./facetime";
-import * as giphy from "./giphy";
-import * as googlecalendar from "./googlecalendar";
-import * as googlevideo from "./googlevideo";
-import * as hubspot from "./hubspot";
-import * as huddle01video from "./huddle01video";
-import * as jitsivideo from "./jitsivideo";
-import * as larkcalendar from "./larkcalendar";
-import * as office365calendar from "./office365calendar";
-import * as office365video from "./office365video";
-import * as plausible from "./plausible";
-import * as salesforce from "./salesforce";
-import * as sendgrid from "./sendgrid";
-import * as stripepayment from "./stripepayment";
-import * as sylapsvideo from "./sylapsvideo";
-import * as tandemvideo from "./tandemvideo";
-import * as vital from "./vital";
-import * as wipemycalother from "./wipemycalother";
-import * as zapier from "./zapier";
-import * as zohocrm from "./zohocrm";
-import * as zoomvideo from "./zoomvideo";
-
 const appStore = {
-  //   example,
-  applecalendar,
-  caldavcalendar,
-  closecom,
-  dailyvideo,
-  googlecalendar,
-  googlevideo,
-  hubspot,
-  huddle01video,
-  jitsivideo,
-  sylapsvideo,
-  larkcalendar,
-  office365calendar,
-  office365video,
-  plausible,
-  salesforce,
-  zohocrm,
-  sendgrid,
-  stripepayment,
-  tandemvideo,
-  vital,
-  zoomvideo,
-  wipemycalother,
-  giphy,
-  zapier,
-  exchange2013calendar,
-  exchange2016calendar,
-  exchangecalendar,
-  facetime,
+  // example: import("./example"),
+  applecalendar: import("./applecalendar"),
+  caldavcalendar: import("./caldavcalendar"),
+  closecom: import("./closecom"),
+  dailyvideo: import("./dailyvideo"),
+  googlecalendar: import("./googlecalendar"),
+  googlevideo: import("./googlevideo"),
+  hubspot: import("./hubspot"),
+  huddle01video: import("./huddle01video"),
+  jitsivideo: import("./jitsivideo"),
+  larkcalendar: import("./larkcalendar"),
+  office365calendar: import("./office365calendar"),
+  office365video: import("./office365video"),
+  plausible: import("./plausible"),
+  salesforce: import("./salesforce"),
+  zohocrm: import("./zohocrm"),
+  sendgrid: import("./sendgrid"),
+  stripepayment: import("./stripepayment"),
+  tandemvideo: import("./tandemvideo"),
+  vital: import("./vital"),
+  zoomvideo: import("./zoomvideo"),
+  wipemycalother: import("./wipemycalother"),
+  giphy: import("./giphy"),
+  zapier: import("./zapier"),
+  exchange2013calendar: import("./exchange2013calendar"),
+  exchange2016calendar: import("./exchange2016calendar"),
+  exchangecalendar: import("./exchangecalendar"),
+  facetime: import("./facetime"),
+  sylapsvideo: import("./sylapsvideo"),
 };
 
 export default appStore;
diff --git a/packages/app-store/vital/lib/reschedule.ts b/packages/app-store/vital/lib/reschedule.ts
index d216a98..07733c5 100644
--- a/packages/app-store/vital/lib/reschedule.ts
+++ b/packages/app-store/vital/lib/reschedule.ts
@@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
       (ref) => !!credentialsMap.get(ref.type)
     );
     try {
-      bookingRefsFiltered.forEach((bookingRef) => {
+      bookingRefsFiltered.forEach(async (bookingRef) => {
         if (bookingRef.uid) {
           if (bookingRef.type.endsWith("_calendar")) {
-            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
             return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
           } else if (bookingRef.type.endsWith("_video")) {
             return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
diff --git a/packages/app-store/wipemycalother/lib/reschedule.ts b/packages/app-store/wipemycalother/lib/reschedule.ts
index 5e73509..bf62fdc 100644
--- a/packages/app-store/wipemycalother/lib/reschedule.ts
+++ b/packages/app-store/wipemycalother/lib/reschedule.ts
@@ -122,10 +122,10 @@ const Reschedule = async (bookingUid: string, cancellationReason: string) => {
       (ref) => !!credentialsMap.get(ref.type)
     );
     try {
-      bookingRefsFiltered.forEach((bookingRef) => {
+      bookingRefsFiltered.forEach(async (bookingRef) => {
         if (bookingRef.uid) {
           if (bookingRef.type.endsWith("_calendar")) {
-            const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+            const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
             return calendar?.deleteEvent(bookingRef.uid, builder.calendarEvent);
           } else if (bookingRef.type.endsWith("_video")) {
             return deleteMeeting(credentialsMap.get(bookingRef.type), bookingRef.uid);
diff --git a/packages/core/CalendarManager.ts b/packages/core/CalendarManager.ts
index 4d5bf31..9a5c312 100644
--- a/packages/core/CalendarManager.ts
+++ b/packages/core/CalendarManager.ts
@@ -28,6 +28,7 @@ export const getCalendarCredentials = (credentials: Array<CredentialPayload>) =>
         const calendar = getCalendar(credential);
         return app.variant === "calendar" ? [{ integration: app, credential, calendar }] : [];
       });
+
       return credentials.length ? credentials : [];
     });
 
@@ -43,8 +44,8 @@ export const getConnectedCalendars = async (
   const connectedCalendars = await Promise.all(
     calendarCredentials.map(async (item) => {
       try {
-        const { calendar, integration, credential } = item;
-
+        const { integration, credential } = item;
+        const calendar = await item.calendar;
         // Don't leak credentials to the client
         const credentialId = credential.id;
         if (!calendar) {
@@ -138,7 +139,7 @@ export const getCachedResults = async (
   selectedCalendars: SelectedCalendar[]
 ): Promise<EventBusyDate[][]> => {
   const calendarCredentials = withCredentials.filter((credential) => credential.type.endsWith("_calendar"));
-  const calendars = calendarCredentials.map((credential) => getCalendar(credential));
+  const calendars = await Promise.all(calendarCredentials.map((credential) => getCalendar(credential)));
   performance.mark("getBusyCalendarTimesStart");
   const results = calendars.map(async (c, i) => {
     /** Filter out nulls */
@@ -229,7 +230,7 @@ export const createEvent = async (
   calEvent: CalendarEvent
 ): Promise<EventResult<NewCalendarEventType>> => {
   const uid: string = getUid(calEvent);
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   let success = true;
   let calError: string | undefined = undefined;
 
@@ -280,7 +281,7 @@ export const updateEvent = async (
   externalCalendarId: string | null
 ): Promise<EventResult<NewCalendarEventType>> => {
   const uid = getUid(calEvent);
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   let success = false;
   let calError: string | undefined = undefined;
   let calWarnings: string[] | undefined = [];
@@ -326,12 +327,12 @@ export const updateEvent = async (
   };
 };
 
-export const deleteEvent = (
+export const deleteEvent = async (
   credential: CredentialPayload,
   uid: string,
   event: CalendarEvent
 ): Promise<unknown> => {
-  const calendar = getCalendar(credential);
+  const calendar = await getCalendar(credential);
   if (calendar) {
     return calendar.deleteEvent(uid, event);
   }
diff --git a/packages/core/EventManager.ts b/packages/core/EventManager.ts
index d8bc62d..4b3b356 100644
--- a/packages/core/EventManager.ts
+++ b/packages/core/EventManager.ts
@@ -485,8 +485,7 @@ export default class EventManager {
               id: oldCalendarEvent.credentialId,
             },
           });
-          const calendar = getCalendar(calendarCredential);
-
+          const calendar = await getCalendar(calendarCredential);
           await calendar?.deleteEvent(oldCalendarEvent.uid, event, oldCalendarEvent.externalCalendarId);
         }
       }
diff --git a/packages/core/videoClient.ts b/packages/core/videoClient.ts
index ff5308b..06887ce 100644
--- a/packages/core/videoClient.ts
+++ b/packages/core/videoClient.ts
@@ -18,21 +18,25 @@ const log = logger.getChildLogger({ prefix: ["[lib] videoClient"] });
 const translator = short();
 
 // factory
-const getVideoAdapters = (withCredentials: CredentialPayload[]): VideoApiAdapter[] =>
-  withCredentials.reduce<VideoApiAdapter[]>((acc, cred) => {
+const getVideoAdapters = async (withCredentials: CredentialPayload[]): Promise<VideoApiAdapter[]> => {
+  const videoAdapters: VideoApiAdapter[] = [];
+
+  for (const cred of withCredentials) {
     const appName = cred.type.split("_").join(""); // Transform `zoom_video` to `zoomvideo`;
-    const app = appStore[appName as keyof typeof appStore];
+    const app = await appStore[appName as keyof typeof appStore];
+
     if (app && "lib" in app && "VideoApiAdapter" in app.lib) {
       const makeVideoApiAdapter = app.lib.VideoApiAdapter as VideoApiAdapterFactory;
       const videoAdapter = makeVideoApiAdapter(cred);
-      acc.push(videoAdapter);
-      return acc;
+      videoAdapters.push(videoAdapter);
     }
-    return acc;
-  }, []);
+  }
+
+  return videoAdapters;
+};
 
-const getBusyVideoTimes = (withCredentials: CredentialPayload[]) =>
-  Promise.all(getVideoAdapters(withCredentials).map((c) => c?.getAvailability())).then((results) =>
+const getBusyVideoTimes = async (withCredentials: CredentialPayload[]) =>
+  Promise.all((await getVideoAdapters(withCredentials)).map((c) => c?.getAvailability())).then((results) =>
     results.reduce((acc, availability) => acc.concat(availability), [] as (EventBusyDate | undefined)[])
   );
 
@@ -45,7 +49,7 @@ const createMeeting = async (credential: CredentialWithAppName, calEvent: Calend
     );
   }
 
-  const videoAdapters = getVideoAdapters([credential]);
+  const videoAdapters = await getVideoAdapters([credential]);
   const [firstVideoAdapter] = videoAdapters;
   let createdMeeting;
   let returnObject: {
@@ -104,7 +108,7 @@ const updateMeeting = async (
 
   let success = true;
 
-  const [firstVideoAdapter] = getVideoAdapters([credential]);
+  const [firstVideoAdapter] = await getVideoAdapters([credential]);
   const updatedMeeting =
     credential && bookingRef
       ? await firstVideoAdapter?.updateMeeting(bookingRef, calEvent).catch(async (e) => {
@@ -135,9 +139,9 @@ const updateMeeting = async (
   };
 };
 
-const deleteMeeting = (credential: CredentialPayload, uid: string): Promise<unknown> => {
+const deleteMeeting = async (credential: CredentialPayload, uid: string): Promise<unknown> => {
   if (credential) {
-    const videoAdapter = getVideoAdapters([credential])[0];
+    const videoAdapter = (await getVideoAdapters([credential]))[0];
     // There are certain video apps with no video adapter defined. e.g. riverby,whereby
     if (videoAdapter) {
       return videoAdapter.deleteMeeting(uid);
@@ -155,7 +159,7 @@ const createMeetingWithCalVideo = async (calEvent: CalendarEvent) => {
   } catch (e) {
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
@@ -178,7 +182,7 @@ const getRecordingsOfCalVideoByRoomName = async (
     console.error("Error: Cal video provider is not installed.");
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
@@ -199,7 +203,7 @@ const getDownloadLinkOfCalVideoByRecordingId = async (recordingId: string) => {
     console.error("Error: Cal video provider is not installed.");
     return;
   }
-  const [videoAdapter] = getVideoAdapters([
+  const [videoAdapter] = await getVideoAdapters([
     {
       id: 0,
       appId: "daily-video",
diff --git a/packages/features/bookings/lib/handleCancelBooking.ts b/packages/features/bookings/lib/handleCancelBooking.ts
index 679d8bd..dd87a16 100644
--- a/packages/features/bookings/lib/handleCancelBooking.ts
+++ b/packages/features/bookings/lib/handleCancelBooking.ts
@@ -240,7 +240,7 @@ async function handler(req: CustomRequest) {
               integrationsToDelete.push(deleteMeeting(credential, reference.uid));
             }
             if (reference.type.includes("_calendar")) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.deleteEvent(reference.uid, evt, reference.externalCalendarId)
@@ -262,7 +262,7 @@ async function handler(req: CustomRequest) {
               );
             }
             if (reference.type.includes("_calendar")) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.updateEvent(reference.uid, updatedEvt, reference.externalCalendarId)
@@ -449,7 +449,7 @@ async function handler(req: CustomRequest) {
         (credential) => credential.id === credentialId
       );
       if (calendarCredential) {
-        const calendar = getCalendar(calendarCredential);
+        const calendar = await getCalendar(calendarCredential);
         if (
           bookingToDelete.eventType?.recurringEvent &&
           bookingToDelete.recurringEventId &&
@@ -458,7 +458,7 @@ async function handler(req: CustomRequest) {
           bookingToDelete.user.credentials
             .filter((credential) => credential.type.endsWith("_calendar"))
             .forEach(async (credential) => {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               for (const updBooking of updatedBookings) {
                 const bookingRef = updBooking.references.find((ref) => ref.type.includes("_calendar"));
                 if (bookingRef) {
@@ -474,12 +474,13 @@ async function handler(req: CustomRequest) {
       }
     } else {
       // For bookings made before the refactor we go through the old behaviour of running through each calendar credential
-      bookingToDelete.user.credentials
-        .filter((credential) => credential.type.endsWith("_calendar"))
-        .forEach((credential) => {
-          const calendar = getCalendar(credential);
-          apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
-        });
+      const calendarCredentials = bookingToDelete.user.credentials.filter((credential) =>
+        credential.type.endsWith("_calendar")
+      );
+      for (const credential of calendarCredentials) {
+        const calendar = await getCalendar(credential);
+        apiDeletes.push(calendar?.deleteEvent(uid, evt, externalCalendarId) as Promise<unknown>);
+      }
     }
   }
 
@@ -585,7 +586,7 @@ async function handler(req: CustomRequest) {
     }
 
     // Posible to refactor TODO:
-    const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
+    const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
     if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
       console.warn(`payment App service of type ${paymentApp} is not implemented`);
       return null;
diff --git a/packages/features/bookings/lib/handleNewBooking.ts b/packages/features/bookings/lib/handleNewBooking.ts
index 9776737..9fe941e 100644
--- a/packages/features/bookings/lib/handleNewBooking.ts
+++ b/packages/features/bookings/lib/handleNewBooking.ts
@@ -885,7 +885,7 @@ async function handler(
               integrationsToDelete.push(deleteMeeting(credential, reference.uid));
             }
             if (reference.type.includes("_calendar") && originalBookingEvt) {
-              const calendar = getCalendar(credential);
+              const calendar = await getCalendar(credential);
               if (calendar) {
                 integrationsToDelete.push(
                   calendar?.deleteEvent(reference.uid, originalBookingEvt, reference.externalCalendarId)
diff --git a/packages/lib/payment/deletePayment.ts b/packages/lib/payment/deletePayment.ts
index b4e1fb4..9afa9b3 100644
--- a/packages/lib/payment/deletePayment.ts
+++ b/packages/lib/payment/deletePayment.ts
@@ -13,7 +13,7 @@ const deletePayment = async (
     } | null;
   }
 ): Promise<boolean> => {
-  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
+  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
   if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
     console.warn(`payment App service of type ${paymentApp} is not implemented`);
     return false;
diff --git a/packages/lib/payment/handlePayment.ts b/packages/lib/payment/handlePayment.ts
index dcded8e..ff65249 100644
--- a/packages/lib/payment/handlePayment.ts
+++ b/packages/lib/payment/handlePayment.ts
@@ -23,7 +23,7 @@ const handlePayment = async (
     uid: string;
   }
 ) => {
-  const paymentApp = appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
+  const paymentApp = await appStore[paymentAppCredentials?.app?.dirName as keyof typeof appStore];
   if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
     console.warn(`payment App service of type ${paymentApp} is not implemented`);
     return null;
diff --git a/packages/trpc/server/routers/viewer/bookings.tsx b/packages/trpc/server/routers/viewer/bookings.tsx
index 8292e1b..e4c34cd 100644
--- a/packages/trpc/server/routers/viewer/bookings.tsx
+++ b/packages/trpc/server/routers/viewer/bookings.tsx
@@ -550,10 +550,10 @@ export const bookingsRouter = router({
         const bookingRefsFiltered: BookingReference[] = bookingToReschedule.references.filter(
           (ref) => !!credentialsMap.get(ref.type)
         );
-        bookingRefsFiltered.forEach((bookingRef) => {
+        bookingRefsFiltered.forEach(async (bookingRef) => {
           if (bookingRef.uid) {
             if (bookingRef.type.endsWith("_calendar")) {
-              const calendar = getCalendar(credentialsMap.get(bookingRef.type));
+              const calendar = await getCalendar(credentialsMap.get(bookingRef.type));
 
               return calendar?.deleteEvent(
                 bookingRef.uid,
@@ -964,7 +964,7 @@ export const bookingsRouter = router({
             }
 
             // Posible to refactor TODO:
-            const paymentApp = appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
+            const paymentApp = await appStore[paymentAppCredential?.app?.dirName as keyof typeof appStore];
             if (!(paymentApp && "lib" in paymentApp && "PaymentService" in paymentApp.lib)) {
               console.warn(`payment App service of type ${paymentApp} is not implemented`);
               return null;
```

## Current Draft
# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` ("Async import of the appStore packages") replaces static namespace imports in `packages/app-store/index.ts` with dynamic `import()` promises and updates calendar, video, payment, and booking callers across 12 files to `await` app module resolution. **Verdict: Do not ship as-is.** The change introduces unawaited `async` `forEach` callbacks that break error handling and race completion in reschedule and recurring-cancellation flows, and its object-literal `import("./...")` values still execute eagerly at module load time rather than lazily on demand.

## Problem Statement & Impact
`packages/app-store/index.ts:1-63` (at base `9d7b69303287b1005c15102f9f55fb1c68d653df`) statically imported all 28 app packages whenever `@calcom/app-store` was imported by calendar (`getCalendar.ts:5`), video (`videoClient.ts:4`), payment (`deletePayment.ts:3`, `handlePayment.ts:3`), or booking handlers (`handleCancelBooking.ts:5`, `bookings.tsx:6`). Converting `appStore` entries to async imports without awaiting all call sites causes race conditions, silent unhandled promise rejections, and incomplete third-party calendar/video deletions during booking cancellation and rescheduling.

## Solution & Scope
- **In Scope**:
  1. Async resolution of app modules in `packages/app-store/index.ts:1-33` (and converting eager `import("./...")` properties to on-demand thunks `() => import("./...")` or awaiting all resulting promises safely).
  2. Async `getCalendar` in `packages/app-store/_utils/getCalendar.ts:9-23` and its callers in `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts:488`, `packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/app-store/vital/lib/reschedule.ts:128`, `packages/app-store/wipemycalother/lib/reschedule.ts:128`, and `packages/trpc/server/routers/viewer/bookings.tsx:556`.
  3. Async `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` in `packages/core/videoClient.ts:21-217`.
  4. Async payment module resolution in `packages/lib/payment/deletePayment.ts:16`, `packages/lib/payment/handlePayment.ts:26`, `packages/features/bookings/lib/handleCancelBooking.ts:589`, and `packages/trpc/server/routers/viewer/bookings.tsx:967`.
- **Out of Scope**:
  - Refactoring static sub-path imports outside `appStore` (e.g., `packages/core/videoClient.ts:5`, `packages/core/EventManager.ts:7`).
  - Splitting pre-existing >250-line files (`handleNewBooking.ts`, `bookings.tsx`, `handleCancelBooking.ts`, `EventManager.ts`, `CalendarManager.ts`).

## User Journeys & Jobs-to-be-Done
1. **Attendee/Organizer Booking & Availability**: When checking availability or creating/updating bookings (`CalendarManager.ts:135-328`, `EventManager.ts:94-294`, `videoClient.ts:38-140`), calendar and video adapters resolve asynchronously before API calls execute.
2. **Rescheduling & Cancellation**: When rescheduling (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) or cancelling single/recurring bookings (`handleCancelBooking.ts:240-511`), all third-party calendar and video deletions complete and surface errors deterministically before the handler returns.
3. **Payment Processing & Refunds**: When charging, deleting, or refunding payments (`handlePayment.ts:26`, `deletePayment.ts:16`, `handleCancelBooking.ts:589`, `bookings.tsx:967`), the payment app's `PaymentService` resolves before instantiation.

## Success Metrics
- **North Star Metric**: 100% completion rate of external calendar/video `deleteEvent` and `deleteMeeting` calls prior to handler return in booking cancellation and reschedule flows (baseline: broken in 4 `forEach(async ...)` call sites → target: 100% awaited via `Promise.all`).
- **Guardrail Metrics**:
  - Zero `UnhandledPromiseRejection` events from `appStore`, `getCalendar`, or `deleteMeeting` (target: 0).
  - Booking/availability p95 latency regression ≤ 5 ms (`CalendarManager.ts:169` `getBusyCalendarTimes` `performance.measure`).
- **Prioritization (WSJF)**: High cost of delay (orphaned calendar/video events and uncaught promise rejections on production reschedule/cancel paths) divided by small fix size (replacing 4 `forEach(async ...)` loops and fixing `appStore` import resolution) yields highest priority before merge.

## Risks & Mitigations
- **Risk 1 — Unawaited `forEach(async ...)` in reschedule & recurring cancel**: `Array.prototype.forEach` ignores returned promises in `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460`. In `vital` and `wipemycalother`, the surrounding `try/catch` (`lines 124-139`) no longer catches rejections. In `handleCancelBooking.ts:460-470`, `await getCalendar(credential)` yields before `apiDeletes.push(deletedEvent)`, leaving `apiDeletes` empty when `Promise.all` runs at line 652. **Mitigation**: Replace `forEach(async ...)` with `await Promise.all(items.map(async ...))` or push promises into `apiDeletes` after `for...of` awaiting `getCalendar`.
- **Risk 2 — Eager `import()` execution in `packages/app-store/index.ts:3-30`**: Defining `applecalendar: import("./applecalendar")` directly in the object literal triggers all 28 dynamic imports immediately when `@calcom/app-store` is imported. **Mitigation**: Either wrap entries as thunks `() => import("./...")` if lazy loading is intended, or ensure callers understand modules are eagerly initiated promises.
- **Risk 3 — Unnecessary `getCalendar` call in `CalendarManager.ts:28`**: `getCalendar(credential)` is called before checking `app.variant === "calendar"` (`line 29`), spawning unused promises for non-calendar credentials. **Mitigation**: Check `app.variant === "calendar"` before calling `getCalendar(credential)`.

## Key Assumptions & Chief Architect Rulings
- Assumes `packages/app-store/index.ts` is the sole barrel used for runtime service lookup (`CalendarService`, `VideoApiAdapter`, `PaymentService`), confirmed via repository-wide search of `@calcom/app-store` imports.
- No Chief Architect rulings required; all applicable standards are defined in `00-manifest.md` through `03-documentation.md`.

---

# PRD

## Verified Baseline
- **Base Commit**: `9d7b69303287b1005c15102f9f55fb1c68d653df` (`main`)
- **PR Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`pr`)
- **Modified Files (12)**:
  - `packages/app-store/index.ts:1-33`
  - `packages/app-store/_utils/getCalendar.ts:9-23`
  - `packages/app-store/vital/lib/reschedule.ts:125-134`
  - `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`
  - `packages/core/CalendarManager.ts:23-56,135-145,228-235,277-286,330-341`
  - `packages/core/EventManager.ts:483-490`
  - `packages/core/videoClient.ts:21-41,52,111,142-152,162,185,206`
  - `packages/features/bookings/lib/handleCancelBooking.ts:240-272,448-484,589-596`
  - `packages/features/bookings/lib/handleNewBooking.ts:884-894`
  - `packages/lib/payment/deletePayment.ts:16-24`
  - `packages/lib/payment/handlePayment.ts:26-32`
  - `packages/trpc/server/routers/viewer/bookings.tsx:550-567,967-974`

## Functional Requirements
- **FR-1 (Calendar Resolution)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) MUST asynchronously resolve the target app from `appStore` and return `Promise<Calendar | null>`.
  - *Given* a valid `CredentialPayload` with `type: "google_calendar"`, *When* `await getCalendar(credential)` is called, *Then* it resolves `appStore["googlecalendar"]` and returns a `new CalendarService(credential)` instance.
- **FR-2 (CalendarManager Async Propagation)**: `getConnectedCalendars` (`CalendarManager.ts:48`), `getCachedResults` (`CalendarManager.ts:142`), `createEvent` (`CalendarManager.ts:233`), `updateEvent` (`CalendarManager.ts:284`), and `deleteEvent` (`CalendarManager.ts:330-335`) MUST await `getCalendar(credential)` before invoking calendar methods, and `getCalendarCredentials` (`CalendarManager.ts:28-29`) MUST NOT invoke `getCalendar` when `app.variant !== "calendar"`.
  - *Given* calendar credentials, *When* `getCachedResults`, `createEvent`, `updateEvent`, or `deleteEvent` executes, *Then* `getCalendar` resolves before `getAvailability`, `createEvent`, `updateEvent`, or `deleteEvent` is called on the service.
- **FR-3 (VideoClient Async Propagation)**: `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), `getBusyVideoTimes` (`line 38`), and `deleteMeeting` (`line 142`) MUST be `async` and awaited by `createMeeting` (`line 52`), `updateMeeting` (`line 111`), `createMeetingWithCalVideo` (`line 162`), `getRecordingsOfCalVideoByRoomName` (`line 185`), and `getDownloadLinkOfCalVideoByRecordingId` (`line 206`).
  - *Given* video credentials, *When* any exported function in `videoClient.ts` is called, *Then* `getVideoAdapters` resolves all matching `VideoApiAdapter` instances before adapter methods execute.
- **FR-4 (Awaited Reschedule Deletions)**: `Reschedule` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `requestReschedule` in `packages/trpc/server/routers/viewer/bookings.tsx:553-567` MUST `await Promise.all(bookingRefsFiltered.map(async (bookingRef) => ...))` instead of using `bookingRefsFiltered.forEach(async ...)`.
  - *Given* a booking with `_calendar` and `_video` references being rescheduled, *When* `Reschedule` or `requestReschedule` runs, *Then* all `getCalendar`, `calendar.deleteEvent`, and `deleteMeeting` promises settle inside the `try/catch` block before reschedule emails are sent.
- **FR-5 (Awaited Recurring Cancellation Deletions)**: `handleCancelBooking` (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`) MUST replace `.forEach(async (credential) => ...)` with an awaited loop or `Promise.all` so all `calendar?.deleteEvent` promises are pushed into `apiDeletes` before `await Promise.all(prismaPromises.concat(apiDeletes))` (`line 652`) and `await Promise.all(apiDeletes)` (`line 617`).
  - *Given* a recurring booking cancelled with `allRemainingBookings: true`, *When* `handleCancelBooking` executes, *Then* `apiDeletes` contains every recurring instance's `deleteEvent` promise before `Promise.all` is awaited.
- **FR-6 (Payment App Resolution)**: `deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, and `bookings.tsx:967` MUST `await appStore[...]` before checking `"lib" in paymentApp && "PaymentService" in paymentApp.lib`.
  - *Given* a payment credential with `app.dirName: "stripepayment"`, *When* payment creation, deletion, or refund runs, *Then* `PaymentService` is resolved and instantiated.

## Non-Functional Requirements
- **NFR-1 (Reliability)**: 0 unhandled promise rejections across all `getCalendar`, `deleteMeeting`, and `appStore` call sites (100% of async loops awaited via `Promise.all` or `for...of`).
- **NFR-2 (Performance)**: `getVideoAdapters` (`packages/core/videoClient.ts:24-33`) SHOULD resolve credential imports concurrently via `Promise.all` rather than sequential `for...of` `await`, keeping adapter resolution overhead ≤ 5 ms p95.
- **NFR-3 (Accessibility & i18n)**: N/A: Backend-only module-loading refactor with no UI or localization changes.

## Invariants & Architecture Compliance
- All callers of `getCalendar`, `deleteEvent`, and `deleteMeeting` across `@calcom/core`, `@calcom/features`, `@calcom/app-store`, and `@calcom/trpc` must treat return values as `Promise` instances.
- Public exports of `@calcom/core` (`packages/core/index.ts:1-4`) preserve function names while updating `deleteEvent`, `getBusyVideoTimes`, and `deleteMeeting` return signatures to `Promise`.

## Engineering Standards Compliance
- **S-00 (`00-manifest.md`) & S-01 (`01-architecture.md` §2)**: Cross-package imports of `@calcom/app-store` go through its public `packages/app-store/index.ts` entry point or `_utils/getCalendar.ts`.
- **S-02 (`02-coding-practices.md` §1.1, §3, §5)**:
  - **Violation in diff (S-02 §5 Error Handling)**: `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460` use `forEach(async ...)`, causing errors at external integration boundaries to bypass `try/catch` and `Promise.all`.
  - **File-size review trigger (S-02 §3)**: 5 touched files (`CalendarManager.ts` 341L, `EventManager.ts` 575L, `handleCancelBooking.ts` 687L, `handleNewBooking.ts` 2,124L, `bookings.tsx` 1,027L) exceed 250 lines pre-existingly; this diff does not add line bloat (82 insertions, 107 deletions).
- **S-03 (`03-documentation.md` §6)**: `apps/docs/pages/developer/app-store.mdx:43,56` still instructs developers to statically import apps into `packages/app-store/index.ts` and should be updated if `packages/app-store/index.ts` format changes.

## Standards & Compliance
- **Security & Privacy**: No PII schema or credential storage changes. `CalendarManager.ts:49-56` continues to strip credentials via `cleanIntegrationKeys` on connected calendars.
- **Rollback**: Single-commit revert of `b188954d18b46aa107f071d67f428d321a347140` (no database migrations).

## Test Plan
- **T-1 (Unit — `getCalendar.test.ts`)**: Verify `await getCalendar(credential)` resolves `CalendarService` for valid `_calendar` and `_other_calendar` credentials and returns `null` for missing/unimplemented types (`packages/app-store/_utils/getCalendar.ts:9-23`).
- **T-2 (Unit — `videoClient.test.ts`)**: Verify `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await `getVideoAdapters` and invoke adapter methods (`packages/core/videoClient.ts:21-152`).
- **T-3 (Unit — `reschedule.test.ts`)**: Verify `vital/lib/reschedule.ts:125-139`, `wipemycalother/lib/reschedule.ts:125-139`, and `bookings.tsx:553-567` await `deleteEvent` and `deleteMeeting` before sending emails and catch rejected promises without unhandled rejections.
- **T-4 (Integration — `handleCancelBooking.test.ts`)**: Verify cancelling a recurring booking with `allRemainingBookings: true` (`handleCancelBooking.ts:453-470,652`) awaits `getCalendar` and `calendar.deleteEvent` for every recurring booking before resolving.
- **T-5 (Unit — `payment.test.ts`)**: Verify `handlePayment` (`handlePayment.ts:26`) and `deletePayment` (`deletePayment.ts:16`) await `appStore[dirName]` and instantiate `PaymentService`.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | T-1 |
| FR-3, NFR-2 | T-2 |
| FR-4, NFR-1 | T-3 |
| FR-5, NFR-1 | T-4 |
| FR-6 | T-5 |

## Observability & Operability
- Existing child loggers (`CalendarManager` in `getCalendar.ts:7` and `CalendarManager.ts:21`, `[lib] videoClient` in `videoClient.ts:16`) and performance marks (`getBusyCalendarTimesStart`/`End` in `CalendarManager.ts:143,168`) remain active.

## Rollout, Flagging & Rollback
- **Rollout**: Standard deployment after fixing FR-4 and FR-5 defects and passing T-1 through T-5.
- **Rollback**: `git revert b188954d18b46aa107f071d67f428d321a347140` restores synchronous `appStore` imports with zero schema or state impact.

## Dependencies & Supply Chain
N/A: No `package.json` or `yarn.lock` changes in `b188954d18b46aa107f071d67f428d321a347140`.

## Unverified Claims
- **Claim 1 (Commit message: "Async import of the appStore packages" implies lazy/on-demand loading)**: In `packages/app-store/index.ts:3-30`, `import("./...")` is evaluated eagerly when `appStore` is constructed, not lazily when a property is accessed. *Check before merge*: Inspect module load trace or wrap values in `() => import("./...")` if on-demand loading is required.
- **Claim 2 (Code comments in `vital/lib/reschedule.ts:116`, `wipemycalother/lib/reschedule.ts:116`, `bookings.tsx:545`: "This can set previous time as available, until virtual calendar is done")**: Virtual calendar handling is not present in this checkout; calendar/video deletions in these functions must be awaited directly (`T-3`).

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` from static imports to `import()` promises and updates calendar, video, booking, and payment callers across 12 files to `await` app module resolution. **It must not ship as-is** for three reasons proved by codebase evidence:
1. **Unawaited `forEach(async ...)` in Reschedule Flows (`packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/trpc/server/routers/viewer/bookings.tsx:553-567`)**: Changing `forEach` callbacks to `async` causes `forEach` to fire-and-forget promises, bypassing the surrounding `try/catch` error handlers and allowing reschedule mutations to return before calendar/video deletions execute.
2. **Broken Recurring Booking Cancellation (`packages/features/bookings/lib/handleCancelBooking.ts:458-470`)**: Putting `await getCalendar(credential)` inside `.forEach(async (credential) => ...)` yields before `apiDeletes.push(deletedEvent)` is reached, so `await Promise.all(prismaPromises.concat(apiDeletes))` (`line 652`) resolves before any recurring calendar events are deleted (and `await apiDeletes` at `line 617` awaits a raw array instead of `Promise.all(apiDeletes)`).
3. **Eager Dynamic Imports (`packages/app-store/index.ts:3-30`) & Zero Test Coverage**: Object-literal `import("./...")` expressions still execute all 28 imports immediately on module load, and no tests cover the modified async paths (`tests/config/singleton.ts:7` mocks `@calcom/core/CalendarManager`).


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: RETHINK
OPEN OBJECTIONS: 6

1. **The draft says the reschedule deletions became fire-and-forget because of this diff. They were already fire-and-forget on main. The real regression is narrower and different.**
   - On main (`git show 9d7b693:packages/app-store/vital/lib/reschedule.ts:125-129`), the `forEach` callback was synchronous. It returned `calendar?.deleteEvent(...)`, which nobody used, so the `try/catch` at `:124-139` never caught a delete rejection there either.
   - What this diff changes (`vital/lib/reschedule.ts:125-128`, `wipemycalother/lib/reschedule.ts:125-128`, `packages/trpc/server/routers/viewer/bookings.tsx:553-556`): anything `getCalendar` throws synchronously is now an unhandled rejection instead of a caught exception. That includes `new CalendarService(credential)` failing on a malformed key.
     - In the two `reschedule.ts` files, the surrounding `try/catch` (`logger.error(...)`) no longer sees it.
     - In `bookings.tsx` there is no `try`. On main, such a throw failed the `requestReschedule` mutation in front of the caller. Now the mutation succeeds and the rejection goes unhandled.
   - The runtime is Node ≥18 (`package.json:119`, `.nvmrc` = `v18`). Whether the server process survives an unhandled rejection depends on Next.js / host handlers. I found no `unhandledRejection` handler under `apps/web` or `packages`, so I cannot verify it here.
   - **Required change:** in all three sites, replace `forEach(async …)` with `await Promise.all(bookingRefsFiltered.map(async …))` inside the existing `try`. In `bookings.tsx`, add the same `try/catch` + `logger.error` pattern the other two use, or explicitly decide to let the mutation fail.
   - FR-4's wording is fine. The Problem Statement and Risk 1 must be corrected to "pre-existing unawaited deletes, plus a new loss of sync-error handling". The PRD should not present this as a regression that the diff introduced in delete completion.

2. **The draft's FR-5 claim that this diff breaks recurring cancellation (`handleCancelBooking.ts:458-470`) is incorrect; that defect is pre-existing.**
   - On main (`9d7b693` `handleCancelBooking.ts:458-470`), the code was already `.forEach(async (credential) => { … const deletedEvent = await calendar?.deleteEvent(...); apiDeletes.push(deletedEvent); })`.
   - So `apiDeletes` was already missing these entries when `Promise.all(prismaPromises.concat(apiDeletes))` ran at `:652`.
   - `await apiDeletes;` (`:616`, awaiting an array, not `Promise.all`) is also unchanged from main (`9d7b693:616`).
   - The new `await getCalendar` only adds microtask delay before each delete starts.
   - **Required change:** if FR-5 stays in scope (I recommend it, since this diff already edits these lines), the fix must:
     - start all deletes and push the promises (not their resolved values) before `:616`/`:652`;
     - change `:616` to `await Promise.all(apiDeletes)`;
     - be labelled in the PRD as a pre-existing defect fixed opportunistically.
   - Per Fixed Means Tested, T-4 must fail on main and on b188954 before the fix.

3. **No test covers any changed path, and the T-1…T-5 plan has nothing to stand on yet.**
   - The only test touching these modules is `apps/web/test/lib/getSchedule.test.ts`. It goes through `tests/config/singleton.ts:7` (`jest.mock("@calcom/core/CalendarManager")`), which auto-mocks the whole module, so none of the new `await` paths run.
   - I found no test of `getCalendar`, `videoClient`, `handleCancelBooking`, the `reschedule` files, or `handlePayment`/`deletePayment`.
   - **Required change:** T-1…T-5 must be written and green before merge, with these specifics:
     - T-3 asserts on a rejection *from `getCalendar`*, not only from `deleteEvent`, because that is the actual regression in objection 1.
     - Each test stubs `appStore` entries as resolved promises, so the tests also pin the new contract.

4. **Lazy loading is unverified; the `import()` calls in `packages/app-store/index.ts:3-30` run eagerly.**
   - Every `import("./x")` in the object literal is evaluated when `@calcom/app-store` is first imported. That happens at module load of `getCalendar.ts:5`, `videoClient.ts:4`, `handleCancelBooking.ts:5`, `bookings.tsx:6`, `deletePayment.ts:3` and `handlePayment.ts:3`.
   - So all 28 app modules still load on the first import. Nothing in the checkout shows a cold-start or bundle benefit.
   - A new failure mode also appears: if any app module throws during evaluation, the rejection is unhandled until someone awaits that key. If nobody awaits it, it stays unhandled.
   - **Required change:** the PRD must state the goal (lazy loading vs. code-splitting vs. something else) and pick one design:
     - (a) thunks `key: () => import("./x")`, with every `await appStore[k]` becoming `await appStore[k]?.()`; or
     - (b) keep eager promises, drop any "lazy/on-demand" claim, and attach a `.catch` / log per entry.
   - The draft's FR text currently allows either ("or awaiting all resulting promises safely"), which cannot be tested.
   - Whatever metric backs the goal (cold start, bundle size) needs a named measurement method, or it is not an NFR.

5. **NFR-2 and the latency guardrail ("≤ 5 ms p95") have no measurement path.**
   - `getVideoAdapters` (`videoClient.ts:21-36`) has no timing instrumentation.
   - The `performance.mark` calls in `CalendarManager.ts:143,168` time `getAvailability` over the network, not adapter resolution. A 5 ms change cannot be told apart from third-party API variance with that instrument, and there is no baseline.
   - **Required change:** either drop the numeric targets, or specify a benchmark harness: stubbed adapters, N iterations, baseline recorded on 9d7b693, run in CI. Given objection 4, the sequential `await` inside `for…of` costs only microtasks once the promises have settled, so I recommend dropping NFR-2.

6. **Toolchain checks were not run (contract item 2).**
   - There is no `node_modules` in this worktree, so I could not run `tsc`, ESLint or Jest.
   - One spot needs checking in particular. `"lib" in calendarApp` / `"PaymentService" in paymentApp.lib` now narrows over `Awaited<Promise<typeof import(...)>>` unions. The cast `appStore[x as keyof typeof appStore]` on an `undefined` `dirName` is only safe because `await undefined` resolves.
   - **Required change:** `yarn type-check`, `yarn lint` and the Jest suite must be green on the final commit, with the output attached to the PRD before approval.

**Corrections to the draft**
- "Zero test coverage" and the `singleton.ts:7` citation are correct.
- `getCalendarCredentials` consumers are fine: `packages/trpc/server/routers/viewer.tsx:367,442` and `apps/web/pages/api/availability/calendar.ts:83` only pass the result into `getConnectedCalendars`, which awaits `item.calendar` at `CalendarManager.ts:48` inside its `try`.
- `getBusyVideoTimes`'s only caller (`packages/core/getBusyTimes.ts:137`) already awaits it.
- I found no remaining synchronous use of `appStore[...]` or `getCalendar(...)` in `apps/` or `packages/`.

**Notes (not objections)**
- Risk 3 (`CalendarManager.ts:28` calls `getCalendar` before the `variant` check) is wasteful but harmless. In that one case the promise is dropped, and a failure there would be an unhandled rejection. Moving the check is a cheap fix.
- The S-03 §6 doc drift at `apps/docs/pages/developer/app-store.mdx:43,56` should be resolved in the same change once objection 4 settles the format.
- The comment "until virtual calendar is done" (`vital/lib/reschedule.ts:116`, `bookings.tsx:545`) cannot be verified here and does not affect objection 1.

**Not checked:**
- I did not run typecheck, lint or tests (no `node_modules` installed).
- I did not trace Next.js/webpack chunking of `import()` or check runtime behaviour on unhandled rejections in the deployed server.
- I did not read `EventManager.ts`, `handleNewBooking.ts` or the payment files beyond the changed hunks.
- I did not check app packages' module-evaluation side effects.
- I did not check `apps/api` or other apps outside the `apps/` and `packages/` source search.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.