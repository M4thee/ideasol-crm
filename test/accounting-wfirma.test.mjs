import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID, randomBytes } from "node:crypto";
import { NextRequest } from "next/server.js";

const origin = "https://crm.ideasol.pl";
const api = origin + "/api/admin/wfirma";
const keys = {
  companyId: "1538",
  action: "keys",
  appKey: "mock-app-5",
  accessKey: "mock-access-6",
  secretKey: "mock-secret-7",
};
const oauth = {
  companyId: keys.companyId,
  action: "oauth",
  clientId: "mock-client-8",
  clientSecret: "mock-secret-9",
};
const org = { id: 1538, name: "IdeaSol", nip: "PL 959-20-95-104" };
const denySecrets = /mock-(access|secret|app|bearer)|private-code|sealed/;
const actor = randomUUID();
let row = {
  singleton: true,
  revision: randomUUID(),
  sealed: null,
  method: null,
  company_id: null,
  company_name: null,
  verified_at: null,
  checked_at: null,
  expires_at: null,
  last_error: null,
};
const calls = [];
let mode = "ok";
Object.assign(process.env, {
  WFIRMA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  VERCEL_ENV: "production",
  WFIRMA_PAYMENTS_ENABLED: "false",
});
globalThis.wfMock = {
  auth: { getUser: async (id) => ({ data: { user: { id } } }) },
  from(table) {
    const where = {};
    let changes;
    return {
      select() {
        return this;
      },
      eq(k, v) {
        where[k] = v;
        return this;
      },
      update(p) {
        changes = p;
        return this;
      },
      async single() {
        return this.maybeSingle();
      },
      async maybeSingle() {
        const record =
          table === "profiles"
            ? {
                id: where.id,
                role: where.id === "seller" ? "seller" : "admin",
                is_active: where.id !== "inactive",
              }
            : row;
        assert.ok(["profiles", "accounting_wfirma_connection"].includes(table));
        if (!Object.entries(where).every(([k, v]) => record[k] === v))
          return { data: null };
        if (changes) Object.assign(record, changes);
        return { data: { ...record } };
      },
    };
  },
};
registerHooks({
  resolve(id, ctx, next) {
    if (id === "next/server") return next("next/server.js", ctx);
    if (id === "server-only" || id === "@/lib/supabase/admin")
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            id === "server-only"
              ? ""
              : "export const supabaseAdmin=globalThis.wfMock",
          ),
      };
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        ctx,
      );
    if (
      (id.startsWith("./") || id.startsWith("../")) &&
      ctx.parentURL?.includes("/lib/")
    )
      return next(id + ".ts", ctx);
    return next(id, ctx);
  },
});
globalThis.fetch = async (url, options) => {
  const u = new URL(url);
  calls.push({ url: u, options });
  assert.equal(u.origin, "https://api2.wfirma.pl");
  assert.doesNotMatch(u.href, denySecrets);
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  if (u.pathname === "/oauth2/token") {
    assert.equal(options.method, "POST");
    assert.equal(options.body.get("code"), "private-code");
    assert.equal(options.body.get("client_secret"), oauth.clientSecret);
    assert.equal(options.body.get("redirect_uri"), api + "/callback");
    assert.equal(u.searchParams.get("oauth_version"), "2");
    return Response.json({
      access_token: "mock-bearer",
      expires_in: 3600,
      token_type: "bearer",
    });
  }
  assert.equal(options.method, "GET");
  assert.equal(u.pathname, "/companies/get/1538");
  assert.equal(u.searchParams.get("company_id"), "1538");
  if (options.headers.Authorization) {
    assert.equal(options.headers.Authorization, "Bearer mock-bearer");
    assert.equal(u.searchParams.get("oauth_version"), "2");
    assert.equal(options.headers.secretKey, undefined);
  } else {
    for (const k of ["appKey", "accessKey", "secretKey"])
      assert.equal(options.headers[k], keys[k]);
    assert.equal(u.searchParams.has("oauth_version"), false);
  }
  if (mode === "fail") throw Error(keys.secretKey);
  if (mode === "denied")
    return Response.json({ status: { code: "AUTH" }, message: keys.secretKey });
  return Response.json({
    status: { code: "OK" },
    companies: {
      0: {
        company: {
          ...org,
          ...(mode === "nip"
            ? { nip: "1234567890" }
            : mode === "id"
              ? { id: "1" }
              : {}),
        },
      },
    },
  });
};
const { GET, POST } = await import("../app/api/admin/wfirma/route.ts");
const cb = await import("../app/api/admin/wfirma/callback/route.ts");
const { paymentCredentials, cookieName, seal, unseal } = await import(
  "../lib/accounting/wfirma-connection.ts"
);
const req = (data, user = actor, cookie = "", from = origin) =>
  new NextRequest(api, {
    method: data ? "POST" : "GET",
    headers: {
      authorization: user ? "Bearer " + user : "",
      "content-type": "application/json",
      origin: from,
      cookie,
    },
    body: data
      ? JSON.stringify({ revision: row.revision, ...data })
      : undefined,
  });
const post = (...args) => POST(req(...args));
async function safe(r, status = 200) {
  assert.match(r.headers.get("cache-control"), /no-store/);
  const text = await r.text();
  assert.doesNotMatch(text, denySecrets);
  assert.equal(r.status, status, text);
  return JSON.parse(text);
}
const cookie = (r) => cookieName + "=" + r.cookies.get(cookieName).value;
test("wFirma access requires an active admin, production origin and an explicit action", async () => {
  for (const user of ["", "seller", "inactive"]) {
    await safe(await GET(req(null, user)), 403);
    await safe(await post(keys, user), 403);
  }
  await safe(await post(keys, actor, "", "https://example.test"), 403);
  process.env.VERCEL_ENV = "preview";
  await safe(await post(keys), 403);
  process.env.VERCEL_ENV = "production";
  for (const data of [
    { ...keys, companyId: "42&other=999" },
    { ...keys, secretKey: "a\nb" },
    { ...keys, appKey: "" },
    { action: "issue" },
    { action: "disconnect" },
  ])
    await safe(await post(data), 400);
  assert.equal((await safe(await GET(req()))).method, null);
  assert.equal(calls.length, 0);
});
test("verify both ID and NIP before storing encrypted keys; rejected replacement preserves the previous connection", async () => {
  const revision = row.revision;
  const status = await safe(await post(keys));
  assert.equal(status.companyName, "IdeaSol");
  assert.equal(status.method, "keys");
  assert.equal(status.paymentsEnabled, false);
  assert.doesNotMatch(row.sealed, denySecrets);
  assert.equal(await paymentCredentials(), null);
  const before = { ...row };
  for (mode of ["id", "nip", "denied", "fail"]) {
    await safe(await post(keys), mode === "fail" ? 503 : 400);
    assert.deepEqual(row, before);
  }
  mode = "ok";
  await safe(
    await post({ action: "disconnect", confirmed: true, revision }),
    409,
  );
  assert.deepEqual(row, before);
  process.env.WFIRMA_PAYMENTS_ENABLED = "true";
  assert.equal((await paymentCredentials()).secretKey, keys.secretKey);
  mode = "denied";
  assert.equal((await safe(await post({ action: "check" }))).problem, "denied");
  assert.equal(await paymentCredentials(), null);
  mode = "ok";
  assert.equal((await safe(await post({ action: "check" }))).problem, null);
  process.env.WFIRMA_PAYMENTS_ENABLED = "false";
});
async function start() {
  const r = await post(oauth);
  const url = new URL((await safe(r)).url);
  assert.equal(url.origin, "https://wfirma.pl");
  assert.equal(url.searchParams.get("scope"), "companies-read");
  assert.equal(url.searchParams.get("redirect_uri"), api + "/callback");
  for (const re of [/HttpOnly/, /SameSite=lax/i, /Secure/])
    assert.match(r.headers.get("set-cookie"), re);
  return { state: url.searchParams.get("state"), browser: cookie(r) };
}
async function redirect(state, browser, outcome = "finish") {
  const res = await cb.GET(
    new NextRequest(api + "/callback?state=" + state + "&code=private-code", {
      headers: { cookie: browser },
    }),
  );
  assert.equal(
    res.headers.get("location"),
    origin + "/admin/wfirma?oauth=" + outcome,
  );
  assert.doesNotMatch(res.headers.get("set-cookie"), denySecrets);
  return cookie(res);
}
test("OAuth requires matching state and browser, the initiating admin, and single use", async () => {
  const { state, browser } = await start();
  const n = calls.length;
  await redirect("bogus", browser, "session");
  await redirect(state, "", "session");
  const expired = unseal(browser.split("=")[1], "oauth/start");
  await redirect(
    state,
    cookieName + "=" + seal({ ...expired, expires: 0 }, "oauth/start"),
    "session",
  );
  const ready = await redirect(state, browser);
  const finish = { action: "finish" };
  await safe(await post(finish, actor, browser), 400);
  await safe(await post(finish, "inactive", ready), 403);
  await safe(await post(finish, randomUUID(), ready), 400);
  assert.equal(calls.length, n);
  const status = await safe(await post(finish, actor, ready));
  assert.equal(status.method, "oauth");
  assert.equal(status.companyId, keys.companyId);
  assert.doesNotMatch(row.sealed, denySecrets);
  await safe(await post(finish, actor, ready), 409);
  assert.equal(calls.length, n + 2);
  row.expires_at = new Date(0).toISOString();
  assert.equal((await safe(await GET(req()))).problem, "expired");
  assert.equal(
    (await safe(await post({ action: "check" }))).problem,
    "expired",
  );
  assert.equal(calls.length, n + 2);
});
test("disconnect clears secrets and invalidates outstanding grants, including late callbacks", async () => {
  const { state, browser } = await start();
  const ready = await redirect(state, browser);
  const status = await safe(
    await post({ action: "disconnect", confirmed: true }),
  );
  assert.equal(status.method, null);
  assert.equal(row.sealed, null);
  assert.equal(row.company_id, null);
  await safe(await post({ action: "finish" }, actor, ready), 409);
  assert.ok(
    calls.every(({ url }) =>
      ["/oauth2/token", "/companies/get/1538"].includes(url.pathname),
    ),
  );
});
