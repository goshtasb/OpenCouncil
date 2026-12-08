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

1. **FR-2 has no test, and the traceability row is wrong.**
   - The Traceability table maps "FR-2, FR-3" to `ECDSAAlgorithmTest#testES256/384/512`. But `ECDSAAlgorithmTest.java:46-56` builds `new AuthzClientCryptoProvider()` directly and never calls `AuthzClient.create` or `CryptoIntegration`.
   - No test in this module calls `AuthzClient` at all (grep of `authz/client/src/test` for `AuthzClient` returned nothing).
   - Without a test, the draft's main use case (a standalone `AuthzClient` that picks `AuthzClientCryptoProvider` and signs an ES256 client JWT) is backed only by the "Pre-merge check" under Unverified Claims. That is a claim, not a test (02 Coding Practices §6, integration tests cover the shell).
   - **Change required:** add an FR-2 test in `authz/client/src/test`, which has no order-200 provider on its test classpath (`authz/client/pom.xml:28-71`). The test should:
     - call `AuthzClient.create(cfg)`;
     - assert `CryptoIntegration.getProvider()` is an `AuthzClientCryptoProvider`;
     - build a `JWTClientCredentialsProvider` from a JKS or PKCS12 EC test keystore and produce a signed ES256 JWT. This exercises `KeystoreUtil.java:92` and `ECDSAAlgorithm.java:46`.
   
   Then move the second Unverified Claim into this test and re-point FR-2's traceability row at it.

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

**Notes (not objections):**
- `CryptoIntegration.java:70` passes a built string as a format string to `debugf`. Use `debugf("Ignored crypto providers: %s", ...)`, which the draft already plans.
- The tie-throw in FR-1 does not break any existing setup. Before this change, any classpath with more than one provider already threw (old `CryptoIntegration.java:59-61`), so no configuration that used to work now fails.

**Not checked:**
- I did not run `mvn` (compile, tests, or checkstyle) in this read-only worktree, so the existing `ECDSAAlgorithmTest` has not been run here. The `--release 8` default-method compile is reasoned, not run.
- I did not check the JDK default EC curve that the current test's `KeyPairGenerator.getInstance("EC")` uses.
- I did not check testsuite runtime classpaths beyond what the draft cites.
- I did not check `distribution/api-docs-dist` packaging, or the external `org.keycloak:keycloak-authz-client` build. The external build cannot be verified from this repository.