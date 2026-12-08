# Council Round 1 of at most 2 — Session 20261115033445-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (11): packages/grafana-data/src/types/config.ts, packages/grafana-runtime/src/config.ts, pkg/api/dtos/frontend_settings.go, pkg/api/frontendsettings.go, pkg/services/anonymous/anonimpl/anonstore/database.go, pkg/services/anonymous/anonimpl/anonstore/database_test.go, pkg/services/anonymous/anonimpl/api/api.go, pkg/services/anonymous/anonimpl/client.go, pkg/services/anonymous/anonimpl/impl.go, pkg/services/anonymous/anonimpl/impl_test.go, pkg/setting/setting.go

```diff
diff --git a/packages/grafana-data/src/types/config.ts b/packages/grafana-data/src/types/config.ts
index 5703028f..e1c8c8ea 100644
--- a/packages/grafana-data/src/types/config.ts
+++ b/packages/grafana-data/src/types/config.ts
@@ -197,6 +197,7 @@ export interface GrafanaConfig {
   theme: GrafanaTheme;
   theme2: GrafanaTheme2;
   anonymousEnabled: boolean;
+  anonymousDeviceLimit: number | undefined;
   featureToggles: FeatureToggles;
   licenseInfo: LicenseInfo;
   http2Enabled: boolean;
diff --git a/packages/grafana-runtime/src/config.ts b/packages/grafana-runtime/src/config.ts
index 2709d5cf..deedcfee 100644
--- a/packages/grafana-runtime/src/config.ts
+++ b/packages/grafana-runtime/src/config.ts
@@ -94,6 +94,7 @@ export class GrafanaBootConfig implements GrafanaConfig {
   theme2: GrafanaTheme2;
   featureToggles: FeatureToggles = {};
   anonymousEnabled = false;
+  anonymousDeviceLimit = undefined;
   licenseInfo: LicenseInfo = {} as LicenseInfo;
   rendererAvailable = false;
   rendererVersion = '';
diff --git a/pkg/api/dtos/frontend_settings.go b/pkg/api/dtos/frontend_settings.go
index 166dae62..84dd91c6 100644
--- a/pkg/api/dtos/frontend_settings.go
+++ b/pkg/api/dtos/frontend_settings.go
@@ -192,6 +192,7 @@ type FrontendSettingsDTO struct {
 
 	FeatureToggles                   map[string]bool                `json:"featureToggles"`
 	AnonymousEnabled                 bool                           `json:"anonymousEnabled"`
+	AnonymousDeviceLimit             int64                          `json:"anonymousDeviceLimit"`
 	RendererAvailable                bool                           `json:"rendererAvailable"`
 	RendererVersion                  string                         `json:"rendererVersion"`
 	SecretsManagerPluginEnabled      bool                           `json:"secretsManagerPluginEnabled"`
diff --git a/pkg/api/frontendsettings.go b/pkg/api/frontendsettings.go
index 215714b6..1092efe0 100644
--- a/pkg/api/frontendsettings.go
+++ b/pkg/api/frontendsettings.go
@@ -195,6 +195,7 @@ func (hs *HTTPServer) getFrontendSettings(c *contextmodel.ReqContext) (*dtos.Fro
 
 		FeatureToggles:                   hs.Features.GetEnabled(c.Req.Context()),
 		AnonymousEnabled:                 hs.Cfg.AnonymousEnabled,
+		AnonymousDeviceLimit:             hs.Cfg.AnonymousDeviceLimit,
 		RendererAvailable:                hs.RenderService.IsAvailable(c.Req.Context()),
 		RendererVersion:                  hs.RenderService.Version(),
 		SecretsManagerPluginEnabled:      secretsManagerPluginEnabled,
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database.go b/pkg/services/anonymous/anonimpl/anonstore/database.go
index 65313486..8c5ed04d 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database.go
@@ -13,10 +13,14 @@ import (
 )
 
 const cacheKeyPrefix = "anon-device"
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
+
+var ErrDeviceLimitReached = fmt.Errorf("device limit reached")
 
 type AnonDBStore struct {
-	sqlStore db.DB
-	log      log.Logger
+	sqlStore    db.DB
+	log         log.Logger
+	deviceLimit int64
 }
 
 type Device struct {
@@ -45,8 +49,8 @@ type AnonStore interface {
 	DeleteDevicesOlderThan(ctx context.Context, olderThan time.Time) error
 }
 
-func ProvideAnonDBStore(sqlStore db.DB) *AnonDBStore {
-	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore")}
+func ProvideAnonDBStore(sqlStore db.DB, deviceLimit int64) *AnonDBStore {
+	return &AnonDBStore{sqlStore: sqlStore, log: log.New("anonstore"), deviceLimit: deviceLimit}
 }
 
 func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time.Time) ([]*Device, error) {
@@ -65,9 +69,54 @@ func (s *AnonDBStore) ListDevices(ctx context.Context, from *time.Time, to *time
 	return devices, err
 }
 
+// updateDevice updates a device if it exists and has been updated between the given times.
+func (s *AnonDBStore) updateDevice(ctx context.Context, device *Device) error {
+	const query = `UPDATE anon_device SET
+client_ip = ?,
+user_agent = ?,
+updated_at = ?
+WHERE device_id = ? AND updated_at BETWEEN ? AND ?`
+
+	args := []interface{}{device.ClientIP, device.UserAgent, device.UpdatedAt.UTC(), device.DeviceID,
+		device.UpdatedAt.UTC().Add(-anonymousDeviceExpiration), device.UpdatedAt.UTC().Add(time.Minute),
+	}
+	err := s.sqlStore.WithDbSession(ctx, func(dbSession *sqlstore.DBSession) error {
+		args = append([]interface{}{query}, args...)
+		result, err := dbSession.Exec(args...)
+		if err != nil {
+			return err
+		}
+
+		rowsAffected, err := result.RowsAffected()
+		if err != nil {
+			return err
+		}
+
+		if rowsAffected == 0 {
+			return ErrDeviceLimitReached
+		}
+
+		return nil
+	})
+
+	return err
+}
+
 func (s *AnonDBStore) CreateOrUpdateDevice(ctx context.Context, device *Device) error {
 	var query string
 
+	// if device limit is reached, only update devices
+	if s.deviceLimit > 0 {
+		count, err := s.CountDevices(ctx, time.Now().UTC().Add(-anonymousDeviceExpiration), time.Now().UTC().Add(time.Minute))
+		if err != nil {
+			return err
+		}
+
+		if count >= s.deviceLimit {
+			return s.updateDevice(ctx, device)
+		}
+	}
+
 	args := []any{device.DeviceID, device.ClientIP, device.UserAgent,
 		device.CreatedAt.UTC(), device.UpdatedAt.UTC()}
 	switch s.sqlStore.GetDBType() {
diff --git a/pkg/services/anonymous/anonimpl/anonstore/database_test.go b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
index b94dd82d..0da29d5f 100644
--- a/pkg/services/anonymous/anonimpl/anonstore/database_test.go
+++ b/pkg/services/anonymous/anonimpl/anonstore/database_test.go
@@ -13,7 +13,7 @@ import (
 
 func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
@@ -48,9 +48,30 @@ func TestIntegrationAnonStore_DeleteDevicesOlderThan(t *testing.T) {
 	assert.Equal(t, "keep", devices[0].DeviceID)
 }
 
+func TestIntegrationBeyondDeviceLimit(t *testing.T) {
+	store := db.InitTestDB(t)
+	anonDBStore := ProvideAnonDBStore(store, 1)
+
+	anonDevice := &Device{
+		DeviceID:  "32mdo31deeqwes",
+		ClientIP:  "10.30.30.2",
+		UserAgent: "test",
+		UpdatedAt: time.Now().Add(-time.Hour),
+	}
+
+	err := anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.NoError(t, err)
+
+	anonDevice.DeviceID = "keep"
+	anonDevice.UpdatedAt = time.Now().Add(-time.Hour)
+
+	err = anonDBStore.CreateOrUpdateDevice(context.Background(), anonDevice)
+	require.ErrorIs(t, err, ErrDeviceLimitReached)
+}
+
 func TestIntegrationAnonStore_DeleteDevice(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := ProvideAnonDBStore(store)
+	anonDBStore := ProvideAnonDBStore(store, 0)
 	const keepFor = time.Hour * 24 * 61
 
 	anonDevice := &Device{
diff --git a/pkg/services/anonymous/anonimpl/api/api.go b/pkg/services/anonymous/anonimpl/api/api.go
index 85d9c731..defdf28d 100644
--- a/pkg/services/anonymous/anonimpl/api/api.go
+++ b/pkg/services/anonymous/anonimpl/api/api.go
@@ -15,9 +15,7 @@ import (
 	"github.com/grafana/grafana/pkg/util"
 )
 
-const (
-	thirtyDays = 30 * 24 * time.Hour
-)
+const anonymousDeviceExpiration = 30 * 24 * time.Hour
 
 type deviceDTO struct {
 	anonstore.Device
@@ -70,7 +68,7 @@ func (api *AnonDeviceServiceAPI) RegisterAPIEndpoints() {
 //	404: notFoundError
 //	500: internalServerError
 func (api *AnonDeviceServiceAPI) ListDevices(c *contextmodel.ReqContext) response.Response {
-	fromTime := time.Now().Add(-thirtyDays)
+	fromTime := time.Now().Add(-anonymousDeviceExpiration)
 	toTime := time.Now()
 
 	devices, err := api.store.ListDevices(c.Req.Context(), &fromTime, &toTime)
diff --git a/pkg/services/anonymous/anonimpl/client.go b/pkg/services/anonymous/anonimpl/client.go
index 363345e6..a74c9367 100644
--- a/pkg/services/anonymous/anonimpl/client.go
+++ b/pkg/services/anonymous/anonimpl/client.go
@@ -2,12 +2,13 @@ package anonimpl
 
 import (
 	"context"
+	"errors"
 	"net/http"
 	"strings"
-	"time"
 
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/services/anonymous"
+	"github.com/grafana/grafana/pkg/services/anonymous/anonimpl/anonstore"
 	"github.com/grafana/grafana/pkg/services/authn"
 	"github.com/grafana/grafana/pkg/services/org"
 	"github.com/grafana/grafana/pkg/setting"
@@ -15,8 +16,6 @@ import (
 
 var _ authn.ContextAwareClient = new(Anonymous)
 
-const timeoutTag = 2 * time.Minute
-
 type Anonymous struct {
 	cfg               *setting.Cfg
 	log               log.Logger
@@ -42,19 +41,13 @@ func (a *Anonymous) Authenticate(ctx context.Context, r *authn.Request) (*authn.
 		httpReqCopy.RemoteAddr = r.HTTPRequest.RemoteAddr
 	}
 
-	go func() {
-		defer func() {
-			if err := recover(); err != nil {
-				a.log.Warn("Tag anon session panic", "err", err)
-			}
-		}()
-
-		newCtx, cancel := context.WithTimeout(context.Background(), timeoutTag)
-		defer cancel()
-		if err := a.anonDeviceService.TagDevice(newCtx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
-			a.log.Warn("Failed to tag anonymous session", "error", err)
+	if err := a.anonDeviceService.TagDevice(ctx, httpReqCopy, anonymous.AnonDeviceUI); err != nil {
+		if errors.Is(err, anonstore.ErrDeviceLimitReached) {
+			return nil, err
 		}
-	}()
+
+		a.log.Warn("Failed to tag anonymous session", "error", err)
+	}
 
 	return &authn.Identity{
 		ID:           authn.AnonymousNamespaceID,
diff --git a/pkg/services/anonymous/anonimpl/impl.go b/pkg/services/anonymous/anonimpl/impl.go
index 4a988054..c8546370 100644
--- a/pkg/services/anonymous/anonimpl/impl.go
+++ b/pkg/services/anonymous/anonimpl/impl.go
@@ -6,6 +6,7 @@ import (
 	"time"
 
 	"github.com/grafana/grafana/pkg/api/routing"
+	"github.com/grafana/grafana/pkg/infra/db"
 	"github.com/grafana/grafana/pkg/infra/localcache"
 	"github.com/grafana/grafana/pkg/infra/log"
 	"github.com/grafana/grafana/pkg/infra/network"
@@ -33,13 +34,13 @@ type AnonDeviceService struct {
 }
 
 func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker authn.Service,
-	anonStore anonstore.AnonStore, cfg *setting.Cfg, orgService org.Service,
+	sqlStore db.DB, cfg *setting.Cfg, orgService org.Service,
 	serverLockService *serverlock.ServerLockService, accesscontrol accesscontrol.AccessControl, routeRegister routing.RouteRegister,
 ) *AnonDeviceService {
 	a := &AnonDeviceService{
 		log:        log.New("anonymous-session-service"),
 		localCache: localcache.New(29*time.Minute, 15*time.Minute),
-		anonStore:  anonStore,
+		anonStore:  anonstore.ProvideAnonDBStore(sqlStore, cfg.AnonymousDeviceLimit),
 		serverLock: serverLockService,
 	}
 
@@ -57,7 +58,7 @@ func ProvideAnonymousDeviceService(usageStats usagestats.Service, authBroker aut
 		authBroker.RegisterPostLoginHook(a.untagDevice, 100)
 	}
 
-	anonAPI := api.NewAnonDeviceServiceAPI(cfg, anonStore, accesscontrol, routeRegister)
+	anonAPI := api.NewAnonDeviceServiceAPI(cfg, a.anonStore, accesscontrol, routeRegister)
 	anonAPI.RegisterAPIEndpoints()
 
 	return a
@@ -143,6 +144,7 @@ func (a *AnonDeviceService) TagDevice(ctx context.Context, httpReq *http.Request
 	err = a.tagDeviceUI(ctx, httpReq, taggedDevice)
 	if err != nil {
 		a.log.Debug("Failed to tag device for UI", "error", err)
+		return err
 	}
 
 	return nil
diff --git a/pkg/services/anonymous/anonimpl/impl_test.go b/pkg/services/anonymous/anonimpl/impl_test.go
index 1a1ca2a8..295654f9 100644
--- a/pkg/services/anonymous/anonimpl/impl_test.go
+++ b/pkg/services/anonymous/anonimpl/impl_test.go
@@ -113,16 +113,15 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 	for _, tc := range testCases {
 		t.Run(tc.name, func(t *testing.T) {
 			store := db.InitTestDB(t)
-			anonDBStore := anonstore.ProvideAnonDBStore(store)
 			anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-				&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+				&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 			for _, req := range tc.req {
 				err := anonService.TagDevice(context.Background(), req.httpReq, req.kind)
 				require.NoError(t, err)
 			}
 
-			devices, err := anonDBStore.ListDevices(context.Background(), nil, nil)
+			devices, err := anonService.anonStore.ListDevices(context.Background(), nil, nil)
 			require.NoError(t, err)
 			require.Len(t, devices, int(tc.expectedAnonUICount))
 			if tc.expectedDevice != nil {
@@ -149,9 +148,8 @@ func TestIntegrationDeviceService_tag(t *testing.T) {
 // Ensure that the local cache prevents request from being tagged
 func TestIntegrationAnonDeviceService_localCacheSafety(t *testing.T) {
 	store := db.InitTestDB(t)
-	anonDBStore := anonstore.ProvideAnonDBStore(store)
 	anonService := ProvideAnonymousDeviceService(&usagestats.UsageStatsMock{},
-		&authntest.FakeService{}, anonDBStore, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
+		&authntest.FakeService{}, store, setting.NewCfg(), orgtest.NewOrgServiceFake(), nil, actest.FakeAccessControl{}, &routing.RouteRegisterImpl{})
 
 	req := &http.Request{
 		Header: http.Header{
diff --git a/pkg/setting/setting.go b/pkg/setting/setting.go
index 85f9cd76..0f11813c 100644
--- a/pkg/setting/setting.go
+++ b/pkg/setting/setting.go
@@ -372,6 +372,7 @@ type Cfg struct {
 	AnonymousOrgName     string
 	AnonymousOrgRole     string
 	AnonymousHideVersion bool
+	AnonymousDeviceLimit int64
 
 	DateFormats DateFormats
 
@@ -1646,10 +1647,12 @@ func readAuthSettings(iniFile *ini.File, cfg *Cfg) (err error) {
 	readAuthGithubSettings(cfg)
 
 	// anonymous access
-	cfg.AnonymousEnabled = iniFile.Section("auth.anonymous").Key("enabled").MustBool(false)
-	cfg.AnonymousOrgName = valueAsString(iniFile.Section("auth.anonymous"), "org_name", "")
-	cfg.AnonymousOrgRole = valueAsString(iniFile.Section("auth.anonymous"), "org_role", "")
-	cfg.AnonymousHideVersion = iniFile.Section("auth.anonymous").Key("hide_version").MustBool(false)
+	anonSection := iniFile.Section("auth.anonymous")
+	cfg.AnonymousEnabled = anonSection.Key("enabled").MustBool(false)
+	cfg.AnonymousOrgName = valueAsString(anonSection, "org_name", "")
+	cfg.AnonymousOrgRole = valueAsString(anonSection, "org_role", "")
+	cfg.AnonymousHideVersion = anonSection.Key("hide_version").MustBool(false)
+	cfg.AnonymousDeviceLimit = anonSection.Key("device_limit").MustInt64(0)
 
 	// basic auth
 	authBasic := iniFile.Section("auth.basic")
```

## Draft v1 from the Council Lead
# Product Brief

## Executive Summary
Commit `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` introduces a configurable `[auth.anonymous] device_limit` setting (`pkg/setting/setting.go:375,1655`) intended to cap concurrent anonymous UI devices active within a 30-day rolling window (`pkg/services/anonymous/anonimpl/anonstore/database.go:16,109-118`). However, the change as implemented **must not ship**: a cache-before-write bug in `tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:87-95`) allows any rejected device to bypass the limit on its second request for 29 minutes, missing `conf/defaults.ini` registration breaks `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` environment overrides (`pkg/setting/setting.go:687-702`), and DI/Frontend wiring is incomplete.

## Problem Statement & Impact
When anonymous access (`[auth.anonymous] enabled = true`) is enabled, Grafana previously tracked active devices asynchronously for telemetry (`stats.anonymous.device.ui.count`, `pkg/services/anonymous/anonimpl/impl.go:67-78`) without bounding the number of distinct anonymous devices. Operators requiring a hard cap on anonymous devices had no enforcement mechanism. Shipping the current diff fails to enforce that cap and degrades authentication reliability:
1. **Cache-on-error bypass (`pkg/services/anonymous/anonimpl/impl.go:83-95`)**: `tagDeviceUI` caches `device.CacheKey()` for 29 minutes (`impl.go:42,87`) *before* calling `a.anonStore.CreateOrUpdateDevice(ctx, device)` (`impl.go:93`). When a new device fails with `ErrDeviceLimitReached`, its key remains in `localCache`; every subsequent request from that device within 29 minutes hits `a.localCache.Get(key)` (`impl.go:83`), returns `nil`, and authenticates (`pkg/services/anonymous/anonimpl/client.go:52-58`).
2. **Broken env var configuration (`pkg/setting/setting.go:687-702,1655`, `conf/defaults.ini:581-593`)**: `applyEnvVariableOverrides` only iterates keys present in `conf/defaults.ini`. Because `device_limit` is omitted from `conf/defaults.ini`, `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` is silently ignored.
3. **Header-omission bypass (`pkg/services/anonymous/anonimpl/impl.go:118-129`, `public/app/core/services/backend_srv.ts:95-103,159-162`)**: `TagDevice` returns `nil` when `X-Grafana-Device-Id` is absent or `RemoteAddr` fails IP parsing, allowing initial page loads and headerless clients to authenticate above the limit.

## Solution & Scope
- **In Scope**:
  - Parse `[auth.anonymous] device_limit` in `pkg/setting/setting.go:1655` and declare `device_limit = 0` in `conf/defaults.ini:593` and `conf/sample.ini:582`.
  - Enforce `deviceLimit > 0` in `AnonDBStore.CreateOrUpdateDevice` (`pkg/services/anonymous/anonimpl/anonstore/database.go:72-156`) and synchronously reject over-limit authentication in `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:41-50`).
  - Cache device keys in `localCache` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) **only after** `CreateOrUpdateDevice` succeeds, and evict on `untagDevice` (`impl.go:100-115`).
  - Expose `anonymousDeviceLimit` in `FrontendSettingsDTO` (`pkg/api/dtos/frontend_settings.go:195`, `pkg/api/frontendsettings.go:198`) and frontend config types (`packages/grafana-data/src/types/config.ts:200`, `packages/grafana-runtime/src/config.ts:97`).
- **Out of Scope**:
  - Admin UI banner or table changes consuming `config.anonymousDeviceLimit` (none exist in `public/`).
  - Cryptographic attestation of client-generated `X-Grafana-Device-Id` (`public/app/core/services/backend_srv.ts:95-103`).

## User Journeys & Jobs-to-be-Done
- **Instance Operator**: Configures `[auth.anonymous] device_limit = N` (or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=N`) so that at most `N` unique devices active within the last 30 days can authenticate anonymously, prioritizing WSJF (high cost of delay from unbounded anonymous access; small, localized fix).
- **Returning Anonymous Device**: Continues authenticating when `count >= device_limit` provided its `device_id` was updated within the last 30 days (`database.go:73-103`).
- **New Anonymous Device Beyond Limit**: Receives an authentication rejection (`ErrDeviceLimitReached`, `client.go:44-47`) on initial and all subsequent requests until an active slot frees via login untagging (`impl.go:100-115`) or 30-day expiration (`database.go:16`).

## Success Metrics
- **North Star**: 0 unauthorized anonymous sessions granted via `TagDevice` when active 30-day devices `>= AnonymousDeviceLimit` (baseline: unbounded; target: `<= AnonymousDeviceLimit`, measured by `stats.anonymous.device.ui.count` at `pkg/services/anonymous/anonimpl/impl.go:76` and `authn` failure counter `s.metrics.failedAuth` at `pkg/services/authn/authnimpl/service.go:220`).
- **Guardrail Metrics**: `authn.Authenticate` span latency (`pkg/services/authn/authnimpl/service.go:191`) p99 regression `< 5ms` on cached anonymous requests (`localCache` hit).

## Risks & Mitigations
- **TOCTOU Race on Limit Boundary (`database.go:109-155`)**: `CountDevices` and `INSERT`/`UPDATE` execute in separate `WithDbSession` calls; concurrent requests at `count == deviceLimit - 1` can overshoot the limit. *Mitigation*: Wrap count-and-upsert in `WithTransactionalDbSession` or enforce atomicity in SQL.
- **Unauthenticated Client Header (`impl.go:119-129`)**: Clients omitting `X-Grafana-Device-Id` bypass `CreateOrUpdateDevice`. *Mitigation*: Document or require `X-Grafana-Device-Id` when `deviceLimit > 0`.
- **Wire DI Mismatch (`pkg/server/wire.go:375-376`, `impl.go:36-43`)**: `ProvideAnonDBStore` now takes `deviceLimit int64` (`database.go:52`), leaving `wire.go:375` with an unprovidable `int64` parameter. *Mitigation*: Inject `*setting.Cfg` into `ProvideAnonDBStore(sqlStore db.DB, cfg *setting.Cfg)` and keep `anonstore.AnonStore` injected into `ProvideAnonymousDeviceService`.

## Key Assumptions & Chief Architect Rulings
- Rolling active-device window is 30 days (`anonymousDeviceExpiration = 30 * 24 * time.Hour`, `database.go:16`, `api.go:18`), with a `+1m` upper bound for MySQL second-precision timestamps (`database.go:81,110`).

---

# PRD

## Verified Baseline
- Commit: `3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1` (branch `pr` vs `main` `cc2c526368e36978369dbdf7a6d60d1a4e2379fe`).
- Changed files (11): `packages/grafana-data/src/types/config.ts`, `packages/grafana-runtime/src/config.ts`, `pkg/api/dtos/frontend_settings.go`, `pkg/api/frontendsettings.go`, `pkg/services/anonymous/anonimpl/anonstore/database.go`, `pkg/services/anonymous/anonimpl/anonstore/database_test.go`, `pkg/services/anonymous/anonimpl/api/api.go`, `pkg/services/anonymous/anonimpl/client.go`, `pkg/services/anonymous/anonimpl/impl.go`, `pkg/services/anonymous/anonimpl/impl_test.go`, `pkg/setting/setting.go`.

## Unverified Claims
- **Frontend consumption of `anonymousDeviceLimit`**: `packages/grafana-data/src/types/config.ts:200` and `pkg/api/frontendsettings.go:198` expose `anonymousDeviceLimit`, implying frontend handling, but `git grep anonymousDeviceLimit public/ packages/` shows zero consumers. Verify before merge whether UI consumption belongs in this PR or remove dead frontend config changes.
- **Client presence of `X-Grafana-Device-Id`**: Enforcement assumes requests carry `X-Grafana-Device-Id` (`impl.go:119`), which is only attached by `BackendSrv.internalFetch` after async `FingerprintJS.load()` (`public/app/core/services/backend_srv.ts:95-103,161`). Verify via integration test whether requests without `X-Grafana-Device-Id` should be rejected when `AnonymousDeviceLimit > 0`.

## Functional Requirements
- **FR-1 (Config & Env Override)**: The system MUST read `[auth.anonymous] device_limit` as `int64` defaulting to `0` (`pkg/setting/setting.go:1655`) and MUST define `device_limit = 0` in `conf/defaults.ini:593` (and `;device_limit = 0` in `conf/sample.ini:582`).
  - *Given* `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=5` in the environment and no custom INI file, *When* `cfg.Load` executes (`pkg/setting/setting.go:880-922`), *Then* `cfg.AnonymousDeviceLimit` MUST equal `5`.
- **FR-2 (Store Limit Enforcement & Active Device Update)**: When `deviceLimit > 0` and `CountDevices(now - 30d, now + 1m) >= deviceLimit`, `AnonDBStore.CreateOrUpdateDevice` (`database.go:105-118`) MUST update an existing device whose `updated_at` is within `[UpdatedAt - 30d, UpdatedAt + 1m]` (`database.go:73-103`) and MUST return `ErrDeviceLimitReached` when `rowsAffected == 0`.
  - *Given* `deviceLimit = 1` and device `A` updated 1 hour ago, *When* `CreateOrUpdateDevice` is called for device `B`, *Then* it MUST return `ErrDeviceLimitReached`; *When* called for device `A`, *Then* it MUST return `nil` and update `updated_at`.
- **FR-3 (Cache Integrity on Tag/Untag)**: `AnonDeviceService.tagDeviceUI` (`pkg/services/anonymous/anonimpl/impl.go:80-98`) MUST NOT populate `a.localCache` unless `a.anonStore.CreateOrUpdateDevice(ctx, device)` returns `nil`, and `untagDevice` (`impl.go:100-115`) MUST delete the device's cache key from `a.localCache` and log `errD` (fixing `impl.go:113`).
  - *Given* `deviceLimit = 1` is reached, *When* an unrecorded device sends two consecutive requests with the same `X-Grafana-Device-Id`, *Then* both requests MUST fail with `ErrDeviceLimitReached`.
- **FR-4 (Synchronous Auth Rejection)**: `Anonymous.Authenticate` (`pkg/services/anonymous/anonimpl/client.go:41-50`) MUST call `TagDevice` synchronously without redundant `httpReqCopy.Header.Clone()` allocation (`client.go:37-42`) and MUST return `nil, err` when `errors.Is(err, anonstore.ErrDeviceLimitReached)`.
  - *Given* `TagDevice` returns `anonstore.ErrDeviceLimitReached`, *When* `Anonymous.Authenticate` is invoked, *Then* it MUST return `nil` identity and `ErrDeviceLimitReached`.
- **FR-5 (Wire DI & Typed Error)**: `ProvideAnonDBStore` MUST integrate cleanly with Wire (`pkg/server/wire.go:375-376`, `impl.go:36-43`) by preserving `anonstore.AnonStore` injection into `ProvideAnonymousDeviceService`, and `ErrDeviceLimitReached` SHOULD be a typed `errutil.Error` (`pkg/services/contexthandler/model/model.go:116-128`).
  - *Given* `make gen-go` (`Makefile:111-113`), *When* Wire generates `./pkg/server`, *Then* generation MUST succeed with zero unresolved provider parameters.

## Non-Functional Requirements
- **Performance**: Cached `TagDevice` execution (`localCache` hit, 29m TTL at `impl.go:42`) MUST complete in `< 1ms` p99 with 0 SQL queries; uncached `CreateOrUpdateDevice` MUST execute within `<= 2` SQL queries (`< 10ms` p99 on local DB).
- **Reliability & Concurrency**: Concurrent `CreateOrUpdateDevice` calls MUST NOT exceed `deviceLimit` under race conditions (use transactional session in `database.go:109-155`).
- **Security & Privacy**: Client IP and User-Agent stored in `anon_device` (`database.go:26-33`) are retained for at most `keepFor = 61 days` (`impl.go:27,170`).
- **Accessibility & i18n**: `N/A: Backend enforcement and config plumbing with no UI components rendered in this diff.`
- **Cost**: At most 1 `COUNT(*)` + 1 `INSERT`/`UPDATE` per device per 29-minute `localCache` TTL per instance.

## Invariants & Architecture Compliance
- Preserves `anon_device` schema (`pkg/services/sqlstore/migrations/anonservice/migrations.go:6-24`, unique index on `device_id`, index on `updated_at`).
- Preserves post-login untag hook (`impl.go:58`) so logging in frees an anonymous device slot.

## Engineering Standards Compliance
- **00 Manifest**: Full-stack feature touching backend and frontend config; all sub-standards (`01-architecture.md`, `02-coding-practices.md`, `03-documentation.md`) apply.
- **01 Architecture §1–§2**: `pkg/services/anonymous` encapsulates store, API, and auth client, but `pkg/services/anonymous/anonimpl/client.go:11,45` imports internal `anonstore.ErrDeviceLimitReached` instead of defining the error on the `anonymous` package boundary (`pkg/services/anonymous/service.go`).
- **02 Coding Practices §1.5 (DIP)**: **Violated** in `pkg/services/anonymous/anonimpl/impl.go:37,43` by replacing `anonStore anonstore.AnonStore` parameter with `sqlStore db.DB` and calling `anonstore.ProvideAnonDBStore` directly while leaving `pkg/server/wire.go:375-376` broken.
- **02 Coding Practices §3 (File-Size Limits)**: `pkg/services/anonymous/...` files are `<= 185` lines (compliant). Touched legacy files `packages/grafana-runtime/src/config.ts` (267 lines), `pkg/api/frontendsettings.go` (636 lines), and `pkg/setting/setting.go` (2,063 lines) exceed 250 lines without top-of-file justification comments.
- **02 Coding Practices §5 (Error Handling)**: **Violated** in `pkg/services/anonymous/anonimpl/anonstore/database.go:18` where `ErrDeviceLimitReached` uses raw `fmt.Errorf` instead of typed `errutil.Error`.
- **03 Documentation §2, §6**: **Violated** because `[auth.anonymous] device_limit` is missing from `conf/defaults.ini:581-593`, `conf/sample.ini:570-582`, and `docs/sources/setup-grafana/configure-security/configure-authentication/grafana/index.md:66-77`.

## Standards & Compliance
- **Security**: Unauthenticated users can spoof arbitrary `X-Grafana-Device-Id` headers to exhaust `device_limit` (denial-of-service against new anonymous users) or omit the header to bypass tagging (`impl.go:119-122`).
- **Rollback**: Setting `[auth.anonymous] device_limit = 0` immediately disables limit checks (`database.go:109`) with zero schema rollback required.

## Test Plan
- **Unit (`pkg/services/anonymous/anonimpl/client_test.go`)**: Verify `Anonymous.Authenticate` returns `nil, ErrDeviceLimitReached` when `anonDeviceService.TagDevice` returns `ErrDeviceLimitReached` (requires updating `anontest.FakeService.TagDevice` at `pkg/services/anonymous/anontest/fake.go:23-25` to return `f.ExpectedError`).
- **Integration (`pkg/services/anonymous/anonimpl/anonstore/database_test.go`)**: Extend `TestIntegrationBeyondDeviceLimit` (`database_test.go:51-70`) to verify: (a) new device beyond limit returns `ErrDeviceLimitReached`, (b) existing device within 30d window updates without error at limit, (c) existing device older than 30d returns `ErrDeviceLimitReached` at limit.
- **Integration (`pkg/services/anonymous/anonimpl/impl_test.go`)**: Add `TestIntegrationDeviceService_deviceLimit` verifying repeated requests from a rejected device are NOT admitted via `localCache` (`impl.go:83-95`).
- **Config (`pkg/setting/setting_test.go`)**: Verify `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` overrides `cfg.AnonymousDeviceLimit`.

## Traceability
| Requirement | Verification Test |
| :--- | :--- |
| FR-1 | `pkg/setting/setting_test.go` (`GF_AUTH_ANONYMOUS_DEVICE_LIMIT` env override test) |
| FR-2 | `pkg/services/anonymous/anonimpl/anonstore/database_test.go:TestIntegrationBeyondDeviceLimit` |
| FR-3 | `pkg/services/anonymous/anonimpl/impl_test.go:TestIntegrationDeviceService_deviceLimit` |
| FR-4 | `pkg/services/anonymous/anonimpl/client_test.go:TestAnonymous_Authenticate` |
| FR-5 | `make gen-go` (`pkg/server/wire.go`) & `pkg/services/anonymous/anonimpl/...` test suite |

## Observability & Operability
- **Metrics**: `stats.anonymous.device.ui.count` (`impl.go:76`) tracks active 30-day devices; `authn` failure counter `s.metrics.failedAuth` (`pkg/services/authn/authnimpl/service.go:220`) increments on rejected anonymous auth.
- **Logs**: `authn.service` logs failed anonymous auth (`service.go:230`); `impl.go:146` logs `Failed to tag device for UI` at debug level.
- **Runbook**: If legitimate anonymous users are blocked, inspect active devices via `GET /api/anonymous/devices` (`pkg/services/anonymous/anonimpl/api/api.go:52,70`) or raise `[auth.anonymous] device_limit`.

## Rollout, Flagging & Rollback
- Opt-in via `[auth.anonymous] device_limit` (default `0` = unlimited). Rollback by setting `device_limit = 0` or `GF_AUTH_ANONYMOUS_DEVICE_LIMIT=0` and restarting.

## Dependencies & Supply Chain
`N/A: No new external dependencies added in go.mod or package.json.`

---

# Executive Summary
**Verdict: DO NOT SHIP AS IS.** While the diff adds the basic schema query and config field for `[auth.anonymous] device_limit`, critical defects break its core guarantees:
1. **Cache-Before-Write Bypass (`pkg/services/anonymous/anonimpl/impl.go:87-95`)**: `tagDeviceUI` caches the device key in `localCache` before `CreateOrUpdateDevice` checks the limit; a rejected device succeeds on its second request and has unrestricted access for 29 minutes.
2. **Broken Env Var Override (`conf/defaults.ini:581-593`, `pkg/setting/setting.go:687-702`)**: Omitting `device_limit` from `conf/defaults.ini` prevents `GF_AUTH_ANONYMOUS_DEVICE_LIMIT` from ever being applied.
3. **Wire DI Breakage & DIP Violation (`pkg/server/wire.go:375-376`, `pkg/services/anonymous/anonimpl/impl.go:36-43`, `database.go:52`)**: `ProvideAnonDBStore` adds an unprovidable `int64` parameter while `ProvideAnonymousDeviceService` bypasses `anonstore.AnonStore` DI.
4. **Incomplete Tests (`database_test.go:51-70`, `client_test.go`, `impl_test.go`, `anontest/fake.go:23-25`)**: Existing-device updates at the limit, `Authenticate` error propagation (`FakeService.TagDevice` ignores `ExpectedError`), and repeated-request cache behavior are untested.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.knmnIb/h/projects/app-c7623273/review-worktrees/1794713685388-87470) is a clean, read-only checkout at commit 3e3993cd1304ce6f8db5a0a3cbb50c5e126425b1. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.