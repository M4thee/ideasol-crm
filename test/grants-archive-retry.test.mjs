import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const root = new URL("../", import.meta.url);
const stubs = new Map(
  [
    [
      "lib/grants/auth.ts",
      `export class GrantError extends Error {constructor(message,status=400){super(message);this.status=status;}} export async function grantActor(){if(!globalThis.archiveFixture.edit)throw new GrantError('Forbidden',403);return {};} export async function accessibleCase(_,id){if(id!==globalThis.archiveFixture.case.id)throw new GrantError('Missing',404);return structuredClone(globalThis.archiveFixture.case);} export async function grantJson(r){return r.json();} export function grantErrorResponse(e){return Response.json({error:e.message},{status:e.status||500});}`,
    ],
    [
      "lib/supabase/admin.ts",
      `export const supabaseAdmin={from:(table)=>globalThis.archiveFixture.from(table)};`,
    ],
    [
      "lib/grants/preparation.ts",
      `import {GrantError} from './auth'; export function grantPackageFingerprint(c){return 'package-'+c.version;} export function validatePreparedCase(c,b){if(b.version!==c.version||b.supportingRevision!==c.supporting_revision)throw new GrantError('Stale',409);}`,
    ],
    [
      "lib/grants/portal/preparation.ts",
      `export async function prepareGrantPortal(){throw Error('Must not prepare or replace a sent client portal');}`,
    ],
    [
      "lib/grants/portal/archive.ts",
      `export async function archivePortalPackage(c,d,save){globalThis.archiveFixture.archiveCalls++;await save(globalThis.archiveFixture.fail ? {archive_error:'Archive unavailable'} : {portal_archive:{fingerprint:'package-'+c.version},archive_error:null});}`,
    ],
  ].map(([p, s]) => [new URL(p, root).href, s]),
);
registerHooks({
  resolve(s, c, next) {
    if (s.startsWith("@/")) s = new URL(s.slice(2) + ".ts", root).href;
    else if (
      s.startsWith(".") &&
      c.parentURL?.endsWith(".ts") &&
      !s.endsWith(".ts")
    )
      s += ".ts";
    return next(s, c);
  },
  load(url, c, next) {
    if (stubs.has(url))
      return { format: "module", source: stubs.get(url), shortCircuit: true };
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
const route = await import("../app/api/grants/[id]/prepare/route.ts");
function fixture() {
  const f = {
    edit: true,
    fail: false,
    archiveCalls: 0,
    case: {
      id: "case",
      version: 8,
      supporting_revision: 6,
      status: "sent",
      lock_id: null,
      lock_until: null,
    },
    delivery: {
      case_id: "case",
      sharing_mode: "portal",
      email_state: "sent",
      sms_state: "sent",
      encrypted_secret: "immutable secret",
      prepared_fingerprint: "package-8",
      archive_error: "Old error",
    },
    updates: [],
  };
  f.from = (table) => {
    const row = table === "grant_cases" ? f.case : f.delivery;
    let values,
      filters = [];
    const q = {
      update(v) {
        values = v;
        return q;
      },
      select() {
        return q;
      },
      eq(k, v) {
        filters.push(() => row[k] === v);
        return q;
      },
      in(k, vs) {
        filters.push(() => vs.includes(row[k]));
        return q;
      },
      or() {
        filters.push(
          () => !row.lock_id || Date.parse(row.lock_until) < Date.now(),
        );
        return q;
      },
      maybeSingle() {
        return q;
      },
      single() {
        return q;
      },
      then(resolve) {
        const found = filters.every((fn) => fn());
        if (found && values) {
          f.updates.push([table, structuredClone(values)]);
          Object.assign(row, values);
        }
        return Promise.resolve({
          data: found ? structuredClone(row) : null,
          error: null,
        }).then(resolve);
      },
    };
    return q;
  };
  globalThis.archiveFixture = f;
  return f;
}
function run(body = {}, id = "case") {
  return route.POST(
    new Request("https://crm.example/api/grants/case/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: 8,
        supportingRevision: 6,
        archiveOnly: true,
        ...body,
      }),
    }),
    { params: Promise.resolve({ id }) },
  );
}
test("retry on sent case archives once without replacing credentials, documents or delivery status", async () => {
  const f = fixture(),
    before = structuredClone(f.delivery);
  const r = await run();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { archived: true });
  assert.equal(f.archiveCalls, 1);
  assert.equal(f.case.status, "sent");
  assert.equal(f.case.lock_id, null);
  for (const field of [
    "encrypted_secret",
    "email_state",
    "sms_state",
    "prepared_fingerprint",
  ])
    assert.equal(f.delivery[field], before[field]);
  assert.equal(f.delivery.archive_error, null);
  assert(
    f.updates
      .filter(([t]) => t === "grant_cases")
      .every(([, v]) =>
        Object.keys(v).every((k) => ["lock_id", "lock_until"].includes(k)),
      ),
  );
});
test("archive failure leaves sent portal and delivery states intact and releases lock", async () => {
  const f = fixture();
  f.fail = true;
  const r = await run();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { archived: false });
  assert.equal(f.delivery.archive_error, "Archive unavailable");
  assert.equal(f.case.status, "sent");
  assert.equal(f.case.lock_id, null);
  assert.equal(f.delivery.email_state, "sent");
  assert.equal(f.delivery.sms_state, "sent");
});
test("refuses stale, legacy, missing access and concurrent operations before archiving", async () => {
  for (const scenario of [
    "version",
    "package",
    "legacy",
    "permission",
    "case",
    "lock",
    "sending",
    "normal-prepare",
  ]) {
    const f = fixture();
    let body = {},
      id = "case";
    if (scenario === "version") body.version = 7;
    if (scenario === "package") f.delivery.prepared_fingerprint = "old";
    if (scenario === "legacy") f.delivery.sharing_mode = "onedrive";
    if (scenario === "permission") f.edit = false;
    if (scenario === "case") id = "other";
    if (scenario === "lock") {
      f.case.lock_id = "other-operation";
      f.case.lock_until = new Date(Date.now() + 60000).toISOString();
    }
    if (scenario === "sending") f.case.status = "sending";
    if (scenario === "normal-prepare") body.archiveOnly = false;
    const r = await run(body, id);
    assert([403, 404, 409].includes(r.status), scenario);
    assert.equal(f.archiveCalls, 0, scenario);
    assert.equal(f.delivery.encrypted_secret, "immutable secret");
    assert.equal(f.delivery.email_state, "sent");
    assert.equal(f.delivery.sms_state, "sent");
  }
});
