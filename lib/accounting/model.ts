import { isInvoiceBank, type InvoiceBank } from "./banks";

export const sampleInvoiceNumber = "TEST/FV/001/12/2026";

export const roles = {
  none: "Brak dostępu",
  full: "Pełny",
  limited: "Ograniczony",
  resend: "Częściowy",
} as const;
export type Access = keyof typeof roles;
export function accountingAccess(value: unknown): Access {
  return value === "full" || value === "limited" || value === "resend"
    ? value
    : "none";
}
export type CopyAction = "preview" | "send" | "resend" | "download";
export type Action = "manage" | "list" | CopyAction;
export function canViewBook(role: Access): role is Book["role"] {
  return role === "full" || role === "limited";
}
export function allowed(role: Access, action: Action) {
  if (role === "full") return true;
  return (
    (role === "limited" || role === "resend") &&
    (action === "list" || action === "preview" || action === "resend")
  );
}
export const invoiceTypes = {
  advance: "Zaliczkowa",
  final: "Faktura (FV)",
  correction: "Korekta",
} as const;
export type Kind = keyof typeof invoiceTypes;
export const series = { advance: "ZAL", final: "FV", correction: "KOR" };
export const rates = ["23", "8", "5", "0"] as const;
export type Line = {
  name: string;
  quantity: string;
  unit: string;
  // Present only when the user chose net as the basis for recalculation.
  net?: string;
  gross: string;
  vat: string;
};
export type InvoiceDraft = {
  kind: Kind;
  mode: "paid" | "due";
  paymentId: string;
  sourceId: string;
  contract: string;
  buyer: string;
  secondBuyer: string;
  address: string;
  nip: string;
  splitPayment?: boolean;
  issueDate: string;
  saleDate: string;
  dueDate: string;
  method: string;
  bankId: InvoiceBank;
  amount: string;
  reason: string;
  notes: string;
  lines: Line[];
};
export type DraftRow = {
  id: string;
  payload: InvoiceDraft;
  revision: number;
  updated_at: string;
};
export type Payment = {
  id: string;
  amount: number;
  paid_at: string;
  note: string | null;
  invoice_id?: string | null;
  payment_method?: string;
  sync_status?: "pending" | "synced" | "sending" | "review" | null;
};
export function receiptMethod(p: Payment, fallback: string) {
  switch (p.payment_method) {
    case "transfer":
      return "przelew";
    case "cash":
      return "gotówka";
    case "payment_card":
      return "karta płatnicza";
    default:
      return fallback;
  }
}
export function paymentStatus(i: Invoice, payments: Payment[]) {
  const matches = payments
    .filter((p) => p.invoice_id === i.id)
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at));
  const paid = totalPaid(matches),
    due = (cents(i.gross_amount) ?? 0) - paid;
  return {
    paid,
    due,
    last: matches.at(-1)?.paid_at,
    label:
      due < 0
        ? "Do zwrotu"
        : due === 0
          ? "Zapłacona"
          : paid > 0
            ? "Częściowo opłacona"
            : "Nieopłacona",
  };
}
export type TaxRow = { rate: string; net: number; vat: number; gross: number };
export type Invoice = {
  id: string;
  invoice_type: Kind;
  invoice_number: string;
  issued_at: string;
  gross_amount: number;
  hasCopy: boolean;
  sent: boolean;
  ksef_number?: string | null;
  correction_of_invoice_id?: string | null;
  vat_breakdown?: TaxRow[] | null;
};
export type Book = {
  trialRevision?: number;
  trialNote?: string;
  role: "full" | "limited";
  syncEnabled: boolean;
  eligible: boolean;
  today: string;
  contractValue: number | null;
  vatAccounts: Record<InvoiceBank, string>;
  payments: Payment[];
  drafts: DraftRow[];
  defaults: InvoiceDraft;
  installationAddress: string;
  invoices: Invoice[];
  deliveryEnabled: boolean;
  recipient: string;
  buyerLabel: string;
};
// Only expose the fields needed to identify and resend a duplicate.
export function duplicateList(invoices: Invoice[]) {
  return invoices
    .filter((invoice) => invoice.hasCopy)
    .map(({ invoice_number, invoice_type, issued_at, sent }) => ({
      invoice_number,
      invoice_type,
      issued_at,
      sent,
    }));
}
export type AccountingData =
  | Book
  | {
      role: "resend";
      invoices: ReturnType<typeof duplicateList>;
      deliveryEnabled: boolean;
      trial?: true;
    };
export const startDate = "2027-01-01";
export function warsawDay(date = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function validDay(d: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  );
}
export function eligibleSale(created: string, contract: string, today: string) {
  if (!created || !Number.isFinite(Date.parse(created)) || !validDay(contract))
    return false;
  const entered = warsawDay(new Date(created));
  return (
    entered >= startDate &&
    entered <= today &&
    contract >= startDate &&
    contract <= today
  );
}
export function cents(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const valueText = String(value).trim();
  if (
    /\s/.test(valueText) &&
    !/^-?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?$/.test(valueText)
  )
    return null;
  const raw = valueText.replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d{1,8}(?:\.\d{1,2})?$/.test(raw)) return null;
  const n = Math.round(Number(raw) * 100);
  return Math.abs(n) <= 1_000_000_000 ? n : null;
}
export const decimal = (n: number) => (n / 100).toFixed(2).replace(".", ",");
export const money = (n: number) =>
  (n / 100).toLocaleString("pl-PL", { style: "currency", currency: "PLN" });
export const emptyLine = (vat = ""): Line => ({
  name: "",
  quantity: "1",
  unit: "szt.",
  gross: "",
  vat,
});
export const totalPaid = (payments: Payment[]) =>
  payments.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0);
export function billedAdvances(invoices: Invoice[]) {
  return advanceDocuments(invoices).reduce(
    (sum, inv) => sum + Math.round(Number(inv.gross_amount) * 100),
    0,
  );
}
export function vatFromGross(gross: number, rate: string) {
  return (
    Math.sign(gross) *
    Math.round((Math.abs(gross) * Number(rate)) / (100 + Number(rate)))
  );
}

export function lineNet(line: Line) {
  if (line.net !== undefined) return line.net;
  const gross = cents(line.gross);
  if (gross === null || !rates.some((r) => r === line.vat)) return "";
  return decimal(gross - vatFromGross(gross, line.vat));
}

// Keep the last edited side verbatim (including an unfinished decimal).
export function updateLine(line: Line, patch: Partial<Line>): Line {
  const next = { ...line, ...patch };
  if (patch.gross !== undefined) delete next.net;
  if (next.net !== undefined) {
    const n = cents(next.net);
    next.gross =
      n === null || !rates.some((r) => r === next.vat)
        ? ""
        : decimal(
            n +
              Math.sign(n) * Math.round((Math.abs(n) * Number(next.vat)) / 100),
          );
  }
  return next;
}

export function sumTaxRows(rows: TaxRow[]) {
  const net = rows.reduce((sum, r) => sum + r.net, 0);
  const vat = rows.reduce((sum, r) => sum + r.vat, 0);
  return { net, vat, gross: net + vat };
}

// Line amounts are totals for all units. Compute VAT once for each rate.
export function totals(lines: Line[]) {
  const groups = new Map<string, number>();
  for (const line of lines) {
    const gross = cents(line.gross);
    if (gross === null || !rates.some((r) => r === line.vat)) return null;
    groups.set(line.vat, (groups.get(line.vat) ?? 0) + gross);
  }
  const rows = Array.from(groups, ([rate, gross]) => {
    const vat = vatFromGross(gross, rate);
    return { rate, gross, net: gross - vat, vat };
  });
  return { rows, gross: rows.reduce((sum, r) => sum + r.gross, 0) };
}
export function invalidLineFields(l: Line, kind: Kind) {
  const value = cents(l.gross);
  return {
    name: !l.name.trim(),
    unit: !l.unit.trim(),
    quantity: !/^\d{1,5}$/.test(l.quantity) || Number(l.quantity) === 0,
    amount: value === null || (kind !== "correction" && value <= 0),
    vat: !rates.some((rate) => rate === l.vat),
  };
}

export function invalidDraftFields(d: InvoiceDraft, book: Book) {
  const needsDueDate = d.kind === "advance" && d.mode === "due";
  return {
    contract: !d.contract.trim(),
    buyer: !d.buyer.trim(),
    address: !d.address.trim(),
    method: !d.method.trim(),
    nip:
      !!(d.nip || d.splitPayment) &&
      !/^\d{10}$/.test(d.nip.replace(/[ -]/g, "")),
    saleDate: !validDay(d.saleDate),
    issueDate:
      !validDay(d.issueDate) ||
      d.issueDate <
        (book.trialRevision !== undefined ? "2026-01-01" : startDate),
    dueDate:
      (needsDueDate || (d.kind !== "advance" && !!d.dueDate)) &&
      (!validDay(d.dueDate) || d.dueDate < d.issueDate),
    amount: d.kind === "advance" && Number(cents(d.amount)) <= 0,
    paymentId:
      d.kind === "advance" &&
      d.mode === "paid" &&
      !book.payments.some((p) => p.id === d.paymentId && !p.invoice_id),
    reason: d.kind === "correction" && !d.reason.trim(),
    sourceId:
      d.kind === "correction" &&
      !book.invoices.some(
        (i) => i.id === d.sourceId && i.invoice_type !== "correction",
      ),
    bankId: !isInvoiceBank(d.bankId),
  };
}

export function draftIssues(d: InvoiceDraft, book: Book, editingId = "") {
  const errors: string[] = [];
  const invalid = invalidDraftFields(d, book);
  if (invalid.bankId) errors.push("Wybierz rachunek bankowy.");
  if (invalid.contract || invalid.buyer || invalid.address)
    errors.push("Uzupełnij numer umowy, nabywcę i adres.");
  if (invalid.nip) errors.push("Sprawdź NIP nabywcy.");
  if (invalid.method || invalid.issueDate)
    errors.push("Uzupełnij datę wystawienia i formę płatności.");
  if (invalid.saleDate) errors.push("Uzupełnij datę sprzedaży.");
  if (
    !d.lines.length ||
    d.lines.some((l) => {
      const bad = invalidLineFields(l, d.kind);
      return bad.name || bad.unit || bad.quantity || bad.amount;
    })
  )
    errors.push("Uzupełnij nazwy, ilości, jednostki i kwoty pozycji.");
  const sums = totals(d.lines);
  if (!sums) errors.push("Sprawdź stawki VAT i kwoty pozycji.");
  if (d.kind === "advance") {
    const amount = cents(d.amount);
    if (invalid.amount) errors.push("Podaj dodatnią kwotę zaliczki.");
    if (d.mode === "paid") {
      const p = book.payments.find((p) => p.id === d.paymentId);
      if (!p) errors.push("Wskaż zaksięgowaną wpłatę.");
      else if (cents(p.amount) !== amount || !validDay(p.paid_at))
        errors.push("Sprawdź kwotę zaliczki i datę zaksięgowanej wpłaty.");
      if (p && p.paid_at > d.issueDate)
        errors.push("Wpłata nastąpiła po dacie wystawienia faktury.");
      if (p?.invoice_id) errors.push("Ta wpłata ma już wystawioną fakturę.");
      if (
        p &&
        book.drafts.some(
          (r) => r.id !== editingId && r.payload.paymentId === p.id,
        )
      )
        errors.push("Ta wpłata ma już szkic faktury.");
    } else if (invalid.dueDate)
      errors.push("Wybierz termin płatności od dnia wystawienia.");
    const other = book.drafts
      .filter((r) => r.id !== editingId && r.payload.kind === "advance")
      .reduce((n, r) => n + (cents(r.payload.amount) ?? 0), 0);
    if (
      book.contractValue !== null &&
      (amount ?? 0) + other + billedAdvances(book.invoices) > book.contractValue
    )
      errors.push(
        "Zaliczki, w tym pozostałe szkice, przekraczają wartość umowy.",
      );
  }
  if (d.kind === "correction") {
    if (invalid.reason || invalid.sourceId)
      errors.push("Wybierz fakturę tej sprzedaży i wpisz przyczynę korekty.");
  } else {
    if (
      sums &&
      (book.contractValue === null || sums.gross !== book.contractValue)
    )
      errors.push("Suma pozycji musi być zgodna z wartością umowy.");
    if (book.invoices.some((i) => i.invoice_type === "final"))
      errors.push("Dla tej sprzedaży wystawiono już fakturę FV.");
  }
  if (d.kind !== "advance" && invalid.dueDate)
    errors.push("Sprawdź termin płatności.");
  if (d.kind === "final" && sums) {
    const result = finalSettlement(
      sums,
      book.invoices,
      book.payments,
      d.issueDate,
    );
    if ("error" in result) errors.push(result.error);
  }
  if (
    d.kind === "final" &&
    book.drafts.some((r) => r.id !== editingId && r.payload.kind === "final")
  )
    errors.push("Otwórz istniejący szkic faktury FV.");
  return errors;
}
// Accept only explicitly supported draft fields. Numbers and issued statuses never come from the browser.
export function readDraft(input: unknown): InvoiceDraft | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const fields = [
    "paymentId",
    "sourceId",
    "contract",
    "buyer",
    "secondBuyer",
    "address",
    "nip",
    "issueDate",
    "saleDate",
    "dueDate",
    "method",
    "amount",
    "reason",
    "notes",
  ] as const;
  if (
    (row.kind !== "advance" &&
      row.kind !== "final" &&
      row.kind !== "correction") ||
    (row.mode !== "paid" && row.mode !== "due") ||
    !isInvoiceBank(row.bankId) ||
    (row.splitPayment !== undefined && typeof row.splitPayment !== "boolean") ||
    !Array.isArray(row.lines) ||
    row.lines.length > 50 ||
    fields.some(
      (k) => typeof row[k] !== "string" || (row[k] as string).length > 600,
    )
  )
    return null;
  const lines: Line[] = [];
  for (const l of row.lines) {
    if (
      !l ||
      ["name", "quantity", "unit", "gross", "vat"].some(
        (k) => typeof l[k] !== "string" || l[k].length > 500,
      )
    )
      return null;
    if (
      l.net !== undefined &&
      (typeof l.net !== "string" || l.net.length > 500)
    )
      return null;
    const line: Line = {
      name: l.name.trim(),
      quantity: l.quantity,
      unit: l.unit.trim(),
      gross: l.gross,
      vat: l.vat,
    };
    if (l.net !== undefined) {
      const calculated = updateLine(line, { net: l.net });
      if (cents(calculated.gross) !== cents(line.gross)) return null;
      lines.push(calculated);
    } else lines.push(line);
  }
  const d = Object.fromEntries(
    fields.map((k) => [k, (row[k] as string).trim()]),
  ) as Pick<InvoiceDraft, (typeof fields)[number]>;
  if (row.kind !== "advance" || row.mode !== "paid") d.paymentId = "";
  if (row.kind !== "advance") d.amount = "";
  if (row.kind !== "correction") {
    d.sourceId = "";
    d.reason = "";
  }
  if (row.kind === "advance" && row.mode === "paid") d.dueDate = "";
  return {
    ...d,
    kind: row.kind,
    mode: row.mode,
    bankId: row.bankId,
    splitPayment: row.splitPayment === true,
    lines,
  };
}

export function defaultNotes(contract: string, address: string) {
  return (
    "Dotyczy umowy " +
    (contract.trim() || "[numer umowy]") +
    ". Adres montażu: " +
    (address.trim().replace(/\.+$/, "") || "[adres montażu]") +
    "."
  );
}
export function lineAllocation(lines: Line[], amount: number) {
  const total = totals(lines);
  if (!total || !total.gross || total.gross === amount) return lines;
  let input = 0,
    allocated = 0;
  return lines.map((l) => {
    input += cents(l.gross) ?? 0;
    const through = Math.round((input / total.gross) * amount);
    const gross = decimal(through - allocated);
    allocated = through;
    return updateLine(l, { gross });
  });
}

// Issued advances and their signed corrections only. Payments and drafts are separate ledgers.
function advanceDocuments(invoices: Invoice[]) {
  const ids = new Set(
    invoices.filter((i) => i.invoice_type === "advance").map((i) => i.id),
  );
  return invoices
    .filter(
      (i) =>
        ids.has(i.id) ||
        (i.invoice_type === "correction" &&
          ids.has(i.correction_of_invoice_id ?? "")),
    )
    .sort(
      (a, b) =>
        a.issued_at.localeCompare(b.issued_at) ||
        a.invoice_number.localeCompare(b.invoice_number),
    );
}
export function finalSettlement(
  full: { rows: TaxRow[]; gross: number },
  invoices: Invoice[],
  payments: Payment[],
  issueDate: string,
) {
  const rows = full.rows.map((r) => ({ ...r }));
  const documents = advanceDocuments(invoices);
  const references: {
    number: string;
    ksef: string;
    date: string;
    gross: number;
    vat: number;
  }[] = [];

  const seen = new Set<string>();
  const available = payments.filter((p) => p.paid_at <= issueDate);
  const paid = totalPaid(available);
  let gross = 0,
    vat = 0;
  for (const i of documents) {
    if (seen.has(i.id) || !i.invoice_number.trim())
      return { error: "Sprawdź numery faktur zaliczkowych." } as const;
    seen.add(i.id);
    if (i.issued_at > issueDate)
      return {
        error: "Data wystawienia jest wcześniejsza od rozliczanych dokumentów.",
      } as const;
    const source = i.vat_breakdown;
    const value = cents(i.gross_amount);
    const invalid = {
      error: "Sprawdź rozbicie VAT na dokumencie " + i.invoice_number + ".",
    } as const;
    if (
      !Array.isArray(source) ||
      !source.length ||
      value === null ||
      source.some(
        (t) =>
          !t ||
          ![t.net, t.vat, t.gross].every(Number.isSafeInteger) ||
          t.net + t.vat !== t.gross ||
          !rates.some((r) => r === t.rate),
      )
    )
      return invalid;
    if (source.reduce((n, t) => n + t.gross, 0) !== value) return invalid;
    if (i.invoice_type === "advance") {
      if (value <= 0 || source.some((t) => t.net < 0 || t.vat < 0))
        return invalid;
      const adjustments = documents
        .filter((c) => c.correction_of_invoice_id === i.id)
        .reduce((n, c) => n + (cents(c.gross_amount) ?? 0), 0);
      if (
        value + adjustments < 0 ||
        paymentStatus(i, available).due + adjustments > 0
      )
        return {
          error:
            "Sprawdź wpłaty przypisane do faktury " +
            i.invoice_number +
            " przed rozliczeniem.",
        } as const;
    }
    let tax = 0;
    for (const t of source) {
      const row = rows.find((r) => r.rate === t.rate);
      if (!row)
        return {
          error:
            "Brak stawki VAT " +
            t.rate +
            "% z dokumentu " +
            i.invoice_number +
            " w pozycjach umowy.",
        } as const;
      row.gross -= t.gross;
      row.net -= t.net;
      row.vat -= t.vat;
      tax += t.vat;
    }
    references.push({
      number: i.invoice_number,
      ksef: i.ksef_number || "",
      date: i.issued_at,
      gross: value,
      vat: tax,
    });
    gross += value;
    vat += tax;
  }
  if (
    gross < 0 ||
    gross > full.gross ||
    rows.some(
      (r, index) =>
        r.gross < 0 ||
        r.gross > full.rows[index].gross ||
        r.net < 0 ||
        r.vat < 0 ||
        r.net > full.rows[index].net ||
        r.vat > full.rows[index].vat,
    )
  )
    return {
      error:
        "Kwoty zaliczek lub ich korekt nie zgadzają się z wartością sprzedaży według stawek VAT.",
    } as const;
  if (paid < gross)
    return {
      error: "Suma wpłat jest mniejsza od rozliczanych zaliczek.",
    } as const;
  return {
    rows,
    references,
    gross,
    vat,
    remaining: full.gross - gross,
    paid,
    due: full.gross - paid,
  };
}
