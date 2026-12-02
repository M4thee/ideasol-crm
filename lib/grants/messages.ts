import nodemailer from "nodemailer";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveSmsDelivery, sendSmsApiMessage } from "@/lib/smsapi";
import { GrantError } from "./auth";
import { type GrantData } from "./pme2";
import {
  GRANT_DELIVERY_PAUSED,
  GRANT_DELIVERY_PAUSED_MESSAGE,
} from "./delivery-policy";
function assertDeliveryEnabled() {
  if (GRANT_DELIVERY_PAUSED)
    throw new GrantError(GRANT_DELIVERY_PAUSED_MESSAGE, 409);
}
export async function instructionPdf() {
  return readFile(
    path.join(process.cwd(), "assets/grants/pme2/04-Instrukcja-podpisania.pdf"),
  );
}
export function grantMailText(firstName: string, url: string) {
  return `Dzień dobry ${firstName},\n\nprzygotowaliśmy dokumenty do programu Przydomowe Magazyny Energii — część 2:\n• oświadczenie DNSH,\n• protokół odbioru,\n• pełnomocnictwo.\n\nPobierz dokumenty z firmowego folderu OneDrive:\n${url}\n\nHasło do otwarcia linku otrzymasz osobnym SMS-em. W folderze i w załączniku znajdziesz instrukcję podpisania. Sprawdź dane przed podpisaniem wszystkich trzech dokumentów.\n\nPodpisane dokumenty prześlij na dotacje@ideasol.pl. Dołącz potwierdzenie, że rachunek bankowy należy do Ciebie, oraz zaświadczenie OSD o przyłączeniu magazynu energii. Szczegóły podpisu elektronicznego i własnoręcznego znajdują się w instrukcji.\n\nPozdrawiamy,\nZespół IdeaSol\ndotacje@ideasol.pl`;
}
export function grantMessenger(data: GrantData, caseId: string) {
  assertDeliveryEnabled();
  const host = process.env.SMTP_HOST,
    port = Number(process.env.SMTP_PORT || 587),
    user =
      process.env.SMTP_USER || process.env.MAIL_FROM || process.env.SMTP_FROM,
    pass = process.env.SMTP_PASS || process.env.SMTP_PASSWORD;
  const from = process.env.MAIL_FROM || process.env.SMTP_FROM || user;
  if (
    !host ||
    !user ||
    !pass ||
    !from ||
    !Number.isInteger(port) ||
    !process.env.SMSAPI_TOKEN
  )
    throw new GrantError(
      "Nie skonfigurowano poczty lub SMS dla wysyłki dokumentów.",
      503,
    );
  const delivery = resolveSmsDelivery(data.phone);
  if (
    delivery.testMode &&
    delivery.actualRecipientPhone !== delivery.intendedRecipientPhone
  )
    throw new GrantError(
      "Wysyłka wstrzymana: tryb testowy SMS kieruje hasło do innego odbiorcy.",
      409,
    );
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 25000,
  });
  return {
    verify: () => transport.verify(),
    async email(url: string) {
      assertDeliveryEnabled();
      const result = await transport.sendMail({
        from,
        to: data.email,
        replyTo: "dotacje@ideasol.pl",
        subject: "IdeaSol — dokumenty do dotacji PME2",
        text: grantMailText(data.firstName, url),
        messageId: `<pme2-${caseId}@ideasol.pl>`,
        attachments: [
          {
            filename: "Instrukcja-podpisania-PME2.pdf",
            content: await instructionPdf(),
            contentType: "application/pdf",
          },
        ],
      });
      if (!result.accepted?.length || result.rejected?.length)
        throw new Error("Mail not accepted");
      return result.messageId;
    },
    async sms(password: string) {
      assertDeliveryEnabled();
      const result = await sendSmsApiMessage({
        to: data.phone,
        message: `IdeaSol PME2: haslo do folderu z dokumentami: ${password}. Link i instrukcja zostaly wyslane e-mailem.`,
      });
      if (
        !result.providerMessageId ||
        result.actualRecipientPhone !== delivery.intendedRecipientPhone
      )
        throw new Error("SMS not confirmed");
      return result.providerMessageId;
    },
  };
}
