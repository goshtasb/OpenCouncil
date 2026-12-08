QUESTION FOR ARCHITECT: Should equal-order collisions in `CryptoIntegration::detectProvider` throw an `IllegalStateException` to preserve FIPS/non-FIPS mutual exclusivity, and does implementing a partial `CryptoProvider` that throws `UnsupportedOperationException` violate S-02 §1.3 (Liskov Substitution Principle)?

# Product Brief

## Problem Statement & Impact
Standalone clients utilizing `AuthzClient` depend on `keycloak-core`, which delegates ECDSA signature encoding (`ASN1DER <-> concatenated RS`) and keystore initialization to `CryptoIntegration.getProvider()`. In environments without full BouncyCastle dependencies (e.g. `keycloak-crypto-default`), `CryptoIntegration.init()` fails with `IllegalStateException("Not able to load any cryptoProvider")`. Conversely, adding a client-specific provider causes classpath collisions when running inside the Keycloak testsuite or server, where `CryptoIntegration` historically threw `IllegalStateException` on multiple providers.

## Solution & Scope
- **In Scope**:
  - Add priority ordering (`order()`) to `CryptoProvider` to enable graceful fallback between server and lightweight client providers.
  - Provide a lightweight, zero-dependency ASN.1 DER parser (`ASN1Encoder`, `ASN1Decoder`) and client crypto provider (`AuthzClientCryptoProvider`, order `100`) for `AuthzClient`.
  - Automatically initialize `CryptoIntegration` in `AuthzClient.create(Configuration)`.
- **Explicitly Out of Scope**:
  - Replacing BouncyCastle in Keycloak Server or Admin CLI.
  - Adding FIPS-140-2 compliance to `AuthzClientCryptoProvider`.
  - Expanding `AuthzClient` beyond existing HTTP and token authentication flows.

## User Journeys & Jobs-to-be-Done
- **Standalone Java Client**: When an external application imports `keycloak-authz-client` without BouncyCastle, it must instantiate `AuthzClient` and verify ECDSA-signed tokens without `ClassNotFoundException` or missing-provider `IllegalStateException`.
- **Server/Testsuite Coexistence**: When `authz-client` is on the classpath of the Keycloak server or testsuite alongside `DefaultCryptoProvider`, the runtime must deterministically prioritize the full server provider without crashing.

## Success Metrics
- **North Star Metric**: 100% successful `AuthzClient` instantiation and ECDSA token validation on standard JRE runtimes lacking BouncyCastle JARs.
- **Guardrail Metrics**: Zero FIPS-mode regressions; zero non-deterministic provider selection when multiple full crypto providers are present.

## Risks & Mitigations
- **Security / Compliance Risk**: `CryptoIntegration.java#L57` silently selects the first provider when multiple providers share the highest order (e.g., `DefaultCryptoProvider` and `FIPS1402Provider` both return 200). Mitigation: Require strict tie-detection throwing `IllegalStateException` if multiple providers share the highest `order()`.
- **Runtime Crash Risk**: `AuthzClientCryptoProvider` implements `CryptoProvider` but throws `UnsupportedOperationException` on 16 methods (`AuthzClientCryptoProvider.java#L76-L224`). Mitigation: Isolate ECDSA DER conversions to dedicated utility interfaces rather than stubbing `CryptoProvider`.

## Key Assumptions & Chief Architect Rulings
- **Assumption**: `AuthzClient` requires only ECDSA DER conversions and default KeyStore operations for standard UMA client operations.
- **Architect Ruling (Binding)**: Equal-order collisions at the highest priority level MUST throw `IllegalStateException`. Partial SPI implementations violating Liskov Substitution Principle MUST NOT ship to production.

# PRD

## Verified Baseline
- **Repository Commit**: `0702f9d114a315ee8212bfbe4eb5cba2df663fb1` (HEAD, pr) against `837a9254426723900386dc2045c6ac7f56159455` (main).
- **Files Touched**: 12 files across `authz/client`, `common`, `crypto/default`, `crypto/elytron`, and `crypto/fips1402`.
- **Dependencies**: Added `junit:junit:test` and `org.hamcrest:hamcrest:test` to `authz/client/pom.xml#L62-L71`.

## Functional Requirements
- **FR-01 (Provider Ordering)**: `CryptoProvider.order()` MUST return an integer defining provider precedence. High values MUST supersede lower values.
  - *Given* multiple `CryptoProvider` implementations on the classpath with distinct `order()` values (e.g., 200 vs 100), *When* `CryptoIntegration.init()` executes, *Then* the provider with the highest `order()` MUST be configured.
- **FR-02 (Tie-Breaking Collision Detection)**:
  - *Given* two or more `CryptoProvider` implementations on the classpath with identical maximum `order()` (e.g., `DefaultCryptoProvider` [200] and `FIPS1402Provider` [200]), *When* `CryptoIntegration.init()` executes, *Then* it MUST throw `IllegalStateException` indicating conflicting providers.
- **FR-03 (ECDSA ASN.1 DER Conversion)**:
  - *Given* an IEEE P1363 concatenated RS signature of length 64, 96, or 132, *When* `concatenatedRSToASN1DER` is called, *Then* it MUST output a valid ASN.1 DER SEQUENCE of two positive INTEGERs.
  - *Given* a DER-encoded ECDSA signature, *When* `asn1derToConcatenatedRS` is called, *Then* it MUST output exact fixed-length concatenated RS bytes without dropping non-zero data.
- **FR-04 (AuthzClient Auto-Initialization)**: `AuthzClient.create(Configuration)` MUST initialize `CryptoIntegration` using the contextual class loader if uninitialized.

## Non-Functional Requirements
- **Performance**: Zero-dependency DER encoding/decoding MUST execute in < 5 µs per signature on standard hardware with zero intermediate buffer leaks.
- **Security**: ASN.1 decoder MUST reject indefinite-length encodings (X.690 §10.1) and integers with negative signum or oversized values.
- **Reliability**: Classpath resolution MUST be 100% deterministic regardless of JAR load order.
- **Accessibility & i18n**: N/A: Backend/client cryptographic library with no user interface.
- **Cost**: N/A: No infrastructure footprint.

## Invariants & Architecture Compliance
- **FIPS Mutual Exclusivity**: FIPS and non-FIPS providers MUST NOT silently co-exist or resolve non-deterministically.
- **Vertical Slice / Public API (S-01 §2)**: Client-only crypto provider must reside in the client boundary without breaking global common crypto contracts.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §2.2**: Cross-domain SPI integration must respect module boundaries.
- **02 Coding Practices §1.3 (LSP)**: `AuthzClientCryptoProvider` violates LSP by throwing `UnsupportedOperationException` for 16 interface methods.
- **02 Coding Practices §3 (File Limits)**: Compliant. All new files (`ASN1Decoder.java` 203 lines, `ASN1Encoder.java` 101 lines, `AuthzClientCryptoProvider.java` 226 lines, `ECDSAAlgorithmTest.java` 74 lines) remain under 250 lines.
- **03 Documentation §1**: Compliant.

## Standards & Compliance
- **Security**: Must adhere to RFC 7515 (JWS ECDSA), ITU-T X.690 (DER), and FIPS 140-2 separation.
- **Rollback**: Clean revert of commit `0702f9d114a315ee8212bfbe4eb5cba2df663fb1` with zero database or schema impact.

## Test Plan
- **Unit Testing**:
  - Verify ASN.1 DER round-trip for ES256, ES384, and ES512 with distinct key sizes (secp256r1, secp384r1, secp521r1).
  - Malformed DER inputs: negative integer, oversized integer, indefinite length, truncated sequence.
- **Integration / Concurrency**:
  - Test `CryptoIntegration.detectProvider()` with dual order-200 providers (must throw `IllegalStateException`).
  - Test provider precedence: order 200 overrides order 100 with debug logging.

## Traceability
| Requirement | Test Name |
|---|---|
| FR-01 | `CryptoIntegrationTest#testProviderOrderPrecedence` |
| FR-02 | `CryptoIntegrationTest#testEqualOrderThrowsException` |
| FR-03 | `ECDSAAlgorithmTest#testES256`, `ECDSAAlgorithmTest#testES384`, `ECDSAAlgorithmTest#testES512` |
| FR-04 | `AuthzClientTest#testAutoCryptoInit` |

## Observability & Operability
- `CryptoIntegration.java#L69`: Fix format string logging bug: replace `logger.debugf(builder.toString())` with `logger.debugf("Ignored crypto providers: %s", builder.toString())`.
- Log provider selection at `INFO` when falling back or ignoring secondary providers.

## Rollout, Flagging & Rollback
- Shipped within `keycloak-authz-client` and `keycloak-common` JARs. Rollback consists of reverting the commit prior to release tagging.

## Dependencies & Supply Chain
- `junit:junit:4.13.2` and `org.hamcrest:hamcrest:2.2` added in test scope in `authz/client/pom.xml#L63-L71`. No production dependency changes.

## Unverified Claims
- **Claim 1**: `authz/client/pom.xml#L18-L19` states this module is only for the testsuite and not for 3rd party applications, yet production SPI providers are placed here. *Verification Check*: Confirm deployment status in root release pom.
- **Claim 2**: `AuthzClientCryptoProvider.java#L54` claims to be a functional crypto provider for `AuthzClient`, but 16 methods throw `UnsupportedOperationException`. *Verification Check*: Run integration tests for `AuthzClient` with signed JWTs and client certificates to verify if unsupported methods are invoked.
- **Claim 3**: `CryptoIntegration.java#L56-L70` claims multi-provider ordering is safe, but ignores equal-order collisions. *Verification Check*: Automated unit test with two mocked order-200 providers.

# Executive Summary

### Why This Feature & Why Now
`AuthzClient` previously required BouncyCastle on the classpath to execute basic ECDSA signature and keystore operations. This change introduces `CryptoProvider.order()` to prioritize full crypto implementations when present, while supplying a standalone, zero-dependency `AuthzClientCryptoProvider` with bespoke ASN.1 DER encoding for lightweight client deployments.

### Chief Engineer Objections (Codebase Citations)
1. **Silent Non-Deterministic FIPS Selection (`common/.../CryptoIntegration.java#L56-L72`)**:
   `DefaultCryptoProvider.java#L83`, `WildFlyElytronProvider.java#L76`, and `FIPS1402Provider.java#L114` all declare `order() = 200`. When both Default and FIPS providers exist on the classpath, `detectProvider` sorts them stably, picking whichever `ServiceLoader` returns first and silently ignoring the other with only a debug log (`CryptoIntegration.java#L69`). Equal-order ties MUST throw an `IllegalStateException`.
2. **Format String Logging Bug (`common/.../CryptoIntegration.java#L69`)**:
   `logger.debugf(builder.toString())` passes unescaped user string into format parameter without arguments, causing crashes if `%` is encountered.
3. **Severe LSP Violation (`authz/.../AuthzClientCryptoProvider.java#L75-L225`)**:
   `AuthzClientCryptoProvider` stubs 16 methods with `UnsupportedOperationException`, including key factories, certificates, and signature verifiers. If client cert or JWT client authentication is invoked, `AuthzClient` crashes at runtime.
4. **Contract Violation (`authz/.../AuthzClientCryptoProvider.java#L61-L67`)**:
   `getBouncyCastleProvider()` returns the Sun/SunJSSE provider from `KeyStore.getDefaultType()`, violating the documented contract to return a BouncyCastle provider.
5. **Dead Code (`authz/.../AuthzClientCryptoProvider.java#L114-L115`)**:
   Two instances of `ASN1Encoder.create().write(...)` are created and discarded without effect.
6. **Flawed Test Coverage (`authz/.../ECDSAAlgorithmTest.java#L41-L43, L62-L72`)**:
   `keyPair` uses a default 256-bit curve for `ES384` and `ES512` tests. This only verifies zero-padding behavior, leaving actual 384-bit and 521-bit curve signatures unverified.

### Chief Architect Binding Ruling
**REJECT / DO NOT SHIP AS IS**. The change introduces an unacceptable security regression by dismantling fail-fast protection against conflicting crypto providers (silently masking non-FIPS/FIPS coexistence), violates the Liskov Substitution Principle (S-02 §1.3), contains dead code, and includes an invalid test suite. The author MUST resolve equal-priority tie exceptions and provide legitimate cryptographic test coverage before resubmission.