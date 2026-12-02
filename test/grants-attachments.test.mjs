import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { unzipSync, strFromU8 } from "fflate";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/"))
      return next(
        new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href,
        context,
      );
    if (
      specifier.startsWith(".") &&
      context.parentURL?.endsWith(".ts") &&
      !/\.[a-z]+$/i.test(specifier)
    )
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".ts") && !url.includes("/node_modules/"))
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.GRANTS_SECRET_KEY = "12".repeat(32);

const { PDFDocument, rgb } = await import("pdf-lib");
const { default: sharp } = await import("sharp");
const { attachmentPdf } = await import("../lib/grants/attachment-pdf.ts");
const {
  uploadTicket,
  sealUploadTicket,
  openUploadTicket,
  assertAttachmentEditable,
} = await import("../lib/grants/attachment-upload.ts");
const { storageReference } = await import(
  "../lib/grants/attachment-catalog.ts"
);
const { grantEmailHistory, confirmGrantDelivery } = await import(
  "../lib/grants/delivery-history.ts"
);
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const c = {
  id: "00000000-0000-4000-8000-000000000001",
  version: 2,
  status: "draft",
  supporting_revision: 4,
  client_id: "client",
};
const files = [{ name: "faktura.pdf", size: 1024 }];
test("upload jest związany ze sprawą, użytkownikiem i rewizją; bez niebezpiecznych plików", () => {
  const t = uploadTicket(c, "actor", "invoices", files),
    sealed = sealUploadTicket(t);
  assert.equal(
    openUploadTicket(sealed, c, "actor").files[0].type,
    "application/pdf",
  );
  assert.throws(() => openUploadTicket(sealed, c, "other"));
  assert.throws(() => openUploadTicket(sealed, { ...c, id: "other" }, "actor"));
  assert.throws(() =>
    openUploadTicket(sealUploadTicket({ ...t, expires: 0 }), c, "actor"),
  );
  assert.throws(() => uploadTicket(c, "actor", "photos", files));
  assert.throws(() =>
    uploadTicket(c, "actor", "invoices", [{ name: "page.html", size: 100 }]),
  );
  assert.throws(() =>
    uploadTicket(c, "actor", "bank", [
      { name: "x.pdf", size: 21 * 1024 * 1024 },
    ]),
  );
  assert.throws(() =>
    uploadTicket(
      c,
      "actor",
      "bank",
      Array.from({ length: 31 }, () => files[0]),
    ),
  );
  assert.throws(() => assertAttachmentEditable(c, 3, 2));
  assert.throws(() =>
    assertAttachmentEditable({ ...c, status: "sending" }, 4, 2),
  );
  assert.throws(() => assertAttachmentEditable(c, 4, 1));
});
async function sample(w, label) {
  const d = await PDFDocument.create();
  const p = d.addPage([w, 300]);
  p.drawText(label, { x: 20, y: 230, size: 14, color: rgb(0.1, 0.2, 0.3) });
  return Buffer.from(await d.save());
}
test("scalanie zachowuje kolejność i strony, pojedynczy PDF pozostaje identyczny", async () => {
  const a = await sample(250, "FAKTURA ZALICZKOWA"),
    b = await sample(400, "FAKTURA KONCOWA");
  const inputs = [
    { name: "zaliczka.pdf", type: "application/pdf", bytes: a },
    { name: "koncowa.pdf", type: "application/pdf", bytes: b },
  ];
  const merged = await attachmentPdf("invoices", inputs),
    pdf = await PDFDocument.load(merged.bytes);
  assert.equal(merged.pages, 2);
  assert.deepEqual(
    pdf.getPages().map((p) => p.getWidth()),
    [250, 400],
  );
  assert.deepEqual((await attachmentPdf("osd", [inputs[0]])).bytes, a);
  mkdirSync("tmp/dotacje/attachment-test", { recursive: true });
  writeFileSync("tmp/dotacje/attachment-test/01-FAKTURA.pdf", merged.bytes);
  await assert.rejects(
    attachmentPdf("osd", [
      {
        name: "bad.pdf",
        type: "application/pdf",
        bytes: Buffer.from("<html>bad</html>"),
      },
    ]),
  );
  await assert.rejects(attachmentPdf("photos", inputs));
});
test("zdjęcia trafiają na osobne strony bez obcinania i z poprawną orientacją", async () => {
  const svg = Buffer.from(
    '<svg width="1200" height="800"><rect width="1200" height="800" fill="#d5eee7"/><rect x="50" y="50" width="1100" height="700" fill="none" stroke="#147a63" stroke-width="12"/><text x="80" y="400" font-size="80">TEST INSTALACJI</text></svg>',
  );
  const a = await sharp(svg).jpeg().toBuffer(),
    b = await sharp(svg).rotate(90).png().toBuffer();
  const result = await attachmentPdf("photos", [
    { name: "poziom.jpg", type: "image/jpeg", bytes: a },
    { name: "pion.png", type: "image/png", bytes: b },
  ]);
  const pdf = await PDFDocument.load(result.bytes);
  assert.equal(result.pages, 2);
  assert(pdf.getPage(0).getWidth() > pdf.getPage(0).getHeight());
  assert(pdf.getPage(1).getWidth() < pdf.getPage(1).getHeight());
  writeFileSync(
    "tmp/dotacje/attachment-test/05-DOKUMENTACJA FOTOGRAFICZNA.pdf",
    result.bytes,
  );
  writeFileSync("tmp/dotacje/attachment-test/foto.jpg", a);
});
test("karta urządzenia pochodzi ze sprzedaży; wpis maila nie udostępnia linku dokumentów", () => {
  assert.deepEqual(
    storageReference({
      energy_storage: "Nazwa",
      offer_data: { form: { storage: "code" } },
    }),
    { name: "Nazwa", code: "code", url: "" },
  );
  const url = "https://ideasolpv-my.sharepoint.com/:f:/test?e=abc";
  const history = grantEmailHistory("test@example.invalid", url);
  assert(history.includes("dotacje@ideasol.pl"));
  assert(history.includes("[link do dokumentów w zakładce Dotacje]"));
  assert(!history.includes(url));
});
test("potwierdzenie SMS nie przekazuje hasła ani załączników do historii", async () => {
  const old = supabaseAdmin.rpc;
  let params;
  supabaseAdmin.rpc = async (name, p) => {
    assert.equal(name, "confirm_grant_delivery");
    params = p;
    return { error: null };
  };
  try {
    await confirmGrantDelivery({
      caseId: c.id,
      version: 2,
      channel: "sms",
      providerId: "provider",
      actorId: "actor",
      sentAt: "2026-12-02T14:00:00Z",
      description: "SECRET-MUST-NOT-BE-STORED",
    });
    assert.equal(params.p_description, "");
    assert.equal(params.p_sent_at, "2026-12-02T14:00:00Z");
    assert(!JSON.stringify(params).includes("SECRET"));
  } finally {
    supabaseAdmin.rpc = old;
  }
});
