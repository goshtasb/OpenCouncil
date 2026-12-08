# Product Brief

### Problem Statement & Impact
Prior to this change, Sentry's GitHub integration setup permitted any authenticated Sentry user possessing a GitHub App `installation_id` to link that GitHub installation to their Sentry organization ([src/sentry/integrations/github/integration.py#L475-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L475-L482)). An attacker discovering or guessing an active installation ID could hijack an external organization's GitHub App installation into an unauthorized Sentry tenant. This change aims to bind GitHub App installation linking to the specific GitHub identity that initiated the app installation.

### Solution & Scope
- **In Scope**:
  - Prepend an OAuth authorization step (`OAuthLoginView`) to the GitHub integration pipeline ([src/sentry/integrations/github/integration.py#L343-L440](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L343-L440)).
  - Capture and verify the authenticated GitHub user login against `integration.metadata["sender"]["login"]` recorded during installation webhooks ([src/sentry/integrations/github/integration.py#L500-L506](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L500-L506)).
  - Render a standardized error dialog upon authentication or verification failure ([src/sentry/integrations/github/integration.py#L129-L146](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L129-L146)).
- **Explicitly Out of Scope**:
  - Re-architecting multi-tenant or organization-wide GitHub App sharing across multiple Sentry orgs.
  - Adding GitHub Organization membership checks (e.g. allowing any GitHub org admin to complete linking).

### User Journeys & Jobs-to-be-Done
- **JTBD**: As a Sentry Organization Owner, I want to install and link our GitHub organization repositories to Sentry so that commits and alerts sync securely, without exposing our GitHub installation to hijacking by third parties.
- **Journey 1 (In-App)**: User initiates install from Sentry settings -> redirects to GitHub OAuth authorize -> completes OAuth -> redirects to GitHub App install -> completes install on GitHub -> returns to Sentry -> Sentry validates matching user -> integration activates.
- **Journey 2 (GitHub-Initiated)**: User installs GitHub App directly on GitHub -> redirected to Sentry org-picker (`pipeline_advancer.py#L40-L49`) -> selects Sentry org -> completes OAuth verification -> Sentry validates matching user -> integration activates.

### Success Metrics
- **North Star Metric**: 0% unauthorized GitHub installation hijackings.
- **Guardrail Metrics**:
  - GitHub integration setup success rate MUST remain >= 98.5% for legitimate installers.
  - Setup flow latency p95 MUST stay <= 3.5s (excluding external user interaction on github.com).
  - Integration error dialog rate due to sender mismatch MUST be tracked via `github.integration.setup_sender_mismatch`.

### Risks & Mitigations
- **Risk 1: Multi-Admin Lockout**: If Admin A installs the GitHub App on GitHub, Admin B cannot link it in Sentry even if both are owners of both organizations.
  - *Mitigation*: Surface explicit UI guidance indicating the specific GitHub handle required to complete setup.
- **Risk 2: Webhook Latency Race**: If the user redirect completes before GitHub's `installation.created` webhook arrives, `Integration.DoesNotExist` is encountered.
  - *Mitigation*: The pipeline MUST NOT bypass verification or fail silently when records are absent; it must poll or await record availability.

### Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `integration.metadata["sender"]["login"]` is always present on valid GitHub App installation events via `InstallationEventWebhook` ([src/sentry/integrations/github/webhook.py#L201-L210](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L201-L210)).
- **Architect Ruling 20261115-01**: The integration setup pipeline MUST reject unverified requests; shipping with pseudo-CSRF state tokens or silent bypass paths is prohibited.

---

# PRD

### Verified Baseline
- **Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236` (derived from `10cf8a43`).
- **Modified Files**:
  - `src/sentry/integrations/github/integration.py` (+159 lines, -38 lines)
  - `src/sentry/web/frontend/pipeline_advancer.py` (+4 lines, -7 lines)
  - `tests/sentry/integrations/github/test_integration.py` (+127 lines, -6 lines)
- **External Dependencies**: Django 4.2+, Requests / `sentry.http`, GitHub REST & Apps API.

### Functional Requirements
- **FR-1 (OAuth Gatekeeper)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` ([src/sentry/integrations/github/integration.py#L343-L344](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L343-L344)).
  - *Given* a user starting GitHub integration setup, *When* `OAuthLoginView.dispatch` executes without `state` in `request.GET`, *Then* it MUST redirect to `GitHubIdentityProvider.get_oauth_authorize_url()`.
- **FR-2 (OAuth CSRF State Validation)**:
  - *Given* an OAuth callback from GitHub, *When* `request.GET.get("state")` does not match a cryptographically random, per-session state bound to the pipeline, *Then* the system MUST abort and render `error(request, org)`.
  - *Defect in PR*: PR uses `state = pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)). `pipeline.signature` is a static MD5 hash of class names ([src/sentry/pipeline/base.py#L132-L134](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/pipeline/base.py#L132-L134)), providing 0 bits of per-session entropy and violating RFC 6749 §10.12.
- **FR-3 (Identity Token Exchange & Retrieval)**:
  - *Given* a valid OAuth authorization code, *When* exchanged with GitHub via `safe_urlopen`, *Then* the pipeline MUST query `/user` via `get_user_info()` and bind `github_authenticated_user` to pipeline state ([integration.py#L415-L439](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L415-L439)).
  - *Given* any HTTP or network failure during token exchange or user lookup, *When* an exception is raised, *Then* the view MUST catch the exception, log with context, and render a user-friendly error response instead of throwing HTTP 500.
- **FR-4 (Sender Identity Verification)**:
  - *Given* an existing `Integration` for `installation_id`, *When* `pipeline.fetch_state("github_authenticated_user")` does NOT match `integration.metadata.get("sender", {}).get("login")`, *Then* the pipeline MUST return `error(request, org)` ([integration.py#L500-L506](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L500-L506)).
  - *Defect in PR*: `integration.metadata["sender"]["login"]` crashes with `KeyError: 'sender'` if metadata lacks the sender key.
  - *Defect in PR*: Lines 481-482 (`except Integration.DoesNotExist: return pipeline.next_step()`) completely bypass sender verification if the webhook has not finished processing when the user returns.

### Non-Functional Requirements
- **Security**: OAuth `state` MUST be generated using `secrets.token_hex()` per session and validated with constant-time comparison, matching `sentry.identity.oauth2.OAuth2LoginView` ([src/sentry/identity/oauth2.py#L245](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L245)).
- **Reliability & Availability**: Unhandled exceptions in HTTP calls MUST NOT cause HTTP 500 crashes; error budget impact MUST be 0.
- **Performance**: Additional OAuth round-trip MUST complete within <= 1,000ms latency envelope at p95.
- **Accessibility & i18n**: All error strings MUST be wrapped in `gettext_lazy` (`_()`) ([integration.py#L116-L118](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L116-L118)). Error modal MUST comply with WCAG 2.2 AA contrast standards.
- **Cost**: Zero incremental cloud infrastructure cost.

### Invariants & Architecture Compliance
- **Vertical Slice Boundaries (S-01 §2)**: GitHub integration components must remain self-contained within `src/sentry/integrations/github/`.
- **Pipeline Contract**: View transitions MUST advance monotonically via `pipeline.next_step()` or terminate via `pipeline.finish_pipeline()` / `error()`.

### Engineering Standards Compliance
- **00 Manifest §Guiding Principles & S-02 §3 (File Size Limits)**:
  - `src/sentry/integrations/github/integration.py` exceeds 250 lines (now 507 lines). This PR expands it by ~60 lines without adding the mandatory top-of-file exception comment or splitting `OAuthLoginView` into a dedicated file.
- **S-02 §1 (Single Responsibility & DRY)**:
  - `OAuthLoginView` reimplements token exchange logic already existing in `sentry.identity.oauth2.OAuth2CallbackView` ([src/sentry/identity/oauth2.py#L259-L350](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L259-L350)), violating ISP and DRY.
- **S-02 §5 (Error Handling)**:
  - Network boundary calls `safe_urlopen` and `get_user_info` lack try/catch and structured logging.

### Standards & Compliance
- **OAuth 2.0 Compliance**: RFC 6749 §10.12 (CSRF mitigation). The current PR implementation is non-compliant.
- **Data Classification**: Access token handling is classified as Confidential Auth Credential; tokens MUST NOT be logged to Sentry or datadog telemetry.

### Test Plan
- **Repro & Unit Tests**:
  - `test_oauth_state_validation`: Verify random token state prevents CSRF replay.
  - `test_github_user_mismatch`: Verify sender mismatch renders `github-integration-failed.html` ([tests/sentry/integrations/github/test_integration.py#L399-L455](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L399-L455)).
  - `test_missing_sender_metadata`: Verify graceful error when `integration.metadata` lacks `"sender"`.
  - `test_webhook_race_integration_does_not_exist`: Verify that an uncreated `Integration` does not bypass verification.
- **Regression Tests**:
  - `test_installation_not_found`: MUST restore original assertion testing GitHub API 404 ([test_integration.py#L379-L397](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L379-L397)) instead of falsifying input with invalid state.

### Traceability
| Requirement | Component | Verification Test |
| :--- | :--- | :--- |
| FR-1 (OAuth Redirect) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_installation_flow` |
| FR-2 (CSRF State) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_oauth_state_invalid` |
| FR-3 (Token Exchange) | `OAuthLoginView.dispatch` | `GitHubIntegrationTest.test_installation_flow` |
| FR-4 (Sender Mismatch) | `GitHubInstallation.dispatch` | `GitHubIntegrationTest.test_github_user_mismatch` |

### Observability & Operability
- **Metrics**:
  - `github.oauth.started` (counter)
  - `github.oauth.completed` (counter)
  - `github.oauth.error` (counter, tag `error_type`)
  - `github.installation.sender_mismatch` (counter)
- **Runbook**: If `github.installation.sender_mismatch` spikes, inspect GitHub organization app permissions or notify users of multi-account linking constraints.

### Rollout, Flagging & Rollback
- **Rollout**: Gate pipeline changes behind feature flag `organizations:github-oauth-verification`.
- **Kill Switch**: Disabling flag reverts pipeline views to `[GitHubInstallation()]`.
- **Rollback**: Revert commit `c340b1595312e9f1e2d03fca2ad9988bc72bb236`. No database schema migrations were added.

### Dependencies & Supply Chain
- N/A: No new external packages or supply chain dependencies introduced in this diff.

### Unverified Claims
- **Claim 1**: `state = pipeline.signature` protects against CSRF.
  - *Verification Check*: Inspecting `src/sentry/pipeline/base.py#L132-L134` proves `pipeline.signature` is a deterministic static constant across all sessions, providing no CSRF protection.
- **Claim 2**: `test_installation_not_found` passes because 404 handling works.
  - *Verification Check*: Inspecting `tests/sentry/integrations/github/test_integration.py#L388-L395` proves the test passes solely due to an intentionally mismatched state string triggering an early abort before the 404 code path is ever reached.

---

# Executive Summary

The PR under review introduces identity verification to prevent GitHub App installation hijacking by requiring an OAuth authorization step before linking installations to a Sentry organization. While the intent is critical for security, **the implementation contains severe architectural and security defects and MUST NOT ship in its current state**:

1. **Pseudo-CSRF Vulnerability**: OAuth `state` validation relies on `pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)), which is a static MD5 hash of class names ([base.py#L132-L134](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/pipeline/base.py#L132-L134)). It provides zero per-session entropy and violates RFC 6749.
2. **Race-Condition Security Bypass**: If the GitHub installation webhook is delayed, `Integration.DoesNotExist` at line 481 catches the exception and immediately invokes `pipeline.next_step()` ([integration.py#L481-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L481-L482)), completely skipping the sender check and allowing the installation to link anyway.
3. **Production 500 Crashes**: `integration.metadata["sender"]["login"]` ([integration.py#L503](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L503)) raises an unhandled `KeyError` if `"sender"` metadata is missing. Additionally, unhandled HTTP exceptions in `safe_urlopen` and `get_user_info` cause 500 server errors.
4. **Mutilated Test Suite**: `test_installation_not_found` was altered to supply an invalid state token ([test_integration.py#L392](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/tests/sentry/integrations/github/test_integration.py#L392)), masking the real 404 test path.

**Council Lead Verdict**: Block merge. Require the developer to adopt proper session-bound `secrets.token_hex()` state, fix the `Integration.DoesNotExist` verification bypass, add defensive metadata checks, and restore original regression tests.
