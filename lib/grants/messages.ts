import { portalInstructionPdf } from "./portal/instruction";
import { isPortalUrl } from "./portal/security";
import { instructionPdf } from "./instruction";
import nodemailer from "nodemailer";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveSmsDelivery, sendSmsApiMessage } from "@/lib/smsapi";
import { GrantError } from "./auth";
import { type GrantData } from "./pme2";
import {
  grantMailbox,
  grantMailText,
  grantMailHtml,
  grantMailSubject,
  grantMailLogoCid,
  grantSmsText,
} from "./message-content";
import {
  GRANT_DELIVERY_PAUSED,
  GRANT_DELIVERY_PAUSED_MESSAGE,
} from "./delivery-policy";
function assertDeliveryEnabled() {
  if (GRANT_DELIVERY_PAUSED)
    throw new GrantError(GRANT_DELIVERY_PAUSED_MESSAGE, 409);
}
export function grantMessenger(data: GrantData, caseId: string) {
  assertDeliveryEnabled();
  const host = process.env.SMTP_HOST,
    port = Number(process.env.SMTP_PORT || 587),
    user =
      process.env.SMTP_USER || process.env.MAIL_FROM || process.env.SMTP_FROM,
    pass = process.env.SMTP_PASS || process.env.SMTP_PASSWORD;
  const from = { name: "IdeaSol — Dotacje", address: grantMailbox };
  if (
    !host ||
    !user ||
    !pass ||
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
    async email(url: string, collection = false) {
      assertDeliveryEnabled();
      const result = await transport.sendMail({
        from,
        to: data.email,
        replyTo: grantMailbox,
        subject: grantMailSubject,
        text: grantMailText(url, collection),
        html: grantMailHtml(url, collection),
        messageId: `<pme2-${collection ? "braki-" : ""}${caseId}@ideasol.pl>`,
        attachments: [
          ...(isPortalUrl(url)
            ? [
                {
                  filename: "IdeaSol.png",
                  content: await readFile(
                    path.join(process.cwd(), "public/brand/ideasol-portal.png"),
                  ),
                  contentType: "image/png",
                  cid: grantMailLogoCid,
                  contentDisposition: "inline" as const,
                },
              ]
            : []),
          {
            filename: collection
              ? "Instrukcja-uzupelnienia-PME2.pdf"
              : "Instrukcja-podpisania-PME2.pdf",
            content: await (isPortalUrl(url)
              ? portalInstructionPdf(collection)
              : instructionPdf()),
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
        message: grantSmsText(password),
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
