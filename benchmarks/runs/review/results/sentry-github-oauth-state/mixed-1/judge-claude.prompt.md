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

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 8

=== S3 (Chief Engineer round-01, objection) ===
1. **The OAuth `state` is a fixed value, so it gives no CSRF protection. Verified.** `integration.py:402` sends `state = pipeline.signature`, and `integration.py:413` checks the callback against the same value. `pipeline.signature` is `md5_text(*pipe_ids)` over the module and class names of the views (`src/sentry/pipeline/base.py:132-133`). It is the same for every user and every session. The tests hardcode it as `9cae5e88803f35ed7970fc131e6e65d3` (`tests/.../test_integration.py`, the hunks at +235 and +336), which shows anyone can predict it. An attacker can send a victim to `/extensions/github/setup/?code=<attacker code>&state=9cae5e88…`, and the victim's pipeline then stores the attacker's GitHub login as `github_authenticated_user` (login CSRF, RFC 6749 §10.12). The repository already has the correct pattern: `src/sentry/identity/oauth2.py:245` creates `secrets.token_hex()`, `:252` stores it with `bind_state("state", …)`, and `:325` compares it against `fetch_state("state")`. **Required change:** use that pattern. Update the tests so they read the state from the redirect `Location` instead of hardcoding the md5. Add a test where a wrong state renders the error. The Lead's "constant-time comparison" NFR goes further than the existing `oauth2.py:325`, which uses a plain `!=`. Keep it if you want, but it is not current repository practice.

=== S4 (Chief Engineer round-01, objection) ===
2. **When no Integration exists yet, the identity check is skipped entirely. Verified.** At `integration.py:480-481`, `except Integration.DoesNotExist: return pipeline.next_step()` goes straight to `build_integration`. That function stores `sender` only when it is in the state (`:376-377`). I searched `src/sentry` for `"sender"` and found no `bind_state("sender"…)` anywhere in the pipeline. So if a user reaches setup before GitHub's `installation.created` webhook arrives, the installation is linked with no comparison at all, and the resulting Integration has no `sender`. The draft's fix, "MUST poll or await record availability", is not testable as written: it gives no bound, timeout or failure behaviour. **Required change:** decide in the PRD how a missing Integration is handled. My recommendation: in `OAuthLoginView`, use the user token that is already obtained to check that the authenticated user can access `installation_id` (GitHub `GET /user/installations`). That works whether or not the webhook has arrived. Pin it with `test_installation_before_webhook_requires_user_access`.

=== S5 (Chief Engineer round-01, objection) ===
3. **Integrations without a `sender` crash with KeyError, and the draft does not say what should happen. Verified.** `integration.py:503` reads `integration.metadata["sender"]["login"]` without a guard. Integrations created through the pipeline path (objection 2, and every in-app install made before this change) have no `sender` key. The repository already treats a missing sender as normal: `src/sentry/integrations/github/installation.py:44` checks `if "sender" not in integration.metadata`. Re-linking one of those integrations after its OrganizationIntegration is deleted gives an HTTP 500. **Required change:** the FR must state the outcome: either reject with `error()`, or fall back to the access check from objection 2. Rejecting outright would lock legitimate users out of pre-existing integrations. Add a test for each case.

=== S6 (Chief Engineer round-01, objection) ===
4. **Network failures at the GitHub boundary give HTTP 500s, and the one handler that exists swallows errors without logging. Verified.** `get_user_info` calls `resp.raise_for_status()` (`src/sentry/identity/github/provider.py:16`), and nothing around it at `integration.py:432` catches the error. `safe_urlopen` at `:421` is outside the `try`. The `except Exception: payload = {}` at `:425-426` hides the cause and logs nothing, which breaks 02 Coding Practices §5 (errors handled at system boundaries and logged with context). When `code` is missing, `None` is posted to GitHub (`:417`). **Required change:** catch request and HTTP errors around both calls and log the operation name without the token. Return `error()` early when `code` is missing or GitHub returns an `error` parameter. Add tests for a failed token exchange, a `/user` 401, and a missing code.

=== S7 (Chief Engineer round-01, objection) ===
5. **The check compares the mutable `login` instead of the stable `id`. Verified.** The webhook stores both `sender.id` and `sender.login` (`webhook.py:205-206`). `integration.py:501-503` compares only `login`, with exact case. GitHub logins can be renamed and later taken by someone else. A rename locks out the real installer, and a reclaimed login lets a different person pass the check. **Required change:** compare `authenticated_user_info["id"]` with `metadata["sender"]["id"]`, and bind the id in `OAuthLoginView`.

=== S8 (Chief Engineer round-01, objection) ===
6. **The 404 regression test was emptied. Verified (I confirm the Lead's claim).** `test_installation_not_found` now sends state `ddd023d8…`, which does not match. It fails at the state check (`integration.py:413`), never reaches `build_integration`'s 404 branch (`:355-356`), and no longer asserts "The GitHub installation could not be found." That branch is still reachable through the `DoesNotExist` path. Beyond objections 1-5, the diff has no test for the inactive-integration path (`:497-498`). **Required change:** restore the 404 assertion using a valid state, and add the tests listed in objections 1-5.

=== S9 (Chief Engineer round-01, objection) ===
7. **The draft adds scope the diff doesn't show, and some of it is unmeasurable.** The Operator asked for no invented scope. The diff contains no feature flag `organizations:github-oauth-verification`, no metrics (`github.oauth.*`, `github.integration.setup_sender_mismatch`), no 98.5% success / 3.5s / 1,000ms targets and no WCAG work. None of these names how it would be measured or where the baseline comes from. The kill switch also has an undocumented side effect: switching views changes `pipeline.signature`, so every in-flight pipeline fails `is_valid()` (`base.py:146-151`). **Required change:** move these under "Recommended follow-ups", or keep them only with a named measurement source. Otherwise drop them.

=== S10 (Chief Engineer round-01, objection) ===
8. **Factual errors in the draft's Verified Baseline. Verified.** `git diff --numstat HEAD~1 HEAD` gives integration.py +118/−41 (draft says +159/−38) and the test file +125/−2 (draft says +127/−6). The "Assumption 1" that `sender` is always present is only true for integrations created by the webhook. It is false for pipeline-created ones (objection 3). **Required change:** fix the numbers and restate Assumption 1.

=== S11 (Chief Engineer round-01, notes) ===
Notes (not objections):
- `redirect_uri` is put into the authorize URL without URL-encoding (`integration.py:407`). `urlencode` should be used, as in `oauth2.py:249`.
- `integration.py` is 507 lines with no top-of-file justification (02 Coding Practices §3). Moving `OAuthLoginView` and `error()` into their own module would fix it. This is a review trigger, not a blocker.
- GitHub Enterprise overrides `get_pipeline_views` (`github_enterprise/integration.py:334`), so this change does not affect it.
- `installation.py:56` already returns `sender` to the org picker for a limited time (`INSTALLATION_EXPOSURE_MAX_TIME`). Showing the required GitHub handle (draft Risk 1) would not expose anything new.

=== S12 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 4

Status: I checked the v2 draft against the checkout and finished the reply below. Draft v2 takes on Rulings 1–6 and 8. I confirmed these points myself:
- `oauth2.py:245,252,325` uses `secrets.token_hex()`, `bind_state("state")` and `fetch_state("state")`.
- `webhook.py:202-208` stores `sender.id` and `sender.login`.
- `integration.py:376-377` copies `sender` only when the state carries it.
- `pipeline/base.py:132-133` builds the signature as an MD5 of view class paths.
- `git diff --numstat HEAD~1 HEAD` gives 118/41, 4/7 and 125/2.
- `integration.py` has 507 lines (`wc -l`).

Four problems still change what gets built or how it is tested.

=== S13 (Chief Engineer round-02, objection) ===
1. **The Security requirement and FR-4 contradict each other on storing the user token.** The NFR says "User access tokens MUST NEVER be persisted or logged." But FR-4 needs that token inside `GitHubInstallation.dispatch` to call `GET /user/installations`. That runs on a later HTTP request than `OAuthLoginView`. In Journey 1 the `installation_id` doesn't exist until after OAuth finishes, so the check can't move into the OAuth step. The only state shared across those requests is the pipeline store. That store is `PipelineSessionStore(RedisSessionStore)` (`src/sentry/pipeline/store.py:4`) with `EXPIRATION_TTL = 10 * 60` (`src/sentry/utils/session_store.py:8`), so the token has to sit in Redis. The repository already does this: GitHub Enterprise reads `state["identity"]["data"]["access_token"]` from pipeline state (`src/sentry/integrations/github_enterprise/integration.py:393-394`) and uses it for `/user/installations` (`:374-388`). As written, the PRD can't be built.
   - *Change:* reword the NFR. The token MAY be bound to pipeline state (Redis, 600 s TTL). It MUST NOT be logged, MUST NOT be written to `Integration`, `OrganizationIntegration` or `Identity` metadata, and SHOULD be cleared from state once the check runs.
   - *Test:* assert the final `Integration.metadata` holds no `access_token`.

=== S14 (Chief Engineer round-02, objection) ===
2. **Items Ruling 7 removed are still in the draft.** The Lead's response says the "1,000ms" target was removed, but the NFR list still has "Pipeline view processing overhead MUST stay under 1,000ms", with no measurement and no baseline query. Two success metrics also have no way to be measured from this repository:
   - "0% unauthorized GitHub App installation hijackings"
   - "100% of pipeline boundary HTTP exceptions logged"

   Ruling 7 lets a numeric target back in only with a named baseline query already in the repo.
   - *Change:* delete the Performance NFR. Restate the metrics as test-backed gates: "every FR-2/FR-3/FR-4 failure case renders `error()` with no 500 and logs no token, pinned by the Test Plan tests".

=== S15 (Chief Engineer round-02, objection) ===
3. **"Claim 1" (`GET /user/installations` returns every installation) is unverified, and the only precedent in the repo reads just one page.** The GHE precedent (`github_enterprise/integration.py:374-388`) reads `["installations"]` from one response and ignores pagination. I can't confirm from this repo that page one always contains the target installation. If it doesn't, a valid installer who can see many installations gets wrongly blocked. The check still fails closed, but it rejects people who should get through.
   - *Change:* FR-4 must say how pagination is handled — follow `Link` `rel="next"` up to a stated page cap, or use `per_page=100` with a cap — and fail closed when the cap is hit.
   - *Test:* `test_installation_before_webhook_requires_user_access` adds a case where the target ID is only on page 2.

=== S16 (Chief Engineer round-02, objection) ===
4. **The Test Plan doesn't list the existing tests that the new fail-closed path breaks.** Every existing test that reaches the `Integration.DoesNotExist` branch will now make an extra `/user/installations` call. With no stub for it, the call fails closed and the test fails. The affected tests are:
   - the basic flow test, which asserts `responses.calls[2]` — its call index shifts
   - the reinstall / "installed on another org" tests
   - the customer-domains test
   - `test_installation_not_found`

   The restored "The GitHub installation could not be found." assertion only appears if that test's access-check stub *contains* the installation ID. Otherwise the check returns `error()` before `build_integration` reaches the 404 at `integration.py:351-356`.
   - *Change:* the Test Plan lists those tests and requires each to stub `GET https://api.github.com/user/installations` with the installation ID present. The `responses.calls[...]` index assertion should find the call by URL instead of by position.

=== S17 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- The S-02 §3 file-size choice (split out into `views.py` or add a justification comment) is left open in the draft. Either option is fine.
- In the Problem Statement, the "prior to this change" citation points at line numbers after the change. That's cosmetic.

=== S18 (Chief Architect tiebreak-01) ===
I'll verify each objection against the code on this branch before ruling, starting with the OAuth state, the missing-integration path, and the sender check.RULING 1: STANDS — RFC 6749 §10.12 and OWASP ASVS session-binding require an unguessable per-session OAuth state; the diff sets `state = pipeline.signature` and the tests fix that value at `9cae5e88803f35ed7970fc131e6e65d3`, so a forged callback is sufficient to store the attacker's login. The PRD must adopt the repository pattern (`secrets.token_hex()`, `bind_state("state")`, compare with `fetch_state("state")` using the same plain inequality as `oauth2.py`), tests must read `state` from the authorize `Location`, and a wrong-state case must assert the error dialog.
RULING 2: STANDS — Outcome-Wrapped Guards and Root-Cause Closures: `except Integration.DoesNotExist: return pipeline.next_step()` advances with no identity check, so a late `installation.created` webhook fail-opens the control this change adds. The PRD must drop the unbounded poll and require, before any link, that the user access token shows access to `installation_id`, stubbed by `test_installation_before_webhook_requires_user_access`; timeout, non-success, or a missing installation returns `error()` and leaves the installation unlinked.
RULING 3: STANDS — 02 Coding Practices §5 and Outcome-Wrapped Guards: `integration.metadata["sender"]["login"]` is an unguarded boundary read, and pipeline-created rows have no `sender`. The FR must state a testable outcome: a missing `sender` or id uses the user-token access check from ruling 2 and links only on success; a failed check renders `error()`; a `KeyError` fails the build.
RULING 4: STANDS — 02 Coding Practices §5 requires system-boundary failures to be handled and logged with operation context, and the access token stays out of those logs. `safe_urlopen` and `get_user_info` sit outside the handler, `except Exception` records nothing, and a missing `code` is posted as null; the PRD must return `error()` for a missing `code`, a GitHub `error` parameter, a failed token exchange, and a `/user` 401, with tests for those cases and a log assertion that omits the token.
RULING 5: STANDS — Root-Cause Closures and OWASP ASVS subject binding: the diff compares mutable `login`, and a GitHub username can be renamed and later taken by another account, so login equality both locks out the installer and admits a successor. Bind and compare the immutable sender `id` (stored beside `login` on the webhook path the Chief Engineer verified at `webhook.py:205-206`); same id with a changed login succeeds, and a different id returns `error()`.
RULING 6: STANDS — 02 Coding Practices §6 and Evidence Over Rhetoric: `test_installation_not_found` now sends state `ddd023d87a913d5226e2a882c4c4cc05`, fails the state check, and drops the assertion `The GitHub installation could not be found.` The PRD must restore that assertion on a callback whose state matches the authorize redirect, and must add a test where the Integration exists with a status other than `ObjectStatus.ACTIVE` and the response is `error()`.
RULING 7: STANDS — Proportionality, the task limit to scope the diff shows, and Outcome-Wrapped Guards: the flag `organizations:github-oauth-verification`, the `github.oauth.*` metrics, the 98.5% / 3.5s / 1,000ms targets, and the WCAG gate are absent from the diff, and a flag that changes `get_pipeline_views()` changes `pipeline.signature`, fails in-flight `is_valid()`, and reopens the hijack path. Those items leave the ship requirements; a numeric target may return only with a named baseline query already in this repository.
RULING 8: STANDS — Evidence Over Rhetoric and ISO/IEC/IEEE 29148: hunk arithmetic on the diff is integration.py +118/−41 and the test file +125/−2, so the baseline's +159/−38 and +127/−6 are false and must be replaced by `git diff --numstat HEAD~1 HEAD` for those paths. Assumption 1 must limit `sender` to webhook-created rows; pipeline-created integrations, including the `Integration.DoesNotExist` path, have no `sender`.
SUMMARY: The change stays unshipped until OAuth state is per-session, a missing or sender-less Integration fails closed via a user-token access check on a stable GitHub user id, boundary failures are logged and tested, the 404 regression is restored, and the PRD drops unsourced scope and corrects its baseline.

=== S19 (Lead PM final draft (plan-v2.md)) ===
# Product Brief

### Problem Statement & Impact
Prior to this change, Sentry's GitHub integration setup permitted any authenticated Sentry user possessing an `installation_id` to link that GitHub installation to their Sentry organization ([src/sentry/integrations/github/integration.py#L475-L482](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L475-L482)). An attacker discovering or guessing an active installation ID could hijack an external organization's GitHub App installation. This change binds GitHub App installation linking to the verified GitHub identity that initiated the app installation.

### Solution & Scope
- **In Scope**:
  - Prepend `OAuthLoginView` to the GitHub setup pipeline ([src/sentry/integrations/github/integration.py#L344](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L344)).
  - Generate and validate per-session OAuth `state` using `secrets.token_hex()` per [src/sentry/identity/oauth2.py#L245-L325](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/identity/oauth2.py#L245-L325).
  - Verify identity via immutable GitHub user ID against `integration.metadata["sender"]["id"]` ([src/sentry/integrations/github/webhook.py#L205](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L205)).
  - Implement a fail-closed user-token access verification fallback (`GET /user/installations`) when `Integration` records or `sender` metadata are absent.
  - Standardize error rendering via `error(request, org)` ([integration.py#L129-L146](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L129-L146)).
- **Explicitly Out of Scope**:
  - Organization-level GitHub App sharing across multiple Sentry organizations.
  - GitHub Enterprise Server pipeline modifications ([src/sentry/integrations/github_enterprise/integration.py#L334](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github_enterprise/integration.py#L334)).

### User Journeys & Jobs-to-be-Done
- **JTBD**: As a Sentry Organization Owner, I want to link our GitHub App installation to Sentry so that repositories sync securely, preventing unauthorized organizations from hijacking our installation.
- **Journey 1 (In-App)**: User starts install in Sentry -> redirects to GitHub OAuth authorize -> approves -> redirects to GitHub App install -> completes install -> returns to Sentry -> Sentry validates matching user ID or installation access -> integration links.
- **Journey 2 (GitHub-Initiated)**: User installs App on GitHub -> redirects to Sentry org-picker ([src/sentry/web/frontend/pipeline_advancer.py#L37-L43](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/web/frontend/pipeline_advancer.py#L37-L43)) -> selects Sentry org -> completes OAuth verification -> Sentry validates matching user ID or installation access -> integration links.

### Success Metrics
- **North Star Metric**: 0% unauthorized GitHub App installation hijackings.
- **Guardrail Metrics**:
  - 100% of pipeline boundary HTTP exceptions logged with operation context without token leakage.
  - 0 unhandled `KeyError` exceptions on integration metadata reads.

### Risks & Mitigations
- **Risk 1: Webhook Delivery Latency**: If the user returns to Sentry before GitHub's `installation.created` webhook arrives, `Integration` does not yet exist.
  - *Mitigation*: Fail closed by querying GitHub's `GET /user/installations` using the acquired user token to verify the installer's access to `installation_id`.
- **Risk 2: Pre-existing / Pipeline-created Integrations Lacking Sender Metadata**: Existing rows lack `sender`.
  - *Mitigation*: Fall back to the user-token installation access check rather than raising `KeyError` or rejecting valid owners.

### Key Assumptions & Chief Architect Rulings
- **Assumption 1**: `integration.metadata["sender"]["id"]` is present only on webhook-created installations ([src/sentry/integrations/github/webhook.py#L205](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/webhook.py#L205)); pipeline-created integrations have no `sender`.
- **Architect Ruling 20261115-01**: OAuth state MUST be per-session (`secrets.token_hex()`).
- **Architect Ruling 20261115-02**: Missing `Integration` or missing `sender` MUST fail closed via a user-token access check.
- **Architect Ruling 20261115-03**: Subject validation MUST compare immutable GitHub `id`, not mutable `login`.

---

# PRD

### Verified Baseline
- **Commit**: `c340b1595312e9f1e2d03fca2ad9988bc72bb236`.
- **Modified Files (`git diff --numstat HEAD~1 HEAD`)**:
  - `src/sentry/integrations/github/integration.py`: +118 lines, −41 lines
  - `src/sentry/web/frontend/pipeline_advancer.py`: +4 lines, −7 lines
  - `tests/sentry/integrations/github/test_integration.py`: +125 lines, −2 lines
- **Dependencies**: Django 4.2+, Requests / `sentry.http`, GitHub REST & Apps API.

### Functional Requirements
- **FR-1 (OAuth Redirection & State Generation)**:
  - *Given* a user entering the GitHub setup pipeline without `state` in `request.GET`,
  - *When* `OAuthLoginView.dispatch` executes,
  - *Then* it MUST generate a random string via `secrets.token_hex()`, bind it via `pipeline.bind_state("state", state)`, and redirect to `GitHubIdentityProvider.get_oauth_authorize_url()` with urlencoded parameters (`client_id`, `state`, `redirect_uri`).
- **FR-2 (OAuth Callback Validation & Error Guarding)**:
  - *Given* an OAuth callback from GitHub,
  - *When* `request.GET.get("state") != pipeline.fetch_state("state")`, or `request.GET.get("error")` is present, or `request.GET.get("code")` is missing,
  - *Then* the view MUST log the event without logging credentials and return `error(request, self.active_organization)`.
- **FR-3 (Identity Token Exchange & Boundary Error Handling)**:
  - *Given* a valid OAuth authorization code,
  - *When* exchanging it via `safe_urlopen` and calling `get_user_info`,
  - *Then* network and HTTP errors MUST be caught, logged with operation context omitting `access_token`, and return `error(request, self.active_organization)`.
  - *When* retrieval succeeds, the view MUST bind `authenticated_user_info["id"]` as `github_authenticated_user_id` and proceed via `pipeline.next_step()`.
- **FR-4 (Fail-Closed Installation & Identity Verification)**:
  - *Given* `GitHubInstallation.dispatch` with an `installation_id`:
  - *When* `OrganizationIntegration` exists for the installation, *Then* it MUST return `error(..., ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG)`.
  - *When* `Integration` exists with status other than `ObjectStatus.ACTIVE`, *Then* it MUST return `error(request, self.active_organization)`.
  - *When* `Integration` does not exist (`Integration.DoesNotExist`) OR `integration.metadata.get("sender", {}).get("id")` is missing, *Then* the pipeline MUST query GitHub using the acquired user access token (`GET /user/installations`). If the user has access to `installation_id`, it MUST advance via `pipeline.next_step()`; if verification fails, times out, or access is absent, it MUST return `error(request, self.active_organization)`.
  - *When* `Integration` exists and contains `sender.id`, *Then* if `pipeline.fetch_state("github_authenticated_user_id") != integration.metadata["sender"]["id"]`, it MUST return `error(request, self.active_organization)`; otherwise it MUST advance via `pipeline.next_step()`.

### Non-Functional Requirements
- **Security**: OAuth CSRF state MUST be generated with `secrets.token_hex()` per RFC 6749 §10.12 and OWASP ASVS. User access tokens MUST NEVER be persisted or logged.
- **Reliability**: Boundary network failures MUST NOT produce HTTP 500 responses.
- **Performance**: Pipeline view processing overhead MUST stay under 1,000ms (excluding external GitHub API response time).
- **Internationalization**: All customer-facing error strings MUST be wrapped in `gettext_lazy` (`_()`).
- **Cost**: N/A: Zero incremental cloud infrastructure cost.

### Invariants & Architecture Compliance
- **Vertical Slice Architecture (S-01 §2)**: All GitHub integration views and helpers remain inside `src/sentry/integrations/github/`.
- **Pipeline Contract**: View transitions advance monotonically via `pipeline.next_step()` or terminate with `error()`.

### Engineering Standards Compliance
- **00 Manifest & S-02 §3 (File Size Limits)**: `src/sentry/integrations/github/integration.py` exceeds 250 lines (now 507 lines). Moving `OAuthLoginView` and `error()` into a separate file (`src/sentry/integrations/github/views.py`) or adding a top-of-file justification comment is required.
- **S-02 §1 (Single Responsibility)**: `OAuthLoginView` isolates token exchange and identity binding from installation linking.
- **S-02 §5 (Error Handling)**: System boundaries at `safe_urlopen` and `get_user_info` must catch errors and log operation context without credentials.

### Standards & Compliance
- **OAuth 2.0 (RFC 6749 §10.12)**: Mitigates CSRF via per-session state.
- **Data Classification**: Access tokens are classified as Confidential Credentials and strictly excluded from logging.

### Test Plan
- **Unit & Boundary Tests**:
  - `test_oauth_state_generation_and_validation`: verify random state per session; verify mismatched state renders error.
  - `test_oauth_callback_boundary_errors`: verify missing code, GitHub error param, exchange failure, and `/user` 401 return `error()` without 500s, logging without tokens.
  - `test_installation_before_webhook_requires_user_access`: verify missing `Integration` calls user access check and fails closed on non-access.
  - `test_integration_missing_sender_metadata`: verify missing `sender` metadata falls back to user access check without raising `KeyError`.
  - `test_github_user_id_mismatch`: verify user ID mismatch returns `error()` even if login matches.
  - `test_non_active_integration_status`: verify `Integration` with status != `ObjectStatus.ACTIVE` returns `error()`.
- **Regression Gates**:
  - `test_installation_not_found`: restore assertion `b"The GitHub installation could not be found." in resp.content` on a valid callback state.

### Traceability
| Requirement | Implementation Component | Verification Test |
| :--- | :--- | :--- |
| FR-1 (OAuth Redirect & State) | `OAuthLoginView.dispatch` | `test_oauth_state_generation_and_validation` |
| FR-2 (CSRF & Callback Errors) | `OAuthLoginView.dispatch` | `test_oauth_state_generation_and_validation`, `test_oauth_callback_boundary_errors` |
| FR-3 (Token Exchange & Errors) | `OAuthLoginView.dispatch` | `test_oauth_callback_boundary_errors` |
| FR-4 (Fail-Closed Verification) | `GitHubInstallation.dispatch` | `test_installation_before_webhook_requires_user_access`, `test_integration_missing_sender_metadata`, `test_github_user_id_mismatch`, `test_non_active_integration_status` |

### Observability & Operability
- **Logging**: Log boundary failures (`safe_urlopen`, `get_user_info`, user-token check) with operation name and status code, strictly omitting `access_token`.
- **Runbook**: If installation verification failures increase, verify GitHub API status and ensure user has installation owner permissions on GitHub.

### Rollout, Flagging & Rollback
- **Rollout**: Direct deployment. Feature flags are excluded because toggling pipeline views alters `pipeline.signature` and breaks in-flight setups.
- **Rollback**: Revert commit `c340b1595312e9f1e2d03fca2ad9988bc72bb236`. No schema migrations exist.

### Dependencies & Supply Chain
- N/A: No new external packages or dependencies introduced.

### Unverified Claims
- **Claim 1**: GitHub's `GET /user/installations` endpoint returns all installations accessible to the user token.
  - *Verification Check*: Validate with mock response in `test_installation_before_webhook_requires_user_access` and confirm against GitHub REST API documentation before merge.

---

# Executive Summary

This pull request introduces GitHub identity verification to prevent GitHub App installation hijacking. The technical intent is sound, but **the PR contains critical security and stability defects and MUST NOT ship as is**:

1. **Insecure Static OAuth State (CSRF)**: `OAuthLoginView` sets `state = pipeline.signature` ([integration.py#L402](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L402)), which is a static MD5 hash of class names providing zero entropy and leaving users vulnerable to login CSRF.
2. **Fail-Open Webhook Race Bypass**: When `Integration.DoesNotExist` is caught at [integration.py#L481](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L481), the view immediately calls `pipeline.next_step()`, completely bypassing sender verification if GitHub's webhook is delayed.
3. **Unhandled Boundary Exceptions & KeyError 500s**: Direct dictionary access on `integration.metadata["sender"]["login"]` ([integration.py#L503](file:///private/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.RRNGYG/h/projects/app-0959f0ea/review-worktrees/1794766058568-35295/src/sentry/integrations/github/integration.py#L503)) raises `KeyError` on pipeline-created or legacy integrations lacking `sender`. Boundary calls `safe_urlopen` and `get_user_info` crash with unhandled HTTP 500s on network errors.
4. **Mutable Identity Check**: Checking mutable `login` rather than immutable `id` breaks on GitHub username renames.
5. **Mutilated Regression Test**: `test_installation_not_found` was altered with a mismatched state string, masking the GitHub API 404 test path.

**Council Lead Verdict**: **BLOCK MERGE / REVISE AND RESUBMIT**. The developer must adopt per-session `secrets.token_hex()` state, fail closed via user-token installation verification, validate immutable user IDs, handle boundary exceptions gracefully, and restore the regression suite before this change can ship.

=== S20 (council review summary, finding credited to Chief Engineer) ===
1. **The OAuth `state` is a fixed value, so it gives no CSRF protection. Verified.** (`integration.py:402`)  
   `integration.py:402` sends `state = pipeline.signature`, and `integration.py:413` checks the callback against the same value. `pipeline.signature` is `md5_text(*pipe_ids)` over the module and class names of the views (`src/sentry/pipeline/base.py:132-133`). It is the same for every user and every session. The tests hardcode it as `9cae5e88803f35ed7970fc131e6e65d3` (`tests/.../test_integration.py`, the hunks at +235 and +336), which shows anyone can predict it. An attacker can send a victim to `/extensions/github/setup/?code=<attacker code>&state=9cae5e88…`, and the victim's pipeline then stores the attacker's GitHub login as `github_authenticated_user` (login CSRF, RFC 6749 §10.12). The repository already has the correct pattern: `src/sentry/identity/oauth2.py:245` creates `secrets.token_hex()`, `:252` stores it with `bind_state("state", …)`, and `:325` compares it against `fetch_state("state")`. **Required change:** use that pattern. Update the tests so they read the state from the redirect `Location` instead of hardcoding the md5. Add a test where a wrong state renders the error. The Lead's "constant-time comparison" NFR goes further than the existing `oauth2.py:325`, which uses a plain `!=`. Keep it if you want, but it is not current repository practice.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
2. **When no Integration exists yet, the identity check is skipped entirely. Verified.** (`integration.py:480-481`)  
   At `integration.py:480-481`, `except Integration.DoesNotExist: return pipeline.next_step()` goes straight to `build_integration`. That function stores `sender` only when it is in the state (`:376-377`). I searched `src/sentry` for `"sender"` and found no `bind_state("sender"…)` anywhere in the pipeline. So if a user reaches setup before GitHub's `installation.created` webhook arrives, the installation is linked with no comparison at all, and the resulting Integration has no `sender`. The draft's fix, "MUST poll or await record availability", is not testable as written: it gives no bound, timeout or failure behaviour. **Required change:** decide in the PRD how a missing Integration is handled. My recommendation: in `OAuthLoginView`, use the user token that is already obtained to check that the authenticated user can access `installation_id` (GitHub `GET /user/installations`). That works whether or not the webhook has arrived. Pin it with `test_installation_before_webhook_requires_user_access`.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
3. **Integrations without a `sender` crash with KeyError, and the draft does not say what should happen. Verified.** (`integration.py:503`)  
   `integration.py:503` reads `integration.metadata["sender"]["login"]` without a guard. Integrations created through the pipeline path (objection 2, and every in-app install made before this change) have no `sender` key. The repository already treats a missing sender as normal: `src/sentry/integrations/github/installation.py:44` checks `if "sender" not in integration.metadata`. Re-linking one of those integrations after its OrganizationIntegration is deleted gives an HTTP 500. **Required change:** the FR must state the outcome: either reject with `error()`, or fall back to the access check from objection 2. Rejecting outright would lock legitimate users out of pre-existing integrations. Add a test for each case.
   _Chief Engineer, round 1_

=== S23 (council review summary, finding credited to Chief Engineer) ===
4. **Network failures at the GitHub boundary give HTTP 500s, and the one handler that exists swallows errors without logging. Verified.** (`src/sentry/identity/github/provider.py:16`)  
   `get_user_info` calls `resp.raise_for_status()` (`src/sentry/identity/github/provider.py:16`), and nothing around it at `integration.py:432` catches the error. `safe_urlopen` at `:421` is outside the `try`. The `except Exception: payload = {}` at `:425-426` hides the cause and logs nothing, which breaks 02 Coding Practices §5 (errors handled at system boundaries and logged with context). When `code` is missing, `None` is posted to GitHub (`:417`). **Required change:** catch request and HTTP errors around both calls and log the operation name without the token. Return `error()` early when `code` is missing or GitHub returns an `error` parameter. Add tests for a failed token exchange, a `/user` 401, and a missing code.
   _Chief Engineer, round 1_

=== S24 (council review summary, finding credited to Chief Engineer) ===
5. **The check compares the mutable `login` instead of the stable `id`. Verified.** (`webhook.py:205-206`)  
   The webhook stores both `sender.id` and `sender.login` (`webhook.py:205-206`). `integration.py:501-503` compares only `login`, with exact case. GitHub logins can be renamed and later taken by someone else. A rename locks out the real installer, and a reclaimed login lets a different person pass the check. **Required change:** compare `authenticated_user_info["id"]` with `metadata["sender"]["id"]`, and bind the id in `OAuthLoginView`.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
