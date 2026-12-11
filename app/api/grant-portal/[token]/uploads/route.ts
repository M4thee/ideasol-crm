import { after } from "next/server";
import { verifyUploadSafely } from "@/lib/grants/signatures/verify";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError, uuid } from "@/lib/grants/auth";
import {
  authorizedPortal,
  portalError,
  portalJson,
  limitPortal,
  requireOrigin,
} from "@/lib/grants/portal/server";
import {
  SIGNED_BUCKET,
  MAX_SIGNED_FILE,
  privateHeaders,
  safeUploadName,
  digest,
} from "@/lib/grants/portal/security";
export const runtime = "nodejs";
export const maxDuration = 120;
type Context = { params: Promise<{ token: string }> };
export async function POST(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const { token } = await context.params,
      p = await authorizedPortal(request, token),
      body = await portalJson(request);
    const doc = p.documents.find((d) => d.id === body.documentId),
      name = safeUploadName(body.fileName);
    if (
      !doc ||
      !name ||
      typeof body.size !== "number" ||
      !Number.isInteger(body.size) ||
      body.size < 1 ||
      body.size > MAX_SIGNED_FILE
    )
      throw new GrantError("Wybierz dokument PDF o rozmiarze do 20 MB.", 422);
    await limitPortal(`upload:${p.token_hash}`, 20);
    const id = randomUUID(),
      path = `${p.case_id}/${doc.id}/${id}.pdf`;
    const r = await supabaseAdmin.from("grant_portal_uploads").insert({
      id,
      case_id: p.case_id,
      document_id: doc.id,
      source_sha256: doc.sha256,
      path,
      file_name: name,
      size: body.size,
      mime_type: "application/pdf",
    });
    if (r.error)
      throw new GrantError("Nie udało się rozpocząć przesyłania.", 503);
    const u = await supabaseAdmin.storage
      .from(SIGNED_BUCKET)
      .createSignedUploadUrl(path, { upsert: false });
    if (u.error || !u.data)
      throw new GrantError("Nie udało się rozpocząć przesyłania.", 503);
    return Response.json(
      { uploadId: id, uploadUrl: u.data.signedUrl },
      { headers: privateHeaders },
    );
  } catch (e) {
    return portalError(e);
  }
}
export async function PATCH(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const p = await authorizedPortal(request, (await context.params).token),
      body = await portalJson(request);
    if (typeof body.uploadId !== "string" || !uuid(body.uploadId))
      throw new GrantError("Nie znaleziono przesyłanego pliku.", 404);
    const r = await supabaseAdmin
        .from("grant_portal_uploads")
        .select("*")
        .eq("id", body.uploadId)
        .eq("case_id", p.case_id)
        .eq("upload_source", "client")
        .maybeSingle(),
      u = r.data;
    if (r.error) throw new GrantError("Nie udało się sprawdzić pliku.", 503);
    if (!u) throw new GrantError("Nie znaleziono przesyłanego pliku.", 404);
    if (u.received_at)
      return Response.json({ received: true }, { headers: privateHeaders });
    const doc = p.documents.find(
      (d) => d.id === u.document_id && d.sha256 === u.source_sha256,
    );
    if (!doc || Date.parse(u.expires_at) < Date.now())
      throw new GrantError(
        "Sesja przesyłania wygasła. Wybierz plik ponownie.",
        409,
      );
    if (u.path !== `${p.case_id}/${doc.id}/${u.id}.pdf`)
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
      throw new GrantError(
        "Plik nie jest poprawnym dokumentem PDF. Wybierz plik pobrany po podpisaniu.",
        422,
      );
    const hash = digest(bytes);
    if (hash === doc.sha256)
      throw new GrantError(
        "To niezmieniony dokument do podpisu. Wybierz wersję pobraną po podpisaniu podpisem zaufanym.",
        422,
      );
    const saved = await supabaseAdmin.rpc("receive_grant_portal_upload", {
      p_id: u.id,
      p_case_id: p.case_id,
      p_sha256: hash,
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
    after(() => verifyUploadSafely(u.id));
    return Response.json({ received: true }, { headers: privateHeaders });
  } catch (e) {
    return portalError(e);
  }
}
