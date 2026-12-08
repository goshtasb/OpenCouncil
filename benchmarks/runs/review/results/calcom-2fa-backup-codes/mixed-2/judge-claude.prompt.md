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
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 6

=== S3 (Chief Engineer round-01, objection) ===
1. **A backup code alone can log a user in, with no password (security defect; the draft misses it).**
   - **Where:** `packages/features/auth/lib/next-auth-options.ts:121` runs `if (user.password && !credentials.totpCode)`. So the password is checked only when `totpCode` is empty.
   - **What the diff changes:** the new branch at `:131` (`user.twoFactorEnabled && credentials.backupCode`) runs before the TOTP branch and wins whenever `backupCode` is set.
   - **Attack:** POST to the credentials callback with `email`, any non-empty `totpCode` (e.g. `"x"`), a valid `backupCode`, and no password. The password check at `:121` is skipped. The TOTP check is skipped because we are in the backup-code branch. Login succeeds on the backup code alone.
   - **Is it new?** The password skip at `:121` already exists in the base (`git show 16f3134:…:118`). But before this change, skipping it still required a valid TOTP. This diff adds a new way past the password.
   - **The UI clearing `totpCode` does not protect us.** `login.tsx` "Lost access" does call `methods.setValue("totpCode","")`, but an attacker can send the request directly.
   - **Required change:** treat `backupCode` the same as `totpCode` when deciding whether to check the password. Either check the password whenever `credentials.backupCode` is set, or reject requests that send both `totpCode` and `backupCode`.
   - **Required test:** a failing-first unit or integration test of `authorize`: `{totpCode:"x", backupCode:<valid>, password:""}` must be rejected.
   - The PRD should add this as an FR and as a Test Plan row.

=== S4 (Chief Engineer round-01, objection) ===
2. **The same backup code can be used twice by two logins sent at once, and saves can overwrite each other.**
   - **Where:** `next-auth-options.ts:139-156` reads, decrypts and searches the codes, then writes them back with an unconditional `prisma.user.update`. Nothing stops two requests overlapping.
   - **Effect:** two concurrent logins with the same code both find it (index ≠ −1) and both succeed. Two concurrent logins with different codes each write their own copy, so the last write wins and the first code comes back to life.
   - **Why it matters:** FR-3 and the NFR "single-use on login" cannot hold as written.
   - **Required change:** make the update conditional on the old value, e.g. `updateMany({ where: { id, backupCodes: <ciphertext read> }, data })` and fail if `count === 0`, or use a transaction with row locking.
   - **Required test:** a concurrency test that fires two `authorize` calls with the same code and expects exactly one success.

=== S5 (Chief Engineer round-01, objection) ===
3. **The third-party IdP backup-code scope in the draft (FR-3, Risks, Exec Summary #2) is not in the diff and the system cannot support it.**
   - `apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` returns `ThirdPartyIdentityProviderEnabled` for every non-`CAL` user. So a third-party IdP user can never get backup codes generated. Making the login path accept them would only ever hit `MissingBackupCodes`.
   - The `totpEmail` flow at `next-auth-options.ts:113-117` uses "`totpCode` is present" to mean "password not required". Extending it to `backupCode` without fixing objection 1 would widen the bypass.
   - **Required change:** take third-party IdP backup-code login out of FR-3 and the Executive Summary. Record it as a known limitation, not a defect to fix in this PR.

=== S6 (Chief Engineer round-01, objection) ===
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

=== S7 (Chief Engineer round-01, objection) ===
5. **`disable.ts` does not validate the backup-code input and lets exceptions escape as unhandled throws.**
   - `apps/web/pages/api/auth/two-factor/totp/disable.ts:61` calls `req.body.backupCode.replaceAll(...)` without checking the type. A JSON body such as `{"backupCode":1}` or `{"backupCode":["a"]}` throws a `TypeError`, which becomes an unhandled 500.
   - The new branch at `:51` also uses `throw new Error(...)` instead of `res.status(500).json(...)`. The existing TOTP branch at `:77,:82,:90` does the same; the draft's line citations for this are correct.
   - `next-auth-options.ts:144` has the same unguarded `replaceAll`. In practice NextAuth delivers strings there, so it is lower risk, but the shared helper should still validate.
   - **Required change:** FR-4 must say: reject a non-string `backupCode` with a 400, and return JSON 500s. A test must pin this.
   - On rate limiting `disable.ts` (draft NFR): I agree it should be added. Note that `checkRateLimitAndThrowError` (`packages/lib/checkRateLimitAndThrowError.ts:15`) throws a `TRPCError`. That is not handled in a plain Next API route, so the PRD must say how it maps to a 429 response.

=== S8 (Chief Engineer round-01, objection) ===
6. **Closing the Enable modal with Escape or a backdrop click after enabling leaves stale state.**
   - `apps/web/pages/settings/security/two-factor-auth.tsx:64` wires `onOpenChange` to just toggle the modal. It never calls `onEnable`, so `utils.viewer.me.invalidate()` (`:67`) is skipped.
   - The server has already set `twoFactorEnabled=true`, but the switch stays unchecked. The modal component stays mounted at `SetupStep.DisplayBackupCodes`, because `resetState` (`EnableTwoFactorModal.tsx:71-75`) only runs from the buttons. Reopening the modal shows the old codes.
   - The draft's FR-2 already requires reset on `onOpenChange`; I confirm the defect. FR-2 also needs a testable check: after Escape on the backup-codes step, the switch shows `data-state="checked"`.

**Corrections to the draft (no objection count):**

=== S9 (Chief Engineer round-02, text before the objections) ===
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

=== S10 (Chief Engineer round-02, objection) ===
1. **The Test Plan has no toolchain gates, and I could not run them.**
   - *Evidence:* The checkout has no `node_modules` (`ls node_modules` → "No such file or directory"), so I ran none of `yarn type-check:ci` (`package.json:71`), `yarn lint` (`package.json:53`), vitest, or Prisma. The Test Plan and Traceability sections list only unit, integration and E2E tests. Nothing in them checks that the code type-checks, lints, or that `schema.prisma:205` matches `migration.sql:2`.
   - *Why it matters:* The change adds a column, changes a function signature used by its caller (`TwoFactorAuthAPI.disable` gains a third parameter), and adds `useState([])`, which strict mode infers as `never[]` (`EnableTwoFactorModal.tsx`). None of that has been compiled.
   - *Change needed:* Add a Test Plan step 0, and a Traceability row covering all FRs, that requires these to pass:
     - `yarn type-check:ci`
     - `yarn lint`
     - `yarn prisma migrate diff --from-migrations packages/prisma/migrations --to-schema-datamodel packages/prisma/schema.prisma --exit-code` (or the repo's equivalent drift check), run against a shadow database
     - the full vitest suite

=== S11 (Chief Engineer round-02, notes) ===
Notes (not objections):
- FR-3(a) says "reject … or verify". Either choice closes the bypass, but "verify password whenever `backupCode` is present" is the clearer contract.
- The copy fix for `common.json:2019` appears only under Risks. It would be easier to track if it had an FR line and a check.
- No unit test is planned for the setup path in FR-1, and `setup.ts` has no existing test.

=== S12 (Chief Architect tiebreak-01) ===
The security objections turn on code outside the diff. I will read the authorize path, disable handler, and modal wiring before ruling.RULING 1: MEASURE — Outcome-Wrapped Guards: the no-password claim hinges on the password predicate outside this diff (Chief Engineer cites `packages/features/auth/lib/next-auth-options.ts:121`, `user.password && !credentials.totpCode`). `authorize({password:"", totpCode:"x", backupCode:<valid unused>})` decides it: a session means STANDS and password verification MUST precede consumption; rejection with the code still usable withdraws the bypass; rejection with the code already spent STANDS only for the consume-on-failure defect.
RULING 2: STANDS — Root-Cause Closures: the login path reads `backupCodes`, then `prisma.user.update` writes the array with no condition on the ciphertext it read, so two overlapping calls can both accept one code or restore a code the other consumed. The write MUST match the ciphertext just read (conditional update or a locked transaction), a failed compare-and-swap MUST leave the caller unauthenticated, and a two-call test MUST record exactly one success.
RULING 3: STANDS — ISO/IEC/IEEE 29148 and Outcome-Wrapped Guards: this diff issues backup codes only on the CAL setup path that FR-1 already scopes, so third-party IdP backup login is unsatisfiable here and MUST leave FR-3 and the executive summary as a known limitation. Binding `backupCode` to the `totpEmail` password-skip would widen the path ruling 1 tests.
RULING 4: STANDS — S-02 Coding Practices §6 and §2: `expect(page.locator(...).isChecked()).toBeTruthy()` passes for any Promise, and Test 1 never clicks `backup-codes-close`, so `onEnable` never runs. A shared pure verifier MUST be unit-tested (hyphen strip, match, consume, reuse, null entries, non-string input), `disable.ts` MUST have integration coverage, Test 1 MUST assert `[data-state="checked"]` after close, and E2E MUST cover backup login, reuse rejection, and disable, with the traceability rows naming those tests.
RULING 5: STANDS — S-02 Coding Practices §5: `disable.ts` invokes `replaceAll` on every truthy `backupCode` and `throw new Error` when `CALENDSO_ENCRYPTION_KEY` is missing, so both cases leave the route as an unhandled 500. A non-string `backupCode` MUST return HTTP 400 JSON, a missing key MUST return HTTP 500 JSON `{error: InternalServerError}`, an exceeded limit MUST return HTTP 429 JSON from this route through a caught error, and a test MUST pin the 400.
RULING 6: STANDS — Verifiable Telemetry: `EnableTwoFactorModal` passes `onOpenChange` through and calls `onEnable` plus `resetState` only from buttons, so Escape or a backdrop click after enable leaves the server `twoFactorEnabled` and the switch out of agreement. FR-2 MUST require an E2E check that Escape on the backup-codes step shows `[data-testid=two-factor-switch][data-state="checked"]` and that opening the dialog again starts at password confirmation with the prior codes cleared.
SUMMARY: This change stays unshipped until ruling 1's authorize test is settled, backup-code consumption is a single atomic success, disable returns JSON errors, the enable dialog's dismiss path refreshes 2FA state, third-party IdP recovery stays a documented limitation, and the backup-code tests assert the real outcomes.

=== S13 (Lead PM final draft (plan-v2.md)) ===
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

=== S14 (council review summary, finding credited to Chief Engineer) ===
1. **A backup code alone can log a user in, with no password (security defect; the draft misses it).** (`packages/features/auth/lib/next-auth-options.ts:121`)  
   **Where:** `packages/features/auth/lib/next-auth-options.ts:121` runs `if (user.password && !credentials.totpCode)`. So the password is checked only when `totpCode` is empty.
   _Chief Engineer, round 1_

=== S15 (council review summary, finding credited to Chief Engineer) ===
2. **The same backup code can be used twice by two logins sent at once, and saves can overwrite each other.** (`next-auth-options.ts:139-156`)  
   **Where:** `next-auth-options.ts:139-156` reads, decrypts and searches the codes, then writes them back with an unconditional `prisma.user.update`. Nothing stops two requests overlapping.
   _Chief Engineer, round 1_

=== S16 (council review summary, finding credited to Chief Engineer) ===
3. **The third-party IdP backup-code scope in the draft (FR-3, Risks, Exec Summary #2) is not in the diff and the system cannot support it.** (`apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36`)  
   `apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` returns `ThirdPartyIdentityProviderEnabled` for every non-`CAL` user. So a third-party IdP user can never get backup codes generated. Making the login path accept them would only ever hit `MissingBackupCodes`.
   _Chief Engineer, round 1_

=== S17 (council review summary, finding credited to Chief Engineer) ===
4. **`disable.ts` does not validate the backup-code input and lets exceptions escape as unhandled throws.** (`apps/web/pages/api/auth/two-factor/totp/disable.ts:61`)  
   `apps/web/pages/api/auth/two-factor/totp/disable.ts:61` calls `req.body.backupCode.replaceAll(...)` without checking the type. A JSON body such as `{"backupCode":1}` or `{"backupCode":["a"]}` throws a `TypeError`, which becomes an unhandled 500.
   _Chief Engineer, round 1_

=== S18 (council review summary, finding credited to Chief Engineer) ===
5. **Closing the Enable modal with Escape or a backdrop click after enabling leaves stale state.** (`apps/web/pages/settings/security/two-factor-auth.tsx:64`)  
   `apps/web/pages/settings/security/two-factor-auth.tsx:64` wires `onOpenChange` to just toggle the modal. It never calls `onEnable`, so `utils.viewer.me.invalidate()` (`:67`) is skipped.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
