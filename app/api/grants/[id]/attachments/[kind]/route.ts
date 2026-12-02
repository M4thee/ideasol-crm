import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
  type GrantAttachment,
} from "@/lib/grants/attachment-spec";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; kind: string }> },
) {
  try {
    const actor = await grantActor(request),
      { id, kind } = await context.params,
      c = await accessibleCase(actor, id);
    const section = attachmentSection(kind),
      doc = ((c.supporting_documents as GrantAttachment[]) || []).find(
        (d) => d.kind === kind,
      );
    if (
      !section ||
      !doc ||
      !doc.path.startsWith(`${c.id}/${section.id}/${doc.id}/`) ||
      doc.fileName !== section.fileName
    )
      throw new GrantError("Nie znaleziono dokumentu.", 404);
    const { data, error } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUrl(doc.path, 60, { download: doc.fileName });
    if (error || !data)
      throw new GrantError("Nie udało się pobrać dokumentu.", 503);
    return Response.json(
      { url: data.signedUrl },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
