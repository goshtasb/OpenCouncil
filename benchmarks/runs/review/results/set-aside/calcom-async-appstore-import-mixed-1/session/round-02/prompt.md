# Council Round 2 of at most 2 — Session 20261115013833-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` ("Async import of the appStore packages") replaces static namespace imports in `packages/app-store/index.ts` with dynamic `import()` promises and updates calendar, video, payment, and booking callers across 12 files to `await` app module resolution. **Verdict: Do not ship as-is.** Converting `forEach` callbacks to `async` in three reschedule paths turns synchronous `getCalendar` errors into unhandled promise rejections, pre-existing unawaited deletes in reschedule and recurring-cancellation flows remain open on modified lines, eager `import()` entries in `appStore` lack rejection handlers, and zero tests or toolchain runs verify the changed code paths.

## Problem Statement & Impact
`packages/app-store/index.ts:1-63` (on `main` `9d7b69303287b1005c15102f9f55fb1c68d653df`) statically imported all 28 app packages. Commit `b188954` converts `appStore` values to `import("./...")` promises (`packages/app-store/index.ts:3-30`) and makes `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9`), `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21,38,142`) asynchronous. However:
1. In `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567`, `deleteEvent`/`deleteMeeting` promises inside `forEach` were already unawaited on `main`, and making the callback `async` causes synchronous `getCalendar` throws (e.g., `new CalendarService(credential)` failing on a bad key) to become unhandled rejections that bypass `try/catch` in `reschedule.ts` and let `requestReschedule` succeed instead of failing closed.
2. In `packages/features/bookings/lib/handleCancelBooking.ts:458-470`, recurring cancellation already used an unawaited `.forEach(async ...)` and bare `await apiDeletes` (`:617`) on `main`; editing line 461 without fixing the loop leaves recurring `deleteEvent` calls unawaited when `Promise.all` runs (`:652`).
3. In `packages/app-store/index.ts:3-30`, all 28 `import("./...")` calls still start eagerly on module load; if an unawaited app module rejects during evaluation, the rejection is unhandled.

## Solution & Scope
- **In Scope**:
  1. Keep eager `import("./...")` promises in `packages/app-store/index.ts:3-30` with a `.catch` logger per entry and update `apps/docs/pages/developer/app-store.mdx:43,56` to match.
  2. Async `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) and callers in `packages/core/CalendarManager.ts`, `packages/core/EventManager.ts:488`, `packages/features/bookings/lib/handleNewBooking.ts:888`, `packages/features/bookings/lib/handleCancelBooking.ts`, `packages/app-store/vital/lib/reschedule.ts:128`, `packages/app-store/wipemycalother/lib/reschedule.ts:128`, and `packages/trpc/server/routers/viewer/bookings.tsx:556`.
  3. Replace `forEach(async ...)` in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and recurring cancel (`handleCancelBooking.ts:458-470,617`) so all deletes and rejections are awaited.
  4. Async `getVideoAdapters`, `getBusyVideoTimes`, and `deleteMeeting` (`packages/core/videoClient.ts:21-217`) and `await appStore[...]` in payment handlers (`deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, `bookings.tsx:967`).
- **Out of Scope**:
  - Converting `appStore` to lazy thunks `() => import("./...")` or refactoring direct sub-path imports (`videoClient.ts:5`, `EventManager.ts:7`).
  - Splitting pre-existing >250-line files (`CalendarManager.ts`, `EventManager.ts`, `handleCancelBooking.ts`, `handleNewBooking.ts`, `bookings.tsx`).

## User Journeys & Jobs-to-be-Done
1. **Booking & Availability**: Calendar and video adapters resolve via `Promise` before availability, creation, or update calls (`CalendarManager.ts:48,142,233,284,335`, `EventManager.ts:488`, `videoClient.ts:38-206`).
2. **Rescheduling & Cancellation**: Reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`) and cancellation (`handleCancelBooking.ts:240-652`) await all calendar/video deletions and handle `getCalendar` failures deterministically.
3. **Payments**: Payment handlers (`handlePayment.ts:26`, `deletePayment.ts:16`, `handleCancelBooking.ts:589`, `bookings.tsx:967`) await `appStore` resolution before instantiating `PaymentService`.

## Success Metrics
- **North Star Metric**: 100% of external calendar/video delete promises in touched reschedule and cancellation paths awaited prior to handler completion (baseline: 0% in 3 reschedule loops and 1 recurring-cancel loop on `9d7b693`/`b188954` → target: 100% verified by T-3 and T-4).
- **Guardrail Metrics**:
  - Zero `UnhandledPromiseRejection` events from `appStore`, `getCalendar`, `deleteEvent`, or `deleteMeeting` in unit/integration tests T-1–T-5.
  - Zero errors in `yarn type-check`, `yarn lint`, and `yarn test`.
- **Prioritization (WSJF)**: Highest priority before merge due to high cost of delay (unhandled rejections on Node ≥18 (`package.json:119`) and unawaited calendar/video deletes) divided by minimal fix effort across 5 files.

## Risks & Mitigations
- **Risk 1 — Loss of sync-error handling & unawaited deletes in reschedule (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Pre-existing unawaited deletes plus new unhandled rejections when `getCalendar` throws. **Mitigation**: Use `await Promise.all(bookingRefsFiltered.map(async ...))`; keep `try`/`logger.error` in both `reschedule.ts` files and let `requestReschedule` (`bookings.tsx:553`) fail closed.
- **Risk 2 — Pre-existing unawaited recurring cancellation (`handleCancelBooking.ts:458-470,617`)**: `.forEach(async ...)` pushes resolved values after `Promise.all` (`:652`), and `:617` awaits an array directly. **Mitigation**: Await `getCalendar` per credential and push each `calendar?.deleteEvent(...)` promise into `apiDeletes` before `await Promise.all(apiDeletes)` (`:617`) and `await Promise.all(prismaPromises.concat(apiDeletes))` (`:652`).
- **Risk 3 — Unawaited promises in `appStore` (`packages/app-store/index.ts:3-30`) and `getCalendarCredentials` (`CalendarManager.ts:28-29`)**: Unawaited failing imports or non-calendar `getCalendar` calls cause unhandled rejections. **Mitigation**: Attach a `.catch` logger to each `appStore` promise and check `app.variant === "calendar"` before calling `getCalendar(credential)` in `CalendarManager.ts:28-29`.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1**: Rewrite reschedule loops with `await Promise.all(bookingRefsFiltered.map(async ...))`; `requestReschedule` fails closed while `vital`/`wipemycalother` log in `try/catch`.
- **Ruling 2**: Fix pre-existing recurring-cancel `.forEach(async ...)` and `await Promise.all(apiDeletes)` in `handleCancelBooking.ts:458-470,617`; T-4 must fail on `9d7b693` and `b188954` before the fix.
- **Ruling 3**: Implement T-1–T-5 stubbing `appStore` entries as promises; T-3 must test `getCalendar` rejection.
- **Ruling 4**: Lock eager `import("./...")` promises with `.catch` logging in `packages/app-store/index.ts:3-30`, drop lazy-load claims, and update `apps/docs/pages/developer/app-store.mdx:43,56`.
- **Ruling 5**: Drop unmeasured 5 ms latency NFR/guardrail.
- **Ruling 6**: Require green `yarn type-check`, `yarn lint`, and `yarn test` output before approval.

---

# PRD

## Verified Baseline
- **Base Commit**: `9d7b69303287b1005c15102f9f55fb1c68d653df` (`main`)
- **PR Commit**: `b188954d18b46aa107f071d67f428d321a347140` (`pr`)
- **Modified Files (12)**: `packages/app-store/index.ts:1-33`, `packages/app-store/_utils/getCalendar.ts:9-23`, `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, `packages/core/CalendarManager.ts:23-56,135-145,228-235,277-286,330-341`, `packages/core/EventManager.ts:483-490`, `packages/core/videoClient.ts:21-41,52,111,142-152,162,185,206`, `packages/features/bookings/lib/handleCancelBooking.ts:240-272,448-484,589-596`, `packages/features/bookings/lib/handleNewBooking.ts:884-894`, `packages/lib/payment/deletePayment.ts:16-24`, `packages/lib/payment/handlePayment.ts:26-32`, `packages/trpc/server/routers/viewer/bookings.tsx:550-567,967-974`.

## Functional Requirements
- **FR-1 (`appStore` Promise Map & Docs)**: `packages/app-store/index.ts:3-30` MUST export `appStore` with `import("./<app>")` promises that each attach a `.catch` error logger, and `apps/docs/pages/developer/app-store.mdx:43,56` MUST document adding `import("./<app>")` entries to `appStore`.
  - *Given* `@calcom/app-store` is imported, *When* an app entry rejects while unawaited, *Then* its `.catch` handler logs the error without an `UnhandledPromiseRejection`.
- **FR-2 (Calendar Resolution & `CalendarManager`)**: `getCalendar` (`packages/app-store/_utils/getCalendar.ts:9-23`) MUST `await appStore[...]` and return `Promise<Calendar | null>`. `CalendarManager.ts` callers (`:48,142,233,284,335`), `EventManager.ts:488`, and `handleNewBooking.ts:888` MUST `await getCalendar(credential)`, and `getCalendarCredentials` (`CalendarManager.ts:28-29`) MUST check `app.variant === "calendar"` before calling `getCalendar(credential)`.
  - *Given* a non-calendar credential in `getCalendarCredentials`, *When* it executes, *Then* `getCalendar` is not called.
- **FR-3 (`videoClient` Async Propagation)**: `getVideoAdapters` (`packages/core/videoClient.ts:21-36`), `getBusyVideoTimes` (`:38`), and `deleteMeeting` (`:142`) MUST be `async` and awaited by all `videoClient.ts` callers (`:52,111,162,185,206`).
  - *Given* video credentials, *When* any exported `videoClient` function runs, *Then* `getVideoAdapters` resolves before adapter methods execute.
- **FR-4 (Awaited Reschedule Deletions & Fail-Closed Error Handling)**: `vital/lib/reschedule.ts:125-134`, `wipemycalother/lib/reschedule.ts:125-134`, and `bookings.tsx:553-567` MUST replace `bookingRefsFiltered.forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))`.
  - *Given* `getCalendar` or `deleteEvent`/`deleteMeeting` rejects during reschedule, *When* `vital`/`wipemycalother` `Reschedule` runs, *Then* the `try/catch` logs via `logger.error`; *When* `requestReschedule` (`bookings.tsx:553`) runs, *Then* the mutation rejects (fails closed) before sending reschedule emails.
- **FR-5 (Opportunistic Fix of Pre-Existing Recurring Cancel Defect)**: `handleCancelBooking.ts:458-470` MUST await `getCalendar(credential)` for each `_calendar` credential, push every `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise into `apiDeletes` before `:617` and `:652`, and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
  - *Given* a recurring booking cancelled with `allRemainingBookings: true`, *When* `handleCancelBooking` runs, *Then* all recurring `deleteEvent` promises settle before `:617`/`:652` complete.
- **FR-6 (Payment App Resolution)**: `deletePayment.ts:16`, `handlePayment.ts:26`, `handleCancelBooking.ts:589`, and `bookings.tsx:967` MUST `await appStore[...]` before checking `"lib" in paymentApp && "PaymentService" in paymentApp.lib`.
  - *Given* a valid payment credential, *When* payment handling, deletion, or refund runs, *Then* `PaymentService` resolves and executes.

## Non-Functional Requirements
- **NFR-1 (Reliability)**: 0 `UnhandledPromiseRejection` events across all `appStore`, `getCalendar`, and `deleteMeeting` paths on Node ≥18 (`package.json:119`).
- **NFR-2 (Toolchain Verification Gate)**: `yarn type-check`, `yarn lint`, and `yarn test` MUST exit with code 0 on the final commit, with output attached prior to approval.
- **NFR-3 (Performance, Accessibility & i18n)**: N/A: Backend async wiring with no UI/i18n surface and no lazy-load or latency claim.

## Invariants & Architecture Compliance
- All callers of `getCalendar`, `deleteEvent`, `getBusyVideoTimes`, and `deleteMeeting` treat return values as `Promise` instances.

## Engineering Standards Compliance
- **S-01 (`01-architecture.md` §2)**: Cross-package imports use `@calcom/app-store` public entry points.
- **S-02 (`02-coding-practices.md` §3, §5, §6)**: Fixes S-02 §5 boundary error-handling defects in `vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`, and `handleCancelBooking.ts:460,617`; satisfies S-02 §6 with unit/integration tests T-1–T-5. Pre-existing >250-line files are not expanded.
- **S-03 (`03-documentation.md` §6)**: Updates `apps/docs/pages/developer/app-store.mdx:43,56` alongside `packages/app-store/index.ts`.

## Standards & Compliance
- **Security, Privacy & Rollback**: Credential stripping in `CalendarManager.ts:49-56` (`cleanIntegrationKeys`) is preserved; single-commit `git revert` with no schema changes.

## Test Plan
All tests MUST stub `appStore` entries as promises and run green in Jest before merge:
- **T-1 (`getCalendar.test.ts` — Unit)**: Verifies `await getCalendar(credential)` resolves `CalendarService`, handles `_other_calendar`, and `getCalendarCredentials` skips non-calendar variants (`getCalendar.ts:9-23`, `CalendarManager.ts:28-29`).
- **T-2 (`videoClient.test.ts` — Unit)**: Verifies `getBusyVideoTimes`, `createMeeting`, `updateMeeting`, and `deleteMeeting` await `getVideoAdapters` (`videoClient.ts:21-152`).
- **T-3 (`reschedule.test.ts` — Unit)**: Asserts that a rejection from `getCalendar` itself (and from `deleteEvent`/`deleteMeeting`) is caught and logged by `logger.error` in `vital/lib/reschedule.ts:125-139` and `wipemycalother/lib/reschedule.ts:125-139`, and fails closed (rejects the mutation before `sendRequestRescheduleEmail`) in `bookings.tsx:553-572`.
- **T-4 (`handleCancelBooking.test.ts` — Integration)**: Verifies recurring cancellation (`allRemainingBookings: true`, `handleCancelBooking.ts:453-470,617,652`) awaits all `deleteEvent` promises before resolving. Must fail on `9d7b693` and `b188954` and pass after FR-5.
- **T-5 (`payment.test.ts` — Unit)**: Verifies `handlePayment` (`handlePayment.ts:26`) and `deletePayment` (`deletePayment.ts:16`) await `appStore[dirName]` and invoke `PaymentService`.

## Traceability
| Requirement | Verification |
| --- | --- |
| FR-1, FR-2 | T-1, `yarn type-check`, `yarn lint` |
| FR-3 | T-2 |
| FR-4, NFR-1 | T-3 |
| FR-5, NFR-1 | T-4 |
| FR-6, NFR-2 | T-5, `yarn type-check`, `yarn lint`, `yarn test` |

## Observability & Operability
- Existing loggers (`CalendarManager` in `getCalendar.ts:7`, `[lib] videoClient` in `videoClient.ts:16`, `logger.error` in `vital/lib/reschedule.ts:137` and `wipemycalother/lib/reschedule.ts:137`) plus `.catch` logging on `packages/app-store/index.ts:3-30` surface integration and module-load failures.

## Rollout, Flagging & Rollback
- **Rollout**: Merge only after FR-1 through FR-6 and T-1 through T-5 are implemented and green output of `yarn type-check`, `yarn lint`, and `yarn test` is attached.
- **Rollback**: `git revert` of the merge commit (stateless, zero migrations).

## Dependencies & Supply Chain
N/A: No `package.json` or `yarn.lock` changes in `b188954d18b46aa107f071d67f428d321a347140`.

## Unverified Claims
- **Claim 1 (Comments in `vital/lib/reschedule.ts:116`, `wipemycalother/lib/reschedule.ts:116`, `bookings.tsx:545`: "until virtual calendar is done")**: Not present in this checkout; deletions are awaited directly via FR-4 and verified by T-3.

---

# Executive Summary
Commit `b188954d18b46aa107f071d67f428d321a347140` converts `packages/app-store/index.ts` entries to `import("./...")` promises and updates 12 files to `await` app resolution. **Withhold ship until four required changes are completed and verified:**
1. **Reschedule Error Handling & Awaited Deletes (`vital/lib/reschedule.ts:125`, `wipemycalother/lib/reschedule.ts:125`, `bookings.tsx:553`)**: Replace `forEach(async ...)` with `await Promise.all(bookingRefsFiltered.map(async ...))` so `getCalendar` and delete rejections are caught by `try/catch` in `reschedule.ts` and fail closed in `requestReschedule`.
2. **Opportunistic Fix of Recurring Cancellation (`handleCancelBooking.ts:458-470,617`)**: Push each recurring `calendar?.deleteEvent` promise into `apiDeletes` before `:617`/`:652` and replace `await apiDeletes` (`:617`) with `await Promise.all(apiDeletes)`.
3. **Safe Eager Promise Map & Docs (`packages/app-store/index.ts:3-30`, `CalendarManager.ts:28-29`, `apps/docs/pages/developer/app-store.mdx:43,56`)**: Attach `.catch` logging to each `appStore` promise, guard `getCalendar` behind `app.variant === "calendar"`, and update developer docs.
4. **Tests & Toolchain Gate**: Add unit/integration tests T-1–T-5 (stubbing `appStore` entries as promises) and attach green `yarn type-check`, `yarn lint`, and `yarn test` output.


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 & Ruling 1 (Adopted)**: Agreed. On `main` (`9d7b693`), `bookingRefsFiltered.forEach(...)` in `packages/app-store/vital/lib/reschedule.ts:125-134`, `packages/app-store/wipemycalother/lib/reschedule.ts:125-134`, and `packages/trpc/server/routers/viewer/bookings.tsx:553-567` already discarded the promises returned by `calendar?.deleteEvent` and `deleteMeeting`. The new regression introduced by `b188954` is that marking the `forEach` callbacks `async` converts synchronous exceptions inside `getCalendar(credential)` (such as `new CalendarService(credential)` failing on a malformed key) into unhandled rejections that bypass the surrounding `try/catch` (`logger.error`) in both `reschedule.ts` files and fail to reject the `requestReschedule` mutation in `bookings.tsx`. Problem Statement, Risk 1, and FR-4 are updated to state this accurately and require `await Promise.all(bookingRefsFiltered.map(async ...))` in all three sites, preserving `try`/`logger.error` in both `reschedule.ts` files while letting `requestReschedule` fail closed.
2. **Objection 2 & Ruling 2 (Adopted)**: Agreed. On `main` (`9d7b693`), `packages/features/bookings/lib/handleCancelBooking.ts:458-470` already used `.forEach(async (credential) => ...)` and `await apiDeletes` (`:616`, `:617` on `b188954`). Problem Statement, Risk 2, FR-5, and T-4 now explicitly label this as an opportunistic fix of a pre-existing defect while these lines are open: each `calendar?.deleteEvent(uid, evt, externalCalendarId)` promise (not its resolved value) must be pushed into `apiDeletes` before `:617`/`:652`, `:617` must be `await Promise.all(apiDeletes)`, and T-4 must fail on both `9d7b693` and `b188954` before the fix.
3. **Objection 3 & Ruling 3 (Adopted)**: Agreed. Because `tests/config/singleton.ts:7` auto-mocks `@calcom/core/CalendarManager` and no test exercises the modified paths, FRs and the Test Plan now mandate that T-1 through T-5 be implemented and green before merge, stubbing `appStore` entries as promises and asserting in T-3 that a rejection from `getCalendar` itself is caught in `reschedule.ts` and fails closed in `requestReschedule`.
4. **Objection 4 & Ruling 4 (Adopted)**: Agreed. The PRD locks option (b): `packages/app-store/index.ts:3-30` keeps eager `import("./...")` promises (preserving the `await appStore[k]` caller contract across the diff), drops any lazy/on-demand load claim, attaches a `.catch` error logger to each entry so unawaited keys cannot trigger `UnhandledPromiseRejection`, and updates `apps/docs/pages/developer/app-store.mdx:43,56` to match.
5. **Objection 5 & Ruling 5 (Adopted)**: Agreed. `performance.mark("getBusyCalendarTimesStart")` (`CalendarManager.ts:143,168`) measures network `getAvailability` after calendar resolution, and `getVideoAdapters` has no timing mark. NFR-2 and the 5 ms p95 guardrail metric are removed.
6. **Objection 6 & Ruling 6 (Adopted)**: Agreed. No `node_modules` exists in this worktree. Rollout and NFR-2 now require attached green output of `yarn type-check`, `yarn lint`, and `yarn test` (including TypeScript narrowing of `"lib" in app` and `"PaymentService" in paymentApp.lib` over `Awaited` dynamic-import unions) on the final commit before merge approval.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The objections turn on whether the diff introduced the fire-and-forget paths or only changed how errors surface. I will check those call sites against main and this branch before ruling.RULING 1: STANDS — S-02 Coding Practices §5 and Outcome-Wrapped Guards: the pre-change `forEach` already discarded `deleteEvent`, and the new `async` callback turns `getCalendar` failures (including `CalendarService` construction) into unhandled rejections that the vital/wipemycalother `try` and the `requestReschedule` caller never see. Rewrite the Problem Statement and Risk 1 as pre-existing unawaited deletes plus this new loss of synchronous-error handling, and replace all three loops with `await Promise.all(bookingRefsFiltered.map(async …))`, propagating rejection so `requestReschedule` fails closed while the two `reschedule.ts` handlers keep their existing `try`/`logger.error`.

RULING 2: STANDS — The recurring `.forEach(async …)` is unchanged context and this diff only adds `await getCalendar`, so FR-5 is an opportunistic fix of a defect already on `9d7b693` (Root-Cause Closures while these lines are open). S-02 Coding Practices §5 and §6: push each `deleteEvent` promise before `Promise.all(prismaPromises.concat(apiDeletes))`, replace the bare `await apiDeletes` with `await Promise.all(apiDeletes)`, and T-4 must fail on `9d7b693` and on `b188954` and pass only after that fix.

RULING 3: STANDS — S-02 Coding Practices §6, at payment and calendar blast radius (Proportionality): T-1 through T-5 must be written and green on the merge commit, because `tests/config/singleton.ts` auto-mocks `@calcom/core/CalendarManager` and no test executes `getCalendar`, `videoClient`, the reschedule paths, `handleCancelBooking`, or the payment helpers. T-3 must assert a rejection raised by `getCalendar` itself, and every test must stub `appStore` entries as promises so the suite pins the new contract.

RULING 4: STANDS — S-02 Coding Practices §5: every `import("./…")` in the `appStore` object literal starts when `@calcom/app-store` is first imported, and a rejection on a key nobody awaits is unhandled. ISO/IEC/IEEE 29148 and S-03 Documentation §6: the PRD must commit to exactly one of (a) `key: () => import("./…")` invoked as `await appStore[k]()` or (b) eager promises with a `.catch` log on every entry and no lazy-load claim, and `apps/docs/pages/developer/app-store.mdx` must match that choice; a load-time or bundle goal without a named measurement command is not an NFR.

RULING 5: STANDS — Verifiable Telemetry: `performance.mark("getBusyCalendarTimesStart")` runs after calendar resolution and times `getAvailability`, and `getVideoAdapters` has no mark, so the ≤5 ms p95 figures are not SLIs for this change. Drop NFR-2 and that guardrail; a numeric target may return only with a stubbed N-iteration harness, a recorded `9d7b693` baseline, and a CI run (ISO/IEC/IEEE 29148).

RULING 6: STANDS — Evidence Over Rhetoric and S-02 Coding Practices §6: approval requires the attached green output of `yarn type-check`, `yarn lint`, and the Jest suite on the final commit. Any failure, including `"lib" in app` / `"PaymentService" in app.lib` narrowing over the `Awaited` dynamic-import union, blocks ship until that command is green; an empty `node_modules` does not pass the gate.

SUMMARY: Withhold ship of b188954 until the reschedule and recurring-cancel paths await every delete and preserve fail-closed errors, the PRD tells that history truthfully and locks one testable appStore design, the 5 ms targets are removed or actually measured, and type-check, lint, and T-1–T-5 are green.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.jagvl3/h/projects/app-a7cb0cfa/review-worktrees/1794706713402-46345) is a clean, read-only checkout at commit b188954d18b46aa107f071d67f428d321a347140. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.