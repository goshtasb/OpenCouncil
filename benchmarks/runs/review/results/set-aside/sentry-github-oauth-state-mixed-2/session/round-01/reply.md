VERDICT: RETHINK
OPEN OBJECTIONS: 7

I checked the draft's claims against the code at 431c41d4. All five of the draft's defects hold up. I also found a bypass the draft missed (objection 3) and two problems in the draft itself (objections 6–7).

1. **The OAuth `state` is the same for every user and every session, so it gives no CSRF protection.** Verified.
   - The view sends `state = pipeline.signature` (`src/sentry/integrations/github/integration.py:402`) and later checks against it (`integration.py:412`).
   - `pipeline.signature` is an MD5 of the pipeline view class names (`src/sentry/pipeline/base.py:132-133`). It is the same for all users; the test hard-codes it as `9cae5e88803f35ed7970fc131e6e65d3` (`tests/sentry/integrations/github/test_integration.py:235`).
   - Consequence: an attacker can send a victim a callback link with the attacker's `code`. The victim's pipeline then records the attacker's GitHub login as `github_authenticated_user`.
   - The `redirect_uri` is also put into the URL without encoding (`integration.py:407`).
   - Existing pattern to reuse: `OAuth2LoginView` creates `secrets.token_hex()`, stores it with `bind_state("state")`, binds `subdomain`, and builds the URL with `urlencode` (`src/sentry/identity/oauth2.py:239-256`).
   - **Change:** do the same, and compare the callback against `pipeline.fetch_state("state")`. Tests must stop hard-coding the signature. Add a test where a request with the old static signature as `state` is rejected.

2. **Re-linking an installation crashes with a `KeyError` (HTTP 500).** The code path is verified; I did not run it.
   - At the end of setup, `finish_pipeline` calls `build_integration(self.state.data)` (`src/sentry/integrations/pipeline.py:92`).
   - The pipeline state never contains a `"sender"` key: the only place one is set is the webhook (`src/sentry/integrations/github/webhook.py:202-208`). So `build_integration` builds metadata without `sender` (`integration.py:376-377`).
   - `ensure_integration` then replaces the stored metadata with that version (`pipeline.py:32-42`). The webhook's `sender` is wiped on every successful install.
   - If that `OrganizationIntegration` is later removed and someone links the installation again, `integration.metadata["sender"]["login"]` (`integration.py:503`) raises `KeyError`.
   - There is precedent for guarding this: `installation.py:44` already checks for a missing `sender` and returns 404.
   - **Change:** use `.get()` and return `error()` when `sender` is missing. Either keep `sender` when `ensure_integration` updates the record, or document a re-link path for this case. Add a test with an existing `Integration` whose metadata has no `sender`.

3. **New, not in the draft: if no `Integration` record exists yet, the GitHub user check is skipped.** Verified.
   - When `Integration.DoesNotExist` is raised, the code returns `pipeline.next_step()` without checking who is logged in to GitHub (`integration.py:480-481`).
   - Before the `installation created` webhook arrives (or if it never does), any Sentry org admin who has an `installation_id` passes the check. `finish_pipeline` then creates the record and links it to their org.
   - The diff makes no claim that the webhook always arrives first, and nothing in this repo guarantees it.
   - **Change:** in that branch, confirm ownership from data GitHub provides (for example, check that the authenticated user can see the installation through the user-to-server API), or refuse until the webhook-created record exists. Add a test for this branch.

4. **Network and HTTP errors from GitHub cause HTTP 500.** Verified.
   - `safe_urlopen` is called outside the `try` block (`integration.py:423`).
   - `get_user_info` calls `raise_for_status()` (`src/sentry/identity/github/provider.py:16`) and is not caught (`integration.py:434`).
   - The bare `except Exception` at `integration.py:428` hides the error without logging it, which breaks 02 Coding Practices §5.
   - **Change:** catch at this boundary, log the operation name and the exception class (never the token), and return `error()`. Add tests for: no `access_token` in the response, `/user` returning 401 or 500, and a connection error.

5. **`test_installation_not_found` no longer tests a missing installation.** Verified.
   - It sends `state=ddd023…` (`test_integration.py:393`). That fails the state check at `integration.py:412`, so the test only covers a state mismatch.
   - I searched `tests/sentry/integrations/github/` for `"could not be found"` and found nothing. The 404 path at `integration.py:356` is now untested.
   - **Change:** send a valid state and assert the not-found message again. Keep the state-mismatch case as a separate, explicitly named test.

6. **The draft's FR-4 has no test.** I found no test under `tests/` that uses `setup_action`.
   - The diff changes the condition at `src/sentry/web/frontend/pipeline_advancer.py:40-44`, so the behaviour should be pinned.
   - **Change:** add a `PipelineAdvancerView` test asserting a 302 to `integration-installation` for `provider_id=github`, `setup_action=install` and no active pipeline. Add a negative case for another provider.

7. **Several of the draft's success measures and non-functional requirements cannot be measured as written** (advisory rule 4).
   - "0 unauthorized OrganizationIntegration links", "completion rate must not regress >0.5%", "p95 ≤ 2,000ms" and "WCAG 2.2 AA" have no emitter or query behind them.
   - `integrations.pipeline_step` (`pipeline.py:87-89`) only records that a step ran. It does not record why one was rejected.
   - **Change:** require `metrics.incr("github.oauth_login.failure", tags={"reason": ...})` and a sender-mismatch counter in the code, and name the dashboard or query for each target. Otherwise drop the p95 and WCAG claims.

**Unverified claim:** the comment at `integration.py:492` ("OrganizationIntegration does not exist, but Integration does exist") assumes the record was created by the webhook with `sender` filled in. Objections 2 and 3 show that assumption fails in real code paths. Nothing in this repo pins it.

**Notes (not objections):**
- The two `Integration.objects.get(external_id=…)` lookups don't filter by provider (`integration.py:478,494`). The table's uniqueness key is `(provider, external_id)` (`src/sentry/models/integrations/integration.py:70`), so this can raise `MultipleObjectsReturned`. The first unscoped lookup was already in the code before this change. Recommend adding `provider="github"`.
- `integration.py` is 507 lines and the test file is 1,112. Both are over the 250-line limit and have no justification line (02 Coding Practices §3). The diff adds about 90 lines to each.
- The name `ghip` and a function named only `error()` go against the naming rules in 02 Coding Practices §4.
- Deploying will invalidate GitHub setups already in progress, because the signature changes and `is_valid` rejects them (`base.py:146-152`). Users will see "Invalid request." This is acceptable but should be noted.

**Not checked:**
- I did not run any tests, linters or mypy. Plan mode is read-only and this checkout has no test environment set up.
- I did not test against GitHub's real OAuth behaviour (response format, whether a user-authorization code arrives together with `installation_id`).
- I did not review `src/sentry/integrations/github_enterprise/`, the frontend that receives the `postMessage`, the template `github-integration-failed.html`, or `OrganizationIntegration` delete/uninstall semantics beyond what objection 2 depends on.