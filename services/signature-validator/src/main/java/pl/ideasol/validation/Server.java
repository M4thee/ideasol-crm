package pl.ideasol.validation;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Authenticated controller. Every untrusted PDF is parsed in a bounded child JVM. */
public final class Server {
  static final ObjectMapper JSON = new ObjectMapper();
  static final int MAX_FILE = 20 * 1024 * 1024;
  static final Semaphore SLOTS = new Semaphore(2);

  public record Job(
      String originalUrl,
      String uploadedUrl,
      String sourceSha256,
      String uploadedSha256,
      Validator.Identity identity) {}

  static byte[] download(String value) throws Exception {
    URI uri = URI.create(value);
    String host = System.getenv("STORAGE_HOST");
    if (host == null
        || !"https".equals(uri.getScheme())
        || !host.equals(uri.getHost())
        || uri.getPort() != -1
        || uri.getUserInfo() != null
        || uri.getFragment() != null
        || !uri.getPath().startsWith("/storage/v1/object/sign/")) throw new SecurityException();
    var client =
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();
    var response =
        client.send(
            HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(20)).GET().build(),
            HttpResponse.BodyHandlers.ofInputStream());
    try (var stream = response.body()) {
      if (response.statusCode() != 200) throw new IllegalStateException();
      byte[] bytes = stream.readNBytes(MAX_FILE + 1);
      if (bytes.length > MAX_FILE
          || bytes.length < 5
          || !new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-"))
        throw new IllegalArgumentException();
      return bytes;
    }
  }

  static byte[] hmac(String secret, byte[] body) throws Exception {
    var mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    return mac.doFinal(body);
  }

  static boolean authorized(String secret, String time, String signature, byte[] body) {
    try {
      long stamp = Long.parseLong(time);
      if (Math.abs(System.currentTimeMillis() - stamp) > 120000
          || signature == null
          || !signature.matches("[a-f0-9]{64}")) return false;
      byte[] message = (time + ".").getBytes(StandardCharsets.UTF_8);
      byte[] signed = new byte[message.length + body.length];
      System.arraycopy(message, 0, signed, 0, message.length);
      System.arraycopy(body, 0, signed, message.length, body.length);
      return MessageDigest.isEqual(hmac(secret, signed), HexFormat.of().parseHex(signature));
    } catch (Exception e) {
      return false;
    }
  }

  public static void main(String[] args) throws Exception {
    if (args.length > 0 && args[0].equals("worker")) {
      try {
        Job j = JSON.readValue(System.in.readNBytes(16385), Job.class);
        byte[] original = download(j.originalUrl()), uploaded = download(j.uploadedUrl());
        if (!Validator.hash(original).equals(j.sourceSha256())
            || !Validator.hash(uploaded).equals(j.uploadedSha256())) throw new SecurityException();
        System.out.write(
            JSON.writeValueAsBytes(Validator.validate(original, uploaded, j.identity(), null)));
      } catch (Exception e) {
        System.out.write(
            "{\"status\":\"review\",\"reason\":\"verification_unavailable\"}"
                .getBytes(StandardCharsets.UTF_8));
      }
      return;
    }
    String secret = System.getenv("VALIDATOR_SECRET");
    if (secret == null || secret.length() < 48)
      throw new IllegalStateException("Missing validator configuration");
    var server =
        HttpServer.create(
            new InetSocketAddress(Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"))),
            16);
    server.setExecutor(Executors.newFixedThreadPool(4));
    server.createContext(
        "/health",
        ex -> {
          byte[] response = "{\"ok\":true}".getBytes();
          ex.sendResponseHeaders(200, response.length);
          ex.getResponseBody().write(response);
          ex.close();
        });
    server.createContext(
        "/verify",
        ex -> {
          int code = 503;
          byte[] response = "{\"error\":\"unavailable\"}".getBytes();
          boolean held = false;
          try {
            byte[] body = ex.getRequestBody().readNBytes(16385);
            if (!ex.getRequestMethod().equals("POST")
                || !ex.getRequestURI().getPath().equals("/verify")) {
              code = 404;
            } else if (body.length > 16384) {
              code = 413;
            } else if (!authorized(
                secret,
                ex.getRequestHeaders().getFirst("X-Validation-Time"),
                ex.getRequestHeaders().getFirst("X-Validation-Signature"),
                body)) {
              code = 401;
            } else if (!(held = SLOTS.tryAcquire())) {
              code = 429;
            } else {
              Process p =
                  new ProcessBuilder(
                          System.getProperty("java.home") + "/bin/java",
                          "-Xmx512m",
                          "-XX:MaxMetaspaceSize=192m",
                          "-cp",
                          System.getProperty("java.class.path"),
                          Server.class.getName(),
                          "worker")
                      .redirectError(ProcessBuilder.Redirect.DISCARD)
                      .start();
              try {
                p.getOutputStream().write(body);
                p.getOutputStream().close();
                // Output is small and contains only the sanitized status, never a document/report.
                if (p.waitFor(90, TimeUnit.SECONDS)) {
                  response = p.getInputStream().readNBytes(65536);
                  if (p.exitValue() == 0 && response.length > 0 && response.length < 65536)
                    code = 200;
                }
              } finally {
                p.destroyForcibly();
              }
            }
          } catch (Exception ignored) {
          } finally {
            if (held) SLOTS.release();
          }
          ex.getResponseHeaders().set("Content-Type", "application/json");
          ex.getResponseHeaders().set("Cache-Control", "no-store");
          ex.sendResponseHeaders(code, response.length);
          ex.getResponseBody().write(response);
          ex.close();
        });
    server.start();
  }
}
