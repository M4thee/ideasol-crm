import "server-only";
import {
  canAccessSaleForAccounting,
  requireSaleAccountingRequest,
} from "@/lib/auth/requireSaleAccountingRequest";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  allowed,
  cents,
  eligibleSale,
  warsawDay,
  type Action,
  type Book,
  type Invoice,
  type DraftRow,
} from "./model";
import { syncEnabled } from "./sync";
import { invoiceDefaults } from "./prefill";

const trialSaleId = "7176630c-26d9-4b18-a708-88b9cf673a49";
export type Context = { params: Promise<{ id: string }> };
export const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
export const fail = (error: string, status = 400) =>
  json({ ok: false, error }, status);
export const unavailable = () =>
  fail("Nie udało się połączyć z modułem księgowości. Spróbuj ponownie.", 503);
export async function authorize(
  request: Request,
  saleId: string,
  action: Action | "open",
) {
  const profile = await requireSaleAccountingRequest(request);
  if (
    !profile ||
    profile.accounting === "none" ||
    (action !== "open" && !allowed(profile.accounting, action))
  )
    return null;
  if (!uuid(saleId)) return null;
  const { data: sale, error } = await db
    .from("sales")
    .select(
      "id,sale_public_id,seller_id,is_incognito,created_at,customer_data,contract_value,contract_number,customer_full_name,customer_email,contract_street,contract_building_number,contract_postal_code,contract_city,installation_same_as_contract,installation_street,installation_building_number,installation_postal_code,installation_city,deposit_amount,payment_method,offer_snapshot",
    )
    .eq("id", saleId)
    .maybeSingle();
  if (error) throw error;
  if (
    !sale ||
    !(await canAccessSaleForAccounting({
      userId: profile.id,
      role: profile.role,
      sellerId: sale.seller_id,
      isIncognito: sale.is_incognito,
      canAccessIncognito: profile.canAccessIncognito,
    }))
  )
    return null;
  const today = warsawDay();
  const trial = sale.id === trialSaleId;
  if (
    trial &&
    (profile.accounting !== "full" ||
      sale.sale_public_id !== "SID000128" ||
      String(sale.customer_data?.full_name || sale.customer_full_name)
        .trim()
        .toLowerCase() !== "klient testowy")
  )
    return null;
  const eligible =
    !trial &&
    eligibleSale(
      sale.created_at,
      String(sale.customer_data?.contract_date ?? ""),
      today,
    );
  return { profile, sale, today, eligible, trial };
}
export type Scope = NonNullable<Awaited<ReturnType<typeof authorize>>>;
export async function invoiceList(s: Scope): Promise<Invoice[]> {
  if (!s.eligible) return [];
  const { data, error } = await db
    .from("sale_invoices")
    .select(
      "id,invoice_type,invoice_number,issued_at,gross_amount,ksef_number,vat_breakdown,correction_of_invoice_id,accounting_invoice_copies(sent_at)",
    )
    .eq("sale_id", s.sale.id)
    .eq("status", "issued_local")
    .order("issued_at", { ascending: false });
  if (error) throw error;
  return (data || []).map(({ accounting_invoice_copies: stored, ...item }) => {
    const copy = Array.isArray(stored) ? stored[0] : stored;
    const { id, invoice_type, invoice_number, issued_at, gross_amount } = item;
    const fields =
      s.profile.accounting === "full"
        ? item
        : { id, invoice_type, invoice_number, issued_at, gross_amount };
    return { ...fields, hasCopy: Boolean(copy), sent: Boolean(copy?.sent_at) };
  });
}
export function deliveryEnabled() {
  return (
    process.env.ACCOUNTING_EMAIL_ENABLED === "true" &&
    process.env.VERCEL_ENV === "production"
  );
}
export async function loadBook(s: Scope): Promise<Book> {
  if (s.profile.accounting !== "full") throw new Error("Brak dostępu");
  if (s.trial) throw Error("Sprzedaż testowa");
  const [payments, drafts, invoices] = await Promise.all([
    db
      .from("customer_payments")
      .select("id,amount,paid_at,note,invoice_id,payment_method,sync_status")
      .eq("sale_id", s.sale.id)
      .order("paid_at", { ascending: false })
      .order("created_at", { ascending: false }),
    s.eligible
      ? db
          .from("accounting_drafts")
          .select("id,payload,revision,updated_at")
          .eq("sale_id", s.sale.id)
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    invoiceList(s),
  ]);
  if (payments.error || drafts.error) throw new Error("Brak danych księgowych");
  const c = s.sale.customer_data || {};
  const { defaults, installationAddress } = invoiceDefaults(s.sale, s.today);
  return {
    role: "full",
    syncEnabled: s.eligible && syncEnabled(),
    eligible: s.eligible,
    today: s.today,
    contractValue: cents(
      s.sale.contract_value ??
        c.contract_total_gross_after_discount ??
        c.contract_total_gross,
    ),
    payments: payments.data || [],
    drafts: (drafts.data || []) as DraftRow[],
    invoices,
    defaults,
    installationAddress,
    deliveryEnabled: deliveryEnabled(),
    recipient: String(c.email || s.sale.customer_email || ""),
    buyerLabel: String(
      c.full_name || c.name || s.sale.customer_full_name || "",
    ),
  };
}
