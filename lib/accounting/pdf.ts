import { readFile } from "node:fs/promises";
import path from "node:path";
import { degrees, PDFDocument, rgb, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { invoiceBanks } from "./banks";
import {
  cents,
  decimal,
  lineAllocation,
  series,
  totals,
  vatFromGross,
  sumTaxRows,
  finalSettlement,
  type Invoice,
  type Payment,
  type InvoiceDraft,
} from "./model";

const units = [
  "",
  "jeden",
  "dwa",
  "trzy",
  "cztery",
  "pięć",
  "sześć",
  "siedem",
  "osiem",
  "dziewięć",
];
const teens = [
  "dziesięć",
  "jedenaście",
  "dwanaście",
  "trzynaście",
  "czternaście",
  "piętnaście",
  "szesnaście",
  "siedemnaście",
  "osiemnaście",
  "dziewiętnaście",
];
const tens = [
  "",
  "",
  "dwadzieścia",
  "trzydzieści",
  "czterdzieści",
  "pięćdziesiąt",
  "sześćdziesiąt",
  "siedemdziesiąt",
  "osiemdziesiąt",
  "dziewięćdziesiąt",
];
const hundreds = [
  "",
  "sto",
  "dwieście",
  "trzysta",
  "czterysta",
  "pięćset",
  "sześćset",
  "siedemset",
  "osiemset",
  "dziewięćset",
];
function words(value: number) {
  const n = Math.floor(Math.abs(value) / 100);
  const blocks = [
    ["", "", ""],
    ["tysiąc", "tysiące", "tysięcy"],
    ["milion", "miliony", "milionów"],
    ["miliard", "miliardy", "miliardów"],
  ];
  const parts: string[] = [];
  if (value < 0) parts.push("minus");
  if (!n) parts.push("zero");
  for (let i = 3; i >= 0; i--) {
    const k = Math.floor(n / 1000 ** i) % 1000;
    if (!k) continue;
    const d = k % 10,
      t = Math.floor(k / 10) % 10;
    if (k !== 1 || !i)
      parts.push(
        hundreds[Math.floor(k / 100)],
        t === 1 ? teens[d] : tens[t],
        t === 1 ? "" : units[d],
      );
    parts.push(blocks[i][k === 1 ? 0 : t !== 1 && d >= 2 && d <= 4 ? 1 : 2]);
  }
  return (
    parts.filter(Boolean).join(" ") +
    " " +
    String(Math.abs(value) % 100).padStart(2, "0") +
    "/100 PLN"
  );
}
const fmt = (n: number) =>
  decimal(n)
    .replace(/\B(?=(\d{3})+,)/g, " ")
    .replace(/(\d)(?=\d{3} )/g, "$1 ");
const blue = rgb(0.005, 0.36, 0.68),
  orange = rgb(1, 0.56, 0),
  green = rgb(0, 0.47, 0.25),
  ink = rgb(0.08, 0.16, 0.24),
  gray = rgb(0.29, 0.35, 0.4),
  rule = rgb(0.81, 0.85, 0.89);
const asset = (file: string) => readFile(path.join(process.cwd(), file));
const size: [number, number] = [595.28, 841.89];
const [W, H] = size;
const L = 32,
  R = W - L,
  M = 298;
const title = {
  advance: "Faktura zaliczkowa",
  final: "Faktura",
  correction: "Faktura korygująca",
};
export async function renderInvoicePreview(
  d: InvoiceDraft,
  options: {
    invoices: Invoice[];
    payments: Payment[];
    correctionNumber?: string;
    example?: boolean;
    trial?: boolean;
    trialNumber?: string;
  },
) {
  const doc = await PDFDocument.create();
  doc.setTitle("IdeaSol · Podgląd faktury · Szkic");
  doc.registerFontkit(fontkit);
  const [reg, bold, logo] = await Promise.all([
    asset("public/fonts/DejaVuSans.ttf").then((f) =>
      doc.embedFont(f, { subset: false }),
    ),
    asset("assets/grants/pme2/Carlito-Bold.ttf").then((f) =>
      doc.embedFont(f, { subset: true }),
    ),
    asset("public/brand/ideasol-portal.png").then((f) => doc.embedPng(f)),
  ]);
  let page = doc.addPage(size);
  const text = (
    s: string,
    x: number,
    top: number,
    pt = 9,
    font: PDFFont = reg,
    color = ink,
    right = false,
    width = 540,
  ) => {
    const sz = Math.min(
      pt,
      (pt * width) / Math.max(1, font.widthOfTextAtSize(s, pt)),
    );
    page.drawText(s, {
      x: right ? x - font.widthOfTextAtSize(s, sz) : x,
      y: H - top - sz,
      size: sz,
      font,
      color,
    });
  };
  const line = (
    x: number,
    y: number,
    x2: number,
    y2: number,
    color = rule,
    thickness = 0.55,
  ) =>
    page.drawLine({
      start: { x, y: H - y },
      end: { x: x2, y: H - y2 },
      color,
      thickness,
    });
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    border = blue,
    r = 8,
  ) => {
    page.drawSvgPath(
      `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`,
      { x, y: H - y, borderColor: border, borderWidth: 1 },
    );
  };
  function wrap(s: string, w: number, pt: number, font = reg) {
    const rows: string[] = [];
    for (const paragraph of s.split(/\r?\n/)) {
      let row = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if (row && font.widthOfTextAtSize(row + " " + word, pt) > w) {
          rows.push(row);
          row = "";
        }
        if (row) row += " ";
        for (const letter of word) {
          if (font.widthOfTextAtSize(row + letter, pt) > w) {
            rows.push(row);
            row = "";
          }
          row += letter;
        }
      }
      if (row) rows.push(row);
    }
    return rows;
  }
  const paid = d.kind === "advance" && d.mode === "paid";
  const receiptDate = paid
    ? options.payments.find((p) => p.id === d.paymentId)?.paid_at
    : undefined;
  if (paid && !receiptDate) throw new Error("Brak powiązanej wpłaty.");
  const sum = totals(d.lines);
  const gross = d.kind === "advance" ? cents(d.amount) : sum?.gross;
  if (!sum || !Number.isSafeInteger(gross) || gross == null)
    throw new Error("Niepełne kwoty");
  const lines = lineAllocation(d.lines, gross);
  const tax = totals(lines)!;
  const { net, vat } = sumTaxRows(tax.rows);
  const settlement =
    d.kind === "final"
      ? finalSettlement(sum, options.invoices, options.payments, d.issueDate)
      : null;
  if (settlement && "error" in settlement) throw new Error(settlement.error);
  const left = settlement?.due ?? (paid ? 0 : gross);
  const issueLabel =
    series[d.kind] +
    "/…/" +
    d.issueDate.slice(5, 7) +
    "/" +
    d.issueDate.slice(0, 4);
  function header() {
    page.drawImage(logo, { x: 85, y: H - 101, width: 82, height: 80.4 });
    text(title[d.kind] + " nr", M, 26, 21, bold, blue);
    text(options.trialNumber ?? issueLabel, M, 47, 19, bold, ink);
    text(options.trial ? "TEST" : "SZKIC", R, 30, 10, bold, gray, true);
    text("Data wystawienia: " + d.issueDate, M, 77, 9, reg, gray);
    text("Data sprzedaży: " + d.saleDate, M, 92, 9, reg, gray);
    if (d.kind === "advance")
      text(
        paid
          ? "Data wpłaty zaliczki: " + receiptDate
          : "Termin płatności: " + d.dueDate,
        M,
        107,
        9,
        reg,
        gray,
      );
  }
  header();
  function next() {
    page = doc.addPage(size);
    header();
    return 120;
  }
  text("Wystawca", L, 123, 14, bold, blue);
  text("Nabywca", M, 123, 14, bold, blue);
  const seller = [
    "IDEASOL SPÓŁKA Z OGRANICZONĄ",
    "ODPOWIEDZIALNOŚCIĄ",
    "ul. Złota 23/101",
    "25-015 Kielce",
    "NIP: 9592095104",
  ];
  const buyer = wrap(
    [
      [d.buyer, d.secondBuyer].filter(Boolean).join(", "),
      d.address,
      d.nip ? "NIP: " + d.nip : "",
    ]
      .filter(Boolean)
      .join("\n"),
    R - M,
    9.3,
  );
  [seller, buyer].forEach((list, k) =>
    list.forEach((v, i) => text(v, k ? M : L, 147 + i * 13, 9.3, reg, ink)),
  );
  let y = 147 + Math.max(seller.length, buyer.length) * 13 + 20;
  const cols = [41, 64, 273, 301, 309, 401, 430, 492, 555];
  function tableHeader() {
    rect(L, y, R - L, 24, blue, 7);
    [
      "Lp.",
      "Pozycja",
      "Cena netto",
      "Ilość",
      "Jedn.",
      "Netto",
      "VAT",
      "Kwota VAT",
      "Brutto",
    ].forEach((h, i) =>
      text(h, cols[i], y + 6, 9.4, bold, blue, i > 1 && i !== 4),
    );
    y += 27;
  }
  tableHeader();
  const allocated = new Map<string, { gross: number; vat: number }>();
  lines.forEach((item, i) => {
    const names = wrap(item.name, 153, 8.5);
    const height = 13 + names.length * 11;
    if (y + height > 772) {
      y = next();
      tableHeader();
    }
    const g = cents(item.gross)!;
    const a = allocated.get(item.vat) ?? { gross: 0, vat: 0 };
    const newGross = a.gross + g;
    const newVat = vatFromGross(newGross, item.vat);
    const v = newVat - a.vat;
    allocated.set(item.vat, { gross: newGross, vat: newVat });
    text(String(i + 1) + ".", cols[0], y + 5, 8.5);
    names.forEach((n, j) => text(n, cols[1], y + 5 + j * 11, 8.5));
    const amounts = [
      fmt(Math.round((g - v) / Number(item.quantity))),
      item.quantity,
      item.unit,
      fmt(g - v),
      item.vat + "%",
      fmt(v),
      fmt(g),
    ];
    amounts.forEach((n, j) =>
      text(
        n,
        cols[j + 2],
        y + 5,
        8.5,
        reg,
        ink,
        j !== 2,
        [51, 23, 27, 60, 24, 57, 59][j],
      ),
    );
    y += height;
    line(L, y, R, y);
  });
  const notes = wrap(
    [
      options.correctionNumber
        ? "Korekta do " + options.correctionNumber + " · " + d.reason
        : "",
      d.notes,
    ]
      .filter(Boolean)
      .join("\n"),
    R - L - 14,
    9,
  );
  if (y + 60 + tax.rows.length * (settlement ? 34 : 17) > 780) y = next();
  const summary = (
    label: string,
    n: number,
    t: number,
    g: number,
    rate: string,
    main = false,
  ) => {
    const font = main ? bold : reg,
      pt = main ? 10 : 8.6;
    [label, fmt(n), rate, fmt(t), fmt(g)].forEach((v, i) =>
      text(
        v,
        [327, 401, 430, 492, 555][i],
        y,
        pt,
        font,
        main ? ink : gray,
        true,
        [127, 66, 23, 58, 59][i],
      ),
    );
    y += 17;
  };
  y += 7;
  summary("Razem", net, vat, gross, "", true);
  line(344, y, R, y);
  y += 6;
  for (const row of tax.rows)
    summary(
      "Rozliczenie VAT (PLN)",
      row.net,
      row.vat,
      row.gross,
      row.rate + "%",
    );
  const hasAdvances = settlement && settlement.references.length > 0;
  if (hasAdvances) {
    line(344, y, R, y);
    y += 6;
    for (const row of settlement.rows)
      summary(
        "Po odliczeniu zaliczek (PLN)",
        row.net,
        row.vat,
        row.gross,
        row.rate + "%",
        true,
      );
  }
  y += 14;
  const isSettled = paid || left === 0,
    highlight = isSettled ? green : orange;
  const amount = isSettled ? (settlement?.remaining ?? gross) : Math.abs(left);
  const boxX = hasAdvances ? M : L,
    boxW = R - boxX;
  const spelling = wrap("Słownie: " + words(amount), boxW - 26, 8.8);
  const boxH = 102 + spelling.length * 12 + (d.splitPayment ? 16 : 0);
  if (y + boxH + Math.min(notes.length * 12, 60) + 40 > 785) y = next();
  let endY = y,
    paymentTop = y;
  if (hasAdvances) {
    function advancesHeader() {
      text("Rozliczone zaliczki", L, y, 12, bold, blue);
      y += 21;
      rect(L, y, M - L - 12, 20, blue, 5);
      text("Numer faktury / KSeF", L + 7, y + 5, 9, bold, blue);
      text("Brutto", M - 80, y + 5, 9, bold, blue, true);
      text("VAT", M - 20, y + 5, 9, bold, blue, true);
      y += 25;
    }
    advancesHeader();
    for (const ref of settlement.references) {
      const ids = wrap(
        [ref.number, ref.ksef].filter(Boolean).join("\n"),
        112,
        8,
      );
      if (y + ids.length * 11 + 32 > 778) {
        y = next();
        paymentTop = y;
        advancesHeader();
      }
      ids.forEach((v, j) => text(v, L + 7, y + j * 11, 8, reg, j ? gray : ink));
      text(fmt(ref.gross), M - 80, y, 8.5, reg, ink, true, 57);
      text(fmt(ref.vat), M - 20, y, 8.5, reg, ink, true, 53);
      y += ids.length * 11 + 6;
      line(L, y, M - 12, y);
      y += 5;
    }
    text("Zaliczki razem", L + 7, y, 10, bold, ink);
    text(fmt(settlement.gross), M - 80, y, 10, bold, ink, true, 57);
    text(fmt(settlement.vat), M - 20, y, 10, bold, ink, true, 53);
    endY = y + 16;
    y = paymentTop;
  }
  rect(boxX, y, boxW, boxH, highlight, 10);
  text(
    isSettled ? "Zapłacono" : left < 0 ? "Do zwrotu" : "Do zapłaty",
    boxX + 13,
    y + 11,
    16,
    bold,
    isSettled ? green : blue,
  );
  text(
    fmt(amount) + " PLN",
    R - 13,
    y + 11,
    17,
    bold,
    isSettled ? green : blue,
    true,
    boxW - 118,
  );
  spelling.forEach((s, i) =>
    text(s, boxX + 13, y + 39 + i * 12, 8.8, reg, gray),
  );
  const baseline = y + 48 + spelling.length * 12;
  line(boxX + 13, baseline, R - 13, baseline);
  text(
    "Sposób zapłaty: " + d.method,
    boxX + 13,
    baseline + 7,
    8.2,
    reg,
    ink,
    false,
    boxW - 136,
  );
  text(
    paid
      ? "Wpłata: " + receiptDate
      : d.dueDate && !isSettled
        ? "Termin: " + d.dueDate
        : "",
    R - 13,
    baseline + 7,
    8.2,
    reg,
    ink,
    true,
    105,
  );
  // Previously issued simulations never included payment instructions.
  const bank = invoiceBanks[d.bankId];
  const legacyTrial = options.trialNumber && !bank;
  text(
    legacyTrial
      ? "Rachunek: TEST • brak płatności"
      : bank.name + "   " + bank.number,
    boxX + 13,
    baseline + 24,
    9,
    reg,
    ink,
    false,
    boxW - 26,
  );
  if (d.splitPayment)
    text(
      "Mechanizm podzielonej płatności",
      boxX + 13,
      baseline + 40,
      10,
      bold,
      ink,
      false,
      boxW - 26,
    );
  y = Math.max(endY, y + boxH) + 18;
  if (notes.length) {
    text("Uwagi", L, y, 11.5, bold, blue);
    y += 17;
    for (const note of notes) {
      if (y > 779) y = next();
      text(note, L, y, 9);
      y += 12;
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    line(L, 801, 362, 801, blue, 1);
    line(362, 801, 467, 801, green, 1);
    line(467, 801, R, 801, orange, 1);
    text(
      options.trial
        ? "TEST  ·  Dokument nie jest fakturą  ·  Nie opłacać"
        : options.example
          ? "SZKIC  ·  Dane przykładowe  ·  Dokument nie jest fakturą"
          : "SZKIC  ·  Dokument nie jest fakturą",
      L,
      807,
      9,
      bold,
      gray,
    );
    text(i + 1 + " / " + pages.length, R, 807, 8, reg, gray, true);
  });
  return doc.save();
}

export async function markInvoiceDuplicate(source: Uint8Array) {
  const document = await PDFDocument.load(source, { updateMetadata: false });
  document.registerFontkit(fontkit);
  const font = await document.embedFont(
    await asset("assets/grants/pme2/Carlito-Bold.ttf"),
    { subset: true },
  );
  const label = "DUPLIKAT";
  const size = 14;
  const offset = L + font.widthOfTextAtSize(label, size);
  const top = 22;
  for (const page of document.getPages()) {
    // Position relative to the visible top right, including rotated provider PDFs.
    const { x, y, width, height } = page.getCropBox();
    const angle = ((page.getRotation().angle % 360) + 360) % 360;
    const [left, bottom] = [
      [width - offset, height - top],
      [top, height - offset],
      [offset, top],
      [width - top, offset],
    ][angle / 90];
    page.drawText(label, {
      x: x + left,
      y: y + bottom,
      size,
      font,
      rotate: degrees(angle),
      color: ink,
    });
  }
  return document.save();
}
