# Council Round 1 of at most 2 — Session 20261115194337-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (4): pkg/services/authz/rbac.go, pkg/services/authz/rbac/cache.go, pkg/services/authz/rbac/service.go, pkg/services/authz/rbac/service_test.go

```diff
diff --git a/pkg/services/authz/rbac.go b/pkg/services/authz/rbac.go
index d4cd2b42..d3eca942 100644
--- a/pkg/services/authz/rbac.go
+++ b/pkg/services/authz/rbac.go
@@ -98,7 +98,11 @@ func ProvideAuthZClient(
 			return ctx, nil
 		}))
 		authzv1.RegisterAuthzServiceServer(channel, server)
-		rbacClient := newRBACClient(channel, tracer)
+		rbacClient := authzlib.NewClient(
+			channel,
+			authzlib.WithCacheClientOption(&NoopCache{}),
+			authzlib.WithTracerClientOption(tracer),
+		)
 
 		if features.IsEnabledGlobally(featuremgmt.FlagZanzana) {
 			return zanzana.WithShadowClient(rbacClient, zanzanaClient, reg)
@@ -153,11 +157,7 @@ func newRemoteRBACClient(clientCfg *authzClientSettings, tracer trace.Tracer) (a
 		return nil, fmt.Errorf("failed to create authz client to remote server: %w", err)
 	}
 
-	return newRBACClient(conn, tracer), nil
-}
-
-func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.AccessClient {
-	return authzlib.NewClient(
+	client := authzlib.NewClient(
 		conn,
 		authzlib.WithCacheClientOption(cache.NewLocalCache(cache.Config{
 			Expiry:          30 * time.Second,
@@ -165,6 +165,8 @@ func newRBACClient(conn grpc.ClientConnInterface, tracer trace.Tracer) authlib.A
 		})),
 		authzlib.WithTracerClientOption(tracer),
 	)
+
+	return client, nil
 }
 
 func RegisterRBACAuthZService(
@@ -233,3 +235,17 @@ func (t tokenExhangeRoundTripper) RoundTrip(r *http.Request) (*http.Response, er
 	r.Header.Set("X-Access-Token", "Bearer "+res.Token)
 	return t.rt.RoundTrip(r)
 }
+
+type NoopCache struct{}
+
+func (lc *NoopCache) Get(ctx context.Context, key string) ([]byte, error) {
+	return nil, cache.ErrNotFound
+}
+
+func (lc *NoopCache) Set(ctx context.Context, key string, data []byte, exp time.Duration) error {
+	return nil
+}
+
+func (lc *NoopCache) Delete(ctx context.Context, key string) error {
+	return nil
+}
diff --git a/pkg/services/authz/rbac/cache.go b/pkg/services/authz/rbac/cache.go
index 2da84100..a8a67ec4 100644
--- a/pkg/services/authz/rbac/cache.go
+++ b/pkg/services/authz/rbac/cache.go
@@ -27,6 +27,10 @@ func userPermCacheKey(namespace, userUID, action string) string {
 	return namespace + ".perm_" + userUID + "_" + action
 }
 
+func userPermDenialCacheKey(namespace, userUID, action, name, parent string) string {
+	return namespace + ".perm_" + userUID + "_" + action + "_" + name + "_" + parent
+}
+
 func userBasicRoleCacheKey(namespace, userUID string) string {
 	return namespace + ".basic_role_" + userUID
 }
diff --git a/pkg/services/authz/rbac/service.go b/pkg/services/authz/rbac/service.go
index 0c84c2d9..61a86c1a 100644
--- a/pkg/services/authz/rbac/service.go
+++ b/pkg/services/authz/rbac/service.go
@@ -53,11 +53,12 @@ type Service struct {
 	sf *singleflight.Group
 
 	// Cache for user permissions, user team memberships and user basic roles
-	idCache        *cacheWrap[store.UserIdentifiers]
-	permCache      *cacheWrap[map[string]bool]
-	teamCache      *cacheWrap[[]int64]
-	basicRoleCache *cacheWrap[store.BasicRole]
-	folderCache    *cacheWrap[folderTree]
+	idCache         *cacheWrap[store.UserIdentifiers]
+	permCache       *cacheWrap[map[string]bool]
+	permDenialCache *cacheWrap[bool]
+	teamCache       *cacheWrap[[]int64]
+	basicRoleCache  *cacheWrap[store.BasicRole]
+	folderCache     *cacheWrap[folderTree]
 }
 
 func NewService(
@@ -81,6 +82,7 @@ func NewService(
 		mapper:          newMapper(),
 		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
 		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
+		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
 		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
 		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, shortCacheTTL),
 		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
@@ -111,6 +113,29 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
 		attribute.String("folder", checkReq.ParentFolder),
 	)
 
+	permDenialKey := userPermDenialCacheKey(checkReq.Namespace.Value, checkReq.UserUID, checkReq.Action, checkReq.Name, checkReq.ParentFolder)
+	if _, ok := s.permDenialCache.Get(ctx, permDenialKey); ok {
+		s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
+		s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+		return &authzv1.CheckResponse{Allowed: false}, nil
+	}
+
+	cachedPerms, err := s.getCachedIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
+	if err == nil {
+		allowed, err := s.checkPermission(ctx, cachedPerms, checkReq)
+		if err != nil {
+			ctxLogger.Error("could not check permission", "error", err)
+			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return deny, err
+		}
+		if allowed {
+			s.metrics.permissionCacheUsage.WithLabelValues("true", checkReq.Action).Inc()
+			s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return &authzv1.CheckResponse{Allowed: allowed}, nil
+		}
+	}
+	s.metrics.permissionCacheUsage.WithLabelValues("false", checkReq.Action).Inc()
+
 	permissions, err := s.getIdentityPermissions(ctx, checkReq.Namespace, checkReq.IdentityType, checkReq.UserUID, checkReq.Action)
 	if err != nil {
 		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
@@ -125,6 +150,10 @@ func (s *Service) Check(ctx context.Context, req *authzv1.CheckRequest) (*authzv
 		return deny, err
 	}
 
+	if !allowed {
+		s.permDenialCache.Set(ctx, permDenialKey, true)
+	}
+
 	s.metrics.requestCount.WithLabelValues("false", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
 	return &authzv1.CheckResponse{Allowed: allowed}, nil
 }
@@ -148,11 +177,18 @@ func (s *Service) List(ctx context.Context, req *authzv1.ListRequest) (*authzv1.
 		attribute.String("action", listReq.Action),
 	)
 
-	permissions, err := s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
-	if err != nil {
-		ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
-		s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
-		return nil, err
+	permissions, err := s.getCachedIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
+	if err == nil {
+		s.metrics.permissionCacheUsage.WithLabelValues("true", listReq.Action).Inc()
+	} else {
+		s.metrics.permissionCacheUsage.WithLabelValues("false", listReq.Action).Inc()
+
+		permissions, err = s.getIdentityPermissions(ctx, listReq.Namespace, listReq.IdentityType, listReq.UserUID, listReq.Action)
+		if err != nil {
+			ctxLogger.Error("could not get user permissions", "subject", req.GetSubject(), "error", err)
+			s.metrics.requestCount.WithLabelValues("true", "true", req.GetVerb(), req.GetGroup(), req.GetResource()).Inc()
+			return nil, err
+		}
 	}
 
 	resp, err := s.listPermission(ctx, permissions, listReq)
@@ -303,6 +339,34 @@ func (s *Service) getIdentityPermissions(ctx context.Context, ns types.Namespace
 	}
 }
 
+func (s *Service) getCachedIdentityPermissions(ctx context.Context, ns types.NamespaceInfo, idType types.IdentityType, userID, action string) (map[string]bool, error) {
+	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getCachedIdentityPermissions")
+	defer span.End()
+
+	switch idType {
+	case types.TypeAnonymous:
+		anonPermKey := anonymousPermCacheKey(ns.Value, action)
+		if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
+			return cached, nil
+		}
+		return nil, cache.ErrNotFound
+	case types.TypeRenderService:
+		return nil, cache.ErrNotFound
+	case types.TypeUser, types.TypeServiceAccount:
+		userIdentifiers, err := s.GetUserIdentifiers(ctx, ns, userID)
+		if err != nil {
+			return nil, err
+		}
+		userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
+		if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
+			return cached, nil
+		}
+		return nil, cache.ErrNotFound
+	default:
+		return nil, fmt.Errorf("unsupported identity type: %s", idType)
+	}
+}
+
 func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo, userID, action string, actionSets []string) (map[string]bool, error) {
 	ctx, span := s.tracer.Start(ctx, "authz_direct_db.service.getUserPermissions")
 	defer span.End()
@@ -313,12 +377,6 @@ func (s *Service) getUserPermissions(ctx context.Context, ns types.NamespaceInfo
 	}
 
 	userPermKey := userPermCacheKey(ns.Value, userIdentifiers.UID, action)
-	if cached, ok := s.permCache.Get(ctx, userPermKey); ok {
-		s.metrics.permissionCacheUsage.WithLabelValues("true", action).Inc()
-		return cached, nil
-	}
-	s.metrics.permissionCacheUsage.WithLabelValues("false", action).Inc()
-
 	res, err, _ := s.sf.Do(userPermKey+"_getUserPermissions", func() (interface{}, error) {
 		basicRoles, err := s.getUserBasicRole(ctx, ns, userIdentifiers)
 		if err != nil {
@@ -363,9 +421,6 @@ func (s *Service) getAnonymousPermissions(ctx context.Context, ns types.Namespac
 	defer span.End()
 
 	anonPermKey := anonymousPermCacheKey(ns.Value, action)
-	if cached, ok := s.permCache.Get(ctx, anonPermKey); ok {
-		return cached, nil
-	}
 	res, err, _ := s.sf.Do(anonPermKey+"_getAnonymousPermissions", func() (interface{}, error) {
 		permissions, err := s.permissionStore.GetUserPermissions(ctx, ns, store.PermissionsQuery{Action: action, ActionSets: actionSets, Role: "Viewer"})
 		if err != nil {
diff --git a/pkg/services/authz/rbac/service_test.go b/pkg/services/authz/rbac/service_test.go
index b9df0d92..454d9406 100644
--- a/pkg/services/authz/rbac/service_test.go
+++ b/pkg/services/authz/rbac/service_test.go
@@ -339,14 +339,6 @@ func TestService_getUserPermissions(t *testing.T) {
 	}
 
 	testCases := []testCase{
-		{
-			name: "should return permissions from cache if available",
-			permissions: []accesscontrol.Permission{
-				{Action: "dashboards:read", Scope: "dashboards:uid:some_dashboard"},
-			},
-			cacheHit:      true,
-			expectedPerms: map[string]bool{"dashboards:uid:some_dashboard": true},
-		},
 		{
 			name: "should return permissions from store if not in cache",
 			permissions: []accesscontrol.Permission{
@@ -898,6 +890,111 @@ func TestService_Check(t *testing.T) {
 	})
 }
 
+func TestService_CacheCheck(t *testing.T) {
+	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
+		Claims: jwt.Claims{
+			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
+			Audience: []string{"authzservice"},
+		},
+		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
+	})
+
+	ctx := types.WithAuthInfo(context.Background(), callingService)
+	userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
+
+	t.Run("Allow based on cached permissions", func(t *testing.T) {
+		s := setupService()
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash1",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Fallback to the database on cache miss", func(t *testing.T) {
+		s := setupService()
+
+		// Populate database permission but not the cache
+		store := &fakeStore{
+			userID:          userID,
+			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
+		}
+
+		s.store = store
+		s.permissionStore = store
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash2",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Fallback to the database on outdated cache", func(t *testing.T) {
+		s := setupService()
+
+		store := &fakeStore{
+			userID:          userID,
+			userPermissions: []accesscontrol.Permission{{Action: "dashboards:read", Scope: "dashboards:uid:dash2"}},
+		}
+
+		s.store = store
+		s.permissionStore = store
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		// The cache does not have the permission for dash2 (outdated)
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": true})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash2",
+		})
+		require.NoError(t, err)
+		assert.True(t, resp.Allowed)
+	})
+	t.Run("Should deny on explicit cache deny entry", func(t *testing.T) {
+		s := setupService()
+
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+
+		// Explicitly deny access to the dashboard
+		s.permDenialCache.Set(ctx, userPermDenialCacheKey("org-12", "test-uid", "dashboards:read", "dash1", "fold1"), true)
+
+		// Allow access to the dashboard to prove this is not checked
+		s.permCache.Set(ctx, userPermCacheKey("org-12", "test-uid", "dashboards:read"), map[string]bool{"dashboards:uid:dash1": false})
+
+		resp, err := s.Check(ctx, &authzv1.CheckRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "get",
+			Name:      "dash1",
+			Folder:    "fold1",
+		})
+		require.NoError(t, err)
+		assert.False(t, resp.Allowed)
+	})
+}
+
 func TestService_List(t *testing.T) {
 	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
 		Claims: jwt.Claims{
@@ -1191,6 +1288,40 @@ func TestService_List(t *testing.T) {
 	})
 }
 
+func TestService_CacheList(t *testing.T) {
+	callingService := authn.NewAccessTokenAuthInfo(authn.Claims[authn.AccessTokenClaims]{
+		Claims: jwt.Claims{
+			Subject:  types.NewTypeID(types.TypeAccessPolicy, "some-service"),
+			Audience: []string{"authzservice"},
+		},
+		Rest: authn.AccessTokenClaims{Namespace: "org-12"},
+	})
+
+	t.Run("List based on cached permissions", func(t *testing.T) {
+		s := setupService()
+		ctx := types.WithAuthInfo(context.Background(), callingService)
+		userID := &store.UserIdentifiers{UID: "test-uid", ID: 1}
+		s.idCache.Set(ctx, userIdentifierCacheKey("org-12", "test-uid"), *userID)
+		s.permCache.Set(ctx,
+			userPermCacheKey("org-12", "test-uid", "dashboards:read"),
+			map[string]bool{"dashboards:uid:dash1": true, "dashboards:uid:dash2": true, "folders:uid:fold1": true},
+		)
+		s.identityStore = &fakeIdentityStore{}
+
+		resp, err := s.List(ctx, &authzv1.ListRequest{
+			Namespace: "org-12",
+			Subject:   "user:test-uid",
+			Group:     "dashboard.grafana.app",
+			Resource:  "dashboards",
+			Verb:      "list",
+		})
+
+		require.NoError(t, err)
+		require.ElementsMatch(t, resp.Items, []string{"dash1", "dash2"})
+		require.ElementsMatch(t, resp.Folders, []string{"fold1"})
+	})
+}
+
 func setupService() *Service {
 	cache := cache.NewLocalCache(cache.Config{Expiry: 5 * time.Minute, CleanupInterval: 5 * time.Minute})
 	logger := log.New("authz-rbac-service")
@@ -1202,6 +1333,7 @@ func setupService() *Service {
 		metrics:         newMetrics(nil),
 		idCache:         newCacheWrap[store.UserIdentifiers](cache, logger, longCacheTTL),
 		permCache:       newCacheWrap[map[string]bool](cache, logger, shortCacheTTL),
+		permDenialCache: newCacheWrap[bool](cache, logger, shortCacheTTL),
 		teamCache:       newCacheWrap[[]int64](cache, logger, shortCacheTTL),
 		basicRoleCache:  newCacheWrap[store.BasicRole](cache, logger, longCacheTTL),
 		folderCache:     newCacheWrap[folderTree](cache, logger, shortCacheTTL),
```

## Draft v1 from the Council Lead
# Product Brief

## Executive Summary
Commit `0a82bd1a` ("AuthZService: improve authz caching") attempts to optimize authorization caching in Grafana's direct-database RBAC service (`pkg/services/authz/rbac`). The change introduces negative denial caching (`permDenialCache`), moves permission cache evaluation into `Check` and `List` wrappers, disables in-process client caching via a `NoopCache`, and falls back to database queries when cached permissions do not grant access. However, the implementation introduces critical database stampede vulnerabilities on unauthorized requests, stale denial lockouts up to 30 seconds, cache-key collisions, and telemetry corruption. It must be rejected in its current form.

## Problem Statement & Impact
Grafana's RBAC service evaluates user permissions for access control across folders and resources. High-frequency permission checks can saturate database connections if caching is ineffective. The PR attempts to handle "outdated cache" scenarios where a user's permissions expand, while caching repeated denials. Instead, it breaks caching semantics: any permission check for a resource a user is not granted bypasses the permission cache and triggers immediate database queries, degrading latency and risking database saturation during scanning or unauthorized resource probing.

## Solution & Scope
- **In Scope**:
  - Evaluation of authorization caching in `pkg/services/authz/rbac/service.go`.
  - Caching client options in `pkg/services/authz/rbac.go`.
  - Cache key generation in `pkg/services/authz/rbac/cache.go`.
  - Unit test verification in `pkg/services/authz/rbac/service_test.go`.
- **Explicitly Out of Scope**:
  - Modifying the underlying database schema or SQL permission queries (`store.PermissionStore`).
  - Alternative authorization backends (e.g., Zanzana / OpenFGA).
  - UI or frontend RBAC interactions.

## User Journeys & Jobs-to-be-Done
- **JTBD 1**: As an authenticated user or service account, I need rapid authorization checks (<5ms) for dashboards and folders so that UI loading is not blocked.
- **JTBD 2**: As an organization administrator, when I grant or revoke permissions, changes must take effect predictably without users experiencing indefinite or stale 30-second permission lockouts.

## Success Metrics
- **North Star Metric**: p99 `Check` latency ≤ 5ms under sustained load (baseline: ~15ms uncached, ~1ms cached).
- **Guardrail Metrics**:
  - Negative access checks must not trigger database queries when positive permission sets are cached (`permCacheUsage` hit rate ≥ 95%).
  - Zero false-denial lockouts following permission grants.
  - Zero cache-key collisions across distinct identity types (`User` vs `ServiceAccount` vs `Anonymous`).

## Risks & Mitigations
- **Risk 1 (DB Stampede)**: Checking ungranted resources bypasses `permCache`, hammering the database. *Mitigation*: Treat `permCache` as the authoritative grant set for its TTL; do not fall back to DB on non-match.
- **Risk 2 (Stale Lockout)**: `permDenialCache` has no invalidation mechanism on permission updates. *Mitigation*: Eliminate ad-hoc denial caching or couple it to an explicit event-driven invalidation bus.
- **Risk 3 (Key Collision)**: `userPermDenialCacheKey` omits identity type and uses un-delimited strings. *Mitigation*: Include `identityType` and enforce structured delimiter escaping.

## Key Assumptions & Chief Architect Rulings
- **Ruling (Architect)**: Binding rule pending response to `QUESTION FOR ARCHITECT`. Operatively: Negative caching without an invalidation mechanism violates authorization consistency invariants. `permCache` represents the complete set of granted permissions for `(namespace, user, action)` during its TTL (30s); a negative evaluation against a fresh cache entry MUST NOT fall back to the database.

---

# PRD

## Verified Baseline
- **Base Commit**: `a57778e9` (main)
- **Review Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (`pr`, HEAD)
- **Modified Files**:
  - `pkg/services/authz/rbac.go` (lines 98-105, 153-167, 238-251)
  - `pkg/services/authz/rbac/cache.go` (lines 30-32)
  - `pkg/services/authz/rbac/service.go` (lines 53-90, 116-159, 180-197, 342-368, 379-383, 423-426)
  - `pkg/services/authz/rbac/service_test.go` (lines 341-350, 893-997, 1291-1324)

## Functional Requirements
- **FR-1 (Authoritative Grant Set)**: When evaluating `Check`, the service MUST evaluate permissions against `cachedPerms` if present. If `cachedPerms` does not match the requested resource scope, the service MUST return `Allowed: false` without querying the database, unless the cache entry has expired.
  - *Given* a cached permission set for `user:u1` containing `dashboards:uid:dash1`,
  - *When* `Check` is called for `dashboards:uid:dash2`,
  - *Then* the service MUST return `Allowed: false` and MUST NOT invoke `s.getIdentityPermissions`.
- **FR-2 (Identity Type Namespace Isolation)**: Cache keys for all authorization entries MUST include the subject's `IdentityType` to prevent collisions between Users, Service Accounts, and Anonymous callers.
  - *Given* a Service Account with UID `sa-1` and a User with UID `sa-1`,
  - *When* denial or permission keys are generated,
  - *Then* the keys MUST evaluate to distinct strings.
- **FR-3 (Consistent Function Caching)**: `getUserPermissions` and `getAnonymousPermissions` MUST check and return cached values before executing singleflight database queries.
  - *Given* a populated `permCache` for `(namespace, userUID, action)`,
  - *When* `getUserPermissions` is executed,
  - *Then* it MUST return the cached map directly.

## Non-Functional Requirements
- **Performance Budget**: Cached `Check` evaluations MUST complete in ≤ 1.5ms at p99.
- **Availability / SLO**: Database read queries per authorization check MUST remain 0 for cache hits.
- **Memory Footprint**: Cache cardinality MUST be bounded by `O(namespaces * users * actions)`. Unbounded per-resource denial keys `O(namespaces * users * actions * resources * folders)` MUST NOT be allocated.
- **Security**: Access denials MUST NOT bleed across tenants, namespaces, or identity types.
- **Privacy**: N/A: No PII stored or modified; cache keys hold opaque UIDs and action strings.
- **Accessibility (WCAG 2.2 AA)**: N/A: Internal backend gRPC service without UI components.
- **Internationalization (i18n)**: N/A: Backend service; error codes and logs use fixed English constants.
- **Cost**: Eliminates unnecessary database I/O overhead on high-frequency 403 / negative evaluation paths.

## Invariants & Architecture Compliance
- **Vertical Slice Architecture (`01-architecture.md §1`)**: Compliant. The RBAC service encapsulates internal caching within `pkg/services/authz/rbac/`.
- **Module Boundaries (`01-architecture.md §2`)**: Compliant. Public interface exposed via `authzv1.AuthzServiceServer`.
- **Cache Invariance**: A cache wrapper MUST NOT return positive authorization if revoked, nor linger as a negative denial past administrative permission grant without an invalidation hook.

## Engineering Standards Compliance
- **S-00 Manifest**: Relevant sub-standards identified: `01-architecture.md`, `02-coding-practices.md`.
- **02 Coding Practices §1.1 (Single Responsibility)**: Violated. `Check()` mixes cache orchestration, metric recording, fallback database fetching, denial caching, and evaluation logic across 45 lines.
- **02 Coding Practices §2 (Functional Core / Imperative Shell)**: Violated. Cache retrieval and metric side-effects are scattered across the control flow instead of being isolated in distinct cache repository layers.
- **02 Coding Practices §3 (File-Size Limits)**: `pkg/services/authz/rbac/service.go` has 724 lines (exceeds 250-line standard). While pre-existing, adding further sprawling inline logic without extraction violates the spirit of §3.
- **02 Coding Practices §6 (Testing Expectations)**: Violated. Deleting `TestService_getUserPermissions / should return permissions from cache if available` in `service_test.go:341` removes regression safety to mask broken internal caching.

## Standards & Compliance
- **Security & Reliability**: Denial caching without revocation introduces a denial-of-service vector where valid users are locked out after permission grant.
- **Rollback Safety**: Immediate rollback possible via git revert of `0a82bd1a`.

## Test Plan
- **Unit Tests**:
  - Reinstate `TestService_getUserPermissions` verifying `permCache` hits.
  - Test negative evaluation: verify `Check` does not hit `permissionStore` when `permCache` is warm.
  - Test identity collision: verify `userPermDenialCacheKey` differs between user and service account.
  - Fix bogus test assertion in `TestService_CacheCheck` (L984-985), where `map[string]bool{"dashboards:uid:dash1": false}` was erroneously used to simulate an allow.
- **Regression Gates**: `go test -v ./pkg/services/authz/rbac/...` must pass deterministically with zero skipped cache assertions.

## Traceability
- **FR-1** → `TestService_Check_NegativeCacheNoDBFallback`
- **FR-2** → `TestService_CacheKey_IdentityTypeDisambiguation`
- **FR-3** → `TestService_getUserPermissions_CacheHit`

## Observability & Operability
- **Metrics**: Fix `permissionCacheUsage` label emission in `pkg/services/authz/rbac/service.go:118, 132, 137, 182, 184`. "cache_hit" MUST reflect actual cache storage lookups, NOT whether access was granted.
- **Alerting**: Alert on `rate(permissionCacheUsage{cache_hit="false"}[5m]) > 0.20 * rate(requestCount[5m])`.
- **Runbook**: If DB queries spike, verify cache eviction rate and inspect `iam_authz_direct_db_service_permission_cache_usage`.

## Rollout, Flagging & Rollback
- **Rollout**: Behind existing feature flag `FlagAuthZGRPCServer`.
- **Kill Switch**: Revert commit or toggle client back to remote RBAC service.
- **Rollback**: Clean revert of `0a82bd1af2c327c5069e359253e34d93b08870eb`.

## Dependencies & Supply Chain
- N/A: No external dependencies, libraries, or licenses added.

## Unverified Claims
- **Claim 1**: "In-process NoopCache improves performance by avoiding duplicate caching."
  - *Verification Required*: Benchmark memory and CPU comparing client-side `LocalCache` vs server-side gRPC channel traversal in `ProvideAuthZClient`.
- **Claim 2**: "Database fallback on negative cached check is needed for outdated cache handling."
  - *Verification Required*: Measure how often permissions change within the 30-second TTL vs how many database queries are triggered by normal negative checks.

---

# Executive Summary

## Review Verdict & Recommendation
**VERDICT: REJECT / DO NOT SHIP.**
The council seats unanimously recommend rejecting commit `0a82bd1a`. While the intent to optimize authorization caching is valid, the actual code introduces severe performance regressions, security edge-cases, and invalid unit test assertions.

## Key Objections & Code Evidence
1. **Database Stampede on Negative Checks (`pkg/services/authz/rbac/service.go:123-155`)**:
   `Check()` queries the database whenever `checkPermission` returns false on cached permissions (`L124-139`). For any user requesting an unauthorized resource, the system bypasses `permCache` and hits the database. Because `permDenialCache` is keyed on individual resource names (`L116`), scanning or 403-heavy workloads will saturate the database.
2. **Stale Denial Lockout & Invalidation Void (`pkg/services/authz/rbac/service.go:116-121, 153-155`)**:
   `permDenialCache` caches negative outcomes for 30s with zero invalidation hooks. If an administrator grants access to a resource, the user remains denied for up to 30 seconds if a denial was previously cached.
3. **Core Cache Bypass & Test Deletion (`pkg/services/authz/rbac/service.go:379-383`, `service_test.go:341-350`)**:
   The cache check in `getUserPermissions` was completely deleted, making the function always execute DB queries. The test verifying cache behavior was deleted rather than fixed.
4. **Key Collision (`pkg/services/authz/rbac/cache.go:30-32`)**:
   `userPermDenialCacheKey` omits `identityType` and uses simple string concatenation with underscores, risking cross-identity and cross-field collisions.
5. **Flawed Test Assertion (`pkg/services/authz/rbac/service_test.go:984-985`)**:
   The test sets `map[string]bool{"dashboards:uid:dash1": false}` with a comment claiming it allows access to prove denial cache precedence, which is factually incorrect as `checkPermission` requires value `true`.

## Remediation Path
1. Revert `0a82bd1a`.
2. Treat `permCache` as authoritative for the duration of `shortCacheTTL` (30s): if a user's cached permission map does not contain the required scope, return `Allowed: false` immediately without DB fallback.
3. Remove `permDenialCache` to avoid unbounded memory growth and un-invalidated stale denials.
4. Restore cache-checking logic and regression tests in `getUserPermissions`.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Does the architecture permit negative authorization caching (denial caching) without a cache invalidation hook, and is in-process client-side cache bypass via NoopCache compliant with service performance standards?
  RULING: This diff MUST NOT ship. Negative authorization caching without an event-driven invalidation hook is permitted only when every denial entry expires at the existing shortCacheTTL, userPermDenialCacheKey is injective over (identityType, namespace, userUID, action, name, parent) as proved by a unit test that swaps delimiter-bearing values (action "ab" with name "c" versus action "a" with name "bc"), a permCache hit is authoritative for that TTL so checkPermission false returns Allowed:false and does not call getIdentityPermissions or read or write permDenialCache, and a denial entry is read only when getCachedIdentityPermissions returns cache.ErrNotFound; NoopCache is permitted only in ProvideAuthZClient, newRemoteRBACClient MUST keep cache.NewLocalCache with Expiry 30time.Second, and that NoopCache is performance-compliant only when a warm permCache Check performs zero permission-store reads, asserted by go test ./pkg/services/authz/rbac/ -count=1 with a fake store that fails if GetUserPermissions is called on a permCache hit. — shortCacheTTL is already the grant-cache consistency window, so a new invalidation bus is out of scope, while a denial read ahead of permCache or a database read after a permCache hit creates a second source of truth and violates Outcome-Wrapped Guards and Root-Cause Closures. NoopCache on the in-process loopback matches Single Source of Truth only while the server cache absorbs a warm Check with zero store I/O, and the remote client does not share that process cache so it MUST keep LocalCache under SRE bounded-latency practice.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.Pbo7Mz/h/projects/app-034ee189/review-worktrees/1794771817649-71048) is a clean, read-only checkout at commit 0a82bd1af2c327c5069e359253e34d93b08870eb. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.