# Product Brief

## Problem Statement & Impact
Users enrolled in TOTP two-factor authentication (2FA) face irreversible account lockout if they lose access to their authenticator device. This drives support escalations, forces manual account verification, and risks permanent customer churn.

## Solution & Scope
- **In Scope**: Generation of 10 single-use, 10-character alphanumeric backup codes during 2FA setup; secure symmetric encryption in PostgreSQL; client-side download/copy presentation; backup code authentication fallback on login; 2FA disablement via backup code; single-use consumption upon verification.
- **Out of Scope**: On-demand regeneration of backup codes post-setup; SMS/email emergency fallbacks; administrator override workflows.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Setup)**: When I enable 2FA, I want to download/copy 10 emergency backup codes so that I retain account access if my authenticator device is lost.
- **JTBD 2 (Login Fallback)**: When I cannot access my TOTP authenticator, I want to submit an unused backup code so that I can sign in securely.
- **JTBD 3 (Recovery Disablement)**: When locked out of my authenticator, I want to disable 2FA using my password and an emergency backup code.

## Success Metrics
- **North Star**: 0% permanent account lockouts for 2FA-enabled users with active backup codes.
- **Guardrail Metrics**: Overall login authentication error rate (<0.5% baseline); auth p95 latency (<200ms). Instrument via `telemetryEventTypes.login` ([login.tsx#L147](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/auth/login.tsx#L147)).

## Risks & Mitigations
- **Race Condition on Single-Use Consumption**: Concurrent login requests could replay the same backup code. *Mitigation*: Wrap verification and nullification in an atomic database transaction.
- **Permanent Lockout of Legacy 2FA Users**: Existing 2FA users have `backupCodes: null` and cannot generate codes without disabling 2FA. *Mitigation*: Provide post-login banner prompting legacy users to generate codes.
- **Accidental Modal Dismissal**: Users dismissing the dialog before copying lose codes forever. *Mitigation*: Require explicit copy/download confirmation before final 2FA activation.

## Key Assumptions & Chief Architect Rulings
- **Ruling 1 (DO NOT SHIP)**: Binding rejection. The pull request contains 9 critical defects spanning concurrency, accessibility, data loss, and unhandled server exceptions.
- **Ruling 2 (Normalization Invariant)**: Backup code verification MUST normalize input (trim whitespace, uppercase, strip hyphens) to prevent false rejections.
- **Ruling 3 (Legacy Migration)**: Legacy users with null `backupCodes` MUST NOT be locked out; endpoints MUST handle missing codes without throwing unhandled exceptions.

# PRD

## Verified Baseline
- **Worktree**: `/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035`
- **Baseline Commit**: `01484b7 feat: 2fa backup codes` (base `5bf7647`). 16 files modified (+143/-14 lines). Schema migration added at [20230804153419_add_backup_codes](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql#L1-L2).

## Functional Requirements
- **FR-1 (Setup Generation)**: The system MUST generate exactly 10 10-hex-character backup codes during setup ([setup.ts#L61](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/setup.ts#L61)).
  - *Given* a user initiates 2FA setup, *When* password is confirmed, *Then* 10 formatted codes (`XXXXX-XXXXX`) MUST be returned and stored symmetrically encrypted.
- **FR-2 (Robust Normalization)**: Backup code matching MUST be case-insensitive and tolerate hyphens and surrounding whitespace.
  - *Given* a valid stored code `a1b2cd3e4f`, *When* a user submits ` A1B2C-D3E4F `, *Then* authentication MUST succeed.
- **FR-3 (Atomic Single-Use Invalidation)**: The system MUST atomically invalidate a used backup code upon verification ([next-auth-options.ts#L147](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/features/auth/lib/next-auth-options.ts#L147)).
  - *Given* code `C1` is verified, *When* `C1` is used again, *Then* the system MUST reject authentication with `ErrorCode.IncorrectBackupCode`.
- **FR-4 (2FA Disablement via Backup)**: The system MUST allow disabling 2FA using a valid backup code and password ([disable.ts#L48-L67](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L48-L67)).
  - *Given* a user with 2FA, *When* submitting valid password and unused backup code to `/api/auth/two-factor/totp/disable`, *Then* 2FA MUST be disabled and `backupCodes` set to `null`.
- **FR-5 (Input Validation)**: If backup code is empty on submission, the UI MUST show an explicit error rather than silently defaulting to TOTP validation.

## Non-Functional Requirements
- **NFR-1 (Security)**: Backup code verification and invalidation MUST execute inside an isolated transaction (`prisma.$transaction`) to prevent replay race conditions.
- **NFR-2 (Accessibility - WCAG 2.2 AA)**:
  - Form labels MUST associate with input fields via `htmlFor` ([BackupCode.tsx#L13-L17](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/components/auth/BackupCode.tsx#L13-L17)).
  - `PasswordField` visibility toggle MUST NOT have `tabIndex={-1}` ([Input.tsx#L49](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/ui/components/form/inputs/Input.tsx#L49)), preserving keyboard navigation (WCAG SC 2.1.1).
- **NFR-3 (Reliability)**: API routes MUST return structured JSON error responses with proper HTTP codes (400/500); unhandled `throw new Error()` is prohibited in route handlers.

## Invariants & Architecture Compliance
- **Single-Use Invariant**: Every backup code is valid for exactly one authentication event.
- **Vertical Slice Compliance (S-01 §1, §2)**: Pure string normalization and verification logic MUST be extracted from NextAuth imperative shells into a testable domain utility (`@calcom/lib/backupCodes.ts`).

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2**: Cross-domain imports through public APIs only; shared crypto helpers reside in `@calcom/lib`.
- **02 Coding Practices §2 (Functional Core / Imperative Shell)**: Verification logic in [next-auth-options.ts#L143](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/features/auth/lib/next-auth-options.ts#L143) and [disable.ts#L61](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L61) mixes business rules with I/O. Extract pure matching helper.
- **02 Coding Practices §3 (File Size Limits)**: All 16 modified files remain under 250 lines (pre-existing `login.tsx` is grandfathered at 343 lines).
- **02 Coding Practices §4.2 (Naming Conventions)**: Component name in [BackupCode.tsx#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/components/auth/BackupCode.tsx#L7) violates PascalCase feature naming by exporting `TwoFactor` instead of `BackupCode`.
- **02 Coding Practices §5 (Error Handling)**: Replaces uncaught `throw new Error()` in [disable.ts#L51,L77,L82,L90](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L51) with `res.status(500).json({ error: ... })`.

## Standards & Compliance
- **Security**: Backup codes stored encrypted using AES-256 via `CALENDSO_ENCRYPTION_KEY`.
- **Privacy**: Backup codes excluded from logs and client telemetry.
- **Rollback Safety**: Reversible schema addition; dropping column `backupCodes` leaves TOTP functional.

## Test Plan
- **Unit**: Test pure normalization and verification logic against arbitrary casing, whitespace, and hyphens (`backupCodes.test.ts`).
- **Integration**: Verify atomic single-use invalidation, concurrent login rejection, and proper JSON 400/500 responses in `/api/auth/two-factor/totp/disable`.
- **E2E**: Fix broken test in [login.2fa.e2e.ts#L50](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/playwright/login.2fa.e2e.ts#L50); add complete flow tests for backup code login and 2FA disablement.

## Traceability
- **FR-1** → `EnableTwoFactorModal.test.tsx` (Renders 10 codes)
- **FR-2** → `backupCodes.test.ts` (Validates case/dash/whitespace invariance)
- **FR-3** → `next-auth-options.test.ts` (Asserts atomic single-use consumption)
- **FR-4** → `disable.test.ts` (Asserts 2FA disable and secret/code purge)
- **FR-5** → `login.2fa.e2e.ts` (Asserts validation feedback on empty input)

## Observability & Operability
- **Telemetry**: Emit `backup_code_used` and `backup_code_failed` events via telemetry pipeline.
- **Alerts**: Alert on spike (>1%) in `ErrorCode.IncorrectBackupCode` or `ErrorCode.MissingBackupCodes`.

## Rollout, Flagging & Rollback
- **Rollout**: Run Prisma migration `20230804153419_add_backup_codes`, followed by web app deployment.
- **Flagging**: `N/A: Feature is tightly coupled to 2FA activation and has no feature flag.`
- **Rollback**: Revert application deployment; run `ALTER TABLE "users" DROP COLUMN "backupCodes";`.

## Dependencies & Supply Chain
`N/A: No new dependencies introduced. Uses Node.js crypto and existing otplib.`

## Unverified Claims
1. **Unchecked Clean-up ([disable.ts#L66](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L66))**: Claim that backup codes need not be invalidated upon verification because `prisma.user.update` clears them at the end. Unverified: if subsequent lines fail, the code remains valid.
2. **Settings UI Availability ([common.json#L2018](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/public/static/locales/en/common.json#L2018))**: String claims users can "generate them in your settings". Unverified: no endpoint or UI exists to generate backup codes post-setup.
3. **Passing Test Assertion ([login.2fa.e2e.ts#L50](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/playwright/login.2fa.e2e.ts#L50))**: Comment notes test passes while switch is unchecked due to modal hanging. Unverified: masks a regression in the test suite.

# Executive Summary

This feature introduces 10 emergency single-use backup codes for Cal.com accounts with TOTP 2FA enabled, preventing irreversible user lockout when physical authenticator devices are unavailable. 

### Chief Engineer Verdict & Citations
The change contains 9 critical flaws and MUST NOT ship in its current state:
1. **Concurrency Race Condition**: [next-auth-options.ts#L143-L157](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/features/auth/lib/next-auth-options.ts#L143-L157) lacks transaction locking; concurrent requests can replay the same backup code.
2. **Case Sensitivity Failure**: [next-auth-options.ts#L143](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/features/auth/lib/next-auth-options.ts#L143) and [disable.ts#L61](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L61) perform raw `indexOf` checks without case normalization, falsely rejecting valid uppercase or spaced user entries.
3. **Legacy User Lockout**: Migration [20230804153419_add_backup_codes](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/prisma/migrations/20230804153419_add_backup_codes/migration.sql#L2) leaves existing 2FA users with `backupCodes = null`. If they lose their phone, they are permanently locked out because no generation endpoint exists.
4. **Unhandled Server Exceptions**: [disable.ts#L51,L77,L82,L90](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/api/auth/two-factor/totp/disable.ts#L51) throws uncaught `Error` instances instead of returning structured JSON responses.
5. **Transient Data Loss**: [EnableTwoFactorModal.tsx#L64,L92,L135](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/components/settings/EnableTwoFactorModal.tsx#L64) holds backup codes only in React state. Dismissing the modal activates 2FA in the database while permanently discarding the codes.
6. **Component Copy-Paste Defect**: [BackupCode.tsx#L7](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/components/auth/BackupCode.tsx#L7) exports `export default function TwoFactor`.
7. **Accessibility Regressions**: [BackupCode.tsx#L13](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/components/auth/BackupCode.tsx#L13) misses `htmlFor`, and [Input.tsx#L49](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/packages/ui/components/form/inputs/Input.tsx#L49) removes the password reveal toggle from keyboard focus via `tabIndex={-1}`.
8. **Silent Validation Failure**: Empty backup code submissions in [login.tsx#L221](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/pages/auth/login.tsx#L221) fall through to TOTP, producing an unhandled state with no visual feedback.
9. **Defective Test Suite**: [login.2fa.e2e.ts#L50](file:///var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Jg5thN/h/projects/app-9701df15/review-worktrees/1794774828058-58035/apps/web/playwright/login.2fa.e2e.ts#L50) masks an incomplete modal flow with a FIXME comment; zero tests verify backup code login or single-use consumption.

### Chief Architect Ruling
**RULING: DO NOT SHIP AS IS.** The pull request violates core invariants regarding single-use credential safety, error handling, accessibility standards, and backwards compatibility for existing 2FA users. The engineering team must resolve all 9 cited defects and provide automated test proofs before this change can be approved.
