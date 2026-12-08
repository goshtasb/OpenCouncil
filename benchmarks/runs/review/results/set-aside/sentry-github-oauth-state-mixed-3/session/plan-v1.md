# Product Brief

## Executive Summary
This change hardens the GitHub App integration installation pipeline against unauthorized installation hijacking. It prepends an OAuth login step (`OAuthLoginView`) to the GitHub integration setup pipeline so Sentry authenticates the installing user's GitHub identity and verifies that their GitHub `login` matches the `sender.login` recorded from GitHub's `installation` webhook before linking an existing unclaimed `Integration` to a Sentry organization. However, the diff contains critical security, reliability, and test defects that must be fixed before shipping.

## Problem Statement & Impact
When a user installs the Sentry GitHub App directly from GitHub, `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:201-210`) creates an active `Integration` record keyed by `installation_id` with `metadata["sender"]["login"]`, before an `OrganizationIntegration` is created. Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) linked any unclaimed `installation_id` passed in `request.GET` without verifying that the requesting Sentry user owned the GitHub account that performed the installation, enabling cross-tenant installation hijacking if an `installation_id` was guessed or leaked.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`) to authenticate the user's GitHub `login` via OAuth (`src/sentry/integrations/github/integration.py:389-439`).
  - Extracting shared error rendering (`error`, `get_document_origin`) in `src/sentry/integrations/github/integration.py:129-152`.
  - Verifying `pipeline.fetch_state("github_authenticated_user") == integration.metadata["sender"]["login"]` when attaching an existing `Integration` without an `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:493-506`).
  - Restricting `PipelineAdvancerView` direct-install forwarding to `provider_id == "github"` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - Remediating six defects introduced in the diff: (1) broken `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`), (2) static OAuth `state` parameter (`src/sentry/integrations/github/integration.py:402,412`), (3) missing `provider="github"` filter and unguarded `metadata["sender"]` lookup (`src/sentry/integrations/github/integration.py:478,494,503`), (4) bypassed sender verification when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481-482`), (5) missing `request.subdomain` state binding (`src/sentry/integrations/github/integration.py:401-409`), and (6) unhandled HTTP errors in `OAuthLoginView` (`src/sentry/integrations/github/integration.py:423,434`).
- **Out of Scope**:
  - Changes to `GitHubEnterpriseIntegrationProvider` (`src/sentry/integrations/github_enterprise/integration.py:300-438`), which already uses `NestedPipelineView` and `/api/v3/user/installations`.
  - Webhook deletion handling (`src/sentry/integrations/github/webhook.py:212-262`).

## User Journeys & Jobs-to-be-Done
1. **In-Sentry Install**: As a Sentry Org Admin (`org:integrations` scope, `src/sentry/web/frontend/organization_integration_setup.py:19`), when I start GitHub setup at `/organizations/{slug}/integrations/github/setup/`, I authenticate via GitHub OAuth, install the app on GitHub, and return to `/extensions/github/setup/` so my GitHub installation is linked to my Sentry org.
2. **External GitHub Install**: As a GitHub Admin installing the app on GitHub.com, I am redirected to `/extensions/github/setup/?installation_id={id}&setup_action=install`, forwarded to `/extensions/external-install/github/{id}/` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`), select my Sentry org, complete GitHub OAuth, and have my identity verified against `integration.metadata["sender"]["login"]`.
3. **Hijack Prevention**: As a security control, when a user attempts to claim an `installation_id` whose `sender.login` does not match their OAuth `login`, setup fails with `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST` (`src/sentry/integrations/github/integration.py:116-118,500-505`).

## Success Metrics
- **Prioritization (WSJF)**: Cost of Delay = 10 (blocks cross-organization integration hijacking vulnerability) / Job Duration = 2 = WSJF 5.0 (Immediate P0 security fix).
- **North Star Metric**: 0 unauthorized cross-organization GitHub `OrganizationIntegration` bindings; 100% of external-install claims verified against authenticated GitHub user identity.
- **Guardrail Metrics**: Legitimate GitHub integration install completion rate (`integrations.pipeline_step` analytics event in `src/sentry/integrations/pipeline.py:89` and `dialog_response` success rate in `src/sentry/integrations/pipeline.py:247-254`) MUST NOT regress by >0.5% from baseline.

## Risks & Mitigations
- **OAuth CSRF via Static `state`**: `OAuthLoginView` uses `pipeline.signature` (`md5_text(*pipe_ids)` = `"9cae5e88803f35ed7970fc131e6e65d3"`, `src/sentry/pipeline/base.py:132-133`) as OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`). *Mitigation*: Generate a per-session random `secrets.token_hex()` state and bind it in pipeline state (`src/sentry/identity/oauth2.py:245-252`), or validate bound state.
- **Webhook Race / Missing `sender` Metadata**: If `Integration` is created without `sender` metadata (`src/sentry/integrations/github/integration.py:376-377`) or `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), `integration.metadata["sender"]["login"]` (`src/sentry/integrations/github/integration.py:503`) either raises `KeyError` or is skipped. *Mitigation*: Use `.get("sender", {}).get("login")` and filter `Integration.objects.get` by `provider=GitHubIntegrationProvider.key`.
- **Customer Domain Redirect Drop**: `OAuthLoginView` omits `pipeline.bind_state("subdomain", request.subdomain)`, breaking `PipelineAdvancerView` subdomain restoration (`src/sentry/web/frontend/pipeline_advancer.py:54-61`). *Mitigation*: Bind `request.subdomain` when present.

## Key Assumptions & Chief Architect Rulings
- GitHub App `installation` webhook (`action="created"`, `src/sentry/integrations/github/webhook.py:201-210`) populates `integration.metadata["sender"]["login"]` for external installations prior to pipeline completion.
- Single-org constraint per GitHub `installation_id` (`src/sentry/integrations/github/integration.py:476-490`) remains a product invariant.

# PRD

## Verified Baseline
- Base commit: `431c41d4507aa01d79be407f404b4ca6dac10b46`.
- Modified files:
  - `src/sentry/integrations/github/integration.py:1-507`
  - `src/sentry/web/frontend/pipeline_advancer.py:1-64`
  - `tests/sentry/integrations/github/test_integration.py:1-1112`
- Related dependencies in worktree: `src/sentry/integrations/github/webhook.py:186-211`, `src/sentry/identity/github/provider.py:7-40`, `src/sentry/pipeline/base.py:127-278`, `src/sentry/integrations/pipeline.py:83-259`.

## Functional Requirements
- **FR-1 (Pipeline Ordering)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* an initialized GitHub `IntegrationPipeline`, *When* step 0 executes, *Then* `OAuthLoginView.dispatch` runs before `GitHubInstallation.dispatch`.
- **FR-2 (OAuth Initiation & State Binding)**: When `request.GET` lacks `"state"`, `OAuthLoginView.dispatch` MUST bind `installation_id` if present in `request.GET` (`src/sentry/integrations/github/integration.py:397-399`), bind `request.subdomain` if present (`src/sentry/web/frontend/pipeline_advancer.py:54-61`), and redirect (HTTP 302) to `https://github.com/login/oauth/authorize` with `client_id`, `state`, and `redirect_uri` (`src/sentry/integrations/github/integration.py:401-410`).
  - *Given* a GET to `init_path` with `installation_id=install_1`, *When* `OAuthLoginView` dispatches, *Then* `installation_id` is saved in pipeline state and a 302 redirect to `/login/oauth/authorize` is returned.
- **FR-3 (OAuth Callback & Token Exchange)**: On callback with `"state"`, `OAuthLoginView.dispatch` MUST verify `state`, exchange `code` via `safe_urlopen` at `ghip.get_oauth_access_token_url()`, fetch the user via `get_user_info(payload["access_token"])`, bind `github_authenticated_user` to `authenticated_user_info["login"]`, and advance via `pipeline.next_step()`; if `state` mismatches, `access_token` or `login` is missing, or the upstream call fails, it MUST return `error(request, self.active_organization)` (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* an invalid `state` or failed token/user lookup, *When* `OAuthLoginView.dispatch` executes, *Then* it renders `sentry/integrations/github-integration-failed.html` with `"Invalid installation request."`.
- **FR-4 (Installation Lookup & Sender Verification)**: `GitHubInstallation.dispatch` MUST resolve `installation_id` from `request.GET` or `pipeline.fetch_state("installation_id")` (redirecting to `get_app_url()` if `None`), reject pending-deletion org integrations (`src/sentry/integrations/github/integration.py:457-473`), reject already-linked installations (`src/sentry/integrations/github/integration.py:475-490`), and when an unclaimed `Integration(provider="github", external_id=installation_id, status=ObjectStatus.ACTIVE)` exists, MUST verify `pipeline.fetch_state("github_authenticated_user") == integration.metadata.get("sender", {}).get("login")`, returning `error(request, self.active_organization)` on mismatch (`src/sentry/integrations/github/integration.py:493-507`).
  - *Given* an active unclaimed `Integration` with `metadata["sender"]["login"] == "attacker"` and `github_authenticated_user == "octocat"`, *When* `GitHubInstallation.dispatch` runs, *Then* it renders `github-integration-failed.html` and creates no `OrganizationIntegration`.
- **FR-5 (Direct GitHub Install Forwarding)**: `PipelineAdvancerView.handle` MUST redirect to `reverse("integration-installation", args=[provider_id, installation_id])` when `provider_id == "github"`, `request.GET.get("setup_action") == "install"`, and `pipeline is None` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - *Given* `pipeline is None` and GET `/extensions/github/setup/?installation_id=123&setup_action=install`, *When* `PipelineAdvancerView.handle` runs, *Then* it returns HTTP 302 to `/extensions/external-install/github/123/`.

## Non-Functional Requirements
- **Performance**: `OAuthLoginView` adds 2 outbound HTTP calls to GitHub (`POST /login/oauth/access_token`, `GET /user`); p95 setup pipeline completion latency MUST remain ≤ 3,000 ms (bounded by `safe_urlopen` default 30s timeout).
- **Reliability & Error Budget**: 0 unhandled 5xx exceptions on malformed OAuth responses, missing `sender` metadata, or 404 installation lookups; setup endpoint availability ≥ 99.9%.
- **Security & Privacy**: Data classification: Restricted (OAuth `access_token`). Minimization: `OAuthLoginView` MUST only persist `authenticated_user_info["login"]` in Redis session state (`TTL = 600s` per `EXPIRATION_TTL` in `src/sentry/utils/session_store.py:8`) and MUST NOT persist the user's OAuth `access_token` in `Integration.metadata`.
- **Accessibility & i18n**: All user-facing error strings (`ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST`, `error_short`) MUST be wrapped in `gettext_lazy` (`_`) (`src/sentry/integrations/github/integration.py:116-118,141`) and rendered via existing modal template `sentry/integrations/github-integration-failed.html` (WCAG 2.2 AA).
- **Cost**: 1 additional Redis `setex` write (< 1 KB, 600s TTL) and 2 outbound GitHub HTTP requests per installation attempt.

## Invariants & Architecture Compliance
- Control Silo boundary: `Integration`, `OrganizationIntegration`, `OrganizationIntegrationSetupView` (`@control_silo_view`, `src/sentry/web/frontend/organization_integration_setup.py:17`), and `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:186-189`) execute in Control Silo.
- Customer Domains: `get_document_origin(org)` (`src/sentry/integrations/github/integration.py:149-152`) MUST emit `generate_organization_url(org.organization.slug)` when `organizations:customer-domains` is active for `postMessage` target origin safety.

## Engineering Standards Compliance
- **S-00 Manifest**: Full-stack/module modification; `S-01`, `S-02`, and `S-03` apply.
- **S-01 Architecture §1 & §2**: All GitHub pipeline logic stays encapsulated within `src/sentry/integrations/github/integration.py` without cross-domain imports; `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`) handles generic routing.
- **S-02 Coding Practices §1.1 (SRP), §3 (File-Size Limits), & §5 (Error Handling)**:
  - `src/sentry/integrations/github/integration.py` is 507 lines and `tests/sentry/integrations/github/test_integration.py` is 1,112 lines (exceeding the 250-line review trigger in `02 Coding Practices §3`). New helpers (`error`, `get_document_origin`) are pure/isolated, and any file kept >250 lines for slice cohesion SHOULD carry a top-of-file justification or extract pipeline views.
  - Per `02 Coding Practices §5`, system boundaries in `OAuthLoginView.dispatch` (`safe_urlopen` at line 423, `get_user_info` at line 434) and `GitHubInstallation.dispatch` (`Integration.objects.get` at lines 478, 494 and `metadata.get("sender")` at line 503) MUST handle boundary failures cleanly without leaking 500s.
- **S-03 Documentation §5**: Inline comments in `src/sentry/integrations/github/integration.py:411,492,500` explain *why* each step validates state and sender identity.

## Standards & Compliance
- **Security**: Mitigates CWE-284 / CWE-639 (Insecure Direct Object Reference on `installation_id`) by binding installation claims to the authenticated GitHub user.
- **Rollback**: Stateless pipeline step change; revert commit cleanly restores single-step `[GitHubInstallation()]` pipeline (active in-flight 10-minute Redis pipeline sessions reset on signature change).

## Unverified Claims
- **UC-1 (Webhook Delivery Ordering)**: `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:475-505`) assumes GitHub delivers the `installation` webhook (`src/sentry/integrations/github/webhook.py:201-210`) before the user hits `GitHubInstallation` with `installation_id`; when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), sender verification is skipped. *Verification check*: Verify whether `Integration.DoesNotExist` must fail closed or verify user access via GitHub API `GET /user/installations` (`src/sentry/integrations/github_enterprise/integration.py:374-390`) before merge.
- **UC-2 (GitHub OAuth Response Format)**: `OAuthLoginView` (`src/sentry/integrations/github/integration.py:426-427`) assumes `https://github.com/login/oauth/access_token` always returns URL-encoded form data (`parse_qsl`). *Verification check*: Confirm with unit test covering non-200 / error responses from `safe_urlopen` and `get_user_info`.

## Test Plan
- **Level**: Control-silo integration tests in `tests/sentry/integrations/github/test_integration.py` using `IntegrationTestCase` and mocked HTTP (`responses`).
- **Required Test Fixes & Additions**:
  1. `test_basic_flow` (`tests/sentry/integrations/github/test_integration.py:295-315`): Verifies happy-path 2-step OAuth + installation setup.
  2. `test_github_installed_on_another_org` (`tests/sentry/integrations/github/test_integration.py:317-377`): Verifies `ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG` with customer domains.
  3. `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`): **MUST BE FIXED** — currently passes stale state `"ddd023d87a913d5226e2a882c4c4cc05"` and calls `self.setup_path` instead of `self.init_path`, testing OAuth state failure instead of a 404 from `/app/installations/{installation_id}`. Must use valid state to reach `build_integration` (`src/sentry/integrations/github/integration.py:354-356`) and assert `b"The GitHub installation could not be found." in resp.content`, with a separate `test_oauth_invalid_state` test for `b"Invalid installation request."`.
  4. `test_github_user_mismatch` (`tests/sentry/integrations/github/test_integration.py:399-455`): Verifies webhook `sender.login = "attacker"` vs OAuth user `"octocat"` returns `github-integration-failed.html` with `"Invalid installation request."`.
  5. `test_github_prevent_install_until_pending_deletion_is_complete` (`tests/sentry/integrations/github/test_integration.py:680-747`): Verifies `ERR_INTEGRATION_PENDING_DELETION`.

## Traceability
- **FR-1, FR-2, FR-3** → `GitHubIntegrationTest.test_basic_flow`, `GitHubIntegrationTest.test_oauth_invalid_state` (`tests/sentry/integrations/github/test_integration.py:226-261,295-315,379-396`).
- **FR-4** → `GitHubIntegrationTest.test_github_user_mismatch`, `GitHubIntegrationTest.test_github_installed_on_another_org`, `GitHubIntegrationTest.test_github_prevent_install_until_pending_deletion_is_complete`, `GitHubIntegrationTest.test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:317-455,680-747`).
- **FR-5** → `PipelineAdvancerView` test for `provider_id="github"` with `setup_action="install"`.

## Observability & Operability
- Existing pipeline telemetry records step progression via `integrations.pipeline_step` (`src/sentry/integrations/pipeline.py:89,226-233`) and outcome via `sentry.integration.github` logger (`dialog_response` at `src/sentry/integrations/pipeline.py:247-254`, `build-integration.failure` at `src/sentry/integrations/pipeline.py:95-102`).
- **Alerting & Runbook**: Alert if `build-integration.failure` or `github-integration-failed.html` responses spike >5x baseline over 15 minutes; runbook: verify `github-app.client-id` and `github-app.client-secret` options (`src/sentry/identity/github/provider.py:35-39`) and GitHub OAuth availability.

## Rollout, Flagging & Rollback
- **Rollout**: Standard control-silo deployment; changing `get_pipeline_views()` updates `pipeline.signature` (`src/sentry/pipeline/base.py:133`), invalidating any in-flight pipeline sessions older than the deploy (`pipeline.is_valid()` at `src/sentry/pipeline/base.py:146-152`).
- **Rollback**: Revert commit to restore `[GitHubInstallation()]` in `GitHubIntegrationProvider.get_pipeline_views()`.

## Dependencies & Supply Chain
N/A: No new third-party dependencies or package changes are introduced in the diff.

# Executive Summary
This change addresses a security flaw in the GitHub App installation flow where an unlinked `Integration` created by GitHub's `installation` webhook could be claimed by any Sentry organization without proving ownership of the installing GitHub account. It adds `OAuthLoginView` ahead of `GitHubInstallation` to authenticate the user's GitHub login via OAuth and compare it to `integration.metadata["sender"]["login"]`. **Do not ship as-is**: before merge, the author must (1) fix `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`), which uses the old pipeline MD5 signature `"ddd023d87a913d5226e2a882c4c4cc05"` and accidentally tests OAuth state failure instead of a 404 installation lookup; (2) replace the static `pipeline.signature` OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`) with a per-session random state token and bind `request.subdomain`; and (3) filter `Integration.objects.get` by `provider="github"`, guard `integration.metadata.get("sender", {}).get("login")`, and handle `safe_urlopen` / `get_user_info` errors in `OAuthLoginView` (`src/sentry/integrations/github/integration.py:423,434,478,494,503`).
