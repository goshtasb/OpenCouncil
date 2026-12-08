# Council Round 2 of at most 2 — Session 20261115033312-review-pr

## Task (from the Operator)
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

## Draft v2 from the Council Lead
# Product Brief

## Executive Summary
This change prevents cross-organization GitHub App installation hijacking by prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()`. Before linking an installation to a Sentry organization, Sentry authenticates the user via GitHub OAuth and verifies ownership. The current diff is fail-open and has security and reliability defects; it must not ship until the required fixes and tests below are applied.

## Problem Statement & Impact
When a user installs the GitHub App on GitHub.com, `InstallationEventWebhook` (`src/sentry/integrations/github/webhook.py:201-210`) creates an active `Integration` with `metadata["sender"] = {"id": ..., "login": ...}` before an `OrganizationIntegration` exists. Previously, `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:447-507`) linked any unclaimed `installation_id` in `request.GET` without verifying the caller's GitHub identity, allowing an attacker with a leaked or guessed `installation_id` to hijack the installation.

## Solution & Scope
- **In Scope**:
  - Prepending `OAuthLoginView` to `GitHubIntegrationProvider.get_pipeline_views()` (`src/sentry/integrations/github/integration.py:343-344`).
  - Centralizing failure rendering and structured reason logging in `error()` and `get_document_origin()` (`src/sentry/integrations/github/integration.py:129-152`).
  - Inlining `FORWARD_INSTALL_FOR = ["github"]` in `PipelineAdvancerView.handle` (`src/sentry/web/frontend/pipeline_advancer.py:40-48`).
  - Fixing eight defects in the diff before merge: (1) fail-closed ownership check via `GET /user/installations` when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481-482`), (2) random bound OAuth `state` (`secrets.token_hex()`) and `request.subdomain` binding (`src/sentry/integrations/github/integration.py:401-413`), (3) comparing immutable numeric `sender.id` vs `/user` `id` (`src/sentry/integrations/github/integration.py:435-438,500-505`), (4) safe dictionary access failing closed when `sender.id` is absent (`src/sentry/integrations/github/integration.py:503`), (5) filtering `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`src/sentry/integrations/github/integration.py:478,494`), (6) catching `safe_urlopen` and `get_user_info` errors (`src/sentry/integrations/github/integration.py:423,434`), (7) emitting reason-coded logs in `error()`, and (8) repairing `test_installation_not_found` and adding missing test cases (`tests/sentry/integrations/github/test_integration.py`).
- **Out of Scope**:
  - `GitHubEnterpriseIntegrationProvider` (`src/sentry/integrations/github_enterprise/integration.py:300-438`).
  - Webhook deletion handling (`src/sentry/integrations/github/webhook.py:212-262`).

## User Journeys & Jobs-to-be-Done
1. **In-Sentry Install**: A Sentry Org Admin starts setup at `/organizations/{slug}/integrations/github/setup/`, completes GitHub OAuth, installs the app on GitHub, and returns with `installation_id`; Sentry verifies `installation_id` via `GET /user/installations` and links the org.
2. **External GitHub Install**: A user installs the app on GitHub.com (triggering the `installation` webhook), selects their Sentry org, completes GitHub OAuth, and Sentry links the unclaimed `Integration` after matching `/user` `id` to `integration.metadata["sender"]["id"]`.
3. **Hijack Rejection**: An unauthorized user supplying another user's `installation_id` fails ownership verification and receives `ERR_INTEGRATION_INVALID_INSTALLATION_REQUEST`.

## Success Metrics
- **Prioritization (WSJF)**: Cost of Delay = 10 (cross-tenant hijacking vulnerability) / Duration = 2 = WSJF 5.0.
- **North Star Signal**: `github.install.error` warning logs (`src/sentry/integrations/github/integration.py:49,129`) emitted with `reason` codes (`invalid_state`, `token_exchange_failed`, `user_info_failed`, `pending_deletion`, `installed_on_another_org`, `inactive_integration`, `sender_mismatch`, `user_installations_mismatch`).
- **Guardrail Signal**: Existing `integrations.pipeline_step` analytics (`src/sentry/integrations/pipeline.py:89`) and `build-integration.failure` logs (`src/sentry/integrations/pipeline.py:95-102`).

## Risks & Mitigations
- **Webhook Race / Missing `Integration` Row**: User returns before webhook delivery. *Mitigation*: Verify ownership via `GET https://api.github.com/user/installations` using the pipeline-bound OAuth token (Ruling R1).
- **OAuth CSRF & Account Rename**: Static `pipeline.signature` state and mutable `login` allow bypasses. *Mitigation*: Bind per-attempt `secrets.token_hex()` state (`src/sentry/identity/oauth2.py:245-252`) and compare numeric user `id` (`src/sentry/integrations/github/webhook.py:205`).
- **Missing `sender` Metadata on Reinstall**: In-Sentry installs omit `metadata["sender"]` (`src/sentry/integrations/github/integration.py:376-377`). *Mitigation*: Read `metadata.get("sender", {}).get("id")` safely and fail closed if missing.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 & Rulings 1–9**: `Integration.DoesNotExist` MUST fail closed unless `GET /user/installations` confirms `str(id) == str(installation_id)`; OAuth `state` MUST use bound `secrets.token_hex()`; identity checks MUST compare string-normalized numeric `id` safely; `Integration` lookups MUST filter by `provider`; boundary errors MUST return `error()` with a logged `reason` code.

# PRD

## Verified Baseline
- Base commit: `431c41d4507aa01d79be407f404b4ca6dac10b46`.
- Changed files: `src/sentry/integrations/github/integration.py:1-507`, `src/sentry/web/frontend/pipeline_advancer.py:1-64`, `tests/sentry/integrations/github/test_integration.py:1-1112`.
- Dependencies: `src/sentry/integrations/github/webhook.py:186-211`, `src/sentry/identity/github/provider.py:7-51`, `src/sentry/identity/oauth2.py:245-256,325`, `src/sentry/integrations/github_enterprise/integration.py:374-390`.

## Functional Requirements
- **FR-1 (Pipeline Views)**: `GitHubIntegrationProvider.get_pipeline_views()` MUST return `[OAuthLoginView(), GitHubInstallation()]` (`src/sentry/integrations/github/integration.py:343-344`).
  - *Given* a GitHub `IntegrationPipeline`, *When* initialized, *Then* step 0 is `OAuthLoginView` and step 1 is `GitHubInstallation`.
- **FR-2 (OAuth Redirect & State Binding)**: When `"state"` is not in `request.GET`, `OAuthLoginView.dispatch` MUST bind `installation_id` if present (`src/sentry/integrations/github/integration.py:397-399`), bind `request.subdomain` if truthy (`src/sentry/identity/oauth2.py:253-254`), generate `state = secrets.token_hex()`, call `pipeline.bind_state("state", state)`, and 302-redirect to `ghip.get_oauth_authorize_url()` with URL-encoded `client_id`, `state`, and `redirect_uri` (`src/sentry/integrations/github/integration.py:401-409`).
  - *Given* a GET without `state` and with `request.subdomain = "acme"`, *When* `OAuthLoginView.dispatch` runs, *Then* random `state` and `"subdomain"` are bound in pipeline state and a 302 redirect to `/login/oauth/authorize` is returned.
- **FR-3 (OAuth Callback & Bounded Token/User Lookup)**: When `"state"` is in `request.GET`, `OAuthLoginView.dispatch` MUST verify `request.GET.get("state") == pipeline.fetch_state("state")`, exchange `code` via `safe_urlopen(ghip.get_oauth_access_token_url(), data=data)`, parse `access_token`, call `get_user_info(access_token)`, and bind `github_authenticated_user_id = authenticated_user_info["id"]` and `github_oauth_access_token = payload["access_token"]` in pipeline state only (never `Integration.metadata` or logs) before calling `pipeline.next_step()`. Any state mismatch, missing `access_token` or `id`, or exception from `safe_urlopen`, `safe_urlread`, or `get_user_info` MUST return `error(request, self.active_organization, reason=...)` (`src/sentry/integrations/github/integration.py:412-439`).
  - *Given* a mismatched `state` or an upstream 5xx/exception during token or `/user` fetch, *When* `OAuthLoginView.dispatch` runs, *Then* it logs `github.install.error` and returns `github-integration-failed.html` (HTTP 200).
- **FR-4 (Provider-Scoped Lookup & Fail-Closed Ownership Check)**: `GitHubInstallation.dispatch` MUST resolve `installation_id` from `request.GET` or pipeline state (redirecting to `get_app_url()` if `None`), reject pending-deletion org integrations (`src/sentry/integrations/github/integration.py:457-473`), and query `Integration.objects.get(provider=GitHubIntegrationProvider.key, external_id=installation_id)` (`src/sentry/integrations/github/integration.py:478`):
  1. If `Integration.DoesNotExist`, it MUST fetch `GET https://api.github.com/user/installations` with `Authorization: token {access_token}` from pipeline state (`src/sentry/integrations/github_enterprise/integration.py:374-389`) and call `pipeline.next_step()` only if a returned installation has `str(id) == str(installation_id)`; missing token, non-2xx, parse error, or absent `id` MUST return `error(..., reason="user_installations_mismatch")`.
  2. If `OrganizationIntegration.objects.filter(integration=integration).exists()`, it MUST return `error(..., reason="installed_on_another_org")`.
  3. Otherwise, it MUST verify `integration.status == ObjectStatus.ACTIVE` and compare `auth_id = pipeline.fetch_state("github_authenticated_user_id")` against `sender_id = integration.metadata.get("sender", {}).get("id")`, calling `pipeline.next_step()` only when both are non-`None` and `str(auth_id) == str(sender_id)`, else returning `error(..., reason="sender_mismatch")` (`src/sentry/integrations/github/integration.py:493-507`).
  - *Given* an unclaimed `Integration` or a missing `Integration` row, *When* `GitHubInstallation.dispatch` runs, *Then* `pipeline.next_step()` executes only when numeric `sender.id` or `GET /user/installations` confirms ownership.

## Non-Functional Requirements
- **Reliability**: 0 unhandled 5xx responses when GitHub OAuth token, `/user`, or `/user/installations` endpoints return non-2xx or malformed bodies, or when `Integration.metadata` lacks `"sender"`.
- **Security & Privacy**: OAuth `access_token` is Restricted data; it MUST only reside in ephemeral Redis pipeline state (`EXPIRATION_TTL = 600s`, `src/sentry/utils/session_store.py:8`) and MUST NOT be written to `Integration.metadata` or logs.
- **Accessibility**: N/A: No UI templates or frontend components are modified.
- **i18n**: User-facing error strings MUST use `gettext_lazy` (`_`) (`src/sentry/integrations/github/integration.py:113-121,141`).
- **Performance & Cost**: Adds at most 3 outbound GitHub HTTP requests per setup attempt (`POST /login/oauth/access_token`, `GET /user`, and conditional `GET /user/installations`).

## Invariants & Architecture Compliance
- All views and models execute in Control Silo (`@control_silo_test` in `tests/sentry/integrations/github/test_integration.py:84`).
- `get_document_origin(org)` (`src/sentry/integrations/github/integration.py:149-152`) preserves customer-domain `postMessage` origin scoping.

## Engineering Standards Compliance
- **S-00 Manifest & S-01 Architecture §1–§2**: Changes remain isolated inside the `github` integration slice (`src/sentry/integrations/github/integration.py`).
- **S-02 Coding Practices §1.1 (SRP), §3 (File-Size Limits), & §5 (Error Handling)**: Boundary HTTP calls (`safe_urlopen`, `get_user_info`, `/user/installations`) and metadata lookups catch exceptions at the boundary (`02 Coding Practices §5`). `integration.py` (507 lines) and `test_integration.py` (1,112 lines) exceed the 250-line default before this diff (`02 Coding Practices §3`).
- **S-03 Documentation §5**: Inline comments document non-obvious security checks (`src/sentry/integrations/github/integration.py:411,492,500`).

## Standards & Compliance
- **Security**: Remediates CWE-639 (Authorization Bypass Through User-Controlled Key) and CWE-352 (OAuth CSRF per RFC 6749 §10.12).

## Unverified Claims
- **UC-1 (OAuth Token Response Format)**: `OAuthLoginView` (`src/sentry/integrations/github/integration.py:426-427`) parses `https://github.com/login/oauth/access_token` purely via `parse_qsl`. *Verification check*: Covered by `responses` unit tests for form-encoded and malformed/empty bodies before merge.

## Test Plan
Control-silo tests in `tests/sentry/integrations/github/test_integration.py` (updating `_stub_github` at `:123` to return `{"id": 1, "login": "octocat"}` and `/user/installations` stubbing, and `assert_setup_flow` at `:226-261` to read `state` from `Location`):
1. `test_basic_flow` & `test_user_installations_ownership_check`: Verifies `Integration.DoesNotExist` succeeds when `GET /user/installations` contains `self.installation_id` and returns `error()` when absent or non-200.
2. `test_oauth_invalid_state` & `test_oauth_upstream_failures`: Verifies mismatched `state`, failing token exchange, and failing `/user` calls return `error()` and log `github.install.error`.
3. `test_github_external_install_user_match` & `test_github_user_mismatch`: Verifies webhook-created `Integration` succeeds when `sender.id == 1` and fails with `error()` when `sender.id != 1` or when `metadata` has no `"sender"`.
4. `test_installation_not_found`: Uses valid dynamic `state` from `self.init_path` to reach `/app/installations/{id}` 404 (`src/sentry/integrations/github/integration.py:354-356`) and asserts `b"The GitHub installation could not be found."`.
5. `test_provider_scoped_integration_lookup`: Plants an `Integration(provider="gitlab", external_id=self.installation_id)` and verifies GitHub setup is not blocked or matched against it.
6. `test_github_installed_on_another_org` & `test_github_prevent_install_until_pending_deletion_is_complete`: Updated to read dynamic `state` from `Location`.

## Traceability
- **FR-1, FR-2, FR-3** → `test_basic_flow`, `test_oauth_invalid_state`, `test_oauth_upstream_failures`.
- **FR-4** → `test_user_installations_ownership_check`, `test_github_external_install_user_match`, `test_github_user_mismatch`, `test_installation_not_found`, `test_provider_scoped_integration_lookup`, `test_github_installed_on_another_org`, `test_github_prevent_install_until_pending_deletion_is_complete`.

## Observability & Operability
- `error()` (`src/sentry/integrations/github/integration.py:129-146`) MUST call `logger.warning("github.install.error", extra={"reason": reason, "organization_id": org.organization.id if org else None})`.
- **Runbook**: On `github.install.error` spikes, inspect `reason` tag and verify `github-app.client-id` / `github-app.client-secret` options (`src/sentry/identity/github/provider.py:35-39`).

## Rollout, Flagging & Rollback
- **Rollout**: Standard Control Silo deploy; pipeline signature change invalidates in-flight 10-minute Redis setup sessions (`src/sentry/pipeline/base.py:133,146-152`).
- **Rollback**: Revert commit to restore `[GitHubInstallation()]`.

## Dependencies & Supply Chain
N/A: No new dependencies introduced.

# Executive Summary
This change adds `OAuthLoginView` ahead of `GitHubInstallation` to verify that the user claiming a GitHub App installation owns the installing GitHub account. **Do not ship as-is.** Before merge, the author must: (1) fail closed when `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`) by verifying `installation_id` against `GET /user/installations` with the pipeline-bound OAuth token; (2) replace the static `pipeline.signature` OAuth `state` (`src/sentry/integrations/github/integration.py:402,412`) with a bound `secrets.token_hex()` token, URL-encode redirect params, and bind `request.subdomain`; (3) compare immutable numeric `id` (`str(auth_user_id) == str(sender_id)`) safely and fail closed when `sender` is missing (`src/sentry/integrations/github/integration.py:500-505`); (4) filter `Integration.objects.get` by `provider=GitHubIntegrationProvider.key` (`src/sentry/integrations/github/integration.py:478,494`); (5) catch `safe_urlopen` and `get_user_info` exceptions (`src/sentry/integrations/github/integration.py:423,434`) and log a `reason` code in `error()`; and (6) fix `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) and add tests for all allow/deny and failure paths.


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 & Ruling 1 / R1 (Fail-open `Integration.DoesNotExist` branch)**: **Adopted**. Updated Problem Statement, Scope, Risks, Key Assumptions, FR-3, FR-4, and Test Plan. `OAuthLoginView` MUST bind the OAuth `access_token` in pipeline state only (never `Integration.metadata` or logs). When `Integration.objects.get(provider=GitHubIntegrationProvider.key, external_id=installation_id)` raises `Integration.DoesNotExist` (`src/sentry/integrations/github/integration.py:481`), `GitHubInstallation.dispatch` MUST query `GET https://api.github.com/user/installations` with `Authorization: token {access_token}` (mirroring `src/sentry/integrations/github_enterprise/integration.py:374-389`) and call `pipeline.next_step()` only if a returned installation has `str(id) == str(installation_id)`; missing token, non-2xx, parse failure, or absent `id` MUST return `error()` and create no `OrganizationIntegration`, pinned by `responses` tests for matching and non-matching payloads. Removed UC-1.
2. **Objection 2 & Ruling 2 (Static OAuth `state` & missing `subdomain` binding)**: **Adopted**. Updated FR-2, FR-3, and Test Plan to require a per-attempt `secrets.token_hex()` bound via `pipeline.bind_state("state", state)` and verified via `request.GET.get("state") == pipeline.fetch_state("state")` (`src/sentry/identity/oauth2.py:245-254,325`), `pipeline.bind_state("subdomain", request.subdomain)` when `request.subdomain` is present, URL-encoded authorize query parameters, and tests that parse `state` from the redirect `Location` (`tests/sentry/integrations/github/test_integration.py:235,242,338,445,707,737`).
3. **Objection 3 & Ruling 3 (`KeyError` on missing `sender` metadata)**: **Adopted**. Updated FR-4 and Test Plan so `GitHubInstallation.dispatch` (`src/sentry/integrations/github/integration.py:500-505`) safely reads `pipeline.fetch_state("github_authenticated_user_id")` and `integration.metadata.get("sender", {}).get("id")`, returning `error()` unless both are non-`None` and equal as strings, plus a test for an `ACTIVE` `Integration` with no `OrganizationIntegration` and no `sender`.
4. **Objection 4 & Ruling 4 (Unhandled HTTP/parse errors in `OAuthLoginView`)**: **Adopted**. Updated FR-3, Engineering Standards Compliance (`02 Coding Practices §5`), and Test Plan to wrap `safe_urlopen` (`src/sentry/integrations/github/integration.py:423`) and `get_user_info` (`src/sentry/integrations/github/integration.py:434`, `src/sentry/identity/github/provider.py:16`) in `try/except Exception` blocks returning `error()`, with `responses` tests for failing token and `/user` calls.
5. **Objection 5 & Ruling 5 (Missing test for external-install allow path)**: **Adopted**. Added `test_github_external_install_user_match` to Test Plan and Traceability (FR-4) covering an unclaimed `Integration` whose `sender.id` matches the OAuth `/user` `id`, asserting `assertDialogSuccess` and `OrganizationIntegration` creation.
6. **Objection 6 & Ruling 6 (`test_installation_not_found` defect & false MD5 origin claim)**: **Adopted**. Removed the false origin claim for `ddd023d87a913d5226e2a882c4c4cc05`. Required `test_installation_not_found` (`tests/sentry/integrations/github/test_integration.py:379-396`) to follow a valid `state` into the `/app/installations/{installation_id}` 404 (`src/sentry/integrations/github/integration.py:354-356`) and assert `"The GitHub installation could not be found."`, moving the invalid-state check to `test_oauth_invalid_state`.
7. **Objection 7 & Ruling 7 (Unscoped `Integration.objects.get` lookups)**: **Adopted**. Updated FR-4 and Test Plan so both `Integration.objects.get` calls (`src/sentry/integrations/github/integration.py:478,494`) filter `provider=GitHubIntegrationProvider.key`, with a test planting another provider on the same `external_id`.
8. **Objection 8 & Ruling 8 (Mutable `login` comparison instead of `id`)**: **Adopted**. Updated FR-3, FR-4, and Test Plan to bind `authenticated_user_info["id"]` from `GET /user` (`src/sentry/identity/github/provider.py:50`), include `"id"` in `_stub_github` (`tests/sentry/integrations/github/test_integration.py:123`), and compare `str(auth_user_id) == str(sender_id)` against `integration.metadata.get("sender", {}).get("id")` (`src/sentry/integrations/github/webhook.py:205`).
9. **Objection 9 & Ruling 9 (Uninstrumented metrics/NFRs, `error()` logging, and FR-5 removal)**: **Adopted**. Removed uninstrumented latency, availability, guardrail, unauthorized-binding, and alert figures; marked WCAG `N/A` (no UI changes). Required `error()` (`src/sentry/integrations/github/integration.py:129-146`) to emit `logger.warning("github.install.error", extra={"reason": reason, ...})` tested in `test_integration.py`. Removed FR-5 because no `PipelineAdvancerView` test for `setup_action="install"` exists in the repository and `src/sentry/web/frontend/pipeline_advancer.py:40-48` only inlines `FORWARD_INSTALL_FOR`.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
RULING 1: STANDS — Outcome-Wrapped Guards (binding R1): when `Integration.DoesNotExist` fires at `integration.py:481`, the sender compare cannot run, so the attempt fails closed unless GitHub confirms ownership. `OAuthLoginView` MUST store this attempt's access token only in pipeline state (never `Integration.metadata`, never logs), and `GitHubInstallation` MUST call `next_step()` only when `GET /user/installations` with that token contains an installation whose `str(id)` equals `str(installation_id)`; a missing token, non-2xx, parse failure, or absent id MUST return `error()` and leave no `OrganizationIntegration`, asserted by responses tests for a payload that contains the id and one that does not.
RULING 2: STANDS — RFC 6749 §10.12 and the in-repo control at `identity/oauth2.py:245-252`: `pipeline.signature` is a public constant, and the tests hard-code `9cae5e88803f35ed7970fc131e6e65d3`. FR-2 and FR-3 MUST require a per-attempt `secrets.token_hex()` saved with `bind_state("state")` and checked with `fetch_state("state")`, MUST bind `request.subdomain` when it is present, and the tests MUST take `state` from the authorize redirect `Location`.
RULING 3: STANDS — 02 Coding Practices §5 and Outcome-Wrapped Guards: `integration.py:503` evaluates `integration.metadata["sender"]["login"]`, which raises `KeyError` when `build_integration` stored no sender (`integration.py:376-377`), and two absent values compared equal would allow the claim. The code MUST read the compared identifier safely, return `error()` unless both sides are present and equal, and a test MUST cover an ACTIVE `Integration` with no `OrganizationIntegration` and no sender.
RULING 4: STANDS — 02 Coding Practices §5: `safe_urlopen` at `integration.py:423` and `get_user_info` at `integration.py:434` are outside the `try`, so a connection error or `raise_for_status` becomes an unhandled 500. Those boundary failures MUST return `error()`, with responses tests for a failing token exchange and a failing `/user` call.
RULING 5: STANDS — ISO/IEC/IEEE 29148 (verifiable requirements): the legitimate external-install allow path is untested, while `test_github_user_mismatch` (`test_integration.py:399-455`) covers only rejection. Add a test where an unclaimed `Integration`'s sender matches the OAuth user, `next_step` succeeds, and an `OrganizationIntegration` is created, and trace that test to FR-4.
RULING 6: STANDS — Evidence Over Rhetoric: the diff does not establish that `ddd023d87a913d5226e2a882c4c4cc05` is a previous pipeline signature, so the PRD must drop that origin claim. `test_installation_not_found` MUST follow a valid state into the installation 404 at `integration.py:354-356` and assert "The GitHub installation could not be found.", and the invalid-state assertion MUST live in its own test.
RULING 7: STANDS — Outcome-Wrapped Guards: `Integration.objects.get(external_id=installation_id)` at `integration.py:478` and `integration.py:494` now decides the security branch and can select another provider's row. Both lookups MUST filter `provider=GitHubIntegrationProvider.key`, with a test that plants a second provider on the same `external_id`.
RULING 8: STANDS — Root-Cause Closures: `integration.py:500-504` authorizes on `login`, which GitHub lets the installer rename and which another account can then register, while this record shows a stable `sender.id` at `webhook.py:205` and an `id` on `/user`. FR-4 MUST compare those ids after string normalization and MUST return `error()` when either id is missing.
RULING 9: STANDS — ISO/IEC/IEEE 29148 and Verifiable Telemetry, with Proportionality: the p95 ≤ 3000 ms figure, the 0.5% guardrail, "0 unauthorized bindings," the 5× `github-integration-failed.html` alert, 99.9% availability, and WCAG 2.2 AA have no instrument or check in this diff, and WCAG is N/A because the diff does not change UI. Remove those requirements; `error()` MUST emit one log or metric carrying a stable reason code, covered by a test, and FR-5 MUST cite a `PipelineAdvancerView` test that exists in this repository or be removed.
SUMMARY: Ship only after the install claim fails closed on a GitHub-confirmed owner, with random OAuth state, a provider-scoped lookup, a stable sender id, bounded OAuth errors, allow-and-deny tests, and a PRD whose metrics each map to a real signal in this repository.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): When GitHubInstallation finds no Integration row for the installationid (integration.py:481), should setup (a) fail closed, (b) verify ownership through GET /user/installations with the user's OAuth token (mirroring githubenterprise/integration.py:375), or (c) stay fail-open as written?
  RULING: When Integration.objects.get(externalid=installationid) raises Integration.DoesNotExist in GitHubInstallation.dispatch, OAuthLoginView MUST already have bound this attempt's OAuth access token in pipeline state only (never Integration.metadata and never logs), and dispatch MUST GET /user/installations with that token and call pipeline.nextstep() only if a returned installation has str(id) == str(installationid); a missing token, non-2xx, parse failure, or absent id MUST return error(request, self.activeorganization) and leave no OrganizationIntegration, asserted by a responses-mocked test in tests/sentry/integrations/github/testintegration.py for both a payload that contains the id and one that does not. — Outcome-Wrapped Guards: a missing webhook row is not authorization, and the sender.login compare cannot run until that row exists, so the bind fails closed unless GitHub confirms this user owns the installation (root-cause closure; same control as githubenterprise/integration.py /user/installations).

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.af4ElL/h/projects/app-c8becea9/review-worktrees/1794713592309-51977) is a clean, read-only checkout at commit 431c41d4507aa01d79be407f404b4ca6dac10b46. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.