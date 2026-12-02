import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  GrantError,
  grantErrorResponse,
  grantJson,
  uuid,
} from "@/lib/grants/auth";
import {
  attorneyAdministrator,
  validateAttorney,
  ATTORNEY_FIELDS,
} from "@/lib/grants/attorneys";
export async function GET(request: Request) {
  try {
    await attorneyAdministrator(request);
    const result = await supabaseAdmin
      .from("grant_attorneys")
      .select(ATTORNEY_FIELDS)
      .order("name");
    if (result.error)
      throw new GrantError("Nie udało się pobrać pełnomocników.", 503);
    return Response.json(
      { attorneys: result.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
async function save(request: Request, edit: boolean) {
  try {
    const actor = await attorneyAdministrator(request);
    const body = await grantJson(request),
      values = validateAttorney(body);
    if (
      edit &&
      (typeof body.id !== "string" ||
        !uuid(body.id) ||
        !Number.isInteger(body.revision))
    )
      throw new GrantError("Odśwież listę pełnomocników.", 409);
    const write = {
      ...values,
      updated_by: actor.id,
      updated_at: new Date().toISOString(),
    };
    const result = edit
      ? await supabaseAdmin
          .from("grant_attorneys")
          .update({ ...write, revision: Number(body.revision) + 1 })
          .eq("id", body.id)
          .eq("revision", body.revision)
          .select(ATTORNEY_FIELDS)
          .maybeSingle()
      : await supabaseAdmin
          .from("grant_attorneys")
          .insert({ ...write, created_by: actor.id })
          .select(ATTORNEY_FIELDS)
          .single();
    if (result.error?.code === "23505")
      throw new GrantError(
        "Pełnomocnik z tym numerem PESEL już istnieje.",
        409,
      );
    if (result.error)
      throw new GrantError("Nie udało się zapisać pełnomocnika.", 503);
    if (!result.data)
      throw new GrantError("Dane zmieniono w innym oknie. Odśwież listę.", 409);
    return Response.json(
      { attorney: result.data },
      { status: edit ? 200 : 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export const POST = (request: Request) => save(request, false);
export const PATCH = (request: Request) => save(request, true);
