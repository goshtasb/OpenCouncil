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
1. **`src/sentry/integrations/github/integration.py:408` and `:418`: the OAuth `state` value is a constant anyone can compute, so it gives no CSRF protection.** The code uses `pipeline.signature` as `state`. In `src/sentry/pipeline/base.py:132-133` that value is `md5_text(*pipe_ids)`, built only from the module and class names of the pipeline views. It is the same for every user, session and deployment. The tests confirm this: they hardcode `9cae5e88803f35ed7970fc131e6e65d3`. An attacker can send a victim a link to `/extensions/github/setup/?code=<attacker's code>&state=9cae5e88…`. The check on line 418 passes, and the victim's pipeline then records the attacker's GitHub login as `github_authenticated_user`. That is the value the new sender check trusts.
   - **Fix:** generate a random nonce per pipeline (e.g. `secrets.token_hex`), save it with `pipeline.bind_state("oauth_state", …)`, and compare against it with `constant_time_compare`.

=== S2 (blocking finding) ===
2. **`integration.py:500-505`: `KeyError` crash when the integration has no `metadata["sender"]`.** `sender` is only written when the integration came from the installation webhook (`webhook.py:202-209`, used by `build_integration` at `integration.py:376-377`). Integrations created through the setup pipeline don't have it, and neither do older rows; the test at `test_integration.py:302-309` shows such metadata with no `sender`. Example: an org uninstalls on the Sentry side, which deletes the OrganizationIntegration but keeps the Integration, then reinstalls. The flow reaches `integration.metadata["sender"]["login"]` and returns a 500.
   - **Fix:** use `integration.metadata.get("sender", {}).get("login")` and decide explicitly what happens when it is missing (safest is to reject).

=== S3 (blocking finding) ===
3. **`integration.py:478-479`: no sender check when the Integration doesn't exist yet.** If there is no Integration row (the webhook hasn't arrived yet, or delivery failed), `GitHubInstallation` calls `pipeline.next_step()` without checking the GitHub user. `build_integration` (`integration.py:351-379`) doesn't check ownership either. So anyone who knows or guesses an `installation_id` can claim it in that window. The OAuth identity is collected but never compared with the installation's account or sender on this path.
   - **Fix:** on this path, check the authenticated user against the installation, e.g. through GitHub's user-installations API using the OAuth token.

=== S4 (blocking finding) ===
4. **`tests/sentry/integrations/github/test_integration.py:379-396`: `test_installation_not_found` no longer tests a missing installation.** The second request sends `state=ddd023d8…`, which doesn't match the signature, so the response comes from the state-mismatch error at `integration.py:418-419`. The 404 response it stubs is never reached. The old assertion `"The GitHub installation could not be found."` (raised at `integration.py:356`) was replaced, so that path now has no test.
   - **Fix:** send the correct state so the request reaches `build_integration`, assert the original message, and add a separate test for a wrong state.

=== S5 (blocking finding) ===
5. **Missing tests for the new paths.** No test covers:
   - a GitHub user who matches the sender (the success path at `integration.py:507`);
   - an Integration without `sender` (item 2);
   - an existing but inactive Integration (`integration.py:493-498`);
   - a failed token exchange (no `access_token`);
   - `/user` returning no `login`.

   In `test_github_installed_on_another_org`, the Integration is deleted (`test_integration.py:362-364`) before the "successful" retry, so the sender check never runs there.

=== S6 (non-blocking finding) ===
1. **`integration.py:411-413`: the authorize URL is built with an f-string without URL-encoding.** `redirect_uri` and `client_id` should be encoded with `urlencode`.

=== S7 (non-blocking finding) ===
2. **`integration.py:428` and `:436`: network and HTTP errors aren't handled.** `safe_urlopen` sits outside the `try`, and `get_user_info` calls `raise_for_status()` (`identity/github/provider.py:16`). Network errors or HTTP errors from GitHub therefore return a 500 instead of the `error()` page.

=== S8 (non-blocking finding) ===
3. **`integration.py:420-425`: a missing `code` isn't checked.** If the user denies authorization, GitHub sends back `error=access_denied`; the request is still forwarded with `code=None`. Return `error()` straight away instead.

=== S9 (non-blocking finding) ===
4. **`integration.py:474-476` vs `:492-498`: inconsistent handling of non-active Integrations.** The first lookup ignores `status`; the second requires `ACTIVE`. An existing but disabled Integration with no OrganizationIntegration now gets the generic "Invalid installation request." message. Before this change it continued to the next step. That behaviour change is undocumented and untested.

=== S10 (non-blocking finding) ===
5. **`integration.py:390`: missing type annotation.** `pipeline` has none, unlike `GitHubInstallation.dispatch`, where it is typed `Pipeline`.

=== S11 (non-blocking finding) ===
6. **`integration.py:142`: `_(error_short)` translates a runtime variable.** `gettext_lazy` on a variable won't be picked up when translation strings are extracted. Wrap the literals where they are written instead.

=== S12 (non-blocking finding) ===
7. **`test_integration.py:257`: brittle test index.** `responses.calls[2]` relies on the exact order of HTTP calls.

**Checked and correct:**

=== S13 (non-blocking finding) ===
- The hardcoded `X-Hub-Signature` in `test_github_user_mismatch` is valid. I recomputed the HMAC-SHA1 of the modified payload with the default empty test secret and got `d184e6717f8bfbcc291ebc8c0756ee446c6c9486`.

=== S14 (non-blocking finding) ===
- The `pipeline_advancer.py` change only inlines `FORWARD_INSTALL_FOR`; behaviour is unchanged.

=== S15 (non-blocking finding) ===
- `GitHubIdentityProvider.get_oauth_client_id`, `get_oauth_client_secret` and `get_user_info` all exist.

I did not run the test suite; all findings come from reading the code.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
