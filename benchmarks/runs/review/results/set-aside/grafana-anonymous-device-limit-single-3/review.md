=== S1 (blocking finding) ===
1. **`pkg/server/wire.go:375-376`: dependency injection breaks.** `ProvideAnonDBStore` now takes `(db.DB, int64)` (`anonstore/database.go:52`). It is still registered with wire, and nothing in `pkg/server` provides a bare `int64`, so generating the wire code will fail. `ProvideAnonymousDeviceService` no longer asks for `anonstore.AnonStore`, and no other wire-built type depends on it, so the `wire.Bind` is now unused as well. **Fix:** remove both lines and run `make gen-go`. If anything else needs the store, give it a provider that reads `cfg.AnonymousDeviceLimit` instead of a raw `int64`.

=== S2 (blocking finding) ===
2. **`pkg/services/anonymous/anonimpl/impl.go:86-93`: the limit is bypassed after the first refusal.** `tagDeviceUI` writes the device to `localCache` before calling `CreateOrUpdateDevice`. When a new device is refused with `ErrDeviceLimitReached`, the cache entry stays. For the next 29 minutes, `localCache.Get` returns early with `nil`, so that same device gets authenticated anyway. Only its first request is refused. **Fix:** set the cache only after the store call succeeds, or delete the entry on error. Add a test that sends two requests from an over-limit device.

=== S3 (blocking finding) ===
3. **`pkg/services/anonymous/anonimpl/impl.go:118-128`: clients can skip the limit entirely.** `TagDevice` returns `nil` when the device ID header is missing, and also when the IP can't be parsed. `Authenticate` (`client.go:44`) then issues an anonymous identity. A client that just omits the header is never counted or limited. **Fix:** when `AnonymousDeviceLimit > 0`, refuse requests that can't be identified, or document clearly that the limit only applies to clients that cooperate.

=== S4 (blocking finding) ===
4. **`pkg/services/anonymous/anonimpl/anonstore/database.go:107-117`: concurrent requests can exceed the limit.** The code runs `CountDevices` and then the INSERT as two separate steps, with no transaction or lock. Several new devices arriving together can all read `count < limit` and all insert. **Fix:** do the check and the insert in one transaction with proper locking, or use a conditional `INSERT ... SELECT ... WHERE (SELECT COUNT(*) ...) < ?`.

=== S5 (blocking finding) ===
5. **`anonstore/database.go:93-95` (`updateDevice`): known devices can be refused on MySQL.** With default settings, MySQL counts only rows that actually changed, not rows that matched. If a known device's IP, user agent and timestamp are the same as what is stored (for example, two requests within the same second), `RowsAffected()` is 0. The code then returns `ErrDeviceLimitReached` for a device that is already registered. That error reaches `client.go:45-46`, and a legitimate user is refused. **Fix:** check whether the device exists separately (`SELECT 1 ... WHERE device_id = ?`) rather than relying on rows affected.

=== S6 (blocking finding) ===
6. **`client.go:44-50`: device tagging is now synchronous and has no safeguards.** The goroutine that had panic recovery and its own 2-minute timeout is gone. Every request that isn't cached now does a COUNT plus an INSERT or UPDATE in the auth path (two queries when a limit is set). That happens on every anonymous request, including when `device_limit = 0`, where nothing needs to block. **Fix:** keep the async path when the limit is 0, and only block on the limit check when it is enabled.

=== S7 (blocking finding) ===
7. **The new error paths are untested.**
   - `anontest.FakeService.TagDevice` always returns `nil` (`pkg/services/anonymous/anontest/fake.go`), so `client_test.go` can't reach the `ErrDeviceLimitReached` branch at `client.go:45`.
   - `TestIntegrationBeyondDeviceLimit` (`anonstore/database_test.go:51-70`) only checks that a second device is refused. It doesn't check that an existing device can still update at the limit, which is the `updateDevice` path, or how devices past the 30-day expiry are handled.
   - `impl_test.go` only uses `setting.NewCfg()`, where the limit is 0.

   **Fix:** add these tests, at least the existing-device update case, the cache-bypass case from item 2, and the client error path.

=== S8 (non-blocking finding) ===
1. **Config files and docs aren't updated.** `conf/defaults.ini` (near line 592) and `conf/sample.ini` (near line 581) don't have `device_limit`, and the configuration docs don't mention it. Operators have no way to discover the setting.

=== S9 (non-blocking finding) ===
2. **Users get no explanation when refused.** `client.go:46` returns the raw `ErrDeviceLimitReached` rather than an `errutil`/authn error with a public message. The user gets a generic auth failure or login redirect. Nothing in `public/` or `packages/` reads the error or `anonymousDeviceLimit`.

=== S10 (non-blocking finding) ===
3. **The frontend config type is off.** `packages/grafana-runtime/src/config.ts:97`: writing `anonymousDeviceLimit = undefined` with no annotation makes the field's type `undefined`, so it can't hold a number. The backend always sends an `int64`, with 0 meaning no limit (`dtos/frontend_settings.go:195`), and never `undefined`. Declare it as `anonymousDeviceLimit: number | undefined = undefined`, or type it as `number` with a default of 0. The new field also has no consumer in the frontend.

=== S11 (non-blocking finding) ===
4. **The 30-day value is defined in several places.** `anonymousDeviceExpiration` is defined in both `anonstore/database.go:16` and `api/api.go:18`, and `impl.go:70` still uses its own `thirtyDays`. Export one constant from `anonstore`.

=== S12 (non-blocking finding) ===
5. **Two smaller code issues in `updateDevice`.**
   - The doc comment (`anonstore/database.go:72`) says "between the given times", but the function takes no times.
   - `CreateOrUpdateDevice` calls `time.Now()` twice for the count window (`database.go:109`). It should capture it once.

=== S13 (non-blocking finding) ===
6. **`TagDevice` now passes on all errors.** `impl.go:147` returns every store error, not only the limit error. The only caller logs them at Warn, so failures that were silent before will now show up as warning logs.

=== S14 (non-blocking finding) ===
7. **The DI change is a breaking signature change.** `ProvideAnonymousDeviceService` now takes `db.DB` instead of `anonstore.AnonStore` (`impl.go:37`), so callers can no longer pass in a different store. This breaks any downstream or enterprise wire sets that supply one. I didn't check outside this repository.
