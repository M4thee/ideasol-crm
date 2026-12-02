import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
  uuid,
} from "@/lib/grants/auth";
import { PROGRESS_FIELDS, validateProgress } from "@/lib/grants/progress";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const actor = await grantActor(request, "view"),
      id = (await context.params).id;
    if (!uuid(id)) throw new GrantError("Nie znaleziono wniosku.", 404);
    const result = await actor.db
      .from("grant_case_progress")
      .select(PROGRESS_FIELDS)
      .eq("case_id", id)
      .maybeSingle();
    if (result.error)
      throw new GrantError("Nie udało się odczytać statusu wniosku.", 503);
    if (!result.data)
      throw new GrantError("Nie znaleziono wniosku lub nie masz dostępu.", 404);
    return Response.json(
      { progress: result.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id),
      body = await grantJson(request);
    if (!Number.isSafeInteger(body.revision) || Number(body.revision) < 1)
      throw new GrantError("Odśwież status wniosku.", 409);
    const { data, fields } = validateProgress(body);
    if (Object.keys(fields).length)
      throw new GrantError("Popraw zaznaczone pola.", 422, fields);
    const result = await supabaseAdmin
      .from("grant_case_progress")
      .update({
        ...data,
        revision: Number(body.revision) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("case_id", c.id)
      .eq("revision", body.revision)
      .select(PROGRESS_FIELDS)
      .maybeSingle();
    if (result.error)
      throw new GrantError("Nie udało się zapisać statusu wniosku.", 503);
    if (!result.data)
      throw new GrantError(
        "Status został zmieniony w innym oknie. Odśwież dane.",
        409,
      );
    return Response.json(
      { progress: result.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
