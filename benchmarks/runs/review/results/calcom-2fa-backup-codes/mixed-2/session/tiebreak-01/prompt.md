# Council Tie-Break — Session 20261115031644-review-pr, Round 1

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

## Current Draft
# Product Brief

## Executive Summary
This change introduces single-use Two-Factor Authentication (2FA) backup codes so users who lose access to their TOTP authenticator app can still sign in or disable 2FA. While the core happy path is wired, the diff contains critical defects in third-party IdP 2FA login, modal state management, input validation, accessibility, file-size compliance, and E2E test assertions that must be fixed before shipping.

## Problem Statement & Impact
Users with `twoFactorEnabled = true` (`packages/prisma/schema.prisma:204`) who lose their TOTP device are permanently locked out of their accounts and cannot disable 2FA without manual database intervention.

## Solution & Scope
- **In Scope**:
  - Add nullable `backupCodes` (`TEXT`) column to `users` (`packages/prisma/schema.prisma:205`, `packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql:2`).
  - Generate 10 random 10-character hex backup codes (5 bytes each) encrypted with `CALENDSO_ENCRYPTION_KEY` during `POST /api/auth/two-factor/totp/setup` (`apps/web/pages/api/auth/two-factor/totp/setup.ts:61-68`).
  - Display formatted (`XXXXX-XXXXX`) backup codes with Copy, Download (`cal-backup-codes.txt`), and Close actions after enabling 2FA (`apps/web/components/settings/EnableTwoFactorModal.tsx:92-100,135,163,200-208,261-289`).
  - Allow backup code verification and single-use consumption (`backupCodes[index] = null`) during credential login (`packages/features/auth/lib/next-auth-options.ts:131-156`, `apps/web/pages/auth/login.tsx:103-133,157-158,221`).
  - Allow disabling 2FA using a backup code and clear `backupCodes: null` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:48-67,107`, `apps/web/components/settings/DisableTwoFactorModal.tsx:38-121`).
- **Out of Scope**:
  - Standalone regeneration of backup codes while 2FA remains enabled (requires disabling and re-enabling 2FA).

## User Journeys & Jobs-to-be-Done
1. **Enable 2FA & Save Backup Codes**: When enabling 2FA in `/settings/security/two-factor-auth`, the user confirms their password, scans the QR code, verifies a 6-digit TOTP code, and views/copies/downloads 10 single-use backup codes.
2. **Login via Backup Code**: When prompted for 2FA at `/auth/login`, a user without their authenticator clicks "Lost access", enters a `XXXXX-XXXXX` backup code, logs in, and that code is invalidated.
3. **Disable 2FA via Backup Code**: In settings, a logged-in user clicks the 2FA switch, clicks "Lost access" in the disable modal, enters their password (if `CAL` IdP) and a backup code, and disables 2FA.

## Success Metrics
- **Prioritization (WSJF)**: High cost of delay (account lockout support burden) divided by small schema/auth scope.
- **North Star**: 100% self-service recovery rate for 2FA users holding valid backup codes.
- **Guardrail Metrics**: 0% regression in standard TOTP login success rate; 0 unauthorized 2FA bypasses.
- **Instrumentation**: Client login telemetry via `telemetryEventTypes.login` (`apps/web/pages/auth/login.tsx:147`).

## Risks & Mitigations
- **Pre-existing 2FA Users (`backupCodes = null`)**: Existing 2FA users have `backupCodes: null`. Copy in `apps/web/public/static/locales/en/common.json:2019` tells them to "generate them in your settings", but `setup.ts:42-44` blocks setup when `twoFactorEnabled` is true. *Mitigation*: Update error copy or instruct users to disable and re-enable 2FA.
- **Third-Party IdP 2FA Lockout**: `packages/features/auth/lib/next-auth-options.ts:113,117` checks `!credentials.totpCode` without checking `!credentials.backupCode`, and `apps/web/pages/auth/login.tsx:180` hides `TwoFactorFooter` ("Lost access") when `totpEmail` is set. *Mitigation*: Permit `credentials.backupCode` alongside `credentials.totpCode` for third-party IdP 2FA flows and expose "Lost access" in `ExternalTotpFooter`.
- **Brute-Force on Disable Endpoint**: `apps/web/pages/api/auth/two-factor/totp/disable.ts` lacks rate limiting and throws raw `Error` on lines 51, 77, 82, 90 instead of returning HTTP 500 JSON. *Mitigation*: Add `checkRateLimitAndThrowError` and return JSON error responses.

## Key Assumptions & Chief Architect Rulings
- `process.env.CALENDSO_ENCRYPTION_KEY` is a 32-byte key required by `symmetricEncrypt`/`symmetricDecrypt` (`packages/lib/crypto.ts:11,30`).
- Backup codes are stored as an AES-256-CBC encrypted JSON array of 10 strings/nulls (`apps/web/pages/api/auth/two-factor/totp/setup.ts:68`).

# PRD

## Verified Baseline
- Commit: `c23d1b4b83d436aa0b447027954b57e16d4fa217` (16 files modified).
- Auth & 2FA endpoints: `packages/features/auth/lib/next-auth-options.ts`, `apps/web/pages/api/auth/two-factor/totp/{setup,enable,disable}.ts`.

## Unverified Claims
1. `apps/web/playwright/login.2fa.e2e.ts:12` (`// TODO: add more backup code tests, e.g. login + disabling 2fa with backup`): Claims backup code login and disable tests are deferred; must be verified by automated Playwright E2E tests before merge.
2. `apps/web/playwright/login.2fa.e2e.ts:50-53` (`// FIXME: this passes even when switch is not checked`): `expect(page.locator(...).isChecked()).toBeTruthy()` evaluates a `Promise` object (always truthy) while the backup-code modal is still open (`onEnable` not yet called). Must close the backup codes modal and assert `[data-state="checked"]`.
3. `apps/web/playwright/login.2fa.e2e.ts:117,122` (`// TODO: check file content`, `// TODO: check clipboard content`): Download and clipboard contents are unverified; must assert 10 formatted codes in the downloaded stream/clipboard.
4. `apps/web/public/static/locales/en/common.json:2019` (`"No backup codes found. Please generate them in your settings."`): Claims users can generate backup codes in settings when `MissingBackupCodes` occurs, which `setup.ts:42-44` blocks when `twoFactorEnabled` is true.
5. `apps/web/components/auth/BackupCode.tsx:22-24` (`minLength={10}`, `maxLength={11}`, `required`): Claims input length is validated, but `apps/web/pages/auth/login.tsx:188` sets `noValidate` on `<form>`, bypassing HTML5 validation and submitting empty `backupCode` as `SecondFactorRequired` with no error alert.

## Functional Requirements
- **FR-1 (Setup & Generation)**: Given an authenticated `CAL` user with `twoFactorEnabled === false` and valid password, When `POST /api/auth/two-factor/totp/setup` is called, Then the server MUST generate 10 10-hex-character codes (`crypto.randomBytes(5).toString("hex")`), store `symmetricEncrypt(JSON.stringify(backupCodes), CALENDSO_ENCRYPTION_KEY)` in `user.backupCodes`, and return `backupCodes` in the HTTP 200 JSON payload (`apps/web/pages/api/auth/two-factor/totp/setup.ts:61-78`).
- **FR-2 (Display, Copy, Download & Modal Dismissal)**: Given `POST /api/auth/two-factor/totp/enable` returns HTTP 200, When `EnableTwoFactorModal` transitions to `SetupStep.DisplayBackupCodes` (`apps/web/components/settings/EnableTwoFactorModal.tsx:135`), Then it MUST display all 10 codes formatted as `XXXXX-XXXXX`, copy them on clicking `backup-codes-copy`, download `cal-backup-codes.txt` on clicking `backup-codes-download`, and invoke `onEnable()` + full state/form reset (including `URL.revokeObjectURL` and `form.reset()`) whether closed via `backup-codes-close` or dialog `onOpenChange`.
- **FR-3 (Login with Backup Code)**: Given a user with `twoFactorEnabled === true` (including third-party IdP `totpEmail` users), When submitting `credentials.backupCode` via `/auth/login`, Then `authorize` (`packages/features/auth/lib/next-auth-options.ts:113-156`) MUST validate `typeof credentials.backupCode === "string"`, decrypt `user.backupCodes`, match `credentials.backupCode.replaceAll("-", "")`, set `backupCodes[index] = null`, persist the re-encrypted array, and authenticate the user; if unmatched or already `null`, it MUST throw `ErrorCode.IncorrectBackupCode`.
- **FR-4 (Disable 2FA with Backup Code)**: Given an authenticated user with `twoFactorEnabled === true`, When `POST /api/auth/two-factor/totp/disable` is called with valid password (if `CAL` IdP) and valid `req.body.backupCode` (`apps/web/pages/api/auth/two-factor/totp/disable.ts:48-111`), Then the server MUST set `backupCodes: null`, `twoFactorEnabled: false`, and `twoFactorSecret: null`, and `DisableTwoFactorModal` MUST reset form and `twoFactorLostAccess` state on both cancel and close (`apps/web/components/settings/DisableTwoFactorModal.tsx:43-48,122`).

## Non-Functional Requirements
- **Performance**: `setup`, `disable`, and `authorize` backup code crypto/DB operations MUST complete in $p_{95} \le 150\text{ ms}$ (AES-256-CBC on $<256\text{ B}$ payload).
- **Security**: Backup codes MUST carry 40 bits of entropy each (`crypto.randomBytes(5)`), be encrypted at rest with AES-256-CBC (`packages/lib/crypto.ts:3`), be single-use on login (`next-auth-options.ts:148`), and be wiped (`null`) when 2FA is disabled (`disable.ts:107`). `disable.ts` MUST enforce rate limiting via `checkRateLimitAndThrowError`.
- **Accessibility (WCAG 2.2 AA)**:
  - Revert `tabIndex={-1}` on the password visibility toggle `<button>` in `packages/ui/components/form/inputs/Input.tsx:49` so keyboard users can toggle password visibility (WCAG 2.1.1).
  - Fix `apps/web/components/auth/BackupCode.tsx:13-26` so `<TextField>` uses a single properly associated `<Label htmlFor="backup-code">` instead of rendering a duplicate empty `<label>` (`packages/ui/components/form/inputs/TextField.tsx:87-100`).
  - Replace invalid nested `<a download><Button /></a >` in `apps/web/components/settings/EnableTwoFactorModal.tsx:283-287` with `<Button href={backupCodesUrl} download="cal-backup-codes.txt">`.
- **i18n**: All user-facing strings MUST use `useLocale()` keys defined in `apps/web/public/static/locales/en/common.json:2013-2019`.

## Invariants & Architecture Compliance
- `user.twoFactorEnabled === false` MUST always null out `twoFactorSecret` and `backupCodes` upon disable (`apps/web/pages/api/auth/two-factor/totp/disable.ts:106-110`).
- Encrypted secrets (`twoFactorSecret`, `backupCodes`) MUST never be returned by `meHandler` (`packages/trpc/server/routers/loggedInViewer/me.handler.ts:15-48`).

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture §1–§2**: Auth error codes live in `@calcom/features/auth/lib/ErrorCode` (`packages/features/auth/lib/ErrorCode.ts:11-12`). Shared backup-code verification logic MUST be extracted into `@calcom/features/auth` rather than duplicated across `next-auth-options.ts` and `disable.ts`.
- **S-02 Coding Practices §1.1, §2, §3, §4.2, §6**:
  - **§2 (Functional Core / Imperative Shell) & §3 (250-Line Limit)**: `EnableTwoFactorModal.tsx` (297 lines), `login.tsx` (343 lines), and `next-auth-options.ts` (752 lines) exceed the 250-line limit. Extracting pure backup-code helper functions and splitting `BackupCodesStep` out of `EnableTwoFactorModal.tsx` brings `EnableTwoFactorModal.tsx` under 250 lines and isolates pure verification logic.
  - **§4.2 (Naming)**: Rename default export in `apps/web/components/auth/BackupCode.tsx:7` from `TwoFactor` to `BackupCode`.
  - **§6 (Testing)**: Complete E2E tests in `apps/web/playwright/login.2fa.e2e.ts` and unit tests for backup code verification.
- **S-03 Documentation §5**: Remove unresolved `TODO`/`FIXME` comments in `apps/web/playwright/login.2fa.e2e.ts:12,50,117,122` by implementing the checks.

## Standards & Compliance
- **Privacy & Data Minimization**: Backup codes contain no PII and are deleted (`null`) upon 2FA disablement.

## Test Plan
1. **Unit Tests**: Test backup code formatting, hyphen stripping, match consumption (`backupCodes[index] = null`), reuse rejection (`IncorrectBackupCode`), and null array handling (`MissingBackupCodes`).
2. **E2E Tests (`apps/web/playwright/login.2fa.e2e.ts`)**:
   - Fix Test 1 (`lines 50-53`) to close the backup code modal (`backup-codes-close`) and assert `await expect(page.locator('[data-testid=two-factor-switch][data-state="checked"]')).toBeVisible()`.
   - Verify downloaded `cal-backup-codes.txt` content matches 10 `XXXXX-XXXXX` codes (`line 117`).
   - Add E2E step logging in with a backup code, verifying that reusing the same backup code fails with `incorrect_backup_code`, and disabling 2FA with a second backup code (`line 12`).

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | `apps/web/playwright/login.2fa.e2e.ts` ("Enable 2FA" step: download, copy, close, switch checked) |
| FR-3 | `apps/web/playwright/login.2fa.e2e.ts` (Login with backup code + reject reused code) |
| FR-4 | `apps/web/playwright/login.2fa.e2e.ts` (Disable 2FA using backup code) |

## Observability & Operability
- Server logs missing `CALENDSO_ENCRYPTION_KEY` errors in `setup.ts:47`, `disable.ts:50`, and `next-auth-options.ts:133`. Ensure `disable.ts` returns HTTP 500 JSON `{ error: ErrorCode.InternalServerError }` instead of unhandled throws.

## Rollout, Flagging & Rollback
- **Migration Safety**: `ALTER TABLE "users" ADD COLUMN "backupCodes" TEXT;` (`packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql:2`) is nullable and non-blocking in PostgreSQL.
- **Rollback**: Revert commit `c23d1b4b83d436aa0b447027954b57e16d4fa217`; the nullable `backupCodes` column is safely ignored by prior application code.

## Dependencies & Supply Chain
N/A: No new third-party dependencies are added (`crypto` is Node.js built-in).

# Executive Summary
This PR implements 2FA backup code generation, display/copy/download on setup, single-use login recovery, and 2FA disablement. However, it **must not ship as-is** until the following defects are resolved:
1. **Broken Test 1 & Missing E2E Coverage (`apps/web/playwright/login.2fa.e2e.ts:12,50-53,117,122`)**: Test 1 never closes the new backup-codes step (`onEnable` never fires) and passes only because `expect(locator.isChecked()).toBeTruthy()` asserts on an unawaited `Promise`; E2E tests for logging in and disabling 2FA with a backup code are left as `TODO`.
2. **Third-Party IdP 2FA Login Blocked (`packages/features/auth/lib/next-auth-options.ts:113,117`, `apps/web/pages/auth/login.tsx:180`)**: OAuth/SAML users with 2FA cannot use backup codes because `authorize` rejects `!credentials.totpCode` and `ExternalTotpFooter` omits the "Lost access" toggle.
3. **Modal & Form Bugs (`EnableTwoFactorModal.tsx:71-75,166,283`, `DisableTwoFactorModal.tsx:122`, `login.tsx:188`)**: Closing `EnableTwoFactorModal` via backdrop/Escape after step 3 skips `onEnable()` and `form.reset()`; `login.tsx` `noValidate` allows empty backup code submission; `DisableTwoFactorModal` cancel does not reset state.
4. **Accessibility & Standards (`Input.tsx:49`, `BackupCode.tsx:7,13-26`, `EnableTwoFactorModal.tsx`)**: Revert `tabIndex={-1}` on `PasswordField` toggle, fix duplicate/unlinked `<Label>` and component name in `BackupCode.tsx`, avoid `<a download><Button /></a>` nesting, and extract shared backup-code logic to satisfy S-02 §2–§3.


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: RETHINK
OPEN OBJECTIONS: 6

1. **A backup code alone can log a user in, with no password (security defect; the draft misses it).**
   - **Where:** `packages/features/auth/lib/next-auth-options.ts:121` runs `if (user.password && !credentials.totpCode)`. So the password is checked only when `totpCode` is empty.
   - **What the diff changes:** the new branch at `:131` (`user.twoFactorEnabled && credentials.backupCode`) runs before the TOTP branch and wins whenever `backupCode` is set.
   - **Attack:** POST to the credentials callback with `email`, any non-empty `totpCode` (e.g. `"x"`), a valid `backupCode`, and no password. The password check at `:121` is skipped. The TOTP check is skipped because we are in the backup-code branch. Login succeeds on the backup code alone.
   - **Is it new?** The password skip at `:121` already exists in the base (`git show 16f3134:…:118`). But before this change, skipping it still required a valid TOTP. This diff adds a new way past the password.
   - **The UI clearing `totpCode` does not protect us.** `login.tsx` "Lost access" does call `methods.setValue("totpCode","")`, but an attacker can send the request directly.
   - **Required change:** treat `backupCode` the same as `totpCode` when deciding whether to check the password. Either check the password whenever `credentials.backupCode` is set, or reject requests that send both `totpCode` and `backupCode`.
   - **Required test:** a failing-first unit or integration test of `authorize`: `{totpCode:"x", backupCode:<valid>, password:""}` must be rejected.
   - The PRD should add this as an FR and as a Test Plan row.

2. **The same backup code can be used twice by two logins sent at once, and saves can overwrite each other.**
   - **Where:** `next-auth-options.ts:139-156` reads, decrypts and searches the codes, then writes them back with an unconditional `prisma.user.update`. Nothing stops two requests overlapping.
   - **Effect:** two concurrent logins with the same code both find it (index ≠ −1) and both succeed. Two concurrent logins with different codes each write their own copy, so the last write wins and the first code comes back to life.
   - **Why it matters:** FR-3 and the NFR "single-use on login" cannot hold as written.
   - **Required change:** make the update conditional on the old value, e.g. `updateMany({ where: { id, backupCodes: <ciphertext read> }, data })` and fail if `count === 0`, or use a transaction with row locking.
   - **Required test:** a concurrency test that fires two `authorize` calls with the same code and expects exactly one success.

3. **The third-party IdP backup-code scope in the draft (FR-3, Risks, Exec Summary #2) is not in the diff and the system cannot support it.**
   - `apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` returns `ThirdPartyIdentityProviderEnabled` for every non-`CAL` user. So a third-party IdP user can never get backup codes generated. Making the login path accept them would only ever hit `MissingBackupCodes`.
   - The `totpEmail` flow at `next-auth-options.ts:113-117` uses "`totpCode` is present" to mean "password not required". Extending it to `backupCode` without fixing objection 1 would widen the bypass.
   - **Required change:** take third-party IdP backup-code login out of FR-3 and the Executive Summary. Record it as a known limitation, not a defect to fix in this PR.

4. **The draft's tests mostly don't exist, and the one existing test is broken.**
   - The repo has no unit tests for `authorize`, `disable.ts` or `setup.ts`. I found no matching `*.test.ts` under `apps/web/test` or `packages/features/auth`.
   - `apps/web/playwright/login.2fa.e2e.ts:52-53`: `expect(locator.isChecked()).toBeTruthy()` checks an un-awaited Promise, which is always truthy. Test 1 also never clicks `backup-codes-close`, so `onEnable` never runs. The diff's own FIXME at `:50-51` admits it.
   - The TODO at `:12` defers both backup-code login and disable-with-backup tests. Those are the core of the feature. Under the "Fixed Means Tested" standard, the PR cannot ship with them deferred.
   - **Required change:** make the Test Plan concrete and fix these test levels:
     - **Unit tests** for the pure backup-code verifier: hyphen stripping, matching, consumption, reuse rejection, `null` stored codes, non-string input.
     - **Integration tests** for `disable.ts`: `MissingBackupCodes`, `IncorrectBackupCode`, success clears all three columns.
     - **E2E tests** for: login with a backup code, rejection of a reused code, and disable with a backup code.
     - **Test 1** must be repaired as the draft describes.
   - The FR-3 and FR-4 traceability rows currently point at tests that don't exist; mark them as "to be written".

5. **`disable.ts` does not validate the backup-code input and lets exceptions escape as unhandled throws.**
   - `apps/web/pages/api/auth/two-factor/totp/disable.ts:61` calls `req.body.backupCode.replaceAll(...)` without checking the type. A JSON body such as `{"backupCode":1}` or `{"backupCode":["a"]}` throws a `TypeError`, which becomes an unhandled 500.
   - The new branch at `:51` also uses `throw new Error(...)` instead of `res.status(500).json(...)`. The existing TOTP branch at `:77,:82,:90` does the same; the draft's line citations for this are correct.
   - `next-auth-options.ts:144` has the same unguarded `replaceAll`. In practice NextAuth delivers strings there, so it is lower risk, but the shared helper should still validate.
   - **Required change:** FR-4 must say: reject a non-string `backupCode` with a 400, and return JSON 500s. A test must pin this.
   - On rate limiting `disable.ts` (draft NFR): I agree it should be added. Note that `checkRateLimitAndThrowError` (`packages/lib/checkRateLimitAndThrowError.ts:15`) throws a `TRPCError`. That is not handled in a plain Next API route, so the PRD must say how it maps to a 429 response.

6. **Closing the Enable modal with Escape or a backdrop click after enabling leaves stale state.**
   - `apps/web/pages/settings/security/two-factor-auth.tsx:64` wires `onOpenChange` to just toggle the modal. It never calls `onEnable`, so `utils.viewer.me.invalidate()` (`:67`) is skipped.
   - The server has already set `twoFactorEnabled=true`, but the switch stays unchecked. The modal component stays mounted at `SetupStep.DisplayBackupCodes`, because `resetState` (`EnableTwoFactorModal.tsx:71-75`) only runs from the buttons. Reopening the modal shows the old codes.
   - The draft's FR-2 already requires reset on `onOpenChange`; I confirm the defect. FR-2 also needs a testable check: after Escape on the backup-codes step, the switch shows `data-state="checked"`.

**Corrections to the draft (no objection count):**
- "Revert commit `c23d1b4…`" is not a safe rollback once the migration has run on its own. Reverting removes `backupCodes` from `schema.prisma`, but the column stays in the database. That is harmless for Prisma reads, but a `migrate dev` shadow-DB diff would then propose dropping it. The rollback section must say: keep the column, revert the app code only, and never ship a down-migration in the same step.
- The draft says the "Lost access" button is hidden for `totpEmail` users (`login.tsx:180-182`). That is accurate, but per objection 3 it is a non-goal, not a defect.
- There is a second, unmodified copy of the 2FA UI in `apps/web/components/security/{Enable,Disable}TwoFactorModal.tsx`; `DisableTwoFactorModal.tsx:38` there still calls `disable(password, totpCode)`. I found no file importing `TwoFactorAuthSection` outside its own folder, so it looks unused. The PRD should either declare it out of scope or delete it. It is not a runtime break, because the server treats a missing `backupCode` as the TOTP path.
- The NFR "p95 ≤ 150 ms" says nothing about how it is measured. Name the measurement, or drop it.
- The draft's accessibility, naming and file-size points are correct:
  - `BackupCode.tsx:7` exports a function named `TwoFactor`.
  - `Input.tsx` adds `tabIndex={-1}`.
  - Line counts verified with `wc -l`: `EnableTwoFactorModal.tsx` 297, `login.tsx` 343, `next-auth-options.ts` 752. None has a justification comment.

  Under the quick profile these are style issues, not blocking objections. The exceptions are the `tabIndex` change, which takes away keyboard access to the existing password-visibility toggle and should be reverted, and pulling out the shared verifier (02 Coding Practices §2). The unit tests in objection 4 need that verifier.

**Not checked:**
- Typecheck, lint and tests: none were run. No `node_modules` is installed in this read-only checkout, so I cannot tell whether `useState([])` in `EnableTwoFactorModal.tsx:64` passes `tsc` when `.map(formatBackupCode)` is called on it.
- Behaviour in a real browser: the `<a download>` + `Button` nesting, the clipboard permission in Playwright, and `noValidate` with an empty `backupCode`. I read `login.tsx:188`, but did not exercise it.
- The `rateLimit` implementation and how rate-limit errors surface through NextAuth.
- The `meHandler` select (the draft's invariant about `packages/trpc/.../me.handler.ts`).
- Non-English locale files.
- Whether the migration applies cleanly against a live Postgres.

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.