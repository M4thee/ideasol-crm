import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { decryptGrantSecret } from "@/lib/grants/secret";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    // Both full Dotacje permission and access to this specific client are required.
    const actor = await grantActor(request);
    const c = await accessibleCase(actor, (await context.params).id);
    const { data, error } = await supabaseAdmin
      .from("grant_deliveries")
      .select("encrypted_secret")
      .eq("case_id", c.id)
      .maybeSingle();
    if (error) throw new GrantError("Nie udało się odczytać hasła.", 503);
    const password = data?.encrypted_secret
      ? decryptGrantSecret<{ password: string }>(data.encrypted_secret, c.id)
          .password
      : null;
    return Response.json(
      { password },
      { headers: { "Cache-Control": "no-store, private", Pragma: "no-cache" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
