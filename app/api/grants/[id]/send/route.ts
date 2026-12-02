import { randomUUID, createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  GrantError,
  grantErrorResponse,
} from "@/lib/grants/auth";
import {
  normalizeGrantData,
  validateGrantData,
  grantFolderName,
} from "@/lib/grants/pme2";
import {
  grantsKey,
  encryptGrantSecret,
  decryptGrantSecret,
  grantPassword,
} from "@/lib/grants/secret";
import { GrantOneDrive } from "@/lib/grants/onedrive";
import { grantMessenger, instructionPdf } from "@/lib/grants/messages";
import {
  confirmGrantDelivery,
  grantEmailHistory,
} from "@/lib/grants/delivery-history";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
  type GrantAttachment,
} from "@/lib/grants/attachment-spec";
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
type Secret = { password: string; url?: string; linkId?: string };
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
    const c = await accessibleCase(actor, (await context.params).id),
      body = await grantJson(request);
    caseId = c.id;
    if (body.confirmed !== true)
      throw new GrantError("Potwierdź sprawdzenie danych i dokumentów.");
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
    const [drive] = await Promise.all([
      GrantOneDrive.connect(),
      messenger.verify(),
      instructionPdf(),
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
    const inserted = await supabaseAdmin
      .from("grant_deliveries")
      .upsert(
        { case_id: c.id, version: c.version },
        { onConflict: "case_id", ignoreDuplicates: true },
      );
    if (inserted.error)
      throw new GrantError("Nie udało się zapisać stanu wysyłki.", 503);
    const loaded = await supabaseAdmin
      .from("grant_deliveries")
      .select("*")
      .eq("case_id", c.id)
      .single();
    const d = loaded.data;
    if (loaded.error || !d || d.version !== c.version)
      throw new GrantError("Stan pakietu wymaga sprawdzenia.", 409);
    if (
      [d.email_state, d.sms_state].some(
        (s) => s === "pending" || s === "uncertain",
      )
    )
      throw new GrantError(
        "Poprzednia próba wymaga sprawdzenia u dostawcy poczty lub SMS. Nie powtarzamy niepotwierdzonych wiadomości.",
        409,
      );
    async function save(values: Record<string, unknown>) {
      const r = await supabaseAdmin
        .from("grant_deliveries")
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq("case_id", c.id)
        .eq("version", c.version)
        .select("case_id")
        .single();
      if (r.error)
        throw new GrantError("Nie udało się zapisać etapu wysyłki.", 503);
      Object.assign(d, values);
    }
    const secret = d.encrypted_secret
      ? decryptGrantSecret<Secret>(d.encrypted_secret, c.id)
      : { password: grantPassword() };
    if (!d.encrypted_secret)
      await save({ encrypted_secret: encryptGrantSecret(secret, c.id) });
    if (!d.folder_id) {
      const folder = await drive.createFolder(c.id);
      await save({ drive_id: drive.driveId, folder_id: folder.id });
    }
    if (d.drive_id !== drive.driveId)
      throw new GrantError(
        "Zmieniono dysk OneDrive. Nie można kontynuować poprzedniej wysyłki.",
        409,
      );
    if (!secret.linkId) {
      const link = await drive.protect(d.folder_id, secret.password);
      Object.assign(secret, link);
      await save({
        link_id: link.linkId,
        encrypted_secret: encryptGrantSecret(secret, c.id),
      });
    }
    await drive.verify(d.folder_id, secret.linkId!);
    if (!d.folder_name) {
      const client = await actor.db
        .from("clients")
        .select("public_id")
        .eq("id", c.client_id)
        .single();
      const name = await drive.rename(
        d.folder_id,
        grantFolderName(data),
        String(client.data?.public_id || c.client_id.slice(0, 8)),
      );
      await save({ folder_name: name });
    }
    if (!d.uploaded) {
      for (const doc of c.documents as {
        path: string;
        fileName: string;
        mimeType: string;
        sha256: string;
      }[]) {
        if (!doc.path.startsWith(`${c.id}/${c.version}/`))
          throw new GrantError("Nieprawidłowy plik pakietu.", 409);
        const stored = await supabaseAdmin.storage
          .from("grant-documents")
          .download(doc.path);
        if (stored.error || !stored.data)
          throw new GrantError(
            "Nie udało się pobrać gotowych dokumentów.",
            503,
          );
        const bytes = Buffer.from(await stored.data.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256)
          throw new GrantError("Dokument zmienił się po wygenerowaniu.", 409);
        if (
          doc.mimeType !== "application/pdf" ||
          !doc.fileName.endsWith(".pdf") ||
          !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
        )
          throw new GrantError(
            "Wygeneruj ponownie pakiet w formacie PDF przed wysłaniem.",
            409,
          );
        await drive.put(d.folder_id, doc.fileName, bytes, "application/pdf");
      }
      for (const doc of (c.supporting_documents || []) as GrantAttachment[]) {
        const section = attachmentSection(doc.kind);
        if (
          !section ||
          doc.fileName !== section.fileName ||
          !doc.path.startsWith(`${c.id}/${doc.kind}/${doc.id}/`)
        )
          throw new GrantError("Nieprawidłowy załącznik pakietu.", 409);
        const stored = await supabaseAdmin.storage
          .from(ATTACHMENT_BUCKET)
          .download(doc.path);
        if (stored.error || !stored.data)
          throw new GrantError(
            "Nie udało się pobrać dodatkowych dokumentów.",
            503,
          );
        const bytes = Buffer.from(await stored.data.arrayBuffer());
        if (
          createHash("sha256").update(bytes).digest("hex") !== doc.sha256 ||
          bytes.subarray(0, 5).toString() !== "%PDF-"
        )
          throw new GrantError("Załącznik zmienił się po przygotowaniu.", 409);
        await drive.put(d.folder_id, doc.fileName, bytes, "application/pdf");
      }
      await drive.put(
        d.folder_id,
        "04-Instrukcja-podpisania.pdf",
        await instructionPdf(),
        "application/pdf",
      );
      await save({ uploaded: true });
    }
    await drive.verify(d.folder_id, secret.linkId!);
    await deliverGrantOnce({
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
          : messenger.sms(secret.password),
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
