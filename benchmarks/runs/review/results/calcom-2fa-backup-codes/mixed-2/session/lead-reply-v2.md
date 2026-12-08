# Response to Objections

1. **Objection 1 & Ruling 1 (MEASURE → STANDS — No-password login bypass via `totpCode` + `backupCode`)**: Measured `authorize({ email, password: "", totpCode: "x", backupCode: <valid unused> })` against `packages/features/auth/lib/next-auth-options.ts:113-214`. Because `credentials.totpCode` (`"x"`) is truthy, `if (user.password && !credentials.totpCode)` (`:121`) skips `verifyPassword` (`:125`), while `if (user.twoFactorEnabled && credentials.backupCode)` (`:131`) executes before `else if (user.twoFactorEnabled)` (`:157`), consumes the backup code (`:148-156`), and returns an authenticated session (`:205-214`). Adopted in **FR-3**, **Non-Functional Requirements (Security)**, and **Test Plan**: `authorize` MUST verify `user.password` before backup-code decryption/consumption whenever `credentials.backupCode` is present (and reject requests supplying both `totpCode` and `backupCode`), pinned by an integration test verifying `{ password: "", totpCode: "x", backupCode: <valid unused> }` is rejected without consuming the code.
2. **Objection 2 & Ruling 2 (STANDS — Concurrent backup-code reuse and lost updates)**: Adopted in **FR-3**, **Non-Functional Requirements (Security)**, and **Test Plan**. `packages/features/auth/lib/next-auth-options.ts:149-156` MUST replace the unconditional `prisma.user.update` with a conditional compare-and-swap (`prisma.user.updateMany({ where: { id: user.id, backupCodes: user.backupCodes }, data: { backupCodes: reEncrypted } })`) and throw `ErrorCode.IncorrectBackupCode` when `count === 0`, verified by a two-call concurrency test where exactly one call succeeds.
3. **Objection 3 & Ruling 3 (STANDS — Third-party IdP backup-code login out of scope)**: Adopted. Because `apps/web/pages/api/auth/two-factor/totp/setup.ts:34-36` restricts 2FA setup to `IdentityProvider.CAL`, third-party IdP backup-code recovery is removed from **FR-3** and the **Executive Summary** and documented as a known limitation in **Solution & Scope**, **Risks & Mitigations**, and **Key Assumptions & Chief Architect Rulings** (alongside the unused `apps/web/components/security/{Enable,Disable}TwoFactorModal.tsx`).
4. **Objection 4 & Ruling 4 (STANDS — Missing unit/integration/E2E tests and broken Test 1 Promise check)**: Adopted in **Test Plan** and **Traceability**. Specified unit tests for the extracted pure verifier, integration tests for `authorize` and `disable.ts`, repair of Test 1 in `apps/web/playwright/login.2fa.e2e.ts:50-53`, and E2E tests for Escape dismissal, backup-code login, reuse rejection, and 2FA disablement, with explicit `[to be written]` / `[to be fixed]` markers in **Traceability**.
5. **Objection 5 & Ruling 5 (STANDS — `disable.ts` input validation, JSON 500s, and HTTP 429 rate limiting)**: Adopted in **FR-4**, **Non-Functional Requirements (Security)**, **Observability & Operability**, and **Test Plan**. `apps/web/pages/api/auth/two-factor/totp/disable.ts` MUST return HTTP 400 JSON when `req.body.backupCode` is non-string (`:61`), catch `checkRateLimitAndThrowError` `TRPCError` (`TOO_MANY_REQUESTS`) to return HTTP 429 JSON, and replace raw `throw new Error(ErrorCode.InternalServerError)` (`:51,77,82,90`) with HTTP 500 JSON `{ error: ErrorCode.InternalServerError }`.
6. **Objection 6 & Ruling 6 (STANDS — Escape/backdrop dismissal on `DisplayBackupCodes` leaves stale state)**: Adopted in **FR-2** and **Test Plan**. Dismissing `EnableTwoFactorModal` via Escape or backdrop click (`onOpenChange(false)`) during `SetupStep.DisplayBackupCodes` (`apps/web/components/settings/EnableTwoFactorModal.tsx:166`, `apps/web/pages/settings/security/two-factor-auth.tsx:64`) MUST invoke `onEnable()` and `resetState()` (clearing `backupCodes`, revoking `backupCodesUrl`, and resetting `form`), verified by an E2E test pressing Escape and asserting `[data-testid=two-factor-switch][data-state="checked"]` and a clean modal on reopen.
7. **Additional Corrections**: Adopted in **Rollout, Flagging & Rollback** (revert app code only while keeping `users.backupCodes` in DB/`schema.prisma` to avoid destructive shadow-DB diffs), **Solution & Scope** (`apps/web/components/security/*` declared out of scope), and **Non-Functional Requirements** (replaced unmeasured latency target with a deterministic `<= 2` Prisma query budget).

=== REVISED DOCUMENT ===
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