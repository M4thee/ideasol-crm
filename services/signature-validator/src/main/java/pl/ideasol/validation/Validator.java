package pl.ideasol.validation;

import eu.europa.esig.dss.diagnostic.SignatureWrapper;
import eu.europa.esig.dss.model.*;
import eu.europa.esig.dss.pades.validation.PDFDocumentValidator;
import eu.europa.esig.dss.pdf.modifications.DefaultPdfObjectModificationsFinder;
import eu.europa.esig.dss.pdf.pdfbox.PdfBoxDocumentReader;
import eu.europa.esig.dss.service.crl.OnlineCRLSource;
import eu.europa.esig.dss.service.http.commons.FileCacheDataLoader;
import eu.europa.esig.dss.service.ocsp.OnlineOCSPSource;
import eu.europa.esig.dss.spi.DSSUtils;
import eu.europa.esig.dss.spi.tsl.TrustedListsCertificateSource;
import eu.europa.esig.dss.spi.validation.CommonCertificateVerifier;
import eu.europa.esig.dss.spi.x509.*;
import eu.europa.esig.dss.tsl.function.TLPredicateFactory;
import eu.europa.esig.dss.tsl.job.TLValidationJob;
import eu.europa.esig.dss.tsl.source.LOTLSource;
import eu.europa.esig.dss.tsl.sync.ExpirationAndSignatureCheckStrategy;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.time.Instant;
import java.util.*;
import java.util.regex.*;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;

public final class Validator {
  public record Result(
      String status,
      String reason,
      String checkedAt,
      String engine,
      String sourceSha256,
      String uploadedSha256,
      int signatureCount,
      List<Signer> signers) {}

  public record Signer(
      String name, String signedAt, String indication, String qualification, String identity) {}

  public record Identity(String firstName, String lastName, String pesel) {}

  static String hash(byte[] b) throws Exception {
    return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
  }

  static String norm(String v) {
    return Normalizer.normalize(v == null ? "" : v, Normalizer.Form.NFD)
        .replaceAll("\\p{M}", "")
        .replace('Ł', 'L')
        .replace('ł', 'l')
        .toUpperCase(Locale.ROOT)
        .replaceAll("[^A-Z0-9]", "");
  }

  static Result result(
      String status, String reason, byte[] original, byte[] upload, int count, List<Signer> signers)
      throws Exception {
    return new Result(
        status,
        reason,
        Instant.now().toString(),
        "DSS 6.5.1 / IdeaSol 1",
        hash(original),
        hash(upload),
        count,
        signers);
  }

  static CommonCertificateVerifier productionVerifier() throws Exception {
    var trusted = new TrustedListsCertificateSource();
    var lotlSigners = new CommonTrustedCertificateSource();
    try (var in = Validator.class.getResourceAsStream("/eu-lotl-signer-0.cer")) {
      lotlSigners.addCertificate(DSSUtils.loadCertificate(in));
    }
    var source = new LOTLSource();
    source.setUrl("https://ec.europa.eu/tools/lotl/eu-lotl.xml");
    source.setCertificateSource(lotlSigners);
    source.setTlPredicate(TLPredicateFactory.createEUTLCountryCodePredicate("PL"));
    var cache = Files.createTempDirectory("dss-trust-");
    var loader = new FileCacheDataLoader(new SafeLoader());
    loader.setFileCacheDirectory(cache.toFile());
    loader.setCacheExpirationTime(0);
    var job = new TLValidationJob();
    job.setListOfTrustedListSources(source);
    job.setTrustedListCertificateSource(trusted);
    job.setOnlineDataLoader(loader);
    job.setOfflineDataLoader(loader);
    job.setSynchronizationStrategy(new ExpirationAndSignatureCheckStrategy());
    var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
    job.setExecutorService(executor);
    try {
      job.onlineRefresh();
    } finally {
      executor.shutdownNow();
      try (var files = Files.walk(cache)) {
        files
            .sorted(Comparator.reverseOrder())
            .forEach(
                p -> {
                  try {
                    Files.delete(p);
                  } catch (Exception ignored) {
                  }
                });
      }
    }
    if (trusted.getCertificates().isEmpty())
      throw new IllegalStateException("Trust list unavailable");
    var verifier = new CommonCertificateVerifier();
    verifier.setTrustedCertSources(trusted);
    verifier.setOcspSource(new OnlineOCSPSource(new SafeLoader()));
    verifier.setCrlSource(new OnlineCRLSource(new SafeLoader()));
    verifier.setCheckRevocationForUntrustedChains(false);
    verifier.setAIASource(new eu.europa.esig.dss.spi.x509.aia.DefaultAIASource(new SafeLoader()));
    return verifier;
  }

  /** Structural comparison, in addition to the signed revision's cryptographic validation. */
  static boolean sameDocument(byte[] original, byte[] upload) throws Exception {
    if (upload.length <= original.length
        || !Arrays.equals(original, Arrays.copyOf(upload, original.length))) return false;
    try (var a = new PdfBoxDocumentReader(new InMemoryDocument(original));
        var b = new PdfBoxDocumentReader(new InMemoryDocument(upload))) {
      if (a.getNumberOfPages() != b.getNumberOfPages() || a.getNumberOfPages() > 30) return false;
      var form = b.getPDDocument().getDocumentCatalog().getAcroForm(null);
      if (form != null)
        for (var field : form.getFieldTree())
          if (!(field instanceof PDSignatureField)) return false;
      var finder = new DefaultPdfObjectModificationsFinder();
      finder.setLaxNumericComparison(false);
      finder.setMaximumObjectVerificationDeepness(100);
      var changes = finder.find(a, b);
      boolean onlyNewSignatureForm =
          changes.getUndefinedChanges().stream()
              .allMatch(
                  m ->
                      m.getActionType().name().equals("CREATION")
                          && m.getObjectTree().toString().equals("/Catalog /AcroForm")
                          && form != null
                          && form.getCOSObject().keySet().stream()
                              .allMatch(k -> Set.of("Fields", "SigFlags").contains(k.getName())));
      return onlyNewSignatureForm && changes.getAnnotCreationChanges().isEmpty();
    }
  }

  static boolean isPz(SignatureWrapper sig) {
    var cert = sig.getSigningCertificate();
    if (cert == null) return false;
    String cn = norm(cert.getCommonName()), org = norm(cert.getOrganizationName());
    return org.equals("MINISTERSTWOCYFRYZACJI")
        && (cn.equals("MINISTERDOSPRAWINFORMATYZACJIPIECZECPODPISUZAUFANEGO")
            || cn.equals("MINISTERCYFRYZACJI"))
        && sig.getReason() != null
        && sig.getReason().toLowerCase(Locale.ROOT).contains("w imieniu:");
  }

  static String identity(SignatureWrapper sig, Identity expected) {
    var cert = sig.getSigningCertificate();
    if (cert == null) return "unknown";
    String person = null;
    if (isPz(sig)) {
      String signedName = sig.getReason();
      if (signedName != null && signedName.toLowerCase(Locale.ROOT).contains("w imieniu:")) {
        var m =
            Pattern.compile("PESEL\\s*:\\s*(\\d{11})(?!\\d)", Pattern.CASE_INSENSITIVE)
                .matcher(signedName);
        if (m.find()) person = m.group(1);
      }
    } else {
      String serial = cert.getSubjectSerialNumber();
      if (serial != null) {
        var m =
            Pattern.compile("^(?:PNOPL-|PESEL[: -]?)(\\d{11})$", Pattern.CASE_INSENSITIVE)
                .matcher(serial);
        if (m.matches()) person = m.group(1);
      }
    }
    if (person != null && expected.pesel() != null && expected.pesel().matches("\\d{11}"))
      return person.equals(expected.pesel()) ? "match" : "mismatch";
    return "unknown";
  }

  public static Result validate(
      byte[] original, byte[] upload, Identity expected, CommonCertificateVerifier supplied)
      throws Exception {
    int count;
    try (var reader = new PdfBoxDocumentReader(new InMemoryDocument(upload))) {
      count = reader.getPDDocument().getSignatureDictionaries().size();
    }
    if (count == 0) return result("unsigned", "no_signature", original, upload, 0, List.of());
    if (count > 8) return result("review", "too_many_signatures", original, upload, 8, List.of());
    var validator = new PDFDocumentValidator(new InMemoryDocument(upload, "document.pdf"));
    boolean originalMatches = sameDocument(original, upload);
    validator.setCertificateVerifier(supplied != null ? supplied : productionVerifier());
    var reports = validator.validateDocument();
    var simple = reports.getSimpleReport();
    var diagnostic = reports.getDiagnosticData();
    var signers = new ArrayList<Signer>();
    boolean invalid = false, uncertain = false, matching = false, mismatch = false;
    for (String id : simple.getSignatureIdList()) {
      var s = diagnostic.getSignatureById(id);
      String indication = simple.getIndication(id).name();
      String match = identity(s, expected);
      boolean covered = s.isSignatureByteRangeValid() && s.isPdfSignatureDictionaryConsistent();
      boolean unchanged =
          s.getPdfUndefinedChanges().isEmpty() && s.getPdfAnnotationChanges().isEmpty();
      if (indication.equals("TOTAL_FAILED") || !covered || !unchanged) invalid = true;
      else if (!indication.equals("TOTAL_PASSED")) uncertain = true;
      if (indication.equals("TOTAL_PASSED") && covered && unchanged) {
        matching |= match.equals("match");
        mismatch |= match.equals("mismatch");
      }
      boolean pz = isPz(s);
      // The PZ seal identifies a ministry. The represented person is recorded in its signed Reason.
      String name =
          pz ? s.getReason() : Optional.ofNullable(simple.getSignedBy(id)).orElse("Podpisujący");
      // Reports returned to CRM never contain PESEL or the raw PZ identifier.
      name =
          name.replaceAll("(?is)^.*w imieniu:\\s*", "")
              .replaceAll("(?is),?\\s*(?:PESEL|PZ\\s*ID)\\s*:.*$", "")
              .trim();
      name = name.replaceAll("\\d{11}", "[ukryte]");
      if (name.length() > 160) name = name.substring(0, 160);
      signers.add(
          new Signer(
              name,
              simple.getSigningTime(id) == null
                  ? null
                  : simple.getSigningTime(id).toInstant().toString(),
              indication,
              pz && indication.equals("TOTAL_PASSED")
                  ? "PZ"
                  : String.valueOf(simple.getSignatureQualification(id)),
              match));
    }
    if (invalid)
      return result("invalid", "invalid_signature", original, upload, signers.size(), signers);
    if (!originalMatches)
      return result("review", "source_mismatch", original, upload, signers.size(), signers);
    if (uncertain)
      return result("review", "trust_unconfirmed", original, upload, signers.size(), signers);
    if (!matching)
      return result(
          "review",
          mismatch ? "signer_mismatch" : "identity_unconfirmed",
          original,
          upload,
          signers.size(),
          signers);
    return result("verified", "verified", original, upload, signers.size(), signers);
  }
}
