import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
registerHooks({
  resolve(s, c, n) {
    if (s.startsWith("@/"))
      return n(new URL(`../${s.slice(2)}.ts`, import.meta.url).href, c);
    if (
      s.startsWith(".") &&
      c.parentURL?.endsWith(".ts") &&
      !/\.[a-z]+$/i.test(s)
    )
      return n(s + ".ts", c);
    return n(s, c);
  },
  load(u, c, n) {
    if (u.endsWith(".ts") && !u.includes("node_modules"))
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(fileURLToPath(u), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
      };
    return n(u, c);
  },
});
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
const { checkedResult, verifyNextUpload } = await import(
  "../lib/grants/signatures/verify.ts"
);
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const { GET: cron } = await import("../app/api/cron/grant-signatures/route.ts");
const source = "a".repeat(64),
  uploaded = "b".repeat(64);
const good = () => ({
  status: "verified",
  reason: "verified",
  engine: "DSS 6.5.1 / IdeaSol 1",
  checkedAt: new Date().toISOString(),
  sourceSha256: source,
  uploadedSha256: uploaded,
  signatureCount: 1,
  signers: [
    {
      name: "Synthetic Person",
      signedAt: new Date().toISOString(),
      indication: "TOTAL_PASSED",
      qualification: "PZ",
      identity: "match",
    },
  ],
});
test("a green status requires matching immutable files, a valid signature and proven identity", () => {
  assert.equal(checkedResult(good(), source, uploaded).status, "verified");
  for (const change of [
    { sourceSha256: uploaded },
    { uploadedSha256: source },
    { signers: [] },
    { signatureCount: 0 },
    { checkedAt: "2000-01-01" },
    { reason: "trust_unconfirmed" },
    { engine: "unknown" },
  ])
    assert.throws(() =>
      checkedResult({ ...good(), ...change }, source, uploaded),
    );
  for (const change of [
    { identity: "unknown" },
    { identity: "mismatch" },
    { indication: "INDETERMINATE" },
    { indication: "TOTAL_FAILED" },
  ]) {
    const r = good();
    Object.assign(r.signers[0], change);
    assert.throws(() => checkedResult(r, source, uploaded));
  }
  assert.throws(() => checkedResult({ status: "verified" }, source, uploaded));
});
test("signer details are bounded and government identifiers are redacted", () => {
  const r = good();
  r.signers[0].name = "Synthetic 00000000000";
  assert.equal(
    checkedResult(r, source, uploaded).signers[0].name,
    "Synthetic [ukryte]",
  );
  r.signers[0].name = "x".repeat(161);
  assert.throws(() => checkedResult(r, source, uploaded));
});
test("uncertain or unsigned files remain distinct from verified files", () => {
  assert.equal(
    checkedResult(
      { ...good(), status: "review", reason: "trust_unconfirmed" },
      source,
      uploaded,
    ).status,
    "review",
  );
  assert.equal(
    checkedResult(
      {
        ...good(),
        status: "unsigned",
        reason: "no_signature",
        signatureCount: 0,
        signers: [],
      },
      source,
      uploaded,
    ).status,
    "unsigned",
  );
  assert.throws(() =>
    checkedResult(
      { ...good(), status: "unsigned", reason: "no_signature" },
      source,
      uploaded,
    ),
  );
});
test("scheduled verifier fails closed without a secret and with an incorrect secret", async () => {
  const before = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  assert.equal(
    (await cron(new Request("https://crm.example/api/cron/grant-signatures")))
      .status,
    401,
  );
  process.env.CRON_SECRET = "test-secret";
  assert.equal(
    (
      await cron(
        new Request("https://crm.example/api/cron/grant-signatures", {
          headers: { authorization: "Bearer invalid" },
        }),
      )
    ).status,
    401,
  );
  if (before) process.env.CRON_SECRET = before;
  else delete process.env.CRON_SECRET;
});
test("service failure saves a retryable result; a lost lease cannot overwrite another job", async () => {
  const oldRpc = supabaseAdmin.rpc,
    oldFrom = supabaseAdmin.from,
    oldUrl = process.env.GRANT_SIGNATURE_VALIDATOR_URL;
  delete process.env.GRANT_SIGNATURE_VALIDATOR_URL;
  const job = {
    id: "u",
    case_id: "c",
    document_id: "dnsh",
    path: "c/dnsh/u.pdf",
    source_sha256: source,
    sha256: uploaded,
    verification_lease: "lease",
  };
  let saved;
  supabaseAdmin.rpc = async (name, args) =>
    name === "claim_grant_signature_check"
      ? { data: [job] }
      : ((saved = args), { data: true });
  supabaseAdmin.from = () => ({
    select() {
      return this;
    },
    eq() {
      return this;
    },
    maybeSingle: async () => ({
      data: {
        version: 1,
        generated_version: 1,
        data: {},
        documents: [{ id: "dnsh", sha256: source, path: "c/1/dnsh.pdf" }],
      },
    }),
  });
  try {
    assert.equal(await verifyNextUpload("u"), true);
    assert.equal(saved.p_result.status, "review");
    assert.equal(saved.p_result.reason, "verification_unavailable");
    assert.equal(saved.p_retry, true);
    assert.equal(saved.p_lease, "lease");
    assert.equal(saved.p_sha256, uploaded);
    supabaseAdmin.rpc = async (name) =>
      name === "claim_grant_signature_check"
        ? { data: [job] }
        : { data: false };
    await assert.rejects(() => verifyNextUpload("u"));
  } finally {
    supabaseAdmin.rpc = oldRpc;
    supabaseAdmin.from = oldFrom;
    if (oldUrl) process.env.GRANT_SIGNATURE_VALIDATOR_URL = oldUrl;
  }
});
