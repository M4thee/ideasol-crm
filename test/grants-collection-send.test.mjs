import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import ts from "typescript";
const moduleText = (source) => ({
  url: "data:text/javascript," + encodeURIComponent(source),
  shortCircuit: true,
});
registerHooks({
  resolve(s, c, next) {
    if (s === "@supabase/supabase-js")
      return moduleText(
        "export const createClient=(...args)=>globalThis.__collectionClient(...args)",
      );
    if (s === "@/lib/grants/messages")
      return moduleText(
        "export const grantMessenger=(...args)=>globalThis.__collectionMessenger(...args)",
      );
    if (s === "@/lib/grants/portal/availability")
      return moduleText("export const assertPortalAvailable=async()=>{}");
    if (s.startsWith("@/"))
      return next(new URL("../" + s.slice(2) + ".ts", import.meta.url).href, c);
    if (
      s.startsWith(".") &&
      c.parentURL?.endsWith(".ts") &&
      !/\.[a-z]+$/i.test(s)
    )
      return next(s + ".ts", c);
    return next(s, c);
  },
  load(url, c, next) {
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
    return next(url, c);
  },
});
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://test.invalid",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test",
  SUPABASE_SERVICE_ROLE_KEY: "test",
  GRANTS_SECRET_KEY: "12".repeat(32),
});
const caseId = "00000000-0000-4000-8000-000000000001",
  actor = "00000000-0000-4000-8000-000000000002";
let tables, sends, receipts, fail, delay;
function reset() {
  sends = 0;
  receipts = 0;
  fail = false;
  delay = null;
  tables = {
    grant_cases: [
      {
        id: caseId,
        client_id: "client",
        version: 1,
        generated_version: null,
        supporting_revision: 0,
        status: "draft",
        data: {
          workflowMode: "collection",
          email: "test@example.invalid",
          phone: "500000001",
        },
        documents: [],
        client_document_requests: ["bank", "osd"],
      },
    ],
    grant_portals: [],
    grant_deliveries: [],
    profiles: [{ id: actor, display_name: "Test", is_active: true }],
    user_permissions: [{ user_id: actor, grants: true }],
  };
}
class Query {
  constructor(table, token) {
    this.table = table;
    this.token = token;
    this.filters = [];
    this.isSingle = false;
  }
  select() {
    return this;
  }
  eq(k, v) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  in(k, vs) {
    this.filters.push((r) => vs.includes(r[k]));
    return this;
  }
  or() {
    this.filters.push(
      (r) => !r.lock_id || Date.parse(r.lock_until) < Date.now(),
    );
    return this;
  }
  maybeSingle() {
    this.isSingle = true;
    return this;
  }
  single() {
    this.isSingle = true;
    return this;
  }
  update(v) {
    this.op = "update";
    this.value = v;
    return this;
  }
  upsert(v, o) {
    this.op = "upsert";
    this.value = v;
    this.options = o;
    return this;
  }
  then(resolve, reject) {
    try {
      let rows = (this.token === "hidden" ? [] : tables[this.table]).filter(
        (r) => this.filters.every((f) => f(r)),
      );
      if (this.op === "update")
        rows.forEach((r) => Object.assign(r, structuredClone(this.value)));
      if (this.op === "upsert") {
        let r = tables[this.table].find(
          (r) => r.case_id === this.value.case_id,
        );
        if (r) {
          if (!this.options?.ignoreDuplicates)
            Object.assign(r, structuredClone(this.value));
        } else {
          r = {
            email_state: "new",
            sms_state: "new",
            collection_email_state: "new",
            ...structuredClone(this.value),
          };
          tables[this.table].push(r);
        }
        rows = [r];
      }
      resolve({
        data: structuredClone(this.isSingle ? rows[0] || null : rows),
        error: null,
      });
    } catch (e) {
      reject(e);
    }
  }
}
const db = {
  auth: {
    getUser: async (token) => ({
      data: { user: token === "bad" ? null : { id: actor } },
    }),
  },
  from: (t) => new Query(t),
  rpc: async (name) => {
    assert.equal(name, "confirm_grant_collection_email");
    receipts++;
    tables.grant_portals[0].collection_email_state = "sent";
    return { error: null };
  },
};
globalThis.__collectionClient = (_u, _k, opts) =>
  opts?.global
    ? { from: (t) => new Query(t, opts.global.headers.Authorization.slice(7)) }
    : db;
globalThis.__collectionMessenger = (data, id) => ({
  verify: async () => {},
  email: async (url, collection) => {
    assert.equal(id, caseId);
    assert.equal(data.email, "test@example.invalid");
    assert.equal(collection, true);
    assert.match(url, /\/dokumenty\//);
    sends++;
    if (delay) await delay;
    if (fail) throw Error("synthetic timeout");
    return "synthetic-only-receipt";
  },
});
const route = await import("../app/api/grants/[id]/collect/route.ts");
function call(
  body = { confirmed: true, version: 1, supportingRevision: 0 },
  token = "test",
) {
  return route.POST(
    new Request("https://crm.ideasol.pl/api/grants/" + caseId + "/collect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: caseId }) },
  );
}
test("collection mail requires edit permission, accessible case, explicit confirmation and current version before transport", async () => {
  reset();
  assert.equal((await call(undefined, "")).status, 401);
  assert.equal((await call(undefined, "bad")).status, 401);
  assert.equal((await call(undefined, "hidden")).status, 404);
  tables.user_permissions[0].grants = false;
  assert.equal((await call()).status, 403);
  tables.user_permissions[0].grants = true;
  for (const body of [
    { confirmed: false, version: 1, supportingRevision: 0 },
    { confirmed: true, version: 2, supportingRevision: 0 },
  ])
    assert((await call(body)).status >= 400);
  assert.equal(sends, 0);
  assert.equal(tables.grant_portals.length, 0);
});
test("collection send is idempotent and does not lock the case or consume later signing delivery", async () => {
  reset();
  const r = await call();
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(sends, 1);
  assert.equal(receipts, 1);
  assert.equal((await call()).status, 200);
  assert.equal(sends, 1);
  assert.equal(receipts, 1);
  assert.equal(tables.grant_cases[0].status, "draft");
  assert.equal(tables.grant_cases[0].lock_id, null);
  assert.equal(tables.grant_deliveries[0].email_state, "new");
  assert.equal(tables.grant_portals[0].mode, "collection");
  assert.deepEqual(tables.grant_portals[0].documents, []);
});
test("double click and uncertain provider result cannot send twice", async () => {
  reset();
  let release;
  delay = new Promise((r) => (release = r));
  const first = call();
  for (let attempt = 0; sends === 0 && attempt < 1000; attempt++)
    await new Promise((r) => setTimeout(r, 1));
  assert.equal(sends, 1, "first request reached the transport");
  assert.equal((await call()).status, 409);
  assert.equal(sends, 1);
  release();
  assert.equal((await first).status, 200);
  reset();
  fail = true;
  assert.equal((await call()).status, 500);
  assert.equal(tables.grant_portals[0].collection_email_state, "uncertain");
  assert.equal(tables.grant_cases[0].lock_id, null);
  assert.equal((await call()).status, 409);
  assert.equal(sends, 1);
  assert.equal(receipts, 0);
});

test("explicit collection or missing choice blocks generation, preparation and signing send before files or messages", async () => {
  const generate = await import("../app/api/grants/[id]/generate/route.ts");
  const prepare = await import("../app/api/grants/[id]/prepare/route.ts");
  const send = await import("../app/api/grants/[id]/send/route.ts");
  for (const mode of ["collection", ""]) {
    reset();
    const c = tables.grant_cases[0];
    c.data.workflowMode = mode;
    c.status = "ready";
    c.generated_version = c.version;
    c.documents = ["dnsh", "protocol", "attorney"].map((id) => ({
      id,
      fileName: id + ".pdf",
      mimeType: "application/pdf",
    }));
    for (const route of [generate, prepare, send]) {
      const result = await route.POST(
        new Request("https://crm.ideasol.pl/api/grants/" + caseId, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer test",
          },
          body: JSON.stringify({
            version: 1,
            supportingRevision: 0,
            confirmed: true,
          }),
        }),
        { params: Promise.resolve({ id: caseId }) },
      );
      assert.equal(result.status, 409, await result.clone().text());
      assert.match((await result.json()).error, /brakujące załączniki/);
    }
    assert.equal(sends, 0);
    assert.equal(tables.grant_portals.length, 0);
    assert.equal(tables.grant_deliveries.length, 0);
  }
  reset();
  tables.grant_cases[0].data.workflowMode = "signatures";
  assert.equal(
    (await call()).status,
    409,
    "signing choice cannot silently send a collection invitation",
  );
  assert.equal(sends, 0);
});
