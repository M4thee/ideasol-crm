import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  GrantError,
  grantErrorResponse,
  uuid,
} from "@/lib/grants/auth";
import { limitPortal } from "@/lib/grants/portal/server";
import { verifyUploadSafely } from "@/lib/grants/signatures/verify";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; uploadId: string }> },
) {
  try {
    const actor = await grantActor(request),
      { id, uploadId } = await context.params,
      c = await accessibleCase(actor, id);
    if (!uuid(uploadId)) throw new GrantError("Nie znaleziono pliku.", 404);
    await limitPortal(`signature-retry:${c.id}:${uploadId}`, 5);
    const r = await supabaseAdmin.rpc("retry_grant_signature_check", {
      p_id: uploadId,
      p_case_id: c.id,
    });
    if (r.error)
      throw new GrantError("Nie udało się ponowić weryfikacji.", 503);
    if (r.data !== true)
      throw new GrantError(
        "Weryfikacja jest w toku lub wynik jest już potwierdzony. Odśwież status.",
        409,
      );
    after(() => verifyUploadSafely(uploadId));
    return Response.json(
      { queued: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
