You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: The exported function TwoFactor handles backup codes and is in BackupCode.tsx. Inconsistent naming.
g2: Error message mentions 'backup code login' but this is a disable endpoint, not login
g3: Backup code validation is case-sensitive due to the use of indexOf(). This causes validation to fail if a user enters uppercase hex characters, as backup codes should be case-insensitive for a better user experience.
g4: Because backupCodes are decrypted and mutated in memory before being written back, two concurrent login requests using the same backupCode could both pass this check and update, so a single backup code may effectively be accepted more than once if used concurrently, weakening the intended one-time-use semantics.
g5: Object URL for backup codes is not revoked on component unmount, leading to a potential memory leak. This can cause increased memory usage over time, especially if the component is mounted and unmounted frequently.

The review, in labelled sections:
=== S1 (blocking finding) ===
1. **Someone with only a backup code can log in without the password.** `packages/features/auth/lib/next-auth-options.ts:121` (unchanged context line) only checks the password when `!credentials.totpCode`. The new branch at `next-auth-options.ts:131` checks `credentials.backupCode` and never looks at `totpCode`. So a direct `signIn("credentials", { email, password: "", totpCode: "x", backupCode: "<valid>" })` passes the password gate and is then accepted by the backup-code branch. The UI clears `totpCode` before switching to backup mode (`login.tsx` "Lost access" handler), but the endpoint doesn't depend on the UI. The rate limit is per email, and each code is 40 bits (`setup.ts:61`, 5 random bytes as hex).
   - **Fix:** always verify the password when `backupCode` is present. For example, change the gate to `if (user.password && (!credentials.totpCode || credentials.backupCode))`, or reject requests that send both `totpCode` and `backupCode`.
   - **Related, older bug:** this line also skips the password for users without 2FA whenever `totpCode` is non-empty. Please check that too, because the new branch builds on the same gate.

=== S2 (blocking finding) ===
2. **Closing the dialog while the backup codes are shown leaves the UI wrong.** At `apps/web/components/settings/EnableTwoFactorModal.tsx:166` the dialog closes through `onOpenChange`. The parent (`apps/web/pages/settings/security/two-factor-auth.tsx:64`) only toggles `open`. On the `DisplayBackupCodes` step, Esc or an overlay click therefore skips both `onEnable()` and `resetState()`:
   - `viewer.me` is not invalidated, so the badge still says "disabled" even though 2FA is now on.
   - Reopening the modal shows the old codes with no Cancel button.
   - **Fix:** wrap `onOpenChange` so that on close it calls `resetState()`, and also calls `onEnable()` when `step === SetupStep.DisplayBackupCodes`.

=== S3 (blocking finding) ===
3. **The security-critical paths have no tests.**
   - Nothing tests backup-code login, backup-code disable, a reused code being rejected, or a wrong code (TODO at `apps/web/playwright/login.2fa.e2e.ts:12`).
   - The downloaded file and the clipboard contents are not checked (TODOs at `:117` and `:122`).
   - The assertion at `:53`, `expect(locator.isChecked()).toBeTruthy()`, checks a Promise, so it always passes. The FIXME at `:50` admits this, but it is left broken.
   - **Fix:** use `await expect(locator).toBeChecked()` at `:53`, and add tests for the backup-code login and disable flows, including a reused code being rejected.

=== S4 (non-blocking finding) ===
1. **Codes are compared case-sensitively.** In `apps/web/components/auth/BackupCode.tsx:21` the placeholder `XXXXX-XXXXX` suggests uppercase, but the codes are lowercase hex (`setup.ts:61`). The server compares exactly (`next-auth-options.ts:144`, `disable.ts:61`), so codes typed in uppercase or with spaces are rejected. Normalize with `.trim().toLowerCase()`.

=== S5 (non-blocking finding) ===
2. **A used code can be reused under concurrent requests.** `next-auth-options.ts:148-157` reads, edits and writes the codes with no condition or transaction, so two simultaneous logins can both use the same code. Make the update conditional on the stored value or run it in a transaction.

=== S6 (non-blocking finding) ===
3. **The wrong error shows once all codes are used.** Used codes become `null` (`next-auth-options.ts:148`), so `user.backupCodes` is never empty. The user gets `IncorrectBackupCode` instead of `MissingBackupCodes`. Also, `missing_backup_codes` (`common.json:2019`) tells users to "generate them in your settings", but no such feature exists in this change. Users who enabled 2FA before this migration have no codes and no way to create them except disabling and re-enabling 2FA.

=== S7 (non-blocking finding) ===
4. **Non-string input crashes the disable endpoint.** `apps/web/pages/api/auth/two-factor/totp/disable.ts:61` calls `req.body.backupCode.replaceAll` on whatever JSON arrives, so a number or object causes a TypeError and a 500. `:51` also throws instead of returning a 500 JSON response, the same pattern the existing code uses.

=== S8 (non-blocking finding) ===
5. **Account deletion still needs the authenticator.** `packages/trpc/server/routers/loggedInViewer/deleteMe.handler.ts:45` accepts only `totpCode`, so a user who lost their authenticator can't delete their account with a backup code.

=== S9 (non-blocking finding) ===
6. **The password eye toggle loses keyboard access.** `packages/ui/components/form/inputs/Input.tsx:49` adds `tabIndex={-1}`, which removes the toggle from keyboard navigation in every `PasswordField` in the app. That is an accessibility regression beyond this feature.

=== S10 (non-blocking finding) ===
7. **The Download control is invalid HTML.** `EnableTwoFactorModal.tsx:283` puts a `<Button>` (a `<button>`) inside an `<a>`. Pass `href` and `download` to `Button`, which renders an `<a>` when given `href`. The blob URL is also never revoked when the modal closes.

=== S11 (non-blocking finding) ===
8. **The copy toast can lie.** `EnableTwoFactorModal.tsx:278` doesn't await `navigator.clipboard.writeText`, so the success toast shows even if the copy fails.

=== S12 (non-blocking finding) ===
9. **Small code issues:**
   - `EnableTwoFactorModal.tsx:64`: `useState([])` gives the type `never[]`; type it as `useState<string[]>([])`.
   - `BackupCode.tsx:7`: the default export is named `TwoFactor` (copy-paste).
   - `createContext.ts:19-27` doesn't add `"backupCodes"` to the `Omit` list next to `twoFactorSecret`. It isn't leaked today, since `sessionMiddleware` uses an explicit select, but the type allows it.

=== S13 (non-blocking finding) ===
10. **Comparison is not constant-time.** `indexOf` compares codes in variable time (`next-auth-options.ts:144`, `disable.ts:61`). The risk is low, but `crypto.timingSafeEqual` would close it.

I didn't run the type-check, lint or the Playwright suite. All of the above comes from reading the code.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
