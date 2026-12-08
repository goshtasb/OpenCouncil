# Council Round 2 of at most 2 — Session 20261115025719-review-pr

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


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 (Adopted per RULING 1 & R1)**: Rewrote the Executive Summary, Problem Statement, and Risks to distinguish regressions introduced by `b188954` (converting `getCalendar` from synchronous throw to async rejection inside `.forEach(async ...)` at `vital/lib/reschedule.ts:128`, `wipemycalother/lib/reschedule.ts:128`, and `bookings.tsx:556`, plus adding an extra `await` inside `handleCancelBooking.ts:458-470`) from pre-existing discarded-promise patterns in base `9d7b693`. Updated FR-3 and its test to force a `CalendarService` constructor throw (`packages/lib/CalendarService.ts:95`), assert `try/catch` / mutation error handling observes it, and assert zero `unhandledRejection` events.
2. **Objection 2 (Adopted per RULING 2 & R1)**: Removed the pre-existing `await apiDeletes` (`handleCancelBooking.ts:617`) fix from FR-2 (recorded as a non-blocking follow-up) while retaining `handleCancelBooking.ts:458-470` and the three reschedule loops in the merge gate per R1.
3. **Objection 3 (Adopted per RULING 3)**: Removed the claim that eager `import()` in `packages/app-store/index.ts:3-30` is a defect and dropped the lazy-thunk mandate, noting consistency with `packages/app-store/apps.server.generated.ts:6-8`.
4. **Objection 4 (Adopted per RULING 4)**: Deleted the unquantified "O(1) batch wait" NFR-2 and removed the `getVideoAdapters` `Promise.all` mandate.
5. **Objection 5 (Adopted per RULING 5)**: Restated FR-4 strictly as a correctness requirement on `packages/core/CalendarManager.ts:28-29` so `getCalendar(credential)` is never called for non-`"calendar"` variants (preventing unawaited rejecting promises), added a rejection test, and dropped `handleCancelBooking.ts:452`.
6. **Objection 6 (Adopted per RULING 6)**: Added `yarn type-check` and `yarn lint` to the merge gate, specified co-located test paths (`02 Coding Practices §6`), mocked `appStore` entries as `Promise.resolve({ lib: ... })`, and defined NFR-1 verification via a `process.on("unhandledRejection")` spy asserting 0 calls.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
RULING 1: STANDS — Evidence Over Rhetoric and 02 Coding Practices §5: the Executive Summary must separate this diff's regression (a synchronous throw inside `getCalendar` becomes an unhandled rejection in the new `forEach(async …)` at `vital/lib/reschedule.ts:128`, `wipemycalother/lib/reschedule.ts:128`, and `bookings.tsx:556`, and the added `await` inside the existing `forEach` at `handleCancelBooking.ts:458-470`) from the pre-existing discarded-promise shape. FR-3's test must force a `CalendarService` constructor throw, assert the reschedule `try/catch` observes it, and assert no `unhandledRejection`, while R1 still keeps those four sites inside the merge gate.

RULING 2: STANDS — R1 and Outcome-Wrapped Guards: a defect on a line this diff modifies blocks merge when the edit changes when the side effect starts or which `try`/`Promise.all` observes the rejection, so `handleCancelBooking.ts:458-470` and the three reschedule loops stay in the gate and the unchanged `await apiDeletes` at line 617 is a follow-up outside it. FR-2 must drop the line-617 `Promise.all` mandate and keep the gate wider than the sync-throw case named in objection 1.

RULING 3: STANDS — Proportionality and Evidence Over Rhetoric: commit `b188954` and `index.ts:3-30` only replace static imports with eagerly evaluated `import()` promises, so the lazy-thunk mandate moves to Notes unless the draft names a measurement and a test for which modules evaluate on importing `@calcom/app-store` with no key accessed. A requirement the commit does not state is manufactured scope.

RULING 4: STANDS — ISO/IEC/IEEE 29148 and SRE SLI practice: NFR-2's "O(1) batch wait" states no metric, harness, or threshold, and `videoClient.ts:24-35` only awaits `import()` promises already started at `index.ts:3-30`, so switching that loop to `Promise.all` has no stated latency effect. Delete NFR-2 or replace it with a named metric, harness, and threshold.

RULING 5: STANDS — Outcome-Wrapped Guards and 02 Coding Practices §5: `CalendarManager.ts:28-29` now creates a `getCalendar` promise before the variant check, and `getConnectedCalendars` awaits only returned calendar items, so FR-4 must require that every created promise is awaited and must include a test that forces a non-calendar rejection with no `unhandledRejection`. Moving `handleCancelBooking.ts:452` is a performance preference on an unchanged branch structure and stays outside the gate under Proportionality and R1.

RULING 6: STANDS — 02 Coding Practices §6 and Rulings Must Be Checkable: `getCalendar` now returns `Promise<Calendar | null>`, so the merge gate is `yarn type-check` and `yarn lint` passing, and each new test is co-located with its source, including `packages/app-store/_utils/getCalendar.test.ts`. NFR-1 is measured by a `process.on("unhandledRejection")` spy that must record no calls, with `appStore` entries mocked as `Promise.resolve({ lib: … })`.

SUMMARY: The draft must name this diff's unhandled-rejection regression separately from pre-existing dropped promises, keep R1's four-site await fixes in the merge gate, drop the invented thunk and O(1) requirements, restate FR-4 as no floating `getCalendar` promise, and gate merge on typecheck, lint, and co-located tests that spy on `unhandledRejection`.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Are defects that predate this commit, on lines this diff modifies (handleCancelBooking.ts:458-470, and the dropped-promise behaviour of the three reschedule loops), required fixes before merge? Or should they be recorded as pre-existing follow-ups, with the gate limited to regressions the diff introduces (objection 1)?
  RULING: A defect on a line this diff modifies blocks merge when the new text changes when the side effect starts or which try/Promise.all observes its rejection; vital/lib/reschedule.ts, wipemycalother/lib/reschedule.ts, and packages/trpc/server/routers/viewer/bookings.tsx must replace bookingRefsFiltered.forEach(async …) with await Promise.all(bookingRefsFiltered.map(async …)) that returns each deleteEvent/deleteMeeting promise into that Promise.all inside the existing try, and handleCancelBooking.ts:458-470 must replace forEach(async …) with for…of or Promise.all that awaits getCalendar and places every following deleteEvent/updateEvent promise on apiDeletes before the handler’s existing Promise.all(apiDeletes) runs; a pre-existing defect on a modified line whose start timing and error observer are unchanged is recorded as a follow-up and stays outside this merge gate. Compliance: git diff main shows no forEach(async at those four sites, and a test in which deleteEvent rejects reaches the reschedule catch or is present in the apiDeletes array passed to Promise.all. — Outcome-Wrapped Guards and 02 Coding Practices §5: the added await inside forEach moves deleteEvent/deleteMeeting past the enclosing try and past Promise.all, so this edit must wrap that outcome (Root-Cause Closures). Proportionality records an unchanged failure mode as a follow-up so the gate stays on that regression.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.8kXpno/h/projects/app-184b6517/review-worktrees/1794711439076-72803) is a clean, read-only checkout at commit b188954d18b46aa107f071d67f428d321a347140. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.