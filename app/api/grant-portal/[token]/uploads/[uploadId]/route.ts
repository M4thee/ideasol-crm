import { isCurrentAdditionalUpload } from "@/lib/grants/portal/additional-spec";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError, uuid } from "@/lib/grants/auth";
import {
  authorizedPortal,
  downloadPortalFile,
  portalError,
} from "@/lib/grants/portal/server";
import { SIGNED_BUCKET } from "@/lib/grants/portal/security";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string; uploadId: string }> },
) {
  try {
    const { token, uploadId } = await context.params,
      p = await authorizedPortal(request, token);
    if (!uuid(uploadId)) throw new GrantError("Nie znaleziono pliku.", 404);
    const r = await supabaseAdmin
      .from("grant_portal_uploads")
      .select("*")
      .eq("id", uploadId)
      .eq("case_id", p.case_id)
      .not("received_at", "is", null)
      .maybeSingle();
    if (r.error) throw new GrantError("Nie udało się odczytać dokumentu.", 503);
    if (
      !r.data ||
      (!p.documents.some(
        (d) => d.id === r.data.document_id && d.sha256 === r.data.source_sha256,
      ) &&
        !isCurrentAdditionalUpload(p, r.data)) ||
      r.data.path !== `${p.case_id}/${r.data.document_id}/${uploadId}.pdf`
    )
      throw new GrantError("Nie znaleziono pliku.", 404);
    return await downloadPortalFile(
      SIGNED_BUCKET,
      r.data.path,
      r.data.file_name,
      r.data.sha256,
    );
  } catch (e) {
    return portalError(e);
  }
}
