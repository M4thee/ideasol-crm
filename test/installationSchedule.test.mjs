import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const version = "2026-12-29T10:00:00.123456+00:00";
const profile = { id: "operator", role: "owner", is_active: true };
const permission = { realization: true };
const sale = {
  id: "sale",
  seller_id: "seller",
  customer_phone: "500600700",
  contract_number: "TEST",
  installation_at: "2027-01-11T08:00:00.000Z",
  installation_installer_id: "installer",
};
const calls = [];
const updates = [];
const filters = [];
const outbox = [];
let rpcResult = null;
const automation = {
  id: "reminder",
  message_type: "installation_reminder_24h",
  offset_minutes: 1440,
  message_template: "Montaż {{installation_date}} {{installation_time}}",
};
globalThis.scheduleDb = {
  auth: { getUser: async () => ({ data: { user: profile } }) },
  from(table) {
    const rows = {
      sales: sale,
      profiles: profile,
      user_permissions: permission,
      installers: { id: "installer", company_name: "Test", active: true },
    };
    return {
      in() {
        return this;
      },
      select() {
        return this;
      },
      update(patch) {
        updates.push([table, patch]);
        return this;
      },
      eq() {
        return this;
      },
      lt() {
        return this;
      },
      order() {
        return this;
      },
      is(field, val) {
        filters.push([table, field, val]);
        return this;
      },
      gte(field, val) {
        filters.push([table, field, val]);
        return this;
      },
      lte(field, val) {
        filters.push([table, field, val]);
        return this;
      },
      limit() {
        return { data: [sale] };
      },
      maybeSingle() {
        return { data: rows[table] };
      },
    };
  },
  rpc(name, args) {
    calls.push({ name, args });
    return { data: rpcResult };
  },
};
globalThis.scheduleSend = (message) => {
  outbox.push(message);
  return { providerMessageId: "test" };
};
globalThis.scheduleAutomation = automation;
const mocks = {
  "server-only": "",
  "@/lib/supabase/admin": "export const supabaseAdmin=globalThis.scheduleDb",
  "@/lib/smsSender": "export const getConfiguredSmsSender=()=> 'Test'",
  "@/lib/automaticSmsServer":
    "export const getActiveSmsAutomations=()=>[globalThis.scheduleAutomation]",
  "@/lib/smsapi":
    "export const normalizePolishPhoneNumber=x=>x, removePolishDiacritics=x=>x, canSendAutomaticSmsToRecipient=()=>true, sendSmsApiMessage=globalThis.scheduleSend",
};
registerHooks({
  resolve(id, context, next) {
    if (Object.hasOwn(mocks, id))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(mocks[id]),
      };
    if (id === "next/server") return next("next/server.js", context);
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        context,
      );
    if (
      id.startsWith(".") &&
      context.parentURL?.endsWith(".ts") &&
      !id.endsWith(".ts")
    )
      return next(id + ".ts", context);
    return next(id, context);
  },
});
const { PATCH } = await import(
  "../app/api/sales/[id]/installation-schedule/route.ts"
);
const { GET } = await import(
  "../app/api/cron/installation-sms-reminders/route.ts"
);
function patch(action, fields = {}) {
  return PATCH(
    new Request("https://example.invalid/", {
      method: "PATCH",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify({ version, action, ...fields }),
    }),
    { params: Promise.resolve({ id: sale.id }) },
  );
}

test("Zmiana wymaga dostępu do realizacji i sprzedaży, poprawnej wersji oraz polskiego czasu", async () => {
  permission.realization = false;
  assert.equal((await patch("cancel_reminder")).status, 403);
  permission.realization = true;
  profile.role = "seller";
  assert.equal((await patch("clear_date")).status, 404);
  profile.role = "owner";
  sale.is_incognito = true;
  assert.equal((await patch("resume_reminder")).status, 404);
  sale.is_incognito = false;
  assert.equal((await patch("pdf")).status, 400);
  assert.equal((await patch("cancel_reminder", { version: null })).status, 400);
  assert.equal(
    (await patch("reschedule", { date: "2099-02-31", time: "13:00" })).status,
    400,
  );
  assert.equal(calls.length, 0);
  rpcResult = { version };
  assert.equal(
    (await patch("reschedule", { date: "2099-01-11", time: "09:00" })).status,
    200,
  );
  assert.deepEqual(calls.at(-1), {
    name: "save_installation_schedule",
    args: {
      p_action: "reschedule",
      p_version: version,
      p_sale_id: "sale",
      p_at: "2099-01-11T08:00:00.000Z",
    },
  });
  for (const action of ["cancel_reminder", "resume_reminder", "clear_date"]) {
    assert.equal((await patch(action)).status, 200);
    assert.deepEqual(calls.at(-1).args, {
      p_action: action,
      p_version: version,
      p_sale_id: sale.id,
    });
  }
  rpcResult = { conflict: "sending" };
  assert.equal((await patch("cancel_reminder")).status, 409);
  assert.equal(outbox.length, 0);
});

test("Harmonogram pomija anulowane terminy i ponownie sprawdza aktualność przed wysyłką", async (t) => {
  const prior = process.env.CRON_SECRET;
  t.after(() => {
    if (prior === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prior;
  });
  process.env.CRON_SECRET = "fixture";
  t.mock.method(Date, "now", () => Date.parse("2027-01-10T08:00:00Z"));
  const run = async (dry = false) =>
    (
      await GET({
        headers: new Headers({ authorization: "Bearer fixture" }),
        nextUrl: new URL("https://example.invalid/?dryRun=" + dry),
      })
    ).json();
  calls.length = 0;
  assert.equal((await run(true)).sent, 0);
  assert.equal(calls.length, 0);
  assert.equal(updates.length, 0);
  assert.deepEqual(filters[0], [
    "sales",
    "installation_sms_reminder_cancelled_at",
    null,
  ]);
  assert.deepEqual(filters[2], [
    "sales",
    "installation_at",
    sale.installation_at,
  ]);
  rpcResult = null;
  assert.equal((await run()).skipped, 1);
  assert.equal(outbox.length, 0);
  assert.equal(calls[0].name, "claim_installation_reminder");
  assert.equal(calls[0].args.p_at, sale.installation_at);
  assert.equal(calls[0].args.p_installer_id, sale.installation_installer_id);
  rpcResult = "mock-sms-id";
  assert.equal((await run()).sent, 1);
  assert.equal(outbox.length, 1);
  assert.match(outbox[0].message, /11\.01\.2027.*09:00/);
});

test("Generowanie PDF zapisuje datę razem ze zleceniem i nie nadpisze zmiany z drugiej karty", async () => {
  const { POST } = await import(
    "../app/api/sales/[id]/installation-order-pdf/route.ts"
  );
  function pdf() {
    return POST(
      new Request("https://example.invalid/", {
        method: "POST",
        headers: { authorization: "Bearer test" },
        body: JSON.stringify({
          version,
          installerId: "installer",
          installationDate: "2027-01-11",
          installationTime: "09:00",
        }),
      }),
      { params: Promise.resolve({ id: sale.id }) },
    );
  }
  rpcResult = { version };
  const before = outbox.length;
  const response = await pdf();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(
    Buffer.from(await response.arrayBuffer())
      .subarray(0, 4)
      .toString(),
    "%PDF",
  );
  const { name, args } = calls.at(-1);
  assert.equal(name, "save_installation_schedule");
  assert.equal(args.p_action, "pdf");
  assert.equal(args.p_at, "2027-01-11T08:00:00.000Z");
  assert.equal(args.p_version, version);
  rpcResult = { conflict: "changed" };
  assert.equal((await pdf()).status, 409);
  assert.equal(outbox.length, before);
});
