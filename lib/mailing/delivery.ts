import "server-only";
import nodemailer from "nodemailer";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { emailAddress, renderMail, type MailingMessage } from "./message";

export function mailbox() {
  const user = process.env.SMTP_USER?.trim(),
    pass = process.env.SMTP_PASS || process.env.SMTP_PASSWORD;
  const host = process.env.SMTP_HOST,
    port = Number(process.env.SMTP_PORT || 587);
  if (
    process.env.VERCEL_ENV !== "production" ||
    !process.env.CRON_SECRET ||
    !host ||
    !user ||
    !emailAddress(user) ||
    !pass ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535
  )
    return null;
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

type Delivery = { mailing_id: string; email: string; message: MailingMessage };

export async function processMailing() {
  const options = mailbox();
  if (!options) throw new Error("Brak konfiguracji wysyłki");
  const sender = options.auth.user;
  const transport = nodemailer.createTransport(options);
  const deadline = Date.now() + 45_000;
  let processed = 0;
  while (processed < 18 && Date.now() < deadline) {
    const { data, error } = await supabaseAdmin.rpc("claim_admin_mailing", {
      p_sender: sender,
    });
    if (error) throw new Error("Nie udało się pobrać wiadomości");
    const row: Delivery | undefined = data?.[0];
    if (!row) break;
    let status: "accepted" | "failed" | "unknown" = "unknown";
    let stop = false;
    try {
      if (!emailAddress(row.email) || emailAddress(row.email) !== row.email)
        throw new Error("Adres");
      const result = await transport.sendMail({
        from: { name: "IdeaSol", address: sender },
        to: { name: "", address: row.email },
        ...renderMail(row.message),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      if (result.accepted?.length === 1 && !result.rejected?.length)
        status = "accepted";
      else if (result.rejected?.length) status = "failed";
    } catch (e) {
      const err = e as {
        responseCode?: number;
        code?: string;
        command?: string;
      };
      if (
        Number(err?.responseCode) >= 400 ||
        err?.code === "EAUTH" ||
        err?.code === "ECONNECTION"
      )
        status = "failed";
      // Don't run through a whole list while SMTP is down.
      stop = err?.command !== "RCPT TO";
    }
    const saved = await supabaseAdmin
      .from("admin_mailing_recipients")
      .update({ status, finished_at: new Date().toISOString() })
      .eq("mailing_id", row.mailing_id)
      .eq("email", row.email)
      .eq("status", "sending")
      .select("status")
      .single();
    if (saved.error || !saved.data)
      throw new Error("Brak potwierdzenia zapisu");
    processed++;
    if (stop || status === "unknown") break;
    await new Promise((resolve) => setTimeout(resolve, 2550));
  }
  return processed;
}
