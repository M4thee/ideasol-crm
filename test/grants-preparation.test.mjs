import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createHash } from "node:crypto";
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

const { prepareGrantFolder, grantPackageFingerprint, validatePreparedCase } =
  await import("../lib/grants/preparation.ts");
const { supabaseAdmin } = await import("../lib/supabase/admin.ts");
const { decryptGrantSecret, encryptGrantSecret, validGrantPassword } =
  await import("../lib/grants/secret.ts");
const bytes = Buffer.from("%PDF-1.7 synthetic preparation fixture");
const hash = createHash("sha256").update(bytes).digest("hex");
function grantCase() {
  return {
    id: "case",
    client_id: "client",
    source_sale_id: "sale",
    version: 1,
    generated_version: 1,
    supporting_revision: 0,
    status: "ready",
    data: { workflowMode: "signatures", firstName: "Jan", lastName: "Testowy" },
    documents: ["dnsh", "protocol", "attorney"].map((name) => ({
      path: `case/1/${name}.pdf`,
      fileName: `${name}.pdf`,
      mimeType: "application/pdf",
      sha256: hash,
    })),
    supporting_documents: [],
  };
}
function harness(split = false) {
  let row = null,
    calls = [],
    failUpload = false;
  const oldFrom = supabaseAdmin.from,
    oldStorage = supabaseAdmin.storage.from,
    oldFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("Unexpected network request (including SMS or email)");
  };
  supabaseAdmin.from = (table) => {
    assert.equal(table, "grant_deliveries");
    let update = null;
    return {
      async upsert(value) {
        row ||= {
          ...value,
          email_state: "new",
          sms_state: "new",
          uploaded: false,
          uploaded_files: {},
        };
        return { error: null };
      },
      select() {
        return this;
      },
      eq() {
        return this;
      },
      update(value) {
        update = value;
        return this;
      },
      async single() {
        if (update) Object.assign(row, structuredClone(update));
        return { data: structuredClone(row), error: null };
      },
    };
  };
  supabaseAdmin.storage.from = () => ({
    async download() {
      return { data: new Blob([bytes]), error: null };
    },
  });
  const drive = {
    driveId: "drive",
    async createFolder() {
      calls.push("create");
      return { id: split ? "case-folder" : "folder" };
    },
    async createCaseSubfolder(parent, name) {
      assert.equal(parent, "case-folder");
      calls.push(`subfolder:${name}`);
      return { id: name === "Dokumenty do podpisu" ? "folder" : "internal" };
    },
    async verifyPrivateCaseFolder(id) {
      assert.equal(id, "case-folder");
      calls.push("private-root");
    },
    async verifyPrivateDocuments(parent, id) {
      assert.equal(parent, "case-folder");
      assert.equal(id, "internal");
      calls.push("private-documents");
    },
    async protect(id, password, parent) {
      assert.equal(id, "folder");
      assert.equal(parent, split ? "case-folder" : undefined);
      calls.push("protect");
      assert.match(password, /[A-Z]/);
      assert.equal(password.length, 8);
      return { linkId: "link", url: "https://test.sharepoint.com/secret" };
    },
    async verify(id, link, parent) {
      assert.equal(id, "folder");
      assert.equal(parent, split ? "case-folder" : undefined);
      calls.push("verify");
    },
    async rename(id, name) {
      calls.push("rename");
      assert.equal(name, "SID000128");
      assert.equal(id, split ? "case-folder" : "folder");
      return name;
    },
    async put(id, name) {
      calls.push(`put:${name}`);
      if (split)
        assert.equal(
          id,
          ["dnsh.pdf", "protocol.pdf", "attorney.pdf"].includes(name)
            ? "folder"
            : "internal",
        );
      if (failUpload) {
        failUpload = false;
        throw new Error("upload interrupted");
      }
      return { id: `file-${name}`, eTag: "etag" };
    },
    async removePreparedDocument(folder, id, eTag) {
      assert(["folder", "internal"].includes(folder));
      assert.equal(eTag, "etag");
      calls.push(`remove:${id}`);
    },
  };
  const actor = {
    db: {
      from: (table) => ({
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          assert.equal(table, "sales");
          return { data: { public_id: 136, sale_public_id: "SID000128" } };
        },
      }),
    },
  };
  return {
    drive,
    actor,
    calls,
    get row() {
      return row;
    },
    failNextUpload() {
      failUpload = true;
    },
    restore() {
      supabaseAdmin.from = oldFrom;
      supabaseAdmin.storage.from = oldStorage;
      globalThis.fetch = oldFetch;
    },
  };
}
test("preparation sends no messages; repeated preparation keeps folder, password and uploads", async () => {
  const h = harness(),
    c = grantCase();
  try {
    await prepareGrantFolder(h.actor, c, h.drive);
    const firstSecret = decryptGrantSecret(h.row.encrypted_secret, c.id);
    assert.equal(h.row.uploaded, true);
    assert.equal(h.row.folder_name, "SID000128");
    assert.equal(h.calls[0], "create");
    assert(
      h.calls.indexOf("verify") <
        h.calls.findIndex((x) => x.startsWith("put:")),
    );
    assert.equal(h.row.prepared_fingerprint, grantPackageFingerprint(c));
    assert.equal(h.row.email_state, "new");
    assert.equal(h.row.sms_state, "new");
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(h.calls.filter((x) => x === "create").length, 1);
    assert.equal(h.calls.filter((x) => x === "protect").length, 1);
    assert.equal(h.calls.filter((x) => x.startsWith("put:")).length, 3);
    assert.deepEqual(
      decryptGrantSecret(h.row.encrypted_secret, c.id),
      firstSecret,
    );
  } finally {
    h.restore();
  }
});
test("failed upload resumes with the same protected folder", async () => {
  const h = harness(),
    c = grantCase();
  try {
    h.failNextUpload();
    await assert.rejects(() => prepareGrantFolder(h.actor, c, h.drive));
    const encrypted = h.row.encrypted_secret;
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(h.calls.filter((x) => x === "create").length, 1);
    assert.equal(h.calls.filter((x) => x === "protect").length, 1);
    assert.equal(h.row.encrypted_secret, encrypted);
    assert.equal(h.row.uploaded, true);
  } finally {
    h.restore();
  }
});
test("supporting documents stay in CRM and legacy folder copies are removed without reuploading signatures", async () => {
  const h = harness(),
    c = grantCase();
  try {
    c.supporting_documents = [
      {
        id: "a",
        kind: "invoices",
        path: "case/invoices/a/file.pdf",
        fileName: "01-FAKTURA.pdf",
        sha256: hash,
      },
    ];
    await prepareGrantFolder(h.actor, c, h.drive);
    const secret = h.row.encrypted_secret;
    assert(!h.calls.includes("put:01-FAKTURA.pdf"));
    assert(!h.calls.includes("put:04-Instrukcja-podpisania.pdf"));
    h.row.uploaded_files["01-FAKTURA.pdf"] = {
      id: "file-01-FAKTURA.pdf",
      eTag: "etag",
    };
    h.row.uploaded_files["04-Instrukcja-podpisania.pdf"] = {
      id: "file-instruction",
      eTag: "etag",
    };
    await prepareGrantFolder(h.actor, c, h.drive);
    assert(h.calls.includes("remove:file-instruction"));
    assert.equal(h.calls.filter((x) => x.startsWith("put:")).length, 3);
    assert.equal(Object.keys(h.row.uploaded_files).length, 3);
    c.supporting_documents = [];
    c.supporting_revision++;
    await prepareGrantFolder(h.actor, c, h.drive);
    assert(h.calls.includes("remove:file-01-FAKTURA.pdf"));
    c.version++;
    c.generated_version++;
    c.documents = c.documents.map((d) => ({
      ...d,
      path: d.path.replace("/1/", "/2/"),
    }));
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(h.row.version, 2);
    assert.equal(h.row.encrypted_secret, secret);
    h.row.email_state = "sent";
    c.supporting_revision++;
    const count = h.calls.length;
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /Wysyłka rozpoczęta/,
    );
    assert.equal(h.calls.length, count);
  } finally {
    h.restore();
  }
});
test("stale version or attachment revision is rejected before preparation", () => {
  const c = grantCase();
  assert.throws(
    () => validatePreparedCase(c, { version: 0, supportingRevision: 0 }),
    /aktualny/,
  );
  assert.throws(
    () => validatePreparedCase(c, { version: 1, supportingRevision: 1 }),
    /aktualny/,
  );
  assert.notEqual(
    grantPackageFingerprint(c),
    grantPackageFingerprint({
      ...c,
      documents: c.documents.map((d) => ({ ...d, sha256: "changed" })),
    }),
  );
});

test("no folder or document upload without a sale belonging to this customer", async () => {
  const h = harness(),
    c = grantCase();
  try {
    c.source_sale_id = null;
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /Powiąż sprawę/,
    );
    assert.deepEqual(h.calls, []);
    c.source_sale_id = "other-sale";
    const actor = {
      db: {
        from: (table) => {
          assert.equal(table, "sales");
          const filters = {};
          return {
            select() {
              return this;
            },
            eq(k, v) {
              filters[k] = v;
              return this;
            },
            async maybeSingle() {
              assert.equal(filters.client_id, "client");
              assert.equal(filters.id, "other-sale");
              return { data: null, error: null };
            },
          };
        },
      },
    };
    await assert.rejects(
      () => prepareGrantFolder(actor, c, h.drive),
      /numeru SID/,
    );
    assert.deepEqual(h.calls, []);
  } finally {
    h.restore();
  }
});
test("failed isolation verification prevents every document upload", async () => {
  const h = harness();
  try {
    h.drive.verify = async () => {
      throw new Error("inherited permissions");
    };
    await assert.rejects(
      () => prepareGrantFolder(h.actor, grantCase(), h.drive),
      /inherited/,
    );
    assert.equal(h.calls.filter((x) => x.startsWith("put:")).length, 0);
  } finally {
    h.restore();
  }
});

test("legacy passwords rotate only before any message; each case uses its own random password", async () => {
  const h = harness(),
    c = grantCase();
  try {
    await prepareGrantFolder(h.actor, c, h.drive);
    const first = decryptGrantSecret(h.row.encrypted_secret, c.id);
    assert(validGrantPassword(first.password));
    const legacy = { ...first, password: "LegacyTwentyCharsA12" };
    h.row.encrypted_secret = encryptGrantSecret(legacy, c.id);
    let rotations = 0;
    h.drive.changeProtectedPassword = async (id, linkId, password) => {
      assert.equal(id, "folder");
      assert.equal(linkId, first.linkId);
      assert(validGrantPassword(password));
      rotations++;
      return { url: first.url, linkId: first.linkId };
    };
    await prepareGrantFolder(h.actor, c, h.drive);
    const updated = decryptGrantSecret(h.row.encrypted_secret, c.id);
    assert(validGrantPassword(updated.password));
    assert.notEqual(updated.password, first.password);
    assert.equal(rotations, 1);
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(rotations, 1);
    h.row.encrypted_secret = encryptGrantSecret(legacy, c.id);
    h.row.sms_state = "sent";
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /Nie zmieniamy hasła/,
    );
    assert.equal(rotations, 1);
  } finally {
    h.restore();
  }
});

test("an unsent password is applied before recording its version, and a failed update is retryable", async () => {
  const h = harness(),
    c = grantCase();
  try {
    await prepareGrantFolder(h.actor, c, h.drive);
    const saved = decryptGrantSecret(h.row.encrypted_secret, c.id);
    delete saved.passwordAppliedVersion;
    h.row.encrypted_secret = encryptGrantSecret(saved, c.id);
    let failed = true,
      attempts = 0;
    h.drive.changeProtectedPassword = async (_id, linkId, password) => {
      attempts++;
      assert.equal(password, saved.password);
      assert.equal(linkId, saved.linkId);
      if (failed) throw new Error("provider refused update");
      return { url: saved.url, linkId };
    };
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /provider refused/,
    );
    assert.equal(
      decryptGrantSecret(h.row.encrypted_secret, c.id).passwordAppliedVersion,
      undefined,
    );
    failed = false;
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(
      decryptGrantSecret(h.row.encrypted_secret, c.id).passwordAppliedVersion,
      1,
    );
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(attempts, 2);
  } finally {
    h.restore();
  }
});

test("folder cleanup preserves modified files, persists progress, and never invokes messaging", async () => {
  const { pruneGrantClientFolder } =
    await import("../lib/grants/client-folder.ts");
  const signatures = Object.fromEntries(
    ["dnsh.pdf", "protocol.pdf", "attorney.pdf"].map((name) => [
      name,
      { id: name, eTag: "unchanged" },
    ]),
  );
  let files = {
    ...signatures,
    "invoice.pdf": { id: "invoice", eTag: "old" },
    "photos.pdf": { id: "photos", eTag: "old" },
  };
  const calls = [];
  const input = {
    drive: {
      removePreparedDocument: async (folderId, id, eTag) => {
        assert.equal(folderId, "client-folder");
        assert.equal(eTag, "old");
        calls.push(id);
        if (id === "photos") throw Error("modified document");
      },
    },
    folderId: "client-folder",
    files,
    documentNames: Object.keys(signatures),
    save: async (value) => {
      files = structuredClone(value);
    },
  };
  await assert.rejects(
    () => pruneGrantClientFolder(input),
    /modified document/,
  );
  assert.deepEqual(calls, ["invoice", "photos"]);
  assert.deepEqual(files, {
    ...signatures,
    "photos.pdf": { id: "photos", eTag: "old" },
  });
  calls.length = 0;
  await assert.rejects(
    () => pruneGrantClientFolder({ ...input, documentNames: ["dnsh.pdf"] }),
    /trzech dokumentów/,
  );
  assert.equal(calls.length, 0);
});

function invoiceAttachment() {
  return {
    id: "invoice",
    kind: "invoices",
    path: "case/invoices/invoice/01-FAKTURA.pdf",
    fileName: "01-FAKTURA.pdf",
    mimeType: "application/pdf",
    sha256: hash,
  };
}
test("new cases keep signatures separate from private attachments and resume without changing link or password", async () => {
  const h = harness(true),
    c = {
      ...grantCase(),
      storage_layout: 2,
      supporting_documents: [invoiceAttachment()],
    };
  try {
    h.failNextUpload();
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /upload interrupted/,
    );
    const secret = h.row.encrypted_secret;
    assert.equal(h.row.uploaded, false);
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(h.row.case_folder_id, "case-folder");
    assert.equal(h.row.folder_id, "folder");
    assert.equal(h.row.internal_folder_id, "internal");
    assert.deepEqual(Object.keys(h.row.uploaded_files).sort(), [
      "attorney.pdf",
      "dnsh.pdf",
      "protocol.pdf",
    ]);
    assert.deepEqual(Object.keys(h.row.internal_uploaded_files).sort(), [
      "01-FAKTURA.pdf",
      "04-Instrukcja-podpisania.pdf",
    ]);
    assert.equal(h.row.uploaded, true);
    const puts = h.calls.filter((x) => x.startsWith("put:")).length;
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.equal(h.calls.filter((x) => x.startsWith("put:")).length, puts);
    assert.equal(h.calls.filter((x) => x === "create").length, 1);
    assert.equal(h.calls.filter((x) => x.startsWith("subfolder:")).length, 2);
    assert.equal(h.calls.filter((x) => x === "protect").length, 1);
    assert.equal(h.row.encrypted_secret, secret);
    assert.equal(h.row.email_state, "new");
    assert.equal(h.row.sms_state, "new");
    c.supporting_documents = [];
    c.supporting_revision++;
    await prepareGrantFolder(h.actor, c, h.drive);
    assert.deepEqual(Object.keys(h.row.internal_uploaded_files), [
      "04-Instrukcja-podpisania.pdf",
    ]);
    assert.equal(h.row.encrypted_secret, secret);
  } finally {
    h.restore();
  }
});
test("started legacy cases cannot be converted to the split layout, even before sending", async () => {
  const h = harness(),
    c = grantCase();
  try {
    await prepareGrantFolder(h.actor, c, h.drive);
    const before = structuredClone(h.row),
      calls = h.calls.length;
    await assert.rejects(
      () => prepareGrantFolder(h.actor, { ...c, storage_layout: 2 }, h.drive),
      /Nie przenosimy/,
    );
    assert.deepEqual(h.row, before);
    assert.equal(h.calls.length, calls);
  } finally {
    h.restore();
  }
});
test("a public internal folder blocks preparing the client package", async () => {
  const h = harness(true),
    c = { ...grantCase(), storage_layout: 2 };
  try {
    h.drive.verifyPrivateDocuments = async () => {
      throw Error("public internal folder");
    };
    await assert.rejects(
      () => prepareGrantFolder(h.actor, c, h.drive),
      /public internal folder/,
    );
    assert(!h.calls.includes("protect"));
    assert(!h.calls.some((x) => x.startsWith("put:")));
    assert.equal(h.row.email_state, "new");
  } finally {
    h.restore();
  }
});
test("foreign-case attachments and altered PDFs never enter the internal folder", async () => {
  for (const patch of [
    { path: "another-case/invoices/file.pdf" },
    { sha256: "altered" },
  ]) {
    const h = harness(true),
      c = {
        ...grantCase(),
        storage_layout: 2,
        supporting_documents: [{ ...invoiceAttachment(), ...patch }],
      };
    try {
      await assert.rejects(
        () => prepareGrantFolder(h.actor, c, h.drive),
        /załącznik|Załącznik/,
      );
      assert(!h.calls.includes("put:01-FAKTURA.pdf"));
      assert.equal(h.row.uploaded, false);
    } finally {
      h.restore();
    }
  }
});
