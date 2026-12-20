import "server-only";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { fail, json, uuid, type Scope } from "./server";
import { invoiceDefaults } from "./prefill";
import {
  type Book,
  type InvoiceDraft,
  type Invoice,
  allowed,
  sampleInvoiceNumber,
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
async function pdf(
  draft: InvoiceDraft,
  references: Invoice[],
  receipts: Book["payments"],
  trialNumber?: string,
  copyAction?: "download" | "resend",
) {
  const { renderInvoicePreview, markInvoiceDuplicate } = await import("./pdf");
  const bytes = await renderInvoicePreview(draft, {
    invoices: references,
    payments: receipts,
    trial: true,
    trialNumber,
    correctionNumber: references.find((i) => i.id === draft.sourceId)
      ?.invoice_number,
  });
  const file = copyAction ? await markInvoiceDuplicate(bytes) : bytes;
  if (copyAction === "resend") return json({ ok: true, trial: true });
  return new Response(new Uint8Array(file), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/pdf",
      "Content-Disposition": copyAction
        ? 'attachment; filename="TEST-DUPLIKAT.pdf"'
        : 'inline; filename="TEST.pdf"',
    },
  });
}

function sampleInvoice(): Invoice {
  return {
    id: "sample",
    invoice_type: "final",
    invoice_number: sampleInvoiceNumber,
    issued_at: "2026-12-01",
    gross_amount: 25000,
    hasCopy: true,
    sent: true,
  };
}

function trialCopy(
  state: State,
  action: "download" | "resend",
  number: string,
) {
  const sample = sampleInvoice();
  if (number === sample.invoice_number) {
    const { defaults } = invoiceDefaults(
      {
        contract_number: "TEST/128",
        customer_full_name: "Klient Testowy",
        customer_data: {
          contract_address: "ul. Przykładowa 1, 25-001 Kielce",
          installation_same_as_contract: true,
          contract_storage_gross: sample.gross_amount,
        },
        offer_snapshot: {
          vatRate: 8,
          result: { energyStorage: "TEST 10 kWh" },
        },
      },
      sample.issued_at,
    );
    return pdf({ ...defaults, kind: "final" }, [], [], number, action);
  }
  const invoice = state.invoices.find((i) => i.invoice_number === number);
  const copy = invoice && state.copies[invoice.id];
  if (!copy) return fail("Nie znaleziono takiej faktury testowej.", 409);
  return pdf(copy.draft, copy.references, copy.receipts, number, action);
}

export async function trial(
  s: Scope,
  mode: "read" | "payment" | "document" | "download" | "resend",
  input: unknown = null,
) {
  const role = s.profile.accounting;
  const action = mode === "download" || mode === "resend" ? mode : "manage";
  if (
    !s.trial ||
    s.eligible ||
    role === "none" ||
    (mode !== "read" && !allowed(role, action))
  )
    return fail("Brak dostępu do testu.", 403);
  if (mode === "read" && role === "resend")
    return json({ role, deliveryEnabled: false, trial: true });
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
  if (mode === "download" || mode === "resend") {
    if (typeof input !== "string") return fail("Podaj numer faktury.");
    return trialCopy(state, mode, input);
  }
  if (role === "limited" && mode === "read") {
    const invoices = state.invoices.map(
      ({ id, invoice_number, invoice_type, issued_at, gross_amount }) => ({
        id,
        invoice_number,
        invoice_type,
        issued_at,
        gross_amount,
        hasCopy: Boolean(state.copies[id]),
        sent: true,
      }),
    );
    if (!invoices.length) invoices.push(sampleInvoice());
    return json({ role, invoices, deliveryEnabled: false, trial: true });
  }
  if (role !== "full") return fail("Brak pełnego dostępu do testu.", 403);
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
