import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
const saleId = "7176630c-26d9-4b18-a708-88b9cf673a49";
const sales = {
  id: saleId,
  sale_public_id: "SID000128",
  contract_number: "TEST",
  customer_full_name: "Klient Testowy",
  created_at: "2026-01-01",
  contract_value: 1000,
  deposit_amount: 200,
  payment_method: "cash",
  customer_data: {
    contract_date: "2026-01-02",
    contract_address: "Test 1",
    installation_same_as_contract: true,
  },
  offer_snapshot: {
    vatRate: 8,
    offerType: "storage",
    result: {
      inverter: "Test",
      energyStorage: "Model 1",
      withBackup: true,
      withEms: true,
      storageCapacityKwh: 20,
      contractBreakdown: {
        inverter: { grossAfterDiscount: 200 },
        storage: { grossAfterDiscount: 799.96 },
      },
    },
  },
};
let user = randomUUID(),
  level = "full";
const trials = new Map();
globalThis.trialDb = {
  auth: { getUser: async () => ({ data: { user: { id: user } } }) },
  from(table) {
    let filter = {},
      payload;
    assert(
      ["profiles", "user_permissions", "sales", "accounting_trials"].includes(
        table,
      ),
      "No live records: " + table,
    );
    return {
      select() {
        return this;
      },
      eq(k, v) {
        filter[k] = v;
        return this;
      },
      update(d) {
        assert.equal(table, "accounting_trials");
        payload = d;
        return this;
      },
      insert(d) {
        return this.update(d);
      },
      async maybeSingle() {
        if (table === "profiles")
          return { data: { id: user, role: "admin", is_active: true } };
        if (table === "user_permissions")
          return { data: { accounting_access: level } };
        if (table === "sales") return { data: { ...sales, id: filter.id } };
        if (payload) {
          assert.equal(payload.user_id ?? filter.user_id, user);
          assert.equal(payload.sale_id ?? filter.sale_id, saleId);
          trials.set(user, structuredClone(payload));
        }
        return { data: structuredClone(trials.get(user)) };
      },
    };
  },
};
registerHooks({
  resolve(id, c, next) {
    if (id === "server-only" || id === "@/lib/supabase/admin")
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            id === "server-only"
              ? ""
              : "export const supabaseAdmin=globalThis.trialDb",
          ),
      };
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        c,
      );
    if (
      (id.startsWith("./") || id.startsWith("../")) &&
      !/\.ts$/.test(id) &&
      c.parentURL?.startsWith(new URL("../lib/", import.meta.url).href)
    )
      return next(id + ".ts", c);
    return next(id, c);
  },
});
const api = await import("../app/api/sales/[id]/accounting/route.ts");
const pay = await import("../app/api/sales/[id]/payments/route.ts");
function send(route, body, id = saleId) {
  return route(
    new Request("https://test.invalid", {
      headers: { authorization: "Bearer test" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    }),
    { params: Promise.resolve({ id }) },
  );
}
async function read() {
  const r = await send(api.GET);
  assert.equal(r.status, 200);
  return r.json();
}
async function act(route, body) {
  const { trialRevision } = await read();
  const r = await send(route, { ...body, trialRevision });
  assert.equal(
    r.status,
    200,
    await r
      .clone()
      .text()
      .then((t) => t.slice(0, 100)),
  );
  return r;
}
test("2026 test sale is isolated from all accounting tables, including on reset", async () => {
  const b = await read();
  assert.equal(b.trialRevision, 0);
  assert.equal(b.deliveryEnabled, false);
  assert.equal(b.syncEnabled, false);
  assert.equal(b.defaults.lines.length, 2);
  assert.equal(b.defaults.lines[1].gross, "800,00");
  assert.equal(b.defaults.lines[0].vat, "8");
  assert.equal(
    (
      await send(
        api.POST,
        { action: "simulate", trialRevision: 0 },
        randomUUID(),
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await send(
        pay.POST,
        { trialRevision: 0, requestId: randomUUID() },
        randomUUID(),
      )
    ).status,
    409,
  );
  await act(pay.POST, {
    amount: 200,
    method: "transfer",
    paidAt: b.today,
    requestId: randomUUID(),
  });
  const d = { ...b.defaults, paymentId: (await read()).payments[0].id };
  await act(api.POST, { action: "save", draft: d });
  const row = (await read()).drafts[0];
  await act(api.POST, {
    action: "simulate",
    draft: d,
    id: row.id,
    revision: row.revision,
  });
  const book = await read();
  assert.equal(book.invoices.length, 1);
  assert.equal(book.invoices[0].gross_amount, 200);
  assert.equal(book.payments[0].invoice_id, book.invoices[0].id);
  const draft = { ...b.defaults, kind: "final" };
  await act(api.POST, { action: "simulate", draft });
  const final = (await read()).invoices[0];
  assert.match(final.invoice_number, /^TEST\/FV/);
  assert.equal(final.gross_amount, 800);
  const pdf = await act(api.POST, { action: "trialPdf", invoiceId: final.id });
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  await act(pay.POST, {
    requestId: randomUUID(),
    amount: 800,
    paidAt: b.today,
    invoiceId: final.id,
  });
  assert.equal((await read()).payments[0].invoice_id, final.id);
  assert.equal(
    (await send(api.POST, { action: "reset", trialRevision: 0 })).status,
    409,
  );
  const first = user;
  user = randomUUID();
  assert.equal((await read()).payments.length, 0);
  user = first;
  await act(api.POST, { action: "reset" });
  assert.equal((await read()).invoices.length, 0);
  assert.equal((await read()).payments.length, 0);
  for (level of ["limited", "resend", "none"])
    assert.equal(
      (await send(api.POST, { action: "simulate", draft })).status,
      403,
    );
  level = "full";
});

test("The saved test invoice keeps its selected bank independently of the next draft", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { invoiceBanks } = await import("../lib/accounting/banks.ts");
  const { defaults, today } = await read();
  assert.equal(defaults.bankId, "mbank");
  const draft = { ...defaults, mode: "due", dueDate: today, bankId: "bnp" };
  const invalid = await send(api.POST, {
    action: "save",
    trialRevision: (await read()).trialRevision,
    draft: { ...draft, bankId: "invalid" },
  });
  assert.equal(invalid.status, 400);
  await act(api.POST, { action: "save", draft });
  const row = (await read()).drafts[0];
  assert.equal(row.payload.bankId, "bnp");
  await act(api.POST, {
    action: "simulate",
    draft: row.payload,
    id: row.id,
    revision: row.revision,
  });
  const book = await read();
  assert.equal(book.defaults.bankId, "mbank");
  const res = await act(api.POST, {
    action: "trialPdf",
    invoiceId: book.invoices[0].id,
  });
  const pdf = await getDocument({
    data: new Uint8Array(await res.arrayBuffer()),
  }).promise;
  try {
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items
      .map((item) => item.str || "")
      .join(" ")
      .replace(/\s+/g, " ");
    assert.ok(text.includes(invoiceBanks.bnp.number));
    assert.ok(!text.includes(invoiceBanks.mbank.number));
    assert.match(text, /Nie opłacać/);
  } finally {
    await pdf.destroy();
  }
  await act(api.POST, { action: "reset" });
});
