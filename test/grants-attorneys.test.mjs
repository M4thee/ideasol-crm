import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
registerHooks({
  resolve(specifier, context, next) {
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

const { grantAttorneyData, assertCurrentAttorney, validateAttorney } =
  await import("../lib/grants/attorneys.ts");
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const adminRoutes = await import("../app/api/admin/grant-attorneys/route.ts");
const { GRANT_CONTRACTOR } = await import("../lib/grants/pme2.ts");
const person = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Anna Testowa",
  email: "anna@example.invalid",
  pesel: "44051401458",
  is_active: true,
  revision: 1,
};
test("registry replaces forged identity and company fields and defaults the sole active attorney", async () => {
  const oldFrom = supabaseAdmin.from;
  let rows = [person];
  supabaseAdmin.from = (table) => {
    assert.equal(table, "grant_attorneys");
    const filters = {};
    return {
      select() {
        return this;
      },
      eq(k, v) {
        filters[k] = v;
        return this;
      },
      order() {
        return this;
      },
      async limit(n) {
        return {
          data: rows
            .filter((row) =>
              Object.entries(filters).every(([k, v]) => row[k] === v),
            )
            .slice(0, n),
          error: null,
        };
      },
    };
  };
  try {
    const data = await grantAttorneyData(
      {
        attorneyId: person.id,
        attorneyName: "Forged",
        attorneyPesel: "bad",
        attorneyEmail: "bad",
        attorneyEmployer: "Other",
        attorneyNip: "0000000000",
      },
      true,
    );
    assert.equal(data.attorneyName, person.name);
    assert.equal(data.attorneyPesel, person.pesel);
    assert.equal(data.attorneyEmail, person.email);
    assert.equal(data.attorneyEmployer, GRANT_CONTRACTOR.contractorName);
    assert.equal(data.attorneyNip, GRANT_CONTRACTOR.contractorNip);
    assert.equal((await grantAttorneyData({})).attorneyId, person.id);
    await assertCurrentAttorney(data);
    await assert.rejects(
      () =>
        assertCurrentAttorney({
          ...data,
          attorneyEmail: "old@example.invalid",
        }),
      /zmienione/,
    );
    rows = [{ ...person, is_active: false }];
    await assert.rejects(
      () => grantAttorneyData({ attorneyId: person.id }, true),
      /aktywnego/,
    );
    rows = [person, { ...person, id: "00000000-0000-4000-8000-000000000002" }];
    assert.equal((await grantAttorneyData({})).attorneyId, "");
    await assert.rejects(() => grantAttorneyData({}, true), /aktywnego/);
  } finally {
    supabaseAdmin.from = oldFrom;
  }
});
test("attorney validation checks identity and ignores caller supplied firm", () => {
  assert.deepEqual(
    validateAttorney({
      ...person,
      name: " Anna Testowa ",
      email: "ANNA@example.invalid",
      company: "Forged",
    }),
    {
      name: person.name,
      email: person.email,
      pesel: person.pesel,
      is_active: true,
    },
  );
  assert.throws(
    () => validateAttorney({ ...person, pesel: "00000000000" }),
    (e) => !!e.fields.pesel,
  );
  assert.throws(
    () => validateAttorney({ ...person, email: "invalid" }),
    (e) => !!e.fields.email,
  );
});
test("only active administrators can list or modify the directory", async () => {
  const oldUser = supabaseAdmin.auth.getUser,
    oldFrom = supabaseAdmin.from;
  let role = "seller",
    active = true;
  supabaseAdmin.auth.getUser = async () => ({
    data: { user: { id: "actor" } },
    error: null,
  });
  supabaseAdmin.from = (table) => {
    assert.equal(table, "profiles");
    return {
      select() {
        return this;
      },
      eq() {
        return this;
      },
      async maybeSingle() {
        return { data: { id: "actor", role, is_active: active }, error: null };
      },
    };
  };
  try {
    for (const method of ["GET", "POST", "PATCH"]) {
      const request = () =>
        new Request("https://crm.ideasol.pl/api/admin/grant-attorneys", {
          method,
          headers: { authorization: "Bearer test" },
          ...(method === "GET" ? {} : { body: "{}" }),
        });
      assert.equal((await adminRoutes[method](request())).status, 403);
      role = "admin";
      active = false;
      assert.equal((await adminRoutes[method](request())).status, 403);
      role = "seller";
      active = true;
    }
  } finally {
    supabaseAdmin.auth.getUser = oldUser;
    supabaseAdmin.from = oldFrom;
  }
});
