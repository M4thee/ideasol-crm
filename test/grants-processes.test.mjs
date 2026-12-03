import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const client = "10000000-0000-4000-8000-000000000001";
const actor = "10000000-0000-4000-8000-000000000002";
const sale = "10000000-0000-4000-8000-000000000003";
const first = "10000000-0000-4000-8000-000000000004";
const second = "10000000-0000-4000-8000-000000000005";
let canEdit = true;
const cases = new Map();
const progress = new Map();
let contention = false;
const db = {
  auth: {
    getUser: async () => ({ data: { user: { id: actor } }, error: null }),
  },
  from(table) {
    let filters = [],
      mutation,
      value,
      columns = "*",
      single = false,
      guard = false;
    const q = {
      select(v = "*") {
        columns = v;
        return q;
      },
      eq(k, v) {
        filters.push((r) => r[k] === v);
        return q;
      },
      in(k, values) {
        filters.push((r) => values.includes(r[k]));
        return q;
      },
      or() {
        guard = true;
        return q;
      },
      order() {
        return q;
      },
      insert(v) {
        mutation = "insert";
        value = v;
        return q;
      },
      update(v) {
        mutation = "update";
        value = v;
        return q;
      },
      single() {
        single = true;
        return q;
      },
      maybeSingle() {
        single = true;
        return q;
      },
      then(resolve, reject) {
        return Promise.resolve()
          .then(() => {
            let rows;
            if (table === "profiles")
              rows = [{ id: actor, role: "admin", is_active: true }];
            else if (table === "user_permissions")
              rows = [{ user_id: actor, grants: canEdit, grants_view: true }];
            else if (table === "clients") rows = [{ id: client }];
            else if (table === "grant_cases") rows = [...cases.values()];
            else if (table === "grant_case_progress")
              rows = [...progress.values()];
            else throw Error(`Unexpected table: ${table}`);
            if (mutation === "insert") {
              if (cases.has(value.id))
                return { data: null, error: { code: "23505" } };
              const row = {
                ...value,
                status: "draft",
                version: 1,
                supporting_revision: 0,
                supporting_documents: [],
                completed_at: null,
              };
              cases.set(row.id, row);
              progress.set(row.id, {
                case_id: row.id,
                client_id: row.client_id,
                program: row.program,
                created_at: new Date().toISOString(),
                registration_status: "in_progress",
              });
              rows = [row];
            } else {
              rows = rows.filter((r) => filters.every((f) => f(r)));
              if (mutation === "update") {
                if (guard && contention) rows = [];
                rows.forEach((r) => Object.assign(r, value));
              }
            }
            rows = rows.map((r) =>
              columns === "*"
                ? { ...r }
                : Object.fromEntries(columns.split(",").map((k) => [k, r[k]])),
            );
            return { data: single ? rows[0] || null : rows, error: null };
          })
          .then(resolve, reject);
      },
    };
    return q;
  },
};
globalThis.grantsProcessFixture = { db, client, sale };
globalThis.fetch = () => {
  throw Error("No network, email or SMS allowed in process tests");
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@supabase/supabase-js")
      return { url: "fixture:supabase", shortCircuit: true };
    if (specifier.startsWith("@/"))
      return next(
        new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href,
        context,
      );
    if (
      specifier.startsWith(".") &&
      context.parentURL?.endsWith(".ts") &&
      !/\.[a-z]+$/i.test(specifier)
    )
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    const mock = (source) => ({ format: "module", source, shortCircuit: true });
    if (url === "fixture:supabase")
      return mock(
        "export const createClient = () => globalThis.grantsProcessFixture.db;",
      );
    if (url.endsWith("/lib/grants/source.ts"))
      return mock(
        `export async function grantSource() { return {data:{firstName:'Test'},source:{saleId:globalThis.grantsProcessFixture.sale,saleFolderName:'SID000001',contractCosts:{storageGross:'SECRET'}},warnings:[]}; }`,
      );
    if (url.endsWith("/lib/grants/attorneys.ts"))
      return mock(
        "export async function grantAttorneyData(data) {return data;}",
      );
    if (url.endsWith(".ts") && !url.includes("/node_modules/"))
      return mock(
        ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
      );
    return next(url, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fake";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake";
const routes = await import("../app/api/grants/route.ts");
const attachments = await import("../app/api/grants/[id]/attachments/route.ts");
function request(body, suffix = "") {
  return new Request(`https://example.invalid/api/grants${suffix}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: "Bearer fake" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const create = (requestId) =>
  routes.POST(
    request({ clientId: client, program: "pme2", saleId: sale, requestId }),
  );
const edit = (id, body) =>
  attachments.POST(request(body), { params: Promise.resolve({ id }) });
test("same customer may have two independent cases; retry and concurrent create are idempotent", async () => {
  const responses = await Promise.all([create(first), create(first)]);
  assert(responses.every((r) => [200, 201].includes(r.status)));
  assert.equal(cases.size, 1);
  assert.equal((await create(second)).status, 201);
  assert.equal(cases.size, 2);
  assert.equal(progress.size, 2);
  assert.equal(cases.get(first).storage_layout, 2);
  assert.notEqual(
    cases.get(first).supporting_documents,
    cases.get(second).supporting_documents,
  );
  assert.equal((await create(first)).status, 200);
  assert.equal(cases.size, 2);
});
test("list returns only intended process summary; viewer gets no document metadata", async () => {
  cases.get(first).completed_at = "2026-12-03T15:00:00Z";
  const full = await (
    await routes.GET(request(null, `?clientId=${client}`))
  ).json();
  assert.equal(full.cases.length, 2);
  assert.equal(
    full.processes[first].completedAt,
    cases.get(first).completed_at,
  );
  assert.equal(full.processes[first].saleNumber, "SID000001");
  assert(!JSON.stringify(full).includes("SECRET"));
  canEdit = false;
  const viewer = await (
    await routes.GET(request(null, `?clientId=${client}`))
  ).json();
  assert.deepEqual(viewer.processes, {});
  assert.equal(
    (await create("10000000-0000-4000-8000-000000000006")).status,
    403,
  );
  assert.equal(
    (await edit(first, { action: "reset", revision: 0, version: 1 })).status,
    403,
  );
  assert.equal(cases.size, 2);
  canEdit = true;
});
test("remove and reset affect only current case; stale revisions, sent packages and concurrent locks are rejected", async () => {
  const a = cases.get(first),
    b = cases.get(second);
  a.supporting_documents = [
    { id: "a1", kind: "invoices" },
    { id: "a2", kind: "photos" },
  ];
  b.supporting_documents = [{ id: "b1", kind: "invoices" }];
  const originalB = JSON.stringify(b);
  assert.equal(
    (
      await edit(first, {
        action: "remove",
        kind: "invoices",
        version: 1,
        revision: 0,
      })
    ).status,
    200,
  );
  assert.deepEqual(
    a.supporting_documents.map((x) => x.kind),
    ["photos"],
  );
  assert.equal(
    (await edit(first, { action: "reset", version: 1, revision: 0 })).status,
    409,
  );
  assert.equal(a.supporting_documents.length, 1);
  contention = true;
  assert.equal(
    (await edit(first, { action: "reset", version: 1, revision: 1 })).status,
    409,
  );
  contention = false;
  assert.equal(
    (await edit(first, { action: "reset", version: 1, revision: 1 })).status,
    200,
  );
  assert.deepEqual(a.supporting_documents, []);
  assert.equal(a.supporting_revision, 2);
  assert.equal(JSON.stringify(b), originalB);
  for (const status of ["sent", "sending", "attention"]) {
    a.status = status;
    assert.equal(
      (await edit(first, { action: "reset", version: 1, revision: 2 })).status,
      409,
    );
  }
});
