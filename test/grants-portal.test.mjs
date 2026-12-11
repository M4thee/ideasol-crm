import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server")
      return {
        url:
          "data:text/javascript," +
          encodeURIComponent(
            `export { NextResponse, NextRequest } from "${new URL("../node_modules/next/server.js", import.meta.url).href}"; export function after(fn) { globalThis.__grantAfter?.(fn); }`,
          ),
        shortCircuit: true,
      };
    if (specifier === "next/server") return next("next/server.js", context);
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
    return next(url, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.GRANTS_SECRET_KEY = "12".repeat(32);
process.env.SMSAPI_TOKEN = "test-only";
process.env.SMSAPI_BASE_URL = "https://sms.example.invalid";
process.env.SMS_TEST_MODE = "false";
let sentCodes = [];
let smsFailure = false;

const security = await import("../lib/grants/portal/security.ts");
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const { prepareGrantPortal } = await import(
  "../lib/grants/portal/preparation.ts"
);
const { grantFolderLink } = await import("../lib/grants/folder-link.ts");
const { grantMailText, grantMailHtml } = await import(
  "../lib/grants/message-content.ts"
);
const { portalInstructionPdf } = await import(
  "../lib/grants/portal/instruction.ts"
);
const { portalManifest } = await import("../lib/grants/portal/server.ts");
const { grantPassword, validGrantPassword } = await import(
  "../lib/grants/secret.ts"
);
const login = await import("../app/api/grant-portal/[token]/login/route.ts");
const codes = await import("../app/api/grant-portal/[token]/code/route.ts");
const otp = await import("../lib/grants/portal/otp.ts");
const listing = await import("../app/api/grant-portal/[token]/route.ts");
const document = await import(
  "../app/api/grant-portal/[token]/documents/[documentId]/route.ts"
);
const upload = await import("../app/api/grant-portal/[token]/uploads/route.ts");
const receipt = await import(
  "../app/api/grant-portal/[token]/uploads/[uploadId]/route.ts"
);
const original = Buffer.from("%PDF-1.7\nSynthetic unsigned fixture\n%%EOF");
const signed = Buffer.from(
  "%PDF-1.7\nSynthetic changed fixture (NOT a real signature)\n%%EOF",
);
const caseId = "00000000-0000-4000-8000-000000000001";
function fixture(id = caseId) {
  const fixtureCaseId = id;
  return {
    id,
    client_id: "client",
    version: 1,
    generated_version: 1,
    supporting_revision: 0,
    data: { phone: "500000001" },
    status: "ready",
    documents: security.DOCUMENT_IDS.map((id, i) => ({
      id,
      name: ["Oświadczenie DNSH", "Protokół odbioru", "Pełnomocnictwo"][i],
      path: `${fixtureCaseId}/1/${id}.pdf`,
      fileName: `0${i + 1}-${id}.pdf`,
      mimeType: "application/pdf",
      sha256: security.digest(original),
    })),
  };
}
function harness(c = fixture()) {
  const tables = {
      grant_cases: [structuredClone(c)],
      grant_deliveries: [],
      grant_portals: [],
      grant_portal_uploads: [],
      grant_portal_otps: [],
      client_activities: [],
    },
    objects = new Map(
      c.documents.map((d) => ["grant-documents/" + d.path, original]),
    ),
    rates = new Map(),
    storageCalls = [];
  const old = {
    from: supabaseAdmin.from,
    storage: supabaseAdmin.storage.from,
    rpc: supabaseAdmin.rpc,
    fetch: globalThis.fetch,
  };
  sentCodes = [];
  smsFailure = false;
  globalThis.fetch = async (url, init) => {
    assert.equal(
      url,
      "https://sms.example.invalid/sms.do",
      "No real network allowed",
    );
    const body = new URLSearchParams(init.body);
    assert.equal(body.get("to"), "48500000001");
    const code = body.get("message").match(/kod do dokumentow: (\d{6})/)[1];
    sentCodes.push(code);
    if (smsFailure) throw Error("simulated timeout");
    return Response.json({
      list: [{ id: "test-receipt-" + sentCodes.length }],
    });
  };
  supabaseAdmin.from = (table) => {
    assert.ok(tables[table], table);
    let op = null,
      value = null,
      columns = "*",
      single = false,
      filters = [],
      limit = Infinity,
      options = {};
    const q = {
      select(s = "*") {
        columns = s;
        return q;
      },
      eq(k, v) {
        filters.push((r) => r[k] === v);
        return q;
      },
      is(k, v) {
        filters.push((r) => r[k] === v || (r[k] === undefined && v === null));
        return q;
      },
      not(k, _op, v) {
        filters.push((r) => r[k] !== v && r[k] !== undefined);
        return q;
      },
      order() {
        return q;
      },
      limit(n) {
        limit = n;
        return q;
      },
      maybeSingle() {
        single = true;
        return q;
      },
      single() {
        single = true;
        return q;
      },
      upsert(v, o) {
        op = "upsert";
        value = v;
        options = o || {};
        return q;
      },
      insert(v) {
        op = "insert";
        value = v;
        return q;
      },
      update(v) {
        op = "update";
        value = v;
        return q;
      },
      then(resolve, reject) {
        try {
          let rows = tables[table].filter((r) => filters.every((f) => f(r)));
          if (op === "insert") {
            const row = {
              received_at: null,
              expires_at: new Date(Date.now() + 7200000).toISOString(),
              ...structuredClone(value),
            };
            tables[table].push(row);
            rows = [row];
          }
          if (op === "upsert") {
            const key = options.onConflict || "case_id",
              found = tables[table].find((r) => r[key] === value[key]);
            if (found) {
              if (!options.ignoreDuplicates)
                Object.assign(found, structuredClone(value));
              rows = [found];
            } else {
              const row = {
                email_state: "new",
                sms_state: "new",
                ...structuredClone(value),
              };
              tables[table].push(row);
              rows = [row];
            }
          }
          if (op === "update")
            rows.forEach((r) => Object.assign(r, structuredClone(value)));
          rows = rows
            .slice(0, limit)
            .map((r) =>
              columns === "*"
                ? structuredClone(r)
                : Object.fromEntries(columns.split(",").map((k) => [k, r[k]])),
            );
          resolve({ data: single ? rows[0] || null : rows, error: null });
        } catch (e) {
          reject(e);
        }
      },
    };
    return q;
  };
  supabaseAdmin.storage.from = (bucket) => ({
    async download(path) {
      storageCalls.push([bucket, path]);
      const b = objects.get(bucket + "/" + path);
      return {
        data: b ? new Blob([b]) : null,
        error: b ? null : Error("Not found"),
      };
    },
    async createSignedUploadUrl(path, options) {
      assert.equal(bucket, security.SIGNED_BUCKET);
      assert.equal(options.upsert, false);
      return {
        data: { signedUrl: "https://test.supabase.co/upload/" + path },
        error: null,
      };
    },
  });
  supabaseAdmin.rpc = async (name, args) => {
    if (name === "claim_grant_portal_limit") {
      const n = (rates.get(args.p_key) || 0) + 1;
      rates.set(args.p_key, n);
      return { data: n <= args.p_limit, error: null };
    }
    const p = tables.grant_portals.find((r) => r.case_id === args.p_case_id);
    const o = tables.grant_portal_otps.find(
      (r) => r.case_id === args.p_case_id,
    );
    if (name === "claim_grant_portal_otp") {
      if (
        !p?.active ||
        p.token_hash !== args.p_token_hash ||
        p.version !== args.p_version ||
        (o && Date.parse(o.requested_at) > Date.now() - 60000)
      )
        return { data: false, error: null };
      const row = {
        case_id: args.p_case_id,
        challenge_id: args.p_challenge_id,
        token_hash: args.p_token_hash,
        version: args.p_version,
        phone_hash: args.p_phone_hash,
        code_hash: args.p_code_hash,
        state: "sending",
        requested_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 600000).toISOString(),
        attempts: 0,
        consumed_at: null,
      };
      if (o) Object.assign(o, row);
      else tables.grant_portal_otps.push(row);
      return { data: true, error: null };
    }
    if (name === "confirm_grant_portal_otp") {
      if (
        !o ||
        o.challenge_id !== args.p_challenge_id ||
        !["sending", "sent"].includes(o.state)
      )
        return { data: false, error: null };
      o.state = "sent";
      if (
        !tables.client_activities.some((r) => r.grant_otp_id === o.challenge_id)
      )
        tables.client_activities.push({
          grant_otp_id: o.challenge_id,
          description: otp.otpMessage("******"),
        });
      return { data: true, error: null };
    }
    if (name === "consume_grant_portal_otp") {
      if (
        !p?.active ||
        !o ||
        o.state !== "sent" ||
        o.challenge_id !== args.p_challenge_id ||
        o.token_hash !== args.p_token_hash ||
        o.version !== args.p_version ||
        o.phone_hash !== args.p_phone_hash ||
        o.expires_at <= new Date().toISOString() ||
        o.attempts >= 5 ||
        o.consumed_at ||
        !o.code_hash
      )
        return { data: false, error: null };
      if (o.code_hash !== args.p_code_hash) {
        o.attempts++;
        if (o.attempts >= 5) o.code_hash = null;
        return { data: false, error: null };
      }
      o.consumed_at = new Date().toISOString();
      o.code_hash = null;
      return { data: true, error: null };
    }
    assert.equal(name, "receive_grant_portal_upload");
    const row = tables.grant_portal_uploads.find(
      (r) => r.id === args.p_id && r.case_id === args.p_case_id,
    );
    assert.ok(row);
    row.sha256 = args.p_sha256;
    row.received_at ||= new Date().toISOString();
    return { data: true, error: null };
  };
  return {
    tables,
    objects,
    rates,
    storageCalls,
    restore() {
      supabaseAdmin.from = old.from;
      supabaseAdmin.storage.from = old.storage;
      supabaseAdmin.rpc = old.rpc;
      globalThis.fetch = old.fetch;
    },
  };
}
const ctx = (token, extra = {}) => ({
  params: Promise.resolve({ token, ...extra }),
});
function req(
  token,
  suffix = "",
  { method = "GET", body, cookie, origin = "https://crm.ideasol.pl" } = {},
) {
  return new Request(
    `https://crm.ideasol.pl/api/grant-portal/${token}${suffix}`,
    {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(method !== "GET"
          ? {
              origin,
              "content-type": "application/json",
              "x-forwarded-for": "192.0.2.50",
            }
          : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
}
async function open(secret) {
  const sent = await codes.POST(
    req(secret.token, "/code", { method: "POST" }),
    ctx(secret.token),
  );
  assert.equal(sent.status, 200, await sent.clone().text());
  const r = await login.POST(
    req(secret.token, "/login", {
      method: "POST",
      body: { code: sentCodes.at(-1) },
    }),
    ctx(secret.token),
  );
  assert.equal(r.status, 200, await r.clone().text());
  assert.match(
    r.headers.get("set-cookie"),
    /HttpOnly; SameSite=Strict; Max-Age=7200; Secure/,
  );
  return r.headers.get("set-cookie").split(";")[0];
}
test("random credentials, salted password verification and sessions cannot be reused for another client", async () => {
  const passwords = new Set(Array.from({ length: 100 }, () => grantPassword()));
  assert.equal(passwords.size, 100);
  for (const p of passwords) assert.ok(validGrantPassword(p));
  const a = await security.hashPassword("Ab12Cd34"),
    b = await security.hashPassword("Ab12Cd34");
  assert.notEqual(a, b);
  assert.ok(await security.verifyPassword("Ab12Cd34", a));
  assert.equal(await security.verifyPassword("bad", a), false);
  const p = {
      case_id: "A",
      token_hash: security.digest("A"),
      password_hash: a,
    },
    now = Date.now(),
    session = security.createSession(p, now);
  assert.ok(security.validSession(p, session, now));
  for (const q of [
    { ...p, case_id: "B" },
    { ...p, token_hash: security.digest("B") },
    { ...p, password_hash: b },
    { ...p, version: 2 },
    { ...p, phone_binding: "changed" },
  ])
    assert.equal(security.validSession(q, session, now), false);
  assert.equal(security.validSession(p, session, now + 7200000), false);
  assert.equal(
    security.validSession(p, session.slice(0, -2) + "xx", now),
    false,
  );
});
test("portal link uses document subdomain and preserves previously issued CRM links", () => {
  const token = security.newToken();
  assert.equal(
    security.portalUrl(token),
    `https://dokumenty.ideasol.pl/dokumenty/${token}`,
  );
  for (const origin of [
    "https://crm.ideasol.pl",
    "https://dokumenty.ideasol.pl",
  ])
    assert.ok(
      security.portalUrlMatchesToken(`${origin}/dokumenty/${token}`, token),
    );
  for (const url of [
    `https://evil.example/dokumenty/${token}`,
    `https://crm.ideasol.pl/login`,
    `${security.portalUrl(token)}?redirect=/login`,
    `https://crm.ideasol.pl@evil.example/dokumenty/${token}`,
  ])
    assert.equal(security.isPortalUrl(url), false);
});
test("preparation is idempotent and credentials never leak through the document list", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const first = await prepareGrantPortal({}, c),
      next = await prepareGrantPortal({}, c);
    assert.deepEqual(first.secret, next.secret);
    assert.equal(h.tables.grant_portals.length, 1);
    const p = h.tables.grant_portals[0];
    assert.equal(p.token_hash, security.digest(first.secret.token));
    assert.equal(first.secret.password, undefined);
    assert.equal(first.secret.auth, "sms_otp");
    assert.ok(p.password_hash);
    assert.equal(
      grantFolderLink(first.delivery.encrypted_secret, c.id, true),
      first.secret.url,
    );
    assert.equal(
      grantFolderLink(first.delivery.encrypted_secret, "other", true),
      null,
    );
    const unauth = await listing.GET(
      req(first.secret.token),
      ctx(first.secret.token),
    );
    assert.equal(unauth.status, 401);
    assert.equal(h.storageCalls.length, 6);
    const cookie = await open(first.secret);
    const r = await listing.GET(
      req(first.secret.token, "", { cookie }),
      ctx(first.secret.token),
    );
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.equal(data.documents.length, 3);
    assert.equal(data.documents[0].revision, c.documents[0].sha256);
    assert.ok(
      !JSON.stringify(data).match(/password|token_hash|path|client_id|data/),
    );
    assert.equal(r.headers.get("cache-control"), "no-store, private");
    const download = await document.GET(
      req(first.secret.token, "", { cookie }),
      ctx(first.secret.token, { documentId: "dnsh" }),
    );
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), original);
    const absent = await document.GET(
      req(first.secret.token, "", { cookie }),
      ctx(first.secret.token, { documentId: "invoices" }),
    );
    assert.equal(absent.status, 404);
  } finally {
    h.restore();
  }
});
test("no data download before OTP; wrong origin, wrong OTP, revoked/expired/stale links are rejected", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c);
    const { token } = secret;
    const before = h.storageCalls.length;
    assert.equal(
      (await document.GET(req(token), ctx(token, { documentId: "dnsh" })))
        .status,
      401,
    );
    assert.equal(h.storageCalls.length, before);
    assert.equal(
      (
        await login.POST(
          req(token, "", {
            method: "POST",
            body: { code: sentCodes.at(-1) },
            origin: "https://evil.example",
          }),
          ctx(token),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await login.POST(
          req(token, "", { method: "POST", body: { code: "bad" } }),
          ctx(token),
        )
      ).status,
      401,
    );
    const cookie = await open(secret),
      p = h.tables.grant_portals[0];
    p.active = false;
    assert.equal(
      (await listing.GET(req(token, "", { cookie }), ctx(token))).status,
      404,
    );
    p.active = true;
    p.expires_at = "2020-01-01";
    assert.equal(
      (await listing.GET(req(token, "", { cookie }), ctx(token))).status,
      404,
    );
    p.expires_at = "2099-01-01";
    h.tables.grant_cases[0].version = 2;
    assert.equal(
      (await listing.GET(req(token, "", { cookie }), ctx(token))).status,
      409,
    );
  } finally {
    h.restore();
  }
});
test("brute-force limit remains enforced across requests", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c);
    for (let n = 0; n < 12; n++)
      assert.equal(
        (
          await login.POST(
            req(secret.token, "", {
              method: "POST",
              body: { code: "wrong" },
            }),
            ctx(secret.token),
          )
        ).status,
        401,
      );
    assert.equal(
      (
        await login.POST(
          req(secret.token, "", {
            method: "POST",
            body: { code: sentCodes.at(-1) },
          }),
          ctx(secret.token),
        )
      ).status,
      429,
    );
  } finally {
    h.restore();
  }
});
test("signed upload is scoped, immutable, rejects original and receives one exact byte-preserving file", async () => {
  const c = fixture(),
    h = harness(c);
  const scheduled = [];
  const previousAfter = globalThis.__grantAfter;
  globalThis.__grantAfter = (callback) => scheduled.push(callback);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      token = secret.token,
      cookie = await open(secret);
    const body = {
      documentId: "dnsh",
      fileName: "DNSH-podpisany.pdf",
      size: signed.length,
    };
    assert.equal(
      (
        await upload.POST(
          req(token, "", {
            method: "POST",
            body: { ...body, documentId: "invoice" },
            cookie,
          }),
          ctx(token),
        )
      ).status,
      422,
    );
    assert.equal(
      (
        await upload.POST(
          req(token, "", {
            method: "POST",
            body: { ...body, size: 30 * 1024 * 1024 },
            cookie,
          }),
          ctx(token),
        )
      ).status,
      422,
    );
    let result = await upload.POST(
      req(token, "", { method: "POST", body, cookie }),
      ctx(token),
    );
    assert.equal(result.status, 200);
    const ticket = await result.json(),
      row = h.tables.grant_portal_uploads[0];
    assert.equal(row.case_id, c.id);
    assert.ok(ticket.uploadUrl.endsWith(row.path));
    assert.equal(
      (
        await receipt.GET(
          req(token, "", { cookie }),
          ctx(token, { uploadId: row.id }),
        )
      ).status,
      404,
    );
    h.objects.set(security.SIGNED_BUCKET + "/" + row.path, signed);
    for (let n = 0; n < 2; n++) {
      result = await upload.PATCH(
        req(token, "", { method: "PATCH", body: { uploadId: row.id }, cookie }),
        ctx(token),
      );
      assert.equal(result.status, 200, await result.clone().text());
    }
    assert.equal(h.tables.grant_portal_uploads.length, 1);
    assert.equal(
      scheduled.length,
      1,
      "duplicate receipt must not schedule duplicate verification",
    );
    const r = await receipt.GET(
      req(token, "", { cookie }),
      ctx(token, { uploadId: row.id }),
    );
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), signed);
    const second = fixture("00000000-0000-4000-8000-000000000002");
    h.tables.grant_cases.push(second);
    for (const d of second.documents)
      h.objects.set("grant-documents/" + d.path, original);
    const other = await prepareGrantPortal({}, second),
      cookie2 = await open(other.secret);
    assert.equal(
      (
        await receipt.GET(
          req(other.secret.token, "", { cookie: cookie2 }),
          ctx(other.secret.token, { uploadId: row.id }),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await upload.PATCH(
          req(other.secret.token, "", {
            method: "PATCH",
            body: { uploadId: row.id },
            cookie: cookie2,
          }),
          ctx(other.secret.token),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await listing.GET(
          req(other.secret.token, "", { cookie }),
          ctx(other.secret.token),
        )
      ).status,
      401,
    );
    const unchanged = await upload.POST(
      req(token, "", {
        method: "POST",
        body: { ...body, size: original.length },
        cookie,
      }),
      ctx(token),
    );
    const unchangedTicket = await unchanged.json(),
      unchangedRow = h.tables.grant_portal_uploads.find(
        (u) => u.id === unchangedTicket.uploadId,
      );
    h.objects.set(security.SIGNED_BUCKET + "/" + unchangedRow.path, original);
    assert.equal(
      (
        await upload.PATCH(
          req(token, "", {
            method: "PATCH",
            body: { uploadId: unchangedRow.id },
            cookie,
          }),
          ctx(token),
        )
      ).status,
      422,
    );
    assert.equal(unchangedRow.received_at, null);
    // Reordered JSONB properties do not invalidate unchanged packages with receipts.
    h.tables.grant_portals[0].documents =
      h.tables.grant_portals[0].documents.map((d) =>
        Object.fromEntries(Object.entries(d).reverse()),
      );
    await prepareGrantPortal({}, c);
    await assert.rejects(
      prepareGrantPortal(
        {},
        {
          ...c,
          version: 2,
          documents: c.documents.map((d) => ({
            ...d,
            path: d.path.replace("/1/", "/2/"),
          })),
        },
      ),
      /odesłał/,
    );
  } finally {
    globalThis.__grantAfter = previousAfter;
    h.restore();
  }
});
test("legacy sent cases cannot silently change link/password; invalid manifests never publish", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    h.tables.grant_deliveries.push({
      case_id: c.id,
      version: 1,
      sharing_mode: "onedrive",
      email_state: "sent",
      sms_state: "new",
    });
    await assert.rejects(prepareGrantPortal({}, c), /wcześniej przez OneDrive/);
    assert.equal(h.tables.grant_portals.length, 0);
    assert.throws(
      () =>
        portalManifest(
          c.id,
          1,
          c.documents.map((d, i) =>
            i === 0 ? { ...d, path: "other/1/dnsh.pdf" } : d,
          ),
        ),
      /Nieprawidłowy/,
    );
    assert.throws(
      () =>
        portalManifest(c.id, 1, [
          c.documents[0],
          c.documents[0],
          c.documents[2],
        ]),
      /Nieprawidłowy/,
    );
  } finally {
    h.restore();
  }
});
test("mail explains same-link return without CRM login; old SharePoint mails remain unchanged", () => {
  const url = security.portalUrl(security.newToken()),
    text = grantMailText(url),
    html = grantMailHtml(url);
  assert.match(text, /Nie potrzebujesz konta ani loginu do CRM/);
  assert.match(text, /wróć pod ten sam link/);
  assert.doesNotMatch(text, /folderu|odesłać w odpowiedzi/);
  assert.match(html, /font-size:10px/);
  assert.match(
    grantMailText("https://ideasolpv.sharepoint.com/:f:/s/test/abc"),
    /odesłać w odpowiedzi/,
  );
  assert.throws(() => grantMailText("https://evil.example/documents"));
});
test("new signing instruction is a single-page PDF", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await portalInstructionPdf();
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync("tmp/portal", { recursive: true });
  writeFileSync("tmp/portal/instrukcja.pdf", pdf);
});
test("public pages never redirect to CRM login, including maintenance; the new subdomain refuses CRM screens", async () => {
  const { proxy } = await import("../proxy.ts");
  const { NextRequest } = await import("next/server.js");
  const old = process.env.MAINTENANCE_MODE;
  process.env.MAINTENANCE_MODE = "true";
  try {
    for (const origin of [
      "https://crm.ideasol.pl",
      "https://dokumenty.ideasol.pl",
    ]) {
      for (const path of [
        "/dokumenty",
        "/dokumenty/" + security.newToken(),
        "/api/grant-portal/health",
      ]) {
        const r = await proxy(new NextRequest(origin + path));
        assert.equal(r.status, 200);
        assert.equal(r.headers.get("location"), null);
        assert.equal(r.headers.get("cache-control"), "no-store, private");
        assert.match(
          r.headers.get("content-security-policy"),
          /frame-ancestors 'none'/,
        );
      }
    }
    for (const path of [
      "/login",
      "/",
      "/admin/users",
      "/clients",
      "/api/grants",
    ]) {
      const r = await proxy(
        new NextRequest("https://dokumenty.ideasol.pl" + path),
      );
      if (path === "/")
        assert.equal(new URL(r.headers.get("location")).pathname, "/dokumenty");
      else assert.equal(r.status, 404);
    }
    assert.equal(
      (await proxy(new NextRequest("https://crm.ideasol.pl/clients"))).status,
      307,
    );
    for (const path of [
      "/",
      "/clients",
      "/login",
      "/brand/ideasol-portal.png",
    ]) {
      const r = await proxy(
        new NextRequest("http://localhost:3918" + path, {
          headers: { host: "dokumenty.ideasol.pl" },
        }),
      );
      if (path === "/")
        assert.equal(
          r.headers.get("location"),
          "https://dokumenty.ideasol.pl/dokumenty",
        );
      else if (path.endsWith(".png")) assert.equal(r.status, 200);
      else assert.equal(r.status, 404);
    }
  } finally {
    if (old === undefined) delete process.env.MAINTENANCE_MODE;
    else process.env.MAINTENANCE_MODE = old;
  }
});
test("internal archive never creates sharing links and an archive failure does not invalidate the portal", async () => {
  const { archivePortalPackage } = await import(
    "../lib/grants/portal/archive.ts"
  );
  const { GrantOneDrive } = await import("../lib/grants/onedrive.ts");
  const c = fixture(),
    h = harness(c),
    old = GrantOneDrive.connect,
    calls = [];
  try {
    const p = await prepareGrantPortal({}, c);
    p.delivery.folder_name = "SID12345678";
    GrantOneDrive.connect = async () => ({
      driveId: "archive-drive",
      async createFolder(name) {
        assert.equal(name, "portal-" + c.id);
        return { id: "private-case" };
      },
      async verifyPrivateCaseFolder() {},
      async createCaseSubfolder(parent, name) {
        assert.equal(parent, "private-case");
        return {
          id:
            name === "Dokumenty do podpisu"
              ? "private-signatures"
              : "private-internal",
        };
      },
      async verifyPrivateFolderLink() {},
      async verifyPrivateDocuments() {},
      async rename(id, name, suffix) {
        assert.equal(id, "private-case");
        assert.equal(name, "SID12345678");
        // The legacy archive for this same case can already own the old suffix.
        assert.notEqual(suffix, c.id.slice(0, 8));
        assert.equal(suffix, `${c.id.slice(0, 8)}-portal`);
        return `${name} (${suffix})`;
      },
      async put(folder, name, bytes) {
        calls.push({ folder, name, sha: security.digest(bytes) });
        return { id: name, eTag: "etag" };
      },
      async protect() {
        throw Error("Must never share");
      },
    });
    await archivePortalPackage(c, p.delivery, p.save);
    assert.equal(p.delivery.archive_error, null);
    assert.equal(
      calls.filter((v) => v.folder === "private-signatures").length,
      3,
    );
    assert.equal(
      calls.filter((v) => v.folder === "private-internal").length,
      1,
    );
    const cookie = await open(p.secret);
    assert.equal(
      (
        await listing.GET(
          req(p.secret.token, "", { cookie }),
          ctx(p.secret.token),
        )
      ).status,
      200,
    );
    GrantOneDrive.connect = async () => {
      throw Error("Microsoft unavailable");
    };
    await archivePortalPackage(c, p.delivery, p.save);
    assert.match(p.delivery.archive_error, /CRM/);
    assert.equal(
      (
        await listing.GET(
          req(p.secret.token, "", { cookie }),
          ctx(p.secret.token),
        )
      ).status,
      200,
    );
  } finally {
    GrantOneDrive.connect = old;
    h.restore();
  }
});

test("OTP metadata is masked, GET sends nothing, same-origin is required and double clicks send once", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      t = secret.token;
    assert.deepEqual(await (await login.GET(req(t), ctx(t))).json(), {
      phoneHint: "5** *** 001",
    });
    assert.equal(sentCodes.length, 0);
    assert.equal(
      (
        await codes.POST(
          req(t, "/code", { method: "POST", origin: "https://evil.example" }),
          ctx(t),
        )
      ).status,
      403,
    );
    assert.equal(sentCodes.length, 0);
    const results = await Promise.all([
      codes.POST(req(t, "/code", { method: "POST" }), ctx(t)),
      codes.POST(req(t, "/code", { method: "POST" }), ctx(t)),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
    assert.equal(sentCodes.length, 1);
    const result = await results.find((r) => r.status === 200).json();
    assert.deepEqual(Object.keys(result).sort(), [
      "expiresIn",
      "phoneHint",
      "retryAfter",
      "sent",
    ]);
    const row = h.tables.grant_portal_otps[0];
    assert.match(row.code_hash, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(h.tables).includes(sentCodes[0]));
    assert.match(h.tables.client_activities[0].description, /\*{6}/);
    assert.equal(otp.maskedPhone("+48 516 760 754"), "5** *** 754");
    for (let i = 0; i < 100; i++) assert.match(otp.newOtp(), /^\d{6}$/);
  } finally {
    h.restore();
  }
});
test("OTP can be used once; old static passwords and sessions for a changed phone cannot authorize", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      t = secret.token;
    await codes.POST(req(t, "/code", { method: "POST" }), ctx(t));
    assert.equal(
      (
        await login.POST(
          req(t, "/login", {
            method: "POST",
            body: { password: sentCodes[0] },
          }),
          ctx(t),
        )
      ).status,
      401,
    );
    const responses = await Promise.all(
      [1, 2].map(() =>
        login.POST(
          req(t, "/login", { method: "POST", body: { code: sentCodes[0] } }),
          ctx(t),
        ),
      ),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401]);
    const cookie = responses
      .find((r) => r.status === 200)
      .headers.get("set-cookie")
      .split(";")[0];
    h.tables.grant_cases[0].data.phone = "500000002";
    assert.equal(
      (await listing.GET(req(t, "", { cookie }), ctx(t))).status,
      401,
    );
  } finally {
    h.restore();
  }
});
test("OTP expires, five wrong attempts block it and resend invalidates an earlier challenge", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      t = secret.token;
    const check = (code) =>
      login.POST(req(t, "/login", { method: "POST", body: { code } }), ctx(t));
    const send = () => codes.POST(req(t, "/code", { method: "POST" }), ctx(t));
    await send();
    const first = sentCodes[0],
      row = h.tables.grant_portal_otps[0];
    row.expires_at = "2020-01-01";
    assert.equal((await check(first)).status, 401);
    row.requested_at = "2020-01-01";
    await send();
    assert.equal((await check(first)).status, 401);
    const wrong = sentCodes.at(-1) === "999999" ? "111111" : "999999";
    for (let i = 0; i < 4; i++) assert.equal((await check(wrong)).status, 401);
    assert.equal(row.attempts, 5);
    assert.equal(row.code_hash, null);
    assert.equal((await check(sentCodes.at(-1))).status, 401);
    row.requested_at = "2020-01-01";
    await send();
    assert.equal((await check(sentCodes.at(-1))).status, 200);
  } finally {
    h.restore();
  }
});
test("SMS provider uncertainty fails closed, cooldown prevents retry and phone limits apply across links", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      t = secret.token;
    smsFailure = true;
    const send = () => codes.POST(req(t, "/code", { method: "POST" }), ctx(t));
    assert.equal((await send()).status, 503);
    const row = h.tables.grant_portal_otps[0];
    assert.equal(row.state, "uncertain");
    assert.equal(row.code_hash, null);
    assert.equal((await send()).status, 429);
    assert.equal(sentCodes.length, 1);
    assert.equal(h.tables.client_activities.length, 0);
    smsFailure = false;
    for (let i = 0; i < 4; i++) {
      row.requested_at = "2020-01-01";
      assert.equal((await send()).status, 200);
    }
    row.requested_at = "2020-01-01";
    const blocked = await send();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("Retry-After"), "3600");
    assert.equal(sentCodes.length, 5);
  } finally {
    h.restore();
  }
});
test("OTP rejects a changed recipient and never routes authentication codes to a different test phone", async () => {
  const c = fixture(),
    h = harness(c);
  try {
    const { secret } = await prepareGrantPortal({}, c),
      t = secret.token;
    await codes.POST(req(t, "/code", { method: "POST" }), ctx(t));
    h.tables.grant_cases[0].data.phone = "500000002";
    assert.equal(
      (
        await login.POST(
          req(t, "/login", { method: "POST", body: { code: sentCodes[0] } }),
          ctx(t),
        )
      ).status,
      401,
    );
    process.env.SMS_TEST_MODE = "true";
    process.env.SMS_TEST_PHONE = "500000003";
    assert.equal(
      (await codes.POST(req(t, "/code", { method: "POST" }), ctx(t))).status,
      503,
    );
    assert.equal(sentCodes.length, 1);
  } finally {
    process.env.SMS_TEST_MODE = "false";
    delete process.env.SMS_TEST_PHONE;
    h.restore();
  }
});
