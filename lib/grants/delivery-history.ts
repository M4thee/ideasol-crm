import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError } from "./auth";
import {
  grantMailText,
  grantMailSubject,
  grantMailbox,
} from "./message-content";
import type { DeliveryChannel } from "./delivery";
export function grantEmailHistory(
  recipient: string,
  url: string,
  collection = false,
) {
  // The actual protected link remains in Dotacje, where full permission is required.
  const body = grantMailText(url, collection).replace(
    new URL(url).href,
    "[link do dokumentów w zakładce Dotacje]",
  );
  return `Dotacje PME2 — e-mail\nOd: ${grantMailbox}\nDo: ${recipient}\nTemat: ${grantMailSubject}\n\n${body}`;
}
export async function confirmGrantDelivery(input: {
  caseId: string;
  version: number;
  channel: DeliveryChannel;
  providerId: string;
  actorId: string;
  sentAt: string;
  description: string;
}) {
  const { error } = await supabaseAdmin.rpc("confirm_grant_delivery", {
    p_case_id: input.caseId,
    p_version: input.version,
    p_channel: input.channel,
    p_provider_id: input.providerId,
    p_actor_id: input.actorId,
    p_sent_at: input.sentAt,
    p_description: input.channel === "sms" ? "" : input.description,
  });
  if (error)
    throw new GrantError(
      "Nie udało się potwierdzić wysyłki i zapisać kontaktu. Sprawdź status przed ponowieniem.",
      503,
    );
}
