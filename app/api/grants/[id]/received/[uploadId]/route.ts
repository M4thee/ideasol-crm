import { isClientDocument } from "@/lib/grants/client-document-spec";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  GrantError,
  grantErrorResponse,
  uuid,
} from "@/lib/grants/auth";
import { downloadPortalFile } from "@/lib/grants/portal/server";
import { SIGNED_BUCKET, DOCUMENT_IDS } from "@/lib/grants/portal/security";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; uploadId: string }> },
) {
  try {
    const actor = await grantActor(request),
      { id, uploadId } = await context.params,
      c = await accessibleCase(actor, id);
    if (!uuid(uploadId)) throw new GrantError("Nie znaleziono pliku.", 404);
    const r = await supabaseAdmin
        .from("grant_portal_uploads")
        .select("*")
        .eq("id", uploadId)
        .eq("case_id", c.id)
        .not("received_at", "is", null)
        .maybeSingle(),
      u = r.data;
    if (r.error) throw new GrantError("Nie udało się odczytać dokumentu.", 503);
    if (
      !u ||
      (!DOCUMENT_IDS.includes(u.document_id) &&
        !isClientDocument(u.document_id)) ||
      u.path !== `${c.id}/${u.document_id}/${uploadId}.pdf`
    )
      throw new GrantError("Nie znaleziono pliku.", 404);
    return await downloadPortalFile(
      SIGNED_BUCKET,
      u.path,
      u.file_name,
      u.sha256,
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
