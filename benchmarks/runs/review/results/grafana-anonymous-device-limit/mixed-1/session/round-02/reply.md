VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

All ten objections from round 1 are adopted in draft v2. I checked them against commit `0e8f42c6` and they hold. The draft still has these defects:

1. **FR-06 points at code that never writes a response, and leaves page loads undefined.**
   - **Evidence:** `ContextHandler` writes no status code. On an auth error it only stores the error in `reqContext.LookupTokenErr` (`pkg/services/contexthandler/contexthandler.go:116-124`). The status is decided later in `pkg/middleware/auth.go`:
     - `Auth` calls `notAuthorized` (`auth.go:131-139`).
     - For API requests that returns 401 JSON (`auth.go:37-38`). For other requests it redirects to `/login` (`auth.go:50`).
     - Routes without `ReqSignedIn` never fail. They carry on as an unauthenticated request, so a rejected device gets neither 429 nor 401 there.
   - **Change required:**
     - Retarget FR-06 and the traceability row to `pkg/middleware/auth.go`. In `notAuthorized`, check `errors.Is(c.LookupTokenErr, anonstore.ErrDeviceLimitReached)`, or `errors.As` on the errutil type. The authn service wraps client errors with `errors.Join` (`pkg/services/authn/authnimpl/service.go:207`), so a plain equality check will not match.
     - State what a non-API page load gets. R2 says "MUST map to HTTP 429" with no exception, so it is 429, not a `/login` redirect.
     - Rename the test to something like `TestMiddleware_Auth_AnonDeviceLimit`. It must cover the API case and the page case, and show that a non-quota failure still returns 401 or the redirect.

2. **The configured limit is sent to every unauthenticated client, against R2's rule to omit it.**
   - **Evidence:** The diff adds `AnonymousDeviceLimit` to the frontend settings (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`). Those settings reach clients in three ways:
     - the HTML boot data (`pkg/api/index.go:29`)
     - the login page, which has no auth at all (`pkg/api/login.go:101`, route `api.go:76`)
     - `GET /api/frontend/settings/` (`api.go:417`)
   - So a device that has just been refused with 429 can still read the exact limit from `/login`. R2's least-privilege reasoning is defeated.
   - Nothing reads the field. `grep -rln anonymousDeviceLimit public packages` finds only the two type declarations. The draft's "Unverified Claim 1" (front-end use "handled outside repository") cannot be verified from this repository.
   - **Change required:** remove the field from the DTO, `frontendsettings.go`, and both `config.ts` files. If it must stay, add a requirement and test that it is withheld from anonymous and unauthenticated requests. Delete Claim 1.

3. **FR-02 and the test plan leave out binding parts of R3.**
   - **Missing from FR-02:**
     - Capture one UTC "now" and use it for both the in-transaction count and the expiry window.
     - MySQL: `GET_LOCK('anon-device-limit', 1)`, with `RELEASE_LOCK` on every return path.
     - Postgres: `SET lock_timeout = '1s'`.
     - SQLite: `PRAGMA busy_timeout = 1000`.
     - A lock or transaction failure must return an error and insert no row.
     - `device_limit == 0` must stay the unlocked upsert.
   - **Missing from the test plan:** R3 case (b). With one in-window row already stored, start 10 new IDs and 1 refresh of the stored ID behind a barrier. Expect 10 `ErrDeviceLimitReached`, the refresh returns `nil`, and the count stays 1.
   - **Change required:** add those clauses to FR-02, and add case (b) to `TestIntegrationDeviceLimitHardCapUnderConcurrency`, run 5 times as R3 requires.

4. **FR-05 cannot be met without changing `client.go`, but the draft does not list it.**
   - **Evidence:** `client.go:44-50` fails authentication only when the error is `ErrDeviceLimitReached`. Any other `TagDevice` error is logged as a warning and the identity is still returned. A new "missing header / bad IP" error would therefore authenticate, which breaks R1.
   - **Change required:**
     - Add `client.go` to FR-05's implementation target.
     - When `device_limit > 0`, `Authenticate` must return every `TagDevice` error.
     - Name the error type R1 uses and the status it maps to. R2 says "every other anonymous auth error MUST keep its existing status", which is 401.
     - Add a test in `client_test.go`.

5. **The observability section is invented.**
   - **Evidence:** `auth.anonymous.deviceLimitExceeded` appears nowhere in `pkg/` (I grepped for it) and nothing in the PRD creates it. `authn.failedAuth` is a Go field name, not a metric. The real metric is `grafana_authn_authn_failed_authentication_total` (`pkg/services/authn/authnimpl/metrics.go:8-9,22-26`), and it counts every auth failure, not quota rejections. Ruling 9 already dropped an uninstrumented metric for the same reason.
   - **Change required:** either cut the telemetry section back to the real counter and say it is not quota-specific, or add a new quota counter or log key as an FR with a test.

6. **Several statements in the draft are false.** Ruling 9 requires evidence over rhetoric.
   - "Clean revert of the 11 commits". The change is one commit (`git log`: `0e8f42c6` on top of `bdf89565`) touching 11 files.
   - "03 Documentation §6 (Config Documentation)". §6 is titled "Documentation Maintenance". Cite the Ruling 10 requirement instead.
   - "HTTP 429 prevents oracle timing attacks". Nothing supports this. Delete it.
   - NFR-Performance, "≤ 0.1 ms regression". It has no baseline, and `BenchmarkAnonymous_Authenticate` does not exist yet. State that it is a new benchmark on a stubbed store, measured against the `device_limit == 0` path at the base commit, per Ruling 7.
   - The Executive Summary says "The Council Lead and Chief Architect rule". The Lead has no ruling authority. Attribute the rejection to the Architect's round 1 summary only.

Verified and correct in v2:
- `database.go` is 185 lines, `impl.go` 182, `client.go` 80.
- The stale providers are at `wire.go:375-376`.
- The cache is written before the database write (`impl.go:87`).
- `TagDevice` now returns the error (`impl.go:147`).
- `errutil.TooManyRequests` exists (`pkg/util/errutil/errors.go:154`) and maps to 429 (`status.go:108-109`).

Notes (not objections):
- In the TS change, `anonymousDeviceLimit = undefined` gives the class field the type `undefined`. Moot if objection 2 removes the field.
- FR-03's "update to now" should say "to the single captured now" once R3 is applied.

Not checked:
- I did not run `go build`, `wire`, `go test`, the linter, or `tsc` in this round.
- I did not check the Postgres or MySQL lock behaviour against real engines.
- I did not check frontend use in repositories outside this checkout.
- I did not audit the routes under `/public` and the other routes without `ReqSignedIn` one by one for objection 1.