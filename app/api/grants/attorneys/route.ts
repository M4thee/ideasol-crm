import { supabaseAdmin } from "@/lib/supabase/admin";
import { grantActor, grantErrorResponse, GrantError } from "@/lib/grants/auth";
import { ATTORNEY_FIELDS } from "@/lib/grants/attorneys";
export async function GET(request: Request) {
  try {
    await grantActor(request);
    const result = await supabaseAdmin
      .from("grant_attorneys")
      .select(ATTORNEY_FIELDS)
      .eq("is_active", true)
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
