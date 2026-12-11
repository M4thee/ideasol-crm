import { createHmac, randomInt, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  normalizePolishPhoneNumber,
  resolveSmsDelivery,
  sendSmsApiMessage,
} from "@/lib/smsapi";
import { grantsKey } from "../secret";
import { GrantError } from "../auth";
import { GRANT_DELIVERY_PAUSED } from "../delivery-policy";
import { limitPortal, type Portal } from "./server";
export const OTP_SECONDS = 600;
export const RESEND_SECONDS = 60;
export function otpDigest(value: string) {
  return createHmac("sha256", grantsKey())
    .update(`grant-otp:${value}`)
    .digest("hex");
}
export function maskedPhone(phone: string) {
  const p = normalizePolishPhoneNumber(phone).slice(2);
  return p.length === 9 ? `${p[0]}** *** ${p.slice(-3)}` : "";
}
export function newOtp() {
  return String(randomInt(1000000)).padStart(6, "0");
}
export const otpMessage = (code: string) =>
  `IdeaSol: jednorazowy kod do dokumentow: ${code}. Wazny 10 minut. Nie udostepniaj kodu innym osobom.`;
export function codeDigest(p: Portal, challengeId: string, code: string) {
  return otpDigest(
    `code:${p.case_id}:${p.token_hash}:${p.version}:${p.phone_binding}:${challengeId}:${code}`,
  );
}
export class OtpWaitError extends GrantError {
  constructor(
    message: string,
    public retryAfter: number,
  ) {
    super(message, 429);
  }
}
export function portalPhone(p: Portal) {
  if (!p.recipient_phone)
    throw new GrantError(
      "Nie możemy wysłać kodu. Skontaktuj się z IdeaSol pod numerem 41 202 02 38.",
      409,
    );
  return p.recipient_phone;
}
export async function limitOtpIp(request: Request, kind: "send" | "login") {
  const raw =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  await limitPortal(
    `otp-ip:${kind}:${otpDigest(isIP(raw) ? raw : "unknown")}`,
    kind === "send" ? 15 : 40,
  );
}
export async function requestOtp(p: Portal) {
  const phone = portalPhone(p);
  if (GRANT_DELIVERY_PAUSED || !process.env.SMSAPI_TOKEN)
    throw new GrantError(
      "Wysyłka kodów jest chwilowo niedostępna. Spróbuj później.",
      503,
    );
  const delivery = resolveSmsDelivery(phone);
  if (delivery.actualRecipientPhone !== delivery.intendedRecipientPhone)
    throw new GrantError("Wysyłka kodów jest chwilowo niedostępna.", 503);
  const previous = await supabaseAdmin
    .from("grant_portal_otps")
    .select("requested_at")
    .eq("case_id", p.case_id)
    .maybeSingle();
  if (previous.error)
    throw new GrantError(
      "Nie udało się przygotować kodu. Spróbuj ponownie.",
      503,
    );
  const wait = previous.data
    ? Math.ceil(
        (Date.parse(previous.data.requested_at) +
          RESEND_SECONDS * 1000 -
          Date.now()) /
          1000,
      )
    : 0;
  if (wait > 0)
    throw new OtpWaitError(
      "Poczekaj chwilę przed wysłaniem kolejnego kodu.",
      wait,
    );
  await limitPortal(`otp-phone-hour:${p.phone_binding}`, 5, 3600);
  await limitPortal(`otp-phone-day:${p.phone_binding}`, 10, 86400);
  const id = randomUUID(),
    code = newOtp();
  const claimed = await supabaseAdmin.rpc("claim_grant_portal_otp", {
    p_case_id: p.case_id,
    p_token_hash: p.token_hash,
    p_version: p.version,
    p_challenge_id: id,
    p_phone_hash: p.phone_binding,
    p_code_hash: codeDigest(p, id, code),
  });
  if (claimed.error)
    throw new GrantError(
      "Nie udało się przygotować kodu. Spróbuj ponownie.",
      503,
    );
  if (claimed.data !== true)
    throw new OtpWaitError(
      "Kod jest już wysyłany. Odczekaj minutę.",
      RESEND_SECONDS,
    );
  try {
    const result = await sendSmsApiMessage({
      to: phone,
      message: otpMessage(code),
      timeoutMs: 20000,
    });
    if (!result.providerMessageId || result.actualRecipientPhone !== phone)
      throw Error("No receipt");
    const saved = await supabaseAdmin.rpc("confirm_grant_portal_otp", {
      p_case_id: p.case_id,
      p_challenge_id: id,
      p_provider_id: result.providerMessageId,
    });
    if (saved.error || saved.data !== true) throw Error("Receipt not saved");
  } catch {
    await supabaseAdmin
      .from("grant_portal_otps")
      .update({ state: "uncertain", code_hash: null })
      .eq("case_id", p.case_id)
      .eq("challenge_id", id)
      .eq("state", "sending");
    throw new GrantError(
      "Nie udało się potwierdzić wysłania kodu. Odczekaj minutę i spróbuj ponownie.",
      503,
    );
  }
  return {
    sent: true,
    phoneHint: maskedPhone(phone),
    expiresIn: OTP_SECONDS,
    retryAfter: RESEND_SECONDS,
  };
}
export async function consumeOtp(p: Portal, code: unknown) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  const row = await supabaseAdmin
    .from("grant_portal_otps")
    .select("challenge_id")
    .eq("case_id", p.case_id)
    .maybeSingle();
  if (row.error)
    throw new GrantError(
      "Nie udało się sprawdzić kodu. Spróbuj ponownie.",
      503,
    );
  if (!row.data) return false;
  const result = await supabaseAdmin.rpc("consume_grant_portal_otp", {
    p_case_id: p.case_id,
    p_token_hash: p.token_hash,
    p_version: p.version,
    p_phone_hash: p.phone_binding,
    p_challenge_id: row.data.challenge_id,
    p_code_hash: codeDigest(p, row.data.challenge_id, code),
  });
  if (result.error)
    throw new GrantError(
      "Nie udało się sprawdzić kodu. Spróbuj ponownie.",
      503,
    );
  return result.data === true;
}
