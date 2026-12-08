VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 9

1. **The draft cites a "Chief Architect Ruling (Binding)" that has not been made.** Brief §"Key Assumptions & Chief Architect Rulings" and Executive Summary §"Chief Architect Binding Ruling" both present a "MUST NOT SHIP" ruling. This is Round 1, and no Architect ruling exists in this session. If it stays labelled binding, every seat is bound by the Lead's own conclusions. **Change:** relabel both sections "Lead recommendation (pending Architect ruling)".

2. **The problem statement describes the wrong problem.** All of the following is verified:
   - The module is for the testsuite only. `authz/client/pom.xml:14,18-19` names the artifact `keycloak-authz-client-tests` and says "It is NOT supposed to be used by the 3rd party applications." The draft's job of "lightweight Java client applications" in pure-JDK runtimes is not what the pom says.
   - The authz client does not verify ECDSA tokens. `TokenCallable.java:69,95` only decodes `new JWSInput(...).getContent()`, with no signature check. The crypto path it actually reaches is signing a client assertion:
     - `Configuration.java:79` → `JWTClientCredentialsProvider.java:87` (`ECDSASignatureSignerContext`) → `ECDSASignatureSignerContext.java:33` → `asn1derToConcatenatedRS`.
     - Keystore loading: `KeystoreUtil.java:92` → `getKeyStore`, which is implemented at `AuthzClientCryptoProvider.java:197-199`.
   - `concatenatedRSToASN1DER` is only reached from `ECDSASignatureVerifierContext.java:30`. I found no use of the verifier in `authz/client/src/main`.
   - Before this change, `AuthzClient.create` never called `init`. The failure was therefore "Please init first" (`CryptoIntegration.java:46-49`), not the no-provider exception at :61.

   **Change:** restate the problem as "signed-JWT client authentication from the authz-client test artifact fails because no CryptoProvider is initialized or available." Replace the "100% success rate" north star with a test: `AuthzClient.create` with an EC keystore and `JWTClientCredentialsProvider` produces a `client_assertion` whose signature verifies with JDK `Signature`.

3. **FR-4 and the Security NFR point at the wrong function, and part of FR-4 already holds.**
   - `asn1derToConcatenatedRS` only parses output from the JDK's own `Signature.sign()`. Its input is not attacker-controlled.
   - Indefinite length is already rejected: `ASN1Decoder.java:134-136` returns -1, the loop at :57 is skipped, and the size check at `AuthzClientCryptoProvider.java:128-130` throws.
   - The function that takes untrusted input is `concatenatedRSToASN1DER`. It has no length check: `System.arraycopy` at `AuthzClientCryptoProvider.java:108-109` throws an unchecked `ArrayIndexOutOfBoundsException` when `signature.length < signLength`.

   **Change:** rewrite FR-4 as: "`concatenatedRSToASN1DER` throws `IOException` when `signature.length != signLength`; `asn1derToConcatenatedRS` rejects trailing bytes." Test both with malformed fixtures.

4. **The performance NFR cannot be tested as written.** "MUST NOT exceed 10 microseconds" names no harness, hardware or percentile. The module has no benchmark setup (`authz/client/pom.xml` adds only junit and hamcrest), and the diff makes no performance claim. **Change:** drop the NFR, or name a JMH harness and a percentile. Without one of those it is not acceptable.

5. **The test plan misses the real gap: the test only checks itself.**
   - `ECDSAAlgorithmTest.java:53-56` only checks that `decode(encode(decode(x)))` equals `decode(x)`. A mistake that is symmetric between encoder and decoder would pass.
   - Because `KeyPairGenerator.getInstance("EC")` (:42) gives the JDK default curve, ES384 and ES512 never use P-521-sized integers. Those integers are needed to push the SEQUENCE length past 127. That means the long-form length code is never run: `ASN1Encoder.java:67-80` and `ASN1Decoder.java:139-162`.

   **Change:**
   - Generate keys per algorithm with `ECGenParameterSpec` (secp256r1, secp384r1, secp521r1).
   - Assert `assertArrayEquals(sign, asn1Des)`. DER is canonical, so the re-encoded bytes must equal the JDK's original bytes.
   - Assert `Signature.verify(asn1Des)` returns true.
   - Add the malformed-input cases from objection 3.

6. **FR-1, FR-2 and the "Global State Invariant" cannot be tested against the current code.**
   - `detectProvider` is `private` (`CryptoIntegration.java:55`).
   - `init` stores the result in a JVM-wide static and only runs detection once (`CryptoIntegration.java:27-37`). A test can therefore exercise only one provider set per JVM.
   - No test directory exists for this package. `ls common/src/test/java/org/keycloak/common/crypto` returns "No such file or directory".
   - The draft also has a factual error: the selection is not "non-deterministic". `Stream.sorted` is stable on an ordered stream, so ties resolve in ServiceLoader classpath order. That is deterministic for a given classpath, but silent.
   - `Fips1402StrictCryptoProvider` inherits 200 from `FIPS1402Provider` (`Fips1402StrictCryptoProvider.java:12`).

   **Change:**
   - The PRD must name the seam: make `detectProvider(ClassLoader)` package-private, plus a test-only `ClassLoader` with `META-INF/services` fixtures under `common/src/test/...`.
   - Reword the Global State Invariant into something testable: "with both `DefaultCryptoProvider` and `AuthzClientCryptoProvider` visible to the classloader, Default is selected." The testsuite is the natural place, since `testsuite/utils/pom.xml:182` depends on `keycloak-authz-client-tests`.

7. **FR-3's default value must be fixed relative to 100.**
   - Making `order()` a default method (`CryptoProvider.java:44` is currently abstract) prevents `AbstractMethodError`. All four implementations in this repo compile either way.
   - But with `default 0`, an older out-of-tree provider would lose to `AuthzClientCryptoProvider` (100) on a shared classpath. The 16-method stub would then become the JVM-global provider without any error.
   - I cannot verify from this repo whether external implementers exist.

   QUESTION FOR ARCHITECT: Is `org.keycloak.common.crypto.CryptoProvider` a public SPI with out-of-tree implementers? If so, what must the default `order()` be relative to `AuthzClientCryptoProvider`'s 100?

8. **The standards findings contradict themselves, and one is misapplied.**
   - 01 Architecture Rule 2.2 / §4 does not apply. `authz/client` implements an interface from `common`, which is the allowed inward direction. I found no import of authz-client code in `common` or `crypto`.
   - The draft calls 02 Coding Practices §1.3/§1.4 "blatantly violated", yet its list of conditions for shipping never resolves that.

   **Change:** remove the 01 citation, and either add an LSP condition or drop the finding, based on the ruling below.

   QUESTION FOR ARCHITECT: Under 02 Coding Practices §1.3, is a `CryptoProvider` that throws `UnsupportedOperationException` for 16 of 20 abstract methods acceptable in a testsuite-only artifact (`pom.xml:18-19`)?

9. **Several factual claims in the draft are wrong or unverified.**
   - "13 of 16 methods" is wrong. `CryptoProvider` declares 20 abstract methods. The provider implements 4 without throwing (`getBouncyCastleProvider`, `order`, `getEcdsaCryptoProvider`, `getKeyStore`), and 16 throw. `grep -c` counts 17 `UnsupportedOperationException(` occurrences, because `getPublicFromPrivate` throws too.
   - The class is declared at :58, not :54.
   - "hamcrest 2.2" is unverified. Its version comes from the imported `quarkus-bom` (`pom.xml:322-327`); only `junit.version` 4.13.2 is pinned (`pom.xml:178`).
   - Claim 2 ("breaking `BouncyIntegration.PROVIDER`") has no consequence I can demonstrate. The only reader of `PROVIDER` in `core`/`common` is the debug log at `CryptoIntegration.java:34`.
   - "FIPS 140-2 compliance is broken" overstates the risk. It applies only when both FIPS and Default are on one classpath, which used to be a hard error.

   **Change:** correct these figures and reword the FIPS point as a risk.

Notes (not objections):
- The two discarded `ASN1Encoder` calls at `AuthzClientCryptoProvider.java:113-114` are dead code.
- `logger.debugf(builder.toString())` at `CryptoIntegration.java:69` passes a non-format string and leaves a trailing ", ".
- hamcrest is added but never used in `authz/client/src/test`.
- Verified: the diff stat (12 files, +673/-9) and the base SHA `837a9254…`.

Not checked:
- I did not run `mvn` compile or tests. The checkout is read-only and a build would write `target/`, so suite status and dependency resolution are unverified.
- I did not check classpath composition in the Quarkus distribution, or whether FIPS and Default can be packaged together.
- I did not check for out-of-tree `CryptoProvider` implementers.
- I did not check `concatenatedRSToASN1DER` length handling in the BouncyCastle-backed providers.
- I did not check the JDK default EC key size on the CI toolchain.