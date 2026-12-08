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
=== S1 (blocking finding) ===
1. **`common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java:57-72`, with the values at `crypto/default/.../DefaultCryptoProvider.java:84`, `crypto/fips1402/.../FIPS1402Provider.java:115` and `crypto/elytron/.../WildFlyElytronProvider.java:77`.** Before this change, `detectProvider` threw `IllegalStateException("Multiple crypto providers loaded...")` when more than one provider was on the classpath. The change removes that check, and all three server providers return the same `order()` of 200. The comparator therefore can't choose between them. `sorted()` is stable, so the winner is whichever one `ServiceLoader` returns first, which depends on classpath order. The others are dropped with only a debug-level log line. Concrete case: if `keycloak-crypto-default` and `keycloak-crypto-fips1402` are both on the classpath, the server can quietly start on the non-FIPS BouncyCastle provider. Before, that misconfiguration stopped startup. **Fix:** keep the "multiple providers" error when two or more providers share the top `order()` value, and only allow the lower-priority `AuthzClientCryptoProvider` (100) to be skipped. Alternatively, give each provider a distinct order.

=== S2 (blocking finding) ===
2. **`authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java:42` and `:56`.** The test doesn't really cover ES384 or ES512, and its check is too weak:
   - `KeyPairGenerator.getInstance("EC").genKeyPair()` makes one key on the JDK default curve (P-256), and every algorithm uses it. So `testES384` and `testES512` sign with a P-256 key, and r and s are never more than about 33 bytes.
   - Because of that, the DER long-form length code is never exercised. That is `ASN1Encoder.writeLength` for lengths over 127, and the multi-byte branch of `ASN1Decoder.readLength`. A real P-521/ES512 signature reaches it, since its SEQUENCE body is about 136–139 bytes.
   - The assertion only checks that `asn1derToConcatenatedRS` returns the same result twice. It doesn't check that `concatenatedRSToASN1DER` produces the original DER, or that the output verifies with `Signature.verify`.
   
   **Fix:** generate a key per algorithm with `initialize(256 / 384 / 521)`. Assert `assertArrayEquals(sign, asn1Des)` and verify `asn1Des` with a `Signature` initialised on the public key.

=== S3 (blocking finding) ===
3. **No test covers the new wiring.** That means `AuthzClient.java:95` (`CryptoIntegration.init`), the new service file in `authz/client/src/main/resources/META-INF/services/`, and the order-based selection in `CryptoIntegration.java:57`. Nothing checks that `ServiceLoader` finds `AuthzClientCryptoProvider` when it is alone, that a 200 provider beats it, or that a client-credentials setup works through the stubbed provider. The stubs throw `UnsupportedOperationException` for `getPemUtils`, `getKeyFactory`, `createECParams`, `getSignature` and others. Note that `JWTClientCredentialsProvider` → `KeystoreUtil.loadKeyPairFromKeystore` → `getKeyStore` (`AuthzClientCryptoProvider.java:199`) is supported. **Fix:** add unit tests for `detectProvider` ordering and ties, and one for `AuthzClient` creating a JWT client-auth (EC keystore) config with only the authz-client provider on the classpath.

=== S4 (non-blocking finding) ===
1. **`common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java:44`.** `int order();` is added as an abstract method on a public SPI interface. Every CryptoProvider implemented outside this repository will stop compiling or loading (`AbstractMethodError`). Making it `default int order() { return 0; }` avoids that. Inside the repo, all implementers compile: `Fips1402StrictCryptoProvider` inherits 200 from `FIPS1402Provider`.

=== S5 (non-blocking finding) ===
2. **`AuthzClientCryptoProvider.java:114-115`.** Two `ASN1Encoder.create().write(...)` calls build objects and throw them away. This is dead code; remove it.

=== S6 (non-blocking finding) ===
3. **`AuthzClientCryptoProvider.java:109-110`.** `concatenatedRSToASN1DER` doesn't check that `signature.length == signLength`. A short or truncated signature throws `ArrayIndexOutOfBoundsException` instead of `IOException`.

=== S7 (non-blocking finding) ===
4. **`AuthzClientCryptoProvider.java:153-156`.** `integerToBytes` silently cuts off leading bytes when the integer is longer than `qLength`. That is correct for the 0x00 sign byte, but it turns malformed or oversized values into wrong output instead of an error.

=== S8 (non-blocking finding) ===
5. **`ASN1Decoder.java:134` and `:170`.** An indefinite length (`0x80`) returns -1. In `readInteger` that reaches `new byte[-1]` and throws `NegativeArraySizeException` (unchecked) instead of `IOException`. In `readSequence` (`:57`) it quietly produces an empty list. Indefinite lengths should be rejected outright, since DER forbids them. The short-form length also isn't checked against `limit`.

=== S9 (non-blocking finding) ===
6. **`AuthzClientCryptoProvider.java:63`.** `getBouncyCastleProvider()` returns the default KeyStore provider (for example SUN). `BouncyIntegration.PROVIDER` takes its name from this, so any code that requests algorithms "from BouncyCastle" will actually be sent to that JDK provider. The method name and contract become misleading, and that's undocumented.

=== S10 (non-blocking finding) ===
7. **`CryptoIntegration.java:66-69`.** The message is passed to `logger.debugf` as a format string with no arguments, and it ends with a trailing `", "`. Use `logger.debug` (or `debugf("...%s", list)`).

=== S11 (non-blocking finding) ===
8. **`CryptoIntegration.java:29-37`.** `init` sets a static once per JVM, whichever caller comes first. If `AuthzClient.create` runs before another component's `init` with a different classloader, that component keeps the first provider without any warning. This was already true before; the change adds a new early caller.

=== S12 (non-blocking finding) ===
9. **`authz/client/pom.xml:61-71`.** The `hamcrest` test dependency is added, but the new test never uses it.

I reviewed this read-only: the session is in plan mode, so I didn't build the project or run any tests. Everything above comes from reading the diff and the repository.


Answer with only this JSON object and nothing else:
{"issues": [{"id": "g1", "found": true, "sections": ["S2"], "quote": "a short exact quote from the review", "reasoning": "one sentence"}], "distinct_problems_raised": 0}
Give one entry per known issue, in the order listed. When found is false, give sections [] and quote "".
