import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  accessibleCase,
  grantActor,
  grantErrorResponse,
  GrantError,
  uuid,
} from "@/lib/grants/auth";
import {
  limitPortal,
  portalJson,
  portalManifest,
} from "@/lib/grants/portal/server";
import {
  SIGNED_BUCKET,
  MAX_SIGNED_FILE,
  safeUploadName,
  digest,
  privateHeaders,
} from "@/lib/grants/portal/security";
import {
  additionalSourceHash,
  requestedDocument,
} from "@/lib/grants/portal/additional-spec";
import { verifyUploadSafely } from "@/lib/grants/signatures/verify";

export const runtime = "nodejs";
export const maxDuration = 120;
type Context = { params: Promise<{ id: string }> };
type Case = Awaited<ReturnType<typeof accessibleCase>>;

async function source(c: Case, documentId: unknown) {
  if (c.lock_id && Date.parse(c.lock_until) > Date.now())
    throw new GrantError("Inna operacja jest w toku. Spróbuj za chwilę.", 409);
  let additional = { ...c, case_id: c.id };
  if (
    typeof documentId === "string" &&
    ["invoices", "payments", "osd", "photos", "bank"].includes(documentId)
  ) {
    const result = await supabaseAdmin
      .from("grant_portals")
      .select(
        "case_id,version,supporting_revision,client_document_requests,additional_source_hashes,mode,active,expires_at",
      )
      .eq("case_id", c.id)
      .maybeSingle();
    if (result.error)
      throw new GrantError("Nie udało się sprawdzić dokumentów klienta.", 503);
    const portal = result.data;
    if (
      portal &&
      requestedDocument(portal, documentId) &&
      (portal.mode === "collection" || portal.version === c.version)
    ) {
      if (
        portal.mode === "collection" &&
        (!portal.active || Date.parse(portal.expires_at) <= Date.now())
      )
        throw new GrantError(
          "Link do uzupełnienia dokumentów jest nieaktywny.",
          409,
        );
      if (portal.mode !== "collection" && c.generated_version !== c.version)
        throw new GrantError("Najpierw wygeneruj aktualne dokumenty.", 409);
      additional = portal;
    } else if (c.version !== c.generated_version)
      throw new GrantError(
        "Najpierw udostępnij klientowi listę brakujących dokumentów.",
        409,
      );
  }
  if (requestedDocument(additional, documentId))
    return {
      id: documentId as string,
      sha256: additionalSourceHash(additional, documentId as string),
      signed: false,
    };
  if (c.version !== c.generated_version)
    throw new GrantError("Najpierw wygeneruj aktualne dokumenty.", 409);
  const documents = portalManifest(c.id, c.version, c.documents);
  const doc = documents.find((d) => d.id === documentId);
  if (!doc) throw new GrantError("Wybierz dokument z tego procesu.", 422);
  return { ...doc, signed: true };
}

export async function POST(request: Request, context: Context) {
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id),
      body = await portalJson(request),
      doc = await source(c, body.documentId),
      name = safeUploadName(body.fileName);
    if (body.version !== c.version)
      throw new GrantError("Dokumenty zmieniono. Odśwież proces.", 409);
    if (
      !name ||
      typeof body.size !== "number" ||
      !Number.isInteger(body.size) ||
      body.size < 1 ||
      body.size > MAX_SIGNED_FILE
    )
      throw new GrantError("Wybierz dokument PDF o rozmiarze do 20 MB.", 422);
    await limitPortal(`staff-upload:${actor.id}:${c.id}`, 40);
    const id = randomUUID(),
      path = `${c.id}/${doc.id}/${id}.pdf`;
    const inserted = await supabaseAdmin.from("grant_portal_uploads").insert({
      id,
      case_id: c.id,
      document_id: doc.id,
      source_sha256: doc.sha256,
      source_version: c.version,
      path,
      file_name: name,
      size: body.size,
      mime_type: "application/pdf",
      upload_source: "staff",
      uploaded_by: actor.id,
      uploaded_by_name: actor.displayName,
      verification_status: doc.signed ? "pending" : "not_required",
    });
    if (inserted.error)
      throw new GrantError("Nie udało się rozpocząć przesyłania.", 503);
    const upload = await supabaseAdmin.storage
      .from(SIGNED_BUCKET)
      .createSignedUploadUrl(path, { upsert: false });
    if (upload.error || !upload.data)
      throw new GrantError("Nie udało się rozpocząć przesyłania.", 503);
    return Response.json(
      { uploadId: id, path, token: upload.data.token },
      { headers: privateHeaders },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id),
      body = await portalJson(request);
    if (typeof body.uploadId !== "string" || !uuid(body.uploadId))
      throw new GrantError("Nie znaleziono przesyłanego pliku.", 404);
    const result = await supabaseAdmin
      .from("grant_portal_uploads")
      .select("*")
      .eq("id", body.uploadId)
      .eq("case_id", c.id)
      .eq("upload_source", "staff")
      .eq("uploaded_by", actor.id)
      .maybeSingle();
    if (result.error)
      throw new GrantError("Nie udało się sprawdzić pliku.", 503);
    const u = result.data;
    if (!u) throw new GrantError("Nie znaleziono przesyłanego pliku.", 404);
    if (u.received_at)
      return Response.json({ received: true }, { headers: privateHeaders });
    const doc = await source(c, u.document_id);
    if (
      u.source_version !== c.version ||
      u.source_sha256 !== doc.sha256 ||
      Date.parse(u.expires_at) <= Date.now()
    )
      throw new GrantError(
        "Dokumenty zmieniono lub przesyłanie wygasło. Wybierz plik ponownie.",
        409,
      );
    if (u.path !== `${c.id}/${doc.id}/${u.id}.pdf`)
      throw new GrantError("Nieprawidłowy plik.", 409);
    const downloaded = await supabaseAdmin.storage
      .from(SIGNED_BUCKET)
      .download(u.path);
    if (downloaded.error || !downloaded.data)
      throw new GrantError(
        "Plik nie został jeszcze przesłany. Spróbuj ponownie.",
        409,
      );
    const bytes = Buffer.from(await downloaded.data.arrayBuffer());
    if (
      bytes.length !== u.size ||
      bytes.length > MAX_SIGNED_FILE ||
      !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
      !bytes.subarray(-4096).includes(Buffer.from("%%EOF"))
    )
      throw new GrantError("Plik nie jest poprawnym dokumentem PDF.", 422);
    const hash = digest(bytes);
    if (doc.signed && hash === doc.sha256)
      throw new GrantError(
        "To niezmieniony dokument do podpisu. Wybierz podpisany plik lub skan otrzymany od klienta.",
        422,
      );
    const saved = await supabaseAdmin.rpc("receive_grant_staff_upload", {
      p_id: u.id,
      p_case_id: c.id,
      p_actor: actor.id,
      p_sha256: hash,
    });
    if (saved.error)
      throw new GrantError(
        "Nie udało się potwierdzić odbioru. Spróbuj ponownie.",
        503,
      );
    if (saved.data !== true)
      throw new GrantError(
        "Dokumenty zmieniono lub przesyłanie wygasło. Odśwież proces.",
        409,
      );
    if (doc.signed) after(() => verifyUploadSafely(u.id));
    return Response.json({ received: true }, { headers: privateHeaders });
  } catch (e) {
    return grantErrorResponse(e);
  }
}
