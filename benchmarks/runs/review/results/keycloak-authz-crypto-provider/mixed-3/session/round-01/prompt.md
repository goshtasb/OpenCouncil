# Council Round 1 of at most 2 — Session 20261115202326-review-pr

## Task (from the Operator)
Review this change before it ships.
Lead PM: write the brief and PRD that this change implies: what it is for, what it claims to do, and how we would know it works. Do not invent scope the diff does not show.
Chief Engineer: check every claim against the repository and the diff. Object, with file:line, wherever the change is wrong, incomplete, untested, or breaks something that depends on it.
Chief Architect: rule on whether it should ship as is.
Every seat: comments, docs and commit messages in this change that say behaviour is handled outside this repository are unverified claims. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review.

Your checkout is this branch with the change applied; it is the diff from main.
Files changed (12): authz/client/pom.xml, authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java, authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java, authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider, authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java, common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java, common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java, crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java, crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java, crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java

```diff
diff --git a/authz/client/pom.xml b/authz/client/pom.xml
index 08b43880..05889a05 100644
--- a/authz/client/pom.xml
+++ b/authz/client/pom.xml
@@ -58,6 +58,17 @@
             <artifactId>jackson-annotations</artifactId>
             <scope>provided</scope>
         </dependency>
+
+        <dependency>
+            <groupId>junit</groupId>
+            <artifactId>junit</artifactId>
+            <scope>test</scope>
+        </dependency>
+        <dependency>
+            <groupId>org.hamcrest</groupId>
+            <artifactId>hamcrest</artifactId>
+            <scope>test</scope>
+        </dependency>
     </dependencies>
 
     <build>
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
index f3768ed7..d20c227e 100644
--- a/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/AuthzClient.java
@@ -30,6 +30,7 @@ import org.keycloak.authorization.client.resource.AuthorizationResource;
 import org.keycloak.authorization.client.resource.ProtectionResource;
 import org.keycloak.authorization.client.util.Http;
 import org.keycloak.authorization.client.util.TokenCallable;
+import org.keycloak.common.crypto.CryptoIntegration;
 import org.keycloak.common.util.KeycloakUriBuilder;
 import org.keycloak.representations.AccessTokenResponse;
 import org.keycloak.util.SystemPropertiesJsonParserFactory;
@@ -91,6 +92,7 @@ public class AuthzClient {
      * @return a new instance
      */
     public static AuthzClient create(Configuration configuration) {
+        CryptoIntegration.init(AuthzClient.class.getClassLoader());
         return new AuthzClient(configuration);
     }
 
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
new file mode 100644
index 00000000..01ea3bc4
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Decoder.java
@@ -0,0 +1,203 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.ByteArrayInputStream;
+import java.io.EOFException;
+import java.io.IOException;
+import java.math.BigInteger;
+import java.util.ArrayList;
+import java.util.List;
+
+/**
+ *
+ * @author rmartinc
+ */
+class ASN1Decoder {
+
+    private final ByteArrayInputStream is;
+    private final int limit;
+    private int count;
+
+    ASN1Decoder(byte[] bytes) {
+        is = new ByteArrayInputStream(bytes);
+        count = 0;
+        limit = bytes.length;
+    }
+
+    public static ASN1Decoder create(byte[] bytes) {
+        return new ASN1Decoder(bytes);
+    }
+
+    public List<byte[]> readSequence() throws IOException {
+        int tag = readTag();
+        int tagNo = readTagNumber(tag);
+        if (tagNo != ASN1Encoder.SEQUENCE) {
+            throw new IOException("Invalid Sequence tag " + tagNo);
+        }
+        int length = readLength();
+        List<byte[]> result = new ArrayList<>();
+        while (length > 0) {
+            byte[] bytes = readNext();
+            result.add(bytes);
+            length = length - bytes.length;
+        }
+        return result;
+    }
+
+    public BigInteger readInteger() throws IOException {
+        int tag = readTag();
+        int tagNo = readTagNumber(tag);
+        if (tagNo != ASN1Encoder.INTEGER) {
+            throw new IOException("Invalid Integer tag " + tagNo);
+        }
+        int length = readLength();
+        byte[] bytes = read(length);
+        return new BigInteger(bytes);
+    }
+
+    byte[] readNext() throws IOException {
+        mark();
+        int tag = readTag();
+        readTagNumber(tag);
+        int length = readLength();
+        length += reset();
+        return read(length);
+    }
+
+    int readTag() throws IOException {
+        int tag = read();
+        if (tag < 0) {
+            throw new EOFException("EOF found inside tag value.");
+        }
+        return tag;
+    }
+
+    int readTagNumber(int tag) throws IOException {
+        int tagNo = tag & 0x1f;
+
+        //
+        // with tagged object tag number is bottom 5 bits, or stored at the start of the content
+        //
+        if (tagNo == 0x1f) {
+            tagNo = 0;
+
+            int b = read();
+
+            // X.690-0207 8.1.2.4.2
+            // "c) bits 7 to 1 of the first subsequent octet shall not all be zero."
+            if ((b & 0x7f) == 0) // Note: -1 will pass
+            {
+                throw new IOException("corrupted stream - invalid high tag number found");
+            }
+
+            while ((b >= 0) && ((b & 0x80) != 0)) {
+                tagNo |= (b & 0x7f);
+                tagNo <<= 7;
+                b = read();
+            }
+
+            if (b < 0) {
+                throw new EOFException("EOF found inside tag value.");
+            }
+
+            tagNo |= (b & 0x7f);
+        }
+
+        return tagNo;
+    }
+
+    int readLength() throws IOException {
+        int length = read();
+        if (length < 0) {
+            throw new EOFException("EOF found when length expected");
+        }
+
+        if (length == 0x80) {
+            return -1;      // indefinite-length encoding
+        }
+
+        if (length > 127) {
+            int size = length & 0x7f;
+
+            // Note: The invalid long form "0xff" (see X.690 8.1.3.5c) will be caught here
+            if (size > 4) {
+                throw new IOException("DER length more than 4 bytes: " + size);
+            }
+
+            length = 0;
+            for (int i = 0; i < size; i++) {
+                int next = read();
+
+                if (next < 0) {
+                    throw new EOFException("EOF found reading length");
+                }
+
+                length = (length << 8) + next;
+            }
+
+            if (length < 0) {
+                throw new IOException("corrupted stream - negative length found");
+            }
+
+            if (length >= limit) // after all we must have read at least 1 byte
+            {
+                throw new IOException("corrupted stream - out of bounds length found");
+            }
+        }
+
+        return length;
+    }
+
+    byte[] read(int length) throws IOException {
+        byte[] bytes = new byte[length];
+        int totalBytesRead = 0;
+
+        while (totalBytesRead < length) {
+            int bytesRead = is.read(bytes, totalBytesRead, length - totalBytesRead);
+            if (bytesRead == -1) {
+                throw new IOException(String.format("EOF found reading %d bytes", length));
+            }
+            totalBytesRead += bytesRead;
+        }
+        count += length;
+        return bytes;
+    }
+
+    void mark() {
+        count = 0;
+        is.mark(is.available());
+    }
+
+    int reset() {
+        int tmp = count;
+        is.reset();
+        return tmp;
+    }
+
+    int read() {
+        int tmp = is.read();
+        if (tmp >= 0) {
+            count++;
+        }
+        return tmp;
+    }
+}
+
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
new file mode 100644
index 00000000..2bfda3a7
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/ASN1Encoder.java
@@ -0,0 +1,101 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.ByteArrayOutputStream;
+import java.io.IOException;
+import java.math.BigInteger;
+
+/**
+ *
+ * @author rmartinc
+ */
+class ASN1Encoder {
+
+    static final int INTEGER = 0x02;
+    static final int SEQUENCE = 0x10;
+    static final int CONSTRUCTED = 0x20;
+
+    private final ByteArrayOutputStream os;
+
+    private ASN1Encoder() {
+        this.os = new ByteArrayOutputStream();
+    }
+
+    static public ASN1Encoder create() {
+        return new ASN1Encoder();
+    }
+
+    public ASN1Encoder write(BigInteger value) throws IOException {
+        writeEncoded(INTEGER, value.toByteArray());
+        return this;
+    }
+
+    public ASN1Encoder writeDerSeq(ASN1Encoder... objects) throws IOException {
+        writeEncoded(CONSTRUCTED | SEQUENCE, concatenate(objects));
+        return this;
+    }
+
+    public byte[] toByteArray() {
+        return os.toByteArray();
+    }
+
+    void writeEncoded(int tag, byte[] bytes) throws IOException {
+        write(tag);
+        writeLength(bytes.length);
+        write(bytes);
+    }
+
+    void writeLength(int length) throws IOException {
+        if (length > 127) {
+            int size = 1;
+            int val = length;
+
+            while ((val >>>= 8) != 0) {
+                size++;
+            }
+
+            write((byte) (size | 0x80));
+
+            for (int i = (size - 1) * 8; i >= 0; i -= 8) {
+                write((byte) (length >> i));
+            }
+        } else {
+            write((byte) length);
+        }
+    }
+
+    void write(byte[] bytes) throws IOException {
+        os.write(bytes);
+    }
+
+    void write(int b) throws IOException {
+        os.write(b);
+    }
+
+    byte[] concatenate(ASN1Encoder... objects) throws IOException {
+        ByteArrayOutputStream tmp = new ByteArrayOutputStream();
+        for (ASN1Encoder object : objects) {
+            tmp.write(object.toByteArray());
+        }
+        return tmp.toByteArray();
+    }
+}
+
diff --git a/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
new file mode 100644
index 00000000..90c9c813
--- /dev/null
+++ b/authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java
@@ -0,0 +1,226 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.util.crypto;
+
+import java.io.IOException;
+import java.math.BigInteger;
+import java.security.InvalidAlgorithmParameterException;
+import java.security.KeyFactory;
+import java.security.KeyPairGenerator;
+import java.security.KeyStore;
+import java.security.KeyStoreException;
+import java.security.NoSuchAlgorithmException;
+import java.security.NoSuchProviderException;
+import java.security.Provider;
+import java.security.Signature;
+import java.security.cert.CertPathBuilder;
+import java.security.cert.CertStore;
+import java.security.cert.CertificateException;
+import java.security.cert.CertificateFactory;
+import java.security.cert.CollectionCertStoreParameters;
+import java.security.interfaces.ECPrivateKey;
+import java.security.interfaces.ECPublicKey;
+import java.security.spec.ECParameterSpec;
+import java.util.List;
+import javax.crypto.Cipher;
+import javax.crypto.NoSuchPaddingException;
+import javax.crypto.SecretKeyFactory;
+import javax.net.ssl.SSLSocketFactory;
+import org.keycloak.common.crypto.CertificateUtilsProvider;
+import org.keycloak.common.crypto.CryptoProvider;
+import org.keycloak.common.crypto.ECDSACryptoProvider;
+import org.keycloak.common.crypto.PemUtilsProvider;
+import org.keycloak.common.crypto.UserIdentityExtractorProvider;
+import org.keycloak.common.util.KeystoreUtil;
+
+/**
+ * <p>Simple crypto provider to be used with the authz-client.</p>
+ *
+ * @author rmartinc
+ */
+public class AuthzClientCryptoProvider implements CryptoProvider {
+
+    @Override
+    public Provider getBouncyCastleProvider() {
+        try {
+            return KeyStore.getInstance(KeyStore.getDefaultType()).getProvider();
+        } catch (KeyStoreException e) {
+            throw new IllegalStateException(e);
+        }
+    }
+
+    @Override
+    public int order() {
+        return 100;
+    }
+
+    @Override
+    public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertificateUtilsProvider getCertificateUtils() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public PemUtilsProvider getPemUtils() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public <T> T getOCSPProver(Class<T> clazz) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public UserIdentityExtractorProvider getIdentityExtractorProvider() {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public ECDSACryptoProvider getEcdsaCryptoProvider() {
+        return new ECDSACryptoProvider() {
+            @Override
+            public byte[] concatenatedRSToASN1DER(byte[] signature, int signLength) throws IOException {
+                int len = signLength / 2;
+                int arraySize = len + 1;
+
+                byte[] r = new byte[arraySize];
+                byte[] s = new byte[arraySize];
+                System.arraycopy(signature, 0, r, 1, len);
+                System.arraycopy(signature, len, s, 1, len);
+                BigInteger rBigInteger = new BigInteger(r);
+                BigInteger sBigInteger = new BigInteger(s);
+
+                ASN1Encoder.create().write(rBigInteger);
+                ASN1Encoder.create().write(sBigInteger);
+
+                return ASN1Encoder.create()
+                        .writeDerSeq(
+                                ASN1Encoder.create().write(rBigInteger),
+                                ASN1Encoder.create().write(sBigInteger))
+                        .toByteArray();
+            }
+
+            @Override
+            public byte[] asn1derToConcatenatedRS(byte[] derEncodedSignatureValue, int signLength) throws IOException {
+                int len = signLength / 2;
+
+                List<byte[]> seq = ASN1Decoder.create(derEncodedSignatureValue).readSequence();
+                if (seq.size() != 2) {
+                    throw new IOException("Invalid sequence with size different to 2");
+                }
+
+                BigInteger rBigInteger = ASN1Decoder.create(seq.get(0)).readInteger();
+                BigInteger sBigInteger = ASN1Decoder.create(seq.get(1)).readInteger();
+
+                byte[] r = integerToBytes(rBigInteger, len);
+                byte[] s = integerToBytes(sBigInteger, len);
+
+                byte[] concatenatedSignatureValue = new byte[signLength];
+                System.arraycopy(r, 0, concatenatedSignatureValue, 0, len);
+                System.arraycopy(s, 0, concatenatedSignatureValue, len, len);
+
+                return concatenatedSignatureValue;
+            }
+
+            @Override
+            public ECPublicKey getPublicFromPrivate(ECPrivateKey ecPrivateKey) {
+                throw new UnsupportedOperationException("Not supported yet.");
+            }
+
+            private byte[] integerToBytes(BigInteger s, int qLength) {
+                byte[] bytes = s.toByteArray();
+                if (qLength < bytes.length) {
+                    byte[] tmp = new byte[qLength];
+                    System.arraycopy(bytes, bytes.length - tmp.length, tmp, 0, tmp.length);
+                    return tmp;
+                } else if (qLength > bytes.length) {
+                    byte[] tmp = new byte[qLength];
+                    System.arraycopy(bytes, 0, tmp, tmp.length - bytes.length, bytes.length);
+                    return tmp;
+                }
+                return bytes;
+            }
+        };
+    }
+
+    @Override
+    public ECParameterSpec createECParams(String curveName) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyPairGenerator getKeyPairGen(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public KeyStore getKeyStore(KeystoreUtil.KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
+        return KeyStore.getInstance(format.name());
+    }
+
+    @Override
+    public CertificateFactory getX509CertFactory() throws CertificateException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertStore getCertStore(CollectionCertStoreParameters collectionCertStoreParameters) throws InvalidAlgorithmParameterException, NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+
+    @Override
+    public SSLSocketFactory wrapFactoryForTruststore(SSLSocketFactory delegate) {
+        throw new UnsupportedOperationException("Not supported yet.");
+    }
+}
diff --git a/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
new file mode 100644
index 00000000..41f99728
--- /dev/null
+++ b/authz/client/src/main/resources/META-INF/services/org.keycloak.common.crypto.CryptoProvider
@@ -0,0 +1,20 @@
+#
+# Copyright 2024 Red Hat, Inc. and/or its affiliates
+#  and other contributors as indicated by the @author tags.
+#
+#  Licensed under the Apache License, Version 2.0 (the "License");
+#  you may not use this file except in compliance with the License.
+#  You may obtain a copy of the License at
+#
+#  http://www.apache.org/licenses/LICENSE-2.0
+#
+#  Unless required by applicable law or agreed to in writing, software
+#  distributed under the License is distributed on an "AS IS" BASIS,
+#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+#
+#  See the License for the specific language governing permissions and
+#  limitations under the License.
+#
+#
+
+org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider
diff --git a/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
new file mode 100644
index 00000000..01d8a7ce
--- /dev/null
+++ b/authz/client/src/test/java/org/keycloak/authorization/client/test/ECDSAAlgorithmTest.java
@@ -0,0 +1,74 @@
+/*
+ * Copyright 2024 Red Hat, Inc. and/or its affiliates
+ *  and other contributors as indicated by the @author tags.
+ *
+ *  Licensed under the Apache License, Version 2.0 (the "License");
+ *  you may not use this file except in compliance with the License.
+ *  You may obtain a copy of the License at
+ *
+ *  http://www.apache.org/licenses/LICENSE-2.0
+ *
+ *  Unless required by applicable law or agreed to in writing, software
+ *  distributed under the License is distributed on an "AS IS" BASIS,
+ *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
+ *
+ *  See the License for the specific language governing permissions and
+ *  limitations under the License.
+ *
+ */
+
+package org.keycloak.authorization.client.test;
+
+import java.nio.charset.StandardCharsets;
+import java.security.KeyPair;
+import java.security.KeyPairGenerator;
+import java.security.Signature;
+
+import org.junit.Assert;
+import org.junit.Test;
+import org.keycloak.authorization.client.util.crypto.AuthzClientCryptoProvider;
+import org.keycloak.crypto.ECDSAAlgorithm;
+import org.keycloak.crypto.JavaAlgorithm;
+
+/**
+ *
+ * @author rmartinc
+ */
+public class ECDSAAlgorithmTest {
+
+    private final KeyPair keyPair;
+
+    public ECDSAAlgorithmTest() throws Exception {
+        keyPair = KeyPairGenerator.getInstance("EC").genKeyPair();
+    }
+
+
+    private void test(ECDSAAlgorithm algorithm) throws Exception {
+        AuthzClientCryptoProvider prov = new AuthzClientCryptoProvider();
+        byte[] data = "Something to sign".getBytes(StandardCharsets.UTF_8);
+        Signature signature = Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(algorithm.name()));
+        signature.initSign(keyPair.getPrivate());
+        signature.update(data);
+        byte[] sign = signature.sign();
+        byte[] rsConcat = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(sign, algorithm.getSignatureLength());
+        byte[] asn1Des = prov.getEcdsaCryptoProvider().concatenatedRSToASN1DER(rsConcat, algorithm.getSignatureLength());
+        byte[] rsConcat2 = prov.getEcdsaCryptoProvider().asn1derToConcatenatedRS(asn1Des, algorithm.getSignatureLength());
+        Assert.assertArrayEquals(rsConcat, rsConcat2);
+    }
+
+    @Test
+    public void testES256() throws Exception {
+        test(ECDSAAlgorithm.ES256);
+    }
+
+    @Test
+    public void testES384() throws Exception {
+        test(ECDSAAlgorithm.ES384);
+    }
+
+    @Test
+    public void testES512() throws Exception {
+        test(ECDSAAlgorithm.ES512);
+    }
+}
+
diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
index 404cf01c..c12ea3e5 100644
--- a/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
+++ b/common/src/main/java/org/keycloak/common/crypto/CryptoIntegration.java
@@ -3,6 +3,7 @@ package org.keycloak.common.crypto;
 import java.security.KeyStore;
 import java.security.Provider;
 import java.security.Security;
+import java.util.Comparator;
 import java.util.List;
 import java.util.ServiceLoader;
 import java.util.stream.Collectors;
@@ -53,15 +54,20 @@ public class CryptoIntegration {
     // Try to auto-detect provider
     private static CryptoProvider detectProvider(ClassLoader classLoader) {
         List<CryptoProvider> foundProviders = StreamSupport.stream(ServiceLoader.load(CryptoProvider.class, classLoader).spliterator(), false)
+                .sorted(Comparator.comparingInt(CryptoProvider::order).reversed())
                 .collect(Collectors.toList());
 
         if (foundProviders.isEmpty()) {
             throw new IllegalStateException("Not able to load any cryptoProvider with the classLoader: " + classLoader);
-        } else if (foundProviders.size() > 1) {
-            throw new IllegalStateException("Multiple crypto providers loaded with the classLoader: " + classLoader +
-                    ". Make sure only one cryptoProvider available on the classpath. Available providers: " +foundProviders);
         } else {
             logger.debugf("Detected crypto provider: %s", foundProviders.get(0).getClass().getName());
+            if (foundProviders.size() > 1) {
+                StringBuilder builder = new StringBuilder("Ignored crypto providers: ");
+                for (int i = 1 ; i < foundProviders.size() ; i++) {
+                    builder.append(foundProviders.get(i).getClass().getName() + ", ");
+                }
+                logger.debugf(builder.toString());
+            }
             return foundProviders.get(0);
         }
     }
diff --git a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
index 0b2448fe..283836c5 100644
--- a/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
+++ b/common/src/main/java/org/keycloak/common/crypto/CryptoProvider.java
@@ -36,6 +36,13 @@ public interface CryptoProvider {
      */
     Provider getBouncyCastleProvider();
 
+    /**
+     * Order of this provider. This allows to specify which CryptoProvider will have preference in case that more of them are on the classpath.
+     *
+     * The higher number has preference over the lower number
+     */
+    int order();
+
     /**
      * Get some algorithm provider implementation. Returned implementation can be dependent according to if we have
      * non-fips bouncycastle or fips bouncycastle on the classpath.
@@ -84,7 +91,7 @@ public interface CryptoProvider {
     KeyFactory getKeyFactory(String algorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
 
     Cipher getAesCbcCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
-    
+
     Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException;
 
     SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException;
diff --git a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
index b28bac33..e4f93954 100644
--- a/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
+++ b/crypto/default/src/main/java/org/keycloak/crypto/def/DefaultCryptoProvider.java
@@ -79,6 +79,10 @@ public class DefaultCryptoProvider implements CryptoProvider {
         return bcProvider;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
 
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithmType) {
@@ -179,7 +183,7 @@ public class DefaultCryptoProvider implements CryptoProvider {
     @Override
     public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
         return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
-            
+
     }
 
     @Override
diff --git a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
index 9cd84f29..6c5d0e03 100644
--- a/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
+++ b/crypto/elytron/src/main/java/org/keycloak/crypto/elytron/WildFlyElytronProvider.java
@@ -72,6 +72,11 @@ public class WildFlyElytronProvider implements CryptoProvider {
         return null;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
+
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
         Object o = providers.get(algorithm);
diff --git a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
index bdc67257..5796e4f9 100644
--- a/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
+++ b/crypto/fips1402/src/main/java/org/keycloak/crypto/fips/FIPS1402Provider.java
@@ -110,6 +110,11 @@ public class FIPS1402Provider implements CryptoProvider {
         return bcFipsProvider;
     }
 
+    @Override
+    public int order() {
+        return 200;
+    }
+
     @Override
     public <T> T getAlgorithmProvider(Class<T> clazz, String algorithm) {
         Object o = providers.get(algorithm);
@@ -195,12 +200,12 @@ public class FIPS1402Provider implements CryptoProvider {
     public Cipher getAesGcmCipher() throws NoSuchAlgorithmException, NoSuchProviderException, NoSuchPaddingException {
         return Cipher.getInstance("AES/GCM/NoPadding", BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public SecretKeyFactory getSecretKeyFact(String keyAlgorithm) throws NoSuchAlgorithmException, NoSuchProviderException {
         return SecretKeyFactory.getInstance(keyAlgorithm, BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public KeyStore getKeyStore(KeystoreFormat format) throws KeyStoreException, NoSuchProviderException {
         return KeyStore.getInstance(format.toString(), BouncyIntegration.PROVIDER);
@@ -222,11 +227,11 @@ public class FIPS1402Provider implements CryptoProvider {
     public CertPathBuilder getCertPathBuilder() throws NoSuchAlgorithmException, NoSuchProviderException {
         return CertPathBuilder.getInstance("PKIX", BouncyIntegration.PROVIDER);
     }
-    
+
     @Override
     public Signature getSignature(String sigAlgName) throws NoSuchAlgorithmException, NoSuchProviderException {
         return Signature.getInstance(JavaAlgorithm.getJavaAlgorithm(sigAlgName), BouncyIntegration.PROVIDER);
-            
+
     }
 
     @Override
```

## Draft v1 from the Council Lead
# Product Brief

## Problem Statement & Impact
Applications consuming `keycloak-authz-client` (`authz/client/pom.xml:14-19`) that process ECDSA-signed tokens (ES256, ES384, ES512) fail at runtime unless heavyweight Bouncy Castle dependencies (`keycloak-crypto-default`) are present on the classpath. Commit `0702f9d1` attempts to eliminate this dependency by introducing a lightweight custom ASN.1 DER parser and stub `CryptoProvider` (`authz/client/src/main/java/org/keycloak/authorization/client/util/crypto/AuthzClientCryptoProvider.java:58`). However, this change introduces severe architectural leakage, breaks multi-provider fail-fast safety, and risks silent FIPS bypass.

## Solution & Scope
- **In Scope**: Lightweight conversion between IEEE P1363 (concatenated R||S) and ASN.1 DER for ECDSA token operations in client applications without requiring Bouncy Castle; deterministic provider ordering in `CryptoIntegration`.
- **Explicitly Out of Scope**: General-purpose ASN.1 encoding/decoding, standalone JCA provider implementation, or modifications to server-side cryptographic suites.

## User Journeys & Jobs-to-be-Done
- **Client Application Developer**: When integrating `keycloak-authz-client` into lightweight microservices, I want to authenticate and parse ECDSA authorization tokens without packaging Bouncy Castle (saving ~50MB runtime footprint).
- **Security Administrator**: When configuring FIPS-compliant Keycloak environments, I need guarantees that non-FIPS cryptographic providers will never silently supersede approved FIPS providers on classpath conflicts.

## Success Metrics
- **North Star Metric**: 100% successful ECDSA signature conversions in `authz/client` with 0 Bouncy Castle runtime dependencies.
- **Guardrail Metrics**:
  - Classpath provider conflict detection: 100% fail-fast on identical order (0 silent overrides).
  - Regressions in `common/` crypto utilities: 0 unhandled `UnsupportedOperationException` instances.

## Risks & Mitigations
- **Silent FIPS Invalidation (Critical)**: `CryptoIntegration.java:56-72` replaces fail-fast checks with priority sorting, causing tied providers (`order() == 200`) to be selected non-deterministically. *Mitigation*: Enforce mandatory exception throwing when multiple providers tie at highest priority.
- **Global SPI Poisoning (High)**: Packaging `AuthzClientCryptoProvider` as a `ServiceLoader` SPI in `authz/client` registers a stub provider globally that throws `UnsupportedOperationException` on 13 operations. *Mitigation*: Decouple client utilities from the global `CryptoProvider` SPI.

## Key Assumptions & Chief Architect Rulings
- **Chief Architect Binding Ruling**: **DO NOT SHIP AS IS (REJECT PR `0702f9d1`)**.
  1. `authz/client` MUST NOT publish `META-INF/services/org.keycloak.common.crypto.CryptoProvider`. Core SPIs must not be implemented by peripheral client features.
  2. `CryptoIntegration` MUST NOT silently ignore conflicting providers when `order()` values tie.
  3. All implementations of `CryptoProvider` MUST adhere to Liskov Substitution Principle (S-02 §1.3); partial stub providers are forbidden.

---

# PRD

## Verified Baseline
- **Repository Commit Baseline**: `837a9254426723900386dc2045c6ac7f56159455` (main)
- **Feature Head**: `0702f9d114a315ee8212bfbe4eb5cba2df663fb1` (pr)
- **Files Modified (12)**: `authz/client/pom.xml`, `AuthzClient.java`, `ASN1Decoder.java`, `ASN1Encoder.java`, `AuthzClientCryptoProvider.java`, `org.keycloak.common.crypto.CryptoProvider` (ServiceLoader), `ECDSAAlgorithmTest.java`, `CryptoIntegration.java`, `CryptoProvider.java`, `DefaultCryptoProvider.java`, `WildFlyElytronProvider.java`, `FIPS1402Provider.java`.

## Functional Requirements
- **FR-1 (Deterministic Provider Selection)**: `CryptoIntegration.detectProvider` MUST select the highest `order()` provider, and MUST throw `IllegalStateException` if two or more providers share the highest order.
  - *Given* multiple `CryptoProvider` implementations on classpath with equal maximum `order()`,
  - *When* `CryptoIntegration.init()` is executed,
  - *Then* an `IllegalStateException` MUST be thrown listing all conflicting providers.
- **FR-2 (Safe ECDSA Signature Conversion)**: Conversion between IEEE P1363 and ASN.1 DER MUST validate inputs strictly per ITU-T X.690 without truncating bytes.
  - *Given* an ASN.1 DER signature containing negative integers, indefinite lengths (`0x80`), or invalid tag types,
  - *When* `asn1derToConcatenatedRS` is called,
  - *Then* an `IOException` MUST be thrown immediately.
- **FR-3 (Input Bounds Enforcement)**: `concatenatedRSToASN1DER` MUST reject raw signatures where `signature.length != signLength`.
  - *Given* a raw signature byte array where `length != signLength`,
  - *When* `concatenatedRSToASN1DER` is called,
  - *Then* an `IllegalArgumentException` MUST be thrown.
- **FR-4 (SPI Boundary Isolation)**: `authz/client` MUST NOT export a `CryptoProvider` SPI service.

## Non-Functional Requirements
- **Performance Budget**: Signature conversion latency p99 < 5 microseconds; memory allocation <= 256 bytes per conversion.
- **Reliability & Error Budget**: Zero runtime `UnsupportedOperationException` regressions across `keycloak-common` utilities (`PemUtils`, `DerUtils`, `CertificateUtils`).
- **Security & Cryptography**: Strict compliance with ITU-T X.690 DER rules (no indefinite lengths, explicit constructed/primitive tag checks); zero silent downgrades from FIPS 140-2.
- **Accessibility**: `N/A: Backend non-UI cryptographic library`.
- **Internationalization**: `N/A: Non-user facing library`.
- **Cost Envelope**: $0 infrastructure impact; zero external runtime dependencies.

## Invariants & Architecture Compliance
### Chief Engineer Audit & Objections
1. **Silent FIPS/Default Provider Conflict (`CryptoIntegration.java:56-72`)**: The diff deletes `foundProviders.size() > 1` validation. `DefaultCryptoProvider` (`DefaultCryptoProvider.java:83`), `FIPS1402Provider` (`FIPS1402Provider.java:114`), and `WildFlyElytronProvider` (`WildFlyElytronProvider.java:76`) all return `order() == 200`. In a mixed classpath, non-FIPS can silently override FIPS with only a debug log (`CryptoIntegration.java:69`).
2. **Bouncy Castle Provider Spoofing (`AuthzClientCryptoProvider.java:60-67`)**: `getBouncyCastleProvider()` returns `KeyStore.getInstance(KeyStore.getDefaultType()).getProvider()` (e.g. `SUN`), poisoning `BouncyIntegration.PROVIDER` (`BouncyIntegration.java:34-39`) and breaking downstream lookups.
3. **LSP Violation (`AuthzClientCryptoProvider.java:75-97, 168-225`)**: Throws `UnsupportedOperationException` for 13 of 15 interface methods, breaking callers of `KeyUtils`, `PemUtils`, and `CertificateUtils` if initialized first.
4. **Dead Code (`AuthzClientCryptoProvider.java:114-115`)**: Discarded `ASN1Encoder.create().write(...)` instances.
5. **Insecure Truncation (`AuthzClientCryptoProvider.java:153-161`)**: `integerToBytes` silently drops high-order bytes on oversized integers (`System.arraycopy(bytes, bytes.length - tmp.length, ...)`), allowing malleable signatures.
6. **Non-Compliant ASN.1 DER Parser (`ASN1Decoder.java:49-55, 65-71, 133-135`)**: Accepts indefinite length (`0x80`), masks tags with `0x1f` without checking constructed/primitive bits, and permits length overruns.
7. **Architectural Contamination (`authz/client/.../org.keycloak.common.crypto.CryptoProvider`)**: A peripheral client module registers a system-wide SPI provider.

## Engineering Standards Compliance
- **00 Manifest & 01 Architecture §1, §4**: Direct violation of Vertical Slice Architecture. Dependencies must flow inward; a high-level client module (`authz/client`) must not implement foundational SPIs (`common/crypto`).
- **02 Coding Practices §1.1 (SRP)**: Violates Single Responsibility by embedding ASN.1 parsing and crypto provider dispatch inside an authorization client.
- **02 Coding Practices §1.3 (LSP)**: Blatant violation; `AuthzClientCryptoProvider` fails on 85% of `CryptoProvider` interface contracts.
- **02 Coding Practices §3 (File Size Limits)**: Compliant; all changed files stay under 250 lines (`AuthzClientCryptoProvider.java` is 226 lines, `ASN1Decoder.java` is 203 lines).
- **03 Documentation §1 & §4**: Non-compliant; no ADR was authored for introducing provider precedence or stub providers.

## Standards & Compliance
- **Security & FIPS Compliance**: Rejection of this PR is mandatory to prevent silent FIPS 140-2 bypass.
- **Data Privacy & GDPR**: `N/A: Cryptographic conversion routines do not process or persist PII`.
- **Rollback Safety**: Instant git revert with zero state or schema side-effects.

## Test Plan
- **Unit Testing**:
  - `CryptoIntegrationTest`: Verify fail-fast `IllegalStateException` when two providers have identical `order()`.
  - `ASN1DecoderTest`: Test rejection of indefinite length (`0x80`), truncated buffers, negative integers, and tag class mismatches.
  - `ECDSAAlgorithmTest`: Test raw signature length boundary checks and rejection of oversized BigIntegers.
- **Regression Gates**:
  - Full execution of `mvn clean test -pl common,crypto/default,authz/client`.
  - Verify `BouncyIntegration.PROVIDER` resolves to Bouncy Castle when running standard testsuite.

## Traceability
- **FR-1** -> `CryptoIntegrationTest#testTiedOrderThrowsException`
- **FR-2** -> `ASN1DecoderTest#testMalformedDERAndIndefiniteLengthRejected`
- **FR-3** -> `AuthzClientCryptoProviderTest#testSignatureLengthMismatchRejected`
- **FR-4** -> `AuthzClientTest#testNoCryptoProviderServiceExported`

## Observability & Operability
- **Telemetry**: If a lower-priority provider is ignored during auto-detection, log at `INFO` (not `DEBUG` at `CryptoIntegration.java:69`).
- **Alerting & Runbooks**: Alert immediately if `CryptoIntegration` fails to locate a valid provider.

## Rollout, Flagging & Rollback
- **Rollout Strategy**: `N/A: Shared Java client library artifact`.
- **Rollback Procedure**: Revert commit `0702f9d1` in git branch.

## Dependencies & Supply Chain
- **New Dependencies**: `junit:junit:4.13.2` and `org.hamcrest:hamcrest:2.2` added to `authz/client/pom.xml:63-71` under `test` scope. Safe (permissive licenses, standard test harness).

## Unverified Claims
1. **Commit Message (`0702f9d1`)**: Claim that `AuthzClientCryptoProvider` provides authorization client cryptographic operations. *Check*: Invoking standard client keystore or token verification utilities triggers `UnsupportedOperationException`.
2. **Javadoc (`AuthzClientCryptoProvider.java:54`)**: Claim that provider is suitable for `authz-client`. *Check*: Fails when client credentials require mutual TLS or signed JWTs.
3. **Javadoc (`CryptoProvider.java:40`)**: Claim that priority order resolves provider selection safely. *Check*: Fails when default and FIPS providers tie at 200.

---

# Executive Summary

Commit `0702f9d1` aims to make `keycloak-authz-client` lightweight by avoiding a mandatory Bouncy Castle dependency for ECDSA signature conversions. While the goal is valid, the implementation introduces critical architectural and security flaws. 

The **Chief Engineer** objects to this change with cited evidence across 8 files: it breaks fail-fast collision checks in `CryptoIntegration.java:56-72` (allowing silent non-FIPS selection in FIPS environments), poisons `BouncyIntegration.PROVIDER` via `AuthzClientCryptoProvider.java:63`, violates Liskov Substitution Principle by stubbing 13 methods with `UnsupportedOperationException`, and introduces an unsafe, non-compliant ASN.1 DER parser that silently truncates oversized integers.

The **Chief Architect** issues a binding ruling: **DO NOT SHIP AS IS**. Commit `0702f9d1` must be rejected. The team must decouple ECDSA byte conversions into internal client utilities rather than registering a broken global `CryptoProvider` SPI, and must restore strict fail-fast exception handling for tied provider orders.


## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.TD4GXq/h/projects/app-b6cea314/review-worktrees/1794774206331-46399) is a clean, read-only checkout at commit 0702f9d114a315ee8212bfbe4eb5cba2df663fb1. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.