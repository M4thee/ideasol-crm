import "server-only";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { fail, json, uuid, type Scope } from "./server";
import { invoiceDefaults } from "./prefill";
import {
  type Book,
  type InvoiceDraft,
  type Invoice,
  readDraft,
  draftIssues,
  totals,
  cents,
  decimal,
  series,
  lineAllocation,
  finalSettlement,
  paymentStatus,
  validDay,
} from "./model";

type State = Pick<Book, "invoices" | "payments" | "drafts"> & {
  copies: Record<
    string,
    { draft: InvoiceDraft; receipts: Book["payments"]; references: Invoice[] }
  >;
};
const fresh = (): State => ({
  payments: [],
  invoices: [],
  drafts: [],
  copies: {},
});
const stale = () =>
  fail("Dane testowe zmieniły się. Odśwież widok przed kolejną próbą.", 409);
export async function trial(
  s: Scope,
  mode: "read" | "payment" | "document",
  input: unknown = null,
) {
  if (!s.trial || s.eligible || s.profile.accounting !== "full")
    return fail("Brak dostępu do testu.", 403);
  const user = s.profile.id,
    sale = s.sale.id;
  const { data, error } = await db
    .from("accounting_trials")
    .select("revision,state")
    .eq("user_id", user)
    .eq("sale_id", sale)
    .maybeSingle();
  if (error) throw error;
  const revision: number = data?.revision ?? 0;
  const state: State = data?.state ?? fresh();
  const { defaults, installationAddress } = invoiceDefaults(s.sale, s.today);
  const contractValue = cents(s.sale.contract_value);
  const sum = totals(defaults.lines);
  let trialNote = "";
  if (
    sum &&
    contractValue &&
    sum.gross !== contractValue &&
    Math.abs(sum.gross - contractValue) <= 50
  ) {
    const biggest = defaults.lines.reduce((a, b) =>
      Number(cents(a.gross)) >= Number(cents(b.gross)) ? a : b,
    );
    const difference = contractValue - sum.gross;
    biggest.gross = decimal(cents(biggest.gross)! + difference);
    trialNote =
      "W teście wyrównano ostatnie grosze do wartości umowy. Zmiana największej pozycji wynosi " +
      (difference > 0 ? "+" : "") +
      decimal(difference) +
      " zł.";
  }
  defaults.dueDate = defaults.dueDate >= s.today ? defaults.dueDate : "";
  const book: Book = {
    trialRevision: revision,
    trialNote,
    role: "full",
    eligible: true,
    deliveryEnabled: false,
    syncEnabled: false,
    today: s.today,
    contractValue,
    defaults,
    installationAddress,
    recipient: "",
    buyerLabel: "",
    payments: state.payments,
    drafts: state.drafts,
    invoices: state.invoices,
  };
  if (mode === "read") return json(book);
  if (!input || typeof input !== "object") return fail("Brak danych testu.");
  const b = input as Record<string, unknown>;
  if (b.trialRevision !== revision) return stale();
  async function store(next: State) {
    const values = {
      revision: revision + 1,
      state: next,
      updated_at: new Date().toISOString(),
    };
    const table = db.from("accounting_trials");
    const op = revision
      ? table
          .update(values)
          .eq("user_id", user)
          .eq("sale_id", sale)
          .eq("revision", revision)
      : table.insert({ ...values, user_id: user, sale_id: sale });
    const saved = await op.select("revision").maybeSingle();
    if (saved.error?.code === "23505" || (!saved.error && !saved.data))
      return stale();
    if (saved.error) throw saved.error;
    return json({ ok: true, trial: true });
  }
  if (mode === "document" && b.action === "reset") return store(fresh());
  if (mode === "payment") {
    if (b.action || !uuid(b.requestId) || state.payments.length >= 100)
      return fail("Sprawdź dane wpłaty testowej.");
    const i = state.invoices.find((i) => i.id === b.invoiceId);
    if (b.invoiceId != null && !i) return fail("Brak takiej faktury testowej.");
    const existing = state.payments.find((p) => p.id === b.paymentId);
    if (
      b.paymentId != null &&
      (!existing ||
        !i ||
        existing.invoice_id ||
        state.drafts.some((r) => r.payload.paymentId === existing.id))
    )
      return fail("Wybierz wolną wpłatę.");
    const amount = cents(existing?.amount ?? b.amount);
    const date = existing?.paid_at ?? b.paidAt;
    if (
      !amount ||
      amount <= 0 ||
      typeof date !== "string" ||
      !validDay(date) ||
      date > s.today ||
      (i && amount > paymentStatus(i, state.payments).due)
    )
      return fail("Sprawdź kwotę lub datę zapłaty.");
    if (existing) existing.invoice_id = i!.id;
    else {
      if (state.payments.some((p) => p.id === b.requestId)) return stale();
      if (
        i &&
        state.payments.some(
          (p) =>
            !p.invoice_id && p.paid_at === date && cents(p.amount) === amount,
        )
      )
        return fail("Taka wpłata jest w rejestrze. Wybierz ją z listy.");
      const method = String(b.method ?? "transfer");
      if (!["cash", "payment_card", "transfer"].includes(method))
        return fail("Wybierz metodę zapłaty.");
      state.payments.unshift({
        id: b.requestId,
        amount: amount / 100,
        paid_at: date,
        invoice_id: i?.id ?? null,
        payment_method: method,
        note: String(b.note ?? "").slice(0, 500),
      });
    }
    return store(state);
  }
  async function pdf(
    draft: InvoiceDraft,
    references: Invoice[],
    receipts: Book["payments"],
    trialNumber?: string,
  ) {
    const { renderInvoicePreview } = await import("./pdf");
    const bytes = await renderInvoicePreview(draft, {
      invoices: references,
      payments: receipts,
      bank: "TEST • brak płatności",
      trial: true,
      trialNumber,
      correctionNumber: references.find((i) => i.id === draft.sourceId)
        ?.invoice_number,
    });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="TEST.pdf"',
      },
    });
  }
  if (b.action === "trialPdf") {
    const i = state.invoices.find((i) => i.id === b.invoiceId);
    const saved = i && state.copies[i.id];
    if (!i || !saved) return fail("Brak faktury testowej.");
    return pdf(saved.draft, saved.references, saved.receipts, i.invoice_number);
  }
  const row = state.drafts.find((r) => r.id === b.id);
  if (b.id != null && (!row || row.revision !== b.revision)) return stale();
  if (b.action === "delete" && row) {
    state.drafts = state.drafts.filter((r) => r.id !== row.id);
    return store(state);
  }
  const draft = readDraft(b.draft);
  if (!draft) return fail("Sprawdź formularz.");
  const errors = draftIssues(draft, book, row?.id);
  if (errors.length) return fail(errors.join(" "));
  if (b.action === "preview") return pdf(draft, state.invoices, state.payments);
  if (b.action === "save") {
    if (!row && state.drafts.length >= 30)
      return fail("Zacznij nowy test lub usuń zbędne szkice.");
    state.drafts = state.drafts.filter((r) => r.id !== row?.id);
    state.drafts.unshift({
      id: row?.id ?? crypto.randomUUID(),
      revision: (row?.revision ?? 0) + 1,
      payload: draft,
      updated_at: new Date().toISOString(),
    });
    return store(state);
  }
  if (b.action !== "simulate" || state.invoices.length >= 30)
    return fail("W teście możesz jedynie symulować wystawienie faktury.");
  const id = crypto.randomUUID();
  const num =
    1 + state.invoices.filter((i) => i.invoice_type === draft.kind).length;
  const number = [
    "TEST",
    series[draft.kind],
    num,
    draft.issueDate.slice(5, 7),
    draft.issueDate.slice(0, 4),
  ].join("/");
  const tax = totals(
    draft.kind === "advance"
      ? lineAllocation(draft.lines, cents(draft.amount)!)
      : draft.lines,
  )!;
  const result =
    draft.kind === "final"
      ? finalSettlement(tax, state.invoices, state.payments, draft.issueDate)
      : null;
  if (result && "error" in result) return fail(result.error!);
  const gross = result?.remaining ?? tax.gross;
  if (draft.kind === "advance" && draft.paymentId) {
    const receipt = state.payments.find((p) => p.id === draft.paymentId)!;
    receipt.invoice_id = id;
  }
  if (result) {
    for (const p of state.payments)
      if (!p.invoice_id && p.paid_at <= draft.issueDate) {
        if (
          state.drafts.some(
            (r) => r.id !== row?.id && r.payload.paymentId === p.id,
          )
        )
          return fail("Najpierw rozlicz szkic powiązany z wpłatą.");
        p.invoice_id = id;
      }
  }
  state.copies[id] = {
    draft,
    references: [...state.invoices],
    receipts: state.payments.map((p) => ({ ...p })),
  };
  state.invoices.unshift({
    id,
    invoice_type: draft.kind,
    invoice_number: number,
    issued_at: draft.issueDate,
    gross_amount: gross / 100,
    hasCopy: false,
    sent: false,
    vat_breakdown: result?.rows ?? tax.rows,
    correction_of_invoice_id: draft.sourceId || null,
  });
  state.drafts = state.drafts.filter((r) => r.id !== row?.id);
  return store(state);
}
