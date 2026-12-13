import { grantSource } from "@/lib/grants/source";
import { grantContractCost } from "@/lib/grants/prefill";
import { assertCurrentAttorney } from "@/lib/grants/attorneys";
import { randomUUID, createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { GrantPdfLayoutError } from "@/lib/grants/pdf";
import { generateGrantDocuments } from "@/lib/grants/documents";
import { validateGrantData, normalizeGrantData } from "@/lib/grants/pme2";
import { signatureWorkflowError } from "@/lib/grants/workflow";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let lock: string | null = null,
    caseId: string | null = null;
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id),
      body = await grantJson(request);
    caseId = c.id;
    const workflowError = signatureWorkflowError(c);
    if (workflowError) throw new GrantError(workflowError, 409);
    if (body.version !== c.version)
      throw new GrantError("Dane zmieniły się. Odśwież sprawę.", 409);
    if (!["draft", "ready"].includes(c.status))
      throw new GrantError("Wysłanego pakietu nie można zastąpić.", 409);
    const data = normalizeGrantData(c.data),
      fields = validateGrantData(data);
    if (Object.keys(fields).length)
      throw new GrantError("Uzupełnij zaznaczone pola.", 422, fields);
    await assertCurrentAttorney(data);
    if (c.source_sale_id && data.storageCostMode !== "manual") {
      const source = await grantSource(actor, c.client_id, c.source_sale_id);
      const cost = grantContractCost(
        data.storageType,
        source.source.contractCosts,
      );
      if (
        cost !== null &&
        (!cost || Number(cost) !== Number(data.storageCost.replace(",", ".")))
      )
        throw new GrantError(
          "Kwoty w umowie zmieniły się lub są niepełne. Odśwież formularz i zapisz dane przed generowaniem.",
          409,
          {
            storageCost: "Sprawdź kwoty brutto magazynu i falownika w umowie.",
          },
        );
    }
    lock = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: lock,
        lock_until: new Date(Date.now() + 180000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .in("status", ["draft", "ready"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError("Generowanie lub zapisywanie już trwa.", 409);
    const documents = await generateGrantDocuments(data),
      manifest = [];
    for (const doc of documents) {
      const filePath = `${c.id}/${c.version}/${doc.fileName}`;
      const result = await supabaseAdmin.storage
        .from("grant-documents")
        .upload(filePath, doc.bytes, {
          contentType: doc.mimeType,
          upsert: true,
        });
      if (result.error)
        throw new GrantError(
          "Nie udało się zapisać dokumentów. Możesz ponowić generowanie.",
          503,
        );
      manifest.push({
        id: doc.id,
        name: doc.name,
        fileName: doc.fileName,
        path: filePath,
        sha256: createHash("sha256").update(doc.bytes).digest("hex"),
        mimeType: doc.mimeType,
      });
    }
    const saved = await supabaseAdmin
      .from("grant_cases")
      .update({
        documents: manifest,
        generated_version: c.version,
        status: "ready",
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", c.id)
      .eq("lock_id", lock)
      .select("*")
      .single();
    if (saved.error)
      throw new GrantError(
        "Nie udało się zatwierdzić pakietu. Ponów generowanie.",
        503,
      );
    return Response.json(
      { case: saved.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof GrantPdfLayoutError)
      return grantErrorResponse(new GrantError(e.message, 422));
    return grantErrorResponse(e);
  } finally {
    if (lock && caseId)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
