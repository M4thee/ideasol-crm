import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/"))
      return next(
        new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href,
        context,
      );
    if (
      /\.tsx?$/.test(context.parentURL || "") &&
      specifier.startsWith(".") &&
      !/\.[a-z]+$/i.test(specifier)
    )
      return next(specifier + ".ts", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (/\.tsx?$/.test(url) && !url.includes("/node_modules/"))
      return {
        format: "module",
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "unit-test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test";
process.env.GRANTS_SECRET_KEY = "12".repeat(32);
const { NextRequest } = await import("next/server");
const { createGrantOAuthState, readGrantOAuthState, grantOAuthCookie } = await import("../lib/grants/microsoft-oauth-state.ts");
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const { decryptGrantSecret } = await import("../lib/grants/secret.ts");
const { GrantOneDrive } = await import("../lib/grants/onedrive.ts");
const { grantMicrosoftCallback } = await import("../lib/grants/microsoft-oauth-callback.ts");
const connectionRoute = await import("../app/api/grants/connection/route.ts");
test("OAuth binds browser state, expiry and PKCE without exposing verifier", () => {
  const state = createGrantOAuthState("actor", "//evil.invalid", 1000);
  assert.equal(state.returnPath, "/clients");
  assert.notEqual(state.state, createGrantOAuthState("actor", "/clients", 1000).state);
  assert.equal(readGrantOAuthState(state.cookie, state.state, 2000).verifier, state.verifier);
  assert(!state.cookie.includes(state.verifier));
  assert.throws(() => readGrantOAuthState(undefined, state.state, 2000));
  assert.throws(() => readGrantOAuthState(state.cookie, state.state.replace(/.$/, "!"), 2000));
  assert.throws(() => readGrantOAuthState(state.cookie.slice(0, -4) + "AAAA", state.state, 2000));
  assert.throws(() => readGrantOAuthState(state.cookie, state.state, 601000));
});
test("connection routes refuse unauthorized users before token or state access", async () => {
  const oldUser = supabaseAdmin.auth.getUser, oldFrom = supabaseAdmin.from;
  supabaseAdmin.auth.getUser = async () => ({ data: { user: { id: "actor" } }, error: null });
  let canEdit = false, role = "owner";
  supabaseAdmin.from = table => {
    assert(["profiles", "user_permissions"].includes(table));
    return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: table === "profiles" ? { role, is_active: true } : { grants: canEdit, grants_view: true }, error: null }; } };
  };
  const request = () => new Request("https://crm.ideasol.pl/api/grants/connection", { method: "POST", headers: { authorization: "Bearer test", origin: "https://evil.invalid" }, body: "{}" });
  try {
    assert.equal((await connectionRoute.GET(request())).status, 403);
    assert.equal((await connectionRoute.POST(request())).status, 403);
    canEdit = true; role = "seller";
    assert.equal((await connectionRoute.POST(request())).status, 403);
    role = "owner";
    process.env.MICROSOFT_REDIRECT_URI = "https://crm.ideasol.pl/api/microsoft/oauth/callback";
    assert.equal((await connectionRoute.POST(request())).status, 400);
  } finally { supabaseAdmin.auth.getUser = oldUser; supabaseAdmin.from = oldFrom; }
});
test("callback consumes state once, rechecks permission, encrypts token and never renders secrets", async () => {
  const oldFrom = supabaseAdmin.from, oldFetch = globalThis.fetch, oldConnect = GrantOneDrive.connect;
  let attemptExists = true, canEdit = true, saved, requests = 0, account = "crm@ideasol.pl";
  const state = createGrantOAuthState("actor", "/clients");
  supabaseAdmin.from = table => ({
    delete() { return this; }, eq() { return this; }, gt() { return this; }, select() { return this; },
    async maybeSingle() {
      if (table === "grant_microsoft_oauth_states") { const data = attemptExists ? { actor_id: "actor" } : null; attemptExists = false; return { data, error: null }; }
      if (table === "profiles") return { data: { role: "owner", is_active: true }, error: null };
      assert.equal(table, "user_permissions"); return { data: { grants: canEdit }, error: null };
    },
    async upsert(value) { assert.equal(table, "grant_microsoft_connections"); saved = value; return { error: null }; },
  });
  globalThis.fetch = async (url, init) => {
    requests++;
    if (String(url).includes("/token")) {
      assert.equal(init.body.get("code_verifier"), state.verifier);
      return Response.json({ access_token: "SECRET_ACCESS", refresh_token: "SECRET_REFRESH" });
    }
    assert.equal(String(url), "https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName");
    return Response.json({ id: "ms-user", userPrincipalName: account });
  };
  GrantOneDrive.connect = async token => { assert.equal(token, "SECRET_REFRESH"); return {}; };
  const request = () => new NextRequest(`https://crm.ideasol.pl/api/microsoft/oauth/callback?state=${state.state}&code=test`, { headers: { cookie: `${grantOAuthCookie}=${state.cookie}` } });
  try {
    const response = await grantMicrosoftCallback(request());
    const body = await response.text();
    assert.equal(response.status, 200);
    assert(body.includes("crm@ideasol.pl"));
    assert(!body.includes("SECRET"));
    assert.equal(decryptGrantSecret(saved.encrypted_refresh_token, "grants-microsoft-onedrive-v1"), "SECRET_REFRESH");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert(response.headers.get("set-cookie").includes("Max-Age=0"));
    const count = requests;
    assert.equal((await grantMicrosoftCallback(request())).status, 400);
    assert.equal(requests, count);
    attemptExists = true; account = "other@example.invalid";
    const previousSaved = saved;
    const wrongAccount = await grantMicrosoftCallback(request());
    assert.equal(wrongAccount.status, 400);
    assert((await wrongAccount.text()).includes("crm@ideasol.pl"));
    assert.equal(saved, previousSaved);
    const afterWrongAccount = requests;
    attemptExists = true; canEdit = false;
    assert.equal((await grantMicrosoftCallback(request())).status, 400);
    assert.equal(requests, afterWrongAccount);
  } finally { supabaseAdmin.from = oldFrom; globalThis.fetch = oldFetch; GrantOneDrive.connect = oldConnect; }
});
