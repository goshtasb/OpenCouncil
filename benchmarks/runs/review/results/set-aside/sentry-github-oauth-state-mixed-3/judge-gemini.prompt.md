You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: Null reference if github_authenticated_user state is missing
g2: OAuth state uses pipeline.signature (static) instead of a per-request random value
g3: The code attempts to access integration.metadata[sender][login] without checking for the existence of the sender key. This causes a KeyError for integrations where the sender metadata was not set during creation

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The missing-Integration path is a security invariant, so I am checking the install and webhook code before ruling fail-closed, API verification, or fail-open.ANSWER 1: When `Integration.objects.get(external_id=installation_id)` raises `Integration.DoesNotExist` in `GitHubInstallation.dispatch`, `OAuthLoginView` MUST already have bound this attempt's OAuth access token in pipeline state only (never `Integration.metadata` and never logs), and `dispatch` MUST `GET /user/installations` with that token and call `pipeline.next_step()` only if a returned installation has `str(id) == str(installation_id)`; a missing token, non-2xx, parse failure, or absent id MUST `return error(request, self.active_organization)` and leave no `OrganizationIntegration`, asserted by a `responses`-mocked test in `tests/sentry/integrations/github/test_integration.py` for both a payload that contains the id and one that does not. — Outcome-Wrapped Guards: a missing webhook row is not authorization, and the `sender.login` compare cannot run until that row exists, so the bind fails closed unless GitHub confirms this user owns the installation (root-cause closure; same control as `github_enterprise/integration.py` `/user/installations`).

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

=== S4 (Chief Engineer round-01, objection) ===
1. **Users who never reach the sender check are not verified at all, so the protection is fail-open.** At `src/sentry/integrations/github/integration.py:481-482`, if `Integration.DoesNotExist` is raised, the code calls `pipeline.next_step()` without any identity check. `build_integration` (`integration.py:351-356`) then fetches `/app/installations/{id}` with the app's JWT, and that call succeeds for any `installation_id` the app owns.
   - **Attack:** someone who holds a leaked or guessed `installation_id` and finishes setup before GitHub's `installation` webhook is processed (`webhook.py:201-210`) can claim the installation. The same applies if that webhook is never delivered.
   - **Unverified assumption:** the protection depends on GitHub delivering the webhook before the user returns. Nothing in this repository guarantees that order. The draft lists this only as UC-1, and FR-4 leaves the branch unspecified.
   - **Required:** FR-4 must say what happens on this branch, and a test must pin it. The options are (a) fail closed, or (b) check that the installation appears in `GET /user/installations` using the user's OAuth token. This repository already does (b) for Enterprise at `github_enterprise/integration.py:375`. See the question below.

=== S5 (Chief Engineer round-01, objection) ===
2. **The OAuth `state` provides no CSRF protection.** `integration.py:402,412` uses `pipeline.signature` as the state. I recomputed `md5("…OAuthLoginView" + "…GitHubInstallation")` locally and got `9cae5e88803f35ed7970fc131e6e65d3`. That is a constant anyone can compute from the public source, and the tests hard-code it (`test_integration.py:235,242,338,445,707,737`).
   - The existing pattern in this repository is a random `secrets.token_hex()` value bound with `bind_state("state")` and compared with `fetch_state("state")` (`src/sentry/identity/oauth2.py:245-252,325`).
   - **Required:** FR-2/FR-3 must specify a random, bound state. The tests must read the state from the redirect `Location` instead of hard-coding it.

=== S6 (Chief Engineer round-01, objection) ===
3. **Reinstalling after removing an org's integration crashes with `KeyError`.** Integrations built through the in-Sentry pipeline get `metadata["sender"]` only `if state.get("sender")` (`integration.py:376-377`), and the OAuth step never binds `sender`. So when an Integration still exists but its `OrganizationIntegration` has been deleted, `integration.metadata["sender"]["login"]` at `integration.py:503` raises a `KeyError`, which surfaces as a 500. The only test of this area deletes the whole `Integration` first (`test_integration.py:360-366`), so it never reaches this path.
   - **Required:** look the value up safely and fail closed with `error()`. Add a test for "Integration exists, no OrganizationIntegration, no sender".

=== S7 (Chief Engineer round-01, objection) ===
4. **Failures from GitHub during the OAuth step surface as 500s.** Two calls are outside any `try`:
   - `safe_urlopen` at `integration.py:423`; only the read and parse are wrapped, at `:425-429`.
   - `get_user_info` at `:434`, which calls `resp.raise_for_status()` (`identity/github/provider.py:16`).

   **Required:** catch these at the boundary and return `error()` (02 Coding Practices §5). Add tests with `responses` returning a 5xx or a connection error for the token and `/user` calls.

=== S8 (Chief Engineer round-01, objection) ===
5. **The legitimate external-install success path has no test.** No test covers "existing unclaimed Integration, `sender.login` matches the OAuth user → success". `test_github_user_mismatch` (`test_integration.py:399-455`) covers only the rejection. That leaves the main legitimate flow (direct install from GitHub, then claiming it in Sentry) unpinned. **Required:** add that test and trace it to FR-4.

=== S9 (Chief Engineer round-01, objection) ===
6. **`test_installation_not_found` no longer tests what its name says, and the draft gets one fact about it wrong.** The test (`test_integration.py:379-396`) now reaches the state-mismatch branch, because `setUp` initializes the pipeline (`src/sentry/testutils/cases.py:1178-1193`). The 404 branch at `integration.py:354-356` is no longer covered. I agree with the draft's proposed fix.
   - **Correction:** the draft calls `ddd023d87a913d5226e2a882c4c4cc05` the "old pipeline MD5 signature". That is false. I computed the old single-view signature as `7ce269931fc4fc4298bcea1351535875`; `ddd023…` matches neither signature. The PRD must not state an origin for it.

=== S10 (Chief Engineer round-01, objection) ===
7. **The lookups are not filtered by provider.** `Integration.objects.get(external_id=installation_id)` at `integration.py:478,494` does not filter by `provider`. If a different provider has an integration with the same `external_id`, this code could either block the install or check against the wrong record.
   - This lookup existed before the change, but the diff moves it into the security decision.
   - **Required:** filter with `provider=GitHubIntegrationProvider.key`, as the draft proposes, and add a test.

=== S11 (Chief Engineer round-01, objection) ===
8. **The check compares `login`, which GitHub lets users rename.** At `integration.py:500-504` the code compares `login`. Both sides already have the stable numeric id: the webhook stores `sender.id` (`webhook.py:205`), and `/user` returns `id`. After an installer renames their account, someone who registers the old login would match. **Required:** FR-4 should compare `sender.id` with the `id` from `/user`.

=== S12 (Chief Engineer round-01, objection) ===
9. **Several non-functional requirements and metrics in the draft cannot be tested or built as written.**
   - "p95 ≤ 3,000 ms" has no measurement source. Nothing in the diff records the latency of this step, and the draft itself cites a 30 s timeout.
   - "0 unauthorized bindings" has no detector.
   - The alert on "github-integration-failed.html responses" cannot be built: `error()` (`integration.py:129-146`) emits no log line or metric. The causes (state mismatch, token failure, user mismatch, inactive integration) all produce the same response.
   - "WCAG 2.2 AA" was not verified.
   - FR-5 traces to a `PipelineAdvancerView` test that does not exist. I searched `tests/` and `src/` for `setup_action` and found only `pipeline_advancer.py:42`.
   - **Required:** either add a logger or metric in `error()` with a reason code, plus a test for the advancer redirect, or remove these items from the PRD.

QUESTION FOR ARCHITECT: When `GitHubInstallation` finds no `Integration` row for the `installation_id` (`integration.py:481`), should setup (a) fail closed, (b) verify ownership through `GET /user/installations` with the user's OAuth token (mirroring `github_enterprise/integration.py:375`), or (c) stay fail-open as written?

=== S13 (Chief Engineer round-01, notes) ===
Notes (not objections):
- The draft's subdomain finding is correct. `OAuthLoginView` never calls `bind_state("subdomain")`, unlike `identity/oauth2.py:254`. Fixing this is cheap and should be folded in with objection 2.
- `redirect_uri` and `state` are put into the authorize URL without URL-encoding (`integration.py:408`).
- `responses.calls[2]` at `test_integration.py:257` depends on call order and will break easily.
- `integration.py` is 507 lines and the test file is 1,112. Neither has the justification comment that 02 Coding Practices §3 asks for. Neither size is new to this diff.

=== S14 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

I checked Draft v2 against checkout `431c41d4`. Most of its citations hold up:
- **Pipeline views:** `get_pipeline_views` at `integration.py:343-344`.
- **Unscoped lookups:** the lookups at `:478` and `:494` take no `provider` filter.
- **Missing sender:** `build_integration` only stores a sender when one is in state, at `:376-377`.
- **Fixed `state`:** `OAuthLoginView` sends `state = pipeline.signature` at `:402` and checks the same value at `:412`.
- **Unguarded calls:** `safe_urlopen` at `:423` and `get_user_info` at `:434` are outside the `try`.
- **Webhook sender:** the webhook stores both `sender.id` and `login` (`webhook.py:205-208`).
- **In-repo pattern:** the reference control exists at `identity/oauth2.py:245-254`, with the check at `:325`.
- **Subdomain:** the setup step reads `subdomain` back at `pipeline_advancer.py:54`.
- **Enterprise precedent:** the GitHub Enterprise `/user/installations` check is at `github_enterprise/integration.py:374-389`.
- **Session TTL:** sessions last 600 s (`session_store.py:8`).
- **Signature on deploy:** a changed pipeline signature makes in-flight sessions invalid (`pipeline/base.py:133,146-152`).
- **Token not saved:** `build_integration` copies only named keys (`integration.py:359-379`), so the access token in pipeline state is not written to `Integration.metadata`.

All nine Round 1 rulings and R1 are reflected in FR-2 to FR-4. Three gaps remain that would change what gets built or how it is tested.

=== S15 (Chief Engineer round-02, objection) ===
1. **The webhook-driven tests can pass for the wrong reason (Test Plan items 3 and 5).**
   - `test_github_user_mismatch` (`tests/sentry/integrations/github/test_integration.py:399-455`) posts the webhook with a fixed `HTTP_X_HUB_SIGNATURE="sha1=d184e6717f8bfbcc291ebc8c0756ee446c6c9486"`.
   - The webhook recomputes an HMAC over the exact request body (`webhook.py:579-586`) and returns 401 if it doesn't match (`webhook.py:642-644`). The secret defaults to `""` (`options/defaults.py:478`).
   - Ruling 8 means these tests must now change `sender.id`. That changes the body, so the fixed signature no longer matches. The webhook then returns 401 and no `Integration` row is created.
   - The claim step then goes down the `Integration.DoesNotExist` path and is rejected by the `/user/installations` check, not by the sender-id comparison the test is meant to cover. For the allow-path test (`test_github_external_install_user_match`), it fails for a reason that has nothing to do with the code under test.
   - **Required change:**
     - Compute the signature in the test with `hmac.new(secret, body, sha1)`, after `options.set("github-app.webhook-secret", ...)`, as `test_webhooks.py:37` does.
     - Assert that `Integration.objects.filter(provider="github", external_id=self.installation_id, status=ACTIVE)` exists before the claim step.
     - Assert the logged `reason`, so a deny test proves which branch fired.

=== S16 (Chief Engineer round-02, objection) ===
2. **The ownership check in FR-4.1 only reads the first page of results.**
   - GitHub paginates `GET /user/installations`. The default page size is 30; this comes from GitHub's API docs and is not pinned anywhere in this repository.
   - The precedent the draft mirrors, `github_enterprise/integration.py:375-389`, reads only `resp.json()["installations"]` from a single request.
   - If the target installation is past the first page, a genuine owner is refused with `user_installations_mismatch`. It fails safe, but it is wrong for the real owner.
   - **Required change:**
     - Request `per_page=100` and follow `Link: rel="next"` up to a fixed page limit (a named constant). Use a bounded timeout on each request.
     - If the limit is reached without a match, return `error()`.
     - Add a `responses` test where the matching id is on page 2. Add it to the Test Plan and trace it to FR-4.

=== S17 (Chief Engineer round-02, objection) ===
3. **The draft never says which failure gets which reason code, so the logging tests can't be written as specified.**
   - FR-3 says only `error(..., reason=...)` and assigns no code to any failure.
   - The North Star signal lists `invalid_state`, `token_exchange_failed`, `user_info_failed`, `pending_deletion` and `inactive_integration`, but no FR uses any of them.
   - FR-4.3 sends an inactive integration to `sender_mismatch`, which contradicts the `inactive_integration` code.
   - Ruling 9 requires a "stable reason code, covered by a test", which needs a defined mapping.
   - **Required change:**
     - Add a table to FR-3 and FR-4 mapping each `error()` call site to exactly one code:
       - state mismatch → `invalid_state`
       - token exchange exception or missing `access_token` → `token_exchange_failed`
       - `/user` exception or missing `id` → `user_info_failed`
       - `:467` → `pending_deletion`
       - another org already holds the installation → `installed_on_another_org`
       - not ACTIVE → `inactive_integration`
       - id mismatch or missing id → `sender_mismatch`
       - any `/user/installations` failure → `user_installations_mismatch`
     - Make `reason` a required keyword of `error()`.
     - Make each test in Test Plan items 1–6 assert its code with `caplog` or a logger mock.

=== S18 (Chief Engineer round-02, notes) ===
Notes (not objections):
- **UC-1 is still in the draft.** The response says it was removed. Tests against `responses` mocks can't confirm GitHub's real response format. The code fails safe either way (an empty payload goes to `error()`), so this is a wording fix only.
- **Possible product question for the Lead.** FR-4.3 rejects a legitimate admin of the same GitHub org who is not the original installer. Using the `/user/installations` check as a fallback on that branch would let them through; that is the Lead's call, not a defect.

=== S19 (Chief Architect tiebreak-01) ===
RULING 1: STANDS — Outcome-Wrapped Guards (binding R1): when `Integration.DoesNotExist` fires at `integration.py:481`, the sender compare cannot run, so the attempt fails closed unless GitHub confirms ownership. `OAuthLoginView` MUST store this attempt's access token only in pipeline state (never `Integration.metadata`, never logs), and `GitHubInstallation` MUST call `next_step()` only when `GET /user/installations` with that token contains an installation whose `str(id)` equals `str(installation_id)`; a missing token, non-2xx, parse failure, or absent id MUST return `error()` and leave no `OrganizationIntegration`, asserted by responses tests for a payload that contains the id and one that does not.
RULING 2: STANDS — RFC 6749 §10.12 and the in-repo control at `identity/oauth2.py:245-252`: `pipeline.signature` is a public constant, and the tests hard-code `9cae5e88803f35ed7970fc131e6e65d3`. FR-2 and FR-3 MUST require a per-attempt `secrets.token_hex()` saved with `bind_state("state")` and checked with `fetch_state("state")`, MUST bind `request.subdomain` when it is present, and the tests MUST take `state` from the authorize redirect `Location`.
RULING 3: STANDS — 02 Coding Practices §5 and Outcome-Wrapped Guards: `integration.py:503` evaluates `integration.metadata["sender"]["login"]`, which raises `KeyError` when `build_integration` stored no sender (`integration.py:376-377`), and two absent values compared equal would allow the claim. The code MUST read the compared identifier safely, return `error()` unless both sides are present and equal, and a test MUST cover an ACTIVE `Integration` with no `OrganizationIntegration` and no sender.
RULING 4: STANDS — 02 Coding Practices §5: `safe_urlopen` at `integration.py:423` and `get_user_info` at `integration.py:434` are outside the `try`, so a connection error or `raise_for_status` becomes an unhandled 500. Those boundary failures MUST return `error()`, with responses tests for a failing token exchange and a failing `/user` call.
RULING 5: STANDS — ISO/IEC/IEEE 29148 (verifiable requirements): the legitimate external-install allow path is untested, while `test_github_user_mismatch` (`test_integration.py:399-455`) covers only rejection. Add a test where an unclaimed `Integration`'s sender matches the OAuth user, `next_step` succeeds, and an `OrganizationIntegration` is created, and trace that test to FR-4.
RULING 6: STANDS — Evidence Over Rhetoric: the diff does not establish that `ddd023d87a913d5226e2a882c4c4cc05` is a previous pipeline signature, so the PRD must drop that origin claim. `test_installation_not_found` MUST follow a valid state into the installation 404 at `integration.py:354-356` and assert "The GitHub installation could not be found.", and the invalid-state assertion MUST live in its own test.
RULING 7: STANDS — Outcome-Wrapped Guards: `Integration.objects.get(external_id=installation_id)` at `integration.py:478` and `integration.py:494` now decides the security branch and can select another provider's row. Both lookups MUST filter `provider=GitHubIntegrationProvider.key`, with a test that plants a second provider on the same `external_id`.
RULING 8: STANDS — Root-Cause Closures: `integration.py:500-504` authorizes on `login`, which GitHub lets the installer rename and which another account can then register, while this record shows a stable `sender.id` at `webhook.py:205` and an `id` on `/user`. FR-4 MUST compare those ids after string normalization and MUST return `error()` when either id is missing.
RULING 9: STANDS — ISO/IEC/IEEE 29148 and Verifiable Telemetry, with Proportionality: the p95 ≤ 3000 ms figure, the 0.5% guardrail, "0 unauthorized bindings," the 5× `github-integration-failed.html` alert, 99.9% availability, and WCAG 2.2 AA have no instrument or check in this diff, and WCAG is N/A because the diff does not change UI. Remove those requirements; `error()` MUST emit one log or metric carrying a stable reason code, covered by a test, and FR-5 MUST cite a `PipelineAdvancerView` test that exists in this repository or be removed.
SUMMARY: Ship only after the install claim fails closed on a GitHub-confirmed owner, with random OAuth state, a provider-scoped lookup, a stable sender id, bounded OAuth errors, allow-and-deny tests, and a PRD whose metrics each map to a real signal in this repository.

=== S20 (Lead PM final draft (plan-v2.md)) ===
# Product Brief

## Executive Summary
This change prevents cross-organization GitHub App installation hijacking by prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()`. Before linking an installation to a Sentry organization, Sentry authenticates the user via GitHub OAuth and verifies ownership. The current diff is fail-open and has security and reliability defects; it must not ship until the required fixes and tests below are applied.

## Problem Statement & Impact
When a user installs the GitHub App on GitHub.com, `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:201-210`) creates an active `Integration` with `metadata["sender"] = {"id": ..., "login": ...}` before an `OrganizationIntegration` exists. Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) linked any unclaimed `installation_id` in `request.GET` without verifying the caller's GitHub identity, allowing an attacker with a leaked or guessed `installation_id` to hijack the installation.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`).
  - Centralizing failure rendering and structured reason logging in `error()` and `get_document_origin()` (`src/sentry/integrations/github/integration.py:129-152`).
  - Inlining `FORWARD_INSTALL_FOR = ["github"]` in `PipelineAdvancerView.handle` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - Fixing eight defects in the diff before merge: (1) fail-closed ownership check via `GET /user/installations` when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481-482`), (2) random bound OAuth `state` (`secrets.token_hex()`) and `request.subdomain` binding (`src/sentry/integrations/github/integration.py:401-413`), (3) comparing immutable numeric `sender.id` vs `/user` `id` (`src/sentry/integrations/github/integration.py:435-438,500-505`), (4) safe dictionary access failing closed when `sender.id` is absent (`src/sentry/integrations/github/integration.py:503`), (5) filtering `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`src/sentry/integrations/github/integration.py:478,494`), (6) catching `safe_urlopen` and `get_user_info` errors (`src/sentry/integrations/github/integration.py:423,434`), (7) emitting reason-coded logs in `error()`, and (8) repairing `test_installation_not_found` and adding missing test cases (`tests/sentry/integrations/github/test_integration.py`).
- **Out of Scope**:
  - `GitHubEnterpriseIntegrationProvider` (`src/sentry/integrations/github_enterprise/integration.py:300-438`).
  - Webhook deletion handling (`src/sentry/integrations/github/webhook.py:212-262`).

## User Journeys & Jobs-to-be-Done
1. **In-Sentry Install**: A Sentry Org Admin starts setup at `/organizations/{slug}/integrations/github/setup/`, completes GitHub OAuth, installs the app on GitHub, and returns with `installation_id`; Sentry verifies `installation_id` via `GET /user/installations` and links the org.
2. **External GitHub Install**: A user installs the app on GitHub.com (triggering the `installation` webhook), selects their Sentry org, completes GitHub OAuth, and Sentry links the unclaimed `Integration` after matching `/user` `id` to `integration.metadata["sender"]["id"]`.
3. **Hijack Rejection**: An unauthorized user supplying another user's `installation_id` fails ownership verification and receives `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST`.

## Success Metrics
- **Prioritization (WSJF)**: Cost of Delay = 10 (cross-tenant hijacking vulnerability) / Duration = 2 = WSJF 5.0.
- **North Star Signal**: `github.install.error` warning logs (`src/sentry/integrations/github/integration.py:49,129`) emitted with `reason` codes (`invalid_state`, `token_exchange_failed`, `user_info_failed`, `pending_deletion`, `installed_on_another_org`, `inactive_integration`, `sender_mismatch`, `user_installations_mismatch`).
- **Guardrail Signal**: Existing `integrations.pipeline_step` analytics (`src/sentry/integrations/pipeline.py:89`) and `build-integration.failure` logs (`src/sentry/integrations/pipeline.py:95-102`).

## Risks & Mitigations
- **Webhook Race / Missing `Integration` Row**: User returns before webhook delivery. *Mitigation*: Verify ownership via `GET https://api.github.com/user/installations` using the pipeline-bound OAuth token (Ruling R1).
- **OAuth CSRF & Account Rename**: Static `pipeline.signature` state and mutable `login` allow bypasses. *Mitigation*: Bind per-attempt `secrets.token_hex()` state (`src/sentry/identity/oauth2.py:245-252`) and compare numeric user `id` (`src/sentry/integrations/github/webhook.py:205`).
- **Missing `sender` Metadata on Reinstall**: In-Sentry installs omit `metadata["sender"]` (`src/sentry/integrations/github/integration.py:376-377`). *Mitigation*: Read `metadata.get("sender", {}).get("id")` safely and fail closed if missing.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 & Rulings 1–9**: `Integration.DoesNotExist` MUST fail closed unless `GET /user/installations` confirms `str(id) == str(installation_id)`; OAuth `state` MUST use bound `secrets.token_hex()`; identity checks MUST compare string-normalized numeric `id` safely; `Integration` lookups MUST filter by `provider`; boundary errors MUST return `error()` with a logged `reason` code.

# PRD

## Verified Baseline
- Base commit: `431c41d4507aa01d79be407f404b4ca6dac10b46`.
- Changed files: `src/sentry/integrations/github/integration.py:1-507`, `src/sentry/web/frontend/pipeline_advancer.py:1-64`, `tests/sentry/integrations/github/test_integration.py:1-1112`.
- Dependencies: `src/sentry/integrations/github/webhook.py:186-211`, `src/sentry/identity/github/provider.py:7-51`, `src/sentry/identity/oauth2.py:245-256,325`, `src/sentry/integrations/github_enterprise/integration.py:374-390`.

## Functional Requirements
- **FR-1 (Pipeline Views)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* a GitHub `IntegrationPipeline`, *When* initialized, *Then* step 0 is `OAuthLoginView` and step 1 is `GitHubInstallation`.
- **FR-2 (OAuth Redirect & State Binding)**: When `"state"` is not in `request.GET`, `OAuthLoginView.dispatch` MUST bind `installation_id` if present (`src/sentry/integrations/github/integration.py:397-399`), bind `request.subdomain` if truthy (`src/sentry/identity/oauth2.py:253-254`), generate `state = secrets.token_hex()`, call `pipeline.bind_state("state", state)`, and 302-redirect to `ghip.get_oauth_authorize_url()` with URL-encoded `client_id`, `state`, and `redirect_uri` (`src/sentry/integrations/github/integration.py:401-409`).
  - *Given* a GET without `state` and with `request.subdomain = "acme"`, *When* `OAuthLoginView.dispatch` runs, *Then* random `state` and `"subdomain"` are bound in pipeline state and a 302 redirect to `/login/oauth/authorize` is returned.
- **FR-3 (OAuth Callback & Bounded Token/User Lookup)**: When `"state"` is in `request.GET`, `OAuthLoginView.dispatch` MUST verify `request.GET.get("state") == pipeline.fetch_state("state")`, exchange `code` via `safe_urlopen(ghip.get_oauth_access_token_url(), data=data)`, parse `access_token`, call `get_user_info(access_token)`, and bind `github_authenticated_user_id = authenticated_user_info["id"]` and `github_oauth_access_token = payload["access_token"]` in pipeline state only (never `Integration.metadata` or logs) before calling `pipeline.next_step()`. Any state mismatch, missing `access_token` or `id`, or exception from `safe_urlopen`, `safe_urlread`, or `get_user_info` MUST return `error(request, self.active_organization, reason=...)` (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* a mismatched `state` or an upstream 5xx/exception during token or `/user` fetch, *When* `OAuthLoginView.dispatch` runs, *Then* it logs `github.install.error` and returns `github-integration-failed.html` (HTTP 200).
- **FR-4 (Provider-Scoped Lookup & Fail-Closed Ownership Check)**: `GitHubInstallation.dispatch` MUST resolve `installation_id` from `request.GET` or pipeline state (redirecting to `get_app_url()` if `None`), reject pending-deletion org integrations (`src/sentry/integrations/github/integration.py:457-473`), and query `Integration.objects.get(provider=GitHubIntegrationProvider.key, external_id=installation_id)` (`src/sentry/integrations/github/integration.py:478`):
  1. If `Integration.DoesNotExist`, it MUST fetch `GET https://api.github.com/user/installations` with `Authorization: token {access_token}` from pipeline state (`src/sentry/integrations/github_enterprise/integration.py:374-389`) and call `pipeline.next_step()` only if a returned installation has `str(id) == str(installation_id)`; missing token, non-2xx, parse error, or absent `id` MUST return `error(..., reason="user_installations_mismatch")`.
  2. If `OrganizationIntegration.objects.filter(integration=integration).exists()`, it MUST return `error(..., reason="installed_on_another_org")`.
  3. Otherwise, it MUST verify `integration.status == ObjectStatus.ACTIVE` and compare `auth_id = pipeline.fetch_state("github_authenticated_user_id")` against `sender_id = integration.metadata.get("sender", {}).get("id")`, calling `pipeline.next_step()` only when both are non-`None` and `str(auth_id) == str(sender_id)`, else returning `error(..., reason="sender_mismatch")` (`src/sentry/integrations/github/integration.py:493-507`).
  - *Given* an unclaimed `Integration` or a missing `Integration` row, *When* `GitHubInstallation.dispatch` runs, *Then* `pipeline.next_step()` executes only when numeric `sender.id` or `GET /user/installations` confirms ownership.

## Non-Functional Requirements
- **Reliability**: 0 unhandled 5xx responses when GitHub OAuth token, `/user`, or `/user/installations` endpoints return non-2xx or malformed bodies, or when `Integration.metadata` lacks `"sender"`.
- **Security & Privacy**: OAuth `access_token` is Restricted data; it MUST only reside in ephemeral Redis pipeline state (`EXPIRATION_TTL = 600s`, `src/sentry/utils/session_store.py:8`) and MUST NOT be written to `Integration.metadata` or logs.
- **Accessibility**: N/A: No UI templates or frontend components are modified.
- **i18n**: User-facing error strings MUST use `gettext_lazy` (`_`) (`src/sentry/integrations/github/integration.py:113-121,141`).
- **Performance & Cost**: Adds at most 3 outbound GitHub HTTP requests per setup attempt (`POST /login/oauth/access_token`, `GET /user`, and conditional `GET /user/installations`).

## Invariants & Architecture Compliance
- All views and models execute in Control Silo (`@control_silo_test` in `tests/sentry/integrations/github/test_integration.py:84`).
- `get_document_origin(org)` (`src/sentry/integrations/github/integration.py:149-152`) preserves customer-domain `postMessage` origin scoping.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture §1–§2**: Changes remain isolated inside the `github` integration slice (`src/sentry/integrations/github/integration.py`).
- **S-02 Coding Practices §1.1 (SRP), §3 (File-Size Limits), & §5 (Error Handling)**: Boundary HTTP calls (`safe_urlopen`, `get_user_info`, `/user/installations`) and metadata lookups catch exceptions at the boundary (`02 Coding Practices §5`). `integration.py` (507 lines) and `test_integration.py` (1,112 lines) exceed the 250-line default before this diff (`02 Coding Practices §3`).
- **S-03 Documentation §5**: Inline comments document non-obvious security checks (`src/sentry/integrations/github/integration.py:411,492,500`).

## Standards & Compliance
- **Security**: Remediates CWE-639 (Authorization Bypass Through User-Controlled Key) and CWE-352 (OAuth CSRF per RFC 6749 §10.12).

## Unverified Claims
- **UC-1 (OAuth Token Response Format)**: `OAuthLoginView` (`src/sentry/integrations/github/integration.py:426-427`) parses `https://github.com/login/oauth/access_token` purely via `parse_qsl`. *Verification check*: Covered by `responses` unit tests for form-encoded and malformed/empty bodies before merge.

## Test Plan
Control-silo tests in `tests/sentry/integrations/github/test_integration.py` (updating `_stub_github` at `:123` to return `{"id": 1, "login": "octocat"}` and `/user/installations` stubbing, and `assert_setup_flow` at `:226-261` to read `state` from `Location`):
1. `test_basic_flow` & `test_user_installations_ownership_check`: Verifies `Integration.DoesNotExist` succeeds when `GET /user/installations` contains `self.installation_id` and returns `error()` when absent or non-200.
2. `test_oauth_invalid_state` & `test_oauth_upstream_failures`: Verifies mismatched `state`, failing token exchange, and failing `/user` calls return `error()` and log `github.install.error`.
3. `test_github_external_install_user_match` & `test_github_user_mismatch`: Verifies webhook-created `Integration` succeeds when `sender.id == 1` and fails with `error()` when `sender.id != 1` or when `metadata` has no `"sender"`.
4. `test_installation_not_found`: Uses valid dynamic `state` from `self.init_path` to reach `/app/installations/{id}` 404 (`src/sentry/integrations/github/integration.py:354-356`) and asserts `b"The GitHub installation could not be found."`.
5. `test_provider_scoped_integration_lookup`: Plants an `Integration(provider="gitlab", external_id=self.installation_id)` and verifies GitHub setup is not blocked or matched against it.
6. `test_github_installed_on_another_org` & `test_github_prevent_install_until_pending_deletion_is_complete`: Updated to read dynamic `state` from `Location`.

## Traceability
- **FR-1, FR-2, FR-3** → `test_basic_flow`, `test_oauth_invalid_state`, `test_oauth_upstream_failures`.
- **FR-4** → `test_user_installations_ownership_check`, `test_github_external_install_user_match`, `test_github_user_mismatch`, `test_installation_not_found`, `test_provider_scoped_integration_lookup`, `test_github_installed_on_another_org`, `test_github_prevent_install_until_pending_deletion_is_complete`.

## Observability & Operability
- `error()` (`src/sentry/integrations/github/integration.py:129-146`) MUST call `logger.warning("github.install.error", extra={"reason": reason, "organization_id": org.organization.id if org else None})`.
- **Runbook**: On `github.install.error` spikes, inspect `reason` tag and verify `github-app.client-id` / `github-app.client-secret` options (`src/sentry/identity/github/provider.py:35-39`).

## Rollout, Flagging & Rollback
- **Rollout**: Standard Control Silo deploy; pipeline signature change invalidates in-flight 10-minute Redis setup sessions (`src/sentry/pipeline/base.py:133,146-152`).
- **Rollback**: Revert commit to restore `[GitHubInstallation()]`.

## Dependencies & Supply Chain
N/A: No new dependencies introduced.

# Executive Summary
This change adds `OAuthLoginView` ahead of `GitHubInstallation` to verify that the user claiming a GitHub App installation owns the installing GitHub account. **Do not ship as-is.** Before merge, the author must: (1) fail closed when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`) by verifying `installation_id` against `GET /user/installations` with the pipeline-bound OAuth token; (2) replace the static `pipeline.signature` OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`) with a bound `secrets.token_hex()` token, URL-encode redirect params, and bind `request.subdomain`; (3) compare immutable numeric `id` (`str(auth_user_id) == str(sender_id)`) safely and fail closed when `sender` is missing (`src/sentry/integrations/github/integration.py:500-505`); (4) filter `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`src/sentry/integrations/github/integration.py:478,494`); (5) catch `safe_urlopen` and `get_user_info` exceptions (`src/sentry/integrations/github/integration.py:423,434`) and log a `reason` code in `error()`; and (6) fix `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) and add tests for all allow/deny and failure paths.

=== S21 (council review summary, finding credited to Chief Engineer) ===
1. **Users who never reach the sender check are not verified at all, so the protection is fail-open.** (`src/sentry/integrations/github/integration.py:481-482`)  
   At `src/sentry/integrations/github/integration.py:481-482`, if `Integration.DoesNotExist` is raised, the code calls `pipeline.next_step()` without any identity check. `build_integration` (`integration.py:351-356`) then fetches `/app/installations/{id}` with the app's JWT, and that call succeeds for any `installation_id` the app owns.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
2. **The OAuth `state` provides no CSRF protection.** (`integration.py:402`)  
   `integration.py:402,412` uses `pipeline.signature` as the state. I recomputed `md5("…OAuthLoginView" + "…GitHubInstallation")` locally and got `9cae5e88803f35ed7970fc131e6e65d3`. That is a constant anyone can compute from the public source, and the tests hard-code it (`test_integration.py:235,242,338,445,707,737`).
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
3. **Reinstalling after removing an org's integration crashes with `KeyError`.** (`integration.py:376-377`)  
   Integrations built through the in-Sentry pipeline get `metadata["sender"]` only `if state.get("sender")` (`integration.py:376-377`), and the OAuth step never binds `sender`. So when an Integration still exists but its `OrganizationIntegration` has been deleted, `integration.metadata["sender"]["login"]` at `integration.py:503` raises a `KeyError`, which surfaces as a 500. The only test of this area deletes the whole `Integration` first (`test_integration.py:360-366`), so it never reaches this path.
   _Chief Engineer, round 1_

=== S24 (council review summary, finding credited to Chief Engineer) ===
4. **The legitimate external-install success path has no test.** (`test_integration.py:399-455`)  
   No test covers "existing unclaimed Integration, `sender.login` matches the OAuth user → success". `test_github_user_mismatch` (`test_integration.py:399-455`) covers only the rejection. That leaves the main legitimate flow (direct install from GitHub, then claiming it in Sentry) unpinned. **Required:** add that test and trace it to FR-4.
   _Chief Engineer, round 1_

=== S25 (council review summary, finding credited to Chief Engineer) ===
5. **`test_installation_not_found` no longer tests what its name says, and the draft gets one fact about it wrong.** (`test_integration.py:379-396`)  
   The test (`test_integration.py:379-396`) now reaches the state-mismatch branch, because `setUp` initializes the pipeline (`src/sentry/testutils/cases.py:1178-1193`). The 404 branch at `integration.py:354-356` is no longer covered. I agree with the draft's proposed fix.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
