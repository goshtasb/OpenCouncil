# Council Tie-Break — Session 20261115015929-review-pr, Round 1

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


## Council Lead's Rationale
(The Lead recorded no separate rationale; see the draft.)

## Chief Engineer's Open Objections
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

## Instructions
Rule on every numbered objection per the Arbiter contract. Plain text only: one line per objection, `RULING <n>: STANDS | OVERRULED | MEASURE — <reason>`, then `SUMMARY: <sentence>`.
Never OVERRULE an objection because a comment, document or the Lead says the behaviour is handled outside this repository: that is an unverified claim. Rule MEASURE and name the test in this repository that would settle it, or STANDS.