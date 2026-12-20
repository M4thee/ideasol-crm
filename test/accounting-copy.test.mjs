import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { PDFDocument } from "pdf-lib";

const sent = [];
const sale = {
  id: "sale",
  customer_data: { pesel: "00010100008" },
  customer_email: "test@example.invalid",
  contract_number: "IS/1",
};
const archive = {
  recipient: sale.customer_email,
  contract_number: sale.contract_number,
  buyer_label: "Pani Anny T.",
  sent_at: null,
};
const deliveries = [];
const db = {
  from(table) {
    return {
      select(columns) {
        this.columns = columns;
        return this;
      },
      eq() {
        return this;
      },
      is() {
        return this;
      },
      update() {
        return this;
      },
      insert(row) {
        deliveries.push(row.action);
        return this;
      },
      single() {
        return { data: { id: "log" } };
      },
      maybeSingle() {
        if (table === "sale_invoices")
          return { data: { id: "invoice", invoice_type: "final" } };
        assert.equal(table, "accounting_invoice_copies");
        if (this.columns === "invoice_id")
          return { data: { invoice_id: "invoice" } };
        const field = this.columns.split(",")[0].split(":")[1];
        return { data: { ...archive, pdf: archive[field] } };
      },
    };
  },
};
globalThis.copyFixture = { db, sent, sale };
const mocks = {
  nodemailer:
    "export default {createTransport:()=>({sendMail:async m=>{globalThis.copyFixture.sent.push(m);return {accepted:[m.to]}}})}",
  "@/lib/supabase/admin":
    "export const supabaseAdmin=globalThis.copyFixture.db",
  "@/lib/accounting/server": `
    export const authorize=async()=>({eligible:true,sale:globalThis.copyFixture.sale,profile:{id:"user"}});
    export const deliveryEnabled=()=>true;
    export const json=Response.json;
    export const fail=(error,status=400)=>Response.json({error},{status});
    export const unavailable=()=>fail("Unavailable",503);
  `,
  "@/lib/accounting/trial":
    "export const trial=()=>{throw Error('Not a trial')}",
  "@/lib/mailing/delivery":
    "export const mailbox=()=>({auth:{user:'sender@example.invalid'}})",
  "@/lib/mailing/message": "export const emailAddress=value=>value",
};
registerHooks({
  resolve(id, context, next) {
    if (Object.hasOwn(mocks, id))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(mocks[id]),
      };
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        context,
      );
    if (
      id.startsWith(".") &&
      !id.endsWith(".ts") &&
      context.parentURL?.startsWith(new URL("../lib/", import.meta.url).href)
    )
      return next(id + ".ts", context);
    return next(id, context);
  },
});
const { POST } = await import("../app/api/sales/[id]/accounting/copy/route.ts");
const { protectIssuedCopies } = await import("../lib/accounting/copy.ts");
const request = (action, extras = {}) =>
  POST(
    new Request("https://test.invalid", {
      method: "POST",
      body: JSON.stringify({ number: "FV/1/01/2027", action, ...extras }),
    }),
    { params: Promise.resolve({ id: sale.id }) },
  );

test("First delivery uses the original, download and resend use the same marked file and never fall back", async () => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("FV/1/01/2027");
  Object.assign(
    archive,
    await protectIssuedCopies(await doc.save(), "00010100008"),
  );
  const original = Buffer.from(archive.encrypted_pdf, "base64");
  const duplicate = Buffer.from(archive.encrypted_duplicate_pdf, "base64");
  assert.notDeepEqual(original, duplicate);
  const preview = await request("preview");
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "image/jpeg");
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.equal(preview.headers.get("x-page-count"), "1");
  assert.ok(
    Buffer.from(await preview.arrayBuffer())
      .toString("hex")
      .startsWith("ffd8"),
  );
  assert.equal((await request("preview", { page: 0 })).status, 400);
  assert.equal((await request("preview", { page: 2 })).status, 409);
  assert.equal(
    (await request("preview", { recipient: "other@example.invalid" })).status,
    400,
  );
  assert.equal((await request("resend")).status, 409);
  assert.deepEqual(deliveries, []);
  assert.deepEqual(sent, []);
  assert.equal((await request("send")).status, 200);
  assert.deepEqual(sent[0].attachments[0].content, original);
  archive.sent_at = "2026-01-01T10:00:00Z";
  const download = await request("download");
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), duplicate);
  assert.equal((await request("resend")).status, 200);
  assert.deepEqual(sent[1].attachments[0].content, duplicate);
  assert.equal((await request("send")).status, 409);
  archive.encrypted_duplicate_pdf = null;
  assert.equal((await request("preview")).status, 409);
  assert.equal((await request("download")).status, 409);
  assert.equal((await request("resend")).status, 409);
  assert.equal(sent.length, 2);
  assert.deepEqual(deliveries, ["send", "download", "resend"]);
});
