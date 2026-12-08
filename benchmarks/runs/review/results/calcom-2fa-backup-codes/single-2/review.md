=== S1 (blocking finding) ===
1. **`packages/features/auth/lib/next-auth-options.ts:121` and `:131`: a backup code alone logs you in, with no password.** The password check runs only when `totpCode` is empty (`if (user.password && !credentials.totpCode)`). The new branch at `:131` (`if (user.twoFactorEnabled && credentials.backupCode)`) takes over from the TOTP branch, so the TOTP is never checked. A request with `totpCode: "x"` and a valid `backupCode` therefore skips both the password and the TOTP. Someone holding the downloaded or copied codes file only needs the email address. The UI clears `totpCode` before sending, but nothing stops a hand-made request to the credentials endpoint.
   - The existing code already lets a valid TOTP stand in for the password. That is out of scope here, but this change adds a second way through, and that one doesn't even need the authenticator.
   - Fix: in the backup-code branch, always verify the password (except in the external `totpEmail` flow), or reject requests that send both `totpCode` and `backupCode`.

=== S2 (blocking finding) ===
2. **`packages/features/auth/lib/next-auth-options.ts:139-156`: a backup code can be used more than once.** The code reads the encrypted list, checks the code, then writes the list back with no transaction, lock, or compare-and-swap. Two requests sent at the same time with the same code both pass. That contradicts the `backup_code_instructions` text ("can be used exactly once"). The only limit is `checkRateLimitAndThrowError`. Fix: make the update conditional on the old `backupCodes` value (`updateMany where { id, backupCodes: <old ciphertext> }` and check the count), or use a transaction with a row lock.

=== S3 (blocking finding) ===
3. **`apps/web/components/settings/EnableTwoFactorModal.tsx:166`: closing the dialog on the backup-codes step leaves things broken.** On that step the Cancel button is hidden, so Close (`:261-271`) is the only exit that calls `resetState()` and `onEnable()`. But `onOpenChange` is still wired to the Dialog. The parent at `apps/web/pages/settings/security/two-factor-auth.tsx:64` just flips `open`.
   - Pressing Esc or clicking outside closes the modal without `onEnable()`. `viewer.me` isn't invalidated, so the switch keeps showing 2FA as off even though the server has enabled it.
   - `step` stays at `DisplayBackupCodes`, so reopening the modal shows the old codes with no password prompt.
   - Fix: block dismissal on this step, or run the same reset-and-`onEnable` logic in `onOpenChange`.

=== S4 (blocking finding) ===
4. **No tests for the security-critical paths.** `apps/web/playwright/login.2fa.e2e.ts:12` says so itself: `TODO: add more backup code tests, e.g. login + disabling 2fa with backup`. Nothing tests:
   - logging in with a backup code;
   - a used code being rejected the second time;
   - a wrong or missing code;
   - turning 2FA off with a backup code (`disable.ts:48-66`);
   - the password-bypass case in item 1.

   The new e2e steps only check the download filename (`:117 TODO: check file content`) and that a toast appears (`:122 TODO: check clipboard content`).

=== S5 (non-blocking finding) ===
1. **`apps/web/public/static/locales/en/common.json:2019`: the error message points to a feature that doesn't exist.** `missing_backup_codes` says "Please generate them in your settings", but there is no way to generate or regenerate codes. Users who turned on 2FA before this migration have `backupCodes = NULL` and can only get codes by turning 2FA off and on again.

=== S6 (non-blocking finding) ===
2. **`next-auth-options.ts:148`: used-up codes give the wrong error.** Used codes become `null`. Once all 10 are used, the array is all nulls and the user gets `IncorrectBackupCode` instead of `MissingBackupCodes`. A code-generation path that skips the used ones would fix this.

=== S7 (non-blocking finding) ===
3. **`next-auth-options.ts:144` and `apps/web/pages/api/auth/two-factor/totp/disable.ts:61`: matching is case-sensitive and input isn't type-checked.** Codes are lowercase hex (`setup.ts:61`), but the placeholder is `XXXXX-XXXXX` (`BackupCode.tsx:21`) and there is no `.toLowerCase()`, so a code typed in capitals is rejected. Also, a `backupCode` that isn't a string makes `.replaceAll` throw, which becomes a 500 or an unhandled error instead of a 400.

=== S8 (non-blocking finding) ===
4. **`apps/web/components/settings/EnableTwoFactorModal.tsx:176`: the show-password toggle does nothing.** Passing `type="password"` into `PasswordField` overrides the toggled `type`, because `{...props}` is spread after it at `packages/ui/components/form/inputs/Input.tsx:36-39`. Remove the prop.

=== S9 (non-blocking finding) ===
5. **`packages/ui/components/form/inputs/Input.tsx:49`: keyboard users can no longer reach the toggle.** `tabIndex={-1}` removes the show/hide-password button from the tab order for every `PasswordField` in the app. That is an accessibility regression and goes beyond what this feature needs.

=== S10 (non-blocking finding) ===
6. **`apps/web/components/auth/BackupCode.tsx:7`: wrong component name.** It is exported as `TwoFactor`, which is misleading in stack traces and devtools.

=== S11 (non-blocking finding) ===
7. **`EnableTwoFactorModal.tsx:283`: invalid nesting.** A `<Button>` inside an `<a download>` puts one interactive element inside another, which is invalid HTML.

=== S12 (non-blocking finding) ===
8. **`EnableTwoFactorModal.tsx:99`: small memory leak.** The blob URL is never revoked when the modal closes or unmounts.

=== S13 (non-blocking finding) ===
9. **`EnableTwoFactorModal.tsx:64`: loose typing.** `useState([])` gives the codes the type `never[]`. Use `useState<string[]>([])`.

=== S14 (non-blocking finding) ===
10. **`EnableTwoFactorModal.tsx:278-279`: the copy toast lies on failure.** `navigator.clipboard.writeText` isn't awaited, so the success toast shows even if the write fails.

=== S15 (non-blocking finding) ===
11. **`apps/web/components/security/` has a second, unchanged copy of the 2FA UI.** It holds `EnableTwoFactorModal.tsx`, `DisableTwoFactorModal.tsx` and `TwoFactorAuthAPI.ts`, and was not updated. `TwoFactorAuthSection` isn't imported anywhere I found, so this looks like dead code. It should either be updated or deleted.

=== S16 (non-blocking finding) ===
12. **`packages/trpc/server/createContext.ts:18-27`: the new column isn't excluded from the context user type.** `twoFactorSecret` is excluded there, but `backupCodes` was not added. That makes the encrypted codes part of the context type, and I did not check whether any code path fills it in.

=== S17 (non-blocking finding) ===
13. **`packages/trpc/server/routers/loggedInViewer/deleteMe.handler.ts:49-59`: inconsistent fallback.** Deleting an account still needs TOTP and has no backup-code option. A user who lost their authenticator can turn off 2FA but can't delete their account.

=== S18 (non-blocking finding) ===
14. **`apps/web/playwright/login.2fa.e2e.ts:50`: the existing switch check always passes.** As the FIXME says, `expect(locator.isChecked()).toBeTruthy()` tests a Promise, which is always truthy. It should be `await expect(locator).toBeChecked()`.
