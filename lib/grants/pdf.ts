import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, type PDFPage, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { storageSerials, PME2_FIELDS, type GrantData } from "./pme2";
type Field = {
  key: string;
  page: number;
  rect: [number, number, number, number];
};
type Template = { pages: number; fields: Field[] };
const asset = (file: string) =>
  readFile(path.join(process.cwd(), "assets/grants/pme2", file));
const choices = new Set([
  "scopeSet",
  "scopeStorage",
  "scopeHeat",
  "selfInstallationAnswer",
  "setIsland",
  "storageIsland",
  "heatAutoconsumption",
  "emsInverter",
  "emsController",
  "emsExternal",
  "cyberInformed",
  "etsiInformed",
]);
export class GrantPdfLayoutError extends Error {
  constructor(public field: string) {
    const sourceField = /^(set|storage)Serial\d+$/.test(field)
      ? "storageSerials"
      : field.startsWith("set")
        ? "storage" + field.slice(3)
        : field;
    const label =
      PME2_FIELDS.find((f) => f.key === sourceField)?.label ||
      "danych dokumentu";
    super(
      `Wartość pola „${label}” jest zbyt długa, aby czytelnie zmieściła się we wzorze PDF. Skróć ją przed generowaniem.`,
    );
  }
}
function lines(text: string, font: PDFFont, size: number, width: number) {
  const result: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (font.widthOfTextAtSize(word, size) > width) return null;
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        result.push(line);
        line = word;
      } else line = next;
    }
    result.push(line);
  }
  return result;
}
function fillText(page: PDFPage, font: PDFFont, value: string, field: Field) {
  if (!value) return;
  const [x, top, right, bottom] = field.rect,
    width = right - x,
    height = bottom - top;
  const text = value.normalize("NFC").toLocaleUpperCase("pl-PL");
  for (let size = 10; size >= 7; size -= 0.25) {
    const wrapped = lines(text, font, size, width),
      lineHeight = size * 1.12;
    const glyphHeight = size;
    if (
      wrapped &&
      (wrapped.length - 1) * lineHeight + glyphHeight + size * 0.15 <=
        height + 0.5
    ) {
      wrapped.forEach((line, i) =>
        page.drawText(line, {
          x,
          y: page.getHeight() - top - glyphHeight - i * lineHeight,
          size,
          font,
          color: rgb(0, 0, 0),
        }),
      );
      return;
    }
  }
  throw new GrantPdfLayoutError(field.key);
}
function choice(page: PDFPage, font: PDFFont, value: string, field: Field) {
  const [left, top, right] = field.rect,
    size = 10;
  const x = left + 6,
    y = page.getHeight() - top - 10;
  const width = font.widthOfTextAtSize("TAK", size),
    gap = 18,
    noX = x + width + gap;
  if (noX + font.widthOfTextAtSize("NIE", size) + 5 > right)
    throw new GrantPdfLayoutError(field.key);
  for (const [label, px] of [
    ["TAK", x],
    ["NIE", noX],
  ] as const) {
    page.drawText(label, { x: px, y, size, font });
    if (value.trim() === label)
      page.drawEllipse({
        x: px + font.widthOfTextAtSize(label, size) / 2,
        y: y + 3.5,
        xScale: font.widthOfTextAtSize(label, size) / 2 + 4,
        yScale: 7,
        borderWidth: 1.1,
        borderColor: rgb(0, 0, 0),
      });
  }
}
export async function fillGrantPdf(
  kind: string,
  values: Record<string, string>,
  data: GrantData,
) {
  const variant =
    kind === "protokol" &&
    ["set", "storage"].includes(data.storageType) &&
    storageSerials(data).length > 10
      ? `${kind}-${data.storageType}-extended`
      : kind;
  const [bytes, mapping, fontBytes] = await Promise.all([
    asset(`${variant}-blank.pdf`),
    asset("pdf-fields.json"),
    asset("Carlito-Bold.ttf"),
  ]);
  const template = (JSON.parse(mapping.toString()) as Record<string, Template>)[
    variant
  ];
  if (!template) throw new Error("Nie znaleziono wzoru PDF.");
  const pdf = await PDFDocument.load(bytes);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true }),
    pages = pdf.getPages();
  if (pages.length !== template.pages) throw new Error("Niezgodny wzór PDF.");
  for (const field of template.fields) {
    const page = pages[field.page],
      value = values[field.key] || "";
    if (
      [
        "contractorName",
        "contractorSignature",
        "contractorAddress",
        "contractorNipLabel",
      ].includes(field.key)
    ) {
      if (
        data.selfInstallation === "no" &&
        ["contractorName", "contractorSignature"].includes(field.key)
      ) {
        const image = await pdf.embedPng(
          await asset(
            field.key === "contractorName"
              ? "company-stamp.png"
              : "contractor-signature.png",
          ),
        );
        const [left, top, right, bottom] = field.rect;
        const scale = Math.min(
          (right - left) / image.width,
          (bottom - top) / image.height,
        );
        const width = image.width * scale,
          height = image.height * scale;
        page.drawImage(image, {
          x: left + (right - left - width) / 2,
          y: page.getHeight() - bottom + (bottom - top - height) / 2,
          width,
          height,
        });
      }
    } else if (["storageContractor", "heatContractor"].includes(field.key)) {
      const active =
        field.key === "storageContractor"
          ? data.storageType === "storage"
          : data.heatIncluded === "yes";
      const [x, top, right, bottom] = field.rect;
      fillText(
        page,
        font,
        `PODMIOT TRZECI — NIP\n${active && data.selfInstallation === "no" ? data.contractorNip : ""}\nMONTAŻ SAMODZIELNY`,
        { ...field, rect: [x + 12, top, right, bottom] },
      );
      for (const [offset, selected] of [
        [5, active && data.selfInstallation === "no"],
        [27.4, active && data.selfInstallation === "yes"],
      ] as const) {
        page.drawCircle({
          x: x + 5,
          y: page.getHeight() - top - offset,
          size: 3.5,
          borderWidth: 0.8,
          borderColor: rgb(0, 0, 0),
        });
        if (selected)
          page.drawCircle({
            x: x + 5,
            y: page.getHeight() - top - offset,
            size: 1.8,
            color: rgb(0, 0, 0),
          });
      }
    } else if (["storageSelf", "heatSelf"].includes(field.key)) continue;
    else if (choices.has(field.key)) choice(page, font, value, field);
    else if (field.key.endsWith("Mark") || /^heatType\d$/.test(field.key)) {
      const [x, top] = field.rect;
      page.drawCircle({
        x: x + 5,
        y: page.getHeight() - top - 5,
        size: 4,
        borderWidth: 0.8,
        borderColor: rgb(0, 0, 0),
      });
      if (value.includes("[X]"))
        page.drawCircle({
          x: x + 5,
          y: page.getHeight() - top - 5,
          size: 2,
          color: rgb(0, 0, 0),
        });
    } else fillText(page, font, value, field);
  }
  pdf.setTitle(
    {
      dnsh: "OŚWIADCZENIE DNSH — PME2",
      protokol: "PROTOKÓŁ ODBIORU — PME2",
      pelnomocnictwo: "PEŁNOMOCNICTWO — PME2",
    }[kind] || "PME2",
  );
  pdf.setAuthor("IdeaSol");
  pdf.setCreator("IdeaSol CRM");
  return Buffer.from(await pdf.save());
}
