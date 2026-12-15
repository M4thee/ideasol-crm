import "server-only";
import nodemailer from "nodemailer";
import { resolveSmsDelivery, sendSmsApiMessage } from "@/lib/smsapi";
import { sendTeamsDirectNotification } from "@/lib/microsoftTeams";
import { TrialError, type Channel } from "./model";

export const contact = "mateusz.rapczewski@ideasol.pl";
const realizationMailbox = "realizacja@ideasol.pl";
const crmOrigin = "https://crm.ideasol.pl";
const replyLabel = "Otwórz zlecenie i odpowiedz ekipie";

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

async function sendMail(
  email: string,
  subject: string,
  text: string,
  html: string,
  replyTo?: string,
) {
  requireLive();
  const options = mailbox();
  const result = await nodemailer.createTransport(options).sendMail({
    from: { name: "IdeaSol", address: options.auth.user },
    to: { name: "", address: email },
    replyTo,
    subject,
    text,
    html,
  });
  if (!result.accepted?.length || result.rejected?.length)
    throw new Error("Brak potwierdzenia e-maila.");
}

export async function sendInstallerMail(
  email: string,
  city: string,
  text: string,
  link: string,
) {
  const url = escapeHtml(link);
  const html = escapeHtml(text)
    .replace(url, `<a href="${url}">${url}</a>`)
    .replaceAll("\n", "<br>");
  await sendMail(email, "Zapytanie o montaż · " + city, text, html, contact);
}

export async function notifyRealization(
  message: string,
  saleId: string,
  path?: string,
) {
  const url = crmOrigin + (path ?? `/sales/${saleId}`);
  const label = path ? replyLabel : "Otwórz sprzedaż w CRM";
  const subject = path
    ? "Nowa wiadomość od ekipy montażowej"
    : "Ekipa zgłosiła się do montażu";
  await sendMail(
    realizationMailbox,
    subject,
    `${message}\n\n${label}\n${url}`,
    `<p>${escapeHtml(message).replaceAll("\n", "<br>")}</p><p><a href="${escapeHtml(url)}">${label}</a></p>`,
  );
}

export async function notifyMateusz(message: string, path?: string) {
  requireLive();
  const result = await sendTeamsDirectNotification({
    userEmail: contact,
    message:
      escapeHtml(message) +
      (path
        ? `\n\n<a href="${crmOrigin}${escapeHtml(path)}">${replyLabel}</a>`
        : ""),
  });
  if (!result.messageId) throw new Error("Brak potwierdzenia Teams.");
}
