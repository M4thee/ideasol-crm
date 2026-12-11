import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
const { grantAccess, validateProgress, PROGRESS_FIELDS } = await import(
  "../lib/grants/progress.ts"
);
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const { grantActor } = await import("../lib/grants/auth.ts");
const { default: GrantProgressPanel } = await import(
  "../components/grants/GrantProgressPanel.tsx"
);
test("viewer sees dates and numbers, with no form or document actions", () => {
  const progress = {
    case_id: "case",
    program: "pme2",
    client_name: "Test",
    registration_status: "submitted",
    registered_at: null,
    submitted_at: "2026-11-18T12:00:00Z",
    technical_number: "TECH123",
    program_number: "PME2/123",
    revision: 1,
    created_at: "2026-11-18T12:00:00Z",
    updated_at: "2026-11-18T12:00:00Z",
  };
  const html = renderToStaticMarkup(
    React.createElement(GrantProgressPanel, {
      initial: progress,
      canEdit: false,
      startEditing: true,
      onChange() {},
    }),
  );
  assert(
    html.includes("TECH123") &&
      html.includes("PME2/123") &&
      html.includes("18 listopada 2026"),
  );
  assert(!/<(?:button|input|form|select)\b/.test(html));
  const editable = renderToStaticMarkup(
    React.createElement(GrantProgressPanel, {
      initial: progress,
      canEdit: true,
      startEditing: true,
      onChange() {},
    }),
  );
  assert(editable.includes("Zapisz informacje o wniosku"));
  assert(editable.includes("datetime-local"));
});
test("permission matrix fails closed and editing includes viewing", () => {
  assert.deepEqual(grantAccess(null), { canEdit: false, canView: false });
  assert.deepEqual(grantAccess({}), { canEdit: false, canView: false });
  assert.deepEqual(grantAccess({ grants: false, grants_view: true }), {
    canEdit: false,
    canView: true,
  });
  assert.deepEqual(grantAccess({ grants: true, grants_view: false }), {
    canEdit: true,
    canView: true,
  });
  assert.deepEqual(grantAccess({ grants: "true", grants_view: "true" }), {
    canEdit: false,
    canView: false,
  });
  for (const secret of [
    "data",
    "documents",
    "source_meta",
    "storageCost",
    "encrypted_secret",
    "email_state",
    "folder_name",
  ])
    assert(!PROGRESS_FIELDS.split(",").includes(secret));
});
test("manual previously submitted application needs only filing date and numbers", () => {
  const { fields, data } = validateProgress({
    registration_status: "submitted",
    submitted_at: "2026-11-18T12:30:00+01:00",
    registered_at: null,
    technical_number: " TECH-123 ",
    program_number: "PME2/123",
  });
  assert.deepEqual(fields, {});
  assert.equal(data.technical_number, "TECH-123");
  assert.equal(data.submitted_at, "2026-11-18T11:30:00.000Z");
  assert.equal(data.registered_at, null);
  assert.deepEqual(
    Object.keys(data).sort(),
    [
      "registration_status",
      "registered_at",
      "submitted_at",
      "technical_number",
      "program_number",
    ].sort(),
  );
});
test("progress rejects invalid status, dates and contradictory chronology", () => {
  const base = {
    registration_status: "submitted",
    registered_at: "2026-11-18T12:30:00Z",
    submitted_at: "2026-11-17T12:30:00Z",
    technical_number: "x",
    program_number: "",
  };
  assert(validateProgress(base).fields.submitted_at);
  assert(
    validateProgress({ ...base, registration_status: "sent" }).fields
      .registration_status,
  );
  assert(
    validateProgress({ ...base, registration_status: "in_progress" }).fields
      .registration_status,
  );
  assert(
    validateProgress({ ...base, registration_status: "registered" }).fields
      .submitted_at,
  );
  assert(
    validateProgress({ ...base, submitted_at: "tomorrow" }).fields.submitted_at,
  );
  assert(
    validateProgress({ ...base, submitted_at: "2026-02-30T12:00:00Z" }).fields
      .submitted_at,
  );
  assert(
    validateProgress({ ...base, technical_number: "a".repeat(121) }).fields
      .technical_number,
  );
  assert(
    validateProgress({ ...base, program_number: "a\nb" }).fields.program_number,
  );
  assert(
    validateProgress({
      ...base,
      registration_status: "registered",
      registered_at: null,
      submitted_at: null,
    }).fields.registered_at,
  );
});
test("view-only account (even an admin) is refused by every sensitive route before data/provider access", async () => {
  const previousUser = supabaseAdmin.auth.getUser,
    previousFrom = supabaseAdmin.from;
  let active = true,
    role = "admin",
    permissions = { grants_view: true, grants: false };
  supabaseAdmin.auth.getUser = async () => ({
    data: { user: { id: "00000000-0000-4000-8000-000000000001" } },
    error: null,
  });
  supabaseAdmin.from = (table) => {
    assert(
      ["profiles", "user_permissions"].includes(table),
      `unexpected access to ${table}`,
    );
    return {
      select() {
        return this;
      },
      eq() {
        return this;
      },
      async maybeSingle() {
        return {
          data:
            table === "profiles" ? { role, is_active: active } : permissions,
          error: null,
        };
      },
    };
  };
  const request = () =>
    new Request("https://example.invalid/api/grants", {
      headers: { authorization: "Bearer test" },
    });
  try {
    assert.equal((await grantActor(request(), "view")).canView, true);
    const context = {
      params: Promise.resolve({
        id: "00000000-0000-4000-8000-000000000002",
        documentId: "dnsh",
      }),
    };
    const routes = [
      ["../app/api/grants/attorneys/route.ts", "GET"],
      ["../app/api/grants/[id]/attachments/route.ts", "POST"],
      ["../app/api/grants/[id]/invoice-amounts/route.ts", "POST"],
      ["../app/api/grants/[id]/attachments/[kind]/route.ts", "GET"],
      ["../app/api/grants/route.ts", "POST"],
      ["../app/api/grants/clients/route.ts", "GET"],
      ["../app/api/grants/prefill/route.ts", "GET"],
      ["../app/api/grants/configuration/route.ts", "GET"],
      ["../app/api/grants/configuration/route.ts", "POST"],
      ["../app/api/grants/[id]/route.ts", "GET"],
      ["../app/api/grants/[id]/password/route.ts", "GET"],
      ["../app/api/grants/[id]/route.ts", "PATCH"],
      ["../app/api/grants/[id]/progress/route.ts", "PATCH"],
      ["../app/api/grants/[id]/generate/route.ts", "POST"],
      ["../app/api/grants/[id]/send/route.ts", "POST"],
      ["../app/api/grants/[id]/prepare/route.ts", "POST"],
      ["../app/api/grants/[id]/folder/cleanup/route.ts", "POST"],
      ["../app/api/grants/[id]/documents/[documentId]/route.ts", "GET"],
      ["../app/api/grants/[id]/received/[uploadId]/route.ts", "GET"],
      ["../app/api/grants/[id]/received/[uploadId]/verify/route.ts", "POST"],
    ];
    for (const [path, method] of routes) {
      const routeModule = await import(path),
        response = await routeModule[method](request(), context);
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(Object.keys(await response.json()), ["error"]);
    }
    active = false;
    await assert.rejects(
      () => grantActor(request(), "view"),
      (e) => e.status === 403,
    );
    active = true;
    permissions = { grants: false, grants_view: false };
    await assert.rejects(
      () => grantActor(request(), "view"),
      (e) => e.status === 403,
    );
    permissions = { grants: true, grants_view: false };
    assert.equal((await grantActor(request())).canEdit, true);
    assert.equal((await grantActor(request())).canCheckConnection, true);
    role = "owner";
    assert.equal((await grantActor(request())).canCheckConnection, true);
    role = "seller";
    assert.equal((await grantActor(request())).canCheckConnection, false);
    const configuration = await import(
      "../app/api/grants/configuration/route.ts"
    );
    assert.equal((await configuration.POST(request())).status, 403);
    role = "owner";
    permissions = { grants_view: true, grants: false };
    assert.equal((await configuration.POST(request())).status, 403);
    permissions = { grants: true, grants_view: false };
    // Even an editor must explicitly confirm before any case/provider access.
    const { POST: send } = await import("../app/api/grants/[id]/send/route.ts");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      assert.fail(
        "Unconfirmed grant delivery must not contact external services",
      );
    };
    try {
      const sendRequest = (body) =>
        new Request("https://example.invalid/api/grants/case/send", {
          method: "POST",
          headers: {
            authorization: "Bearer test",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      for (const confirmed of [undefined, false, "true", 1, null]) {
        const response = await send(sendRequest({ confirmed }), context);
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /Potwierdź sprawdzenie/);
      }
      // Confirmed requests now pass the pause gate. A completed delivery
      // returns success without contacting either messaging provider again.
      let caseReads = 0;
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        assert.equal(url.origin, "https://test.supabase.co");
        assert.equal(url.pathname, "/rest/v1/grant_cases");
        assert.equal(init?.method || "GET", "GET");
        caseReads++;
        return Response.json({
          id: "00000000-0000-4000-8000-000000000002",
          status: "sent",
          version: 2,
          supporting_revision: 3,
          generated_version: 2,
          documents: ["dnsh", "protocol", "attorney"].map((name) => ({
            fileName: `${name}.pdf`,
            mimeType: "application/pdf",
          })),
        });
      };
      for (const revision of [
        { version: 1, supportingRevision: 3 },
        { version: 2, supportingRevision: 2 },
      ]) {
        const response = await send(
          sendRequest({ confirmed: true, ...revision }),
          context,
        );
        assert.equal(response.status, 409);
        assert.match((await response.json()).error, /aktualny pakiet/);
      }
      const response = await send(
        sendRequest({ confirmed: true, version: 2, supportingRevision: 3 }),
        context,
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { sent: true });
      assert.equal(caseReads, 3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    supabaseAdmin.auth.getUser = previousUser;
    supabaseAdmin.from = previousFrom;
  }
});
