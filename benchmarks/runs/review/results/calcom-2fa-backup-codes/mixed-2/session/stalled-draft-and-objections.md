# Council stalled: partial result for session 20261115031644-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (16): apps/web/components/auth/BackupCode.tsx, apps/web/components/auth/TwoFactor.tsx, apps/web/components/settings/DisableTwoFactorModal.tsx, apps/web/components/settings/EnableTwoFactorModal.tsx, apps/web/components/settings/TwoFactorAuthAPI.ts, apps/web/pages/api/auth/two-factor/totp/disable.ts, apps/web/pages/api/auth/two-factor/totp/setup.ts, apps/web/pages/auth/login.tsx, apps/web/playwright/login.2fa.e2e.ts, apps/web/public/static/locales/en/common.json, packages/features/auth/lib/ErrorCode.ts, packages/features/auth/lib/next-auth-options.ts, packages/lib/test/builder.ts, packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql, packages/prisma/schema.prisma, packages/ui/components/form/inputs/Input.tsx

```diff
diff --git a/apps/web/components/auth/BackupCode.tsx b/apps/web/components/auth/BackupCode.tsx
new file mode 100644
index 0000000..a9121d8
--- /dev/null
+++ b/apps/web/components/auth/BackupCode.tsx
@@ -0,0 +1,29 @@
+import React from "react";
+import { useFormContext } from "react-hook-form";
+
+import { useLocale } from "@calcom/lib/hooks/useLocale";
+import { Label, TextField } from "@calcom/ui";
+
+export default function TwoFactor({ center = true }) {
+  const { t } = useLocale();
+  const methods = useFormContext();
+
+  return (
+    <div className={center ? "mx-auto !mt-0 max-w-sm" : "!mt-0 max-w-sm"}>
+      <Label className="mt-4">{t("backup_code")}</Label>
+
+      <p className="text-subtle mb-4 text-sm">{t("backup_code_instructions")}</p>
+
+      <TextField
+        id="backup-code"
+        label=""
+        defaultValue=""
+        placeholder="XXXXX-XXXXX"
+        minLength={10} // without dash
+        maxLength={11} // with dash
+        required
+        {...methods.register("backupCode")}
+      />
+    </div>
+  );
+}
diff --git a/apps/web/components/auth/TwoFactor.tsx b/apps/web/components/auth/TwoFactor.tsx
index e074639..f46aa3b 100644
--- a/apps/web/components/auth/TwoFactor.tsx
+++ b/apps/web/components/auth/TwoFactor.tsx
@@ -5,7 +5,7 @@ import { useFormContext } from "react-hook-form";
 import { useLocale } from "@calcom/lib/hooks/useLocale";
 import { Label, Input } from "@calcom/ui";
 
-export default function TwoFactor({ center = true }) {
+export default function TwoFactor({ center = true, autoFocus = true }) {
   const [value, onChange] = useState("");
   const { t } = useLocale();
   const methods = useFormContext();
@@ -40,7 +40,7 @@ export default function TwoFactor({ center = true }) {
             name={`2fa${index + 1}`}
             inputMode="decimal"
             {...digit}
-            autoFocus={index === 0}
+            autoFocus={autoFocus && index === 0}
             autoComplete="one-time-code"
           />
         ))}
diff --git a/apps/web/components/settings/DisableTwoFactorModal.tsx b/apps/web/components/settings/DisableTwoFactorModal.tsx
index 385e775..46d49ce 100644
--- a/apps/web/components/settings/DisableTwoFactorModal.tsx
+++ b/apps/web/components/settings/DisableTwoFactorModal.tsx
@@ -5,6 +5,7 @@ import { ErrorCode } from "@calcom/features/auth/lib/ErrorCode";
 import { useLocale } from "@calcom/lib/hooks/useLocale";
 import { Button, Dialog, DialogContent, DialogFooter, Form, PasswordField } from "@calcom/ui";
 
+import BackupCode from "@components/auth/BackupCode";
 import TwoFactor from "@components/auth/TwoFactor";
 
 import TwoFactorAuthAPI from "./TwoFactorAuthAPI";
@@ -20,6 +21,7 @@ interface DisableTwoFactorAuthModalProps {
 }
 
 interface DisableTwoFactorValues {
+  backupCode: string;
   totpCode: string;
   password: string;
 }
@@ -33,11 +35,19 @@ const DisableTwoFactorAuthModal = ({
 }: DisableTwoFactorAuthModalProps) => {
   const [isDisabling, setIsDisabling] = useState(false);
   const [errorMessage, setErrorMessage] = useState<string | null>(null);
+  const [twoFactorLostAccess, setTwoFactorLostAccess] = useState(false);
   const { t } = useLocale();
 
   const form = useForm<DisableTwoFactorValues>();
 
-  async function handleDisable({ totpCode, password }: DisableTwoFactorValues) {
+  const resetForm = (clearPassword = true) => {
+    if (clearPassword) form.setValue("password", "");
+    form.setValue("backupCode", "");
+    form.setValue("totpCode", "");
+    setErrorMessage(null);
+  };
+
+  async function handleDisable({ password, totpCode, backupCode }: DisableTwoFactorValues) {
     if (isDisabling) {
       return;
     }
@@ -45,8 +55,10 @@ const DisableTwoFactorAuthModal = ({
     setErrorMessage(null);
 
     try {
-      const response = await TwoFactorAuthAPI.disable(password, totpCode);
+      const response = await TwoFactorAuthAPI.disable(password, totpCode, backupCode);
       if (response.status === 200) {
+        setTwoFactorLostAccess(false);
+        resetForm();
         onDisable();
         return;
       }
@@ -54,12 +66,14 @@ const DisableTwoFactorAuthModal = ({
       const body = await response.json();
       if (body.error === ErrorCode.IncorrectPassword) {
         setErrorMessage(t("incorrect_password"));
-      }
-      if (body.error === ErrorCode.SecondFactorRequired) {
+      } else if (body.error === ErrorCode.SecondFactorRequired) {
         setErrorMessage(t("2fa_required"));
-      }
-      if (body.error === ErrorCode.IncorrectTwoFactorCode) {
+      } else if (body.error === ErrorCode.IncorrectTwoFactorCode) {
         setErrorMessage(t("incorrect_2fa"));
+      } else if (body.error === ErrorCode.IncorrectBackupCode) {
+        setErrorMessage(t("incorrect_backup_code"));
+      } else if (body.error === ErrorCode.MissingBackupCodes) {
+        setErrorMessage(t("missing_backup_codes"));
       } else {
         setErrorMessage(t("something_went_wrong"));
       }
@@ -78,6 +92,7 @@ const DisableTwoFactorAuthModal = ({
           <div className="mb-8">
             {!disablePassword && (
               <PasswordField
+                required
                 labelProps={{
                   className: "block text-sm font-medium text-default",
                 }}
@@ -85,12 +100,25 @@ const DisableTwoFactorAuthModal = ({
                 className="border-default mt-1 block w-full rounded-md border px-3 py-2 text-sm focus:border-black focus:outline-none focus:ring-black"
               />
             )}
-            <TwoFactor center={false} />
+            {twoFactorLostAccess ? (
+              <BackupCode center={false} />
+            ) : (
+              <TwoFactor center={false} autoFocus={false} />
+            )}
 
             {errorMessage && <p className="mt-1 text-sm text-red-700">{errorMessage}</p>}
           </div>
 
           <DialogFooter showDivider className="relative mt-5">
+            <Button
+              color="minimal"
+              className="mr-auto"
+              onClick={() => {
+                setTwoFactorLostAccess(!twoFactorLostAccess);
+                resetForm(false);
+              }}>
+              {twoFactorLostAccess ? t("go_back") : t("lost_access")}
+            </Button>
             <Button color="secondary" onClick={onCancel}>
               {t("cancel")}
             </Button>
diff --git a/apps/web/components/settings/EnableTwoFactorModal.tsx b/apps/web/components/settings/EnableTwoFactorModal.tsx
index 099558a..0ed4067 100644
--- a/apps/web/components/settings/EnableTwoFactorModal.tsx
+++ b/apps/web/components/settings/EnableTwoFactorModal.tsx
@@ -5,7 +5,7 @@ import { useForm } from "react-hook-form";
 import { ErrorCode } from "@calcom/features/auth/lib/ErrorCode";
 import { useCallbackRef } from "@calcom/lib/hooks/useCallbackRef";
 import { useLocale } from "@calcom/lib/hooks/useLocale";
-import { Button, Dialog, DialogContent, DialogFooter, Form, TextField } from "@calcom/ui";
+import { Button, Dialog, DialogContent, DialogFooter, Form, PasswordField, showToast } from "@calcom/ui";
 
 import TwoFactor from "@components/auth/TwoFactor";
 
@@ -28,6 +28,7 @@ interface EnableTwoFactorModalProps {
 
 enum SetupStep {
   ConfirmPassword,
+  DisplayBackupCodes,
   DisplayQrCode,
   EnterTotpCode,
 }
@@ -54,16 +55,25 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
 
   const setupDescriptions = {
     [SetupStep.ConfirmPassword]: t("2fa_confirm_current_password"),
+    [SetupStep.DisplayBackupCodes]: t("backup_code_instructions"),
     [SetupStep.DisplayQrCode]: t("2fa_scan_image_or_use_code"),
     [SetupStep.EnterTotpCode]: t("2fa_enter_six_digit_code"),
   };
   const [step, setStep] = useState(SetupStep.ConfirmPassword);
   const [password, setPassword] = useState("");
+  const [backupCodes, setBackupCodes] = useState([]);
+  const [backupCodesUrl, setBackupCodesUrl] = useState("");
   const [dataUri, setDataUri] = useState("");
   const [secret, setSecret] = useState("");
   const [isSubmitting, setIsSubmitting] = useState(false);
   const [errorMessage, setErrorMessage] = useState<string | null>(null);
 
+  const resetState = () => {
+    setPassword("");
+    setErrorMessage(null);
+    setStep(SetupStep.ConfirmPassword);
+  };
+
   async function handleSetup(e: React.FormEvent) {
     e.preventDefault();
 
@@ -79,6 +89,15 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
       const body = await response.json();
 
       if (response.status === 200) {
+        setBackupCodes(body.backupCodes);
+
+        // create backup codes download url
+        const textBlob = new Blob([body.backupCodes.map(formatBackupCode).join("\n")], {
+          type: "text/plain",
+        });
+        if (backupCodesUrl) URL.revokeObjectURL(backupCodesUrl);
+        setBackupCodesUrl(URL.createObjectURL(textBlob));
+
         setDataUri(body.dataUri);
         setSecret(body.secret);
         setStep(SetupStep.DisplayQrCode);
@@ -113,7 +132,7 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
       const body = await response.json();
 
       if (response.status === 200) {
-        onEnable();
+        setStep(SetupStep.DisplayBackupCodes);
         return;
       }
 
@@ -141,13 +160,18 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
     }
   }, [form, handleEnableRef, totpCode]);
 
+  const formatBackupCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5, 10)}`;
+
   return (
     <Dialog open={open} onOpenChange={onOpenChange}>
-      <DialogContent title={t("enable_2fa")} description={setupDescriptions[step]} type="creation">
+      <DialogContent
+        title={step === SetupStep.DisplayBackupCodes ? t("backup_codes") : t("enable_2fa")}
+        description={setupDescriptions[step]}
+        type="creation">
         <WithStep step={SetupStep.ConfirmPassword} current={step}>
           <form onSubmit={handleSetup}>
             <div className="mb-4">
-              <TextField
+              <PasswordField
                 label={t("password")}
                 type="password"
                 name="password"
@@ -173,6 +197,15 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
             </p>
           </>
         </WithStep>
+        <WithStep step={SetupStep.DisplayBackupCodes} current={step}>
+          <>
+            <div className="mt-5 grid grid-cols-2 gap-1 text-center font-mono md:pl-10 md:pr-10">
+              {backupCodes.map((code) => (
+                <div key={code}>{formatBackupCode(code)}</div>
+              ))}
+            </div>
+          </>
+        </WithStep>
         <Form handleSubmit={handleEnable} form={form}>
           <WithStep step={SetupStep.EnterTotpCode} current={step}>
             <div className="-mt-4 pb-2">
@@ -186,9 +219,16 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
             </div>
           </WithStep>
           <DialogFooter className="mt-8" showDivider>
-            <Button color="secondary" onClick={onCancel}>
-              {t("cancel")}
-            </Button>
+            {step !== SetupStep.DisplayBackupCodes ? (
+              <Button
+                color="secondary"
+                onClick={() => {
+                  onCancel();
+                  resetState();
+                }}>
+                {t("cancel")}
+              </Button>
+            ) : null}
             <WithStep step={SetupStep.ConfirmPassword} current={step}>
               <Button
                 type="submit"
@@ -218,6 +258,35 @@ const EnableTwoFactorModal = ({ onEnable, onCancel, open, onOpenChange }: Enable
                 {t("enable")}
               </Button>
             </WithStep>
+            <WithStep step={SetupStep.DisplayBackupCodes} current={step}>
+              <>
+                <Button
+                  color="secondary"
+                  data-testid="backup-codes-close"
+                  onClick={(e) => {
+                    e.preventDefault();
+                    resetState();
+                    onEnable();
+                  }}>
+                  {t("close")}
+                </Button>
+                <Button
+                  color="secondary"
+                  data-testid="backup-codes-copy"
+                  onClick={(e) => {
+                    e.preventDefault();
+                    navigator.clipboard.writeText(backupCodes.map(formatBackupCode).join("\n"));
+                    showToast(t("backup_codes_copied"), "success");
+                  }}>
+                  {t("copy")}
+                </Button>
+                <a download="cal-backup-codes.txt" href={backupCodesUrl}>
+                  <Button color="primary" data-testid="backup-codes-download">
+                    {t("download")}
+                  </Button>
+                </a>
+              </>
+            </WithStep>
           </DialogFooter>
         </Form>
       </DialogContent>
diff --git a/apps/web/components/settings/TwoFactorAuthAPI.ts b/apps/web/components/settings/TwoFactorAuthAPI.ts
index 35ef630..1ea7792 100644
--- a/apps/web/components/settings/TwoFactorAuthAPI.ts
+++ b/apps/web/components/settings/TwoFactorAuthAPI.ts
@@ -19,10 +19,10 @@ const TwoFactorAuthAPI = {
     });
   },
 
-  async disable(password: string, code: string) {
+  async disable(password: string, code: string, backupCode: string) {
     return fetch("/api/auth/two-factor/totp/disable", {
       method: "POST",
-      body: JSON.stringify({ password, code }),
+      body: JSON.stringify({ password, code, backupCode }),
       headers: {
         "Content-Type": "application/json",
       },
diff --git a/apps/web/pages/api/auth/two-factor/totp/disable.ts b/apps/web/pages/api/auth/two-factor/totp/disable.ts
index abc0835..fecb75d 100644
--- a/apps/web/pages/api/auth/two-factor/totp/disable.ts
+++ b/apps/web/pages/api/auth/two-factor/totp/disable.ts
@@ -43,8 +43,30 @@ export default async function handler(req: NextApiRequest, res: NextApiResponse)
       return res.status(400).json({ error: ErrorCode.IncorrectPassword });
     }
   }
-  // if user has 2fa
-  if (user.twoFactorEnabled) {
+
+  // if user has 2fa and using backup code
+  if (user.twoFactorEnabled && req.body.backupCode) {
+    if (!process.env.CALENDSO_ENCRYPTION_KEY) {
+      console.error("Missing encryption key; cannot proceed with backup code login.");
+      throw new Error(ErrorCode.InternalServerError);
+    }
+
+    if (!user.backupCodes) {
+      return res.status(400).json({ error: ErrorCode.MissingBackupCodes });
+    }
+
+    const backupCodes = JSON.parse(symmetricDecrypt(user.backupCodes, process.env.CALENDSO_ENCRYPTION_KEY));
+
+    // check if user-supplied code matches one
+    const index = backupCodes.indexOf(req.body.backupCode.replaceAll("-", ""));
+    if (index === -1) {
+      return res.status(400).json({ error: ErrorCode.IncorrectBackupCode });
+    }
+
+    // we delete all stored backup codes at the end, no need to do this here
+
+    // if user has 2fa and NOT using backup code, try totp
+  } else if (user.twoFactorEnabled) {
     if (!req.body.code) {
       return res.status(400).json({ error: ErrorCode.SecondFactorRequired });
       // throw new Error(ErrorCode.SecondFactorRequired);
@@ -82,6 +104,7 @@ export default async function handler(req: NextApiRequest, res: NextApiResponse)
       id: session.user.id,
     },
     data: {
+      backupCodes: null,
       twoFactorEnabled: false,
       twoFactorSecret: null,
     },
diff --git a/apps/web/pages/api/auth/two-factor/totp/setup.ts b/apps/web/pages/api/auth/two-factor/totp/setup.ts
index de63fca..a6fbed0 100644
--- a/apps/web/pages/api/auth/two-factor/totp/setup.ts
+++ b/apps/web/pages/api/auth/two-factor/totp/setup.ts
@@ -1,3 +1,4 @@
+import crypto from "crypto";
 import type { NextApiRequest, NextApiResponse } from "next";
 import { authenticator } from "otplib";
 import qrcode from "qrcode";
@@ -56,11 +57,15 @@ export default async function handler(req: NextApiRequest, res: NextApiResponse)
   // bytes without updating the sanity checks in the enable and login endpoints.
   const secret = authenticator.generateSecret(20);
 
+  // generate backup codes with 10 character length
+  const backupCodes = Array.from(Array(10), () => crypto.randomBytes(5).toString("hex"));
+
   await prisma.user.update({
     where: {
       id: session.user.id,
     },
     data: {
+      backupCodes: symmetricEncrypt(JSON.stringify(backupCodes), process.env.CALENDSO_ENCRYPTION_KEY),
       twoFactorEnabled: false,
       twoFactorSecret: symmetricEncrypt(secret, process.env.CALENDSO_ENCRYPTION_KEY),
     },
@@ -70,5 +75,5 @@ export default async function handler(req: NextApiRequest, res: NextApiResponse)
   const keyUri = authenticator.keyuri(name, "Cal", secret);
   const dataUri = await qrcode.toDataURL(keyUri);
 
-  return res.json({ secret, keyUri, dataUri });
+  return res.json({ secret, keyUri, dataUri, backupCodes });
 }
diff --git a/apps/web/pages/auth/login.tsx b/apps/web/pages/auth/login.tsx
index 4847ceb..ca4e752 100644
--- a/apps/web/pages/auth/login.tsx
+++ b/apps/web/pages/auth/login.tsx
@@ -21,7 +21,7 @@ import { useLocale } from "@calcom/lib/hooks/useLocale";
 import { collectPageParameters, telemetryEventTypes, useTelemetry } from "@calcom/lib/telemetry";
 import prisma from "@calcom/prisma";
 import { Alert, Button, EmailField, PasswordField } from "@calcom/ui";
-import { ArrowLeft } from "@calcom/ui/components/icon";
+import { ArrowLeft, Lock } from "@calcom/ui/components/icon";
 
 import type { inferSSRProps } from "@lib/types/inferSSRProps";
 import type { WithNonceProps } from "@lib/withNonce";
@@ -29,6 +29,7 @@ import withNonce from "@lib/withNonce";
 
 import AddToHomescreen from "@components/AddToHomescreen";
 import PageWrapper from "@components/PageWrapper";
+import BackupCode from "@components/auth/BackupCode";
 import TwoFactor from "@components/auth/TwoFactor";
 import AuthContainer from "@components/ui/AuthContainer";
 
@@ -39,6 +40,7 @@ interface LoginValues {
   email: string;
   password: string;
   totpCode: string;
+  backupCode: string;
   csrfToken: string;
 }
 export default function Login({
@@ -65,6 +67,7 @@ export default function Login({
   const methods = useForm<LoginValues>({ resolver: zodResolver(formSchema) });
   const { register, formState } = methods;
   const [twoFactorRequired, setTwoFactorRequired] = useState(!!totpEmail || false);
+  const [twoFactorLostAccess, setTwoFactorLostAccess] = useState(false);
   const [errorMessage, setErrorMessage] = useState<string | null>(null);
 
   const errorMessages: { [key: string]: string } = {
@@ -98,15 +101,35 @@ export default function Login({
   );
 
   const TwoFactorFooter = (
-    <Button
-      onClick={() => {
-        setTwoFactorRequired(false);
-        methods.setValue("totpCode", "");
-      }}
-      StartIcon={ArrowLeft}
-      color="minimal">
-      {t("go_back")}
-    </Button>
+    <>
+      <Button
+        onClick={() => {
+          if (twoFactorLostAccess) {
+            setTwoFactorLostAccess(false);
+            methods.setValue("backupCode", "");
+          } else {
+            setTwoFactorRequired(false);
+            methods.setValue("totpCode", "");
+          }
+          setErrorMessage(null);
+        }}
+        StartIcon={ArrowLeft}
+        color="minimal">
+        {t("go_back")}
+      </Button>
+      {!twoFactorLostAccess ? (
+        <Button
+          onClick={() => {
+            setTwoFactorLostAccess(true);
+            setErrorMessage(null);
+            methods.setValue("totpCode", "");
+          }}
+          StartIcon={Lock}
+          color="minimal">
+          {t("lost_access")}
+        </Button>
+      ) : null}
+    </>
   );
 
   const ExternalTotpFooter = (
@@ -130,8 +153,9 @@ export default function Login({
     if (!res) setErrorMessage(errorMessages[ErrorCode.InternalServerError]);
     // we're logged in! let's do a hard refresh to the desired url
     else if (!res.error) router.push(callbackUrl);
-    // reveal two factor input if required
     else if (res.error === ErrorCode.SecondFactorRequired) setTwoFactorRequired(true);
+    else if (res.error === ErrorCode.IncorrectBackupCode) setErrorMessage(t("incorrect_backup_code"));
+    else if (res.error === ErrorCode.MissingBackupCodes) setErrorMessage(t("missing_backup_codes"));
     // fallback if error not found
     else setErrorMessage(errorMessages[res.error] || t("something_went_wrong"));
   };
@@ -194,7 +218,7 @@ export default function Login({
                 </div>
               </div>
 
-              {twoFactorRequired && <TwoFactor center />}
+              {twoFactorRequired ? !twoFactorLostAccess ? <TwoFactor center /> : <BackupCode center /> : null}
 
               {errorMessage && <Alert severity="error" title={errorMessage} />}
               <Button
diff --git a/apps/web/playwright/login.2fa.e2e.ts b/apps/web/playwright/login.2fa.e2e.ts
index 5aff129..6b1e588 100644
--- a/apps/web/playwright/login.2fa.e2e.ts
+++ b/apps/web/playwright/login.2fa.e2e.ts
@@ -9,6 +9,8 @@ import { test } from "./lib/fixtures";
 
 test.describe.configure({ mode: "parallel" });
 
+// TODO: add more backup code tests, e.g. login + disabling 2fa with backup
+
 // a test to logout requires both a succesfull login as logout, to prevent
 // a doubling of tests failing on logout & logout, we can group them.
 test.describe("2FA Tests", async () => {
@@ -45,6 +47,8 @@ test.describe("2FA Tests", async () => {
         secret: secret!,
       });
 
+      // FIXME: this passes even when switch is not checked, compare to test
+      // below which checks for data-state="checked" and works as expected
       await page.waitForSelector(`[data-testid=two-factor-switch]`);
       await expect(page.locator(`[data-testid=two-factor-switch]`).isChecked()).toBeTruthy();
 
@@ -103,6 +107,23 @@ test.describe("2FA Tests", async () => {
       // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
       await fillOtp({ page, secret: secret! });
 
+      // backup codes are now showing, so run a few tests
+
+      // click download button
+      const promise = page.waitForEvent("download");
+      await page.getByTestId("backup-codes-download").click();
+      const download = await promise;
+      expect(download.suggestedFilename()).toBe("cal-backup-codes.txt");
+      // TODO: check file content
+
+      // click copy button
+      await page.getByTestId("backup-codes-copy").click();
+      await page.getByTestId("toast-success").waitFor();
+      // TODO: check clipboard content
+
+      // close backup code dialog
+      await page.getByTestId("backup-codes-close").click();
+
       await expect(page.locator(`[data-testid=two-factor-switch][data-state="checked"]`)).toBeVisible();
 
       return user;
diff --git a/apps/web/public/static/locales/en/common.json b/apps/web/public/static/locales/en/common.json
index 082de5a..a246e37 100644
--- a/apps/web/public/static/locales/en/common.json
+++ b/apps/web/public/static/locales/en/common.json
@@ -2010,6 +2010,13 @@
   "member_removed": "Member removed",
   "my_availability": "My Availability",
   "team_availability": "Team Availability",
+  "backup_code": "Backup Code",
+  "backup_codes": "Backup Codes",
+  "backup_code_instructions": "Each backup code can be used exactly once to grant access without your authenticator.",
+  "backup_codes_copied": "Backup codes copied!",
+  "incorrect_backup_code": "Backup code is incorrect.",
+  "lost_access": "Lost access",
+  "missing_backup_codes": "No backup codes found. Please generate them in your settings.",
   "admin_org_notification_email_subject": "New organization created: pending action",
   "hi_admin": "Hi Administrator",
   "admin_org_notification_email_title": "An organization requires DNS setup",
diff --git a/packages/features/auth/lib/ErrorCode.ts b/packages/features/auth/lib/ErrorCode.ts
index ae05472..c4f86af 100644
--- a/packages/features/auth/lib/ErrorCode.ts
+++ b/packages/features/auth/lib/ErrorCode.ts
@@ -8,6 +8,8 @@ export enum ErrorCode {
   TwoFactorSetupRequired = "two-factor-setup-required",
   SecondFactorRequired = "second-factor-required",
   IncorrectTwoFactorCode = "incorrect-two-factor-code",
+  IncorrectBackupCode = "incorrect-backup-code",
+  MissingBackupCodes = "missing-backup-codes",
   IncorrectEmailVerificationCode = "incorrect_email_verification_code",
   InternalServerError = "internal-server-error",
   NewPasswordMatchesOld = "new-password-matches-old",
diff --git a/packages/features/auth/lib/next-auth-options.ts b/packages/features/auth/lib/next-auth-options.ts
index 01d3aa6..7fd3ffb 100644
--- a/packages/features/auth/lib/next-auth-options.ts
+++ b/packages/features/auth/lib/next-auth-options.ts
@@ -11,7 +11,7 @@ import ImpersonationProvider from "@calcom/features/ee/impersonation/lib/Imperso
 import { clientSecretVerifier, hostedCal, isSAMLLoginEnabled } from "@calcom/features/ee/sso/lib/saml";
 import { checkRateLimitAndThrowError } from "@calcom/lib/checkRateLimitAndThrowError";
 import { IS_TEAM_BILLING_ENABLED, WEBAPP_URL } from "@calcom/lib/constants";
-import { symmetricDecrypt } from "@calcom/lib/crypto";
+import { symmetricDecrypt, symmetricEncrypt } from "@calcom/lib/crypto";
 import { defaultCookies } from "@calcom/lib/default-cookies";
 import { isENVDev } from "@calcom/lib/env";
 import { randomString } from "@calcom/lib/random";
@@ -62,6 +62,7 @@ const providers: Provider[] = [
       email: { label: "Email Address", type: "email", placeholder: "john.doe@example.com" },
       password: { label: "Password", type: "password", placeholder: "Your super secure password" },
       totpCode: { label: "Two-factor Code", type: "input", placeholder: "Code from authenticator app" },
+      backupCode: { label: "Backup Code", type: "input", placeholder: "Two-factor backup code" },
     },
     async authorize(credentials) {
       if (!credentials) {
@@ -85,6 +86,7 @@ const providers: Provider[] = [
           organizationId: true,
           twoFactorEnabled: true,
           twoFactorSecret: true,
+          backupCodes: true,
           locale: true,
           organization: {
             select: {
@@ -126,7 +128,33 @@ const providers: Provider[] = [
         }
       }
 
-      if (user.twoFactorEnabled) {
+      if (user.twoFactorEnabled && credentials.backupCode) {
+        if (!process.env.CALENDSO_ENCRYPTION_KEY) {
+          console.error("Missing encryption key; cannot proceed with backup code login.");
+          throw new Error(ErrorCode.InternalServerError);
+        }
+
+        if (!user.backupCodes) throw new Error(ErrorCode.MissingBackupCodes);
+
+        const backupCodes = JSON.parse(
+          symmetricDecrypt(user.backupCodes, process.env.CALENDSO_ENCRYPTION_KEY)
+        );
+
+        // check if user-supplied code matches one
+        const index = backupCodes.indexOf(credentials.backupCode.replaceAll("-", ""));
+        if (index === -1) throw new Error(ErrorCode.IncorrectBackupCode);
+
+        // delete verified backup code and re-encrypt remaining
+        backupCodes[index] = null;
+        await prisma.user.update({
+          where: {
+            id: user.id,
+          },
+          data: {
+            backupCodes: symmetricEncrypt(JSON.stringify(backupCodes), process.env.CALENDSO_ENCRYPTION_KEY),
+          },
+        });
+      } else if (user.twoFactorEnabled) {
         if (!credentials.totpCode) {
           throw new Error(ErrorCode.SecondFactorRequired);
         }
diff --git a/packages/lib/test/builder.ts b/packages/lib/test/builder.ts
index 20962a6..43c25e4 100644
--- a/packages/lib/test/builder.ts
+++ b/packages/lib/test/builder.ts
@@ -189,6 +189,7 @@ export const buildUser = <T extends Partial<UserPayload>>(user?: T): UserPayload
     availability: [],
     avatar: "",
     away: false,
+    backupCodes: null,
     bio: null,
     brandColor: "#292929",
     bufferTime: 0,
diff --git a/packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql b/packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql
new file mode 100644
index 0000000..469f554
--- /dev/null
+++ b/packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql
@@ -0,0 +1,2 @@
+-- AlterTable
+ALTER TABLE "users" ADD COLUMN     "backupCodes" TEXT;
diff --git a/packages/prisma/schema.prisma b/packages/prisma/schema.prisma
index 7a4caa6..ec45c33 100644
--- a/packages/prisma/schema.prisma
+++ b/packages/prisma/schema.prisma
@@ -202,6 +202,7 @@ model User {
   timeFormat          Int?                 @default(12)
   twoFactorSecret     String?
   twoFactorEnabled    Boolean              @default(false)
+  backupCodes         String?
   identityProvider    IdentityProvider     @default(CAL)
   identityProviderId  String?
   availability        Availability[]
diff --git a/packages/ui/components/form/inputs/Input.tsx b/packages/ui/components/form/inputs/Input.tsx
index 5944b40..4f50cd9 100644
--- a/packages/ui/components/form/inputs/Input.tsx
+++ b/packages/ui/components/form/inputs/Input.tsx
@@ -44,7 +44,11 @@ export const PasswordField = forwardRef<HTMLInputElement, InputFieldProps>(funct
         addOnFilled={false}
         addOnSuffix={
           <Tooltip content={textLabel}>
-            <button className="text-emphasis h-9" type="button" onClick={() => toggleIsPasswordVisible()}>
+            <button
+              className="text-emphasis h-9"
+              tabIndex={-1}
+              type="button"
+              onClick={() => toggleIsPasswordVisible()}>
               {isPasswordVisible ? (
                 <EyeOff className="h-4 stroke-[2.5px]" />
               ) : (
```

## Chief Engineer's reply to v2 (open objections)

VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 1

I checked draft v2 against the checkout at `c23d1b4`. It now covers all six round-1 rulings, and the facts it cites match the code:

- **Ruling 1 (password bypass) is real.** In `packages/features/auth/lib/next-auth-options.ts:121`, the condition `user.password && !credentials.totpCode` is false whenever `totpCode` is filled in. The password check at `:125` is then skipped, and the backup-code branch at `:131-156` runs on its own. Either fix in FR-3(a) closes this: rejecting requests that send both codes, or always checking the password first.
- **Ruling 2 (non-atomic consumption) is real.** The write at `:148-156` is an unconditional `prisma.user.update` keyed on `id` only.
- **Ruling 3 (third-party login out of scope) holds.** `apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` rejects non-`CAL` accounts. `:42-44` rejects users who already have 2FA on, so the copy at `common.json:2019` cannot be acted on, as the draft says.
- **Ruling 5 (`disable.ts` errors) is real.** `apps/web/pages/api/auth/two-factor/totp/disable.ts` throws raw errors at `:51,77,82,90`, calls `req.body.backupCode.replaceAll` without checking the type at `:61`, and has no rate-limit call anywhere in the file. `packages/lib/checkRateLimitAndThrowError.ts` throws a `TRPCError` with code `TOO_MANY_REQUESTS`, which matches how FR-4 says to catch it.
- **Ruling 6 (stale enable dialog) is real.** `apps/web/pages/settings/security/two-factor-auth.tsx:64` only flips `enableModalOpen` in `onOpenChange`, so closing the dialog with Escape or a backdrop click never calls `onEnable`.
- **The 250-line trigger is hit.** `EnableTwoFactorModal.tsx` is 297 lines, so the planned split is justified.
- **The secrets invariant holds.** `grep` finds no `backupCodes` or `twoFactorSecret` in `packages/trpc/server/routers/loggedInViewer/me.handler.ts`.
- **The planned test files will run.** `vitest.workspace.ts` includes `packages/**/*.test.ts` and `apps/**/*.test.ts`. I found no existing `*.test.ts` in `packages/features/auth/lib/`.
- **The ≤2-query budget is achievable.** The backup-code path in `authorize` makes no other Prisma call after `findUnique` (`:157-214`); the rate limiter does not use Prisma.

1. **The Test Plan has no toolchain gates, and I could not run them.**
   - *Evidence:* The checkout has no `node_modules` (`ls node_modules` → "No such file or directory"), so I ran none of `yarn type-check:ci` (`package.json:71`), `yarn lint` (`package.json:53`), vitest, or Prisma. The Test Plan and Traceability sections list only unit, integration and E2E tests. Nothing in them checks that the code type-checks, lints, or that `schema.prisma:205` matches `migration.sql:2`.
   - *Why it matters:* The change adds a column, changes a function signature used by its caller (`TwoFactorAuthAPI.disable` gains a third parameter), and adds `useState([])`, which strict mode infers as `never[]` (`EnableTwoFactorModal.tsx`). None of that has been compiled.
   - *Change needed:* Add a Test Plan step 0, and a Traceability row covering all FRs, that requires these to pass:
     - `yarn type-check:ci`
     - `yarn lint`
     - `yarn prisma migrate diff --from-migrations packages/prisma/migrations --to-schema-datamodel packages/prisma/schema.prisma --exit-code` (or the repo's equivalent drift check), run against a shadow database
     - the full vitest suite

Notes (not objections):
- FR-3(a) says "reject … or verify". Either choice closes the bypass, but "verify password whenever `backupCode` is present" is the clearer contract.
- The copy fix for `common.json:2019` appears only under Risks. It would be easier to track if it had an FR line and a check.
- No unit test is planned for the setup path in FR-1, and `setup.ts` has no existing test.

Not checked:
- I did not run type-check, lint, vitest, Playwright or Prisma (no dependencies installed in this read-only checkout).
- I did not run `authorize` live; Ruling 1 is confirmed by reading the code only.
- I did not read the `rateLimit.ts` internals, the `symmetricEncrypt` implementation beyond its signature, `login.tsx` in full, or the legacy `apps/web/components/security/*` modals.
- I did not check other locale files.

## Last draft (plan-v2, not approved)

# Product Brief

## Executive Summary
This change adds single-use Two-Factor Authentication (2FA) backup codes for `CAL` identity-provider accounts so users who lose their TOTP authenticator can sign in or disable 2FA. The PR must not ship as-is due to a password-bypass flaw when `totpCode` and `backupCode` are submitted together, non-atomic backup-code consumption, unhandled 500/type errors in `disable.ts`, stale modal state on Escape/backdrop dismissal, and incomplete/broken automated tests.

## Problem Statement & Impact
Users with `twoFactorEnabled = true` (`packages/prisma/schema.prisma:204`) who lose their TOTP device cannot sign in or disable 2FA without database intervention.

## Solution & Scope
- **In Scope**:
  - Add nullable `backupCodes` (`TEXT`) column to `users` (`packages/prisma/schema.prisma:205`, `packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql:2`).
  - Generate 10 10-character hex backup codes (`crypto.randomBytes(5).toString("hex")`) encrypted with `CALENDSO_ENCRYPTION_KEY` in `POST /api/auth/two-factor/totp/setup` (`apps/web/pages/api/auth/two-factor/totp/setup.ts:61-68`).
  - Display formatted (`XXXXX-XXXXX`) codes with Copy, Download (`cal-backup-codes.txt`), and Close actions after enabling 2FA (`apps/web/components/settings/EnableTwoFactorModal.tsx:92-100,135,163,200-208,261-289`).
  - Verify and atomically consume a single backup code during `CAL` credential login (`packages/features/auth/lib/next-auth-options.ts:121-156`, `apps/web/pages/auth/login.tsx:103-133,157-158,221`).
  - Allow disabling 2FA with a backup code and clear `backupCodes: null` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:48-67,107`, `apps/web/components/settings/DisableTwoFactorModal.tsx:38-121`).
- **Out of Scope**:
  - Regenerating backup codes without disabling and re-enabling 2FA.
  - Third-party IdP (`GOOGLE`/`SAML`) backup-code setup or login (`apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` blocks non-`CAL` setup).
  - Unreferenced legacy modals in `apps/web/components/security/{Enable,Disable}TwoFactorModal.tsx`.

## User Journeys & Jobs-to-be-Done
1. **Enable 2FA & Save Backup Codes**: User confirms password, scans QR code, enters TOTP code, and views/copies/downloads 10 backup codes.
2. **Login via Backup Code**: At `/auth/login`, user enters email and password, clicks "Lost access" on the 2FA prompt, submits a `XXXXX-XXXXX` backup code, and signs in while that code is invalidated.
3. **Disable 2FA via Backup Code**: In `/settings/security/two-factor-auth`, user toggles 2FA off, clicks "Lost access", enters password and a backup code, and disables 2FA.

## Success Metrics
- **Prioritization (WSJF)**: High lockout support cost divided by small auth/schema change.
- **North Star**: 100% self-service recovery for `CAL` 2FA users holding a valid unused backup code.
- **Guardrail Metrics**: 0 password-check bypasses; 0 concurrent double-uses of a backup code; 0 regressions in TOTP login.
- **Instrumentation**: Client login telemetry via `telemetryEventTypes.login` (`apps/web/pages/auth/login.tsx:147`).

## Risks & Mitigations
- **Pre-existing 2FA Users (`backupCodes = null`)**: `apps/web/public/static/locales/en/common.json:2019` instructs users with `MissingBackupCodes` to generate them in settings, which `setup.ts:42-44` blocks while 2FA is active. *Mitigation*: Update copy to instruct users to disable and re-enable 2FA in settings.
- **Third-Party IdP Limitation**: Non-`CAL` users cannot run `setup.ts:34-36`. *Mitigation*: Document as a known limitation; do not weaken `next-auth-options.ts:113-117`.
- **Brute-Force & Unhandled Errors on `disable.ts`**: `disable.ts` lacks rate limiting and throws raw errors (`:51,77,82,90`) or `TypeError` on non-string `backupCode` (`:61`). *Mitigation*: Enforce rate limiting returning HTTP 429 JSON, validate string input (HTTP 400), and return HTTP 500 JSON.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1 (Measured — STANDS)**: Calling `authorize({ password: "", totpCode: "x", backupCode: <valid unused> })` bypasses `verifyPassword` at `next-auth-options.ts:121` (`!credentials.totpCode` is false) and logs in via `:131-156`. Password verification MUST precede backup-code verification/consumption.
- **Ruling 2 (STANDS)**: Backup-code consumption in `next-auth-options.ts:149-156` MUST use a conditional write matching the ciphertext read so concurrent requests cannot reuse a code or overwrite updates.
- **Ruling 3 (STANDS)**: Third-party IdP backup-code login is out of scope and recorded as a known limitation.
- **Ruling 4 (STANDS)**: Pure verifier unit tests, `disable.ts` integration tests, Test 1 fix, and E2E login/reuse/disable tests are mandatory before shipping.
- **Ruling 5 (STANDS)**: `disable.ts` MUST return HTTP 400 JSON for non-string `backupCode`, HTTP 429 JSON on rate-limit errors, and HTTP 500 JSON on missing `CALENDSO_ENCRYPTION_KEY`.
- **Ruling 6 (STANDS)**: Dismissing `EnableTwoFactorModal` on `DisplayBackupCodes` via Escape/backdrop MUST trigger `onEnable()` and reset modal state.

# PRD

## Verified Baseline
- Commit `c23d1b4b83d436aa0b447027954b57e16d4fa217` (16 modified files).
- Auth/2FA handlers: `packages/features/auth/lib/next-auth-options.ts`, `apps/web/pages/api/auth/two-factor/totp/{setup,enable,disable}.ts`.

## Unverified Claims
1. `apps/web/playwright/login.2fa.e2e.ts:12` (`// TODO: add more backup code tests, e.g. login + disabling 2fa with backup`): Deferred core E2E coverage; must be implemented before merge.
2. `apps/web/playwright/login.2fa.e2e.ts:50-53` (`// FIXME: this passes even when switch is not checked`): `expect(page.locator(...).isChecked()).toBeTruthy()` asserts on an unawaited `Promise` while the backup-codes modal remains open.
3. `apps/web/playwright/login.2fa.e2e.ts:117,122` (`// TODO: check file content`, `// TODO: check clipboard content`): Download and clipboard contents are unverified; must assert 10 formatted codes.
4. `apps/web/public/static/locales/en/common.json:2019`: Claims users can generate missing backup codes in settings, which `setup.ts:42-44` blocks unless 2FA is disabled and re-enabled.
5. `apps/web/components/auth/BackupCode.tsx:22-24` (`minLength={10}`, `maxLength={11}`, `required`): Bypassed on `/auth/login` because `apps/web/pages/auth/login.tsx:188` sets `noValidate`.

## Functional Requirements
- **FR-1 (Setup)**: Given an authenticated `CAL` user with `twoFactorEnabled === false` and valid password, When `POST /api/auth/two-factor/totp/setup` is called, Then the server MUST generate 10 10-hex-character codes (`crypto.randomBytes(5).toString("hex")`), store `symmetricEncrypt(JSON.stringify(backupCodes), CALENDSO_ENCRYPTION_KEY)` in `user.backupCodes`, and return `backupCodes` in HTTP 200 JSON (`apps/web/pages/api/auth/two-factor/totp/setup.ts:61-78`).
- **FR-2 (Display & Dismissal)**: Given `POST /api/auth/two-factor/totp/enable` returns HTTP 200, When `EnableTwoFactorModal` enters `SetupStep.DisplayBackupCodes` (`apps/web/components/settings/EnableTwoFactorModal.tsx:135`), Then it MUST render 10 `XXXXX-XXXXX` codes, copy them on `backup-codes-copy`, download `cal-backup-codes.txt` on `backup-codes-download`, and when dismissed via `backup-codes-close`, Escape, or backdrop (`onOpenChange(false)`), it MUST call `onEnable()`, clear `backupCodes`, revoke `backupCodesUrl`, reset `form`, and return to `SetupStep.ConfirmPassword`.
- **FR-3 (Atomic Login & Password Guard)**: Given a `CAL` user with `twoFactorEnabled === true`, When `authorize` (`packages/features/auth/lib/next-auth-options.ts:121-156`) receives `credentials.backupCode`, Then it MUST: (a) reject if `credentials.totpCode` is also non-empty or verify `verifyPassword(credentials.password, user.password)` before touching `user.backupCodes`; (b) validate `typeof credentials.backupCode === "string"`; (c) decrypt `user.backupCodes`, match `credentials.backupCode.replaceAll("-", "")`, and set `backupCodes[index] = null`; and (d) execute `prisma.user.updateMany({ where: { id: user.id, backupCodes: user.backupCodes }, data: { backupCodes: reEncrypted } })`, throwing `ErrorCode.IncorrectBackupCode` if `index === -1` or `updateMany.count === 0`.
- **FR-4 (Disable 2FA)**: Given an authenticated user with `twoFactorEnabled === true`, When `POST /api/auth/two-factor/totp/disable` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:48-113`) is called, Then it MUST enforce rate limiting via `checkRateLimitAndThrowError` (catching `TRPCError` `TOO_MANY_REQUESTS` to return HTTP 429 JSON), return HTTP 400 JSON `{ error: ErrorCode.IncorrectBackupCode }` if `req.body.backupCode` is present and not a matching string, return HTTP 500 JSON `{ error: ErrorCode.InternalServerError }` if `CALENDSO_ENCRYPTION_KEY` is missing, and on valid backup code set `backupCodes: null`, `twoFactorEnabled: false`, and `twoFactorSecret: null`. `DisableTwoFactorModal` (`apps/web/components/settings/DisableTwoFactorModal.tsx:43-48,122`) MUST reset form and `twoFactorLostAccess` on cancel/close.

## Non-Functional Requirements
- **Performance**: `authorize` and `disable` backup-code paths MUST execute at most 2 Prisma queries (`findUnique` + conditional `updateMany`/`update`).
- **Security**: Backup codes MUST have 40 bits entropy (`crypto.randomBytes(5)`), be AES-256-CBC encrypted at rest (`packages/lib/crypto.ts:3`), require password verification before consumption (`next-auth-options.ts:121`), be consumed via atomic compare-and-swap (`next-auth-options.ts:149`), and be rate-limited on both login and `disable.ts`.
- **Accessibility (WCAG 2.2 AA)**: Revert `tabIndex={-1}` in `packages/ui/components/form/inputs/Input.tsx:49`; pass `label={t("backup_code")}` directly to `<TextField>` in `apps/web/components/auth/BackupCode.tsx:13-26` instead of rendering a duplicate unlinked `<label>`; use `<Button href={backupCodesUrl} download="cal-backup-codes.txt">` in `apps/web/components/settings/EnableTwoFactorModal.tsx:283-287`.
- **i18n**: All strings MUST use `useLocale()` keys in `apps/web/public/static/locales/en/common.json:2013-2019`.

## Invariants & Architecture Compliance
- Disabling 2FA MUST set `twoFactorEnabled: false`, `twoFactorSecret: null`, and `backupCodes: null` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:106-110`).
- `packages/trpc/server/routers/loggedInViewer/me.handler.ts:15-48` MUST never select `twoFactorSecret` or `backupCodes`.

## Engineering Standards Compliance
- **S-01 Architecture §2 & S-02 Coding Practices §2–§3**: Extract pure backup-code formatting/verification helpers into `packages/features/auth/lib/backupCodes.ts` (Functional Core) consumed by `next-auth-options.ts` and `disable.ts`, and extract `BackupCodesStep` from `EnableTwoFactorModal.tsx` (297 lines) to stay under the 250-line limit.
- **S-02 §4.2 & §5**: Rename `TwoFactor` export in `apps/web/components/auth/BackupCode.tsx:7` to `BackupCode`; return structured JSON errors in `disable.ts`.
- **S-03 Documentation §5**: Resolve all `TODO`/`FIXME` comments in `apps/web/playwright/login.2fa.e2e.ts:12,50,117,122`.

## Standards & Compliance
- **Privacy**: Backup codes contain no PII and are wiped (`null`) when 2FA is disabled.

## Test Plan
1. **Unit (`packages/features/auth/lib/backupCodes.test.ts` `[to be written]`)**: Hyphen stripping, valid match consumption (`backupCodes[index] = null`), reuse rejection (`null` slot), `MissingBackupCodes` on `null` cipher, and non-string input rejection.
2. **Integration (`packages/features/auth/lib/next-auth-options.test.ts` & `apps/web/pages/api/auth/two-factor/totp/disable.test.ts` `[to be written]`)**:
   - `authorize({ password: "", totpCode: "x", backupCode: <valid> })` rejects with `IncorrectEmailPassword` and leaves the backup code unconsumed.
   - Two concurrent `authorize` calls with the same valid backup code result in exactly 1 success and 1 `IncorrectBackupCode`.
   - `disable.ts` returns HTTP 400 on `{"backupCode": 1}`, `MissingBackupCodes`, and `IncorrectBackupCode`; HTTP 429 when rate-limited; HTTP 500 JSON when `CALENDSO_ENCRYPTION_KEY` is unset; HTTP 200 clearing `backupCodes`, `twoFactorEnabled`, and `twoFactorSecret`.
3. **E2E (`apps/web/playwright/login.2fa.e2e.ts` `[to be fixed / to be written]`)**:
   - Fix Test 1 (`:50-53`) to close the backup-codes modal and assert `expect(page.locator('[data-testid=two-factor-switch][data-state="checked"]')).toBeVisible()`.
   - Verify pressing `Escape` on `DisplayBackupCodes` shows `[data-testid=two-factor-switch][data-state="checked"]` and reopening starts at password confirmation with prior codes cleared.
   - Assert downloaded `cal-backup-codes.txt` and copied clipboard text contain 10 `XXXXX-XXXXX` codes (`:117,122`).
   - Log in with a backup code, assert reusing that code fails with `incorrect_backup_code`, and disable 2FA with a second backup code (`:12`).

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | `apps/web/playwright/login.2fa.e2e.ts` `[to be fixed / to be written]` (Enable 2FA, download/copy assertions, Close & Escape state reset) |
| FR-3 | `packages/features/auth/lib/backupCodes.test.ts` `[to be written]`, `packages/features/auth/lib/next-auth-options.test.ts` `[to be written]`, `apps/web/playwright/login.2fa.e2e.ts` `[to be written]` |
| FR-4 | `apps/web/pages/api/auth/two-factor/totp/disable.test.ts` `[to be written]`, `apps/web/playwright/login.2fa.e2e.ts` `[to be written]` |

## Observability & Operability
- Log missing `CALENDSO_ENCRYPTION_KEY` (`setup.ts:47`, `disable.ts:50`, `next-auth-options.ts:133`) and return HTTP 500 JSON `{ error: ErrorCode.InternalServerError }` in `disable.ts`.

## Rollout, Flagging & Rollback
- **Migration**: `ALTER TABLE "users" ADD COLUMN "backupCodes" TEXT;` (`packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql:2`) is nullable and non-locking.
- **Rollback**: Revert application code changes while keeping the nullable `backupCodes` column in PostgreSQL and `packages/prisma/schema.prisma:205` (never ship a destructive down-migration in the same step).

## Dependencies & Supply Chain
N/A: No new third-party dependencies are added (`crypto` is built into Node.js).

# Executive Summary
This change adds 2FA backup code generation, display/copy/download, login recovery, and 2FA disablement for `CAL` users, but **must not ship as-is** until six blocking defects are fixed:
1. **Password Bypass on Backup-Code Login (`packages/features/auth/lib/next-auth-options.ts:121,131`)**: Submitting `totpCode: "x"` alongside a valid `backupCode` skips `verifyPassword` and logs in without a password.
2. **Non-Atomic Backup-Code Consumption (`next-auth-options.ts:149-156`)**: Unconditional `prisma.user.update` allows concurrent requests to reuse the same backup code or overwrite consumed codes; must use conditional `updateMany` compare-and-swap.
3. **Unhandled Errors & Missing Validation in `disable.ts` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:51,61,77,82,90`)**: Non-string `backupCode` throws `TypeError`, missing encryption keys throw unhandled errors instead of HTTP 500 JSON, and rate limiting (`HTTP 429`) is missing.
4. **Stale Enable Modal State on Escape/Backdrop (`apps/web/components/settings/EnableTwoFactorModal.tsx:166`, `two-factor-auth.tsx:64`)**: Dismissing the backup-codes step via Escape/backdrop leaves the 2FA switch unchecked and retains old codes in component state.
5. **Broken & Missing Tests (`apps/web/playwright/login.2fa.e2e.ts:12,50-53,117,122`)**: Test 1 asserts on an unawaited `Promise` without closing the modal; unit, integration, and E2E tests for backup-code login, reuse rejection, concurrency, and disablement must be implemented.
6. **Accessibility & Standards (`Input.tsx:49`, `BackupCode.tsx:7,13-26`, `EnableTwoFactorModal.tsx:283`)**: Revert `tabIndex={-1}` on `PasswordField`, fix `BackupCode` naming and label association, and extract the shared backup-code verifier.
