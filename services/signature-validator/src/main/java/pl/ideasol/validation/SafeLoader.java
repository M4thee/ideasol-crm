package pl.ideasol.validation;

import eu.europa.esig.dss.model.DSSException;
import eu.europa.esig.dss.spi.client.http.DataLoader;
import java.net.*;
import java.net.http.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.util.*;
import javax.net.ssl.*;

/** Only certificate infrastructure can be contacted; uploaded PDF URLs never reach this loader. */
public final class SafeLoader implements DataLoader {
  private static SSLContext tlsContext() throws Exception {
    var factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    factory.init((KeyStore) null);
    var store = KeyStore.getInstance(KeyStore.getDefaultType());
    store.load(null, null);
    int index = 0;
    for (var manager : factory.getTrustManagers())
      if (manager instanceof X509TrustManager tm)
        for (var c : tm.getAcceptedIssuers()) store.setCertificateEntry("system-" + (index++), c);
    // Standard publicly trusted TLS root; absent in some JDK 17 trust stores. Never a
    // document-signing trust anchor.
    try (var in = SafeLoader.class.getResourceAsStream("/certum-tls-root.cer")) {
      store.setCertificateEntry(
          "certum-tls", CertificateFactory.getInstance("X.509").generateCertificate(in));
    }
    factory.init(store);
    var context = SSLContext.getInstance("TLS");
    context.init(null, factory.getTrustManagers(), null);
    return context;
  }

  private String contentType = "application/ocsp-request";
  private static final Set<String> DOMAINS =
      Set.of(
          "ec.europa.eu",
          "nccert.pl",
          "certum.pl",
          "unizeto.pl",
          "eurocert.pl",
          "kir.com.pl",
          "sigillum.pl",
          "pwpw.pl",
          "pz.gov.pl",
          "mswia.gov.pl",
          "ocsp-certum.com");

  static void check(URI u) {
    String h = u.getHost();
    if (h == null
        || !Set.of("http", "https").contains(u.getScheme())
        || u.getUserInfo() != null
        || (u.getPort() != -1 && u.getPort() != 80 && u.getPort() != 443)
        || DOMAINS.stream().noneMatch(d -> h.equals(d) || h.endsWith("." + d)))
      throw new DSSException("Certificate host refused");
    try {
      for (InetAddress ip : InetAddress.getAllByName(h))
        if (ip.isAnyLocalAddress()
            || ip.isLoopbackAddress()
            || ip.isLinkLocalAddress()
            || ip.isSiteLocalAddress()
            || ip.isMulticastAddress()) throw new DSSException("Private address refused");
    } catch (UnknownHostException e) {
      throw new DSSException("Certificate host unavailable");
    }
  }

  private byte[] request(String url, byte[] body) {
    try {
      URI u = URI.create(url);
      check(u);
      HttpRequest.Builder b = HttpRequest.newBuilder(u).timeout(Duration.ofSeconds(8));
      if (body != null)
        b.header("Content-Type", contentType).POST(HttpRequest.BodyPublishers.ofByteArray(body));
      var r =
          HttpClient.newBuilder()
              .sslContext(tlsContext())
              .connectTimeout(Duration.ofSeconds(5))
              .followRedirects(HttpClient.Redirect.NEVER)
              .build()
              .send(b.build(), HttpResponse.BodyHandlers.ofInputStream());
      try (var in = r.body()) {
        if (r.statusCode() == 403 && "http".equals(u.getScheme()) && u.getPort() == -1) {
          in.close();
          return request(
              new URI("https", u.getUserInfo(), u.getHost(), -1, u.getPath(), u.getQuery(), null)
                  .toString(),
              body);
        }
        if (r.statusCode() != 200) throw new DSSException("Certificate response unavailable");
        byte[] data = in.readNBytes(12 * 1024 * 1024 + 1);
        if (data.length > 12 * 1024 * 1024)
          throw new DSSException("Certificate response too large");
        return data;
      }
    } catch (Exception e) {
      throw new DSSException("Certificate verification data unavailable");
    }
  }

  public byte[] get(String u) {
    return request(u, null);
  }

  public byte[] post(String u, byte[] b) {
    return request(u, b);
  }

  public DataAndUrl get(List<String> urls) {
    for (String u : urls)
      try {
        return new DataAndUrl(u, get(u));
      } catch (Exception ignored) {
      }
    throw new DSSException("Certificate data unavailable");
  }

  public void setContentType(String t) {
    contentType = t;
  }
}
