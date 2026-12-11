import {
  clientDocumentRequests,
  isClientDocument,
} from "@/lib/grants/client-document-spec";
import { createHash, randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
  type GrantAttachment,
  type AttachmentFile,
} from "@/lib/grants/attachment-spec";
import {
  assertAttachmentEditable,
  prepareUpload,
  openUploadTicket,
} from "@/lib/grants/attachment-upload";
import { attachmentPdf, type PdfInput } from "@/lib/grants/attachment-pdf";
import { soldStorageCard } from "@/lib/grants/attachment-catalog";
export const runtime = "nodejs";
export const maxDuration = 300;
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
    const documents: GrantAttachment[] = c.supporting_documents || [];
    if (body.action === "prepare") {
      assertAttachmentEditable(c, body.revision, body.version);
      return Response.json(
        await prepareUpload(c, actor, body.kind, body.files),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const ticket =
      body.action === "finalize"
        ? openUploadTicket(body.ticket, c, actor.id)
        : null;
    if (ticket && documents.some((d) => d.id === ticket.id))
      return Response.json(
        { case: c },
        { headers: { "Cache-Control": "no-store" } },
      );
    const section = attachmentSection(ticket?.kind || body.kind);
    if (
      (!section && body.action !== "reset") ||
      !["finalize", "remove", "catalog", "reset", "request-client"].includes(
        String(body.action),
      ) ||
      (body.action === "catalog" && section?.id !== "product")
    )
      throw new GrantError("Niepoprawna operacja.", 422);
    assertAttachmentEditable(
      c,
      ticket?.revision ?? body.revision,
      ticket?.version ?? body.version,
    );
    const requested = new Set(
      clientDocumentRequests(c.client_document_requests),
    );
    if (body.action === "request-client") {
      if (!isClientDocument(body.kind) || typeof body.requested !== "boolean")
        throw new GrantError("Niepoprawna sekcja dokumentów.", 422);
      if (body.requested && documents.some((d) => d.kind === body.kind))
        throw new GrantError(
          "Dokument jest już gotowy. Usuń go, zanim poprosisz klienta o uzupełnienie.",
          409,
        );
      if (body.requested) requested.add(body.kind);
      else requested.delete(body.kind);
    } else if (body.action === "reset") requested.clear();
    else if (section && isClientDocument(section.id))
      requested.delete(section.id);
    caseId = c.id;
    const claimId = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: claimId,
        lock_until: new Date(Date.now() + 360000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .eq("supporting_revision", c.supporting_revision)
      .in("status", ["draft", "ready"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError(
        "Inna operacja jest w toku. Odśwież sprawę i spróbuj ponownie.",
        409,
      );
    lock = claimId;
    let next =
      body.action === "reset"
        ? []
        : body.action === "request-client"
          ? documents
          : documents.filter((d) => d.kind !== section!.id);
    if (["finalize", "catalog"].includes(String(body.action)) && section) {
      const inputs: PdfInput[] = [];
      let sources: AttachmentFile[] = [],
        productName: string | undefined;
      if (ticket) {
        sources = ticket.files;
        for (const file of sources) {
          const stored = await supabaseAdmin.storage
            .from(ATTACHMENT_BUCKET)
            .download(file.path);
          if (stored.error || !stored.data)
            throw new GrantError(
              "Nie przesłano wszystkich plików. Wybierz je ponownie.",
              409,
            );
          if (stored.data.size !== file.size)
            throw new GrantError(
              "Rozmiar pliku zmienił się podczas przesyłania. Dodaj go ponownie.",
              422,
            );
          inputs.push({
            name: file.name,
            type: file.type,
            bytes: Buffer.from(await stored.data.arrayBuffer()),
          });
        }
      } else {
        const catalog = await soldStorageCard(actor, c);
        productName = catalog.name;
        inputs.push({
          name: section.fileName,
          type: "application/pdf",
          bytes: catalog.bytes,
        });
      }
      const pdf = await attachmentPdf(section.id, inputs),
        id = ticket?.id || randomUUID();
      const path = `${c.id}/${section.id}/${id}/${section.fileName}`;
      const uploaded = await supabaseAdmin.storage
        .from(ATTACHMENT_BUCKET)
        .upload(path, pdf.bytes, {
          contentType: "application/pdf",
          upsert: true,
        });
      if (uploaded.error)
        throw new GrantError(
          "Nie udało się zapisać gotowego PDF. Spróbuj ponownie.",
          503,
        );
      next = [
        ...next,
        {
          id,
          kind: section.id,
          fileName: section.fileName,
          path,
          sha256: createHash("sha256").update(pdf.bytes).digest("hex"),
          mimeType: "application/pdf",
          size: pdf.bytes.length,
          pages: pdf.pages,
          sources,
          createdAt: new Date().toISOString(),
          ...(productName ? { productName } : {}),
        },
      ];
    }
    const saved = await supabaseAdmin
      .from("grant_cases")
      .update({
        supporting_documents: next,
        client_document_requests: clientDocumentRequests([...requested]),
        supporting_revision: c.supporting_revision + 1,
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", c.id)
      .eq("lock_id", lock)
      .eq("supporting_revision", c.supporting_revision)
      .select("*")
      .single();
    if (saved.error)
      throw new GrantError(
        "Nie udało się zatwierdzić załączników. Odśwież sprawę.",
        503,
      );
    return Response.json(
      { case: saved.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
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
