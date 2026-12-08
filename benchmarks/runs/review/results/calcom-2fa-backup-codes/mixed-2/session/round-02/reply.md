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