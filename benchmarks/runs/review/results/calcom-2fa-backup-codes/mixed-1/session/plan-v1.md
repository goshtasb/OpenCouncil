# Product Brief

## Executive Summary
This feature introduces single-use recovery backup codes for Two-Factor Authentication (TOTP), preventing permanent user lockout when authenticator devices are lost. During TOTP activation, ten 10-character hexadecimal backup codes are generated, encrypted, and presented for download and clipboard copy. Users can redeem a backup code at login or to disable 2FA from account settings.

## Problem Statement & Impact
Users enabling TOTP 2FA face unrecoverable account lockouts if their authenticator app is lost, desynchronized, or destroyed. Currently, resolving lost 2FA requires manual database intervention by support engineers, creating high operational overhead, compliance risk, and user churn.

## Solution & Scope
- **In Scope**:
  - Generation of 10 single-use hexadecimal recovery codes on TOTP setup (`apps/web/pages/api/auth/two-factor/totp/setup.ts`).
  - Secure symmetric encryption and persistence in Postgres `users.backupCodes` (`packages/prisma/schema.prisma`).
  - Presentation, copy, and download (.txt) in the enablement modal (`apps/web/components/settings/EnableTwoFactorModal.tsx`).
  - Login authentication fallback via backup code (`apps/web/pages/auth/login.tsx`, `packages/features/auth/lib/next-auth-options.ts`).
  - 2FA deactivation using a backup code (`apps/web/components/settings/DisableTwoFactorModal.tsx`, `apps/web/pages/api/auth/two-factor/totp/disable.ts`).
- **Explicitly Out of Scope**:
  - Regeneration of backup codes for existing 2FA users without re-enabling 2FA.
  - Viewing remaining unused backup code counts in settings.
  - Multi-channel delivery (SMS, email fallbacks).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When I lose access to my TOTP authenticator device, I want to use a stored recovery code so that I can securely log in and manage my account without contacting customer support.
- **Journey 1 (Setup)**: User enables 2FA -> scans QR -> enters TOTP code -> receives 10 formatted backup codes -> downloads/copies codes -> completes setup.
- **Journey 2 (Recovery Login)**: User inputs email/password -> prompted for 2FA -> clicks "Lost access" -> enters backup code -> code is validated and consumed -> user logs in.
- **Journey 3 (Disable via Recovery)**: User opens Security settings -> clicks disable -> clicks "Lost access" -> enters password and backup code -> 2FA is disabled and secrets cleared.

## Success Metrics
- **North Star Metric**: 0% permanent account lockouts attributable to lost TOTP devices.
- **Guardrail Metrics**:
  - Login failure rate: <0.1% baseline regression.
  - Authentication latency: p95 <150ms, p99 <300ms.
- **Instrumentation**: Measured via NextAuth event telemetry (`@calcom/lib/telemetry`) and Next.js error metrics.

## Risks & Mitigations
- **Reversible Encryption vs Salted Hash Risk**: Backup codes are stored using reversible symmetric AES-256 (`symmetricEncrypt`) rather than salted hashes. Compromise of `CALENDSO_ENCRYPTION_KEY` and DB exposes all codes. *Mitigation*: Architecturally migrate to one-way salted hashes (e.g. bcrypt/Argon2) since codes are never re-displayed after setup.
- **Existing User Lockout Risk**: Existing 2FA users have `backupCodes: null`. If they lose their device, they cannot use recovery codes or generate them in settings. *Mitigation*: Prompt existing 2FA users on next login to generate backup codes.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: 10 codes with 40-bit entropy (5 bytes hex) provide adequate security within existing rate limits.
- **Architect Ruling**: **DO NOT SHIP**. The implementation contains 7 blocking defects (UI permanent freeze on error, unhandled crashes on non-string input, accessibility failures, and zero test coverage for code consumption).

---

# PRD

## Verified Baseline
- **Repository Commit**: `01484b7aac79e276f28455e5120bb407918bb235` (branch `pr`), base `5bf7647` (`main`).
- **Files Touched**: 16 files across `apps/web`, `packages/features/auth`, `packages/prisma`, and `packages/ui`.
- **Dependencies**: NextAuth v4, Prisma ORM, React Hook Form v7, `@calcom/ui`.

## Functional Requirements
- **FR-1 (Setup Generation)**: Upon initial TOTP setup, the system MUST generate 10 unique 10-character hexadecimal codes and persist them encrypted in `users.backupCodes`.
  - *Given* an authenticated user confirming their password, *When* `POST /api/auth/two-factor/totp/setup` executes, *Then* 10 backup codes are generated, encrypted, stored, and returned in the JSON response.
- **FR-2 (Download & Copy)**: The UI MUST allow users to copy all 10 formatted codes (`XXXXX-XXXXX`) to the clipboard and download them as `cal-backup-codes.txt`.
  - *Given* valid TOTP verification, *When* `SetupStep.DisplayBackupCodes` renders, *Then* copy and download actions format codes with a hyphen and trigger user notifications.
- **FR-3 (Single-Use Authentication)**: The authentication provider MUST allow login using a valid backup code and immediately invalidate the consumed code.
  - *Given* a user with 2FA enabled, *When* `credentials.backupCode` matches an unconsumed code, *Then* authentication MUST succeed and that code MUST be replaced with `null` in storage.
- **FR-4 (Replay Prevention)**: Submitting a previously consumed backup code MUST be rejected.
  - *Given* a backup code slot marked `null`, *When* that same code is submitted, *Then* NextAuth MUST throw `ErrorCode.IncorrectBackupCode`.
- **FR-5 (Disable 2FA via Recovery)**: Users MUST be permitted to disable 2FA using a valid backup code.
  - *Given* an authenticated session and valid password, *When* a valid backup code is submitted to `/api/auth/two-factor/totp/disable`, *Then* `twoFactorEnabled` MUST be set to `false` and `backupCodes` MUST be set to `null`.

## Non-Functional Requirements
- **NFR-1 (Performance)**: Backup code verification and persistence MUST complete within 25ms (p95); auth latency impact MUST NOT exceed 50ms.
- **NFR-2 (Security)**: Code validation MUST be case-insensitive, strip whitespace and hyphens, and enforce rate limits (<5 attempts per 15 minutes per IP/user).
- **NFR-3 (Accessibility - WCAG 2.2 AA)**: Inputs MUST provide programmatic labels (`htmlFor`). Interactive `<button>` elements MUST NOT be nested inside `<a>` anchors.
- **NFR-4 (Internationalization)**: Fallback English strings MUST be available; new translation keys MUST be added to all supported locales via Crowdin.
- **NFR-5 (Cost)**: N/A: No new infrastructure services or variable runtime charges required.

## Invariants & Architecture Compliance
- **Module Boundaries (S-01 §2)**: `BackupCode.tsx` is located in `apps/web/components/auth/` but imported across domain boundaries in `settings/` without public API barrel export (`index.ts`).
- **Functional Core / Imperative Shell (S-02 §2)**: Inline decryption, parsing, array index finding, nulling, and re-encryption inside `packages/features/auth/lib/next-auth-options.ts` mixes business logic into the outer I/O shell.
- **Chief Engineer Objections**:
  1. `apps/web/components/settings/DisableTwoFactorModal.tsx:54-85`: Missing `finally { setIsDisabling(false); }`. On any API error (e.g., incorrect code), `isDisabling` remains `true`, permanently freezing the submit button in a loading/disabled state.
  2. `apps/web/components/auth/BackupCode.tsx:7`: Component function is misnamed `export default function TwoFactor` instead of `BackupCode`, violating S-02 §4.
  3. `apps/web/components/auth/BackupCode.tsx:13-26`: `<Label>` has no `htmlFor="backup-code"` and `<TextField>` has `label=""`, violating WCAG 1.3.1 and 4.1.2.
  4. `apps/web/components/settings/EnableTwoFactorModal.tsx:283-285`: `<a download><Button></a>` nests an interactive `<button>` inside an `<a>` tag, violating HTML5 specs and WCAG 4.1.2.
  5. `apps/web/pages/api/auth/two-factor/totp/disable.ts:61` & `packages/features/auth/lib/next-auth-options.ts:144`: Case-sensitive `indexOf()` rejects valid uppercase entries despite `placeholder="XXXXX-XXXXX"`. Furthermore, calling `.replaceAll()` on non-string inputs causes unhandled `TypeError` crashes.
  6. `apps/web/pages/api/auth/two-factor/totp/disable.ts:51,77,82,90`: Unhandled `throw new Error()` in Next API routes crashes the request without structured JSON error responses.
  7. `packages/features/auth/lib/next-auth-options.ts:148-156`: Non-atomic read-modify-write permits race conditions where concurrent requests with the same backup code can both succeed.

## Engineering Standards Compliance
- **00 Manifest**: Governed by S-00, S-01, S-02, and S-03.
- **01 Architecture §2**: Feature boundary violations in cross-feature component imports.
- **02 Coding Practices §1 & §2**: Lack of single responsibility and pure functional core for backup code manipulation.
- **02 Coding Practices §3**: `packages/features/auth/lib/next-auth-options.ts` is 752 lines (God file >250 lines); new logic sprawls without justification.
- **02 Coding Practices §4**: Component naming mismatch in `BackupCode.tsx`.
- **03 Documentation §1**: No architecture decision record (ADR) documented for recovery code security model.

## Standards & Compliance
- **OWASP ASVS V2.8.5**: Storing recovery codes with reversible symmetric encryption fails credential storage requirements. Must use salted one-way hashes.
- **Rate Limiting**: `/api/auth/two-factor/totp/disable.ts` lacks brute-force rate limiting.

## Test Plan
- **Level**: Unit tests for functional core; Playwright E2E for user journeys.
- **Automated Regression Suite**:
  - `apps/web/playwright/login.2fa.e2e.ts`: Currently has `TODO` comments at lines 11, 117, and 122. ZERO tests exist for backup code login or disablement.
- **Required New Tests (Release Blockers)**:
  - Unit test verifying case-insensitivity, whitespace trimming, and hyphen stripping.
  - Integration test verifying single-use invalidation (`backupCodes[index] = null`).
  - Integration test preventing concurrent replay of the same code.
  - E2E test executing successful login and disablement via backup code.

## Traceability
- FR-1 (Generation) -> `apps/web/pages/api/auth/two-factor/totp/setup.ts:61` (Untested)
- FR-2 (Download/Copy) -> `apps/web/playwright/login.2fa.e2e.ts:114-125` (Verified)
- FR-3 (Single-Use Login) -> `packages/features/auth/lib/next-auth-options.ts:131-156` (Untested)
- FR-4 (Replay Rejection) -> `packages/features/auth/lib/next-auth-options.ts:145` (Untested)
- FR-5 (Disable 2FA) -> `apps/web/pages/api/auth/two-factor/totp/disable.ts:48-67` (Untested)

## Observability & Operability
- **Telemetry**: Add `telemetryEventTypes.2fa_backup_code_used` and `telemetryEventTypes.2fa_backup_code_failed`.
- **SLIs/SLOs**: Backup code validation success rate ≥99.9%. Latency p95 <25ms.
- **Alerting**: Alert on >5 consecutive `ErrorCode.IncorrectBackupCode` events for a single account (brute-force detection).
- **Runbook**: If a user consumes all 10 codes, manual identity verification runbook required to reset 2FA.

## Rollout, Flagging & Rollback
- **Migration Safety**: `packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql` adds nullable column `backupCodes TEXT`. Safe for zero-downtime deployment.
- **Feature Flagging**: N/A: No feature flag wrapping the implementation.
- **Rollback Plan**: Revert PR commit; `backupCodes` column remains in database without adverse impact.

## Dependencies & Supply Chain
- N/A: No external npm packages added. Relies on existing `crypto` and `@calcom/lib/crypto`.

## Unverified Claims
1. *Claim*: "we delete all stored backup codes at the end, no need to do this here" (`disable.ts:66`). *Verification*: Verified at line 107, but lacks atomic transaction guarding against mid-execution failure.
2. *Claim*: "cannot proceed with backup code login" (`disable.ts:50`). *Verification*: Copy-paste logging defect inside 2FA disablement route.

---

# Executive Summary

- **Council Verdict: DO NOT SHIP (REJECTED)**.
- **Lead PM Verdict**: The change addresses an essential user need (recovery from lost 2FA devices), but ships with critical UX flaws: the disable modal permanently locks on any error, and existing 2FA users have no mechanism to generate recovery codes.
- **Chief Engineer Verdict**: 7 blocking code defects identified with exact file:line citations:
  1. Permanent UI freeze on error in `DisableTwoFactorModal.tsx:54` (missing `finally`).
  2. Component naming violation in `BackupCode.tsx:7` (`TwoFactor` instead of `BackupCode`).
  3. Accessibility violations in `BackupCode.tsx:13` (unlabeled input) and `EnableTwoFactorModal.tsx:283` (nested `<button>` in `<a>`).
  4. Case-sensitivity mismatch and `TypeError` crash on non-string inputs in `disable.ts:61` and `next-auth-options.ts:144`.
  5. API route crash via unhandled throws in `disable.ts:51`.
  6. Replay race conditions due to non-atomic read-modify-write in `next-auth-options.ts:148`.
  7. 0% automated test coverage for login and disablement flows (`login.2fa.e2e.ts:11`).
- **Chief Architect Ruling**: The PR must not be merged in its current form. The author must address all 7 engineering objections, extract backup code logic into a pure functional service (S-02 §2), and deliver passing automated E2E tests before reconsideration.
