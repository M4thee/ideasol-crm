import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { GrantError } from "./auth";
import {
  MAX_ATTACHMENT_FILE,
  MAX_ATTACHMENT_TOTAL,
  MAX_ATTACHMENT_FILES,
  type AttachmentKind,
} from "./attachment-spec";
export type PdfInput = { name: string; type: string; bytes: Buffer };
// Accept 108/200 MP phone photos while retaining a bounded decoder input.
const MAX_IMAGE_PIXELS = 240_000_000;
export async function attachmentPdf(kind: AttachmentKind, inputs: PdfInput[]) {
  if (!inputs.length || inputs.length > MAX_ATTACHMENT_FILES)
    throw new GrantError("Wybierz od 1 do 30 plików.", 422);
  if (
    inputs.some(
      (f) => !f.bytes.length || f.bytes.length > MAX_ATTACHMENT_FILE,
    ) ||
    inputs.reduce((n, f) => n + f.bytes.length, 0) > MAX_ATTACHMENT_TOTAL
  )
    throw new GrantError(
      "Maksymalnie 20 MB na plik i 80 MB w jednej sekcji.",
      413,
    );
  const output = await PDFDocument.create();
  for (const file of inputs) {
    if (file.type === "application/pdf") {
      if (kind === "photos")
        throw new GrantError(
          "W dokumentacji fotograficznej wybierz zdjęcia JPG, PNG lub WebP.",
          422,
        );
      if (file.bytes.subarray(0, 5).toString() !== "%PDF-")
        throw new GrantError(
          `Plik „${file.name}” nie jest poprawnym PDF.`,
          422,
        );
      let pdf: PDFDocument;
      try {
        pdf = await PDFDocument.load(file.bytes, { updateMetadata: false });
      } catch {
        throw new GrantError(
          `Nie można odczytać „${file.name}”. Wybierz poprawny PDF bez hasła.`,
          422,
        );
      }
      if (
        !pdf.getPageCount() ||
        output.getPageCount() + pdf.getPageCount() > 200
      )
        throw new GrantError("Sekcja może zawierać od 1 do 200 stron.", 422);
      // A single PDF is kept byte-for-byte, including any existing signatures.
      if (inputs.length === 1)
        return { bytes: file.bytes, pages: pdf.getPageCount() };
      (await output.copyPages(pdf, pdf.getPageIndices())).forEach((p) =>
        output.addPage(p),
      );
    } else {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw new GrantError("Obsługiwane pliki: PDF, JPG, PNG i WebP.", 422);
      let jpeg: Buffer;
      try {
        const img = sharp(file.bytes, {
          limitInputPixels: MAX_IMAGE_PIXELS,
          animated: false,
        });
        const meta = await img.metadata();
        if (!["jpeg", "png", "webp"].includes(meta.format || ""))
          throw new Error();
        jpeg = await img
          .rotate()
          .resize({
            width: 2200,
            height: 2200,
            fit: "inside",
            withoutEnlargement: true,
          })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 85 })
          .toBuffer();
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("Input image exceeds pixel limit")
        )
          throw new GrantError(
            `Zdjęcie „${file.name}” ma zbyt dużą rozdzielczość. Maksymalnie 240 megapikseli. Zmniejsz zdjęcie i dodaj je ponownie.`,
            413,
          );
        throw new GrantError(
          `Nie można odczytać zdjęcia „${file.name}”. Plik może być uszkodzony lub niekompletny. Dodaj poprawne zdjęcie JPG, PNG lub WebP.`,
          422,
        );
      }
      const image = await output.embedJpg(jpeg);
      const landscape = image.width > image.height;
      const page = output.addPage(
        landscape ? [841.89, 595.28] : [595.28, 841.89],
      );
      const { width, height } = page.getSize();
      const scale = Math.min(
        (width - 48) / image.width,
        (height - 48) / image.height,
      );
      page.drawImage(image, {
        x: (width - image.width * scale) / 2,
        y: (height - image.height * scale) / 2,
        width: image.width * scale,
        height: image.height * scale,
      });
    }
  }
  output.setCreator("IdeaSol CRM");
  const bytes = Buffer.from(await output.save());
  if (bytes.length > MAX_ATTACHMENT_FILE)
    throw new GrantError(
      "Gotowy PDF przekracza 20 MB. Zmniejsz pliki źródłowe.",
      413,
    );
  return { bytes, pages: output.getPageCount() };
}
