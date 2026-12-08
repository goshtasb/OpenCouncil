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
=== S1 (blocking finding) ===
1. **`src/sentry/integrations/github/integration.py:404` and `:412`: the OAuth `state` is the same for every user, so it gives no CSRF protection.**
   - `pipeline.signature` is `md5_text(*pipe_ids)` over the pipeline view class names (`src/sentry/pipeline/base.py:132-133`). That gives the same value for every user and session, which is why the tests can hardcode `9cae5e88803f35ed7970fc131e6e65d3`.
   - Anyone can guess it, so the check at `:412` stops nothing. An attacker can make a victim's browser hit the setup callback with the attacker's own `code` and this known `state`. That plants the attacker's GitHub login in the victim's pipeline as `github_authenticated_user`.
   - **Fix:** do what `OAuth2LoginView` does (`src/sentry/identity/oauth2.py:244-251`). Generate `secrets.token_hex()`, `bind_state("state", state)`, and compare against `pipeline.fetch_state("state")` on the callback. Update the tests so they stop hardcoding the state.

=== S2 (blocking finding) ===
2. **`src/sentry/integrations/github/integration.py:501-504`: `integration.metadata["sender"]["login"]` raises a `KeyError` when there is no `sender`.**
   - `sender` is only written when the state contains it (`integration.py:376-377`). The pipeline path never adds it, so any Integration created through the normal pipeline, or before this change, has no `sender`.
   - If such an Integration exists with no OrganizationIntegration (for example after it was removed from an org), the setup step returns a 500 instead of the error page. `installation.py:44` already guards against this case.
   - **Fix:** use `integration.metadata.get("sender", {}).get("login")` and decide on purpose what happens when it's missing (deny or allow). Add a test for that case.

=== S3 (blocking finding) ===
3. **`src/sentry/integrations/github/integration.py:479-482`: when the Integration doesn't exist yet, the installer check is skipped entirely.**
   - The `Integration.DoesNotExist` branch goes straight to `pipeline.next_step()` without comparing `github_authenticated_user` to anyone.
   - The `installation_id` comes from the request, so a caller can supply someone else's installation ID before GitHub's webhook has created the row, or when the webhook is never delivered. The integration then gets built through `build_integration` with no ownership check. The fix only protects installations whose webhook arrived first.
   - **Fix:** in this branch, check the authenticated user against GitHub's own record of who owns the installation. For example, look up the installation with the app client and check that the authenticated user is a member or admin of the account, or refuse until the webhook-created row with `sender` exists.
   - No test covers this branch together with a mismatched user.

=== S4 (blocking finding) ===
4. **`src/sentry/integrations/github/integration.py:423` and `:434`: network and HTTP errors are not handled, so they become 500s.**
   - `safe_urlopen(...)` is outside the `try`. `get_user_info` calls `resp.raise_for_status()` (`src/sentry/identity/github/provider.py:16`), and nothing catches that either.
   - A GitHub outage, a timeout, or a revoked or invalid token gives an unhandled exception instead of the `error()` dialog.
   - **Fix:** wrap both calls and return `error(request, self.active_organization)` on failure. Add tests for a token response without `access_token` and for a non-200 response from `/user`.

=== S5 (blocking finding) ===
5. **`tests/sentry/integrations/github/test_integration.py:379-396`: `test_installation_not_found` no longer tests what its name says.**
   - It now sends `state=ddd023d87a913d5226e2a882c4c4cc05`, which doesn't match the signature, so it fails at the state check (`integration.py:412`). The path where GitHub returns 404 for the installation never runs.
   - That path still raises `"The GitHub installation could not be found."` (`integration.py:356`), and no test covers it any more.
   - **Fix:** send the correct state so the 404 path runs, and keep the original assertion. Add a separate, explicitly named test for a state mismatch.

=== S6 (non-blocking finding) ===
1. **`integration.py:406-411`:** `redirect_uri` and `state` are pasted into the authorize URL without encoding. Build the query with `urlencode` the way `oauth2.py:249` does.

=== S7 (non-blocking finding) ===
2. **`integration.py:501-504`:** the check compares GitHub logins, which users can rename. `get_user_info` returns an `id` and the webhook stores `sender.id` (`webhook.py:205`), so compare the immutable IDs instead.

=== S8 (non-blocking finding) ===
3. **`integration.py:416-420`:** the token request leaves out `redirect_uri`, unlike `OAuth2CallbackView.get_token_params`. It also doesn't look at GitHub's `error` / `error_description` fields or the `error=access_denied` callback; it falls through to the generic message. Logging these, as `oauth2.py:320-345` does, would help debugging.

=== S9 (non-blocking finding) ===
4. **`integration.py:466-469` vs `:496-500`:** the Integration is fetched twice, the second time with `status=ACTIVE`. An inactive Integration with no org links hits the generic "Invalid installation request." error, and nothing logs why. Fetch it once and handle the status explicitly.

=== S10 (non-blocking finding) ===
5. **`integration.py:129-142`:** `_(error_short)` translates a runtime string, so the default `"Invalid installation request."` is never picked up for translation. Mark the literals with `_()` where they are defined.

=== S11 (non-blocking finding) ===
6. **Brittle tests:**
   - The `state` hashes are hardcoded in several places (lines 235, 245, 338, 444, 706, 737).
   - `responses.calls[2]` (`test_integration.py:257`) depends on the exact order of HTTP calls.
   - The `HTTP_X_HUB_SIGNATURE` value in `test_github_user_mismatch` (`:425`) is hardcoded against a re-serialized body. I did not run the test, so I haven't confirmed that signature matches.

=== S12 (non-blocking finding) ===
7. **Missing test:** no test covers the direct "installed from GitHub" path. That is `setup_action=install` with no pipeline (`pipeline_advancer.py:40-48`), followed by the new OAuth step in front.

=== S13 (non-blocking finding) ===
8. **`pipeline_advancer.py`:** removing `FORWARD_INSTALL_FOR` is a pure refactor with no behaviour change. Nothing else in `src` or `tests` references it.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
