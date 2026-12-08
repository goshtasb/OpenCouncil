# Product Brief

## Executive Summary
This change attempts to close a critical security vulnerability where an unauthorized Sentry organization could hijack an external GitHub App installation by supplying an unverified `installation_id`. The proposed mechanism introduces an OAuth identity verification step (`OAuthLoginView`) before completing installation linking (`GitHubInstallation`). However, the implementation is critically flawed: it bypasses validation entirely when a webhook is delayed or missing, employs a static, predictable OAuth state token that provides zero CSRF protection, and introduces unhandled 500 crash vectors on common network and metadata lookups.

## Problem Statement & Impact
When a user installs the Sentry GitHub App on GitHub, a webhook creates an `Integration` record in Sentry. Historically, any authenticated user in any Sentry organization could link that `installation_id` to their organization via `/settings/<org>/integrations/github/setup/?installation_id=<id>`. This allowed installation hijacking and repository enumeration across tenants. The PR attempts to bind the installer's identity, but its failure to enforce verification when `Integration.DoesNotExist` occurs leaves the exploit open to race conditions and webhook suppression.

## Solution & Scope
- **In Scope**: Injecting `OAuthLoginView` into `GitHubIntegrationProvider.get_pipeline_views()`; authenticating the user via GitHub OAuth; comparing `github_authenticated_user` against `integration.metadata["sender"]["login"]`; rendering `sentry/integrations/github-integration-failed.html` on verification failure.
- **Out of Scope**: Changes to GitHub App permissions or scopes; redesigning `InstallationEventWebhook`; multi-organization installation linking.

## User Journeys & Jobs-to-be-Done
- **JTBD 1 (Legitimate Administrator)**: When I install the Sentry GitHub App for my GitHub organization, I want Sentry to verify my GitHub user identity against the app installer so that my integration cannot be claimed by another Sentry tenant.
- **JTBD 2 (Attacker Hijack Attempt)**: When a malicious user attempts to link an `installation_id` initiated by a different GitHub user, Sentry MUST block the association and display an invalid installation request error.

## Success Metrics
- **North Star Metric**: 100% of GitHub App installations linked to Sentry are verified against the authentic GitHub installer (0 unauthorized linkings).
- **Guardrail Metrics**: Installation completion rate for authentic installers >= 99.5%; p95 pipeline step latency <= 800ms; 0 unhandled 500 exceptions in `OAuthLoginView` and `GitHubInstallation`.
- **Instrumentation**: Telemetry counter `metrics.incr("integrations.github.oauth_verification.*")` tracking `success`, `mismatch`, and `error`.

## Risks & Mitigations
- **Race Condition / Webhook Latency**: If the pipeline completes before GitHub delivers the `installation:created` webhook, `Integration.DoesNotExist` causes silent bypass. *Mitigation*: Hard-block pipeline progression until `Integration` exists or query the GitHub API directly using app JWT credentials.
- **OAuth CSRF Vulnerability**: Using a static MD5 hash as OAuth `state` enables session hijacking and login CSRF. *Mitigation*: Generate and validate an ephemeral, cryptographically random nonce in the session.
- **Unhandled 500 Crashes**: Missing `metadata["sender"]` or upstream GitHub API timeouts trigger unhandled exceptions. *Mitigation*: Defensive dictionary access and explicit `RequestException`/`HTTPError` handling.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Ruling (Mandatory)**: DO NOT SHIP. The pull request contains severe security bypasses and reliability regressions.
- **Chief Architect Ruling (Absence Semantics)**: Absence of an `Integration` record MUST NOT default to success. If an installation cannot be authenticated against a verified sender, linkage MUST be rejected.

# PRD

## Verified Baseline
- **Base Commit**: `10cf8a43a9e1aaea96b7bbe7e3d211db44d96a1c` (main).
- **Active Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236` (PR branch).
- **Modified Files**: `src/sentry/integrations/github/integration.py`, `src/sentry/web/frontend/pipeline_advancer.py`, `tests/sentry/integrations/github/test_integration.py`.
- **Dependencies**: Django 4.2+, `requests`, `sentry.http`, `sentry.identity.github.GitHubIdentityProvider`.

## Functional Requirements
- **FR-1 (OAuth Pipeline Step)**: Sentry MUST execute `OAuthLoginView` before `GitHubInstallation` in `GitHubIntegrationProvider.get_pipeline_views()`.
  - *Given* an installation flow initiated in Sentry, *When* `OAuthLoginView.dispatch()` executes without a `state` parameter, *Then* it MUST redirect to `ghip.get_oauth_authorize_url()` with client ID, state nonce, and redirect URI.
- **FR-2 (Cryptographic OAuth State)**: Sentry MUST generate a cryptographically random, per-session OAuth `state` nonce and validate it upon callback.
  - *Given* an OAuth callback, *When* `request.GET.get("state")` does not match the session nonce, *Then* Sentry MUST reject the request via `error(request, self.active_organization)`.
- **FR-3 (Sender Identity Verification)**: Sentry MUST verify that the authenticated GitHub user matches the user who installed the app on GitHub.
  - *Given* `Integration` exists and contains `metadata["sender"]["login"]`, *When* `pipeline.fetch_state("github_authenticated_user") != integration.metadata["sender"]["login"]`, *Then* Sentry MUST reject the request with `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST`.
- **FR-4 (Strict Rejection on Missing Integration)**: Sentry MUST NOT proceed if the `Integration` record does not exist.
  - *Given* `Integration.objects.get(external_id=installation_id)` raises `Integration.DoesNotExist`, *When* `GitHubInstallation.dispatch()` runs, *Then* Sentry MUST return `error(request, self.active_organization)`, and MUST NOT call `pipeline.next_step()`.
- **FR-5 (Defensive Error Handling)**: Sentry MUST safely handle missing metadata and external API errors.
  - *Given* an upstream network timeout or 4xx/5xx from GitHub `/login/oauth/access_token` or `/user`, *When* `safe_urlopen` or `get_user_info` fails, *Then* Sentry MUST catch the exception and render `error(request, self.active_organization)` instead of an unhandled HTTP 500.

## Non-Functional Requirements
- **Performance Budget**: Token exchange and local validation p95 latency MUST NOT exceed 800ms (excluding GitHub network latency).
- **Security & Compliance**: MUST comply with RFC 6749 §10.12 (OAuth CSRF Protection) and OWASP A01:2021 (Broken Access Control).
- **Reliability**: 0 unhandled `KeyError`, `TypeError`, or `RequestException` errors. Error budget: < 0.1% failure for valid requests.
- **Accessibility**: Rejection views MUST conform to WCAG 2.2 AA.
- **Internationalization (i18n)**: All user-facing error text MUST use `gettext_lazy` (`_()`).
- **Cost Envelope**: N/A: Negligible compute and no additional storage overhead.

## Invariants & Architecture Compliance
- **Single-Org Invariant**: An external GitHub App installation external ID MUST NOT be linked to more than one Sentry organization.
- **Vertical Slice Architecture**: Integration pipeline views MUST remain encapsulated within `sentry.integrations.github`.

## Engineering Standards Compliance
- **00 Manifest & 02 Coding Practices §3 (File Limits)**: `src/sentry/integrations/github/integration.py` is 507 lines (violating the 250-line standard). Adding `OAuthLoginView` directly to this file without extraction or top-line justification violates S-02 §3.
- **02 Coding Practices §1.2 (Open/Closed Principle)**: The diff in `src/sentry/web/frontend/pipeline_advancer.py#L40` removes the extensible `FORWARD_INSTALL_FOR = ["github"]` collection and hardcodes `provider_id == "github"`, violating OCP.
- **02 Coding Practices §5 (Error Handling)**: Uncaught `HTTPError` from `get_user_info()` and unchecked dict lookups on `integration.metadata["sender"]` violate boundary exception handling requirements.

## Standards & Compliance
- **Security**: Insecure OAuth state parameter (`pipeline.signature`) violates RFC 6749 §10.12.
- **Rollback Safety**: Pure application logic; no database migrations or schema alterations. Rollback is instant via `git revert c340b159`.

## Test Plan
- **Test-1 (Missing Integration Rejection)**: Invoke `GitHubInstallation.dispatch` with an unknown `installation_id`. Verify it returns `error()` (repro test for the line 481-482 bypass).
- **Test-2 (OAuth CSRF Rejection)**: Provide an invalid or mismatched `state` parameter in OAuth callback; verify immediate rejection.
- **Test-3 (Sender Mismatch Rejection)**: Setup `Integration` with `sender: attacker` and authenticated user `victim`; verify dialog error.
- **Test-4 (Defensive Metadata Handling)**: Test integration missing `"sender"` key in `metadata`; verify graceful error page rather than `KeyError`.
- **Test-5 (GitHub API Outage Handling)**: Mock `500 Internal Server Error` from `api.github.com/user`; verify graceful error page rather than unhandled exception.

## Traceability
- FR-1 -> `tests/sentry/integrations/github/test_integration.py#test_installation_with_customer_domain_has_dialog_success`
- FR-2 -> `test_oauth_state_csrf_rejection` *(Missing in PR)*
- FR-3 -> `tests/sentry/integrations/github/test_integration.py#test_github_user_mismatch`
- FR-4 -> `test_missing_integration_rejection` *(Missing in PR; currently broken in code)*
- FR-5 -> `test_defensive_metadata_and_network_handling` *(Missing in PR)*

## Observability & Operability
- **Telemetry**: Add `metrics.incr("integrations.github.oauth_verification.success")`, `mismatch`, and `error`.
- **Logging**: Emit `logger.warning("github.installation.sender_mismatch", extra={...})` on rejection.
- **Alerting**: Alert when `oauth_verification.error` exceeds 10 events/minute.
- **Runbook**: N/A: Standard OAuth troubleshooting runbook applies.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: Canary deploy behind organization feature flag `organizations:github-oauth-verification`.
- **Kill-Switch**: Disable feature flag to bypass `OAuthLoginView` if GitHub API experiences degradation.
- **Rollback**: Revert commit `c340b1595312e9f1e2d03fca2ad9988bc72bb236`.

## Dependencies & Supply Chain
- N/A: No new external packages or licenses introduced.

## Unverified Claims
- **Claim**: Commit message claims "GitHub OAuth Security Enhancement".
  - *Status*: Unverified & False. The check is completely bypassed when `Integration` is not yet saved (`integration.py#L481`).
  - *Verification Check*: Add test asserting that `installation_id` absent from DB is rejected, not advanced.

# Executive Summary

## Synthesis & Strategic Context
Closing the GitHub integration hijacking vector is a critical security imperative. However, PR `c340b159` fails to achieve its security objective while introducing regressions and unhandled 500 error paths into the integration flow.

## Chief Engineer Objections (Codebase Citations)
1. **Critical Security Bypass (`src/sentry/integrations/github/integration.py#L481-L482`)**:
   In `GitHubInstallation.dispatch()`, `Integration.objects.get(external_id=installation_id)` raises `Integration.DoesNotExist` when the webhook has not arrived. Lines 481-482 catch this and execute `return pipeline.next_step()`. This completely bypasses lines 501-505, allowing attackers to link arbitrary installations by racing or dropping webhooks. Furthermore, lines 493-498 are dead code for missing integrations.
2. **Insecure Static OAuth CSRF State (`src/sentry/integrations/github/integration.py#L401-L413`)**:
   `OAuthLoginView` uses `state = pipeline.signature`. In `src/sentry/pipeline/base.py#L133`, `pipeline.signature` is computed as `md5_text(*pipe_ids).hexdigest()`. This is a static, deterministic MD5 hash of class names (`9cae5e88803f35ed7970fc131e6e65d3`) shared across all sessions and users. It provides zero entropy and violates RFC 6749 §10.12.
3. **Unhandled KeyError Crashes (`src/sentry/integrations/github/integration.py#L501-L504`)**:
   `integration.metadata["sender"]["login"]` assumes `"sender"` and `"login"` always exist. For pre-existing or malformed integration metadata, this raises unhandled `KeyError` 500 server errors.
4. **Unhandled HTTP & Network Exceptions (`src/sentry/integrations/github/integration.py#L423, L434`)**:
   `safe_urlopen` (line 423) and `get_user_info` (line 434, which executes `resp.raise_for_status()`) are outside exception handling blocks. Transient network errors or invalid credentials crash the request with a 500 error.
5. **Open/Closed Architectural Regression (`src/sentry/web/frontend/pipeline_advancer.py#L40-L45`)**:
   The PR deletes `FORWARD_INSTALL_FOR = ["github"]` and replaces it with hardcoded `provider_id == "github"`, violating S-02 §1.2.
6. **File Size Violations (`src/sentry/integrations/github/integration.py#L1-L507`)**:
   `integration.py` is 507 lines, more than double the 250-line standard in S-02 §3, and includes no top-line justification comment.

## Chief Architect Ruling
**RULING: DO NOT SHIP (REJECTED).**
The PR MUST NOT be merged in its current state. The author must address all six Chief Engineer objections before re-submission:
1. Block advancement on `Integration.DoesNotExist` or fetch the installation owner directly from GitHub via App JWT.
2. Replace `pipeline.signature` with an ephemeral, cryptographically secure random session token.
3. Use defensive dictionary access (`.get("sender", {}).get("login")`).
4. Catch `RequestException` and `HTTPError` around token exchange and user info endpoints.
5. Restore `FORWARD_INSTALL_FOR` in `pipeline_advancer.py`.
6. Extract `OAuthLoginView` to a dedicated module to adhere to S-02 §3.
