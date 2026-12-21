import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
const saleId = "7176630c-26d9-4b18-a708-88b9cf673a49";
const sales = {
  id: saleId,
  client_id: randomUUID(),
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
let role = "admin",
  active = true,
  protectedAccess = false;
const sellerId = randomUUID();
const protectedId = randomUUID();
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
          return { data: { id: user, role, is_active: active } };
        if (table === "user_permissions")
          return {
            data: {
              accounting_access: level,
              incognito_sales: protectedAccess,
            },
          };
        if (table === "sales")
          return {
            data: {
              ...sales,
              id: filter.id,
              seller_id: sellerId,
              is_incognito: filter.id === protectedId,
            },
          };
        assert.equal(filter.user_id ?? payload?.user_id, user);
        assert.equal(filter.sale_id ?? payload?.sale_id, saleId);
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
const copy = await import("../app/api/sales/[id]/accounting/copy/route.ts");
const { sampleInvoiceNumber } = await import("../lib/accounting/model.ts");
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
  assert.equal(b.vatAccounts.mbank, "10 1140 2004 0000 3103 0120 7832");
  assert.equal(b.vatAccounts.bnp, "12 1600 1462 1786 0938 0000 0002");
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
  const d = {
    ...b.defaults,
    paymentId: (await read()).payments[0].id,
    nip: "1234567890",
    splitPayment: true,
    saleDate: "2026-03-07",
  };
  await act(api.POST, { action: "save", draft: d });
  const row = (await read()).drafts[0];
  assert.equal(row.payload.splitPayment, true);
  assert.equal(row.payload.saleDate, d.saleDate);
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

test("Trial permissions follow the assigned level, require access to this sale, and never send a real message", async (t) => {
  const initialUser = user;
  t.after(() => {
    user = initialUser;
    role = "admin";
    active = true;
    level = "full";
  });
  const duplicate = (action, number = sampleInvoiceNumber) =>
    send(copy.POST, { action, number, trial: true });
  role = "seller";
  for (level of ["full", "limited", "resend", "none"]) {
    assert.equal((await send(api.GET)).status, 403);
    assert.equal((await duplicate("resend")).status, 403);
    assert.equal((await duplicate("preview")).status, 403);
  }
  user = sellerId;
  assert.equal((await send(api.GET)).status, 403);
  level = "full";
  active = false;
  assert.equal((await send(api.GET)).status, 403);
  active = true;
  const book = await read();
  assert.equal(book.role, "full");
  assert.equal(book.deliveryEnabled, false);
  assert.equal(book.syncEnabled, false);
  await act(api.POST, {
    action: "simulate",
    draft: { ...book.defaults, kind: "final" },
  });
  const issued = (await read()).invoices[0];
  const own = issued.invoice_number;
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  async function checkMark(response, expected) {
    assert.equal(response.status, 200);
    const doc = await getDocument({
      data: new Uint8Array(await response.arrayBuffer()),
    }).promise;
    try {
      const page = await doc.getPage(1);
      const text = (await page.getTextContent()).items.map((item) => item.str);
      assert.equal(text.filter((t) => t === "DUPLIKAT").length, expected);
    } finally {
      await doc.destroy();
    }
  }
  await checkMark(await duplicate("download", own), 1);
  await checkMark(
    await act(api.POST, { action: "trialPdf", invoiceId: issued.id }),
    0,
  );
  assert.equal((await duplicate("send", own)).status, 403);
  await act(pay.POST, {
    requestId: randomUUID(),
    amount: "20",
    paidAt: book.today,
    invoiceId: issued.id,
    note: "Test wpłaty",
  });
  const full = await read();
  const old = structuredClone(trials);
  level = "limited";
  const list = await read();
  assert.deepEqual(list, { ...full, role: "limited" });
  assert.equal(list.payments[0].note, "Test wpłaty");
  assert.equal(list.invoices[0].invoice_number, own);
  assert.ok(list.invoices[0].vat_breakdown.length);
  const checkPreview = async (res) => {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.ok((await res.arrayBuffer()).byteLength > 1000);
  };
  await checkPreview(await duplicate("preview", own));
  assert.equal((await duplicate("download", own)).status, 403);
  assert.deepEqual(await (await duplicate("resend", own)).json(), {
    ok: true,
    trial: true,
  });
  level = "resend";
  const partial = await read();
  assert.deepEqual(partial, {
    role: "resend",
    deliveryEnabled: false,
    trial: true,
    invoices: [
      {
        invoice_number: own,
        invoice_type: issued.invoice_type,
        issued_at: issued.issued_at,
        sent: true,
      },
    ],
  });
  await checkPreview(await duplicate("preview", own));
  assert.deepEqual(await (await duplicate("resend", own)).json(), {
    ok: true,
    trial: true,
  });
  role = "owner";
  user = randomUUID();
  const another = await read();
  assert.equal(another.invoices.length, 1);
  assert.equal(another.invoices[0].invoice_number, sampleInvoiceNumber);
  assert.equal((await duplicate("preview", own)).status, 409);
  await checkPreview(await duplicate("preview"));
  assert.equal(
    (await send(copy.POST, { action: "resend", number: sampleInvoiceNumber }))
      .status,
    403,
  );
  for (level of ["limited", "resend", "none"]) {
    for (const action of [
      "save",
      "reset",
      "simulate",
      "trialPdf",
      "delete",
      "preview",
    ]) {
      assert.equal(
        (await send(api.POST, { action, trialRevision: 0 })).status,
        403,
      );
    }
    assert.equal(
      (await send(pay.POST, { trialRevision: 0, requestId: randomUUID() }))
        .status,
      403,
    );
    assert.equal((await duplicate("send")).status, 403);
    assert.equal((await duplicate("download")).status, 403);
    if (level === "none") assert.equal((await duplicate("resend")).status, 403);
    if (level === "none")
      assert.equal((await duplicate("preview")).status, 403);
  }
  level = "resend";
  assert.deepEqual(await read(), another);
  assert.equal((await duplicate("download")).status, 403);
  assert.equal((await duplicate("resend", own)).status, 409);
  assert.deepEqual(await (await duplicate("resend")).json(), {
    ok: true,
    trial: true,
  });
  assert.deepEqual(trials, old);
});

test("An owner can access only the ordinary sale of a mixed client without separate permission", async (t) => {
  role = "owner";
  t.after(() => {
    role = "admin";
    level = "full";
    protectedAccess = false;
  });
  const ordinaryId = randomUUID();
  const { authorize } = await import("../lib/accounting/server.ts");
  const check = (id) =>
    authorize(
      new Request("https://test.invalid", {
        headers: { authorization: "Bearer test" },
      }),
      id,
      "list",
    );
  for (level of ["full", "limited", "resend"]) {
    assert.equal((await check(ordinaryId))?.sale.id, ordinaryId);
    assert.equal(await check(protectedId), null);
    assert.equal((await send(api.GET, null, protectedId)).status, 403);
    assert.equal(
      (await send(api.POST, { action: "save" }, protectedId)).status,
      403,
    );
    assert.equal(
      (await send(pay.POST, { amount: 10 }, protectedId)).status,
      403,
    );
    for (const action of ["preview", "download", "send", "resend"])
      assert.equal(
        (
          await send(
            copy.POST,
            { action, number: sampleInvoiceNumber },
            protectedId,
          )
        ).status,
        403,
      );
    protectedAccess = true;
    assert.equal((await check(protectedId))?.sale.id, protectedId);
    protectedAccess = false;
  }
  protectedAccess = true;
  level = "none";
  assert.equal((await send(api.GET, null, protectedId)).status, 403);
});

test("Regular sales scope full books, read-only books and duplicate metadata to the authorized seller", async (t) => {
  const ordinaryId = randomUUID();
  const otherId = randomUUID();
  const initialUser = user;
  t.after(() => {
    user = initialUser;
    role = "admin";
    level = "full";
  });
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2027-01-08T11:00:00Z"),
  });
  const fixture = {
    customer_payments: [
      { id: "p", amount: 25, paid_at: "2027-01-04", note: "private note" },
    ],
    accounting_drafts: [{ id: "d", revision: 1, payload: { buyer: "Test" } }],
    sale_invoices: [
      {
        id: "i",
        invoice_type: "final",
        invoice_number: "FV/1/01/2027",
        issued_at: "2027-01-02",
        gross_amount: 1000,
        vat_breakdown: [{ rate: "8" }],
        ksef_number: "test",
        accounting_invoice_copies: [{ sent_at: "2027-01-04" }],
      },
      {
        id: "z",
        invoice_type: "advance",
        invoice_number: "ZAL/1/01/2027",
        issued_at: "2027-01-01",
        gross_amount: 200,
        accounting_invoice_copies: [],
      },
    ],
  };
  const lookup = globalThis.trialDb.from;
  const reads = [];
  t.mock.method(globalThis.trialDb, "from", (table) => {
    if (table === "sales") {
      return {
        select() {
          return this;
        },
        eq(key, id) {
          assert.equal(key, "id");
          this.id = id;
          return this;
        },
        maybeSingle() {
          return {
            data: {
              ...sales,
              id: this.id,
              created_at: "2027-01-01",
              customer_data: {
                ...sales.customer_data,
                contract_date: "2027-01-02",
              },
              seller_id: this.id === otherId ? "other" : sellerId,
            },
          };
        },
      };
    }
    if (Object.hasOwn(fixture, table)) {
      reads.push(table);
      return {
        select() {
          return this;
        },
        eq(key, value) {
          if (key === "sale_id") this.saleId = value;
          return this;
        },
        order() {
          return this;
        },
        then(resolve) {
          assert.equal(this.saleId, ordinaryId);
          resolve({ data: fixture[table] });
        },
      };
    }
    return lookup(table);
  });
  user = sellerId;
  role = "seller";
  let full;
  for (level of ["full", "limited", "resend", "none"]) {
    reads.length = 0;
    assert.equal((await send(api.GET, null, otherId)).status, 403);
    for (const action of ["preview", "resend", "download", "send"]) {
      assert.equal(
        (await send(copy.POST, { action, number: "FV/1/01/2027" }, otherId))
          .status,
        403,
      );
    }
    assert.deepEqual(reads, []);
    const response = await send(api.GET, null, ordinaryId);
    if (level === "none") {
      assert.equal(response.status, 403);
      assert.deepEqual(reads, []);
      continue;
    }
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.role, level);
    if (level === "full") {
      full = result;
      assert.deepEqual(full.payments, fixture.customer_payments);
      assert.deepEqual(full.drafts, fixture.accounting_drafts);
      assert.equal(full.invoices[0].ksef_number, "test");
      continue;
    }
    if (level === "limited") {
      assert.deepEqual(result, {
        ...full,
        role: "limited",
      });
    } else {
      assert.deepEqual(reads, ["sale_invoices"]);
      assert.deepEqual(result, {
        role: "resend",
        deliveryEnabled: full.deliveryEnabled,
        invoices: [
          {
            invoice_number: "FV/1/01/2027",
            invoice_type: "final",
            issued_at: "2027-01-02",
            sent: true,
          },
        ],
      });
    }
    assert.equal(
      (await send(pay.POST, { amount: 10 }, ordinaryId)).status,
      403,
    );
    assert.equal(
      (await send(api.POST, { action: "save" }, ordinaryId)).status,
      403,
    );
    assert.equal(
      (
        await send(
          copy.POST,
          { action: "send", number: "FV/1/01/2027" },
          ordinaryId,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await send(
          copy.POST,
          { action: "download", number: "FV/1/01/2027" },
          ordinaryId,
        )
      ).status,
      403,
    );
  }
});
