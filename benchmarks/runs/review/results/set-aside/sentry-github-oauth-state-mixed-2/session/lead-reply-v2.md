# Response to Objections

1. **Objection 1 & Ruling 1 (OAuth `state` CSRF & unencoded `redirect_uri`) — ADOPTED**: Updated Risks, FR-1, FR-2, NFRs, and Test Plan to require generating a per-session `secrets.token_hex()` bound via `pipeline.bind_state("state", state)` (plus `pipeline.bind_state("subdomain", request.subdomain)` when present, matching `OAuth2LoginView` at `src/sentry/identity/oauth2.py:245-256`), building the authorize URL with `urlencode`, validating `request.GET.get("state") == pipeline.fetch_state("state")`, removing hardcoded `pipeline.signature` from existing tests, and adding a test rejecting the static `pipeline.signature` (`9cae5e88803f35ed7970fc131e6e65d3`).
2. **Objection 2 & Ruling 2 (`KeyError` on missing `metadata["sender"]`) — ADOPTED**: Updated Risks, FR-3, Engineering Standards Compliance, and Test Plan to require safe lookup `(integration.metadata.get("sender") or {}).get("login")` (consistent with the `"sender" not in integration.metadata` guard in `src/sentry/integrations/github/installation.py:44-45`), returning `error()` when `"sender"` is absent, preserving `"sender"` across `ensure_integration` (`src/sentry/integrations/pipeline.py:32-42`), and adding a test where `Integration.metadata` lacks `"sender"`.
3. **Objection 3 & Ruling 3 (Ownership check bypassed when `Integration.DoesNotExist`) — ADOPTED**: Updated Problem Statement, Risks, FR-3, Unverified Claims, and Test Plan. Currently `Integration.DoesNotExist` at `src/sentry/integrations/github/integration.py:480-482` returns `pipeline.next_step()` without verifying `github_authenticated_user`. Updated FR-3 to require failing closed via `error()` when no webhook-created `Integration` exists (or verifying installation ownership via GitHub's user-to-server API before proceeding), and added a test proving an unclaimed `installation_id` with no `Integration` row cannot be linked without ownership verification.
4. **Objection 4 & Ruling 4 (Unhandled HTTP/network errors & silent `except Exception`) — ADOPTED**: Updated Risks, FR-2, NFRs, Engineering Standards Compliance (`02 Coding Practices §5`), and Test Plan to wrap `safe_urlopen` (`integration.py:423`) and `get_user_info` (`integration.py:434`, which calls `raise_for_status()` at `src/sentry/identity/github/provider.py:16`) in boundary exception handlers that log the operation name and exception class (never the token), emit failure metrics, and return `error()`. Added required tests for missing `access_token`, `/user` HTTP 401/500, and connection error.
5. **Objection 5 & Ruling 5 (`test_installation_not_found` broken) — ADOPTED**: Updated Risks, Engineering Standards Compliance (`02 Coding Practices §6`), Test Plan, and Traceability to require fixing `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) to pass the valid session `state` and assert `b"The GitHub installation could not be found." in resp.content` (`integration.py:356`), while splitting the invalid-state assertion into a dedicated `test_oauth_state_mismatch` test.
6. **Objection 6 & Ruling 6 (FR-4 untested in `PipelineAdvancerView`) — ADOPTED**: Updated Test Plan and Traceability to require a `PipelineAdvancerView` test for `provider_id="github"`, `setup_action="install"`, and `pipeline=None` asserting HTTP 302 to `integration-installation` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`), plus a negative test for another provider (`provider_id="vsts"`) asserting HTTP 302 to `"/"` with `"Invalid request."` (`pipeline_advancer.py:50-52`).
7. **Objection 7 & Ruling 7 (Unmeasurable metrics and NFR claims) — ADOPTED**: Removed un-instrumented p95 latency, >0.5% completion regression, and WCAG 2.2 AA claims. Specified concrete `metrics.incr` counters (`github.oauth_login.failure` and `github.installation.failure` tagged by `reason`) in Success Metrics, NFRs, and Observability, and incorporated the Chief Engineer's notes on scoping `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`integration.py:478,494`) and noting in-flight pipeline invalidation on deploy (`src/sentry/pipeline/base.py:146-152`).

=== REVISED DOCUMENT ===

# Product Brief

## Executive Summary
This change prepends `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344,389-439`) to authenticate the installing user's GitHub login and verify it against `integration.metadata["sender"]["login"]` (`src/sentry/integrations/github/integration.py:500-505`), refactors error rendering into `error()` (`integration.py:129-152`), and inlines `FORWARD_INSTALL_FOR` in `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-44`). As written, the diff contains six blocking defects (static OAuth `state`, unverified `Integration.DoesNotExist` bypass, unhandled `KeyError` on missing `"sender"`, unhandled HTTP errors, unscoped DB lookups, and broken/missing tests) and must not ship without the remediations specified below.

## Problem Statement & Impact
When a user installs the Sentry GitHub App on GitHub, `InstallationEventWebhook` creates an active `Integration` storing `metadata["sender"]["login"]` before an `OrganizationIntegration` exists (`src/sentry/integrations/github/webhook.py:201-210`). Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) did not verify the user's GitHub identity, letting an attacker who knew or guessed an `installation_id` bind another user's GitHub installation to the attacker's Sentry organization.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`).
  - Authenticating the user via GitHub OAuth and binding `github_authenticated_user` in pipeline state (`src/sentry/integrations/github/integration.py:389-439`).
  - Enforcing installation ownership in `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:475-507`).
  - Deduplicating failure responses via `error()` and `get_document_origin()` (`src/sentry/integrations/github/integration.py:129-152`).
  - Inlining `provider_id == "github"` in `PipelineAdvancerView.handle` (`src/sentry/web/frontend/pipeline_advancer.py:40-44`).
- **Out of Scope**:
  - Persisting `Identity` rows for GitHub App installs (`src/sentry/integrations/github/integration.py:359-379`).
  - Modifying GitHub Enterprise installation flows (`src/sentry/integrations/github_enterprise/integration.py`).

## User Journeys & Jobs-to-be-Done
1. **Sentry-Initiated Install**: Org admin initiates `/organizations/<slug>/integrations/github/setup/`, completes GitHub OAuth, installs the app on GitHub, and returns to `/extensions/github/setup/?installation_id=<id>` to link the verified installation (`tests/sentry/integrations/github/test_integration.py:226-261`).
2. **GitHub-Initiated External Install**: User installs the app on GitHub, redirects via `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`) to the org picker, authenticates via GitHub OAuth, and links the installation only if their GitHub login matches `metadata["sender"]["login"]` (`tests/sentry/integrations/github/test_integration.py:399-455`).

## Success Metrics
- **Prioritization (WSJF)**: High cost of delay (prevents cross-tenant GitHub installation hijacking) over small job size (3 files).
- **North Star Metric**: Blocked unauthorized claim rate measured via `metrics.incr("github.installation.failure", tags={"reason": "sender_mismatch" | "missing_integration" | "missing_sender"})`.
- **Guardrail Metric**: Zero unhandled 5xx responses on `/extensions/github/setup/`, with handled OAuth failures tracked by `metrics.incr("github.oauth_login.failure", tags={"reason": ...})`.
- **Instrumentation**: `sentry.utils.metrics.incr` counters plus `integrations.pipeline_step` (`src/sentry/integrations/pipeline.py:87-89`).

## Risks & Mitigations
1. **Static OAuth `state` CSRF (`src/sentry/integrations/github/integration.py:402,412`)**: `pipeline.signature` (`src/sentry/pipeline/base.py:132-133`) is a static MD5 across all sessions, and `redirect_uri` is unencoded (`integration.py:407`). *Mitigation*: Generate per-session `secrets.token_hex()`, bind `"state"` and `request.subdomain`, and use `urlencode` per `OAuth2LoginView` (`src/sentry/identity/oauth2.py:245-256`).
2. **Bypass on `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:480-482`)**: If no `Integration` row exists yet, `dispatch` skips the user check and calls `pipeline.next_step()`. *Mitigation*: Fail closed via `error()` until a webhook-created `Integration` exists or verify installation ownership via GitHub's user-to-server API.
3. **`KeyError` on `metadata["sender"]` (`src/sentry/integrations/github/integration.py:503`)**: `build_integration()` omits `"sender"` when called from `finish_pipeline()` (`integration.py:376-377`), and `ensure_integration()` overwrites `metadata` (`src/sentry/integrations/pipeline.py:32-42`). *Mitigation*: Preserve `"sender"` in `ensure_integration()`, read `(integration.metadata.get("sender") or {}).get("login")` (cf. `src/sentry/integrations/github/installation.py:44-45`), and return `error()` if absent.
4. **Unhandled Upstream HTTP Errors (`src/sentry/integrations/github/integration.py:423,434`)**: `safe_urlopen` and `get_user_info` (`src/sentry/identity/github/provider.py:16`) are unguarded, and `except Exception:` (`integration.py:428`) swallows errors without logging. *Mitigation*: Catch exceptions at both boundaries, log operation and exception class, increment failure metrics, and return `error()`.

## Key Assumptions & Chief Architect Rulings
- One GitHub `Integration` links to at most one `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:476-490`).
- **Chief Architect Rulings 1–7**: Adopted in full; the pipeline must fail closed on per-session `state`, missing `Integration`, missing `sender`, and upstream HTTP errors, with tests and named metrics covering every branch.

# PRD

## Verified Baseline
- **Commit**: `431c41d4507aa01d79be407f404b4ca6dac10b46`
- **Modified Files**: `src/sentry/integrations/github/integration.py`, `src/sentry/web/frontend/pipeline_advancer.py`, `tests/sentry/integrations/github/test_integration.py`

## Functional Requirements
- **FR-1 (OAuth Redirect)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* an active GitHub `IntegrationPipeline` without `state` in `request.GET`, *When* `OAuthLoginView.dispatch` executes, *Then* it MUST bind `installation_id` (if present), bind `state = secrets.token_hex()` and `request.subdomain` (if present), and redirect (HTTP 302) to `f"{ghip.get_oauth_authorize_url()}?{urlencode(...)}"`.
- **FR-2 (OAuth Callback & Boundary Handling)**: `OAuthLoginView.dispatch` MUST validate `state` and exchange `code` for the GitHub user login (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* `state` in `request.GET`, *When* `request.GET.get("state") != pipeline.fetch_state("state")`, or `safe_urlopen` / `safe_urlread` / `get_user_info` raises an exception or lacks `"access_token"` or `"login"`, *Then* it MUST log the operation and exception class, emit `metrics.incr("github.oauth_login.failure", tags={"reason": <reason>})`, and return `error(request, self.active_organization)` (HTTP 200); otherwise it MUST bind `"github_authenticated_user"` and call `pipeline.next_step()`.
- **FR-3 (Fail-Closed Ownership Verification)**: `GitHubInstallation.dispatch` MUST verify ownership before advancing (`src/sentry/integrations/github/integration.py:475-507`).
  - *Given* `installation_id` in `request.GET` or pipeline state, *When* querying `Integration` scoped by `provider=GitHubIntegrationProvider.key, external_id=installation_id`, *Then* if `Integration.DoesNotExist` (unless verified via GitHub user-to-server API), `status != ObjectStatus.ACTIVE`, `(integration.metadata.get("sender") or {}).get("login")` is missing, or `sender.login != pipeline.fetch_state("github_authenticated_user")`, it MUST emit `metrics.incr("github.installation.failure", tags={"reason": <reason>})` and return `error(request, self.active_organization)`.
- **FR-4 (External Install Redirect)**: `PipelineAdvancerView.handle` MUST redirect direct GitHub installs (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - *Given* `provider_id == "github"`, `request.GET.get("setup_action") == "install"`, and `pipeline is None`, *When* `PipelineAdvancerView.handle` runs, *Then* it MUST return HTTP 302 to `reverse("integration-installation", args=["github", installation_id])`.

## Non-Functional Requirements
- **Reliability**: 0 unhandled 5xx responses on `OAuthLoginView` or `GitHubInstallation` across network timeouts (30s default in `src/sentry/http.py`), HTTP 4xx/5xx from GitHub, or missing `metadata["sender"]`.
- **Security**: OAuth `state` MUST use >=128-bit per-session entropy (`secrets.token_hex()`); `postMessage` origin MUST restrict to `generate_organization_url(org.organization.slug)` when `organizations:customer-domains` is enabled (`src/sentry/integrations/github/integration.py:149-152`).
- **Privacy & i18n**: OAuth `access_token` MUST NOT be logged or persisted; only `login` is cached in Redis for `PIPELINE_STATE_TTL` (`src/sentry/pipeline/base.py:78`). All user-facing error strings MUST use `gettext_lazy` (`_`) (`integration.py:113-121,141`).
- **Cost**: 2 outbound HTTPS requests (`POST /login/oauth/access_token`, `GET /user`) per setup run.

## Invariants & Architecture Compliance
- Executes in `SiloMode.CONTROL` (`src/sentry/web/frontend/organization_integration_setup.py:17-18`, `tests/sentry/integrations/github/test_integration.py:84`).
- Enforces `unique_together = (("provider", "external_id"),)` on `Integration` (`src/sentry/models/integrations/integration.py:70`).

## Engineering Standards Compliance
- **01 Architecture §1–§2**: Scoped to `src/sentry/integrations/github/` and `src/sentry/web/frontend/pipeline_advancer.py`.
- **02 Coding Practices §1.1 & §2**: Extracts `error()` and `get_document_origin()` (`integration.py:129-152`).
- **02 Coding Practices §3**: `integration.py` (507 lines) and `test_integration.py` (1,112 lines) exceed 250 lines without top-of-file justification; pipeline views should be extracted or justified.
- **02 Coding Practices §4**: Rename `ghip` (`integration.py:393`) to `identity_provider` and `error()` (`integration.py:129`) to `render_installation_error()`.
- **02 Coding Practices §5**: Fix unguarded `safe_urlopen` (`integration.py:423`), unlogged `except Exception:` (`integration.py:428`), unguarded `get_user_info` (`integration.py:434`), and `integration.metadata["sender"]["login"]` (`integration.py:503`).
- **02 Coding Practices §6**: Fix `test_installation_not_found` (`test_integration.py:379-396`) and add missing boundary/advancer tests.
- **03 Documentation §5**: Inline comments explain step transitions (`integration.py:411,500`).

## Standards & Compliance
- **Security/Rollback**: Fails closed on all unverified states; stateless change revertible without DB migrations.

## Unverified Claims
- **Claim 1**: Comment `# OrganizationIntegration does not exist, but Integration does exist.` (`src/sentry/integrations/github/integration.py:492`) assumes the webhook always creates `Integration` with `metadata["sender"]["login"]` before setup completes and that `sender` persists.
  - *Verification check before merge*: Add tests for `Integration.DoesNotExist` and `Integration` with `metadata={}` in `tests/sentry/integrations/github/test_integration.py`.

## Test Plan
- **Suite**: Control-silo integration tests (`pytest tests/sentry/integrations/github/test_integration.py`) using `responses.activate`.
- **Required Tests Before Merge**:
  1. Parse dynamic `state` from the authorize redirect URL in `assert_setup_flow` and all setup tests; add `test_oauth_state_mismatch` rejecting static `9cae5e88803f35ed7970fc131e6e65d3`.
  2. Fix `test_installation_not_found` (`test_integration.py:379-396`) to send valid `state` and assert `b"The GitHub installation could not be found." in resp.content`.
  3. Add tests for `Integration.DoesNotExist` ownership check and existing `Integration` with `metadata={}` (missing `"sender"`).
  4. Add tests for missing `access_token`, `/user` HTTP 401/500, and connection failure in `OAuthLoginView`.
  5. Add `PipelineAdvancerView` tests for `provider_id="github"` + `setup_action="install"` (302 to `integration-installation`) and `provider_id="vsts"` + `setup_action="install"` (302 to `"/"`).

## Traceability
- **FR-1** -> `test_basic_flow`, `test_oauth_state_mismatch` (`tests/sentry/integrations/github/test_integration.py:226-261`)
- **FR-2** -> `test_oauth_state_mismatch`, `test_oauth_token_exchange_failure`, `test_oauth_user_info_failure`, `test_installation_not_found` (`test_integration.py:379-396`)
- **FR-3** -> `test_github_user_mismatch` (`test_integration.py:399-455`), `test_missing_sender_metadata`, `test_unclaimed_installation_without_webhook`, `test_github_installed_on_another_org` (`317-377`), `test_github_prevent_install_until_pending_deletion_is_complete` (`680-746`)
- **FR-4** -> `test_pipeline_advancer_github_direct_install`

## Observability & Operability
- **Telemetry**: Add `metrics.incr("github.oauth_login.failure", tags={"reason": ...})` and `metrics.incr("github.installation.failure", tags={"reason": ...})`, plus structured `logger.warning` with operation and exception class.
- **Alerts**: Alert on >0 unhandled 5xx on transaction `integration.github` (`src/sentry/web/frontend/organization_integration_setup.py:25`).

## Rollout, Flagging & Rollback
- **Rollout**: Direct deploy; changing `get_pipeline_views()` alters `pipeline.signature`, invalidating in-flight GitHub setup sessions via `Pipeline.is_valid()` (`src/sentry/pipeline/base.py:146-152`) with `"Invalid request."`.
- **Rollback**: `git revert 431c41d4507aa01d79be407f404b4ca6dac10b46`.

## Dependencies & Supply Chain
N/A: No new dependencies or version changes are introduced in this diff.

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** All seven Chief Engineer objections and Chief Architect rulings stand. Before merge, the change must:
1. Replace `state = pipeline.signature` (`src/sentry/integrations/github/integration.py:402,412`) with per-session `secrets.token_hex()` in pipeline state, bind `request.subdomain`, and encode the authorize URL with `urlencode`.
2. Close the `Integration.DoesNotExist` bypass (`integration.py:480-482`) so an `installation_id` without a verified `Integration` record cannot link without ownership verification.
3. Guard `(integration.metadata.get("sender") or {}).get("login")` (`integration.py:503`) and preserve `"sender"` across `ensure_integration()` (`src/sentry/integrations/pipeline.py:32-42`).
4. Wrap `safe_urlopen` (`integration.py:423`) and `get_user_info` (`integration.py:434`) in boundary `try/except` blocks that log the operation and exception class, increment `github.oauth_login.failure` / `github.installation.failure` metrics, and return `error()`, while scoping `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`integration.py:478,494`).
5. Restore `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) with a valid `state`, and add tests for state mismatch, missing `"sender"`, missing `Integration`, OAuth/HTTP failures, and `PipelineAdvancerView` (`setup_action="install"`).