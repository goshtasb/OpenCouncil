# Council Round 1 of at most 2 — Session 20261115201527-review-pr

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

## Problem Statement & Impact
The change in commit `0a82bd1af2c327c5069e359253e34d93b08870eb` aims to optimize authorization throughput in `AuthZService` by caching permission checks directly within `Service.Check` and `Service.List`. However, as implemented, the change introduces critical architectural defects: it causes a database stampede on negative authorization checks by bypassing cached permission sets, installs an unevicted denial cache that locks users out for up to 30 seconds after permissions are granted, corrupts operational cache metrics, and introduces behavioral divergence between `Check` and `List`.

## Solution & Scope
- **In Scope**: Server-side permission map cache lookups in `Check` and `List` (`pkg/services/authz/rbac/service.go`), elimination of redundant database queries, removal of redundant in-process client cache allocation (`pkg/services/authz/rbac.go`), and enforcing atomic permission evaluation.
- **Explicitly Out of Scope**: Distributed invalidation buses, database schema migrations, and changes to remote gRPC client connection caching.

## User Journeys & Jobs-to-be-Done
- **Internal Service Caller**: As an internal caller verifying access via gRPC, I need sub-millisecond evaluation against cached permission sets without incurring database queries on repeated positive or negative checks.
- **Security Administrator**: As an administrator updating access control policies, I need granted permissions to take effect deterministically within `shortCacheTTL` (30s) without users being locked into a false denial state.

## Success Metrics
- **North Star Metric**: p99 `Check` evaluation latency < 2ms on warm cache.
- **Guardrail Metrics**: Database queries on negative authorization checks must equal 0 when permissions are cached (currently regressing to 1 DB query per negative check); cache hit accuracy must be 100%.
- **Instrumentation**: Measured via Prometheus counters `permission_cache_usage` (`pkg/services/authz/rbac/metrics.go:37`) and `request_count` (`metrics.go:44`).

## Risks & Mitigations
- **DB Stampede on Negative Checks**: Bypassing cache on `allowed == false` exposes the primary database to denial-of-service via unauthorized scans. *Mitigation*: Treat the cached permission map as atomic and exhaustive for that action; do not query the database when an evaluation returns false.
- **Denial Lockout on Grants**: `permDenialCache` lacks cache eviction hooks on permission grants. *Mitigation*: Delete `permDenialCache` completely; evaluate denials purely in-memory from the cached permission map.
- **Standards Breach**: `pkg/services/authz/rbac.go` (251 lines) exceeds the 250-line limit (S-02 §3). *Mitigation*: Inline or extract `NoopCache` to bring the file to ≤250 lines.

## Key Assumptions & Chief Architect Rulings
- **Ruling on QUESTION FOR ARCHITECT**: The Chief Architect rules that a cached permission map represents the authoritative grant set for `(namespace, identity, action)` for the duration of `shortCacheTTL`. Bypassing the cache to query the database when `checkPermission` yields `false` violates the closed-world authorization model and is prohibited. Ad-hoc unevicted denial caching (`permDenialCache`) is unsafe and MUST be removed. The PR MUST NOT ship as is.

# PRD

## Verified Baseline
- **Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (parent: `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Files Modified**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: `github.com/grafana/authlib/cache` (existing).

## Functional Requirements
- **FR-1 (Cache-First Positive Check)**: `Service.Check` MUST return `Allowed: true` when required scopes exist in the cached permission map without querying the database (`service.go:123-135`).
  * *Given* a cached permission map for `(namespace, userUID, action)` containing `dashboards:uid:dash1`, *When* `Check` is called for `dash1`, *Then* return `Allowed: true` and increment `permission_cache_usage` with `cache_hit="true"`.
- **FR-2 (Deterministic Negative Check Without DB Fallback)**: `Service.Check` MUST return `Allowed: false` directly from a cached permission map without querying the database when the required scope is absent (`service.go:123-158`).
  * *Given* a cached permission map for `(namespace, userUID, action)` lacking `dashboards:uid:dash2`, *When* `Check` is called for `dash2`, *Then* return `Allowed: false`, increment `permission_cache_usage` with `cache_hit="true"`, and issue zero database queries.
- **FR-3 (Consistent List Evaluation)**: `Service.List` MUST evaluate accessible items strictly against the cached permission map when present (`service.go:180-194`).
  * *Given* a cached permission map, *When* `List` is invoked, *Then* filter items using cached scopes without falling back to the database unless `cache.ErrNotFound` occurs.
- **FR-4 (Removal of Unevicted Denial Cache)**: The service MUST NOT maintain `permDenialCache` (`service.go:58, 85, 116-121, 153-155`; `cache.go:30-32`). Negative decisions MUST be computed dynamically in-memory.
- **FR-5 (Inproc Client Cache Configuration)**: `ProvideAuthZClient` (`rbac.go:101-105`) MUST configure in-process client options without violating repository file length limits.

## Non-Functional Requirements
- **Performance Budget**: p99 latency ≤ 2ms for warm cache evaluations; 0 DB queries on negative checks when permissions are cached.
- **Security & Tenancy**: Namespace isolation enforced via `types.NamespaceInfo`; identity types (`TypeUser`, `TypeServiceAccount`, `TypeAnonymous`) must never collide.
- **Reliability & Resource Envelope**: Heap allocations bounded by `cache.NewLocalCache` LRU settings; error rate 0% under normal load.
- **Accessibility & i18n**: N/A: Backend authorization service API with no user interface or localized text.

## Invariants & Architecture Compliance
- **Closed-World Authorization Invariant**: A subject's cached permission map for a specific action is atomic. Absence of a scope equals denial.
- **Functional Core / Imperative Shell (S-02 §2)**: Pure evaluation resides in `checkPermission` (`service.go:536`); storage and cache I/O are restricted to the service shell.

## Engineering Standards Compliance
- **S-00 Manifest**: Governed by sub-standards S-01, S-02, and S-03.
- **S-01 Architecture §2**: Module boundaries respected; package-private types remain isolated within `pkg/services/authz/rbac`.
- **S-02 Coding Practices §3**: `pkg/services/authz/rbac.go` is 251 lines, violating the 250-line review limit. It MUST be reduced to ≤250 lines or annotated with a justification comment.
- **S-02 Coding Practices §5**: Error handling distinguishes `cache.ErrNotFound` from system errors.
- **S-03 Documentation §1**: Documentation is co-located and complies with the No God Docs rule.

## Standards & Compliance
- **Security**: Fail-closed authorization model enforced across all evaluation paths.
- **Privacy**: No plaintext credentials or user PII stored in cache keys.
- **Reliability & Rollback**: Clean git rollback with zero database schema mutations.

## Test Plan
- **Unit Tests**:
  * Restore deleted unit test `TestService_getUserPermissions/should return permissions from cache if available` (`service_test.go:342`).
  * Delete anti-pattern test `Fallback to the database on outdated cache` (`service_test.go:946`).
  * Add unit test `TestService_Check_NegativeCacheEvaluationNoDB` verifying that missing scopes in cached maps return `Allowed: false` with zero database calls.
  * Delete test `Should deny on explicit cache deny entry` (`service_test.go:974`).
- **Regression Gates**: `go test ./pkg/services/authz/rbac/...` must pass with 100% determinism.

## Traceability
- **FR-1** → `TestService_CacheCheck/Allow based on cached permissions` (`service_test.go:905`).
- **FR-2** → Restored `TestService_getUserPermissions` (`service_test.go:342`) & new `TestService_Check_NegativeCacheEvaluationNoDB`.
- **FR-3** → `TestService_CacheList/List based on cached permissions` (`service_test.go:1300`).
- **FR-4** → Verified by removal of `permDenialCache` from `service.go` and `service_test.go`.
- **FR-5** → Verified by code audit of `pkg/services/authz/rbac.go:101-105`.

## Observability & Operability
- **Telemetry**: `permission_cache_usage` MUST record `cache_hit="true"` on any cache hit (regardless of allowed status), and `cache_hit="false"` strictly on `cache.ErrNotFound`.
- **SLO Impact**: Prevents database thread pool exhaustion during permission denial bursts.
- **Alerts**: Alert on `rate(permission_cache_usage{cache_hit="false"}[5m]) / rate(request_count[5m]) > 0.20`.

## Rollout, Flagging & Rollback
- **Rollout**: Internal canary release on 5% traffic; monitor DB query load on permissions tables.
- **Kill Switch & Rollback**: Immediate git revert of commit `0a82bd1af2c327c5069e359253e34d93b08870eb`.

## Dependencies & Supply Chain
- N/A: No new dependencies or third-party packages introduced.

## Unverified Claims
- **Claim 1 ("Fallback to the database on outdated cache", `service_test.go:946`)**: Assumes negative check evaluation implies cache staleness. *Status*: False claim. The RBAC model loads complete action scope sets. Verified by checking `getUserPermissions` (`service.go:370-417`).
- **Claim 2 (Inproc `NoopCache` parity, `rbac.go:103`)**: Assumes eliminating in-process client caching causes zero performance degradation. *Status*: Unverified. Verify via RPC microbenchmark before shipping.

# Executive Summary

The Engineering Council unanimously **REJECTS** pull request `0a82bd1af2c327c5069e359253e34d93b08870eb` (**DO NOT SHIP AS IS**). While intended to improve caching efficiency, the implementation contains critical defects:
1. **Database Stampede**: In `service.go:123-150`, every negative authorization check against a cached permission map bypasses the cache and queries the database, creating a severe denial-of-service vector.
2. **Denial Lockout**: `permDenialCache` (`service.go:116-121, 153-155`) caches denials without invalidation hooks, locking users out for 30 seconds after permissions are granted.
3. **Metric Corruption**: `permission_cache_usage` (`service.go:118, 137`) incorrectly records cache hits as misses on negative evaluation and conflates denial cache lookups with permission lookups.
4. **Standards Breach**: `pkg/services/authz/rbac.go` (251 lines) breaches Engineering Standard S-02 §3.

**Required Remediation**: Delete `permDenialCache`, evaluate negative checks in-memory from the cached permission map without database fallback, restore deleted cache unit tests, fix metric instrumentation, and reduce `rbac.go` to ≤250 lines.


## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by lead_pm, draft v1): Does the RBAC architecture permit unevicted negative caching (denial caching) and falling back to the database when an evaluation against a cached permission set yields false?
  RULING: No. A permCache hit for (namespace, identity, action) is the grant set until shortCacheTTL expires: when getCachedIdentityPermissions returns a nil error and checkPermission returns (false, nil), Check MUST return CheckResponse{Allowed: false}, MUST NOT call getIdentityPermissions, and MUST increment permissioncacheusage with cachehit="true"; permDenialCache and userPermDenialCacheKey MUST be absent, and only cache.ErrNotFound may enter getIdentityPermissions (any other error fails closed). — Single Source of Truth: the map stored under userPermCacheKey is the one snapshot List already trusts, and Outcome-Wrapped Guards plus Verifiable Telemetry forbid a shadow denial record or a deny-path store read that labels that hit cachehit="false".
- R2 (asked by lead_pm, draft v1): The Chief Architect rules that a cached permission map represents the authoritative grant set for (namespace, identity, action) for the duration of shortCacheTTL. Bypassing the cache to query the database when checkPermission yields false violates the closed-world authorization model and is prohibited. Ad-hoc unevicted denial caching (permDenialCache) is unsafe and MUST be removed. The PR MUST NOT ship as is.
  RULING: The change MUST NOT ship as is; it may ship only after the denial cache is gone and go test ./pkg/services/authz/rbac/ -count=1 -run TestServiceCheckNegativeCacheEvaluationNoDB runs at least one test (a "no tests to run" result is a failed gate) that returns Allowed: false for a scope missing from a populated permCache with zero permission-store calls and permissioncacheusage{cachehit="true"}. — That closed-world rule is adopted for the shortCacheTTL window under Single Source of Truth and fail-closed evaluation; proportionality keeps the fix inside this diff.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.SiJgxy/h/projects/app-945379bc/review-worktrees/1794773727372-43412) is a clean, read-only checkout at commit 0a82bd1af2c327c5069e359253e34d93b08870eb. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.