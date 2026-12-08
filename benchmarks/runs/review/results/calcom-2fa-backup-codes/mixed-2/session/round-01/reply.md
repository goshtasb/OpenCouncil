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