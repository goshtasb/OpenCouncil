# Council Round 2 of at most 2 — Session 20261115182751-review-pr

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

## Draft v2 from the Council Lead
# Product Brief

### Executive Summary
Grafana's in-process RBAC authorization service (`pkg/services/authz/rbac.go:101`) replaces client-side caching with server-side permission caching. PR `0a82bd1af2c327c5069e359253e34d93b08870eb` introduced negative denial caching (`permDenialCache`), causing key collisions, state drift, and database hammering on denied checks. This specification establishes `permCache` as the single authoritative cache during its 30s TTL: unlisted scopes deny immediately with zero database calls, `permDenialCache` is removed, and in-process `NoopCache` contracts are verified.

### Problem Statement & Impact
In PR `0a82bd1af2c327c5069e359253e34d93b08870eb`, `Check` falls through to SQL on permission rejection (`service.go:123-139`), executing N SQL queries for N denied resources despite a warm cache. Additionally, `userPermDenialCacheKey` (`cache.go:30-32`) joins fields with `_`, causing key collisions and false denials.

### Solution & Scope
- **In Scope**: Enforcing authoritative denial on warm `permCache` in `service.go`; removing `permDenialCache` (`service.go`, `cache.go`); adding compile assertion and integration tests for `NoopCache` (`rbac.go`); inverting flawed tests in `service_test.go`.
- **Explicitly Out of Scope**: Remote gRPC deployment, Zanzana shadow client (`rbac.go:108`), SQL schema changes.

### User Journeys & Jobs-to-be-Done
- **JTBD 1 (API Client / Consumer)**: When an identity requests access, `Check` evaluates permissions in microseconds on warm cache without querying SQL.
- **JTBD 2 (Security Operator)**: Access decisions remain consistent during 30s TTL without false denials from key collisions or dual-cache divergence.

### Success Metrics
- **North Star**: `BenchmarkService_Check` ≤ 5 µs/op and ≤ 2 allocs/op on cached hits; production p99 latency ≤ 2ms.
- **Guardrail Metrics**: Zero false denials; repeated denied checks under warm cache yield 0 SQL calls (`fakeStore.calls` delta == 0); error rate = 0%.
- **Instrumentation**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}` (`pkg/services/authz/rbac/metrics.go:29-37`).

### Risks & Mitigations
- **False Denial via Collision**: Underscore collisions in composite keys. *Mitigation*: Delete `permDenialCache`; rely solely on `permCache`.
- **Database Saturation**: Non-matching scopes triggering SQL. *Mitigation*: Treat warm `permCache` as authoritative for `shortCacheTTL` (30s).
- **Unverified In-Process Contract**: External authlib mishandling `cache.ErrNotFound`. *Mitigation*: Integration test asserting two sequential in-process calls reach the server.

### Key Assumptions & Chief Architect Rulings
- **Rulings 1–6 (Binding)**: Delete `permDenialCache`; warm `permCache` denies with 0 store calls; invert `service_test.go:947`; delete `service_test.go:973`; add `var _ cache.Cache = (*NoopCache)(nil)`; add `BenchmarkService_Check`.

---

# PRD

### Verified Baseline
- **Commit**: `0a82bd1af2c327c5069e359253e34d93b08870eb` (base `a57778e9053201cfedcd23c25cc1bc390745f3de`).
- **Files**: `pkg/services/authz/rbac.go`, `pkg/services/authz/rbac/cache.go`, `pkg/services/authz/rbac/service.go`, `pkg/services/authz/rbac/service_test.go`.
- **Dependencies**: `github.com/grafana/authlib` (`go.mod:81`).

### Functional Requirements
- **FR-1 (Authoritative Permission Cache Evaluation)**: The system MUST treat a warm `permCache` entry as authoritative for `shortCacheTTL` (30s). If the requested resource scope is absent, `Check` MUST return `Allowed: false` immediately without calling `getIdentityPermissions` or querying SQL stores.
  * *Given* a warm `permCache` for user UID "usr-1" and action "dashboards:read", *When* `Check` is called for an ungranted dashboard, *Then* `Check` MUST return `Allowed: false` and `fakeStore.calls` delta MUST equal 0.
- **FR-2 (Elimination of Secondary Denial Cache)**: The system MUST remove `permDenialCache` (`service.go:56,85,116-121,153-155`) and `userPermDenialCacheKey` (`cache.go:30-32`). All authorization evaluations MUST derive solely from `permCache`.
  * *Given* any `Check` request, *When* evaluated, *Then* no secondary denial cache is read or written.
- **FR-3 (Accurate Telemetry Classification)**: `permissionCacheUsage` MUST record `cache_hit="true"` if and only if authorization resolved from `permCache` with zero store calls, and `cache_hit="false"` on cache miss. Render-service identities (`types.TypeRenderService`) MUST be documented as cache-bypassing.
  * *Given* an authorization check resolved via `permCache`, *When* recording metrics, *Then* `permissionCacheUsage` increments with `cache_hit="true"`.
- **FR-4 (NoopCache Contract Verification)**: `NoopCache` (`rbac.go:239-251`) MUST implement `cache.Cache` at compile time and return `cache.ErrNotFound` on `Get` without generating gRPC errors in callers.
  * *Given* an in-process client configured with `NoopCache`, *When* sequential requests are executed, *Then* each request MUST pass through to `authzv1.AuthzServiceServer`.

### Non-Functional Requirements
- **Performance Budget**: `BenchmarkService_Check` MUST achieve ≤ 5 µs/op and ≤ 2 heap allocs/op on cached hits (`-benchmem`). Monitored production p99 latency target: ≤ 2ms.
- **Reliability & DB Protection**: N distinct denied requests under a warm `permCache` MUST produce `fakeStore.calls` delta == 0.
- **Security & Privacy**: Strict tenant isolation by namespace; fail-closed authorization semantics; zero cross-identity permission leakage.
- **Accessibility & i18n**: `N/A: Internal backend gRPC service with no UI or localized content.`
- **Cost Envelope**: Compute and memory neutral; cache TTL bounded at 30s (`shortCacheTTL`).

### Invariants & Architecture Compliance
- Conforms to Vertical Slice Architecture (`01-architecture.md §1`). The authz domain encapsulates all caching and stores.
- Single Source of Truth: An identity's permission state per action MUST have exactly one cache representation (`permCache`). Secondary denial caches are prohibited.

### Engineering Standards Compliance
- **00 Manifest**: Modular index followed.
- **01 Architecture §2.1 & §4**: Domain isolation maintained; dependencies flow inward.
- **02 Coding Practices §1.1 (SRP)**: `Check` simplified by removing secondary denial cache and fallthrough SQL logic.
- **02 Coding Practices §3 (File Size Limits)**: `rbac.go` (251 lines) and `service.go` (724 lines) exceed 250-line limit. `rbac.go` MUST be reduced under 250 lines via cleanup or carry top-line justification: `// Deliberately exceeds 250 lines: contains gRPC client factories and transport wrappers.`
- **02 Coding Practices §6 (Testing)**: Unit tests verify functional core with strict mock call assertions.
- **03 Documentation §1**: Brief and PRD maintained under 250 lines per logical unit.

### Standards & Compliance
- **Security**: Fail-closed authorization; missing permissions evaluate to `Allowed: false`.
- **Rollback Safety**: Reverting commit `0a82bd1af2c327c5069e359253e34d93b08870eb` restores previous client caching without migrations.

### Test Plan
- **TP-1 (Authoritative Warm Cache Denial)**: Invert `TestService_CacheCheck/Fallback to the database on outdated cache` (`service_test.go:947-972`). Seed `permCache` with `dash1: true`. Request `dash2`. Assert `Allowed: false` and `fakeStore.calls` delta == 0.
- **TP-2 (Flawed Test Deletion)**: Delete `TestService_CacheCheck/Should deny on explicit cache deny entry` (`service_test.go:973-996`).
- **TP-3 (NoopCache Interface & Pass-Through)**: In `rbac.go`, add `var _ cache.Cache = (*NoopCache)(nil)`. In `service_test.go`, add `TestProvideAuthZClient_NoopCache` asserting two consecutive `Check` requests both reach the server.
- **TP-4 (Benchmark Suite)**: Add `BenchmarkService_Check` in `service_test.go` with `-benchmem` asserting ≤ 5 µs/op and ≤ 2 allocs/op on cached hits.
- **TP-5 (Telemetry Verification)**: Assert `permissionCacheUsage` records `cache_hit="true"` on warm denial, and `cache_hit="false"` on store read.

### Traceability
- FR-1 → TP-1 (`TestService_CacheCheck/AuthoritativeDenial`)
- FR-2 → TP-2 (`Deletion of permDenialCache tests`)
- FR-3 → TP-5 (`TestService_CacheCheck/TelemetryAccuracy`)
- FR-4 → TP-3 (`TestProvideAuthZClient_NoopCache`)
- NFR (Performance) → TP-4 (`BenchmarkService_Check`)

### Observability & Operability
- **Metrics**: `iam_authz_direct_db_service_permission_cache_usage{cache_hit, action}`, `iam_authz_direct_db_service_invalid_request_count{is_error, valid, verb, group, resource}`.
- **Alerts**: Alert on sustained 20% drop in cache hit ratio over 15 minutes or spike in `invalid_request_count{is_error="true"}`.
- **Runbook**: On permission anomalies, execute a rolling restart to clear in-memory `LocalCache`.

### Rollout, Flagging & Rollback
- **Rollout**: Standard binary deployment; no feature flags in diff scope.
- **Rollback**: Revert commit `0a82bd1af2c327c5069e359253e34d93b08870eb`.

### Dependencies & Supply Chain
`N/A: No new third-party dependencies introduced in this change.`

### Unverified Claims
- **Claim 1**: `authzlib.NewClient` treats `NoopCache.Get` returning `cache.ErrNotFound` as a clean cache miss without surfacing RPC errors.
  * *Verification*: TP-3 integration test driving `ProvideAuthZClient`.
- **Claim 2**: Renderer identity bypassing cache (`service.go:353-354`) does not degrade render throughput.
  * *Verification*: Benchmark rendering pipeline under synthetic load.

---

# Executive Summary

### Why This Feature & Why Now
Transitioning from client-side to server-side caching centralizes authorization state in Grafana's in-process RBAC engine, reducing redundant lookups across local callers.

### Council Findings & Objections
The Chief Engineer raised 6 valid objections, fully ratified by the Chief Architect:
1. `service_test.go:973-996` was a false positive test asserting against `false` in a map.
2. Denied checks bypassed warm cache to query SQL (`service.go:123-139`), creating an O(N) database denial vulnerability.
3. `userPermDenialCacheKey` suffered underscore collisions, risking false denials, and created an uncoordinated secondary cache.
4. Telemetry misclassified evaluations, deduplication was misunderstood, and nonexistent feature flags were referenced.
5. Latency percentiles lacked benchmark backing.
6. `NoopCache` lacked compile-time interface verification and pass-through tests.

### Chief Architect Final Ruling
**DO NOT SHIP AS IS.** The pull request must be revised to: eliminate `permDenialCache`, enforce warm `permCache` as the single authoritative source of truth for both grants and denials (with zero store calls on denial), invert `service_test.go:947`, delete `service_test.go:973`, add `var _ cache.Cache = (*NoopCache)(nil)` with integration tests, and add `BenchmarkService_Check`.


## The Lead's Response to Your Previous Objections
# Response to Objections

- **Objection 1 (Flawed Denial Test, `service_test.go:973-996`)**: Concur with Chief Engineer and Chief Architect Ruling 1 (STANDS). Seeding `permCache` with `false` already caused `checkPermission` (`service.go:558`) to evaluate to `false`, and fallback to an empty `fakeStore` also denied; the test passed vacuously without exercising `permDenialCache`. `permDenialCache` is removed; the flawed test is deleted and replaced with a zero-store-call assertion on warm cache denial.
- **Objection 2 (Database Hammering on Denial Fallthrough, `service.go:123-139`, `service_test.go:947-972`)**: Concur with Chief Engineer and Chief Architect Ruling 2 (STANDS). A warm `permCache` is authoritative for `shortCacheTTL` (30s). Missing scopes MUST return `Allowed: false` immediately with `fakeStore.calls` delta == 0, rather than querying SQL via `getIdentityPermissions`. The test at `service_test.go:947` is inverted to assert zero store calls.
- **Objection 3 (Denial Cache Key Collisions & Parallel Truth Source, `cache.go:30-32`)**: Concur with Chief Engineer and Chief Architect Ruling 3 (STANDS). `userPermDenialCacheKey` joins UIDs with `_`, colliding valid UIDs (`a_b`+`c` vs `a`+`b_c`) and causing false denials, while creating an uncoordinated secondary cache. `permDenialCache` is eliminated entirely. Risk is reclassified from data leakage to false denials.
- **Objection 4 (Factual Corrections: Singleflight, Telemetry, UID, Flag)**: Concur with Chief Engineer and Chief Architect Ruling 4 (STANDS). `sf.Do` remains intact (`service.go:380`); dropped FR-3/TP-4. Redefined telemetry (FR-3): `permissionCacheUsage` records `cache_hit="true"` only when evaluation completes from `permCache` with zero store calls; renderer cache bypass is documented. Dropped nonexistent `FlagAuthZServerCache`. Identified canonical `userIdentifiers.UID` resolution.
- **Objection 5 (Unverifiable Performance Budgets)**: Concur with Chief Engineer and Chief Architect Ruling 5 (STANDS). Replaced unbenchmarked p99 targets with `BenchmarkService_Check` (`-benchmem`: ≤ 5 µs/op, ≤ 2 allocs/op on cached hits).
- **Objection 6 (In-Process `NoopCache` Contract & Verification, `rbac.go:101-105, 239-251`)**: Concur with Chief Engineer and Chief Architect Ruling 6 (STANDS). Added `var _ cache.Cache = (*NoopCache)(nil)` in `rbac.go` and integration test asserting two in-process checks both reach the server. External authlib behavior recorded under Unverified Claims.
- **Notes & Standards**: Acknowledged S-02 §3 file limits for `rbac.go` (251) and `service.go` (724). Removed premature rulings narrative.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The objections turn on code behavior. I will read the cited paths and rule each one from the standards, not from the draft's narrative.RULING 1: STANDS — The case at `pkg/services/authz/rbac/service_test.go:973-996` seeds `dashboards:uid:dash1` as `false`, so a deny is already fixed before the denial short-circuit and the test does not lock that short-circuit (S-02 Coding Practices §6; Rulings Must Be Checkable). Delete that case when `permDenialCache` is removed, and replace it with the zero-store assertion in ruling 2.
RULING 2: STANDS — A warm `permCache` that does not grant still calls `getIdentityPermissions` and runs SQL, while a cached allow returns immediately, so this change refreshes only denials and turns N distinct denials into N queries (Outcome-Wrapped Guards; Google SRE load isolation). The permission map is authoritative for its TTL: a missing scope returns `Allowed: false` with `fakeStore.calls` delta 0, and "Fallback to the database on outdated cache" is inverted or deleted.
RULING 3: STANDS — `userPermDenialCacheKey` joins caller-controlled name and parent with `_` under the same `.perm_` prefix as the permission key, so two different pairs share one entry for `shortCacheTTL` and the result is a false denial (ISO/IEC 25010 functional correctness; Constitution: Single Source of Truth). Remove `permDenialCache`; the draft must describe that failure as a false denial, and a second cache that can disagree with the permission map is a parallel source of truth (Root-Cause Closures).
RULING 4: STANDS — `sf.Do` is still present, a non-grant that then reads the store is a miss, grant invisibility was already bounded by `shortCacheTTL`, the denial key uses raw `checkReq.UserUID`, and `FlagAuthZServerCache` is absent from this diff (Evidence Over Rhetoric; Verifiable Telemetry). Drop FR-3 and TP-4, define `cache_hit` as true only when that decision made no store call and label render-service separately, name the canonical UID any remaining key uses, and remove the flag from rollout.
RULING 5: STANDS — The p99 limits and the zero-allocation budget name no benchmark, so a reviewer cannot verify them (Rulings Must Be Checkable; Google SRE SLI practice). Add `BenchmarkService_Check` run with `-benchmem` and a numeric threshold, or delete those NFR lines.
RULING 6: STANDS — `ProvideAuthZClient` installs `NoopCache`, and authlib's treatment of `cache.ErrNotFound` is outside this checkout, so that miss-versus-error contract stays unverified (Evidence Over Rhetoric; Outcome-Wrapped Guards). Add `var _ cache.Cache = (*NoopCache)(nil)` and a test that two identical in-process `Check` calls both reach the server; a client-cache hit or a hard error on `ErrNotFound` fails that test.
SUMMARY: Do not ship as is: the warm permission map is the sole cache authority, a missing scope denies with no store call, the denial cache and the fallthrough-on-deny test are removed, and the draft's pre-declared Architect ruling is void until these corrections and the NoopCache test are in the draft.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.uuqj2j/h/projects/app-0f5c7b7d/review-worktrees/1794767271485-7560) is a clean, read-only checkout at commit 0a82bd1af2c327c5069e359253e34d93b08870eb. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.