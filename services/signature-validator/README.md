# Grant PDF signature validator

Private DSS 6.5.1 service for the IdeaSol grant portal. Client files are processed in memory in a bounded child JVM, never sent to public validation services. Only certificate/revocation infrastructure is contacted. Raw validation reports, PESEL and document contents are never logged or returned.

## Deployment

Create a separate Vercel Container project in the CRM team, connected to the same repository with root `services/signature-validator`. Region: London (`lhr1`). The service reads `PORT` (defaults to 8080). Allocate enough memory for the controller and two capped 512 MB child JVMs. The build runs the Java tests; failed tests prevent packaging.

- Service: `VALIDATOR_SECRET` (at least 48 random characters), `STORAGE_HOST` (exact Supabase hostname).
- CRM: `GRANT_SIGNATURE_VALIDATOR_URL`, `GRANT_SIGNATURE_VALIDATOR_SECRET` (same secret), existing `CRON_SECRET`.
- Production and preview credentials must be separate. No Supabase admin key is provided to this service.
- Apply `grants_signature_verification` migration before the CRM deployment.
- `/verify` requires HMAC-SHA256 of `timestamp + "." + body`, with `X-Validation-Time` and `X-Validation-Signature` headers. A request expires after two minutes.
- Download URLs are limited to signed-object paths on the configured Supabase host and expire after three minutes. Redirects are rejected.
- Health checks at `/health` expose no customer information.

Receipt queues a durable check and starts it using Next.js `after`. A protected cron recovers interrupted work. Claims use row locks and unique leases; late responses cannot overwrite a newer check. Three transient failures result in a visible manual-review status. Editors can explicitly retry, with rate limiting. View-only users cannot see documents or signer details.

## Verification policy

`verified` requires DSS `TOTAL_PASSED`, consistent PDF byte ranges, no prohibited post-signature changes, an original PDF preserved as an incremental revision, only permitted signature changes, and a matching identity number. Unknown trust, source mismatch or unconfirmed identity remains `review`. Self-signed/untrusted certificates never become verified. A cryptographically valid signature by another person stays valid at signature level but the document requires review.

Polish qualified trust providers are obtained from the current, XML-signature-validated Polish TSL linked by the EU LOTL. Both list signatures and expiry are checked. Non-Polish/unavailable trust paths fail closed to manual review. PZ identity is taken from the signed PDF Reason only when the verified seal belongs to the Ministry of Digital Affairs. Names and claimed signing times are displayed separately from the overall verification result. A claimed time is not presented as a trusted timestamp.

## Public certificates

These contain public keys only, never private signing keys.

- `eu-lotl-signer-0.cer`: EU LOTL XML signer obtained from `https://ec.europa.eu/tools/lotl/eu-lotl.xml`, 2026-12-11. SHA-256 `e0a620fbb6747362bb933ac44169d676a553444716cf5f31605f12a22b8396b1`. Rotation must be verified against the European Commission's official LOTL publication before changing this anchor. Expired/rotated lists are not silently trusted.
- `certum-tls-root.cer`: standard Certum TLS root, downloaded from `https://repository.certum.pl/ctrca.cer`, SHA-256 `fe7696573855773e37a95e7ad4d9cc96c30157c15d31765ba9b15704e1ae78fd`, verified against `https://www.certum.eu/en/cert_expertise_root_certificates/`. Used solely for TLS downloads to allowlisted certificate infrastructure when missing from the JDK trust store. This is **not** a document-signing trust anchor.

## Tests

`mvn test` generates fictitious PDFs and certificates in memory. Test-only trust injection is not exposed by the HTTP service. Never add customer files or signing keys to the repository. CRM tests: `node --test test/grants-signatures.test.mjs test/grants-signature-ui.test.mjs test/grants-portal.test.mjs test/grants-access.test.mjs test/grants-archive-retry.test.mjs`.
