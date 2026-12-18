import "server-only";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { cents, totalPaid } from "./model";
import type { Scope } from "./server";
import { registerWPayment } from "./wfirma";

export function syncEnabled() {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.WFIRMA_PAYMENTS_ENABLED === "true" &&
    Boolean(process.env.WFIRMA_COMPANY_ID && process.env.WFIRMA_ACCESS_TOKEN)
  );
}
export async function syncPayment(s: Scope, paymentId: string) {
  if (s.profile.accounting !== "full" || !s.eligible || !syncEnabled())
    return "pending";
  const sale = s.sale.id;
  const { data: payment } = await db
    .from("customer_payments")
    .select("id,invoice_id,amount,paid_at,payment_method,sync_status")
    .eq("sale_id", sale)
    .eq("id", paymentId)
    .maybeSingle();
  if (!payment?.invoice_id || payment.sync_status !== "pending")
    return "unavailable";
  const { data: invoice } = await db
    .from("sale_invoices")
    .select("wfirma_id,invoice_number,gross_amount")
    .eq("sale_id", sale)
    .eq("id", payment.invoice_id)
    .maybeSingle();
  if (!invoice?.wfirma_id) return "pending";
  const { data: lock } = await db
    .from("customer_payments")
    .update({ sync_status: "sending" })
    .eq("id", payment.id)
    .eq("sale_id", sale)
    .eq("sync_status", "pending")
    .select("id")
    .maybeSingle();
  if (!lock) return "unavailable";
  try {
    const { data: others, error } = await db
      .from("customer_payments")
      .select("id,amount,paid_at,note,sync_status")
      .eq("sale_id", sale)
      .eq("invoice_id", payment.invoice_id)
      .neq("id", payment.id);
    if (error || !others || others.some((p) => p.sync_status === "review"))
      throw Error("Sprawdź saldo");
    const providerPayment = await registerWPayment({
      company: process.env.WFIRMA_COMPANY_ID!,
      token: process.env.WFIRMA_ACCESS_TOKEN!,
      providerId: invoice.wfirma_id,
      number: invoice.invoice_number,
      gross: cents(invoice.gross_amount)!,
      previous: totalPaid(others.filter((p) => p.sync_status === "synced")),
      amount: cents(payment.amount)!,
      day: payment.paid_at,
      method: payment.payment_method,
    });
    const saved = await db
      .from("customer_payments")
      .update({ sync_status: "synced", wfirma_payment_id: providerPayment })
      .eq("id", payment.id)
      .eq("sync_status", "sending")
      .select("id")
      .single();
    if (saved.error) throw saved.error;
    return "synced";
  } catch {
    await db
      .from("customer_payments")
      .update({ sync_status: "review" })
      .eq("id", payment.id)
      .eq("sync_status", "sending");
    return "review";
  }
}
