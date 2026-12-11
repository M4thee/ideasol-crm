import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  accessibleCase,
  grantActor,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { collectionData } from "@/lib/grants/portal/collection";
import { prepareGrantPortal } from "@/lib/grants/portal/preparation";
import { assertPortalAvailable } from "@/lib/grants/portal/availability";
import { grantMessenger } from "@/lib/grants/messages";
import { grantEmailHistory } from "@/lib/grants/delivery-history";
import {
  GRANT_DELIVERY_PAUSED,
  GRANT_DELIVERY_PAUSED_MESSAGE,
} from "@/lib/grants/delivery-policy";

export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let caseId: string | null = null,
    lock: string | null = null,
    sending = false;
  try {
    const actor = await grantActor(request);
    if (GRANT_DELIVERY_PAUSED)
      throw new GrantError(GRANT_DELIVERY_PAUSED_MESSAGE, 409);
    const c = await accessibleCase(actor, (await context.params).id);
    const data = collectionData(c, await grantJson(request));
    const previous = await supabaseAdmin
      .from("grant_portals")
      .select("mode,collection_email_state")
      .eq("case_id", c.id)
      .maybeSingle();
    if (previous.error)
      throw new GrantError("Nie udało się sprawdzić stanu wysyłki.", 503);
    if (
      previous.data?.mode === "collection" &&
      previous.data.collection_email_state === "sent"
    )
      return Response.json(
        { sent: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (previous.data && previous.data.mode !== "collection")
      throw new GrantError(
        "Klient ma już pakiet dokumentów do podpisu. Skorzystaj z istniejącego linku.",
        409,
      );
    if (previous.data && previous.data.collection_email_state !== "new")
      throw new GrantError(
        "Poprzednia wysyłka wymaga sprawdzenia. Wiadomości nie wysłano ponownie.",
        409,
      );
    await assertPortalAvailable();
    const messenger = grantMessenger(data, c.id);
    await messenger.verify();
    const claimId = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: claimId,
        lock_until: new Date(Date.now() + 180000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .eq("supporting_revision", c.supporting_revision)
      .in("status", ["draft", "ready"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError(
        "Inna operacja jest w toku. Spróbuj za chwilę.",
        409,
      );
    caseId = c.id;
    lock = claimId;
    const prepared = await prepareGrantPortal(actor, c, "collection");
    const claimed = await supabaseAdmin
      .from("grant_portals")
      .update({ collection_email_state: "pending" })
      .eq("case_id", c.id)
      .eq("mode", "collection")
      .eq("collection_email_state", "new")
      .select("case_id")
      .maybeSingle();
    if (claimed.error || !claimed.data)
      throw new GrantError(
        "Wysyłka została już rozpoczęta. Odśwież status.",
        409,
      );
    sending = true;
    const providerId = await messenger.email(prepared.secret.url, true);
    const receipt = await supabaseAdmin.rpc("confirm_grant_collection_email", {
      p_case_id: c.id,
      p_actor: actor.id,
      p_provider_id: providerId,
      p_description: grantEmailHistory(data.email, prepared.secret.url, true),
    });
    if (receipt.error)
      throw new GrantError(
        "Wynik wysyłki wymaga sprawdzenia. Nie ponawiaj wiadomości.",
        503,
      );
    sending = false;
    return Response.json(
      { sent: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (sending && caseId)
      await supabaseAdmin
        .from("grant_portals")
        .update({ collection_email_state: "uncertain" })
        .eq("case_id", caseId)
        .eq("collection_email_state", "pending");
    return grantErrorResponse(e);
  } finally {
    if (lock && caseId)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
