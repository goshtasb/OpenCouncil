# Council Round 2 of at most 2 — Session 20261115023427-review-pr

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

## Draft v2 from the Council Lead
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


## The Lead's Response to Your Previous Objections
# Response to Objections

1. **Objection 1 & Ruling 1 (Unmodified `Configuration.java` cited in FR-2 and In Scope) — ADOPTED**: I verified `Configuration.java:77-81` is untouched by the diff and only calls `ClientCredentialsProviderUtils.bootstrapClientAuthenticator(this)`. Furthermore, `AuthzClient` has a private constructor (`AuthzClient.java:236`), and all public factory methods (`create()` at `AuthzClient.java:60`, `create(InputStream)` at `AuthzClient.java:72`) delegate to `create(Configuration)` (`AuthzClient.java:94-97`), which calls `CryptoIntegration.init(AuthzClient.class.getClassLoader())` at `AuthzClient.java:95` prior to `configuration.getClientCredentialsProvider()` at `AuthzClient.java:250`. I removed `Configuration.java:78` from "In Scope" and FR-2, and recorded direct `Configuration` callers outside `AuthzClient.create` as out of scope.
2. **Objection 2, Ruling 2 & Ruling R1 (Binary-incompatible abstract `CryptoProvider.order()`) — ADOPTED**: Confirmed `CryptoProvider` (`CryptoProvider.java:32-140`) is a public `ServiceLoader` SPI (`CryptoIntegration.java:56`) with 5 in-repo implementations (including `Fips1402StrictCryptoProvider.java:12` inheriting from `FIPS1402Provider`). Adding abstract `int order()` breaks pre-compiled third-party providers with `AbstractMethodError` at `CryptoIntegration.java:57`. Per Ruling R1 and Ruling 2, FR-1 now mandates `default int order() { return 200; }` on `CryptoProvider.java:44`, verified by a `--release 8` stub test in `common`. Also updated the SPI method count from "14 of 17" to the verified count: 16 of 20 non-default `CryptoProvider` methods throw `UnsupportedOperationException`, plus `ECDSACryptoProvider.getPublicFromPrivate`.
3. **Objection 3 & Ruling 3 (Silent tie-breaking among equal-order providers) — ADOPTED**: Promoted the equal-order tie check in FR-1 from `SHOULD` to `MUST`. `CryptoIntegration.detectProvider` (`CryptoIntegration.java:55-73`) MUST throw `IllegalStateException` when the two highest-ordered providers have equal `order()` (e.g., two `order = 200` providers on the classpath), verified by a unit test in `common`.
4. **Objection 4 & Ruling 4 (`ECDSAAlgorithmTest` single default key and missing `Signature.verify`) — ADOPTED**: Kept FR-3 binding with curve-matched key generation (`secp256r1` for `ES256`, `secp384r1` for `ES384`, `secp521r1` for `ES512` to exercise >127-byte long-form DER lengths at `ASN1Encoder.java:67-77` and `ASN1Decoder.java:137-164`), asserting `Signature.verify(sign)` is `true` on original JCA DER, `Signature.verify(asn1Des)` is `true` on round-tripped DER, and `Assert.assertArrayEquals(rsConcat, rsConcat2)`. Scoped FR-4 strictly to the diff's DER decoding path plus fixing `ASN1Decoder.readLength()` (`ASN1Decoder.java:133-135`) so `0x80` throws `IOException` rather than unchecked `NegativeArraySizeException` (`ASN1Decoder.java:72,170`).
5. **Objection 5 & Ruling 5 (Uncheckable p99 < 1 ms performance NFR) — ADOPTED**: Removed the invented latency NFR from Non-Functional Requirements and required removing the two discarded `ASN1Encoder.create().write(...)` calls at `AuthzClientCryptoProvider.java:114-115` under FR-3 as a code defect.
6. **Objection 6 & Ruling 6 (Unverified external `org.keycloak:keycloak-authz-client` artifact claim) — ADOPTED**: Updated Solution & Scope, User Journeys, and Success Metrics so the verified benefit applies strictly to in-repo consumers of `keycloak-authz-client-tests` (`authz/client/pom.xml:15-19`, referenced by `pom.xml:1055`, `testsuite/utils/pom.xml:182`, `testsuite/integration-arquillian/tests/pom.xml:1682`, and `distribution/api-docs-dist/pom.xml:48`), keeping external `org.keycloak:keycloak-authz-client` packaging strictly under `## Unverified Claims`.

## Binding Chief Architect Rulings on Round 1
STANDS: the Lead must adopt the objection. OVERRULED: the Chief Engineer must withdraw it. MEASURE: the stated measurement must be performed and its result recorded.
The tie-break turns on whether the draft's claims match the diff. I am checking the files the objections cite before ruling.RULING 1: STANDS — The changed-file list and the diff contain no Configuration.java edit, while FR-2 and In Scope state that Configuration.getClientCredentialsProvider() calls CryptoIntegration.init at Configuration.java:78. Evidence Over Rhetoric and ISO/IEC/IEEE 29148 traceability: remove that call from FR-2 and In Scope, and record any Configuration-only caller as new scope.
RULING 2: STANDS — org.keycloak.common.crypto.CryptoProvider is a public ServiceLoader SPI, so a new abstract order() yields AbstractMethodError in already-compiled implementers (R1; SemVer; 02 Coding Practices §1.2 Open/Closed and §1.3 Liskov). Per R1, order() MUST be `default int order() { return 200; }`; a --release 8 stub that leaves it undeclared MUST return 200 and load when alone, and any order-200 provider MUST be selected over AuthzClientCryptoProvider at 100.
RULING 3: STANDS — DefaultCryptoProvider, WildFlyElytronProvider and FIPS1402Provider all return 200, and a stable sort then follows ServiceLoader order, so equal order selects a provider with no failure (Outcome-Wrapped Guards, fail closed; R1). FR-1 MUST throw IllegalStateException when the two highest order() values are equal, asserted by a unit test in common that loads two equal-order stubs.
RULING 4: STANDS — ECDSAAlgorithmTest generates one default EC key pair and asserts only round-trip byte equality, so a symmetric conversion bug passes and the curves secp256r1, secp384r1 and secp521r1 are never fixed (02 Coding Practices §6; ISO/IEC/IEEE 29148). FR-3 stays binding: those three curves, Signature.verify true on the original JCA DER and on the round-tripped DER, and rsConcat equal to rsConcat2.
RULING 5: STANDS — The diff states no latency budget, and a p99 under 1 ms names no harness, machine or method, so that MUST is invented scope and not checkable (Proportionality; Rulings Must Be Checkable). Remove the performance NFR; delete the discarded ASN1Encoder results at AuthzClientCryptoProvider.java:114-115 as a review defect.
RULING 6: STANDS — The module built here is keycloak-authz-client-tests, and no in-repo test shows AuthzClientCryptoProvider inside the published org.keycloak:keycloak-authz-client jar. Evidence Over Rhetoric: an external-build note does not close the gap, so the PRD's verified benefit covers only this module's in-repo consumers.
SUMMARY: Ship only after the PRD matches the diff, order() defaults to 200 with a hard equal-order failure, ECDSA tests verify curve-matched signatures, the latency NFR is removed, and success is claimed only for artifacts this repository builds.

## Binding Chief Architect Rulings on Undefined Rules
These answer questions that no standard, constitution rule or earlier ruling settled. Every seat must follow them.
- R1 (asked by chief_engineer, round 1): Is org.keycloak.common.crypto.CryptoProvider a public SPI with a compatibility promise to third-party implementers? Which default order() should a provider that does not override it get, given that AuthzClientCryptoProvider is 100 and the full providers are 200?
  RULING: Yes — org.keycloak.common.crypto.CryptoProvider is a binary-compatible public SPI (public interface loaded by ServiceLoader in CryptoIntegration.detectProvider); order() MUST be a Java 8 default method default int order() { return 200; }, and detectProvider MUST throw IllegalStateException when the two highest order() values are equal. Check: a stub that implements CryptoProvider and does not declare order() compiles at --release 8 and stub.order() returns 200; two providers at 200 throw; any provider at 200 is selected over AuthzClientCryptoProvider at 100. — A default method keeps already-compiled implementers substitutable (SemVer; 02 Coding Practices §1.2 Open/Closed and §1.3 Liskov). Default 200 with a hard equal-order failure keeps an unclassified provider in the full-provider tier and keeps the order-100 client provider subordinate, so selection stays fail-closed and deterministic.

## Instructions
Your working directory (/var/folders/vq/d1b2w3sx0wn_mr36qf3fk7580000gn/T/cb.ovIHKK/h/projects/app-236d9e53/review-worktrees/1794710067961-32358) is a clean, read-only checkout at commit af20d6683a1c2ec9db05012ae26ecbb034dcbdc7. Verify the draft against the code, then reply per the advisory contract: the first two lines must be "VERDICT: ..." and "OPEN OBJECTIONS: <integer>".
Unverified claims: A comment, docstring, README, commit message, config note or task line that says behaviour is handled, rounded, validated, retried, deduplicated or guaranteed somewhere this checkout does not show (another service, upstream, the gateway, the caller, the client) is an unverified claim, not evidence. Judge the code as if each such claim were false. If the code is wrong unless the claim holds, raise the objection, quote the claim with its file:line, and say it cannot be verified from this repository. A note saying something is intended, known, handled elsewhere or out of scope does not remove a defect from this review. The objection is resolved only by a change to the code, or by a test or source file in this repository that pins the behaviour at the boundary. A rebuttal that restates the claim does not resolve it.
Quick profile: raise only objections that would change what gets built or how it is tested. Style preferences and optional improvements are not objections; mention them after the numbered list as notes.
If a rule you need is not defined by the standards, the constitution or an earlier Chief Architect ruling, do not assume and do not ask the Operator: add a line `QUESTION FOR ARCHITECT: <question>`. The Chief Architect's ruling is binding and will be given to every seat. A reply containing such a question does not converge.