package pl.ideasol.validation;

import static org.junit.jupiter.api.Assertions.*;

import eu.europa.esig.dss.model.x509.CertificateToken;
import eu.europa.esig.dss.spi.validation.CommonCertificateVerifier;
import eu.europa.esig.dss.spi.x509.CommonTrustedCertificateSource;
import java.io.*;
import java.math.BigInteger;
import java.security.*;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.util.*;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.*;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.jcajce.*;
import org.bouncycastle.cms.*;
import org.bouncycastle.cms.jcajce.*;
import org.bouncycastle.operator.jcajce.*;
import org.junit.jupiter.api.*;

public class ValidatorTest {
  static KeyPair key;
  static X509Certificate cert;
  static final String PESEL =
      "00000000000"; // Deliberately fictitious; these fixtures never represent a customer.

  @BeforeAll
  static void setup() throws Exception {
    var gen = KeyPairGenerator.getInstance("RSA");
    gen.initialize(2048);
    key = gen.generateKeyPair();
    cert = certificate("CN=Synthetic Test Person,SERIALNUMBER=PNOPL-" + PESEL + ",C=PL");
  }

  static X509Certificate certificate(String subject) throws Exception {
    var name = new X500Name(subject);
    var b =
        new JcaX509v3CertificateBuilder(
            name,
            BigInteger.valueOf(42),
            Date.from(Instant.now().minusSeconds(86400)),
            Date.from(Instant.now().plusSeconds(86400)),
            name,
            key.getPublic());
    return new JcaX509CertificateConverter()
        .getCertificate(
            b.build(new JcaContentSignerBuilder("SHA256withRSA").build(key.getPrivate())));
  }

  static byte[] original() throws Exception {
    try (var doc = new PDDocument();
        var out = new ByteArrayOutputStream()) {
      doc.addPage(new PDPage());
      doc.getDocumentInformation().setTitle(UUID.randomUUID().toString());
      doc.save(out);
      return out.toByteArray();
    }
  }

  static byte[] signed(byte[] bytes) throws Exception {
    return signed(bytes, cert, "Synthetic Test Person", null);
  }

  static byte[] signed(byte[] bytes, X509Certificate signingCert, String name, String reason)
      throws Exception {
    try (var doc = Loader.loadPDF(bytes);
        var out = new ByteArrayOutputStream()) {
      var sig = new PDSignature();
      sig.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
      sig.setSubFilter(PDSignature.SUBFILTER_ADBE_PKCS7_DETACHED);
      sig.setSignDate(Calendar.getInstance());
      sig.setName(name);
      if (reason != null) sig.setReason(reason);
      doc.addSignature(sig);
      var signing = doc.saveIncrementalForExternalSigning(out);
      byte[] data = signing.getContent().readAllBytes();
      var gen = new CMSSignedDataGenerator();
      var signer = new JcaContentSignerBuilder("SHA256withRSA").build(key.getPrivate());
      gen.addSignerInfoGenerator(
          new JcaSignerInfoGeneratorBuilder(new JcaDigestCalculatorProviderBuilder().build())
              .build(signer, signingCert));
      gen.addCertificates(new JcaCertStore(List.of(signingCert)));
      signing.setSignature(gen.generate(new CMSProcessableByteArray(data), false).getEncoded());
      return out.toByteArray();
    }
  }

  static CommonCertificateVerifier trusted() {
    return trusted(cert);
  }

  static CommonCertificateVerifier trusted(X509Certificate certificate) {
    var source = new CommonTrustedCertificateSource();
    source.addCertificate(new CertificateToken(certificate));
    var v = new CommonCertificateVerifier();
    v.setTrustedCertSources(source);
    return v;
  }

  static Validator.Identity identity() {
    return new Validator.Identity("Synthetic", "Test Person", PESEL);
  }

  @Test
  void unsigned() throws Exception {
    byte[] b = original();
    assertEquals("unsigned", Validator.validate(b, b, identity(), trusted()).status());
  }

  @Test
  void validAndMatching() throws Exception {
    byte[] a = original(), b = signed(a);
    assertTrue(Validator.sameDocument(a, b));
    var r = Validator.validate(a, b, identity(), trusted());
    assertEquals("verified", r.status(), r.toString());
  }

  @Test
  void otherPerson() throws Exception {
    byte[] a = original(), b = signed(a);
    var r =
        Validator.validate(
            a, b, new Validator.Identity("Other", "Person", "11111111111"), trusted());
    assertEquals("signer_mismatch", r.reason(), r.toString());
  }

  @Test
  void pzUsesPersonInSignedReasonAndNeverReturnsIdentifiers() throws Exception {
    // Synthetic seal, trusted ONLY by this test. No ministry signing key is used.
    var seal =
        certificate(
            "CN=Minister do spraw informatyzacji - pieczęć podpisu zaufanego,O=Ministerstwo"
                + " Cyfryzacji,C=PL");
    String reason =
        "Opatrzono pieczęcią ministra właściwego do spraw informatyzacji w imieniu: JAN TESTOWY,"
            + " PESEL: "
            + PESEL
            + ", PZ ID: synthetic-id";
    byte[] a = original(), b = signed(a, seal, "Incorrect Name", reason);
    var r = Validator.validate(a, b, identity(), trusted(seal));
    assertEquals("verified", r.status(), r.toString());
    assertEquals("JAN TESTOWY", r.signers().get(0).name());
    assertEquals("PZ", r.signers().get(0).qualification());
    assertFalse(r.toString().contains(PESEL));
    assertFalse(r.toString().contains("synthetic-id"));
    assertEquals(
        "signer_mismatch",
        Validator.validate(
                a, b, new Validator.Identity("Other", "Person", "11111111111"), trusted(seal))
            .reason());
    assertNotEquals(
        "verified", Validator.validate(a, b, identity(), new CommonCertificateVerifier()).status());
  }

  @Test
  void ordinarySignatureCannotClaimPzIdentityInReason() throws Exception {
    byte[] a = original(),
        b = signed(a, cert, "Jan Testowy", "w imieniu: JAN TESTOWY, PESEL: 11111111111");
    var r =
        Validator.validate(
            a, b, new Validator.Identity("Jan", "Testowy", "11111111111"), trusted());
    assertEquals("signer_mismatch", r.reason());
    assertNotEquals("PZ", r.signers().get(0).qualification());
  }

  @Test
  void untrusted() throws Exception {
    byte[] a = original(), b = signed(a);
    var r = Validator.validate(a, b, identity(), new CommonCertificateVerifier());
    assertNotEquals("verified", r.status());
  }

  @Test
  void replacedDocument() throws Exception {
    byte[] a = original(), other = original();
    assertFalse(Arrays.equals(a, other));
    assertEquals(
        "source_mismatch", Validator.validate(a, signed(other), identity(), trusted()).reason());
  }

  @Test
  void corruptedSignature() throws Exception {
    byte[] a = original(), b = signed(a);
    String text = new String(b, java.nio.charset.StandardCharsets.ISO_8859_1);
    int start = text.indexOf("/Contents <") + 11;
    assertTrue(start > 11);
    b[start + 1000] = (byte) (b[start + 1000] == '1' ? '2' : '1');
    var r = Validator.validate(a, b, identity(), trusted());
    assertNotEquals("verified", r.status());
  }

  @Test
  void changedPageAfterSigning() throws Exception {
    byte[] a = original(), b = signed(a);
    try (var doc = Loader.loadPDF(b);
        var out = new ByteArrayOutputStream()) {
      doc.addPage(new PDPage());
      doc.saveIncremental(out);
      assertFalse(Validator.sameDocument(a, out.toByteArray()));
    }
  }

  @Test
  void rejectsInternalAndUnrelatedHosts() {
    assertThrows(
        Exception.class, () -> SafeLoader.check(java.net.URI.create("http://127.0.0.1/x")));
    assertThrows(
        Exception.class, () -> SafeLoader.check(java.net.URI.create("https://evil.example/x")));
    assertThrows(
        Exception.class, () -> SafeLoader.check(java.net.URI.create("file:///etc/passwd")));
  }

  @Test
  void hmacBindsTimeAndBody() throws Exception {
    String time = String.valueOf(System.currentTimeMillis()), secret = "a".repeat(64);
    byte[] body = "{}".getBytes();
    String sig = HexFormat.of().formatHex(Server.hmac(secret, (time + ".{}").getBytes()));
    assertTrue(Server.authorized(secret, time, sig, body));
    assertFalse(Server.authorized(secret, time, sig, "[]".getBytes()));
    assertFalse(Server.authorized(secret, "1", sig, body));
  }
}
