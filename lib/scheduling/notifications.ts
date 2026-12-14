import "server-only";
import nodemailer from "nodemailer";
import { resolveSmsDelivery, sendSmsApiMessage } from "@/lib/smsapi";
import { sendTeamsStickyDirectNotification } from "@/lib/microsoftTeams";
import { TrialError, type Channel } from "./model";

export const contact = "mateusz.rapczewski@ideasol.pl";

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function requireLive() {
  if (process.env.VERCEL_ENV !== "production")
    throw new TrialError("Wysyłka jest dostępna tylko w głównym CRM.");
}

function mailbox() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS || process.env.SMTP_PASSWORD;
  if (!host || !user || !pass || !Number.isInteger(port))
    throw new TrialError("Brak konfiguracji poczty CRM.");
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  };
}

export function checkDelivery(phone: string, channels: Channel[]) {
  requireLive();
  // Even an e-mail-only invitation requires SMS authentication.
  if (
    !process.env.SMSAPI_TOKEN ||
    resolveSmsDelivery(phone).actualRecipientPhone !== phone
  )
    throw new TrialError(
      "Sprawdź konfigurację SMS. Kod musi trafić na numer ekipy.",
    );
  if (channels.includes("email")) mailbox();
}

export async function sendInstallerSms(phone: string, message: string) {
  checkDelivery(phone, ["sms"]);
  const result = await sendSmsApiMessage({
    to: phone,
    message,
    timeoutMs: 10000,
  });
  if (!result.providerMessageId || result.actualRecipientPhone !== phone)
    throw new Error("Brak potwierdzenia SMS.");
}

export async function sendInstallerMail(
  email: string,
  city: string,
  text: string,
  link: string,
) {
  requireLive();
  const options = mailbox();
  const url = escapeHtml(link);
  const html = escapeHtml(text)
    .replace(url, `<a href="${url}">${url}</a>`)
    .replaceAll("\n", "<br>");
  const result = await nodemailer.createTransport(options).sendMail({
    from: { name: "IdeaSol", address: options.auth.user },
    to: { name: "", address: email },
    replyTo: contact,
    subject: "Zapytanie o montaż · " + city,
    text,
    html,
  });
  if (!result.accepted?.length || result.rejected?.length)
    throw new Error("Brak potwierdzenia e-maila.");
}

export async function notifyMateusz(message: string, path?: string) {
  requireLive();
  const result = await sendTeamsStickyDirectNotification({
    userEmail: contact,
    message:
      escapeHtml(message) +
      (path
        ? `\n\n<a href="https://crm.ideasol.pl${escapeHtml(path)}">Otwórz zlecenie i odpowiedz ekipie</a>`
        : ""),
  });
  if (!result.messageId) throw new Error("Brak potwierdzenia Teams.");
}
