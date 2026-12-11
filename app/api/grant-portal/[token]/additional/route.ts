import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError } from "@/lib/grants/auth";
import { encryptGrantSecret, decryptGrantSecret } from "@/lib/grants/secret";
import {
  uploadTicket,
  type UploadTicket,
} from "@/lib/grants/attachment-upload";
import { attachmentPdf, type PdfInput } from "@/lib/grants/attachment-pdf";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
} from "@/lib/grants/attachment-spec";
import {
  authorizedPortal,
  portalJson,
  portalError,
  requireOrigin,
  limitPortal,
} from "@/lib/grants/portal/server";
import {
  digest,
  privateHeaders,
  SIGNED_BUCKET,
} from "@/lib/grants/portal/security";
import {
  additionalSourceHash,
  requestedDocument,
  isCurrentAdditionalUpload,
} from "@/lib/grants/portal/additional-spec";

export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ token: string }> };

export async function POST(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const p = await authorizedPortal(request, (await context.params).token);
    const body = await portalJson(request, 16384);
    if (!requestedDocument(p, body.documentId))
      throw new GrantError("Ten dokument nie wymaga uzupełnienia.", 403);
    const ticket = uploadTicket(
      {
        id: p.case_id,
        client_id: "",
        version: p.version,
        supporting_revision: p.supporting_revision || 0,
        status: "ready",
      },
      p.token_hash,
      body.documentId,
      body.files,
    );
    await limitPortal(`upload:${p.token_hash}`, 20);
    const r = await supabaseAdmin.from("grant_portal_uploads").insert({
      id: ticket.id,
      case_id: p.case_id,
      document_id: ticket.kind,
      source_sha256: additionalSourceHash(p, ticket.kind),
      path: `${p.case_id}/${ticket.kind}/${ticket.id}.pdf`,
      file_name: attachmentSection(ticket.kind)!.fileName,
      size: 1,
      mime_type: "application/pdf",
      verification_status: "not_required",
    });
    if (r.error)
      throw new GrantError("Nie udało się rozpocząć przesyłania.", 503);
    const uploads = [];
    for (const file of ticket.files) {
      const u = await supabaseAdmin.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUploadUrl(file.path, { upsert: false });
      if (u.error || !u.data)
        throw new GrantError("Nie udało się przygotować przesyłania.", 503);
      uploads.push({ url: u.data.signedUrl, type: file.type });
    }
    return Response.json(
      {
        ticket: encryptGrantSecret(ticket, `grant-client-upload:${p.case_id}`),
        uploads,
      },
      { headers: privateHeaders },
    );
  } catch (e) {
    return portalError(e);
  }
}

export async function PATCH(request: Request, context: Context) {
  let claimed: { id: string; lease: string } | null = null;
  try {
    requireOrigin(request);
    const p = await authorizedPortal(request, (await context.params).token);
    const body = await portalJson(request, 32768);
    let ticket: UploadTicket;
    try {
      if (typeof body.ticket !== "string" || body.ticket.length > 30000)
        throw Error();
      ticket = decryptGrantSecret<UploadTicket>(
        body.ticket,
        `grant-client-upload:${p.case_id}`,
      );
      if (
        ticket.caseId !== p.case_id ||
        ticket.actor !== p.token_hash ||
        ticket.version !== p.version ||
        ticket.revision !== (p.supporting_revision || 0) ||
        ticket.expires <= Date.now() ||
        !requestedDocument(p, ticket.kind)
      )
        throw Error();
    } catch {
      throw new GrantError(
        "Sesja przesyłania wygasła. Wybierz pliki ponownie.",
        409,
      );
    }
    const r = await supabaseAdmin
      .from("grant_portal_uploads")
      .select("*")
      .eq("id", ticket.id)
      .eq("case_id", p.case_id)
      .eq("upload_source", "client")
      .maybeSingle();
    if (r.error) throw new GrantError("Nie udało się sprawdzić pliku.", 503);
    const u = r.data;
    if (
      !u ||
      !isCurrentAdditionalUpload(p, u) ||
      u.document_id !== ticket.kind ||
      u.path !== `${p.case_id}/${ticket.kind}/${ticket.id}.pdf` ||
      u.verification_status !== "not_required"
    )
      throw new GrantError("Nie znaleziono przesyłanego pliku.", 404);
    if (u.received_at)
      return Response.json({ received: true }, { headers: privateHeaders });
    if (Date.parse(u.expires_at) <= Date.now())
      throw new GrantError(
        "Sesja przesyłania wygasła. Wybierz pliki ponownie.",
        409,
      );
    const lease = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_portal_uploads")
      .update({
        verification_lease: lease,
        verification_lease_until: new Date(Date.now() + 360000).toISOString(),
      })
      .eq("id", u.id)
      .is("received_at", null)
      .or(
        `verification_lease.is.null,verification_lease_until.lt.${new Date().toISOString()}`,
      )
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError(
        "Pliki są właśnie przetwarzane. Odśwież stronę za chwilę.",
        409,
      );
    claimed = { id: u.id, lease };
    const inputs: PdfInput[] = [];
    for (const file of ticket.files) {
      const stored = await supabaseAdmin.storage
        .from(ATTACHMENT_BUCKET)
        .download(file.path);
      if (stored.error || !stored.data || stored.data.size !== file.size)
        throw new GrantError(
          "Nie przesłano wszystkich plików. Wybierz je ponownie.",
          409,
        );
      inputs.push({
        name: file.name,
        type: file.type,
        bytes: Buffer.from(await stored.data.arrayBuffer()),
      });
    }
    const pdf = await attachmentPdf(ticket.kind, inputs);
    const stored = await supabaseAdmin.storage
      .from(SIGNED_BUCKET)
      .upload(u.path, pdf.bytes, {
        contentType: "application/pdf",
        upsert: true,
      });
    if (stored.error)
      throw new GrantError("Nie udało się zapisać PDF. Spróbuj ponownie.", 503);
    const sized = await supabaseAdmin
      .from("grant_portal_uploads")
      .update({ size: pdf.bytes.length })
      .eq("id", u.id)
      .eq("verification_lease", lease)
      .is("received_at", null)
      .select("id")
      .maybeSingle();
    if (sized.error || !sized.data)
      throw new GrantError(
        "Nie udało się zapisać dokumentu. Spróbuj ponownie.",
        503,
      );
    const saved = await supabaseAdmin.rpc("receive_grant_portal_upload", {
      p_id: u.id,
      p_case_id: p.case_id,
      p_sha256: digest(pdf.bytes),
    });
    if (saved.error)
      throw new GrantError(
        "Nie udało się potwierdzić odbioru. Spróbuj ponownie.",
        503,
      );
    if (saved.data !== true)
      throw new GrantError(
        "Dokumenty są aktualizowane lub sesja wygasła. Odśwież stronę.",
        409,
      );
    // The completed PDF is the durable record; source images need not be retained.
    await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET)
      .remove(ticket.files.map((file) => file.path));
    return Response.json({ received: true }, { headers: privateHeaders });
  } catch (e) {
    return portalError(e);
  } finally {
    if (claimed)
      await supabaseAdmin
        .from("grant_portal_uploads")
        .update({ verification_lease: null, verification_lease_until: null })
        .eq("id", claimed.id)
        .eq("verification_lease", claimed.lease);
  }
}
