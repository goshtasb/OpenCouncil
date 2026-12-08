# Response to Objections

1. **Objection 1 & Ruling 1 (Unmodified `Configuration.java` cited in FR-2 and In Scope) — ADOPTED**: I verified `Configuration.java:77-81` is untouched by the diff and only calls `ClientCredentialsProviderUtils.bootstrapClientAuthenticator(this)`. Furthermore, `AuthzClient` has a private constructor (`AuthzClient.java:236`), and all public factory methods (`create()` at `AuthzClient.java:60`, `create(InputStream)` at `AuthzClient.java:72`) delegate to `create(Configuration)` (`AuthzClient.java:94-97`), which calls `CryptoIntegration.init(AuthzClient.class.getClassLoader())` at `AuthzClient.java:95` prior to `configuration.getClientCredentialsProvider()` at `AuthzClient.java:250`. I removed `Configuration.java:78` from "In Scope" and FR-2, and recorded direct `Configuration` callers outside `AuthzClient.create` as out of scope.
2. **Objection 2, Ruling 2 & Ruling R1 (Binary-incompatible abstract `CryptoProvider.order()`) — ADOPTED**: Confirmed `CryptoProvider` (`CryptoProvider.java:32-140`) is a public `ServiceLoader` SPI (`CryptoIntegration.java:56`) with 5 in-repo implementations (including `Fips1402StrictCryptoProvider.java:12` inheriting from `FIPS1402Provider`). Adding abstract `int order()` breaks pre-compiled third-party providers with `AbstractMethodError` at `CryptoIntegration.java:57`. Per Ruling R1 and Ruling 2, FR-1 now mandates `default int order() { return 200; }` on `CryptoProvider.java:44`, verified by a `--release 8` stub test in `common`. Also updated the SPI method count from "14 of 17" to the verified count: 16 of 20 non-default `CryptoProvider` methods throw `UnsupportedOperationException`, plus `ECDSACryptoProvider.getPublicFromPrivate`.
3. **Objection 3 & Ruling 3 (Silent tie-breaking among equal-order providers) — ADOPTED**: Promoted the equal-order tie check in FR-1 from `SHOULD` to `MUST`. `CryptoIntegration.detectProvider` (`CryptoIntegration.java:55-73`) MUST throw `IllegalStateException` when the two highest-ordered providers have equal `order()` (e.g., two `order = 200` providers on the classpath), verified by a unit test in `common`.
4. **Objection 4 & Ruling 4 (`ECDSAAlgorithmTest` single default key and missing `Signature.verify`) — ADOPTED**: Kept FR-3 binding with curve-matched key generation (`secp256r1` for `ES256`, `secp384r1` for `ES384`, `secp521r1` for `ES512` to exercise >127-byte long-form DER lengths at `ASN1Encoder.java:67-77` and `ASN1Decoder.java:137-164`), asserting `Signature.verify(sign)` is `true` on original JCA DER, `Signature.verify(asn1Des)` is `true` on round-tripped DER, and `Assert.assertArrayEquals(rsConcat, rsConcat2)`. Scoped FR-4 strictly to the diff's DER decoding path plus fixing `ASN1Decoder.readLength()` (`ASN1Decoder.java:133-135`) so `0x80` throws `IOException` rather than unchecked `NegativeArraySizeException` (`ASN1Decoder.java:72,170`).
5. **Objection 5 & Ruling 5 (Uncheckable p99 < 1 ms performance NFR) — ADOPTED**: Removed the invented latency NFR from Non-Functional Requirements and required removing the two discarded `ASN1Encoder.create().write(...)` calls at `AuthzClientCryptoProvider.java:114-115` under FR-3 as a code defect.
6. **Objection 6 & Ruling 6 (Unverified external `org.keycloak:keycloak-authz-client` artifact claim) — ADOPTED**: Updated Solution & Scope, User Journeys, and Success Metrics so the verified benefit applies strictly to in-repo consumers of `keycloak-authz-client-tests` (`authz/client/pom.xml:15-19`, referenced by `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682`, and `distribution/api-docs-dist/pom.xml:48`), keeping external `org.keycloak:keycloak-authz-client` packaging strictly under `## Unverified Claims`.

=== REVISED DOCUMENT ===
# Product Brief

## Executive Summary
This change adds priority ordering (`CryptoProvider.order()`) to `CryptoIntegration` provider discovery and introduces a JCA-backed `AuthzClientCryptoProvider` (`order = 100`) with ASN.1 DER encoding/decoding (`ASN1Encoder`, `ASN1Decoder`) in `authz/client` (`keycloak-authz-client-tests`). It enables `AuthzClient.create` (`AuthzClient.java:95`) to initialize `CryptoIntegration` and perform ECDSA (`ES256`, `ES384`, `ES512`) signature conversions and `KeyStore` loading without BouncyCastle or Elytron, while deferring to `order = 200` server/crypto providers when co-located.

**Council Verdict**: **DO NOT SHIP AS IS.** Shipping requires: (1) making `CryptoProvider.order()` a `default` method returning `200` (`CryptoProvider.java:44`); (2) throwing `IllegalStateException` on a top-order tie (`CryptoIntegration.java:56-71`); (3) testing curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) with `Signature.verify` (`ECDSAAlgorithmTest.java:42-56`); (4) deleting dead `ASN1Encoder` allocations (`AuthzClientCryptoProvider.java:114-115`); and (5) throwing `IOException` on `0x80` indefinite length (`ASN1Decoder.java:133-135`).

## Problem Statement & Impact
When `AuthzClient` authenticates with signed ECDSA JWTs (`JWTClientCredentialsProvider.java:141-142`, `ECDSASignatureSignerContext.java:32-33`), `keycloak-core` calls `CryptoIntegration.getProvider().getKeyStore(...)` (`KeystoreUtil.java:92`) and `getEcdsaCryptoProvider().asn1derToConcatenatedRS(...)` (`ECDSAAlgorithm.java:50`). Previously:
1. `AuthzClient.create` never called `CryptoIntegration.init(...)`, risking `IllegalStateException` if no other code initialized `CryptoIntegration` (`CryptoIntegration.java:46-50`).
2. `authz/client/pom.xml:27-72` declares no runtime dependency on `keycloak-crypto-default`, `keycloak-crypto-elytron`, or `keycloak-crypto-fips1402`.
3. Bundling a fallback `CryptoProvider` in `keycloak-authz-client-tests` broke testsuites (`testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682`) where an `order = 200` `CryptoProvider` is also on the classpath, because `CryptoIntegration.detectProvider` rejected any classpath with `foundProviders.size() > 1` (`CryptoIntegration.java:59-61`).

## Solution & Scope
**Prioritization (WSJF)**: Cost of Delay = High (unblocks `AuthzClient` ECDSA/keystore crypto initialization without BouncyCastle) / Job Size = Small (12 files across `common`, `crypto/*`, and `authz/client`).

**In Scope (from diff)**:
- Add `default int order() { return 200; }` to `CryptoProvider` (`CryptoProvider.java:44`); explicit `200` on `DefaultCryptoProvider` (`DefaultCryptoProvider.java:83`), `WildFlyElytronProvider` (`WildFlyElytronProvider.java:76`), and `FIPS1402Provider` (`FIPS1402Provider.java:114`; inherited by `Fips1402StrictCryptoProvider.java:12`), and `100` on `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:70`).
- Sort discovered providers descending by `order()` in `CryptoIntegration.detectProvider` (`CryptoIntegration.java:56-72`), failing with `IllegalStateException` when the top two providers tie.
- Call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` in `AuthzClient.create(Configuration)` (`AuthzClient.java:95`).
- Implement `AuthzClientCryptoProvider`, `ASN1Encoder`, and `ASN1Decoder` for default JCA `Provider`, `KeyStore`, and ECDSA DER ↔ `R||S` conversion (`AuthzClientCryptoProvider.java:58-200`).

**Out of Scope**:
- Implementing the 16 other non-default `CryptoProvider` methods or `ECDSACryptoProvider.getPublicFromPrivate` (`AuthzClientCryptoProvider.java:75-97,147-149,168-195,203-225`).
- Initializing `CryptoIntegration` for callers invoking `Configuration.getClientCredentialsProvider()` (`Configuration.java:77-81`) directly without `AuthzClient.create`.

## User Journeys & Jobs-to-be-Done
- **In-Repo Standalone `AuthzClient` Usage**: When `AuthzClient.create` runs on a classpath with only `keycloak-authz-client-tests` and `keycloak-common`, `CryptoIntegration` initializes `AuthzClientCryptoProvider` (`order = 100`) for JCA `KeyStore` and ECDSA DER ↔ `R||S` operations.
- **In-Repo Testsuite Co-existence**: When `keycloak-authz-client-tests` is on the classpath alongside `DefaultCryptoProvider`, `WildFlyElytronProvider`, or `FIPS1402Provider` (`testsuite/utils/pom.xml:182`), `CryptoIntegration` selects the `order = 200` provider.

## Success Metrics
- **North Star Metric**: 100% pass rate of in-repo unit tests for ECDSA (`ES256`/`secp256r1`, `ES384`/`secp384r1`, `ES512`/`secp521r1`) DER ↔ `R||S` round-trips verified by JCA `Signature.verify` and `CryptoIntegration` provider selection.
- **Guardrail Metrics**: 0 regressions in `order = 200` provider selection; 100% `IllegalStateException` rejection when two highest-order providers share the same `order()`.

## Risks & Mitigations
- **Third-Party SPI Breakage**: Abstract `order()` breaks pre-compiled `CryptoProvider` implementations with `AbstractMethodError` (`CryptoIntegration.java:57`). *Mitigation*: Declare `default int order() { return 200; }` (`CryptoProvider.java:44`, Ruling R1).
- **Equal-Order Provider Ambiguity**: `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider` all return `200`. *Mitigation*: Throw `IllegalStateException` if the top two discovered providers have equal `order()` (`CryptoIntegration.java:56-71`, Ruling 3).
- **Unverified ES384/ES512 Long-Form DER**: `ECDSAAlgorithmTest.java:42` uses a single default EC key pair and never calls `Signature.verify`. *Mitigation*: Use curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) and assert `Signature.verify` (`ECDSAAlgorithmTest.java:41-56`, Ruling 4).
- **Unchecked `NegativeArraySizeException` on `0x80` Length**: `ASN1Decoder.readLength()` returns `-1` for `0x80` (`ASN1Decoder.java:133-135`), causing `read(int)` (`ASN1Decoder.java:72,170`) to allocate `new byte[-1]`. *Mitigation*: Throw `IOException` on `0x80` in `ASN1Decoder.readLength()`.

## Key Assumptions & Chief Architect Rulings
- **Ruling R1 & Rulings 1–6**: `CryptoProvider` is a binary-compatible public SPI; `order()` MUST be `default int order() { return 200; }`; `detectProvider` MUST throw `IllegalStateException` when the two highest `order()` values are equal; `Configuration.java` is unmodified; `ECDSAAlgorithmTest` MUST verify `secp256r1`, `secp384r1`, and `secp521r1` with `Signature.verify`; the invented latency NFR is removed; verified benefit applies only to in-repo consumers of `keycloak-authz-client-tests`.

# PRD

## Verified Baseline
- **Commit**: `af20d6683a1c2ec9db05012ae26ecbb034dcbdc7` (`pr` vs `main` `db2ea55b`, 12 changed files).
- **In-Repo Module Consumers**: `authz/client/pom.xml:15` builds `org.keycloak:keycloak-authz-client-tests`, consumed by `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682`, and `distribution/api-docs-dist/pom.xml:48`.

## Functional Requirements
- **FR-1 (SPI Default Order & Fail-Closed Priority Selection)**: `CryptoProvider.order()` (`CryptoProvider.java:44`) MUST be `default int order() { return 200; }`. `CryptoIntegration.detectProvider(ClassLoader)` (`CryptoIntegration.java:55-73`) MUST sort providers by `CryptoProvider::order` descending, MUST throw `IllegalStateException` if `foundProviders.size() > 1 && foundProviders.get(0).order() == foundProviders.get(1).order()`, and otherwise MUST return `foundProviders.get(0)`.
  - *Given* a `--release 8` `CryptoProvider` stub that does not override `order()`, *When* `stub.order()` is called or loaded alongside `AuthzClientCryptoProvider` (`order=100`), *Then* `stub.order()` returns `200` and the stub is selected; *Given* two `order=200` providers, *When* `detectProvider` runs, *Then* `IllegalStateException` is thrown.
- **FR-2 (`AuthzClient` Crypto Initialization)**: `AuthzClient.create(Configuration)` (`AuthzClient.java:95`) MUST call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` before constructing `AuthzClient` (`AuthzClient.java:96,250`).
  - *Given* `AuthzClient.create(cfg)` (or `create()` / `create(InputStream)` delegating at `AuthzClient.java:63,82`), *When* called, *Then* `CryptoIntegration.getProvider()` returns an initialized `CryptoProvider`.
- **FR-3 (ECDSA DER ↔ Concatenated `R||S` Conversion)**: `AuthzClientCryptoProvider.getEcdsaCryptoProvider()` (`AuthzClientCryptoProvider.java:100-165`) MUST convert between ASN.1 DER `SEQUENCE { r INTEGER, s INTEGER }` and concatenated `R||S` bytes for `ES256` (64B), `ES384` (96B), and `ES512` (132B, DER > 127B). The two dead statements `ASN1Encoder.create().write(...)` at `AuthzClientCryptoProvider.java:114-115` MUST be deleted.
  - *Given* signatures generated with `secp256r1` (`ES256`), `secp384r1` (`ES384`), and `secp521r1` (`ES512`), *When* converted DER → `R||S` → DER → `R||S`, *Then* `Signature.verify(sign)` is `true`, `Signature.verify(asn1Des)` is `true`, and `rsConcat` equals `rsConcat2`.
- **FR-4 (DER Length & Sequence Validation)**: `ASN1Decoder.readLength()` (`ASN1Decoder.java:133-135`) MUST throw `IOException` on indefinite length (`0x80`) instead of returning `-1` (preventing `NegativeArraySizeException` at `ASN1Decoder.java:72,170`).
  - *Given* DER bytes containing length `0x80` or non-2-element sequence (`AuthzClientCryptoProvider.java:129-131`), *When* `asn1derToConcatenatedRS` runs, *Then* `IOException` is thrown.

## Non-Functional Requirements
- **Compatibility**: `common` (`common/pom.xml:37`) and `authz/client` (`authz/client/pom.xml:24`) MUST compile with `<maven.compiler.release>8</maven.compiler.release>`.
- **Performance / Accessibility / i18n / Cost**: `N/A: Headless Java library with no UI, localization surface, cloud cost, or diff-specified latency budget.`

## Invariants & Architecture Compliance
- `CryptoIntegration` initialization remains thread-safe via double-checked locking on `lock` (`CryptoIntegration.java:29-38`).
- `authz/client` adds zero runtime dependencies (`authz/client/pom.xml:62-71` adds only `test`-scoped `junit` and `hamcrest`).

## Engineering Standards Compliance
- **00 Manifest**: Module and code review; `01 Architecture`, `02 Coding Practices`, and `03 Documentation` apply.
- **01 Architecture §2**: `ASN1Decoder` (`ASN1Decoder.java:33`) and `ASN1Encoder` (`ASN1Encoder.java:30`) are package-private inside `org.keycloak.authorization.client.util.crypto`.
- **02 Coding Practices §1.2 (OCP) & §1.3 (LSP)**: Making `CryptoProvider.order()` a `default` method (`CryptoProvider.java:44`) restores binary compatibility. `AuthzClientCryptoProvider` still throws `UnsupportedOperationException` on 16 of 20 non-default `CryptoProvider` methods plus `ECDSACryptoProvider.getPublicFromPrivate` (`AuthzClientCryptoProvider.java:75-225`).
- **02 Coding Practices §3 (File-Size Limits)**: All new files are ≤ 250 lines (`AuthzClientCryptoProvider.java`: 226, `ASN1Decoder.java`: 203, `ASN1Encoder.java`: 101, `ECDSAAlgorithmTest.java`: 74; `authz/client/pom.xml`: 93 ≤ 100).
- **03 Documentation §5**: Javadocs on `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:53-57`) should note which SPI methods are supported.

## Standards & Compliance
- **Security (FIPS 140-2)**: Enforcing `IllegalStateException` on equal-order ties (`CryptoIntegration.java:56-71`) prevents `DefaultCryptoProvider` (`order = 200`) from silently shadowing `FIPS1402Provider` (`order = 200`).

## Test Plan
- **Unit (`common`)**: Add a unit test in `common/src/test/java/org/keycloak/common/crypto/` verifying: (a) a stub implementing `CryptoProvider` without overriding `order()` returns `200` and is selected over an `order = 100` provider; and (b) two providers with equal top `order()` throw `IllegalStateException`.
- **Unit (`authz/client` — `ECDSAAlgorithmTest.java`)**: Generate key pairs using `ECGenParameterSpec("secp256r1")` for `ES256`, `"secp384r1"` for `ES384`, and `"secp521r1"` for `ES512`; assert `signature.verify(sign)` is `true`, `signature.verify(asn1Des)` is `true`, `assertArrayEquals(rsConcat, rsConcat2)`, and `IOException` on `0x80` indefinite length.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1 | `CryptoIntegrationTest` in `common` (default `order() == 200`, `200 > 100` selection, equal-order `IllegalStateException`) |
| FR-2, FR-3 | `ECDSAAlgorithmTest#testES256`, `#testES384`, `#testES512` (`ECDSAAlgorithmTest.java:59-72`) |
| FR-4 | `ECDSAAlgorithmTest#testInvalidDerLength` (to add in `ECDSAAlgorithmTest.java`) |

## Observability & Operability
- `CryptoIntegration.detectProvider` logs selected and ignored providers via `logger.debugf` (`CryptoIntegration.java:63-70`). Trim the trailing `", "` in `CryptoIntegration.java:67` and use `logger.debugf("Ignored crypto providers: %s", ...)`.

## Rollout, Flagging & Rollback
- Ships in `keycloak-common`, `keycloak-crypto-*`, and `keycloak-authz-client-tests`. Rollback via `git revert af20d6683a1c2ec9db05012ae26ecbb034dcbdc7`.

## Dependencies & Supply Chain
- `junit:junit` and `org.hamcrest:hamcrest` added with `<scope>test</scope>` in `authz/client/pom.xml:62-71` (versions managed by parent `pom.xml`). Zero runtime dependencies added.

## Unverified Claims
- **External `org.keycloak:keycloak-authz-client` artifact (`authz/client/pom.xml:18-19`)**: The POM claims third-party applications use `org.keycloak:keycloak-authz-client`, which is not built in this repository. *Pre-merge check*: Inspect the external client build repository to verify `AuthzClientCryptoProvider` and `META-INF/services/org.keycloak.common.crypto.CryptoProvider` are packaged there.
- **Unimplemented `CryptoProvider` methods (`AuthzClientCryptoProvider.java:75-225`)**: Assumes `AuthzClient` never reaches the 16 `UnsupportedOperationException` methods. *Pre-merge check*: Run an `AuthzClient` test executing `JWTClientCredentialsProvider` with `AuthzClientCryptoProvider` as the active provider.

# Executive Summary
This change introduces `CryptoProvider.order()` (`CryptoProvider.java:44`) and `AuthzClientCryptoProvider` (`order = 100`, `AuthzClientCryptoProvider.java:58-226`) so `AuthzClient.create` (`AuthzClient.java:95`) can initialize `CryptoIntegration` and convert ECDSA (`ES256`, `ES384`, `ES512`) signatures in `keycloak-authz-client-tests` without BouncyCastle. **Do not ship as is.** Before merging: (1) change `CryptoProvider.order()` to `default int order() { return 200; }` (`CryptoProvider.java:44`); (2) throw `IllegalStateException` in `CryptoIntegration.detectProvider` (`CryptoIntegration.java:56-71`) when the highest-order providers tie, covered by a unit test in `common`; (3) update `ECDSAAlgorithmTest.java:42-56` to use `secp256r1`, `secp384r1`, and `secp521r1` keys and assert `Signature.verify` on both original and round-tripped DER signatures; (4) delete the two dead `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:114-115`; and (5) throw `IOException` on `0x80` indefinite length in `ASN1Decoder.readLength()` (`ASN1Decoder.java:133-135`).