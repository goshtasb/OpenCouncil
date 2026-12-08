You are grading one code review of a pull request against the list of known issues in that pull request.
You are not reviewing the code yourself. Judge only from the review text and the known issues below.

For each known issue, decide whether the review identifies the SAME underlying issue.
- Accept a semantic match: different wording is fine if it is the same problem in the same code.
- The review must raise it as a problem, a risk or a needed fix. A passage that only describes the code, or says that part is fine, does not count.
- A general remark that would fit many problems (for example "add more error handling") does not count unless it points at this specific problem.
- List every section id where the review raises it, not only the first.

Also count how many distinct problems the review raises in total, counting each problem once however many sections repeat it.

Known issues:
g1: Returns wrong provider (default keystore instead of BouncyCastle)
g2: Dead code exists where ASN1Encoder instances are created and written to, but their results are immediately discarded. The actual encoding is performed by new ASN1Encoder instances created in the subsequent return statement, rendering the earlier operations useless.
g3: When length starts at -1 from indefinite-length encoding, the arithmetic 'length = length - bytes.length' will behave unexpectedly, potentially leading to incorrect processing of encoded data.
g4: Abstract order() method on CryptoProvider may break backward compatibility with existing implementations

The review, in labelled sections:
=== S1 (Lead PM first draft (plan-v1.md)) ===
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

=== S2 (Chief Architect questions-01) ===
The default for `order()` depends on whether `CryptoProvider` is a public SPI. I will check the interface, its implementers, and how it is published before ruling.ANSWER 1: Yes — `org.keycloak.common.crypto.CryptoProvider` is a binary-compatible public SPI (`public` interface loaded by `ServiceLoader` in `CryptoIntegration.detectProvider`); `order()` MUST be a Java 8 default method `default int order() { return 200; }`, and `detectProvider` MUST throw `IllegalStateException` when the two highest `order()` values are equal. Check: a stub that implements `CryptoProvider` and does not declare `order()` compiles at `--release 8` and `stub.order()` returns 200; two providers at 200 throw; any provider at 200 is selected over `AuthzClientCryptoProvider` at 100. — A default method keeps already-compiled implementers substitutable (SemVer; 02 Coding Practices §1.2 Open/Closed and §1.3 Liskov). Default 200 with a hard equal-order failure keeps an unclassified provider in the full-provider tier and keeps the order-100 client provider subordinate, so selection stays fail-closed and deterministic.

=== S3 (Chief Engineer round-01, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 6

=== S4 (Chief Engineer round-01, objection) ===
1. **The draft says the diff adds a `Configuration` init call. It does not.** The draft's "In Scope (implied by diff)" section and FR-2 both say `Configuration.getClientCredentialsProvider()` calls `CryptoIntegration.init` at `Configuration.java:78`. The diff never touches `Configuration.java`.
   - What the file actually has at lines 77-81 is a lazy `ClientCredentialsProviderUtils.bootstrapClientAuthenticator(this)` and nothing else.
   - The call is also not needed on the `AuthzClient` path. The constructor is private (`AuthzClient.java:236`). Both `create()` (`AuthzClient.java:60`) and `create(InputStream)` (`AuthzClient.java:72`) hand off to `create(Configuration)`. That method calls `init` at `AuthzClient.java:95`, before the constructor calls `getClientCredentialsProvider()` at `AuthzClient.java:250`.
   - **Fix:** take the `Configuration.java:78` part out of FR-2 and "In Scope". If the Lead wants a caller who uses `Configuration` without `AuthzClient` to be covered, list it as new scope, not as something the diff shows.

=== S5 (Chief Engineer round-01, objection) ===
2. **Adding `order()` without a default breaks any third-party `CryptoProvider`.** `int order();` is a new abstract method on a public interface that `ServiceLoader` loads (`CryptoProvider.java:44`).
   - Every implementation in this repo was updated. I found five `CryptoProvider` implementations. `Fips1402StrictCryptoProvider` gets the method from `FIPS1402Provider` (`Fips1402StrictCryptoProvider.java:12`).
   - An implementation compiled outside this repo against the old interface will throw `AbstractMethodError` inside the sort comparator (`CryptoIntegration.java:57`). That happens even when it is the only provider on the classpath. Before this change, a single provider always loaded.
   - This is an unversioned contract change, which the Clean Blast Radius standard forbids. The draft does not mention it.
   - **Fix:** make it `default int order() { return 0; }`, or another value the Architect rules on. Add a test where a provider that does not override `order()` still gets picked when it is alone.
   - **QUESTION FOR ARCHITECT:** Is `org.keycloak.common.crypto.CryptoProvider` a public SPI with a compatibility promise to third-party implementers? Which default `order()` should a provider that does not override it get, given that `AuthzClientCryptoProvider` is 100 and the full providers are 200?

=== S6 (Chief Engineer round-01, objection) ===
3. **Two providers with the same order are now picked silently.** I agree with the draft's risk here, and I am promoting it to a blocking requirement.
   - Before, more than one provider on the classpath threw `IllegalStateException`. This repo has nothing named "Multiple crypto providers" outside the line the diff removes, so no test pinned that behaviour.
   - Now `DefaultCryptoProvider`, `WildFlyElytronProvider` and `FIPS1402Provider` all return 200 (`DefaultCryptoProvider.java:83`, `WildFlyElytronProvider.java:76`, `FIPS1402Provider.java:114`). `Comparator.sorted` is stable, so `ServiceLoader`/classpath order decides the winner. The only trace is a debug log (`CryptoIntegration.java:63-70`).
   - So if the FIPS and non-FIPS providers end up on the same classpath, the non-FIPS one can win silently.
   - **Fix:** keep FR-1's tie check, but write it as MUST, not SHOULD. Add a unit test in `common` with two stub providers of equal order. Expect the exception.

=== S7 (Chief Engineer round-01, objection) ===
4. **The new test does not show that the conversion produces a valid signature, and it never tests long-form DER lengths.** `ECDSAAlgorithmTest.java:42` makes one default `"EC"` key pair and uses it for ES256, ES384 and ES512. The only assertion is a self-round-trip, `assertArrayEquals(rsConcat, rsConcat2)` at line 56.
   - Nothing calls `Signature.verify`, so an encoder bug that is symmetric would still pass.
   - I expect the default key size to be 256 bits, which would give DER sequences of about 70-72 bytes. If so, the long-form length branches (`ASN1Encoder.java:67-77`, `ASN1Decoder.java:137-164`) never run. A P-521 signature (about 136-139 bytes) is what reaches them. I did not run the test, so this is from reading the code.
   - **Fix:** keep FR-3 and the test plan as the draft wrote them: keys on the matching curve (secp256r1, secp384r1, secp521r1), `verify(asn1Des)` must return true, and `verify` must also pass on the original JCA DER after the round trip.

=== S8 (Chief Engineer round-01, objection) ===
5. **The performance requirement cannot be tested as written.** "p99 < 1 ms per operation with zero discarded `ASN1Encoder` allocations" names no harness, no machine and no measurement method. The diff makes no performance claim, so this is also scope the draft invented.
   - **Fix:** drop it, or name the measurement (for example a JMH benchmark, which would be a new dependency that needs approval). For the dead allocations at `AuthzClientCryptoProvider.java:114-115`, the right check is code review or a static-analysis finding, not an allocation NFR.

=== S9 (Chief Engineer round-01, objection) ===
6. **Nothing in this repo shows the change reaches the jar outside users get.** The module's own description says it is "NOT supposed to be used by the 3rd party applications… please use `org.keycloak:keycloak-authz-client`" (`authz/client/pom.xml:18-19`). In this checkout, the only references I found to the module are as `keycloak-authz-client-tests`: root `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682` and `distribution/api-docs-dist/pom.xml:48`.
   - So the user journey the draft describes, a standalone consumer of the published jar, cannot be verified from this repo.
   - **Fix:** the PRD must say the verified benefit only covers this module's consumers (testsuite and api-docs). Or the Architect must name where the published artifact is built. A pre-merge note to "verify in external build" does not close this.

**Draft facts I confirmed:**

=== S10 (Chief Engineer round-01, notes) ===
**Notes (not objections):**
- FR-4, strict DER decoding, goes beyond the diff. It is still worth a follow-up:
  - If an inner INTEGER has length `0x80`, `readInteger` throws an unchecked `NegativeArraySizeException` (`ASN1Decoder.java:68-69`).
  - `integerToBytes` silently cuts off an oversized integer (`AuthzClientCryptoProvider.java:153-156`).
  - Today the only input comes from local JCA `sign()`, so this is low risk.
- The ignored-providers log line leaves a trailing `", "` (`CryptoIntegration.java:67`) and passes a pre-built string to `debugf`.
- `AuthzClient.java` and `FIPS1402Provider.java` were already over 250 lines before this change. That does not block this PR.

=== S11 (Chief Engineer round-02, text before the objections) ===
VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 2

I checked these draft claims against the checkout and they hold:
- **Module name and Java level:** the module is `keycloak-authz-client-tests` (`authz/client/pom.xml:14`), and both modules compile at Java 8 (`authz/client/pom.xml:24`, `common/pom.xml:37`).
- **`AuthzClient` entry points:** both factory methods delegate to `create(Configuration)` (`AuthzClient.java:63,82`). It calls `init` at `:95`, before the constructor at `:236` reads `getClientCredentialsProvider()` at `:250`.
- **ES512 signature length** is 132 (`ECDSAAlgorithm.java:29`).
- **Provider registrations:** each of the three crypto modules registers exactly one provider in its `META-INF/services` file.
- **Crypto calls on the JWT client path:** signing does not call `getSignature`. It uses plain JCA `Signature.getInstance` (`AsymmetricSignatureSignerContext.java`, `sign()`). The client JWT path reaches the provider only through:
  - `KeystoreUtil.java:92` (`getKeyStore`), via `JWTClientCredentialsProvider.java:141`
  - `ECDSAAlgorithm.java:46,50` (the ECDSA conversions)
  
  `KeyUtils.createKeyId` (`KeyUtils.java:76-78`) uses plain `MessageDigest`. So that path never reaches the methods that throw `UnsupportedOperationException`. This comes from tracing the code; no test pins it, which is Objection 1.
- **Nothing to collide with in `common` tests:** no test under `common/src/test` uses `CryptoIntegration`, and there is no `common/src/test/resources/META-INF/services`. The FR-1 stub test will not collide with existing tests, and `detectProvider` takes a `ClassLoader`, so a custom test classloader can load the stubs.

=== S12 (Chief Engineer round-02, objection) ===
1. **FR-2 has no test, and the traceability row is wrong.**
   - The Traceability table maps "FR-2, FR-3" to `ECDSAAlgorithmTest#testES256/384/512`. But `ECDSAAlgorithmTest.java:46-56` builds `new AuthzClientCryptoProvider()` directly and never calls `AuthzClient.create` or `CryptoIntegration`.
   - No test in this module calls `AuthzClient` at all (grep of `authz/client/src/test` for `AuthzClient` returned nothing).
   - Without a test, the draft's main use case (a standalone `AuthzClient` that picks `AuthzClientCryptoProvider` and signs an ES256 client JWT) is backed only by the "Pre-merge check" under Unverified Claims. That is a claim, not a test (02 Coding Practices §6, integration tests cover the shell).
   - **Change required:** add an FR-2 test in `authz/client/src/test`, which has no order-200 provider on its test classpath (`authz/client/pom.xml:28-71`). The test should:
     - call `AuthzClient.create(cfg)`;
     - assert `CryptoIntegration.getProvider()` is an `AuthzClientCryptoProvider`;
     - build a `JWTClientCredentialsProvider` from a JKS or PKCS12 EC test keystore and produce a signed ES256 JWT. This exercises `KeystoreUtil.java:92` and `ECDSAAlgorithm.java:46`.
   
   Then move the second Unverified Claim into this test and re-point FR-2's traceability row at it.

=== S13 (Chief Engineer round-02, objection) ===
2. **The FR-4 test as written cannot fail before the fix, so it does not prove the fix (Fixed Means Tested).**
   - FR-4 says: given DER with length `0x80`, `asn1derToConcatenatedRS` throws `IOException`. That already happens with the current code, because:
     - In `readSequence` (`ASN1Decoder.java:55-62`), a `-1` length skips the `while (length > 0)` loop. It returns an empty list, so `AuthzClientCryptoProvider.java:129-131` already throws `IOException`.
     - In `readNext` (`ASN1Decoder.java:79-80`), the bytes already consumed are added back (`length = -1 + count`, where `count ≥ 2`), so the result is never negative. The slice handed to `readInteger` is truncated and fails with `EOFException`, which is an `IOException`.
   - So the `NegativeArraySizeException` at `ASN1Decoder.java:72,170` cannot be reached through `asn1derToConcatenatedRS`. It is reached only by calling `ASN1Decoder.create(new byte[]{0x02,(byte)0x80}).readInteger()` directly.
   - `ASN1Decoder` is package-private (`ASN1Decoder.java:33`), and `ECDSAAlgorithmTest` sits in the `...client.test` package, so the test the draft plans cannot reach it.
   - **Change required:**
     - Add `ASN1DecoderTest` in `org.keycloak.authorization.client.util.crypto` (test sources). It asserts `IOException` from `readInteger()` on `{0x02, 0x80}`, and must be shown to fail with `NegativeArraySizeException` before the `readLength` fix.
     - Keep the public-path case only as a regression check, and stop describing it as reproducing the defect.
     - Fix the traceability row, which currently says `ECDSAAlgorithmTest#testInvalidDerLength`.

=== S14 (Chief Engineer round-02, notes) ===
**Notes (not objections):**
- `CryptoIntegration.java:70` passes a built string as a format string to `debugf`. Use `debugf("Ignored crypto providers: %s", ...)`, which the draft already plans.
- The tie-throw in FR-1 does not break any existing setup. Before this change, any classpath with more than one provider already threw (old `CryptoIntegration.java:59-61`), so no configuration that used to work now fails.

=== S15 (Chief Architect tiebreak-01) ===
The tie-break turns on whether the draft's claims match the diff. I am checking the files the objections cite before ruling.RULING 1: STANDS — The changed-file list and the diff contain no Configuration.java edit, while FR-2 and In Scope state that Configuration.getClientCredentialsProvider() calls CryptoIntegration.init at Configuration.java:78. Evidence Over Rhetoric and ISO/IEC/IEEE 29148 traceability: remove that call from FR-2 and In Scope, and record any Configuration-only caller as new scope.
RULING 2: STANDS — org.keycloak.common.crypto.CryptoProvider is a public ServiceLoader SPI, so a new abstract order() yields AbstractMethodError in already-compiled implementers (R1; SemVer; 02 Coding Practices §1.2 Open/Closed and §1.3 Liskov). Per R1, order() MUST be `default int order() { return 200; }`; a --release 8 stub that leaves it undeclared MUST return 200 and load when alone, and any order-200 provider MUST be selected over AuthzClientCryptoProvider at 100.
RULING 3: STANDS — DefaultCryptoProvider, WildFlyElytronProvider and FIPS1402Provider all return 200, and a stable sort then follows ServiceLoader order, so equal order selects a provider with no failure (Outcome-Wrapped Guards, fail closed; R1). FR-1 MUST throw IllegalStateException when the two highest order() values are equal, asserted by a unit test in common that loads two equal-order stubs.
RULING 4: STANDS — ECDSAAlgorithmTest generates one default EC key pair and asserts only round-trip byte equality, so a symmetric conversion bug passes and the curves secp256r1, secp384r1 and secp521r1 are never fixed (02 Coding Practices §6; ISO/IEC/IEEE 29148). FR-3 stays binding: those three curves, Signature.verify true on the original JCA DER and on the round-tripped DER, and rsConcat equal to rsConcat2.
RULING 5: STANDS — The diff states no latency budget, and a p99 under 1 ms names no harness, machine or method, so that MUST is invented scope and not checkable (Proportionality; Rulings Must Be Checkable). Remove the performance NFR; delete the discarded ASN1Encoder results at AuthzClientCryptoProvider.java:114-115 as a review defect.
RULING 6: STANDS — The module built here is keycloak-authz-client-tests, and no in-repo test shows AuthzClientCryptoProvider inside the published org.keycloak:keycloak-authz-client jar. Evidence Over Rhetoric: an external-build note does not close the gap, so the PRD's verified benefit covers only this module's in-repo consumers.
SUMMARY: Ship only after the PRD matches the diff, order() defaults to 200 with a hard equal-order failure, ECDSA tests verify curve-matched signatures, the latency NFR is removed, and success is claimed only for artifacts this repository builds.

=== S16 (Lead PM final draft (plan-v2.md)) ===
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

=== S17 (council review summary, finding credited to Chief Engineer) ===
1. **The draft says the diff adds a `Configuration` init call. It does not.** (`Configuration.java:78`)  
   The draft's "In Scope (implied by diff)" section and FR-2 both say `Configuration.getClientCredentialsProvider()` calls `CryptoIntegration.init` at `Configuration.java:78`. The diff never touches `Configuration.java`.
   _Chief Engineer, round 1_

=== S18 (council review summary, finding credited to Chief Engineer) ===
2. **Adding `order()` without a default breaks any third-party `CryptoProvider`.** (`CryptoProvider.java:44`)  
   `int order();` is a new abstract method on a public interface that `ServiceLoader` loads (`CryptoProvider.java:44`).
   _Chief Engineer, round 1_

=== S19 (council review summary, finding credited to Chief Engineer) ===
3. **The new test does not show that the conversion produces a valid signature, and it never tests long-form DER lengths.** (`ECDSAAlgorithmTest.java:42`)  
   `ECDSAAlgorithmTest.java:42` makes one default `"EC"` key pair and uses it for ES256, ES384 and ES512. The only assertion is a self-round-trip, `assertArrayEquals(rsConcat, rsConcat2)` at line 56.
   _Chief Engineer, round 1_

=== S20 (council review summary, finding credited to Chief Engineer) ===
4. **Nothing in this repo shows the change reaches the jar outside users get.** (`authz/client/pom.xml:18-19`)  
   The module's own description says it is "NOT supposed to be used by the 3rd party applications… please use `org.keycloak:keycloak-authz-client`" (`authz/client/pom.xml:18-19`). In this checkout, the only references I found to the module are as `keycloak-authz-client-tests`: root `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682` and `distribution/api-docs-dist/pom.xml:48`.
   _Chief Engineer, round 1_

=== S21 (council review summary, finding credited to Chief Engineer) ===
5. **FR-2 has no test, and the traceability row is wrong.** (`ECDSAAlgorithmTest.java:46-56`)  
   The Traceability table maps "FR-2, FR-3" to `ECDSAAlgorithmTest#testES256/384/512`. But `ECDSAAlgorithmTest.java:46-56` builds `new AuthzClientCryptoProvider()` directly and never calls `AuthzClient.create` or `CryptoIntegration`.
   _Chief Engineer, round 2_


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
