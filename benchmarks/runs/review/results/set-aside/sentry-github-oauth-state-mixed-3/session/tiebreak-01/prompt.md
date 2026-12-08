# Council Tie-Break — Session 20261115033312-review-pr, Round 1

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

## Current Draft
# Product Brief

## Executive Summary
This change hardens the GitHub App integration installation pipeline against unauthorized installation hijacking. It prepends an OAuth login step (`OAuthLoginView`) to the GitHub integration setup pipeline so Sentry authenticates the installing user's GitHub identity and verifies that their GitHub `login` matches the `sender.login` recorded from GitHub's `installation` webhook before linking an existing unclaimed `Integration` to a Sentry organization. However, the diff contains critical security, reliability, and test defects that must be fixed before shipping.

## Problem Statement & Impact
When a user installs the Sentry GitHub App directly from GitHub, `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:201-210`) creates an active `Integration` record keyed by `installation_id` with `metadata["sender"]["login"]`, before an `OrganizationIntegration` is created. Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) linked any unclaimed `installation_id` passed in `request.GET` without verifying that the requesting Sentry user owned the GitHub account that performed the installation, enabling cross-tenant installation hijacking if an `installation_id` was guessed or leaked.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`) to authenticate the user's GitHub `login` via OAuth (`src/sentry/integrations/github/integration.py:389-439`).
  - Extracting shared error rendering (`error`, `get_document_origin`) in `src/sentry/integrations/github/integration.py:129-152`.
  - Verifying `pipeline.fetch_state("github_authenticated_user") == integration.metadata["sender"]["login"]` when attaching an existing `Integration` without an `OrganizationIntegration` (`src/sentry/integrations/github/integration.py:493-506`).
  - Restricting `PipelineAdvancerView` direct-install forwarding to `provider_id == "github"` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - Remediating six defects introduced in the diff: (1) broken `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`), (2) static OAuth `state` parameter (`src/sentry/integrations/github/integration.py:402,412`), (3) missing `provider="github"` filter and unguarded `metadata["sender"]` lookup (`src/sentry/integrations/github/integration.py:478,494,503`), (4) bypassed sender verification when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481-482`), (5) missing `request.subdomain` state binding (`src/sentry/integrations/github/integration.py:401-409`), and (6) unhandled HTTP errors in `OAuthLoginView` (`src/sentry/integrations/github/integration.py:423,434`).
- **Out of Scope**:
  - Changes to `GitHubEnterpriseIntegrationProvider` (`src/sentry/integrations/github_enterprise/integration.py:300-438`), which already uses `NestedPipelineView` and `/api/v3/user/installations`.
  - Webhook deletion handling (`src/sentry/integrations/github/webhook.py:212-262`).

## User Journeys & Jobs-to-be-Done
1. **In-Sentry Install**: As a Sentry Org Admin (`org:integrations` scope, `src/sentry/web/frontend/organization_integration_setup.py:19`), when I start GitHub setup at `/organizations/{slug}/integrations/github/setup/`, I authenticate via GitHub OAuth, install the app on GitHub, and return to `/extensions/github/setup/` so my GitHub installation is linked to my Sentry org.
2. **External GitHub Install**: As a GitHub Admin installing the app on GitHub.com, I am redirected to `/extensions/github/setup/?installation_id={id}&setup_action=install`, forwarded to `/extensions/external-install/github/{id}/` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`), select my Sentry org, complete GitHub OAuth, and have my identity verified against `integration.metadata["sender"]["login"]`.
3. **Hijack Prevention**: As a security control, when a user attempts to claim an `installation_id` whose `sender.login` does not match their OAuth `login`, setup fails with `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST` (`src/sentry/integrations/github/integration.py:116-118,500-505`).

## Success Metrics
- **Prioritization (WSJF)**: Cost of Delay = 10 (blocks cross-organization integration hijacking vulnerability) / Job Duration = 2 = WSJF 5.0 (Immediate P0 security fix).
- **North Star Metric**: 0 unauthorized cross-organization GitHub `OrganizationIntegration` bindings; 100% of external-install claims verified against authenticated GitHub user identity.
- **Guardrail Metrics**: Legitimate GitHub integration install completion rate (`integrations.pipeline_step` analytics event in `src/sentry/integrations/pipeline.py:89` and `dialog_response` success rate in `src/sentry/integrations/pipeline.py:247-254`) MUST NOT regress by >0.5% from baseline.

## Risks & Mitigations
- **OAuth CSRF via Static `state`**: `OAuthLoginView` uses `pipeline.signature` (`md5_text(*pipe_ids)` = `"9cae5e88803f35ed7970fc131e6e65d3"`, `src/sentry/pipeline/base.py:132-133`) as OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`). *Mitigation*: Generate a per-session random `secrets.token_hex()` state and bind it in pipeline state (`src/sentry/identity/oauth2.py:245-252`), or validate bound state.
- **Webhook Race / Missing `sender` Metadata**: If `Integration` is created without `sender` metadata (`src/sentry/integrations/github/integration.py:376-377`) or `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), `integration.metadata["sender"]["login"]` (`src/sentry/integrations/github/integration.py:503`) either raises `KeyError` or is skipped. *Mitigation*: Use `.get("sender", {}).get("login")` and filter `Integration.objects.get` by `provider=GitHubIntegrationProvider.key`.
- **Customer Domain Redirect Drop**: `OAuthLoginView` omits `pipeline.bind_state("subdomain", request.subdomain)`, breaking `PipelineAdvancerView` subdomain restoration (`src/sentry/web/frontend/pipeline_advancer.py:54-61`). *Mitigation*: Bind `request.subdomain` when present.

## Key Assumptions & Chief Architect Rulings
- GitHub App `installation` webhook (`action="created"`, `src/sentry/integrations/github/webhook.py:201-210`) populates `integration.metadata["sender"]["login"]` for external installations prior to pipeline completion.
- Single-org constraint per GitHub `installation_id` (`src/sentry/integrations/github/integration.py:476-490`) remains a product invariant.

# PRD

## Verified Baseline
- Base commit: `431c41d4507aa01d79be407f404b4ca6dac10b46`.
- Modified files:
  - `src/sentry/integrations/github/integration.py:1-507`
  - `src/sentry/web/frontend/pipeline_advancer.py:1-64`
  - `tests/sentry/integrations/github/test_integration.py:1-1112`
- Related dependencies in worktree: `src/sentry/integrations/github/webhook.py:186-211`, `src/sentry/identity/github/provider.py:7-40`, `src/sentry/pipeline/base.py:127-278`, `src/sentry/integrations/pipeline.py:83-259`.

## Functional Requirements
- **FR-1 (Pipeline Ordering)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* an initialized GitHub `IntegrationPipeline`, *When* step 0 executes, *Then* `OAuthLoginView.dispatch` runs before `GitHubInstallation.dispatch`.
- **FR-2 (OAuth Initiation & State Binding)**: When `request.GET` lacks `"state"`, `OAuthLoginView.dispatch` MUST bind `installation_id` if present in `request.GET` (`src/sentry/integrations/github/integration.py:397-399`), bind `request.subdomain` if present (`src/sentry/web/frontend/pipeline_advancer.py:54-61`), and redirect (HTTP 302) to `https://github.com/login/oauth/authorize` with `client_id`, `state`, and `redirect_uri` (`src/sentry/integrations/github/integration.py:401-410`).
  - *Given* a GET to `init_path` with `installation_id=install_1`, *When* `OAuthLoginView` dispatches, *Then* `installation_id` is saved in pipeline state and a 302 redirect to `/login/oauth/authorize` is returned.
- **FR-3 (OAuth Callback & Token Exchange)**: On callback with `"state"`, `OAuthLoginView.dispatch` MUST verify `state`, exchange `code` via `safe_urlopen` at `ghip.get_oauth_access_token_url()`, fetch the user via `get_user_info(payload["access_token"])`, bind `github_authenticated_user` to `authenticated_user_info["login"]`, and advance via `pipeline.next_step()`; if `state` mismatches, `access_token` or `login` is missing, or the upstream call fails, it MUST return `error(request, self.active_organization)` (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* an invalid `state` or failed token/user lookup, *When* `OAuthLoginView.dispatch` executes, *Then* it renders `sentry/integrations/github-integration-failed.html` with `"Invalid installation request."`.
- **FR-4 (Installation Lookup & Sender Verification)**: `GitHubInstallation.dispatch` MUST resolve `installation_id` from `request.GET` or `pipeline.fetch_state("installation_id")` (redirecting to `get_app_url()` if `None`), reject pending-deletion org integrations (`src/sentry/integrations/github/integration.py:457-473`), reject already-linked installations (`src/sentry/integrations/github/integration.py:475-490`), and when an unclaimed `Integration(provider="github", external_id=installation_id, status=ObjectStatus.ACTIVE)` exists, MUST verify `pipeline.fetch_state("github_authenticated_user") == integration.metadata.get("sender", {}).get("login")`, returning `error(request, self.active_organization)` on mismatch (`src/sentry/integrations/github/integration.py:493-507`).
  - *Given* an active unclaimed `Integration` with `metadata["sender"]["login"] == "attacker"` and `github_authenticated_user == "octocat"`, *When* `GitHubInstallation.dispatch` runs, *Then* it renders `github-integration-failed.html` and creates no `OrganizationIntegration`.
- **FR-5 (Direct GitHub Install Forwarding)**: `PipelineAdvancerView.handle` MUST redirect to `reverse("integration-installation", args=[provider_id, installation_id])` when `provider_id == "github"`, `request.GET.get("setup_action") == "install"`, and `pipeline is None` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - *Given* `pipeline is None` and GET `/extensions/github/setup/?installation_id=123&setup_action=install`, *When* `PipelineAdvancerView.handle` runs, *Then* it returns HTTP 302 to `/extensions/external-install/github/123/`.

## Non-Functional Requirements
- **Performance**: `OAuthLoginView` adds 2 outbound HTTP calls to GitHub (`POST /login/oauth/access_token`, `GET /user`); p95 setup pipeline completion latency MUST remain ≤ 3,000 ms (bounded by `safe_urlopen` default 30s timeout).
- **Reliability & Error Budget**: 0 unhandled 5xx exceptions on malformed OAuth responses, missing `sender` metadata, or 404 installation lookups; setup endpoint availability ≥ 99.9%.
- **Security & Privacy**: Data classification: Restricted (OAuth `access_token`). Minimization: `OAuthLoginView` MUST only persist `authenticated_user_info["login"]` in Redis session state (`TTL = 600s` per `EXPIRATION_TTL` in `src/sentry/utils/session_store.py:8`) and MUST NOT persist the user's OAuth `access_token` in `Integration.metadata`.
- **Accessibility & i18n**: All user-facing error strings (`ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST`, `error_short`) MUST be wrapped in `gettext_lazy` (`_`) (`src/sentry/integrations/github/integration.py:116-118,141`) and rendered via existing modal template `sentry/integrations/github-integration-failed.html` (WCAG 2.2 AA).
- **Cost**: 1 additional Redis `setex` write (< 1 KB, 600s TTL) and 2 outbound GitHub HTTP requests per installation attempt.

## Invariants & Architecture Compliance
- Control Silo boundary: `Integration`, `OrganizationIntegration`, `OrganizationIntegrationSetupView` (`@control_silo_view`, `src/sentry/web/frontend/organization_integration_setup.py:17`), and `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:186-189`) execute in Control Silo.
- Customer Domains: `get_document_origin(org)` (`src/sentry/integrations/github/integration.py:149-152`) MUST emit `generate_organization_url(org.organization.slug)` when `organizations:customer-domains` is active for `postMessage` target origin safety.

## Engineering Standards Compliance
- **S-00 Manifest**: Full-stack/module modification; `S-01`, `S-02`, and `S-03` apply.
- **S-01 Architecture §1 & §2**: All GitHub pipeline logic stays encapsulated within `src/sentry/integrations/github/integration.py` without cross-domain imports; `PipelineAdvancerView` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`) handles generic routing.
- **S-02 Coding Practices §1.1 (SRP), §3 (File-Size Limits), & §5 (Error Handling)**:
  - `src/sentry/integrations/github/integration.py` is 507 lines and `tests/sentry/integrations/github/test_integration.py` is 1,112 lines (exceeding the 250-line review trigger in `02 Coding Practices §3`). New helpers (`error`, `get_document_origin`) are pure/isolated, and any file kept >250 lines for slice cohesion SHOULD carry a top-of-file justification or extract pipeline views.
  - Per `02 Coding Practices §5`, system boundaries in `OAuthLoginView.dispatch` (`safe_urlopen` at line 423, `get_user_info` at line 434) and `GitHubInstallation.dispatch` (`Integration.objects.get` at lines 478, 494 and `metadata.get("sender")` at line 503) MUST handle boundary failures cleanly without leaking 500s.
- **S-03 Documentation §5**: Inline comments in `src/sentry/integrations/github/integration.py:411,492,500` explain *why* each step validates state and sender identity.

## Standards & Compliance
- **Security**: Mitigates CWE-284 / CWE-639 (Insecure Direct Object Reference on `installation_id`) by binding installation claims to the authenticated GitHub user.
- **Rollback**: Stateless pipeline step change; revert commit cleanly restores single-step `[GitHubInstallation()]` pipeline (active in-flight 10-minute Redis pipeline sessions reset on signature change).

## Unverified Claims
- **UC-1 (Webhook Delivery Ordering)**: `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:475-505`) assumes GitHub delivers the `installation` webhook (`src/sentry/integrations/github/webhook.py:201-210`) before the user hits `GitHubInstallation` with `installation_id`; when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), sender verification is skipped. *Verification check*: Verify whether `Integration.DoesNotExist` must fail closed or verify user access via GitHub API `GET /user/installations` (`src/sentry/integrations/github_enterprise/integration.py:374-390`) before merge.
- **UC-2 (GitHub OAuth Response Format)**: `OAuthLoginView` (`src/sentry/integrations/github/integration.py:426-427`) assumes `https://github.com/login/oauth/access_token` always returns URL-encoded form data (`parse_qsl`). *Verification check*: Confirm with unit test covering non-200 / error responses from `safe_urlopen` and `get_user_info`.

## Test Plan
- **Level**: Control-silo integration tests in `tests/sentry/integrations/github/test_integration.py` using `IntegrationTestCase` and mocked HTTP (`responses`).
- **Required Test Fixes & Additions**:
  1. `test_basic_flow` (`tests/sentry/integrations/github/test_integration.py:295-315`): Verifies happy-path 2-step OAuth + installation setup.
  2. `test_github_installed_on_another_org` (`tests/sentry/integrations/github/test_integration.py:317-377`): Verifies `ERR_INTEGRATION_EXISTS_ON_ANOTHER_ORG` with customer domains.
  3. `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`): **MUST BE FIXED** — currently passes stale state `"ddd023d87a913d5226e2a882c4c4cc05"` and calls `self.setup_path` instead of `self.init_path`, testing OAuth state failure instead of a 404 from `/app/installations/{installation_id}`. Must use valid state to reach `build_integration` (`src/sentry/integrations/github/integration.py:354-356`) and assert `b"The GitHub installation could not be found." in resp.content`, with a separate `test_oauth_invalid_state` test for `b"Invalid installation request."`.
  4. `test_github_user_mismatch` (`tests/sentry/integrations/github/test_integration.py:399-455`): Verifies webhook `sender.login = "attacker"` vs OAuth user `"octocat"` returns `github-integration-failed.html` with `"Invalid installation request."`.
  5. `test_github_prevent_install_until_pending_deletion_is_complete` (`tests/sentry/integrations/github/test_integration.py:680-747`): Verifies `ERR_INTEGRATION_PENDING_DELETION`.

## Traceability
- **FR-1, FR-2, FR-3** → `GitHubIntegrationTest.test_basic_flow`, `GitHubIntegrationTest.test_oauth_invalid_state` (`tests/sentry/integrations/github/test_integration.py:226-261,295-315,379-396`).
- **FR-4** → `GitHubIntegrationTest.test_github_user_mismatch`, `GitHubIntegrationTest.test_github_installed_on_another_org`, `GitHubIntegrationTest.test_github_prevent_install_until_pending_deletion_is_complete`, `GitHubIntegrationTest.test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:317-455,680-747`).
- **FR-5** → `PipelineAdvancerView` test for `provider_id="github"` with `setup_action="install"`.

## Observability & Operability
- Existing pipeline telemetry records step progression via `integrations.pipeline_step` (`src/sentry/integrations/pipeline.py:89,226-233`) and outcome via `sentry.integration.github` logger (`dialog_response` at `src/sentry/integrations/pipeline.py:247-254`, `build-integration.failure` at `src/sentry/integrations/pipeline.py:95-102`).
- **Alerting & Runbook**: Alert if `build-integration.failure` or `github-integration-failed.html` responses spike >5x baseline over 15 minutes; runbook: verify `github-app.client-id` and `github-app.client-secret` options (`src/sentry/identity/github/provider.py:35-39`) and GitHub OAuth availability.

## Rollout, Flagging & Rollback
- **Rollout**: Standard control-silo deployment; changing `get_pipeline_views()` updates `pipeline.signature` (`src/sentry/pipeline/base.py:133`), invalidating any in-flight pipeline sessions older than the deploy (`pipeline.is_valid()` at `src/sentry/pipeline/base.py:146-152`).
- **Rollback**: Revert commit to restore `[GitHubInstallation()]` in `GitHubIntegrationProvider.get_pipeline_views()`.

## Dependencies & Supply Chain
N/A: No new third-party dependencies or package changes are introduced in the diff.

# Executive Summary
This change addresses a security flaw in the GitHub App installation flow where an unlinked `Integration` created by GitHub's `installation` webhook could be claimed by any Sentry organization without proving ownership of the installing GitHub account. It adds `OAuthLoginView` ahead of `GitHubInstallation` to authenticate the user's GitHub login via OAuth and compare it to `integration.metadata["sender"]["login"]`. **Do not ship as-is**: before merge, the author must (1) fix `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`), which uses the old pipeline MD5 signature `"ddd023d87a913d5226e2a882c4c4cc05"` and accidentally tests OAuth state failure instead of a 404 installation lookup; (2) replace the static `pipeline.signature` OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`) with a per-session random state token and bind `request.subdomain`; and (3) filter `Integration.objects.get` by `provider="github"`, guard `integration.metadata.get("sender", {}).get("login")`, and handle `safe_urlopen` / `get_user_info` errors in `OAuthLoginView` (`src/sentry/integrations/github/integration.py:423,434,478,494,503`).


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

1. **Users who never reach the sender check are not verified at all, so the protection is fail-open.** At `src/sentry/integrations/github/integration.py:481-482`, if `Integration.DoesNotExist` is raised, the code calls `pipeline.next_step()` without any identity check. `build_integration` (`integration.py:351-356`) then fetches `/app/installations/{id}` with the app's JWT, and that call succeeds for any `installation_id` the app owns.
   - **Attack:** someone who holds a leaked or guessed `installation_id` and finishes setup before GitHub's `installation` webhook is processed (`webhook.py:201-210`) can claim the installation. The same applies if that webhook is never delivered.
   - **Unverified assumption:** the protection depends on GitHub delivering the webhook before the user returns. Nothing in this repository guarantees that order. The draft lists this only as UC-1, and FR-4 leaves the branch unspecified.
   - **Required:** FR-4 must say what happens on this branch, and a test must pin it. The options are (a) fail closed, or (b) check that the installation appears in `GET /user/installations` using the user's OAuth token. This repository already does (b) for Enterprise at `github_enterprise/integration.py:375`. See the question below.

2. **The OAuth `state` provides no CSRF protection.** `integration.py:402,412` uses `pipeline.signature` as the state. I recomputed `md5("…OAuthLoginView" + "…GitHubInstallation")` locally and got `9cae5e88803f35ed7970fc131e6e65d3`. That is a constant anyone can compute from the public source, and the tests hard-code it (`test_integration.py:235,242,338,445,707,737`).
   - The existing pattern in this repository is a random `secrets.token_hex()` value bound with `bind_state("state")` and compared with `fetch_state("state")` (`src/sentry/identity/oauth2.py:245-252,325`).
   - **Required:** FR-2/FR-3 must specify a random, bound state. The tests must read the state from the redirect `Location` instead of hard-coding it.

3. **Reinstalling after removing an org's integration crashes with `KeyError`.** Integrations built through the in-Sentry pipeline get `metadata["sender"]` only `if state.get("sender")` (`integration.py:376-377`), and the OAuth step never binds `sender`. So when an Integration still exists but its `OrganizationIntegration` has been deleted, `integration.metadata["sender"]["login"]` at `integration.py:503` raises a `KeyError`, which surfaces as a 500. The only test of this area deletes the whole `Integration` first (`test_integration.py:360-366`), so it never reaches this path.
   - **Required:** look the value up safely and fail closed with `error()`. Add a test for "Integration exists, no OrganizationIntegration, no sender".

4. **Failures from GitHub during the OAuth step surface as 500s.** Two calls are outside any `try`:
   - `safe_urlopen` at `integration.py:423`; only the read and parse are wrapped, at `:425-429`.
   - `get_user_info` at `:434`, which calls `resp.raise_for_status()` (`identity/github/provider.py:16`).

   **Required:** catch these at the boundary and return `error()` (02 Coding Practices §5). Add tests with `responses` returning a 5xx or a connection error for the token and `/user` calls.

5. **The legitimate external-install success path has no test.** No test covers "existing unclaimed Integration, `sender.login` matches the OAuth user → success". `test_github_user_mismatch` (`test_integration.py:399-455`) covers only the rejection. That leaves the main legitimate flow (direct install from GitHub, then claiming it in Sentry) unpinned. **Required:** add that test and trace it to FR-4.

6. **`test_installation_not_found` no longer tests what its name says, and the draft gets one fact about it wrong.** The test (`test_integration.py:379-396`) now reaches the state-mismatch branch, because `setUp` initializes the pipeline (`src/sentry/testutils/cases.py:1178-1193`). The 404 branch at `integration.py:354-356` is no longer covered. I agree with the draft's proposed fix.
   - **Correction:** the draft calls `ddd023d87a913d5226e2a882c4c4cc05` the "old pipeline MD5 signature". That is false. I computed the old single-view signature as `7ce269931fc4fc4298bcea1351535875`; `ddd023…` matches neither signature. The PRD must not state an origin for it.

7. **The lookups are not filtered by provider.** `Integration.objects.get(external_id=installation_id)` at `integration.py:478,494` does not filter by `provider`. If a different provider has an integration with the same `external_id`, this code could either block the install or check against the wrong record.
   - This lookup existed before the change, but the diff moves it into the security decision.
   - **Required:** filter with `provider=GitHubIntegrationProvider.key`, as the draft proposes, and add a test.

8. **The check compares `login`, which GitHub lets users rename.** At `integration.py:500-504` the code compares `login`. Both sides already have the stable numeric id: the webhook stores `sender.id` (`webhook.py:205`), and `/user` returns `id`. After an installer renames their account, someone who registers the old login would match. **Required:** FR-4 should compare `sender.id` with the `id` from `/user`.

9. **Several non-functional requirements and metrics in the draft cannot be tested or built as written.**
   - "p95 ≤ 3,000 ms" has no measurement source. Nothing in the diff records the latency of this step, and the draft itself cites a 30 s timeout.
   - "0 unauthorized bindings" has no detector.
   - The alert on "github-integration-failed.html responses" cannot be built: `error()` (`integration.py:129-146`) emits no log line or metric. The causes (state mismatch, token failure, user mismatch, inactive integration) all produce the same response.
   - "WCAG 2.2 AA" was not verified.
   - FR-5 traces to a `PipelineAdvancerView` test that does not exist. I searched `tests/` and `src/` for `setup_action` and found only `pipeline_advancer.py:42`.
   - **Required:** either add a logger or metric in `error()` with a reason code, plus a test for the advancer redirect, or remove these items from the PRD.

QUESTION FOR ARCHITECT: When `GitHubInstallation` finds no `Integration` row for the `installation_id` (`integration.py:481`), should setup (a) fail closed, (b) verify ownership through `GET /user/installations` with the user's OAuth token (mirroring `github_enterprise/integration.py:375`), or (c) stay fail-open as written?

Notes (not objections):
- The draft's subdomain finding is correct. `OAuthLoginView` never calls `bind_state("subdomain")`, unlike `identity/oauth2.py:254`. Fixing this is cheap and should be folded in with objection 2.
- `redirect_uri` and `state` are put into the authorize URL without URL-encoding (`integration.py:408`).
- `responses.calls[2]` at `test_integration.py:257` depends on call order and will break easily.
- `integration.py` is 507 lines and the test file is 1,112. Neither has the justification comment that 02 Coding Practices §3 asks for. Neither size is new to this diff.

Not checked:
- I did not run the test suite, linters or typecheck. The Sentry test harness needs Postgres and Redis, which I did not set up, so no pass/fail claim about the tests is made.
- I did not read the `fixtures.github.INSTALLATION_EVENT_EXAMPLE` payload, or how the webhook HMAC is set up in tests.
- I did not check GitHub's actual OAuth response format (UC-2), or the frontend that consumes `postMessage`.
- I did not check whether removing an org's GitHub integration in Sentry leaves the `Integration` row `ACTIVE`. Objection 3's "reinstall" scenario depends on that; the KeyError itself is established by inspecting the code.
- I did not check Enterprise or other callers of `PipelineAdvancerView` beyond the `provider_id == "github"` branch.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): When GitHubInstallation finds no Integration row for the installationid (integration.py:481), should setup (a) fail closed, (b) verify ownership through GET /user/installations with the user's OAuth token (mirroring githubenterprise/integration.py:375), or (c) stay fail-open as written?
  RULING: When Integration.objects.get(externalid=installationid) raises Integration.DoesNotExist in GitHubInstallation.dispatch, OAuthLoginView MUST already have bound this attempt's OAuth access token in pipeline state only (never Integration.metadata and never logs), and dispatch MUST GET /user/installations with that token and call pipeline.nextstep() only if a returned installation has str(id) == str(installationid); a missing token, non-2xx, parse failure, or absent id MUST return error(request, self.activeorganization) and leave no OrganizationIntegration, asserted by a responses-mocked test in tests/sentry/integrations/github/testintegration.py for both a payload that contains the id and one that does not. — Outcome-Wrapped Guards: a missing webhook row is not authorization, and the sender.login compare cannot run until that row exists, so the bind fails closed unless GitHub confirms this user owns the installation (root-cause closure; same control as githubenterprise/integration.py /user/installations).

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.