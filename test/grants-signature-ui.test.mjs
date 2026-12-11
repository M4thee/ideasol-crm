import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
registerHooks({
  resolve(s, c, n) {
    if (s === "./api" && c.parentURL?.endsWith("/GrantReturnedDocuments.tsx"))
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const panel="panel", secondary="secondary"; export function grantFetch(){throw Error("No network in rendering tests")}',
      };
    if (s.startsWith("@/"))
      return n(new URL(`../${s.slice(2)}.ts`, import.meta.url).href, c);
    return n(s, c);
  },
  load(u, c, n) {
    if (/\.tsx?$/.test(u) && !u.includes("node_modules"))
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(fileURLToPath(u), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
      };
    return n(u, c);
  },
});
const { default: Returned } = await import(
  "../components/grants/GrantReturnedDocuments.tsx"
);
const file = () => ({
  id: "upload",
  document_id: "dnsh",
  file_name: "Signed.pdf",
  received_at: "2026-12-11T10:00:00Z",
  current_version: true,
  source_sha256: "a".repeat(64),
  size: 1024,
  verification_status: "review",
  verification_reason: "signer_mismatch",
  verification_result: {
    signers: [
      {
        name: "JAN TESTOWY",
        signedAt: "2026-12-11T10:55:46Z",
        indication: "TOTAL_PASSED",
        qualification: "PZ",
        identity: "mismatch",
      },
    ],
  },
});
const render = (uploads) =>
  renderToStaticMarkup(
    React.createElement(Returned, {
      caseId: "case",
      documents: [{ id: "dnsh", name: "DNSH" }],
      uploads,
      onRefresh: async () => {},
    }),
  );
test("CRM distinguishes a valid signature by another person from an accepted document", () => {
  const html = render([file()]);
  for (const text of [
    "JAN TESTOWY",
    "11:55:46",
    "Podpis zaufany",
    "Ważny",
    "Inna osoba",
    "Wymaga sprawdzenia",
    "Ponów weryfikację",
  ])
    assert.ok(html.includes(text), text);
  assert.ok(!html.includes("Podpis zweryfikowany"));
});
test("regenerating an original never presents the old signature as verification of the new version", () => {
  const html = render([
    {
      ...file(),
      current_version: false,
      verification_status: "verified",
      verification_reason: "verified",
    },
  ]);
  assert.ok(html.includes("Oczekujemy na plik"));
  assert.ok(html.includes("poprzedniej wersji dokumentu"));
  assert.ok(html.includes("Signed.pdf"));
  assert.ok(!html.includes("JAN TESTOWY"));
  assert.ok(!html.includes("Podpis zweryfikowany"));
});
