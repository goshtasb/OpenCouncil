# Council stalled: partial result for session 20261115015929-review-pr

> This document is NOT signed off and NOT approved. No seat agreed to it; `council approve` will refuse it.
> It is the last draft the council produced plus the objections and concerns still open against it, so the
> work spent is not lost: fix the task statement or the draft and open a new session.

- Reason: No unanimous zero-concern sign-off after 2 rounds (max_rounds 2, sign-off revisions 1); nothing was presented to the Operator.
- Rounds completed: 2
- Latest draft: plan-v2.md

## Task

Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (3): src/sentry/integrations/github/integration.py, src/sentry/web/frontend/pipeline_advancer.py, tests/sentry/integrations/github/test_integration.py

```diff
diff --git a/src/sentry/integrations/github/integration.py b/src/sentry/integrations/github/integration.py
index 2e157a08..fa535e4b 100644
--- a/src/sentry/integrations/github/integration.py
+++ b/src/sentry/integrations/github/integration.py
@@ -4,8 +4,10 @@ import logging
 import re
 from collections.abc import Collection, Mapping, Sequence
 from typing import Any
+from urllib.parse import parse_qsl
 
 from django.http import HttpResponse
+from django.urls import reverse
 from django.utils.text import slugify
 from django.utils.translation import gettext_lazy as _
 from rest_framework.request import Request
@@ -13,6 +15,8 @@ from rest_framework.request import Request
 from sentry import features, options
 from sentry.api.utils import generate_organization_url
 from sentry.constants import ObjectStatus
+from sentry.http import safe_urlopen, safe_urlread
+from sentry.identity.github import GitHubIdentityProvider, get_user_info
 from sentry.integrations import (
     FeatureDescription,
     IntegrationFeatures,
@@ -35,6 +39,7 @@ from sentry.tasks.integrations import migrate_repo
 from sentry.tasks.integrations.github.constants import RATE_LIMITED_MESSAGE
 from sentry.tasks.integrations.link_all_repos import link_all_repos
 from sentry.utils import metrics
+from sentry.utils.http import absolute_uri
 from sentry.web.helpers import render_to_response
 
 from .client import GitHubAppsClient, GitHubClientMixin
@@ -108,6 +113,9 @@ API_ERRORS = {
 ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG = _(
     "It seems that your GitHub account has been installed on another Sentry organization. Please uninstall and try again."
 )
+ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST = _(
+    "We could not verify the authenticity of the installation request. We recommend restarting the installation process."
+)
 ERR_INTEGRATION_PENDING_DELETION = _(
     "It seems that your Sentry organization has an installation pending deletion. Please wait ~15min for the uninstall to complete and try again."
 )
@@ -118,6 +126,32 @@ def build_repository_query(metadata: Mapping[str, Any], name: str, query: str) -
     return f"{account_type}:{name} {query}".encode()
 
 
+def error(
+    request,
+    org,
+    error_short="Invalid installation request.",
+    error_long=ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST,
+):
+    return render_to_response(
+        "sentry/integrations/github-integration-failed.html",
+        context={
+            "error": error_long,
+            "payload": {
+                "success": False,
+                "data": {"error": _(error_short)},
+            },
+            "document_origin": get_document_origin(org),
+        },
+        request=request,
+    )
+
+
+def get_document_origin(org) -> str:
+    if org and features.has("organizations:customer-domains", org.organization):
+        return f'"{generate_organization_url(org.organization.slug)}"'
+    return "document.origin"
+
+
 # Github App docs and list of available endpoints
 # https://docs.github.com/en/rest/apps/installations
 # https://docs.github.com/en/rest/overview/endpoints-available-for-github-apps
@@ -307,7 +341,7 @@ class GitHubIntegrationProvider(IntegrationProvider):
         )
 
     def get_pipeline_views(self) -> Sequence[PipelineView]:
-        return [GitHubInstallation()]
+        return [OAuthLoginView(), GitHubInstallation()]
 
     def get_installation_info(self, installation_id: str) -> Mapping[str, Any]:
         client = self.get_client()
@@ -352,15 +386,72 @@ class GitHubIntegrationProvider(IntegrationProvider):
         )
 
 
+class OAuthLoginView(PipelineView):
+    def dispatch(self, request: Request, pipeline) -> HttpResponse:
+        self.determine_active_organization(request)
+
+        ghip = GitHubIdentityProvider()
+        github_client_id = ghip.get_oauth_client_id()
+        github_client_secret = ghip.get_oauth_client_secret()
+
+        installation_id = request.GET.get("installation_id")
+        if installation_id:
+            pipeline.bind_state("installation_id", installation_id)
+
+        if not request.GET.get("state"):
+            state = pipeline.signature
+
+            redirect_uri = absolute_uri(
+                reverse("sentry-extension-setup", kwargs={"provider_id": "github"})
+            )
+            return self.redirect(
+                f"{ghip.get_oauth_authorize_url()}?client_id={github_client_id}&state={state}&redirect_uri={redirect_uri}"
+            )
+
+        # At this point, we are past the GitHub "authorize" step
+        if request.GET.get("state") != pipeline.signature:
+            return error(request, self.active_organization)
+
+        # similar to OAuth2CallbackView.get_token_params
+        data = {
+            "code": request.GET.get("code"),
+            "client_id": github_client_id,
+            "client_secret": github_client_secret,
+        }
+
+        # similar to OAuth2CallbackView.exchange_token
+        req = safe_urlopen(url=ghip.get_oauth_access_token_url(), data=data)
+
+        try:
+            body = safe_urlread(req).decode("utf-8")
+            payload = dict(parse_qsl(body))
+        except Exception:
+            payload = {}
+
+        if "access_token" not in payload:
+            return error(request, self.active_organization)
+
+        authenticated_user_info = get_user_info(payload["access_token"])
+        if "login" not in authenticated_user_info:
+            return error(request, self.active_organization)
+
+        pipeline.bind_state("github_authenticated_user", authenticated_user_info["login"])
+        return pipeline.next_step()
+
+
 class GitHubInstallation(PipelineView):
     def get_app_url(self) -> str:
         name = options.get("github-app.name")
         return f"https://github.com/apps/{slugify(name)}"
 
     def dispatch(self, request: Request, pipeline: Pipeline) -> HttpResponse:
-        if "installation_id" not in request.GET:
+        installation_id = request.GET.get(
+            "installation_id", pipeline.fetch_state("installation_id")
+        )
+        if installation_id is None:
             return self.redirect(self.get_app_url())
 
+        pipeline.bind_state("installation_id", installation_id)
         self.determine_active_organization(request)
 
         integration_pending_deletion_exists = False
@@ -374,57 +465,43 @@ class GitHubInstallation(PipelineView):
             ).exists()
 
         if integration_pending_deletion_exists:
-            document_origin = "document.origin"
-            if self.active_organization and features.has(
-                "organizations:customer-domains", self.active_organization.organization
-            ):
-                document_origin = (
-                    f'"{generate_organization_url(self.active_organization.organization.slug)}"'
-                )
-            return render_to_response(
-                "sentry/integrations/github-integration-failed.html",
-                context={
-                    "error": ERR_INTEGRATION_PENDING_DELETION,
-                    "payload": {
-                        "success": False,
-                        "data": {"error": _("GitHub installation pending deletion.")},
-                    },
-                    "document_origin": document_origin,
-                },
-                request=request,
+            return error(
+                request,
+                self.active_organization,
+                error_short="GitHub installation pending deletion.",
+                error_long=ERR_INTEGRATION_PENDING_DELETION,
             )
 
         try:
             # We want to limit GitHub integrations to 1 organization
             installations_exist = OrganizationIntegration.objects.filter(
-                integration=Integration.objects.get(external_id=request.GET["installation_id"])
+                integration=Integration.objects.get(external_id=installation_id)
             ).exists()
 
         except Integration.DoesNotExist:
-            pipeline.bind_state("installation_id", request.GET["installation_id"])
             return pipeline.next_step()
 
         if installations_exist:
-            document_origin = "document.origin"
-            if self.active_organization and features.has(
-                "organizations:customer-domains", self.active_organization.organization
-            ):
-                document_origin = (
-                    f'"{generate_organization_url(self.active_organization.organization.slug)}"'
-                )
-            return render_to_response(
-                "sentry/integrations/github-integration-failed.html",
-                context={
-                    "error": ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG,
-                    "payload": {
-                        "success": False,
-                        "data": {"error": _("Github installed on another Sentry organization.")},
-                    },
-                    "document_origin": document_origin,
-                },
-                request=request,
+            return error(
+                request,
+                self.active_organization,
+                error_short="Github installed on another Sentry organization.",
+                error_long=ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG,
             )
 
         # OrganizationIntegration does not exist, but Integration does exist.
-        pipeline.bind_state("installation_id", request.GET["installation_id"])
+        try:
+            integration = Integration.objects.get(
+                external_id=installation_id, status=ObjectStatus.ACTIVE
+            )
+        except Integration.DoesNotExist:
+            return error(request, self.active_organization)
+
+        # Check that the authenticated GitHub user is the same as who installed the app.
+        if (
+            pipeline.fetch_state("github_authenticated_user")
+            != integration.metadata["sender"]["login"]
+        ):
+            return error(request, self.active_organization)
+
         return pipeline.next_step()
diff --git a/src/sentry/web/frontend/pipeline_advancer.py b/src/sentry/web/frontend/pipeline_advancer.py
index 63183a4d..cfe97929 100644
--- a/src/sentry/web/frontend/pipeline_advancer.py
+++ b/src/sentry/web/frontend/pipeline_advancer.py
@@ -16,12 +16,6 @@ from sentry.web.frontend.base import BaseView
 PIPELINE_CLASSES = [IntegrationPipeline, IdentityProviderPipeline]
 
 
-# GitHub apps may be installed directly from GitHub, in which case
-# they will redirect here *without* being in the pipeline. If that happens
-# redirect to the integration install org picker.
-FORWARD_INSTALL_FOR = ["github"]
-
-
 from rest_framework.request import Request
 
 
@@ -40,8 +34,11 @@ class PipelineAdvancerView(BaseView):
             if pipeline:
                 break
 
+        # GitHub apps may be installed directly from GitHub, in which case
+        # they will redirect here *without* being in the pipeline. If that happens
+        # redirect to the integration install org picker.
         if (
-            provider_id in FORWARD_INSTALL_FOR
+            provider_id == "github"
             and request.GET.get("setup_action") == "install"
             and pipeline is None
         ):
diff --git a/tests/sentry/integrations/github/test_integration.py b/tests/sentry/integrations/github/test_integration.py
index c6417da8..895219d1 100644
--- a/tests/sentry/integrations/github/test_integration.py
+++ b/tests/sentry/integrations/github/test_integration.py
@@ -12,6 +12,7 @@ import responses
 from django.urls import reverse
 
 import sentry
+from fixtures.github import INSTALLATION_EVENT_EXAMPLE
 from sentry.api.utils import generate_organization_url
 from sentry.constants import ObjectStatus
 from sentry.integrations.github import (
@@ -32,6 +33,7 @@ from sentry.shared_integrations.exceptions import ApiError
 from sentry.silo.base import SiloMode
 from sentry.testutils.cases import IntegrationTestCase
 from sentry.testutils.silo import assume_test_silo_mode, control_silo_test
+from sentry.utils import json
 from sentry.utils.cache import cache
 
 TREE_RESPONSES = {
@@ -111,6 +113,15 @@ class GitHubIntegrationTest(IntegrationTestCase):
         self.gh_org = "Test-Organization"
         pp = 1
 
+        access_token = "xxxxx-xxxxxxxxx-xxxxxxxxxx-xxxxxxxxxxxx"
+        responses.add(
+            responses.POST,
+            "https://github.com/login/oauth/access_token",
+            body=f"access_token={access_token}",
+        )
+
+        responses.add(responses.GET, self.base_url + "/user", json={"login": "octocat"})
+
         responses.add(
             responses.POST,
             self.base_url + f"/app/installations/{self.installation_id}/access_tokens",
@@ -218,6 +229,24 @@ class GitHubIntegrationTest(IntegrationTestCase):
         redirect = urlparse(resp["Location"])
         assert redirect.scheme == "https"
         assert redirect.netloc == "github.com"
+        assert redirect.path == "/login/oauth/authorize"
+        assert (
+            redirect.query
+            == "client_id=github-client-id&state=9cae5e88803f35ed7970fc131e6e65d3&redirect_uri=http://testserver/extensions/github/setup/"
+        )
+
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+                ),
+            )
+        )
+        assert resp.status_code == 302
+        redirect = urlparse(resp["Location"])
+        assert redirect.scheme == "https"
+        assert redirect.netloc == "github.com"
         assert redirect.path == "/apps/sentry-test-app"
 
         # App installation ID is provided
@@ -225,7 +254,7 @@ class GitHubIntegrationTest(IntegrationTestCase):
             "{}?{}".format(self.setup_path, urlencode({"installation_id": self.installation_id}))
         )
 
-        auth_header = responses.calls[0].request.headers["Authorization"]
+        auth_header = responses.calls[2].request.headers["Authorization"]
         assert auth_header == "Bearer jwt_token_1"
 
         self.assertDialogSuccess(resp)
@@ -303,8 +332,15 @@ class GitHubIntegrationTest(IntegrationTestCase):
             ),
             urlencode({"installation_id": self.installation_id}),
         )
+        self.setup_path_2 = "{}?{}".format(
+            self.setup_path,
+            urlencode(
+                {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+            ),
+        )
         with self.feature({"organizations:customer-domains": [self.organization_2.slug]}):
             resp = self.client.get(self.init_path_2)
+            resp = self.client.get(self.setup_path_2)
             self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
             assert (
                 b'{"success":false,"data":{"error":"Github installed on another Sentry organization."}}'
@@ -330,6 +366,8 @@ class GitHubIntegrationTest(IntegrationTestCase):
 
         # Try again and should be successful
         resp = self.client.get(self.init_path_2)
+        resp = self.client.get(self.setup_path_2)
+
         self.assertDialogSuccess(resp)
         integration = Integration.objects.get(external_id=self.installation_id)
         assert integration.provider == "github"
@@ -347,7 +385,73 @@ class GitHubIntegrationTest(IntegrationTestCase):
         resp = self.client.get(
             "{}?{}".format(self.setup_path, urlencode({"installation_id": self.installation_id}))
         )
-        assert b"The GitHub installation could not be found." in resp.content
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "ddd023d87a913d5226e2a882c4c4cc05"}
+                ),
+            )
+        )
+        assert b"Invalid installation request." in resp.content
+
+    @responses.activate
+    def test_github_user_mismatch(self):
+        self._stub_github()
+
+        # Emulate GitHub installation
+        init_path_1 = "{}?{}".format(
+            reverse(
+                "sentry-organization-integrations-setup",
+                kwargs={
+                    "organization_slug": self.organization.slug,
+                    "provider_id": self.provider.key,
+                },
+            ),
+            urlencode({"installation_id": self.installation_id}),
+        )
+        self.client.get(init_path_1)
+
+        webhook_event = json.loads(INSTALLATION_EVENT_EXAMPLE)
+        webhook_event["installation"]["id"] = self.installation_id
+        webhook_event["sender"]["login"] = "attacker"
+        resp = self.client.post(
+            path="/extensions/github/webhook/",
+            data=json.dumps(webhook_event),
+            content_type="application/json",
+            HTTP_X_GITHUB_EVENT="installation",
+            HTTP_X_HUB_SIGNATURE="sha1=d184e6717f8bfbcc291ebc8c0756ee446c6c9486",
+            HTTP_X_GITHUB_DELIVERY="00000000-0000-4000-8000-1234567890ab",
+        )
+        assert resp.status_code == 204
+
+        # Validate the installation user
+        user_2 = self.create_user("foo@example.com")
+        org_2 = self.create_organization(name="Rowdy Tiger", owner=user_2)
+        self.login_as(user_2)
+        init_path_2 = "{}?{}".format(
+            reverse(
+                "sentry-organization-integrations-setup",
+                kwargs={
+                    "organization_slug": org_2.slug,
+                    "provider_id": self.provider.key,
+                },
+            ),
+            urlencode({"installation_id": self.installation_id}),
+        )
+        setup_path_2 = "{}?{}".format(
+            self.setup_path,
+            urlencode(
+                {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+            ),
+        )
+        with self.feature({"organizations:customer-domains": [org_2.slug]}):
+            resp = self.client.get(init_path_2)
+            resp = self.client.get(setup_path_2)
+            self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
+            assert resp.status_code == 200
+            assert b'window.opener.postMessage({"success":false' in resp.content
+            assert b"Invalid installation request." in resp.content
 
     @responses.activate
     def test_disable_plugin_when_fully_migrated(self):
@@ -594,6 +698,17 @@ class GitHubIntegrationTest(IntegrationTestCase):
             resp = self.client.get(
                 "{}?{}".format(self.init_path, urlencode({"installation_id": self.installation_id}))
             )
+            resp = self.client.get(
+                "{}?{}".format(
+                    self.setup_path,
+                    urlencode(
+                        {
+                            "code": "12345678901234567890",
+                            "state": "9cae5e88803f35ed7970fc131e6e65d3",
+                        }
+                    ),
+                )
+            )
 
         assert resp.status_code == 200
         self.assertTemplateUsed(resp, "sentry/integrations/github-integration-failed.html")
@@ -615,6 +730,14 @@ class GitHubIntegrationTest(IntegrationTestCase):
         resp = self.client.get(
             "{}?{}".format(self.init_path, urlencode({"installation_id": self.installation_id}))
         )
+        resp = self.client.get(
+            "{}?{}".format(
+                self.setup_path,
+                urlencode(
+                    {"code": "12345678901234567890", "state": "9cae5e88803f35ed7970fc131e6e65d3"}
+                ),
+            )
+        )
         self.assertDialogSuccess(resp)
         integration = Integration.objects.get(external_id=self.installation_id)
         assert integration.provider == "github"
```

## Chief Engineer's reply to v2 (open objections)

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

## Last draft (plan-v2, not approved)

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
