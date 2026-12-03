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

const { GrantOneDrive } = await import("../lib/grants/onedrive.ts");
test("nested signature link cannot expose SID, its private sibling, or a different case", async () => {
  const oldFetch = globalThis.fetch;
  const origin = "https://example.sharepoint.com";
  const root = {
    id: "root",
    name: "PME2",
    folder: {},
    parentReference: { driveId: "drive" },
  };
  const drive = new GrantOneDrive("graph", "sharepoint", origin, root, "drive");
  const folders = {
    sid: {
      id: "sid",
      name: "SID999999",
      folder: {},
      parentReference: { id: "root", driveId: "drive" },
    },
    sign: {
      id: "sign",
      name: "Dokumenty do podpisu",
      folder: {},
      parentReference: { id: "sid", driveId: "drive" },
      sharepointIds: {
        siteUrl: origin,
        listId: "00000000-0000-4000-8000-000000000001",
        listItemId: "3",
      },
    },
    internal: {
      id: "internal",
      name: "Komplet dokumentów",
      folder: {},
      parentReference: { id: "sid", driveId: "drive" },
    },
  };
  const link = {
    ShareId: "signature-link",
    Url: origin + "/:f:/sign",
    RequiresPassword: true,
    IsActive: true,
    AllowsAnonymousAccess: true,
    IsEditLink: false,
  };
  let publicFolder = null,
    isolated = false,
    extraLink = false,
    conflict = false,
    writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(input),
      path = decodeURIComponent(u.pathname);
    if (u.hostname === "graph.microsoft.com") {
      if (path.endsWith("/permissions")) {
        const id = path.split("/").at(-2);
        return Response.json({
          value: id === publicFolder ? [{ link: { scope: "anonymous" } }] : [],
        });
      }
      if (path.endsWith("/items/sid/children")) {
        assert.equal(init.method, "POST");
        const body = JSON.parse(init.body);
        assert.equal(body["@microsoft.graph.conflictBehavior"], "fail");
        return conflict
          ? Response.json({}, { status: 409 })
          : Response.json(
              folders[
                body.name === "Dokumenty do podpisu" ? "sign" : "internal"
              ],
            );
      }
      if (path.includes("/items/sid:/")) return Response.json(folders.internal);
      const id = path.split("/").at(-1);
      assert(folders[id], path);
      return Response.json(folders[id]);
    }
    assert.equal(u.origin, origin);
    assert(
      path.includes("GetItemById(3)"),
      "only the signature child can be shared",
    );
    if (path.includes("breakroleinheritance")) {
      isolated = true;
      writes.push("isolate-signatures");
      return new Response(null, { status: 204 });
    }
    if (u.searchParams.get("$select") === "HasUniqueRoleAssignments")
      return Response.json({ HasUniqueRoleAssignments: isolated });
    if (path.endsWith("/ShareLink")) {
      assert(isolated);
      assert.equal(JSON.parse(init.body).request.settings.password, "Ab1234xy");
      writes.push("share-signatures");
      return Response.json({ sharingLinkInfo: link });
    }
    assert(path.endsWith("/GetSharingInformation"));
    return Response.json({
      permissionsInformation: {
        links: [
          { linkDetails: link },
          ...(extraLink
            ? [{ linkDetails: { ...link, ShareId: "extra" } }]
            : []),
        ],
      },
    });
  };
  try {
    assert.equal(
      (await drive.createCaseSubfolder("sid", "Dokumenty do podpisu")).id,
      "sign",
    );
    conflict = true;
    assert.equal(
      (await drive.createCaseSubfolder("sid", "Komplet dokumentów")).id,
      "internal",
    );
    await drive.verifyPrivateDocuments("sid", "internal");
    assert.deepEqual(await drive.protect("sign", "Ab1234xy", "sid"), {
      url: link.Url,
      linkId: link.ShareId,
    });
    assert.deepEqual(writes, ["isolate-signatures", "share-signatures"]);
    await assert.rejects(() => drive.protect("internal", "Ab1234xy", "sid"));
    await assert.rejects(() => drive.protect("sid", "Ab1234xy", "sid"));
    assert.equal(writes.length, 2);
    for (const id of ["root", "sid"]) {
      publicFolder = id;
      await assert.rejects(
        () => drive.verify("sign", link.ShareId, "sid"),
        /link publiczny/,
      );
    }
    publicFolder = "internal";
    await assert.rejects(
      () => drive.verifyPrivateDocuments("sid", "internal"),
      /link publiczny/,
    );
    publicFolder = null;
    folders.sign.parentReference.id = "another-sid";
    await assert.rejects(() => drive.verify("sign", link.ShareId, "sid"));
    folders.sign.parentReference.id = "sid";
    extraLink = true;
    await assert.rejects(
      () => drive.verify("sign", link.ShareId, "sid"),
      /dodatkowy link/,
    );
    extraLink = false;
    isolated = false;
    await assert.rejects(
      () => drive.verify("sign", link.ShareId, "sid"),
      /odziedziczył/,
    );
  } finally {
    globalThis.fetch = oldFetch;
  }
});
