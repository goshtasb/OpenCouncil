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

1. **FR-3 as written contradicts Journey 1 and the Privacy NFR. The draft has to pick one design.**
   - **What the code does now:** `assert_setup_flow` (`tests/sentry/integrations/github/test_integration.py:226-261`) never posts an installation webhook. A normal Sentry-started install therefore goes through `Integration.DoesNotExist → pipeline.next_step()` (`integration.py:480-481`). Later, `finish_pipeline` creates the `Integration` through `ensure_integration` (`src/sentry/integrations/pipeline.py:132`).
   - **If FR-3 means "refuse until a webhook-created `Integration` exists":** every new install fails whenever GitHub's redirect arrives before the webhook. That breaks Journey 1 and `test_basic_flow`. Nothing in this repo guarantees the webhook arrives first, so the draft can't assume it does.
   - **If FR-3 means "verify via GitHub's user-to-server API":** the check runs in `GitHubInstallation`, after the OAuth step. That step needs the OAuth `access_token`. The only place to keep the token between steps is pipeline state (Redis). That breaks the Privacy NFR ("`access_token` MUST NOT be logged or persisted").
   - **The "unless verified via…" wording leaves the choice to the implementer.** The tests for the two options are different, so FR-3 can't be tested as written.
   - **Required change:** pick one design.
     - Recommended: when the `installation_id` has no `Integration` row, send the user back through `OAuthLoginView` with `installation_id` already bound. Inside `OAuthLoginView`, while the token is still in memory, call `GET /user/installations` and confirm that `installation_id` is in the list. Then bind only `github_authenticated_user` plus a verified-ownership flag, and throw the token away. This satisfies Ruling 3 and keeps the NFR.
     - If the draft chooses to refuse instead, it must accept that the race fails legitimate installs and state that in Risks.
   - Either way, state the decision once in FR-3 and the Rollout section.

2. **"Preserve `sender` in `ensure_integration()`" changes a shared function outside the declared scope.**
   - **Who else uses it:** `ensure_integration` is called by every integration pipeline (`src/sentry/integrations/pipeline.py:132`), by Jira (`src/sentry/integrations/jira/webhooks/installed.py:41`) and by Bitbucket (`src/sentry/integrations/bitbucket/installed.py:29`).
   - **Why it conflicts with the draft:** In Scope lists only the 3 diff files, and the Operator said not to invent scope. A metadata-merge change there would affect Jira, Bitbucket and every other provider, and the draft names no tests for that (Clean Blast Radius).
   - **A fix that stays inside GitHub:** `build_integration` already copies `state["sender"]` into metadata when it is present (`integration.py:376-377`). So in `GitHubInstallation.dispatch`, after the ownership check passes, call `pipeline.bind_state("sender", integration.metadata["sender"])`. For the new-install path, bind the verified login from objection 1.
   - **Required change:** remove `ensure_integration` from the remediation list and FR-3. Add a test asserting that `Integration.metadata["sender"]` survives `finish_pipeline`.

3. **The test plan doesn't name the existing tests that FR-3 and FR-1 will break.**
   - **FR-3:** `test_basic_flow`, `test_github_installed_on_another_org` (`317-377`) and `test_github_prevent_install_until_pending_deletion_is_complete` (`680-746`) all go through `assert_setup_flow`, which relies on the no-`Integration` path. Under either FR-3 design they have to either post a signed `installation` webhook first or stub `GET /user/installations`.
   - **FR-1:** the `responses.calls[2]` index (`test_integration.py:257`) moves again once the OAuth calls change.
   - **Required change:** add a Test Plan item that lists these tests and their new setup. Replace the positional `responses.calls[n]` check with a lookup by URL, so a reordering doesn't break it silently. Without this, "full green suite" can't be confirmed from the PRD.

Notes (not objections):
- The Executive Summary says "six blocking defects"; the closing summary and the Response say seven. Make them match.
- The FR-4 negative case says `provider_id="vsts"`. Any non-GitHub provider works; the redirect to `"/"` is at `pipeline_advancer.py:50-52`.
- "30s default in `src/sentry/http.py`" is not verified; I did not open that file.

Not checked:
- I ran no tests, linters or typechecks. The checkout is read-only, and I did not set up an environment.
- I did not open `src/sentry/http.py` (timeout defaults), `src/sentry/identity/github/provider.py` beyond what earlier rounds cited, `organization_integration_setup.py`, or the `Integration` model's `unique_together`.
- I can't confirm from this repo whether GitHub's `/user/installations` endpoint or its webhook-versus-redirect ordering behave as described.