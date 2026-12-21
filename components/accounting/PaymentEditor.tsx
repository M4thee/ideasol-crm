"use client";
import { useState } from "react";
import {
  type Book,
  type Invoice,
  paymentStatus,
  money,
  cents,
  decimal,
} from "@/lib/accounting/model";
import {
  input,
  label,
  primary,
  secondary,
  heading,
  fmtDay,
  message,
  request,
} from "./ui";

export default function PaymentEditor({
  sale,
  book,
  invoice,
  cancel,
  done,
}: {
  sale: string;
  book: Book;
  invoice: Invoice | null;
  cancel: () => void;
  done: (notice: string) => void;
}) {
  const due = invoice ? paymentStatus(invoice, book.payments).due : 0;
  const options = book.payments.filter(
    (p) =>
      !p.invoice_id &&
      !book.drafts.some((d) => d.payload.paymentId === p.id) &&
      (cents(p.amount) ?? 0) <= due,
  );
  const [paymentId, setPaymentId] = useState(
    options.find((p) => cents(p.amount) === due)?.id ?? "",
  );
  const [amount, setAmount] = useState(
    due
      ? decimal(due)
      : book.trialRevision !== undefined &&
          !book.payments.length &&
          Number(cents(book.defaults.amount)) > 0
        ? book.defaults.amount
        : "",
  );
  const [paidAt, setDay] = useState(book.today);
  const [method, setMethod] = useState(
    book.defaults.method === "gotówka" ? "cash" : "transfer",
  );
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const invalidDate = !paidAt || paidAt > book.today;
  const invalidAmount =
    Number(cents(amount)) <= 0 || (!!invoice && Number(cents(amount)) > due);
  async function save() {
    if (busy) return;
    if (!paymentId && (invalidAmount || invalidDate))
      return setError("Sprawdź kwotę i datę wpłaty.");
    setBusy(true);
    try {
      const response = await request(sale, "payments", {
        invoiceId: invoice?.id,
        trialRevision: book.trialRevision,
        requestId,
        ...(paymentId ? { paymentId } : { amount, paidAt, method, note }),
      });
      const { sync } = await response.json();
      done(
        book.trialRevision !== undefined
          ? "Zapisano próbną wpłatę. Saldo sprzedaży w CRM nie zmieniło się."
          : !invoice
            ? "Wpłata zapisana."
            : sync === "synced"
              ? "Wpłata rozliczona w CRM i wFirma."
              : sync === "pending"
                ? "Wpłata zapisana w CRM. Oczekuje na synchronizację z wFirmą."
                : "Wpłata zapisana w CRM. Sprawdź rozliczenie w wFirma.",
      );
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
      <h4 className={heading}>
        {invoice
          ? "Wpłata do faktury " + invoice.invoice_number
          : "Nowa wpłata"}
      </h4>
      {invoice && (
        <p className="text-sm text-slate-600">
          Pozostało do zapłaty <strong>{money(due)}</strong>
        </p>
      )}
      {invoice && options.length > 0 && (
        <label className={label}>
          Wybierz wpłatę
          <select
            className={input}
            value={paymentId}
            onChange={(e) => setPaymentId(e.target.value)}
          >
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {fmtDay(p.paid_at)} · {money(cents(p.amount)!)} {p.note || ""}
              </option>
            ))}
            <option value="">Dodaj nową wpłatę</option>
          </select>
        </label>
      )}
      {!paymentId && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={label}>
            Data zapłaty
            <input
              className={input}
              type="date"
              required
              aria-invalid={invalidDate}
              max={book.today}
              value={paidAt}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
          <label className={label}>
            Kwota (zł)
            <input
              className={input}
              inputMode="decimal"
              required
              aria-invalid={invalidAmount}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className={label}>
            Forma płatności
            <select
              className={input}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="transfer">Przelew</option>
              <option value="cash">Gotówka</option>
              <option value="payment_card">Karta</option>
            </select>
          </label>
          <label className={label + " sm:col-span-3"}>
            Notatka (opcjonalnie)
            <input
              className={input}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={save}
        >
          {paymentId ? "Przypisz wpłatę" : "Zapisz wpłatę"}
        </button>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={cancel}
        >
          Anuluj
        </button>
      </div>
    </div>
  );
}
