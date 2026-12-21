import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { degrees, PDFDocument } from "pdf-lib";
import { financialSms } from "../lib/saleSms.ts";

registerHooks({
  resolve(id, ctx, next) {
    if (id.startsWith("./") || id.startsWith("../")) {
      if (!id.includes(".ts") && ctx.parentURL?.includes("/lib/"))
        return next(id + ".ts", ctx);
    }
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        ctx,
      );
    return next(id, ctx);
  },
});
const { protectIssuedCopies, encryptedPdf, invoiceMessage } = await import(
  "../lib/accounting/copy.ts"
);
const {
  allowed,
  canViewBook,
  accountingAccess,
  eligibleSale,
  cents,
  decimal,
  defaultNotes,
  totals,
  lineNet,
  updateLine,
  sumTaxRows,
  invalidLineFields,
  invalidDraftFields,
  finalSettlement,
  lineAllocation,
  paymentStatus,
  draftIssues,
  readDraft,
} = await import("../lib/accounting/model.ts");
const { registerWPayment } = await import("../lib/accounting/wfirma.ts");
const { invoiceDefaults } = await import("../lib/accounting/prefill.ts");
const { renderInvoicePreview } = await import("../lib/accounting/pdf.ts");
const day = "2027-01-15";
const line = (gross, vat = "8") => ({
  name: "PV",
  quantity: "1",
  unit: "szt.",
  gross,
  vat,
});
const full = totals([line("8500"), line("54000")]);
const advance = {
  id: "a",
  invoice_type: "advance",
  invoice_number: "ZAL/1/01/2027",
  issued_at: "2027-01-01",
  gross_amount: 40367.69,
  vat_breakdown: [{ net: 3737749, vat: 299020, gross: 4036769, rate: "8" }],
};
const pay = {
  id: "123",
  invoice_id: "a",
  paid_at: "2027-01-02",
  amount: 40367.69,
};
test("Permissions for full, limited, resend and denied", () => {
  const actions = ["list", "preview", "download", "send", "resend", "manage"];
  for (const [role, expected] of [
    ["full", actions],
    ["limited", ["list", "preview", "resend"]],
    ["resend", ["list", "preview", "resend"]],
    ["unknown", []],
    ["none", []],
  ]) {
    assert.equal(
      canViewBook(accountingAccess(role)),
      role === "limited" || role === "full",
    );
    assert.deepEqual(
      actions.filter((a) => allowed(accountingAccess(role), a)),
      expected,
    );
  }
  assert.equal(
    financialSms({
      type: "custom",
      messageTemplate: "{{paid_total}}",
      requiredFields: [],
    }),
    true,
  );
  assert.equal(
    financialSms({
      type: "other",
      messageTemplate: "Termin",
      requiredFields: [],
    }),
    false,
  );
});
test("New sales and signed contracts from 2027, Europe/Warsaw", () => {
  assert(eligibleSale("2026-12-31T23:00:00Z", "2027-01-01", day));
  assert(!eligibleSale("2026-12-31T22:59:59Z", "2027-01-01", day));
  for (const date of ["2026-12-31", "2027-02-29", "2027-01-31", ""])
    assert(!eligibleSale(day, date, day));
});
test("A1 example. Actual VAT is deducted once and the receipt reduces the balance once", () => {
  const r = finalSettlement(full, [advance], [pay], day);
  assert.equal(r.due, 2213231);
  assert.equal(r.remaining, 2213231);
  assert.deepEqual(r.rows, [
    { rate: "8", net: 2049288, vat: 163943, gross: 2213231 },
  ]);
  assert.equal(r.references[0].number, advance.invoice_number);
  const extra = finalSettlement(
    full,
    [advance],
    [pay, { amount: 5000, paid_at: day }],
    day,
  );
  assert.equal(extra.due, 1713231);
  assert.deepEqual(extra.rows, r.rows);
  assert.equal(finalSettlement(full, [], [pay], day).gross, 0);
});
test("Multiple advances, VAT rates, rounding and signed correction", () => {
  const a = {
    ...advance,
    id: "b",
    invoice_number: "ZAL/2",
    gross_amount: 123,
    ksef_number: "sample",
    vat_breakdown: [{ rate: "23", gross: 12300, net: 10000, vat: 2300 }],
  };
  const correction = {
    ...a,
    id: "c",
    invoice_type: "correction",
    invoice_number: "KOR/2",
    correction_of_invoice_id: "b",
    gross_amount: -12.3,
    vat_breakdown: [{ rate: "23", gross: -1230, net: -1000, vat: -230 }],
  };
  const value = totals([line("62500"), line("246", "23")]);
  const r = finalSettlement(
    value,
    [a, correction, advance],
    [pay, { amount: 123, paid_at: day, invoice_id: "b" }],
    day,
  );
  assert.equal(r.references.length, 3);
  assert.equal(r.gross, 4036769 + 11070);
  assert.equal(r.rows[1].vat, 2530);
  const rounded = {
    ...advance,
    vat_breakdown: [{ net: 3737750, vat: 299019, gross: 4036769, rate: "8" }],
  };
  assert.equal(
    finalSettlement(full, [rounded], [pay], day).rows[0].vat,
    163944,
  );
});
test("No silent discount on advance with a missing receipt or invalid breakdown", () => {
  for (const invoices of [
    [advance, advance],
    [{ ...advance, vat_breakdown: null }],
    [{ ...advance, gross_amount: 5 }],
    [{ ...advance, issued_at: "2027-02-01" }],
  ])
    assert(finalSettlement(full, invoices, [pay], day).error);
  assert(
    finalSettlement(full, [advance], [{ ...pay, invoice_id: "other" }], day)
      .error,
  );
  assert(
    finalSettlement(full, [advance], [{ ...pay, amount: 900 }], day).error,
  );
  assert.equal(paymentStatus(advance, []).label, "Nieopłacona");
  assert.equal(
    paymentStatus(advance, [{ ...pay, amount: 10 }]).label,
    "Częściowo opłacona",
  );
  assert.equal(paymentStatus(advance, [pay]).label, "Zapłacona");
  assert.equal(paymentStatus(advance, [pay]).last, pay.paid_at);
});
test("Draft totals, due date vs selected payment, contract notes and client 2", () => {
  const { defaults } = invoiceDefaults(
    {
      contract_number: "IS/1",
      contract_street: "Krótka",
      contract_building_number: "5",
      installation_same_as_contract: true,
      customer_data: { full_name: "Jan Test", second_client_name: "Anna Test" },
    },
    day,
  );
  assert.equal(defaults.notes, "Dotyczy umowy IS/1. Adres montażu: Krótka 5.");
  assert.equal(defaults.secondBuyer, "Anna Test");
  assert.equal(defaultNotes("X", "Y."), "Dotyczy umowy X. Adres montażu: Y.");
  const draft = readDraft({
    ...defaults,
    kind: "advance",
    mode: "due",
    lines: [line("62500")],
    amount: "40 367,69",
    dueDate: day,
    notes: "Inne",
    invoice_number: "illegal",
    paid: true,
  });
  const book = {
    contractValue: 6250000,
    payments: [pay],
    invoices: [],
    drafts: [],
  };
  assert.equal(draft.notes, "Inne");
  assert.equal("invoice_number" in draft, false);
  assert.deepEqual(draftIssues(draft, book), []);
  assert(draftIssues({ ...draft, dueDate: "" }, book).length);
  const paid = {
    ...draft,
    mode: "paid",
    paymentId: pay.id,
    saleDate: pay.paid_at,
  };
  assert(draftIssues(paid, book).length);
  assert.deepEqual(
    draftIssues(paid, { ...book, payments: [{ ...pay, invoice_id: null }] }),
    [],
  );
  assert.equal(cents("1 2,90"), null);
  assert.equal(
    totals(lineAllocation([line("43"), line("39"), line("23")], 1234)).gross,
    1234,
  );
  assert.equal(decimal(1234), "12,34");
});
test("wFirma mock verifies balance and date before posting payment, no real requests", async () => {
  const data = {
    company: "15",
    providerId: "17",
    number: "FV/1",
    token: "mock",
    day,
    amount: 10123,
    gross: 30000,
    previous: 0,
    method: "transfer",
  };
  let writes = 0,
    previous = 0;
  const send = async (url, params) => {
    if (params.method === "GET")
      return Response.json({
        status: { code: "OK" },
        invoices: [
          {
            invoice: {
              id: 17,
              fullnumber: "FV/1",
              currency: "PLN",
              total: 300,
              alreadypaid: previous,
            },
          },
        ],
      });
    writes++;
    assert.match(url, /payments\/add/);
    assert.match(params.body, /<value>101.23<\/value><date>2027-01-15/);
    return Response.json({
      status: { code: "OK" },
      payments: [
        {
          payment: {
            id: "114",
            object_name: "invoice",
            object_id: "17",
            date: day,
            value: "101.23",
          },
        },
      ],
    });
  };
  assert.equal(await registerWPayment(data, send), "114");
  previous = 101.23;
  await assert.rejects(registerWPayment(data, send), /saldo/);
  assert.equal(writes, 1);
});
test("Draft PDF and encrypted copy, mail text has no password", async () => {
  const { defaults } = invoiceDefaults(
    { contract_number: "IS/1", customer_data: { full_name: "Jan Test" } },
    day,
  );
  const pdf = await renderInvoicePreview(
    { ...defaults, kind: "final", lines: [line("62500")] },
    { payments: [pay], invoices: [advance], example: true },
  );
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  await assert.rejects(protectIssuedCopies(pdf, "123"));
  const copies = await protectIssuedCopies(pdf, "00010100008");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const [key, file] of Object.entries(copies)) {
    const bytes = Buffer.from(file, "base64");
    assert(encryptedPdf(bytes));
    await assert.rejects(PDFDocument.load(bytes), /encrypt/i);
    const doc = await getDocument({
      data: new Uint8Array(bytes),
      password: "00008",
    }).promise;
    try {
      const page = await doc.getPage(1);
      const text = (await page.getTextContent()).items.map((item) => item.str);
      assert.equal(
        text.filter((t) => t === "DUPLIKAT").length,
        key === "encrypted_duplicate_pdf" ? 1 : 0,
      );
      assert.ok(text.includes("Faktura nr"));
    } finally {
      await doc.destroy();
    }
  }
  const email = invoiceMessage("advance", "TEST<1>", "Pana Jana K.");
  assert.match(email.html, /TEST&lt;1&gt;/);
  assert.match(email.text, /fakturę zaliczkową do umowy/);
  const fv = invoiceMessage("final", "IS/1", "Pana Jana K.");
  assert.equal(fv.subject, "Faktura do umowy IS/1");
  assert.match(fv.text, /przesyłamy fakturę do umowy IS\/1/);
  assert.match(fv.html, /przesyłamy fakturę do umowy/);
  assert.match(
    invoiceMessage("correction", "IS/1", "Pana Jana K.").text,
    /fakturę korygującą do umowy/,
  );
  assert.doesNotMatch(email.text, /00008/);
});

test("Each invoice can override its sale's default bank and only approved banks are accepted", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { invoiceBanks } = await import("../lib/accounting/banks.ts");
  for (const [flag, expected, other] of [
    [false, "mbank", "bnp"],
    [true, "bnp", "mbank"],
  ]) {
    const { defaults } = invoiceDefaults({ is_incognito: flag }, day);
    assert.equal(defaults.bankId, expected);
    const input = {
      ...defaults,
      kind: "final",
      lines: [line("62500")],
      bankId: other,
      bank: "custom account",
      bankNumber: "123456789",
    };
    for (const invalid of [
      "custom",
      "__proto__",
      "toString",
      "",
      null,
      undefined,
      ["mbank"],
    ]) {
      assert.equal(readDraft({ ...input, bankId: invalid }), null);
    }
    const draft = readDraft(input);
    assert.equal(draft.bankId, other);
    assert.equal("bank" in draft || "bankNumber" in draft, false);
    const bytes = await renderInvoicePreview(draft, {
      invoices: [advance],
      payments: [pay],
    });
    const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
    try {
      const page = await pdf.getPage(1);
      const text = (await page.getTextContent()).items
        .map((item) => item.str || "")
        .join(" ")
        .replace(/\s+/g, " ");
      assert.match(text, /Faktura nr FV\//);
      assert.doesNotMatch(text, /końcow/i);
      assert.ok(text.includes(invoiceBanks[other].name));
      assert.ok(text.includes(invoiceBanks[other].number));
      assert.ok(!text.includes(invoiceBanks[expected].number));
      assert.doesNotMatch(text, /incognito|rabat specjalny|custom account/i);
    } finally {
      await pdf.destroy();
    }
  }
});

test("Duplicate mark is at the visible top right on each page without changing the source", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { markInvoiceDuplicate } = await import("../lib/accounting/pdf.ts");
  const original = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    const page = original.addPage([600, 840]);
    page.setCropBox(10, 15, 570, 810);
    page.setRotation(degrees(angle));
  }
  const bytes = await original.save();
  const before = bytes.slice();
  const marked = await markInvoiceDuplicate(bytes);
  assert.deepEqual(bytes, before);
  const pdf = await getDocument({ data: marked }).promise;
  try {
    assert.equal(pdf.numPages, 4);
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const labels = (await page.getTextContent()).items.filter(
        (item) => item.str === "DUPLIKAT",
      );
      assert.equal(labels.length, 1);
      const [label] = labels;
      const [x, y] = viewport.convertToViewportPoint(
        label.transform[4],
        label.transform[5],
      );
      assert.ok(Math.abs(y - 22) < 1);
      assert.ok(Math.abs(viewport.width - x - label.width - 32) < 1);
    }
  } finally {
    await pdf.destroy();
  }
});

test("Amounts follow the edited side across VAT changes, zero VAT and signed corrections", () => {
  let l = updateLine(line("", ""), { net: "1 000,50" });
  assert.equal(l.gross, "");
  l = updateLine(l, { vat: "8" });
  assert.equal(l.gross, "1080,54");
  assert.equal(updateLine(l, { vat: "23" }).gross, "1230,62");
  assert.equal(lineNet(l), "1 000,50");
  l = updateLine(l, { gross: "123.00" });
  assert.equal(lineNet(l), "113,89");
  assert.equal(lineNet(updateLine(l, { vat: "23" })), "100,00");
  assert.equal(lineNet(updateLine(l, { vat: "0" })), "123,00");
  assert.equal(lineNet(updateLine(l, { gross: "" })), "");
  assert.equal(updateLine(l, { net: "12," }).gross, "");
  assert.equal(updateLine(line("", "5"), { net: "-0,10" }).gross, "-0,11");
  const mixed = [
    updateLine(line(""), { net: "100" }),
    line("123", "23"),
    line("50", "0"),
  ];
  assert.deepEqual(sumTaxRows(totals(mixed).rows), {
    net: 25000,
    vat: 3100,
    gross: 28100,
  });
  const allocated = lineAllocation(mixed, 14050);
  assert.equal(allocated[0].net, undefined);
  assert.equal(lineNet(allocated[0]), "50,00");
  assert.deepEqual(sumTaxRows(totals(allocated).rows), {
    net: 12500,
    vat: 1550,
    gross: 14050,
  });
});

test("Required fields depend on invoice type, VAT and payment mode, without requiring the optional fields", () => {
  const { defaults } = invoiceDefaults({}, day);
  const book = { payments: [], invoices: [] };
  const fields = invalidDraftFields(
    { ...defaults, saleDate: "", buyer: " ", mode: "paid", paymentId: "" },
    book,
  );
  assert.ok(fields.buyer && fields.paymentId && fields.saleDate);
  assert.ok(
    !fields.dueDate && !fields.nip && !fields.reason && !fields.sourceId,
  );
  assert.ok(
    invalidDraftFields({ ...defaults, mode: "due", dueDate: "" }, book).dueDate,
  );
  const corr = invalidDraftFields(
    { ...defaults, kind: "correction", splitPayment: true },
    book,
  );
  assert.ok(
    corr.reason &&
      corr.sourceId &&
      corr.nip &&
      !corr.paymentId &&
      !corr.dueDate,
  );
  assert.deepEqual(
    invalidLineFields(
      { ...line("", ""), name: " ", unit: "", quantity: "0" },
      "final",
    ),
    { amount: true, name: true, unit: true, quantity: true, vat: true },
  );
  assert.equal(invalidLineFields(line("-1"), "correction").amount, false);
});

test("Split payment, separate dates, independent net basis in draft and PDF", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { defaults } = invoiceDefaults(
    {
      contract_number: "IS/1",
      contract_street: "Krótka",
      contract_building_number: "5",
      customer_data: { full_name: "Firma Test" },
    },
    day,
  );
  const book = {
    contractValue: 6250000,
    payments: [{ ...pay, invoice_id: null }],
    invoices: [],
    drafts: [],
  };
  const d = {
    ...defaults,
    kind: "advance",
    mode: "paid",
    paymentId: pay.id,
    amount: decimal(cents(pay.amount)),
    saleDate: "2027-01-09",
    nip: "1234567890",
    splitPayment: true,
    lines: [updateLine(line("", "0"), { net: "62500" })],
  };
  assert.equal(readDraft({ ...d, splitPayment: "true" }), null);
  assert.equal(
    readDraft({ ...d, lines: [{ ...d.lines[0], gross: "1" }] }),
    null,
  );
  assert.equal(readDraft(d).lines[0].net, "62500");
  assert.equal(readDraft(d).splitPayment, true);
  assert.equal(
    readDraft({ ...d, splitPayment: undefined }).splitPayment,
    false,
  );
  assert.deepEqual(draftIssues(readDraft(d), book), []);
  assert.ok(
    draftIssues({ ...d, nip: "" }, book).some((x) => x.includes("NIP")),
  );
  assert.ok(
    draftIssues({ ...d, saleDate: "" }, book).some((x) =>
      x.includes("sprzedaży"),
    ),
  );
  assert.ok(draftIssues({ ...d, amount: "10" }, book).length);
  for (const mode of ["paid", "due"]) {
    const draft = readDraft({
      ...d,
      mode,
      dueDate: "2027-01-30",
      splitPayment: mode === "paid",
      lines: [line("62500")],
    });
    const bytes = await renderInvoicePreview(draft, book);
    const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
    try {
      const page = await pdf.getPage(1);
      const content = (await page.getTextContent()).items
        .map((i) => i.str)
        .join(" ")
        .replace(/\s+/g, " ");
      assert.ok(content.includes("Data sprzedaży: 2027-01-09"));
      assert.ok(content.includes("Data wystawienia: " + day));
      assert.ok(
        content.includes(
          mode === "paid"
            ? "Data wpłaty zaliczki: " + pay.paid_at
            : "Termin płatności: 2027-01-30",
        ),
      );
      assert.equal(
        content.includes("Mechanizm podzielonej płatności"),
        mode === "paid",
      );
      assert.ok(content.includes("33 1140 2004 0000 3302 8689 3030"));
      assert.doesNotMatch(content, /0120 7832|0000 0002/);
    } finally {
      await pdf.destroy();
    }
  }
});
