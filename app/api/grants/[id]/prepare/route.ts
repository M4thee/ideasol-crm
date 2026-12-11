import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  GrantError,
  grantErrorResponse,
} from "@/lib/grants/auth";
import { prepareGrantPortal } from "@/lib/grants/portal/preparation";
import { archivePortalPackage } from "@/lib/grants/portal/archive";
import {
  grantPackageFingerprint,
  validatePreparedCase,
} from "@/lib/grants/preparation";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let caseId: string | null = null,
    lock: string | null = null,
    claimed = false,
    editable = false;
  try {
    const actor = await grantActor(request);
    const c = await accessibleCase(actor, (await context.params).id);
    const body = await grantJson(request);
    const archiveOnly = body.archiveOnly === true;
    validatePreparedCase(c, body);
    caseId = c.id;
    lock = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: lock,
        lock_until: new Date(Date.now() + 600000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .eq("supporting_revision", c.supporting_revision)
      .in(
        "status",
        archiveOnly ? ["ready", "attention", "sent"] : ["ready", "attention"],
      )
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError(
        "Inna operacja jest w toku lub pakiet został już wysłany. Odśwież status.",
        409,
      );
    claimed = true;
    const delivery = await supabaseAdmin
      .from("grant_deliveries")
      .select(
        "email_state,sms_state,sharing_mode,folder_name,portal_archive,prepared_fingerprint,archive_error",
      )
      .eq("case_id", c.id)
      .maybeSingle();
    if (delivery.error)
      throw new GrantError("Nie udało się sprawdzić stanu pakietu.", 503);
    if (archiveOnly) {
      const d = delivery.data;
      if (
        !d ||
        d.sharing_mode !== "portal" ||
        d.prepared_fingerprint !== grantPackageFingerprint(c)
      )
        throw new GrantError(
          "Najpierw przygotuj aktualny pakiet dokumentów klienta.",
          409,
        );
      await archivePortalPackage(c, d, async (values) => {
        const saved = await supabaseAdmin
          .from("grant_deliveries")
          .update(values)
          .eq("case_id", c.id)
          .select("case_id")
          .single();
        if (saved.error)
          throw new GrantError("Nie udało się zapisać stanu archiwum.", 503);
        Object.assign(d, values);
      });
      return Response.json(
        { archived: !d.archive_error },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (
      delivery.data &&
      [delivery.data.email_state, delivery.data.sms_state].some(
        (state) => state !== "new",
      )
    )
      throw new GrantError(
        "Wysyłka już rozpoczęta. Sprawdź jej status przed zmianą pakietu.",
        409,
      );
    editable = true;
    const prepared = await prepareGrantPortal(actor, c);
    await archivePortalPackage(c, prepared.delivery, prepared.save);
    const done = await supabaseAdmin
      .from("grant_cases")
      .update({
        status: "ready",
        completed_at: new Date().toISOString(),
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", c.id)
      .eq("lock_id", lock)
      .select("id")
      .single();
    if (done.error)
      throw new GrantError(
        "Dokumenty przygotowane. Odśwież status sprawy.",
        503,
      );
    return Response.json(
      { prepared: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (claimed && caseId) {
      if (editable)
        await supabaseAdmin
          .from("grant_cases")
          .update({ status: "ready" })
          .eq("id", caseId)
          .eq("lock_id", lock);
      await supabaseAdmin
        .from("grant_deliveries")
        .update({
          last_error:
            e instanceof GrantError
              ? e.message
              : "Nie udało się przygotować dokumentów. Możesz ponowić próbę.",
        })
        .eq("case_id", caseId);
    }
    return grantErrorResponse(e);
  } finally {
    if (claimed && caseId)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
