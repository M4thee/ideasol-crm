# PME2 PDF assets

Runtime generation uses `lib/grants/pdf.ts` and pdf-lib. It does not need LibreOffice, Microsoft Graph conversion, or client software. The API returns the same PDFs that are later uploaded to OneDrive, with manifest SHA-256 verification before upload.

The retained `*-source.docx` files are the supplied official templates. `template-manifest.json` records their hashes and field mapping. `scripts/grants/prepare-pdf-templates.py` compiles the existing tokenized DOCX layouts using the bundled development LibreOffice, lxml and PyMuPDF (1.26.7). It renders temporary markers, records their page/cell coordinates, and removes only marker text. Blank PDFs and `pdf-fields.json` must be regenerated together when the template changes. The two extended protocol variants support up to 30 serial numbers in the original row pattern.

`Carlito-Bold.ttf` is a Calibri-compatible font, distributed under the included SIL Open Font License. Only inserted values are uppercased and bolded; the official wording is preserved. Oversized values fail generation rather than being clipped. TAK/NIE answers are circled according to the explicitly selected form values. No factual declaration is inferred.

The company stamp and contractor signature assets are isolated clips from the reference protocol supplied and authorized by the user. They contain no client data. Contractor address confirmed as ZŁOTA 23/101, 25-015 KIELCE, NIP 9592095104. These assets stay server-side, outside `public/`. They are applied to the contractor block and contractor signature field only when self-installation is explicitly `no`. Applicant signature fields remain empty.

Run `node --test test/grants.test.mjs test/grants-access.test.mjs` for generation, variants, permissions and delivery regressions. Samples are written to `tmp/dotacje/pdf-sample` with fictional data. Render and inspect every page after template/font/layout changes, including 30-module variants and self-installation. Historical DOCX packages must be regenerated before sending through the new PDF-only flow.
