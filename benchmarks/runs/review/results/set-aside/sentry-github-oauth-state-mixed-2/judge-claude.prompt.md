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

=== S2 (Chief Engineer round-01, text before the objections) ===
VERDICT: RETHINK
OPEN OBJECTIONS: 7

I checked the draft's claims against the code at 431c41d4. All five of the draft's defects hold up. I also found a bypass the draft missed (objection 3) and two problems in the draft itself (objections 6–7).

=== S3 (Chief Engineer round-01, objection) ===
1. **The OAuth `state` is the same for every user and every session, so it gives no CSRF protection.** Verified.
   - The view sends `state = pipeline.signature` (`src/sentry/integrations/github/integration.py:402`) and later checks against it (`integration.py:412`).
   - `pipeline.signature` is an MD5 of the pipeline view class names (`src/sentry/pipeline/base.py:132-133`). It is the same for all users; the test hard-codes it as `9cae5e88803f35ed7970fc131e6e65d3` (`tests/sentry/integrations/github/test_integration.py:235`).
   - Consequence: an attacker can send a victim a callback link with the attacker's `code`. The victim's pipeline then records the attacker's GitHub login as `github_authenticated_user`.
   - The `redirect_uri` is also put into the URL without encoding (`integration.py:407`).
   - Existing pattern to reuse: `OAuth2LoginView` creates `secrets.token_hex()`, stores it with `bind_state("state")`, binds `subdomain`, and builds the URL with `urlencode` (`src/sentry/identity/oauth2.py:239-256`).
   - **Change:** do the same, and compare the callback against `pipeline.fetch_state("state")`. Tests must stop hard-coding the signature. Add a test where a request with the old static signature as `state` is rejected.

=== S4 (Chief Engineer round-01, objection) ===
2. **Re-linking an installation crashes with a `KeyError` (HTTP 500).** The code path is verified; I did not run it.
   - At the end of setup, `finish_pipeline` calls `build_integration(self.state.data)` (`src/sentry/integrations/pipeline.py:92`).
   - The pipeline state never contains a `"sender"` key: the only place one is set is the webhook (`src/sentry/integrations/github/webhook.py:202-208`). So `build_integration` builds metadata without `sender` (`integration.py:376-377`).
   - `ensure_integration` then replaces the stored metadata with that version (`pipeline.py:32-42`). The webhook's `sender` is wiped on every successful install.
   - If that `OrganizationIntegration` is later removed and someone links the installation again, `integration.metadata["sender"]["login"]` (`integration.py:503`) raises `KeyError`.
   - There is precedent for guarding this: `installation.py:44` already checks for a missing `sender` and returns 404.
   - **Change:** use `.get()` and return `error()` when `sender` is missing. Either keep `sender` when `ensure_integration` updates the record, or document a re-link path for this case. Add a test with an existing `Integration` whose metadata has no `sender`.

=== S5 (Chief Engineer round-01, objection) ===
3. **New, not in the draft: if no `Integration` record exists yet, the GitHub user check is skipped.** Verified.
   - When `Integration.DoesNotExist` is raised, the code returns `pipeline.next_step()` without checking who is logged in to GitHub (`integration.py:480-481`).
   - Before the `installation created` webhook arrives (or if it never does), any Sentry org admin who has an `installation_id` passes the check. `finish_pipeline` then creates the record and links it to their org.
   - The diff makes no claim that the webhook always arrives first, and nothing in this repo guarantees it.
   - **Change:** in that branch, confirm ownership from data GitHub provides (for example, check that the authenticated user can see the installation through the user-to-server API), or refuse until the webhook-created record exists. Add a test for this branch.

=== S6 (Chief Engineer round-01, objection) ===
4. **Network and HTTP errors from GitHub cause HTTP 500.** Verified.
   - `safe_urlopen` is called outside the `try` block (`integration.py:423`).
   - `get_user_info` calls `raise_for_status()` (`src/sentry/identity/github/provider.py:16`) and is not caught (`integration.py:434`).
   - The bare `except Exception` at `integration.py:428` hides the error without logging it, which breaks 02 Coding Practices §5.
   - **Change:** catch at this boundary, log the operation name and the exception class (never the token), and return `error()`. Add tests for: no `access_token` in the response, `/user` returning 401 or 500, and a connection error.

=== S7 (Chief Engineer round-01, objection) ===
5. **`test_installation_not_found` no longer tests a missing installation.** Verified.
   - It sends `state=ddd023…` (`test_integration.py:393`). That fails the state check at `integration.py:412`, so the test only covers a state mismatch.
   - I searched `tests/sentry/integrations/github/` for `"could not be found"` and found nothing. The 404 path at `integration.py:356` is now untested.
   - **Change:** send a valid state and assert the not-found message again. Keep the state-mismatch case as a separate, explicitly named test.

=== S8 (Chief Engineer round-01, objection) ===
6. **The draft's FR-4 has no test.** I found no test under `tests/` that uses `setup_action`.
   - The diff changes the condition at `src/sentry/web/frontend/pipeline_advancer.py:40-44`, so the behaviour should be pinned.
   - **Change:** add a `PipelineAdvancerView` test asserting a 302 to `integration-installation` for `provider_id=github`, `setup_action=install` and no active pipeline. Add a negative case for another provider.

=== S9 (Chief Engineer round-01, objection) ===
7. **Several of the draft's success measures and non-functional requirements cannot be measured as written** (advisory rule 4).
   - "0 unauthorized OrganizationIntegration links", "completion rate must not regress >0.5%", "p95 ≤ 2,000ms" and "WCAG 2.2 AA" have no emitter or query behind them.
   - `integrations.pipeline_step` (`pipeline.py:87-89`) only records that a step ran. It does not record why one was rejected.
   - **Change:** require `metrics.incr("github.oauth_login.failure", tags={"reason": ...})` and a sender-mismatch counter in the code, and name the dashboard or query for each target. Otherwise drop the p95 and WCAG claims.

**Unverified claim:** the comment at `integration.py:492` ("OrganizationIntegration does not exist, but Integration does exist") assumes the record was created by the webhook with `sender` filled in. Objections 2 and 3 show that assumption fails in real code paths. Nothing in this repo pins it.

=== S10 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- The two `Integration.objects.get(external_id=…)` lookups don't filter by provider (`integration.py:478,494`). The table's uniqueness key is `(provider, external_id)` (`src/sentry/models/integrations/integration.py:70`), so this can raise `MultipleObjectsReturned`. The first unscoped lookup was already in the code before this change. Recommend adding `provider="github"`.
- `integration.py` is 507 lines and the test file is 1,112. Both are over the 250-line limit and have no justification line (02 Coding Practices §3). The diff adds about 90 lines to each.
- The name `ghip` and a function named only `error()` go against the naming rules in 02 Coding Practices §4.
- Deploying will invalidate GitHub setups already in progress, because the signature changes and `is_valid` rejects them (`base.py:146-152`). Users will see "Invalid request." This is acceptable but should be noted.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

Draft v2 takes in all seven Round 1 rulings. I checked its references against the code at 431c41d4, and these are correct:
- `webhook.py:201-210`: on `created`, the webhook stores `sender` in state and calls `ensure_integration`.
- `pipeline/base.py:132-133`: the signature is `md5_text(*pipe_ids)`, a hash of the view class names.
- `base.py:146-152`: `is_valid()` compares that signature.
- `oauth2.py:245-256`: `secrets.token_hex()` + `urlencode` + `bind_state("state")` / `bind_state("subdomain")`.
- `installation.py:44-45`: the `"sender" not in integration.metadata` guard.
- `pipeline_advancer.py:40-48`: `reverse("integration-installation", args=[provider_id, installation_id])`.
- File sizes: 507 / 1,112 lines.

Three problems would change what gets built.

=== S12 (Chief Engineer round-02, objection) ===
1. **FR-3 as written contradicts Journey 1 and the Privacy NFR. The draft has to pick one design.**
   - **What the code does now:** `assert_setup_flow` (`tests/sentry/integrations/github/test_integration.py:226-261`) never posts an installation webhook. A normal Sentry-started install therefore goes through `Integration.DoesNotExist → pipeline.next_step()` (`integration.py:480-481`). Later, `finish_pipeline` creates the `Integration` through `ensure_integration` (`src/sentry/integrations/pipeline.py:132`).
   - **If FR-3 means "refuse until a webhook-created `Integration` exists":** every new install fails whenever GitHub's redirect arrives before the webhook. That breaks Journey 1 and `test_basic_flow`. Nothing in this repo guarantees the webhook arrives first, so the draft can't assume it does.
   - **If FR-3 means "verify via GitHub's user-to-server API":** the check runs in `GitHubInstallation`, after the OAuth step. That step needs the OAuth `access_token`. The only place to keep the token between steps is pipeline state (Redis). That breaks the Privacy NFR ("`access_token` MUST NOT be logged or persisted").
   - **The "unless verified via…" wording leaves the choice to the implementer.** The tests for the two options are different, so FR-3 can't be tested as written.
   - **Required change:** pick one design.
     - Recommended: when the `installation_id` has no `Integration` row, send the user back through `OAuthLoginView` with `installation_id` already bound. Inside `OAuthLoginView`, while the token is still in memory, call `GET /user/installations` and confirm that `installation_id` is in the list. Then bind only `github_authenticated_user` plus a verified-ownership flag, and throw the token away. This satisfies Ruling 3 and keeps the NFR.
     - If the draft chooses to refuse instead, it must accept that the race fails legitimate installs and state that in Risks.
   - Either way, state the decision once in FR-3 and the Rollout section.

=== S13 (Chief Engineer round-02, objection) ===
2. **"Preserve `sender` in `ensure_integration()`" changes a shared function outside the declared scope.**
   - **Who else uses it:** `ensure_integration` is called by every integration pipeline (`src/sentry/integrations/pipeline.py:132`), by Jira (`src/sentry/integrations/jira/webhooks/installed.py:41`) and by Bitbucket (`src/sentry/integrations/bitbucket/installed.py:29`).
   - **Why it conflicts with the draft:** In Scope lists only the 3 diff files, and the Operator said not to invent scope. A metadata-merge change there would affect Jira, Bitbucket and every other provider, and the draft names no tests for that (Clean Blast Radius).
   - **A fix that stays inside GitHub:** `build_integration` already copies `state["sender"]` into metadata when it is present (`integration.py:376-377`). So in `GitHubInstallation.dispatch`, after the ownership check passes, call `pipeline.bind_state("sender", integration.metadata["sender"])`. For the new-install path, bind the verified login from objection 1.
   - **Required change:** remove `ensure_integration` from the remediation list and FR-3. Add a test asserting that `Integration.metadata["sender"]` survives `finish_pipeline`.

=== S14 (Chief Engineer round-02, objection) ===
3. **The test plan doesn't name the existing tests that FR-3 and FR-1 will break.**
   - **FR-3:** `test_basic_flow`, `test_github_installed_on_another_org` (`317-377`) and `test_github_prevent_install_until_pending_deletion_is_complete` (`680-746`) all go through `assert_setup_flow`, which relies on the no-`Integration` path. Under either FR-3 design they have to either post a signed `installation` webhook first or stub `GET /user/installations`.
   - **FR-1:** the `responses.calls[2]` index (`test_integration.py:257`) moves again once the OAuth calls change.
   - **Required change:** add a Test Plan item that lists these tests and their new setup. Replace the positional `responses.calls[n]` check with a lookup by URL, so a reordering doesn't break it silently. Without this, "full green suite" can't be confirmed from the PRD.

=== S15 (Chief Engineer round-02, notes) ===
Notes (not objections):
- The Executive Summary says "six blocking defects"; the closing summary and the Response say seven. Make them match.
- The FR-4 negative case says `provider_id="vsts"`. Any non-GitHub provider works; the redirect to `"/"` is at `pipeline_advancer.py:50-52`.
- "30s default in `src/sentry/http.py`" is not verified; I did not open that file.

=== S16 (Chief Architect tiebreak-01) ===
RULING 1: STANDS — OWASP ASVS session-binding and Outcome-Wrapped Guards: `state = pipeline.signature` (`integration.py:402,412`) is a static MD5 of view names, so it does not bind the OAuth callback to the session, and `redirect_uri` is interpolated without encoding (`integration.py:407`). The view must store a per-session `secrets.token_hex()` via `bind_state`, compare `fetch_state("state")`, build the authorize URL with `urlencode`, and a test must reject the old static signature.

RULING 2: STANDS — 02 Coding Practices §5 and fail-closed: `integration.metadata["sender"]["login"]` (`integration.py:503`) raises `KeyError` when `sender` is absent, and both seats agree `build_integration` omits `sender` while `ensure_integration` overwrites metadata. Use `.get()` and return `error()` when sender is missing, and add a test whose `Integration` metadata has no `sender`.

RULING 3: STANDS — Outcome-Wrapped Guards and Root-Cause Closures: `Integration.DoesNotExist` returns `pipeline.next_step()` (`integration.py:480-481`) with no comparison of `github_authenticated_user`, so the ownership check never wraps the path that creates the link. That branch must confirm ownership from GitHub or refuse until a webhook-created `Integration` exists, with a test that an `installation_id` and no `Integration` row does not link.

RULING 4: STANDS — 02 Coding Practices §5 (handle errors at system boundaries): `safe_urlopen` (`integration.py:423`) and `get_user_info` (`integration.py:434`) sit outside the try, and the bare `except Exception` (`integration.py:428`) swallows failures without logging. Catch at this boundary, log the operation and exception class only, return `error()`, and test a missing `access_token`, `/user` 401/500, and a connection error.

RULING 5: STANDS — 02 Coding Practices §6: `test_installation_not_found` sends `state=ddd023…` (`test_integration.py:393`), which fails the state check (`integration.py:412`) and never reaches the installation 404. Send a valid state and assert the not-found message, and keep the state-mismatch case as its own named test.

RULING 6: STANDS — 02 Coding Practices §6 and ISO/IEC/IEEE 29148 verifiability: FR-4 claims the `pipeline_advancer.py:40-44` redirect, and no test uses `setup_action`, so the requirement is unchecked. Add a `PipelineAdvancerView` test for `provider_id=github`, `setup_action=install`, and no pipeline expecting 302 to `integration-installation`, plus a negative case for another provider.

RULING 7: STANDS — Verifiable Telemetry and ISO/IEC/IEEE 29148: the hijack-rate, >0.5% regression, p95 ≤ 2,000ms, and WCAG 2.2 AA targets have no emitter or query, and `integrations.pipeline_step` does not record why a step was rejected. Keep a target only with a named metric and query (`github.oauth_login.failure` by reason, plus a sender-mismatch counter); otherwise drop the p95 and WCAG claims.

SUMMARY: Do not ship until the OAuth step fails closed with a per-session state, guarded metadata access, boundary error handling, and an ownership check on the no-Integration path, and the tests and metrics make those outcomes checkable.

=== S17 (Lead PM final draft (plan-v2.md)) ===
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

=== S18 (council review summary, finding credited to Chief Engineer) ===
1. **FR-3 as written contradicts Journey 1 and the Privacy NFR. The draft has to pick one design.** (`tests/sentry/integrations/github/test_integration.py:226-261`)  
   **What the code does now:** `assert_setup_flow` (`tests/sentry/integrations/github/test_integration.py:226-261`) never posts an installation webhook. A normal Sentry-started install therefore goes through `Integration.DoesNotExist → pipeline.next_step()` (`integration.py:480-481`). Later, `finish_pipeline` creates the `Integration` through `ensure_integration` (`src/sentry/integrations/pipeline.py:132`).
   _Chief Engineer, round 2_

=== S19 (council review summary, finding credited to Chief Engineer) ===
2. **"Preserve `sender` in `ensure_integration()`" changes a shared function outside the declared scope.** (`src/sentry/integrations/pipeline.py:132`)  
   **Who else uses it:** `ensure_integration` is called by every integration pipeline (`src/sentry/integrations/pipeline.py:132`), by Jira (`src/sentry/integrations/jira/webhooks/installed.py:41`) and by Bitbucket (`src/sentry/integrations/bitbucket/installed.py:29`).
   _Chief Engineer, round 2_

=== S20 (council review summary, finding credited to Chief Engineer) ===
3. **The OAuth `state` is the same for every user and every session, so it gives no CSRF protection.**  
   Verified.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
4. **Re-linking an installation crashes with a `KeyError` (HTTP 500).**  
   The code path is verified; I did not run it.
   _Chief Engineer, round 1_

=== S22 (council review summary, finding credited to Chief Engineer) ===
5. **New, not in the draft: if no `Integration` record exists yet, the GitHub user check is skipped.**  
   Verified.
   _Chief Engineer, round 1_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
