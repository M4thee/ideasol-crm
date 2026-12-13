import { randomUUID } from "node:crypto";
import { signatureWorkflowError } from "@/lib/grants/workflow";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  GrantError,
  grantErrorResponse,
} from "@/lib/grants/auth";
import { normalizeGrantData, validateGrantData } from "@/lib/grants/pme2";
import { grantsKey } from "@/lib/grants/secret";
import { GrantOneDrive } from "@/lib/grants/onedrive";
import { grantMessenger } from "@/lib/grants/messages";
import { prepareGrantPortal } from "@/lib/grants/portal/preparation";
import { portalInstructionPdf } from "@/lib/grants/portal/instruction";
import { assertPortalAvailable } from "@/lib/grants/portal/availability";
import { instructionPdf } from "@/lib/grants/instruction";
import { prepareGrantFolder } from "@/lib/grants/preparation";
import {
  confirmGrantDelivery,
  grantEmailHistory,
} from "@/lib/grants/delivery-history";
import {
  GRANT_DELIVERY_PAUSED,
  GRANT_DELIVERY_PAUSED_MESSAGE,
} from "@/lib/grants/delivery-policy";
import {
  deliverGrantOnce,
  DeliveryUncertainError,
  type DeliveryState,
} from "@/lib/grants/delivery";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let lock: string | null = null,
    caseId: string | null = null,
    claimed = false;
  try {
    const actor = await grantActor(request);
    if (GRANT_DELIVERY_PAUSED)
      throw new GrantError(GRANT_DELIVERY_PAUSED_MESSAGE, 409);
    const body = await grantJson(request);
    if (body.confirmed !== true)
      throw new GrantError(
        "Potwierdź sprawdzenie danych i dokumentów oraz chęć przekazania ich klientowi.",
      );
    const c = await accessibleCase(actor, (await context.params).id);
    caseId = c.id;
    const workflowError = signatureWorkflowError(c);
    if (workflowError) throw new GrantError(workflowError, 409);
    if (
      body.version !== c.version ||
      body.supportingRevision !== c.supporting_revision ||
      c.generated_version !== c.version ||
      c.documents.length !== 3
    )
      throw new GrantError(
        "Najpierw wygeneruj aktualny pakiet dokumentów.",
        409,
      );
    if (c.status === "sent")
      return Response.json(
        { sent: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (
      !Array.isArray(c.documents) ||
      c.documents.some(
        (doc: { mimeType?: string; fileName?: string }) =>
          doc.mimeType !== "application/pdf" || !doc.fileName?.endsWith(".pdf"),
      )
    )
      throw new GrantError(
        "Wygeneruj ponownie pakiet w formacie PDF przed wysłaniem.",
        409,
      );
    const data = normalizeGrantData(c.data),
      fields = validateGrantData(data);
    if (Object.keys(fields).length)
      throw new GrantError("Popraw dane przed wysyłką.", 422, fields);
    grantsKey();
    const messenger = grantMessenger(data, c.id);
    const prior = await supabaseAdmin
      .from("grant_deliveries")
      .select("sharing_mode,email_state,sms_state")
      .eq("case_id", c.id)
      .maybeSingle();
    if (prior.error)
      throw new GrantError("Nie udało się sprawdzić stanu wysyłki.", 503);
    const legacy =
      prior.data?.sharing_mode === "onedrive" &&
      [prior.data.email_state, prior.data.sms_state].some((s) => s !== "new");
    if (!legacy) await assertPortalAvailable();
    await Promise.all([
      messenger.verify(),
      legacy ? instructionPdf() : portalInstructionPdf(),
    ]);
    lock = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: lock,
        lock_until: new Date(Date.now() + 600000).toISOString(),
        status: "sending",
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .eq("supporting_revision", c.supporting_revision)
      .in("status", ["ready", "sending", "attention"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError("Inna wysyłka jest już w toku.", 409);
    claimed = true;
    const {
      delivery: d,
      secret,
      save,
    } = legacy
      ? await prepareGrantFolder(actor, c, await GrantOneDrive.connect())
      : await prepareGrantPortal(actor, c);
    await deliverGrantOnce({
      channels: legacy ? ["email", "sms"] : ["email"],
      state: {
        email: d.email_state as DeliveryState,
        sms: d.sms_state as DeliveryState,
      },
      claim: async (channel) => {
        const r = await supabaseAdmin
          .from("grant_deliveries")
          .update({
            [`${channel}_state`]: "pending",
            updated_at: new Date().toISOString(),
          })
          .eq("case_id", c.id)
          .eq(`${channel}_state`, "new")
          .select("case_id")
          .maybeSingle();
        if (r.error) throw new Error("Claim failed");
        return !!r.data;
      },
      send: (channel) =>
        channel === "email"
          ? messenger.email(secret.url!)
          : messenger.sms(secret.password || ""),
      sent: async (channel, id) => {
        const sentAt = new Date().toISOString();
        await confirmGrantDelivery({
          caseId: c.id,
          version: c.version,
          channel,
          providerId: id,
          actorId: actor.id,
          sentAt,
          description:
            channel === "email"
              ? grantEmailHistory(data.email, secret.url!)
              : "",
        });
        Object.assign(d, {
          [`${channel}_state`]: "sent",
          [`${channel}_provider_id`]: id,
          [`${channel}_sent_at`]: sentAt,
          last_error: null,
        });
      },
      uncertain: (channel) =>
        save({
          [`${channel}_state`]: "uncertain",
          last_error:
            "Dostawca nie potwierdził wyniku. Sprawdź wysyłkę przed ponowieniem.",
        }),
    });
    const done = await supabaseAdmin
      .from("grant_cases")
      .update({
        status: "sent",
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", c.id)
      .eq("lock_id", lock)
      .select("id")
      .single();
    if (done.error)
      throw new GrantError(
        "Wiadomości wysłano, ale nie udało się odświeżyć statusu. Odśwież sprawę.",
        503,
      );
    return Response.json(
      { sent: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (claimed && caseId) {
      await supabaseAdmin
        .from("grant_cases")
        .update({ status: "attention", updated_at: new Date().toISOString() })
        .eq("id", caseId)
        .eq("lock_id", lock);
      await supabaseAdmin
        .from("grant_deliveries")
        .update({
          last_error:
            e instanceof GrantError || e instanceof DeliveryUncertainError
              ? e.message
              : "Przygotowanie wysyłki przerwane. Sprawdź status przed ponowieniem.",
        })
        .eq("case_id", caseId);
    }
    return grantErrorResponse(
      e instanceof DeliveryUncertainError ? new GrantError(e.message, 409) : e,
    );
  } finally {
    if (lock && caseId)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
