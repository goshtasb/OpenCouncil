# Product Brief

## Executive Summary
This change introduces priority ordering (`CryptoProvider.order()`) to `CryptoIntegration` provider detection and adds a lightweight, JCA-backed `AuthzClientCryptoProvider` (`order = 100`) with custom DER/ASN.1 encoding (`ASN1Encoder`, `ASN1Decoder`) to `authz/client`. It aims to allow `AuthzClient` to initialize `CryptoIntegration` and perform ECDSA (`ES256`, `ES384`, `ES512`) signature format conversions and Java `KeyStore` loading without requiring BouncyCastle or WildFly Elytron on the client classpath, while deferring to full server/adapter providers (`order = 200`) when co-located.

**Council Lead Verdict**: **DO NOT SHIP AS IS.** The diff contains a flawed unit test (`ECDSAAlgorithmTest.java:42` uses a 256-bit key for `ES384`/`ES512`, leaving multi-byte DER lengths >127 untested and never calling `Signature.verify`), dead allocations (`AuthzClientCryptoProvider.java:114-115`), `ASN1Decoder` parsing bugs (`ASN1Decoder.java:52-61,133-135`), and silent tie-breaking across equal-order providers (`CryptoIntegration.java:56-71`).

## Problem Statement & Impact
When `AuthzClient` authenticates using signed JWTs (`JWTClientCredentialsProvider.java:141-142`) with EC keys (`ECDSASignatureSignerContext.java:32-33`), `keycloak-core` invokes `CryptoIntegration.getProvider().getKeyStore(...)` (`KeystoreUtil.java:92`) and `CryptoIntegration.getProvider().getEcdsaCryptoProvider().asn1derToConcatenatedRS(...)` (`ECDSAAlgorithm.java:50`). Previously:
1. `AuthzClient` never called `CryptoIntegration.init(...)`, causing `CryptoIntegration.getProvider()` (`CryptoIntegration.java:46-50`) to throw `IllegalStateException`.
2. `authz/client/pom.xml:27-72` does not depend on `keycloak-crypto-default`, `keycloak-crypto-elytron`, or `keycloak-crypto-fips1402`, so no `CryptoProvider` existed on a standalone `authz-client` classpath.
3. Bundling a fallback `CryptoProvider` in `authz/client` previously broke testsuites and deployments where another `CryptoProvider` was present, because `CryptoIntegration.detectProvider` threw `IllegalStateException` whenever `foundProviders.size() > 1`.

## Solution & Scope
**Prioritization (WSJF)**: Cost of Delay = High (blocks standalone `AuthzClient` ECDSA JWT client authentication) / Job Size = Small (localized to `CryptoIntegration` SPI and `authz/client`).

**In Scope (implied by diff)**:
- Add `int order()` to `CryptoProvider` (`CryptoProvider.java:44`); set `200` on `DefaultCryptoProvider` (`DefaultCryptoProvider.java:83`), `WildFlyElytronProvider` (`WildFlyElytronProvider.java:76`), and `FIPS1402Provider` (`FIPS1402Provider.java:114`), and `100` on `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:70`).
- Sort discovered providers descending by `order()` in `CryptoIntegration.detectProvider` (`CryptoIntegration.java:56-72`).
- Call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` in `AuthzClient.create(Configuration)` (`AuthzClient.java:95`) and `Configuration.getClientCredentialsProvider()` (`Configuration.java:78`).
- Implement `AuthzClientCryptoProvider`, `ASN1Encoder`, and `ASN1Decoder` for JCA default `Provider`, `KeyStore`, and ECDSA DER ↔ `R||S` conversion (`AuthzClientCryptoProvider.java:58-200`).

**Out of Scope**:
- Implementing the remaining 14 `CryptoProvider` methods or `ECDSACryptoProvider.getPublicFromPrivate` in `AuthzClientCryptoProvider` (`AuthzClientCryptoProvider.java:75-97,147-149,168-195,203-225`).

## User Journeys & Jobs-to-be-Done
- **Standalone AuthzClient Consumer**: When my application creates `AuthzClient` and authenticates via `jwt` with `ES256`/`ES384`/`ES512` or loads a JKS/PKCS12 keystore, I want `AuthzClient` to initialize a built-in fallback `CryptoProvider` using standard JCA so authentication succeeds without BouncyCastle.
- **Server / Testsuite Runtime**: When `keycloak-authz-client-tests` is on the classpath alongside `DefaultCryptoProvider`, `WildFlyElytronProvider`, or `FIPS1402Provider`, I want `CryptoIntegration` to select the `order = 200` provider deterministically.

## Success Metrics
- **North Star Metric**: 100% pass rate of ECDSA (`ES256` with `secp256r1`, `ES384` with `secp384r1`, `ES512` with `secp521r1`) DER ↔ `R||S` conversions verified by JCA `Signature.verify`.
- **Guardrail Metrics**: 0 regressions in `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider` selection; 0 duplicate provider collisions at equal `order()`.

## Risks & Mitigations
- **Broken ES384/ES512 Test & >127-byte DER Encoding Risk**: `ECDSAAlgorithmTest.java:42` uses a 256-bit key for all algorithms, producing ~70-byte DER sequences even for `ES512` (`signLength = 132`) and never exercising `length > 127` in `ASN1Encoder.java:67-77` or `ASN1Decoder.java:137-164`. *Mitigation*: Initialize curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) and verify via `Signature.verify`.
- **Silent Equal-Order Provider Ambiguity**: `DefaultCryptoProvider`, `WildFlyElytronProvider`, and `FIPS1402Provider` all return `order() = 200`. Removing the multi-provider check in `CryptoIntegration.java:59-61` allows `DefaultCryptoProvider` and `FIPS1402Provider` on the same classpath to silently pick whichever `ServiceLoader` loads first. *Mitigation*: Fail with `IllegalStateException` if the top two providers have equal `order()`.
- **Malformed ASN.1 Input Handling**: `ASN1Decoder.readLength()` returns `-1` on `0x80` (`ASN1Decoder.java:133-135`), causing `readInteger()` (`ASN1Decoder.java:68-69`) to throw unchecked `NegativeArraySizeException` and `readSequence()` (`ASN1Decoder.java:57`) to return an empty list. *Mitigation*: Reject indefinite lengths (`0x80`), non-exact sequence lengths, trailing bytes, and wrong full tag bytes (`0x30` for `SEQUENCE`, `0x02` for `INTEGER`).
- **LSP Violation on Unimplemented SPI Methods**: 14 `CryptoProvider` methods throw `UnsupportedOperationException` (`AuthzClientCryptoProvider.java:75-225`). *Mitigation*: Document and guard `AuthzClient` usage; initialize `CryptoIntegration` in `Configuration.getClientCredentialsProvider()`.

## Key Assumptions & Chief Architect Rulings
- Assuming `AuthzClient` only requires `getBouncyCastleProvider()`, `getKeyStore()`, and `getEcdsaCryptoProvider()` (`concatenatedRSToASN1DER`/`asn1derToConcatenatedRS`) for its supported authentication flows.

# PRD

## Verified Baseline
- **Commit**: `af20d6683a1c2ec9db05012ae26ecbb034dcbdc7` (branch `pr` vs `main` `db2ea55b`).
- **Modified/Added Files (12)**: `authz/client/pom.xml`, `authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java`, `authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java`, `authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider`, `authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java`, `common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java`, `common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java`, `crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java`, `crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java`, `crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java`.

## Functional Requirements
- **FR-1 (Provider Priority Selection)**: `CryptoIntegration.detectProvider(ClassLoader)` (`CryptoIntegration.java:55-73`) MUST sort discovered `CryptoProvider` instances by `CryptoProvider::order` descending and select the highest-order provider (`200` over `100`). It SHOULD throw `IllegalStateException` if `foundProviders.size() > 1` and `foundProviders.get(0).order() == foundProviders.get(1).order()`.
  - *Given* `AuthzClientCryptoProvider` (`order=100`) and `DefaultCryptoProvider` (`order=200`) on the classpath, *When* `CryptoIntegration.init` runs, *Then* `DefaultCryptoProvider` is selected.
- **FR-2 (AuthzClient Crypto Initialization)**: `AuthzClient.create(Configuration)` (`AuthzClient.java:95`) and `Configuration.getClientCredentialsProvider()` (`Configuration.java:78`) MUST call `CryptoIntegration.init(AuthzClient.class.getClassLoader())` before invoking `CryptoIntegration.getProvider()`.
  - *Given* an uninitialized `CryptoIntegration`, *When* `AuthzClient.create(cfg)` or `cfg.getClientCredentialsProvider()` is called, *Then* `CryptoIntegration.getProvider()` returns a non-null `CryptoProvider`.
- **FR-3 (ECDSA DER ↔ Concatenated R||S Conversion)**: `AuthzClientCryptoProvider.getEcdsaCryptoProvider()` (`AuthzClientCryptoProvider.java:100-165`) MUST convert between DER-encoded ASN.1 `SEQUENCE { r INTEGER, s INTEGER }` and fixed-length `R || S` byte arrays for `ES256` (64B), `ES384` (96B), and `ES512` (132B, DER > 127B), without dead allocations (`AuthzClientCryptoProvider.java:114-115` MUST be removed).
  - *Given* JCA `SHA256withECDSA` (`secp256r1`), `SHA384withECDSA` (`secp384r1`), and `SHA512withECDSA` (`secp521r1`) signatures, *When* converted to `R||S` and back to DER, *Then* `Signature.verify(derBytes)` returns `true` and `rsConcat` equals `rsConcat2`.
- **FR-4 (Strict DER Decoding)**: `ASN1Decoder` (`ASN1Decoder.java:49-165`) MUST require exact DER tags (`0x30` for `SEQUENCE`, `0x02` for `INTEGER`), reject indefinite length (`0x80`) with `IOException`, and reject sequences with unconsumed or overflowed bytes.
  - *Given* a DER input with length byte `0x80` or wrong tag, *When* `ASN1Decoder.readSequence()` or `readInteger()` is called, *Then* `IOException` is thrown.

## Non-Functional Requirements
- **Performance**: ECDSA DER ↔ `R||S` round-trip (`ES256`/`ES384`/`ES512`) MUST complete in p99 < 1 ms per operation with zero discarded `ASN1Encoder` allocations.
- **Compatibility**: `authz/client` MUST compile targeting Java 8 (`<maven.compiler.release>8</maven.compiler.release>` in `authz/client/pom.xml:24`).
- **Accessibility / i18n / Cost**: `N/A: Headless Java cryptographic SPI and client library with no UI, localization surface, or cloud infrastructure cost.`

## Invariants & Architecture Compliance
- `CryptoIntegration` singleton initialization remains thread-safe via double-checked locking on `lock` (`CryptoIntegration.java:29-38`).
- `authz/client` introduces zero runtime third-party dependencies (`authz/client/pom.xml:62-71` adds only `test`-scoped `junit` and `hamcrest`).

## Engineering Standards Compliance
- **00 Manifest**: Full-stack/module review; `01 Architecture`, `02 Coding Practices`, and `03 Documentation` apply.
- **01 Architecture §2**: Crypto helpers `ASN1Encoder` and `ASN1Decoder` are package-private inside `org.keycloak.authorization.client.util.crypto` (`ASN1Decoder.java:33`, `ASN1Encoder.java:30`), keeping internal utilities unexported.
- **02 Coding Practices §1.3 (LSP) & §1.4 (ISP)**: *Defect*: `AuthzClientCryptoProvider` throws `UnsupportedOperationException` on 14 of 17 `CryptoProvider` methods (`AuthzClientCryptoProvider.java:75-225`).
- **02 Coding Practices §3 (File-Size Limits)**: All new files are ≤ 250 lines (`AuthzClientCryptoProvider.java`: 226, `ASN1Decoder.java`: 203, `ASN1Encoder.java`: 101, `ECDSAAlgorithmTest.java`: 74; `authz/client/pom.xml`: 93 ≤ 100). Pre-existing modified files `AuthzClient.java` (280 lines) and `FIPS1402Provider.java` (391 lines) exceed 250 lines without a top-of-file justification comment.
- **03 Documentation §5**: Remove placeholder `@author`-only Javadocs or document why `AuthzClientCryptoProvider` leaves 14 SPI methods unsupported.

## Standards & Compliance
- **Security (FIPS 140-2)**: `FIPS1402Provider` (`order = 200`, `FIPS1402Provider.java:114`) takes precedence over `AuthzClientCryptoProvider` (`order = 100`). Equal-order tie detection (FR-1) is required to prevent accidental non-FIPS fallback if `DefaultCryptoProvider` (`order = 200`) is co-loaded.

## Test Plan
- **Unit (`ECDSAAlgorithmTest.java`)**: Parameterize key generation with `ECGenParameterSpec("secp256r1")` for `ES256`, `secp384r1` for `ES384`, and `secp521r1` for `ES512`; assert `signature.verify(asn1Des)` is `true` and `Assert.assertArrayEquals(rsConcat, rsConcat2)`.
- **Unit (Malformed DER & Provider Ordering)**: Add tests in `ECDSAAlgorithmTest` verifying `IOException` on `0x80` indefinite length / invalid tags, and verifying `CryptoIntegration.init` selects `AuthzClientCryptoProvider` (`order = 100`) when standalone and `order = 200` when paired with a higher-order provider.

## Traceability
| Requirement | Verification Test |
| --- | --- |
| FR-1, FR-2 | `ECDSAAlgorithmTest#testCryptoIntegrationProviderOrder` (to add) |
| FR-3 | `ECDSAAlgorithmTest#testES256`, `#testES384`, `#testES512` (`ECDSAAlgorithmTest.java:59-72`, updated with curve-matched keys + `Signature.verify`) |
| FR-4 | `ECDSAAlgorithmTest#testInvalidDerInputs` (to add) |

## Observability & Operability
- `CryptoIntegration.detectProvider` logs the selected provider and any lower-order ignored providers via `logger.debugf` (`CryptoIntegration.java:63-70`). Fix the trailing `", "` in `CryptoIntegration.java:67`.

## Rollout, Flagging & Rollback
- Ships in `keycloak-common`, `keycloak-crypto-*`, and `keycloak-authz-client-tests`. Rollback is a clean `git revert af20d6683a1c2ec9db05012ae26ecbb034dcbdc7`.

## Dependencies & Supply Chain
- Adds `junit:junit` and `org.hamcrest:hamcrest` with `<scope>test</scope>` managed by parent POM (`authz/client/pom.xml:62-71`). Zero new runtime dependencies.

## Unverified Claims
- **External `org.keycloak:keycloak-authz-client` packaging (`authz/client/pom.xml:18-19`, `docs/documentation/release_notes/topics/26_0_0.adoc:15`)**: The POM states this module (`keycloak-authz-client-tests`) is only for the internal testsuite and 3rd parties use `org.keycloak:keycloak-authz-client` (which is not built in this repository). *Verification before merge*: Verify in the external client-libraries build that `AuthzClientCryptoProvider` and `META-INF/services/org.keycloak.common.crypto.CryptoProvider` are included in the published `keycloak-authz-client` jar.
- **Unused `CryptoProvider` methods in `authz-client` (`AuthzClientCryptoProvider.java:54,75-225`)**: Assumes `authz-client` code paths never invoke the 14 `UnsupportedOperationException` methods. *Verification before merge*: Run an integration test of `AuthzClient` with `JWTClientCredentialsProvider` (`RS256` and `ES256`/`ES384`/`ES512`) using only `AuthzClientCryptoProvider`.

# Executive Summary
This change adds `CryptoProvider.order()` (`CryptoProvider.java:44`, `CryptoIntegration.java:57`) and a JCA-based `AuthzClientCryptoProvider` (`order = 100`) with custom ASN.1 DER encoding/decoding (`ASN1Encoder.java`, `ASN1Decoder.java`) so `AuthzClient` can initialize `CryptoIntegration` (`AuthzClient.java:95`) without BouncyCastle. **It must not ship as is.** Before merging: (1) fix `ECDSAAlgorithmTest.java:42-56` to generate curve-matched keys (`secp256r1`, `secp384r1`, `secp521r1`) so >127-byte DER sequences are actually tested and verified via `Signature.verify`; (2) remove dead `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:114-115`; (3) reject indefinite lengths (`0x80`) and invalid tags in `ASN1Decoder.java:50-71,133-135` with `IOException`; and (4) fail fast in `CryptoIntegration.java:56-71` if multiple providers share the highest `order()`.
