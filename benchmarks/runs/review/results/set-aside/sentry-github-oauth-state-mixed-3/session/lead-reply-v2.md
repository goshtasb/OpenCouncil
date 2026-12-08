# Response to Objections

1. **Objection 1 & Ruling 1 / R1 (Fail-open `Integration.DoesNotExist` branch)**: **Adopted**. Updated Problem Statement, Scope, Risks, Key Assumptions, FR-3, FR-4, and Test Plan. `OAuthLoginView` MUST bind the OAuth `access_token` in pipeline state only (never `Integration.metadata` or logs). When `Integration.objects.get(provider=GitHubIntegrationProvider.key, external_id=installation_id)` raises `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), `GitHubInstallation.dispatch` MUST query `GET https://api.github.com/user/installations` with `Authorization: token {access_token}` (mirroring `src/sentry/integrations/github_enterprise/integration.py:374-389`) and call `pipeline.next_step()` only if a returned installation has `str(id) == str(installation_id)`; missing token, non-2xx, parse failure, or absent `id` MUST return `error()` and create no `OrganizationIntegration`, pinned by `responses` tests for matching and non-matching payloads. Removed UC-1.
2. **Objection 2 & Ruling 2 (Static OAuth `state` & missing `subdomain` binding)**: **Adopted**. Updated FR-2, FR-3, and Test Plan to require a per-attempt `secrets.token_hex()` bound via `pipeline.bind_state("state", state)` and verified via `request.GET.get("state") == pipeline.fetch_state("state")` (`src/sentry/identity/oauth2.py:245-254,325`), `pipeline.bind_state("subdomain", request.subdomain)` when `request.subdomain` is present, URL-encoded authorize query parameters, and tests that parse `state` from the redirect `Location` (`tests/sentry/integrations/github/test_integration.py:235,242,338,445,707,737`).
3. **Objection 3 & Ruling 3 (`KeyError` on missing `sender` metadata)**: **Adopted**. Updated FR-4 and Test Plan so `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:500-505`) safely reads `pipeline.fetch_state("github_authenticated_user_id")` and `integration.metadata.get("sender", {}).get("id")`, returning `error()` unless both are non-`None` and equal as strings, plus a test for an `ACTIVE` `Integration` with no `OrganizationIntegration` and no `sender`.
4. **Objection 4 & Ruling 4 (Unhandled HTTP/parse errors in `OAuthLoginView`)**: **Adopted**. Updated FR-3, Engineering Standards Compliance (`02 Coding Practices §5`), and Test Plan to wrap `safe_urlopen` (`src/sentry/integrations/github/integration.py:423`) and `get_user_info` (`src/sentry/integrations/github/integration.py:434`, `src/sentry/identity/github/provider.py:16`) in `try/except Exception` blocks returning `error()`, with `responses` tests for failing token and `/user` calls.
5. **Objection 5 & Ruling 5 (Missing test for external-install allow path)**: **Adopted**. Added `test_github_external_install_user_match` to Test Plan and Traceability (FR-4) covering an unclaimed `Integration` whose `sender.id` matches the OAuth `/user` `id`, asserting `assertDialogSuccess` and `OrganizationIntegration` creation.
6. **Objection 6 & Ruling 6 (`test_installation_not_found` defect & false MD5 origin claim)**: **Adopted**. Removed the false origin claim for `ddd023d87a913d5226e2a882c4c4cc05`. Required `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) to follow a valid `state` into the `/app/installations/{installation_id}` 404 (`src/sentry/integrations/github/integration.py:354-356`) and assert `"The GitHub installation could not be found."`, moving the invalid-state check to `test_oauth_invalid_state`.
7. **Objection 7 & Ruling 7 (Unscoped `Integration.objects.get` lookups)**: **Adopted**. Updated FR-4 and Test Plan so both `Integration.objects.get` calls (`src/sentry/integrations/github/integration.py:478,494`) filter `provider=GitHubIntegrationProvider.key`, with a test planting another provider on the same `external_id`.
8. **Objection 8 & Ruling 8 (Mutable `login` comparison instead of `id`)**: **Adopted**. Updated FR-3, FR-4, and Test Plan to bind `authenticated_user_info["id"]` from `GET /user` (`src/sentry/identity/github/provider.py:50`), include `"id"` in `_stub_github` (`tests/sentry/integrations/github/test_integration.py:123`), and compare `str(auth_user_id) == str(sender_id)` against `integration.metadata.get("sender", {}).get("id")` (`src/sentry/integrations/github/webhook.py:205`).
9. **Objection 9 & Ruling 9 (Uninstrumented metrics/NFRs, `error()` logging, and FR-5 removal)**: **Adopted**. Removed uninstrumented latency, availability, guardrail, unauthorized-binding, and alert figures; marked WCAG `N/A` (no UI changes). Required `error()` (`src/sentry/integrations/github/integration.py:129-146`) to emit `logger.warning("github.install.error", extra={"reason": reason, ...})` tested in `test_integration.py`. Removed FR-5 because no `PipelineAdvancerView` test for `setup_action="install"` exists in the repository and `src/sentry/web/frontend/pipeline_advancer.py:40-48` only inlines `FORWARD_INSTALL_FOR`.

=== REVISED DOCUMENT ===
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