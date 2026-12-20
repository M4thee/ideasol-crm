import nodemailer from "nodemailer";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  authorize,
  fail,
  json,
  unavailable,
  deliveryEnabled,
  type Context,
} from "@/lib/accounting/server";
import { trial } from "@/lib/accounting/trial";
import { encryptedPdf, invoiceMessage } from "@/lib/accounting/copy";
import { mailbox } from "@/lib/mailing/delivery";
import { emailAddress } from "@/lib/mailing/message";

export async function POST(request: Request, { params }: Context) {
  try {
    const body = await request.json().catch(() => null);
    const action = body?.action;
    if (action !== "send" && action !== "download" && action !== "resend")
      return fail("Wybierz czynność.");
    const scope = await authorize(request, (await params).id, action);
    if (!scope) return fail("Brak dostępu.", 403);
    const number = body.number;
    if (scope.trial) {
      if (body.trial !== true || action === "send")
        return fail("Brak dostępu.", 403);
      return await trial(scope, action, number);
    }
    if (!scope.eligible) return fail("Brak dostępu.", 403);
    if (
      typeof number !== "string" ||
      !number.trim() ||
      number.length > 100 ||
      Object.keys(body).some((k) => !["action", "number"].includes(k))
    )
      return fail("Podaj tylko numer faktury.");
    const unavailableCopy = () =>
      fail("Nie można wykonać tej czynności dla wskazanej faktury.", 409);
    const { data: invoice, error } = await db
      .from("sale_invoices")
      .select("id,invoice_type")
      .eq("sale_id", scope.sale.id)
      .eq("invoice_number", number.trim())
      .eq("status", "issued_local")
      .maybeSingle();
    if (error || !invoice) return unavailableCopy();
    const { data: copy } = await db
      .from("accounting_invoice_copies")
      .select(
        action === "send"
          ? "pdf:encrypted_pdf,recipient,contract_number,buyer_label,sent_at"
          : "pdf:encrypted_duplicate_pdf,recipient,contract_number,buyer_label,sent_at",
      )
      .eq("invoice_id", invoice.id)
      .maybeSingle();
    if (!copy?.pdf) return unavailableCopy();
    const content = Buffer.from(copy.pdf, "base64");
    if (!encryptedPdf(content)) return unavailableCopy();
    const event = {
      actor_id: scope.profile.id,
      invoice_id: invoice.id,
      action,
    };
    if (action === "download") {
      const result = await db
        .from("accounting_deliveries")
        .insert({ ...event, status: "downloaded" });
      if (result.error) throw result.error;
      return new Response(new Uint8Array(content), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="duplikat.pdf"',
          "Cache-Control": "private, no-store",
        },
      });
    }
    const options = mailbox();
    if (!deliveryEnabled() || !options)
      return fail("Wysyłka faktur nie jest jeszcze aktywna.", 409);
    const recipient = emailAddress(copy.recipient);
    const sale = scope.sale;
    if (
      !recipient ||
      recipient !==
        emailAddress(sale.customer_data?.email || sale.customer_email) ||
      copy.contract_number !==
        (sale.contract_number || sale.customer_data?.contract_number) ||
      (action === "send") !== !copy.sent_at
    )
      return unavailableCopy();
    const message = invoiceMessage(
      invoice.invoice_type,
      copy.contract_number,
      copy.buyer_label,
    );
    const now = new Date();
    if (copy.sent_at && now.valueOf() - Date.parse(copy.sent_at) < 60000)
      return unavailableCopy();
    // Reserve before SMTP. An uncertain handoff must be checked before we allow retry.
    let lock = db
      .from("accounting_invoice_copies")
      .update({ sending_since: now.toISOString() })
      .eq("invoice_id", invoice.id)
      .is("sending_since", null);
    lock = copy.sent_at
      ? lock.eq("sent_at", copy.sent_at)
      : lock.is("sent_at", null);
    const claim = await lock.select("invoice_id").maybeSingle();
    if (!claim.data) return unavailableCopy();
    const log = await db
      .from("accounting_deliveries")
      .insert({ ...event, status: "pending" })
      .select("id")
      .single();
    if (log.error) throw log.error;
    try {
      const result = await nodemailer.createTransport(options).sendMail({
        from: { name: "IdeaSol", address: options.auth.user },
        to: { name: "", address: recipient },
        ...message,
        attachments: [
          {
            filename:
              action === "resend" ? "faktura-DUPLIKAT.pdf" : "faktura.pdf",
            content,
            contentType: "application/pdf",
          },
        ],
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      if (!result.accepted.length) throw new Error("SMTP");
    } catch {
      await db
        .from("accounting_deliveries")
        .update({ status: "unknown" })
        .eq("id", log.data.id);
      return fail(
        "Nie potwierdzono wysyłki. Sprawdź status przed ponowieniem.",
        502,
      );
    }
    const done = await db
      .from("accounting_invoice_copies")
      .update({ sending_since: null, sent_at: new Date().toISOString() })
      .eq("invoice_id", invoice.id);
    if (done.error) throw done.error;
    await db
      .from("accounting_deliveries")
      .update({ status: "accepted" })
      .eq("id", log.data.id);
    return json({ ok: true });
  } catch {
    return unavailable();
  }
}
