import { randomBytes } from "node:crypto";
import { encryptPDF } from "@pdfsmaller/pdf-encrypt";
import type { Kind } from "./model";

export function encryptedPdf(buffer: Uint8Array) {
  const raw = Buffer.from(buffer).toString("latin1");
  return raw.startsWith("%PDF-") && /\/Encrypt\s+\d+\s+\d+\s+R/.test(raw);
}
// Only a PDF returned for an issued document may be archived by the provider adapter.
export async function protectIssuedCopy(
  pdf: Uint8Array,
  firstBuyerPesel: string,
) {
  const p = firstBuyerPesel.trim();
  const sum = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3, 1].reduce(
    (n, k, i) => n + k * Number(p[i]),
    0,
  );
  if (!/^\d{11}$/.test(p) || sum % 10 !== 0 || /^0+$/.test(p))
    throw new Error("Sprawdź PESEL klienta 1.");
  const protectedPdf = await encryptPDF(pdf, p.slice(-5), {
    ownerPassword: randomBytes(24).toString("hex"),
    algorithm: "AES-256",
    allowPrinting: true,
    allowModifying: false,
  });
  if (!encryptedPdf(protectedPdf))
    throw new Error("Nie udało się zabezpieczyć faktury.");
  return Buffer.from(protectedPdf).toString("base64");
}

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
export function invoiceMessage(
  kind: Kind,
  contract: string,
  buyerLabel: string,
) {
  const label = {
    advance: { subject: "Faktura zaliczkowa", object: "fakturę zaliczkową" },
    final: { subject: "Faktura", object: "fakturę" },
    correction: { subject: "Faktura korygująca", object: "fakturę korygującą" },
  }[kind];
  if (
    !label ||
    !contract.trim() ||
    /[\r\n]/.test(contract) ||
    !buyerLabel.trim()
  )
    throw new Error("Sprawdź dane umowy.");
  const lead = "w załączeniu przesyłamy " + label.object + " do umowy";
  const password =
    "hasłem, którym jest 5 ostatnich cyfr numeru PESEL " +
    (buyerLabel.startsWith("Pani ") ? "nabywczyni" : "nabywcy");
  return {
    subject: label.subject + " do umowy " + contract,
    text: `Dzień dobry,\n\n${lead} ${contract}.\nDokument zabezpieczony jest ${password} – ${buyerLabel}\n\nZ pozdrowieniami,\nZespół IdeaSol`,
    html: `<p>Dzień dobry,</p><p>${lead} <strong>${escape(contract)}.</strong><br>Dokument zabezpieczony jest <strong>${password}</strong> – ${escape(buyerLabel)}</p><p>Z pozdrowieniami,<br>Zespół IdeaSol</p>`,
  };
}
