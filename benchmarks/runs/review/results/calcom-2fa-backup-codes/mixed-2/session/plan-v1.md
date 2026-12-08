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
