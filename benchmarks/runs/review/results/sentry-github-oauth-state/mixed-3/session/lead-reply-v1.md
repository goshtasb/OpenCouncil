QUESTION FOR ARCHITECT: Does the Council rule that GitHub App installation must fail-closed when the `Integration` record does not yet exist in the database (e.g., when the asynchronous webhook is delayed), or must the pipeline synchronously fetch installation and sender details from the GitHub API using the App JWT?
QUESTION FOR ARCHITECT: Does the Council rule that OAuth authorization in `GitHubIntegrationProvider` must reuse `sentry.identity.oauth2.OAuth2LoginView` with a cryptographically secure, per-session state token (`secrets.token_hex()`) to prevent CSRF, rather than the static `pipeline.signature`?

# Product Brief

## Problem Statement & Impact
In Sentry's GitHub integration, an attacker knowing or guessing a victim's GitHub App `installation_id` can initiate the setup pipeline at `/settings/{org}/integrations/github/setup/?installation_id={id}` and link the victim's GitHub organization to an unauthorized Sentry organization (`src/sentry/integrations/github/integration.py#L475-L483`). This cross-tenant takeover exposes private repository metadata, commit histories, and webhook events to unauthorized actors.

## Solution & Scope
- **In Scope**: Introducing an OAuth identity step (`OAuthLoginView`) before installation linking; capturing the authenticating GitHub user's `login`; verifying that `github_authenticated_user` matches the installation creator (`integration.metadata["sender"]["login"]`); rendering a standard failure template (`github-integration-failed.html`) on mismatch.
- **Out of Scope**: GitHub Enterprise pipelines (`src/sentry/integrations/github_enterprise/`), OAuth SSO authentication, and modifying the frontend organization picker (`static/app/views/integrationOrganizationLink/`).

## User Journeys & Jobs-to-be-Done
- **JTBD**: When an organization admin connects GitHub to Sentry, Sentry must authenticate the admin's GitHub identity and ensure they are the identical user who authorized the installation on GitHub, preventing unauthorized linking.
- **Journey 1 (Sentry-Initiated)**: User clicks "Add Integration" -> Sentry redirects to GitHub OAuth authorize -> User approves -> Sentry records `github_authenticated_user` -> Sentry redirects to GitHub App installation -> GitHub redirects back with `installation_id` -> Sentry verifies identity and links organization.
- **Journey 2 (GitHub-Initiated)**: User installs App on GitHub -> GitHub redirects to `/extensions/github/setup/` -> Sentry routes to org picker -> Sentry triggers setup dialog with `installation_id` -> User authenticates GitHub OAuth -> Sentry validates sender match and completes installation.

## Success Metrics
- **North Star Metric**: 100% of linked GitHub installations verified against authenticated GitHub installer identity.
- **Guardrail Metrics**: GitHub integration setup drop-off rate increase ≤ 0.5%; p95 pipeline step latency ≤ 800ms; zero unhandled 500 exceptions during OAuth callbacks.

## Risks & Mitigations
- **Webhook Race Condition**: GitHub's asynchronous installation webhook may arrive after the browser redirect. Mitigation: Fail-closed validation or fallback synchronous API lookup.
- **OAuth CSRF**: Using static `pipeline.signature` leaves OAuth vulnerable to login CSRF. Mitigation: Use unique, per-session cryptographic state tokens (`secrets.token_hex()`).
- **Legacy Metadata Crashes**: Older `Integration` records missing `sender` metadata will crash on direct dictionary access. Mitigation: Defensive access via `.get()`.

## Key Assumptions & Chief Architect Rulings
- **Assumption 1**: GitHub's `installation` webhook reliably populates `event["sender"]["login"]` (`src/sentry/integrations/github/webhook.py#L204-L208`).
- **Architect Ruling 1**: Installations must fail-closed. Allowing pipeline completion when `Integration` is absent is a critical security vulnerability.
- **Architect Ruling 2**: OAuth state must strictly adhere to RFC 6749 §10.12 using random per-session nonces.

# PRD

## Verified Baseline
- **Repository Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236` (diff from `10cf8a43`).
- **Files Modified**: `src/sentry/integrations/github/integration.py` (L116-L507), `src/sentry/web/frontend/pipeline_advancer.py` (L40-L48), `tests/sentry/integrations/github/test_integration.py` (L113-L738).

## Functional Requirements
- **FR-1 (OAuth Authentication)**: `GitHubIntegrationProvider.get_pipeline_views` MUST prepend `OAuthLoginView` before `GitHubInstallation` (`src/sentry/integrations/github/integration.py#L343-L344`).
  * *Given* an installation pipeline request without OAuth code/state, *When* `OAuthLoginView.dispatch` executes, *Then* it MUST redirect to `ghip.get_oauth_authorize_url()` with client ID, redirect URI, and a unique per-session state.
  * *Given* an OAuth callback with valid `code` and matching `state`, *When* `OAuthLoginView.dispatch` exchanges the token, *Then* it MUST retrieve the user's login via `get_user_info()` and bind `github_authenticated_user` into pipeline state (`integration.py#L434-L438`).
- **FR-2 (Identity Matching)**: `GitHubInstallation.dispatch` MUST verify that `pipeline.fetch_state("github_authenticated_user")` matches `integration.metadata["sender"]["login"]` (`integration.py#L501-L505`).
  * *Given* a mismatched authenticated user and installation sender, *When* `GitHubInstallation.dispatch` runs, *Then* it MUST return `error()` rendering `github-integration-failed.html` with HTTP 200 dialog payload `{"success": false}`.
- **FR-3 (Fail-Closed Integrity Check)**: `GitHubInstallation.dispatch` MUST NOT advance the pipeline if `Integration` does not exist or lacks `sender` metadata.
  * *Defect in Diff*: At `integration.py#L481-L482`, `except Integration.DoesNotExist: return pipeline.next_step()` immediately bypasses all sender checks when the webhook has not created the record, rendering lines L493-L498 dead code. The implementation MUST catch `Integration.DoesNotExist` and return `error()`.

## Non-Functional Requirements
- **Security**: OAuth state parameter MUST be a cryptographically secure token (RFC 6749 §10.12). Using static `pipeline.signature` (`integration.py#L402`) is strictly prohibited.
- **Reliability**: Network calls (`safe_urlopen`, `get_user_info` in `integration.py#L423, L434`) MUST handle `HTTPError`, `ConnectionError`, and `Timeout`, returning `error()` instead of unhandled 500s.
- **Performance**: OAuth exchange and user fetch overhead MUST not exceed 1,000ms at p99.
- **Accessibility**: Failure dialog templates MUST comply with WCAG 2.2 AA.

## Invariants & Architecture Compliance
- Vertical Slice Architecture (`01-architecture.md`): Module boundary respected within `sentry.integrations.github`.
- Invariant Violation: Direct modification in `pipeline_advancer.py#L41` (`provider_id == "github"`) violates Open/Closed Principle (`02-coding-practices.md` §1.2).

## Engineering Standards Compliance
- `00-manifest.md` & `02-coding-practices.md` §3 (File Size): `integration.py` (507 lines) and `test_integration.py` (1,180 lines) exceed the 250-line default without required top-of-file justification comments.
- `02-coding-practices.md` §1.1 (SRP) & §2 (Imperative Shell): Re-implementing OAuth exchange in `OAuthLoginView` duplicates `sentry.identity.oauth2.OAuth2CallbackView`.
- `02-coding-practices.md` §5 (Error Handling): Swallowing bare `Exception` at `integration.py#L428` while leaving `safe_urlopen` unhandled violates boundary error handling rules.

## Standards & Compliance
- **Data Protection**: Minimizes OAuth scope (`oauth_scopes = ()`); tokens are ephemeral and not persisted to disk or database.
- **Tenant Isolation**: Strictly prevents cross-organization integration hijacking.

## Test Plan
- **Unit/Integration**:
  * `test_oauth_redirect_and_token_exchange`: Asserts redirection to GitHub authorize and token exchange.
  * `test_github_user_mismatch`: Asserts rejection when sender differs from authenticated user (`test_integration.py#L359-L426`).
  * `test_github_user_match_success`: Verifies complete installation when sender matches authenticated user with existing `Integration` in database.
  * `test_missing_integration_fail_closed`: Verifies that if `Integration` is not in database, it returns `error()` rather than bypassing verification.
  * `test_missing_sender_metadata`: Verifies graceful failure (no 500 `KeyError`) when `metadata` lacks `sender`.

## Traceability
- FR-1 → `tests/sentry/integrations/github/test_integration.py#L226-L250`
- FR-2 → `tests/sentry/integrations/github/test_integration.py#L359-L426`
- FR-3 → Currently UNTESTED (test `assert_setup_flow` at L254 only passes because line L482 bypasses verification).

## Observability & Operability
- **Metrics**: Increment `integrations.github.oauth_error` on OAuth failures and `integrations.github.sender_mismatch` on verification rejections.
- **Logging**: Log security rejection with `extra={"installation_id": installation_id, "authenticated_user": user, "sender": sender}`.

## Rollout, Flagging & Rollback
- **Rollout**: Deploy via monolithic release.
- **Rollback**: Immediate git revert if installation error rates exceed 2% over 10 minutes.

## Dependencies & Supply Chain
- N/A: No new third-party dependencies introduced.

## Unverified Claims
- **Claim 1**: *The GitHub installation webhook always runs before the pipeline completes.* Untrue. Webhooks are asynchronous; if the webhook lags, `Integration.DoesNotExist` occurs. Verified by inspection of `src/sentry/integrations/github/webhook.py#L201`.
- **Claim 2**: *`pipeline.signature` provides CSRF protection.* Untrue. `pipeline.signature` is a static MD5 hash of pipeline view class names (`src/sentry/pipeline/base.py#L133`), identical across all sessions.

# Executive Summary
PR `c340b159` addresses a critical vulnerability: cross-organization GitHub App installation hijacking. The proposed design inserts an `OAuthLoginView` into `GitHubIntegrationProvider` to capture the installing user's GitHub username and verify it against the installation creator (`sender.login`).

However, **this change MUST NOT ship as written** due to three critical defects:
1. **Security Bypass Bug**: Lines 481–482 of `src/sentry/integrations/github/integration.py` catch `Integration.DoesNotExist` and execute `return pipeline.next_step()`. If the webhook is delayed or absent, verification is completely bypassed. Lines 493–498 are dead code.
2. **Broken OAuth CSRF**: `OAuthLoginView` sets `state = pipeline.signature`, which is a static MD5 string across all users and sessions, completely defeating OAuth CSRF protection.
3. **500 Crash on Legacy Integrations**: Line 503 blindly accesses `integration.metadata["sender"]["login"]`, raising an unhandled `KeyError` on pre-existing integrations.

The PR must be blocked until the bypass is removed, per-session random OAuth state is implemented, and error handling is made defensive.