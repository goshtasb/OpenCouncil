# Product Brief

## Executive Summary
This change adds a GitHub OAuth login step (`OAuthLoginView`) to the GitHub integration setup pipeline (`src/sentry/integrations/github/integration.py:343-344,389-439`) to verify that the Sentry user linking an existing GitHub App installation matches the GitHub user (`sender.login`) recorded by the installation webhook (`src/sentry/integrations/github/integration.py:500-505`). It also refactors failure rendering into `error()` (`src/sentry/integrations/github/integration.py:129-152`) and inlines `FORWARD_INSTALL_FOR` in `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-44`). As implemented, the change has critical security, reliability, and test defects that block shipping without remediation.

## Problem Statement & Impact
When a user installs the Sentry GitHub App directly from GitHub, `InstallationEventWebhook` creates an active `Integration` record storing `metadata["sender"]["login"]` before any `OrganizationIntegration` exists (`src/sentry/integrations/github/webhook.py:201-210`). Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) did not authenticate the user's GitHub identity, allowing an attacker who knew or guessed an unclaimed `installation_id` to bind another user's GitHub installation to the attacker's Sentry organization.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`).
  - Authenticating the user via GitHub OAuth (`/login/oauth/authorize`, `/login/oauth/access_token`, `/user`) and binding `github_authenticated_user` into pipeline state (`src/sentry/integrations/github/integration.py:389-439`).
  - Verifying `pipeline.fetch_state("github_authenticated_user") == integration.metadata["sender"]["login"]` when an active `Integration` exists without an `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:493-505`).
  - Deduplicating error template rendering via `error()` and `get_document_origin()` (`src/sentry/integrations/github/integration.py:129-152`).
  - Removing single-element `FORWARD_INSTALL_FOR` in `src/sentry/web/frontend/pipeline_advancer.py:40-44`.
- **Out of Scope**:
  - Persisting `Identity` models for GitHub App installations (`src/sentry/integrations/github/integration.py:359-379`).
  - Modifying GitHub Enterprise installation flows (`src/sentry/integrations/github_enterprise/integration.py:300-453`).

## User Journeys & Jobs-to-be-Done
1. **Sentry-Initiated Install**: Organization admin starts setup at `/organizations/<slug>/integrations/github/setup/`, authenticates via GitHub OAuth, installs the app on GitHub, and returns to `/extensions/github/setup/?installation_id=<id>` to link the integration (`tests/sentry/integrations/github/test_integration.py:226-261`).
2. **GitHub-Initiated External Install**: User installs the app on GitHub, is redirected via `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`) to org picker, initiates setup with `installation_id`, completes GitHub OAuth, and links the installation only if their GitHub login matches `metadata["sender"]["login"]` (`tests/sentry/integrations/github/test_integration.py:399-455`).

## Success Metrics
- **Prioritization (WSJF)**: High cost of delay (prevents cross-tenant GitHub installation hijacking) divided by small job size (3 files).
- **North Star Metric**: Unclaimed installation hijack rate: baseline unverified -> target 0 unauthorized `OrganizationIntegration` links when `Integration` exists.
- **Guardrail Metrics**: Pipeline completion success rate must not regress by >0.5%; unhandled 5xx rate on `/extensions/github/setup/` must remain 0%.
- **Instrumentation**: Existing `integrations.pipeline_step` analytics (`src/sentry/integrations/pipeline.py:87-89`, `src/sentry/pipeline/base.py:226-233`).

## Risks & Mitigations
1. **Static OAuth `state` CSRF (`src/sentry/integrations/github/integration.py:402,412`)**: `pipeline.signature` (`src/sentry/pipeline/base.py:132-133`) is a static MD5 of view class names (`9cae5e88803f35ed7970fc131e6e65d3`), enabling OAuth login CSRF where an attacker binds their own `github_authenticated_user` to a victim's session. *Mitigation*: Generate per-session `secrets.token_hex()` stored in `pipeline.bind_state("state", state)` as in `OAuth2LoginView` (`src/sentry/identity/oauth2.py:245-252`).
2. **Unhandled `KeyError` on `integration.metadata["sender"]["login"]` (`src/sentry/integrations/github/integration.py:503`)**: `build_integration()` (`src/sentry/integrations/github/integration.py:366-378`) omits `"sender"` when called from `finish_pipeline()`, and `ensure_integration()` (`src/sentry/integrations/pipeline.py:32-44`) overwrites `metadata`. Re-linking an `Integration` lacking `"sender"` causes HTTP 500. *Mitigation*: Use `(integration.metadata.get("sender") or {}).get("login")` and preserve `"sender"` or fail gracefully via `error()`.
3. **Unhandled Upstream HTTP Exceptions (`src/sentry/integrations/github/integration.py:423,434`)**: `safe_urlopen` is outside `try/except`, and `get_user_info` (`src/sentry/identity/github/provider.py:7-17`) calls `resp.raise_for_status()`. Network/HTTP errors cause HTTP 500. *Mitigation*: Wrap both calls in `try/except Exception` (with logging) and return `error(request, self.active_organization)`.
4. **Unscoped `Integration.objects.get` (`src/sentry/integrations/github/integration.py:478,494`)**: Queries omit `provider=GitHubIntegrationProvider.key`, risking `Integration.MultipleObjectsReturned`. *Mitigation*: Filter by `provider=GitHubIntegrationProvider.key`.
5. **Broken Regression Test (`tests/sentry/integrations/github/test_integration.py:379-396`)**: `test_installation_not_found` passes `state="ddd023d87a913d5226e2a882c4c4cc05"`, failing at `OAuthLoginView` (`integration.py:412`) and never testing the 404 from `/app/installations/<id>`. *Mitigation*: Pass valid `state` so the pipeline reaches `build_integration()` and asserts `"The GitHub installation could not be found."`.

## Key Assumptions & Chief Architect Rulings
- Single-tenant constraint: one GitHub `Integration` maps to at most one `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:476-490`).
- No Chief Architect rulings required; all applicable rules are defined in `S-00` through `S-03`.

# PRD

## Verified Baseline
- **Commit**: `431c41d4507aa01d79be407f404b4ca6dac10b46`
- **Modified Files**:
  - `src/sentry/integrations/github/integration.py`
  - `src/sentry/web/frontend/pipeline_advancer.py`
  - `tests/sentry/integrations/github/test_integration.py`

## Functional Requirements
- **FR-1**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* an initialized GitHub `IntegrationPipeline`, *When* step 0 executes without `state` in `request.GET`, *Then* `OAuthLoginView` MUST bind any `installation_id` from `request.GET`, bind a cryptographic `state` (and `request.subdomain` if present), and redirect (HTTP 302) to `https://github.com/login/oauth/authorize` (`src/sentry/integrations/github/integration.py:397-409`).
- **FR-2**: `OAuthLoginView` MUST validate the OAuth callback and exchange the code for the authenticated GitHub user login (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* a request to `OAuthLoginView` with `state` in `request.GET`, *When* `state` mismatches expected state, token exchange fails, or `get_user_info` fails or lacks `"login"`, *Then* it MUST render `sentry/integrations/github-integration-failed.html` with `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST` (HTTP 200); otherwise it MUST bind `github_authenticated_user` and invoke `pipeline.next_step()`.
- **FR-3**: `GitHubInstallation` MUST verify installation ownership when an active `Integration` exists without an `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:475-507`).
  - *Given* `GitHubInstallation.dispatch` with `installation_id` from `request.GET` or pipeline state, *When* an `Integration(provider="github", external_id=installation_id)` exists with no `OrganizationIntegration`, *Then* it MUST verify `integration.status == ObjectStatus.ACTIVE` and `pipeline.fetch_state("github_authenticated_user") == integration.metadata.get("sender", {}).get("login")`, returning `error()` on mismatch or missing sender, and `pipeline.next_step()` on match.
- **FR-4**: `PipelineAdvancerView` MUST redirect direct GitHub installs (`provider_id == "github"`, `setup_action == "install"`, `pipeline is None`) to `integration-installation` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - *Given* an uninitialized pipeline request with `provider_id="github"` and `setup_action="install"`, *When* `PipelineAdvancerView.handle` executes, *Then* it MUST return HTTP 302 to `/extensions/external-install/github/<installation_id>/`.

## Non-Functional Requirements
- **Performance**: OAuth token exchange and `/user` fetch MUST use `safe_urlopen` / `http.build_session` with default 30s socket timeout (`src/sentry/http.py`); p95 pipeline step latency <= 2,000ms excluding user interaction.
- **Reliability & Error Budget**: 0 unhandled 5xx exceptions on malformed OAuth payloads, upstream 4xx/5xx responses, or missing `metadata["sender"]`.
- **Security**: OAuth `state` MUST be unguessable (>=128-bit entropy via `secrets.token_hex()`); `postMessage` target origin MUST restrict to `generate_organization_url(org.organization.slug)` when `organizations:customer-domains` is enabled (`src/sentry/integrations/github/integration.py:149-152`).
- **Privacy**: `access_token` from `OAuthLoginView` MUST NOT be persisted to the database or logs; only `login` is stored transiently in Redis pipeline state (`PIPELINE_STATE_TTL`, `src/sentry/pipeline/base.py:78`).
- **Accessibility & i18n**: Error strings MUST be wrapped in `gettext_lazy` (`_`) (`src/sentry/integrations/github/integration.py:113-121,141`) and rendered via modal template `sentry/integrations/github-integration-failed.html` (WCAG 2.2 AA).
- **Cost**: Adds 2 outbound HTTPS requests (`POST /login/oauth/access_token`, `GET /user`) per installation attempt.

## Invariants & Architecture Compliance
- Control Silo boundary: `OrganizationIntegrationSetupView` (`src/sentry/web/frontend/organization_integration_setup.py:17-18`) and `GitHubIntegrationTest` (`tests/sentry/integrations/github/test_integration.py:84`) execute in `SiloMode.CONTROL`.
- One-to-one mapping between a GitHub `Integration` and `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:476-490`).

## Engineering Standards Compliance
Per `00-manifest.md` (Full-stack feature / code modification):
- **01 Architecture §1-§2 (Vertical Slice & Module Boundaries)**: Changes stay within the `github` integration slice (`src/sentry/integrations/github/`) and shared pipeline advancer, importing public helpers from `sentry.identity.github`.
- **02 Coding Practices §1.1 (SRP) & §2 (Functional Core)**: `error()` and `get_document_origin()` extract template response construction (`src/sentry/integrations/github/integration.py:129-152`). However, `OAuthLoginView` duplicates `OAuth2LoginView`/`OAuth2CallbackView` (`src/sentry/identity/oauth2.py:210-353`) instead of reusing or composing them.
- **02 Coding Practices §3 (File-Size Limits) & 00 Manifest Principle 1**: `src/sentry/integrations/github/integration.py` (507 lines) and `tests/sentry/integrations/github/test_integration.py` (1,112 lines) exceed the 250-line review trigger without top-of-file justification; `OAuthLoginView` and `GitHubInstallation` should be extracted into a dedicated pipeline views module.
- **02 Coding Practices §4 (Naming Conventions)**: `ghip` (`src/sentry/integrations/github/integration.py:393`) violates §4.1 (no non-standard abbreviations) and `error()` (`integration.py:129`) is a noun rather than a descriptive verb phrase (`render_installation_error`).
- **02 Coding Practices §5 (Error Handling)**: Violated at `src/sentry/integrations/github/integration.py:423,428,434,503`: `except Exception:` swallows errors without logging, `safe_urlopen` and `get_user_info` lack boundary exception handling, and `integration.metadata["sender"]["login"]` risks `KeyError`.
- **02 Coding Practices §6 (Testing Expectations)**: `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) fails to test its target path due to an invalid hardcoded `state`.
- **03 Documentation §5 (Inline Code Comments)**: Comments in `OAuthLoginView` and `GitHubInstallation` (`src/sentry/integrations/github/integration.py:411,492,500`) explain step transitions.

## Standards & Compliance
- **Security/Privacy**: Ephemeral OAuth token used solely to read GitHub `login`.
- **Reliability/Rollback**: Stateless view change; revertible via single commit revert without database migrations.

## Unverified Claims
- **Claim 1**: Comment `# OrganizationIntegration does not exist, but Integration does exist.` (`src/sentry/integrations/github/integration.py:492`) and `# Check that the authenticated GitHub user is the same as who installed the app.` (`integration.py:500`) assume `Integration` and `integration.metadata["sender"]["login"]` always exist whenever an installation is created on GitHub.
  - *Verification check before merge*: Add a test where `Integration` exists with `metadata={}` (no `"sender"`) and a test where `Integration` does not yet exist when `GitHubInstallation.dispatch` runs with an attacker's `installation_id`.

## Test Plan
- **Level**: Control-silo integration tests (`pytest tests/sentry/integrations/github/test_integration.py`).
- **Determinism**: All external HTTP calls stubbed via `responses.activate` and `mock.patch.object(client, "get_jwt")` (`tests/sentry/integrations/github/test_integration.py:106-112`).
- **Required Fixes & Additions Before Merge**:
  1. Fix `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) to pass the valid OAuth `state` so the 404 on `/app/installations/<id>` is reached and asserts `b"The GitHub installation could not be found." in resp.content`.
  2. Add unit tests for OAuth token failure (`"access_token" not in payload`), `/user` HTTP error, and missing `metadata["sender"]`.

## Traceability
- **FR-1** -> `GitHubIntegrationTest.test_basic_flow` (`tests/sentry/integrations/github/test_integration.py:226-261,295-315`)
- **FR-2** -> `GitHubIntegrationTest.test_installation_not_found` (currently broken; tests invalid `state` at `tests/sentry/integrations/github/test_integration.py:379-396`)
- **FR-3** -> `GitHubIntegrationTest.test_github_user_mismatch` (`tests/sentry/integrations/github/test_integration.py:399-455`), `test_github_installed_on_another_org` (`317-377`), `test_github_prevent_install_until_pending_deletion_is_complete` (`680-746`)
- **FR-4** -> Untested in `tests/sentry/integrations/github/test_integration.py` (requires test on `PipelineAdvancerView` with `setup_action=install`).

## Observability & Operability
- **Telemetry**: Emits `integrations.pipeline_step` analytics (`src/sentry/pipeline/base.py:226-233`). Missing structured error logging in `error()` and `OAuthLoginView` (`src/sentry/integrations/github/integration.py:129-146,428-436`) MUST be added via `logger.info`/`logger.warning`.
- **Alerts & Runbook**: Monitor 5xx rate on transaction `integration.github` (`src/sentry/web/frontend/organization_integration_setup.py:25`).

## Rollout, Flagging & Rollback
- **Rollout**: Ships directly in deployment; no schema migrations.
- **Rollback**: `git revert 431c41d4507aa01d79be407f404b4ca6dac10b46` restores single-step `[GitHubInstallation()]` pipeline; active Redis sessions with old `pipeline.signature` automatically invalidate via `Pipeline.is_valid()` (`src/sentry/pipeline/base.py:146-152`).

## Dependencies & Supply Chain
N/A: No new third-party dependencies or version changes are introduced in this diff.

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** While the change addresses a real multi-tenant security flaw (preventing a user from claiming another GitHub user's pending GitHub App installation), it introduces five concrete defects that must be resolved before merge:
1. **Static OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`)**: Uses `pipeline.signature` (a static MD5 of class names: `9cae5e88803f35ed7970fc131e6e65d3`) instead of a per-session random token, leaving the OAuth step vulnerable to login CSRF and omitting `urlencode` and `request.subdomain` binding (`src/sentry/web/frontend/pipeline_advancer.py:54-61`).
2. **Broken `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`)**: Passes a stale `state` (`ddd023d87a913d5226e2a882c4c4cc05`), failing at Step 0 (`OAuthLoginView`) instead of testing the 404 response from `/app/installations/<id>` in `build_integration()`.
3. **Unhandled `KeyError` (`src/sentry/integrations/github/integration.py:503`)**: Direct indexing of `integration.metadata["sender"]["login"]` crashes with HTTP 500 if `metadata` lacks `"sender"` (which `ensure_integration` overwrites on initial install at `src/sentry/integrations/pipeline.py:32-44`).
4. **Unhandled HTTP/Network Exceptions (`src/sentry/integrations/github/integration.py:423,434`)**: `safe_urlopen` and `get_user_info` (`resp.raise_for_status()`) are outside `try/except`, causing HTTP 500 on upstream GitHub errors.
5. **Unscoped `Integration.objects.get` (`src/sentry/integrations/github/integration.py:478,494`)**: Queries `external_id=installation_id` twice without filtering by `provider=GitHubIntegrationProvider.key`.
