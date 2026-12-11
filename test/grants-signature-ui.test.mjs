import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
registerHooks({
  resolve(s, c, n) {
    if (
      s === "./api" &&
      /\/(GrantReturnedDocuments|GrantAttachments|GrantReceivedUpload|GrantCollectionRequest)\.tsx$/.test(
        c.parentURL || "",
      )
    )
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const panel="panel", secondary="secondary", button="button"; export class GrantApiError extends Error{}; export function grantApi(){throw Error("No network")}; export function grantFetch(){throw Error("No network in rendering tests")}',
      };
    if (s === "@/lib/supabase")
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const supabase={}",
      };
    if (s === "./GrantWizardPresentation")
      return n(
        new URL(
          "../components/grants/GrantWizardPresentation.tsx",
          import.meta.url,
        ).href,
        c,
      );
    if (s.startsWith("@/"))
      return n(new URL(`../${s.slice(2)}.ts`, import.meta.url).href, c);
    if (
      s.startsWith(".") &&
      /\.tsx?$/.test(c.parentURL || "") &&
      !/\.[a-z]+$/i.test(s)
    )
      return n(
        s +
          (existsSync(fileURLToPath(new URL(s + ".tsx", c.parentURL)))
            ? ".tsx"
            : ".ts"),
        c,
      );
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
const { default: Returned } =
  await import("../components/grants/GrantReturnedDocuments.tsx");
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

test("CRM distinguishes requested attachments from electronic signatures", () => {
  const html = renderToStaticMarkup(
    React.createElement(Returned, {
      caseId: "case",
      documents: [],
      requestedDocuments: ["photos", "invoices", "bank"],
      uploads: [
        {
          ...file(),
          document_id: "photos",
          file_name: "Photos.pdf",
          verification_status: "not_required",
          verification_result: null,
        },
      ],
      onRefresh: async () => {},
    }),
  );
  assert.ok(html.includes("Dokumentacja fotograficzna"));
  assert.ok(html.includes("Dostarczono"));
  assert.ok(html.includes("Oczekujemy na klienta"));
  assert.ok(html.includes("Photos.pdf"));
  assert.ok(!html.includes("Ponów weryfikację"));
  assert.ok(!html.includes("Potwierdzenie OSD"));
});

const { default: Attachments } =
  await import("../components/grants/GrantAttachments.tsx");
const { ATTACHMENT_SECTIONS } =
  await import("../lib/grants/attachment-spec.ts");

function attachmentHtml(index, requested = [], extras = {}) {
  return renderToStaticMarkup(
    React.createElement(Attachments, {
      c: {
        id: "case",
        version: 1,
        supporting_revision: 0,
        supporting_documents: [],
        client_document_requests: requested,
        ...extras,
      },
      index,
      busy: false,
      locked: false,
      run: async (_label, fn) => fn(),
      onChange: () => {},
      onNext: () => {},
      onBack: () => {},
    }),
  );
}
test("wizard offers client checkbox for exactly five sections and enables Next after selection", () => {
  ATTACHMENT_SECTIONS.forEach((section, index) => {
    const before = attachmentHtml(index);
    assert.equal(before.includes('type="checkbox"'), section.id !== "product");
    if (section.id === "product") return;
    assert.match(before, /<button[^>]*disabled=""[^>]*>Dalej/);
    const after = attachmentHtml(index, [section.id]);
    assert.match(after, /type="checkbox"[^>]*checked=""/);
    assert.ok(!after.includes('type="file"'));
    assert.doesNotMatch(after, /<button[^>]*disabled=""[^>]*>Dalej/);
    assert.ok(!after.includes("Pomiń na razie"));
  });
});
test("wizard does not offer a client request over an existing document", () => {
  const html = attachmentHtml(0, [], {
    supporting_documents: [
      { kind: "invoices", fileName: "01-FAKTURA.pdf", pages: 2, sources: [] },
    ],
  });
  assert.ok(html.includes("Dokument gotowy"));
  assert.ok(!html.includes("Do uzupełnienia przez klienta"));
});
