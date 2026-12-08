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
1. **`src/sentry/integrations/github/integration.py:402` and `:412`: the OAuth `state` is a fixed value anyone can work out, so it gives no CSRF protection.** `pipeline.signature` is `md5_text(*pipe_ids)`, built only from the view class names (`src/sentry/pipeline/base.py:132-133`). It is the same for every user and session. The tests hardcode it as `9cae5e88803f35ed7970fc131e6e65d3`. An attacker can send a victim to `/extensions/github/setup/?code=<attacker's code>&state=9cae5e…`. The victim's pipeline then records the attacker's GitHub login as `github_authenticated_user`. The existing OAuth view does this correctly (`src/sentry/identity/oauth2.py:245-252`, `:325`): it generates a nonce with `secrets.token_hex()`, binds it into the pipeline state, and compares against that. Do the same here and use a constant-time comparison.

=== S2 (blocking finding) ===
2. **`src/sentry/integrations/github/integration.py:503`: `integration.metadata["sender"]["login"]` raises a `KeyError` (500) when the Integration was created through the Sentry pipeline.** `build_integration` only adds `sender` when the state contains it (`integration.py:376-377`). Only the webhook passes it (`webhook.py:202-208`), and `test_basic_flow` confirms pipeline-created metadata has no `sender`. The case that breaks:
   - an org installs via Sentry, so the Integration has no `sender`;
   - the org uninstalls in Sentry, which deletes the OrganizationIntegration but leaves the Integration;
   - anyone re-installs that installation, reaches line 503, and gets a crash.

   Handle a missing `sender` explicitly, either by rejecting cleanly or by verifying another way (see 3). Add a test for it.

=== S3 (blocking finding) ===
3. **`src/sentry/integrations/github/integration.py:481-482`: the ownership check only runs when the Integration row already exists, so a race gets around it.** If the attacker submits a victim's `installation_id` before the `installation.created` webhook arrives (or if it never arrives), `Integration.DoesNotExist` leads straight to `pipeline.next_step()`. Then `build_integration` links the installation with no check on who the user is. The OAuth token obtained in step 1 is never used to confirm the user can access that installation. Check the token against `installation_id` on every path, for example with `GET /user/installations`, instead of only comparing against `metadata.sender` when the row exists.

=== S4 (blocking finding) ===
4. **`src/sentry/integrations/github/integration.py:423` and `:434`: network and HTTP errors are not handled and will cause 500s.** `safe_urlopen` sits outside the `try`. `get_user_info` calls `resp.raise_for_status()` (`src/sentry/identity/github/provider.py:16`), so a 401 or 5xx from GitHub raises out of `dispatch`. The existing `OAuth2CallbackView.exchange_token` catches `SSLError` and `ConnectionError` (`oauth2.py:287-302`). Wrap both calls and return `error(...)`.

=== S5 (blocking finding) ===
5. **`tests/sentry/integrations/github/test_integration.py:379-394`: `test_installation_not_found` no longer tests what its name says.** It now sends `state=ddd023d87a913d5226e2a882c4c4cc05`, which is not the pipeline signature. So it gets the state-mismatch error, "Invalid installation request.", and never reaches the mocked 404 / "The GitHub installation could not be found." path in `build_integration` (`integration.py:351-354`). Its first request also goes to `setup_path` without starting a pipeline. As a result, the 404 handling has lost its test coverage. Restore a test that goes through OAuth with a valid state and asserts the 404 message.

=== S6 (blocking finding) ===
6. **Tests are missing for the new security-relevant branches:**
   - the success path where the Integration exists, no OrganizationIntegration exists, and the logged-in user matches the `sender` (lines 492-506);
   - state mismatch tested on its own;
   - `access_token` missing from the token response (`:431`);
   - `login` missing from the user info (`:435`);
   - an inactive Integration (`:497`).

   `test_github_user_mismatch` (`:399`) only covers the reject case.

=== S7 (non-blocking finding) ===
1. **`integration.py:407-408`: query parameters are built by string interpolation with no encoding.** `redirect_uri` contains `:` and `/` and is not URL-encoded. Use `urlencode` (the existing view does, `oauth2.py:250`). The test assertion at `test_integration.py:233-236` is tied to the unencoded form and would need updating.

=== S8 (non-blocking finding) ===
2. **`integration.py:501-504`: the check compares `login` (a username), which can change.** If a user renames their account between installing and linking, a legitimate install is rejected. The webhook already stores `sender.id` (`webhook.py:205`), so compare `id` with the `/user` `id` instead.

=== S9 (non-blocking finding) ===
3. **`integration.py:390`: the `pipeline` parameter has no type annotation**, unlike `GitHubInstallation.dispatch` (`:404`).

=== S10 (non-blocking finding) ===
4. **`integration.py:141`: `_(error_short)` passes a runtime variable to `gettext`.** String extraction won't pick it up. Wrap the literals where they are written at the call sites.

=== S11 (non-blocking finding) ===
5. **`test_integration.py:257`: `responses.calls[2]` depends on call order and breaks if the stubs are reordered.** Look up the call by URL instead.

=== S12 (non-blocking finding) ===
6. **`test_integration.py:423`: the webhook HMAC is hardcoded (`sha1=d184e6…`) against a body the test changes.** If the fixture or the secret changes, it fails with a confusing error. Compute it from the configured webhook secret.

=== S13 (non-blocking finding) ===
7. **The OAuth callback goes to `/extensions/github/setup/`, so that URL has to be registered as the GitHub App's callback URL.** Nothing in this repo checks that, so it is an unverified deployment requirement.

=== S14 (non-blocking finding) ===
8. **`src/sentry/web/frontend/pipeline_advancer.py:41`: inlining `FORWARD_INSTALL_FOR` is a harmless refactor.** I searched `src` and `tests` and found no other references to it.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
