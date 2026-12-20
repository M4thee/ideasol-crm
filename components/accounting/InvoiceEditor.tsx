"use client";
import { useEffect, useState } from "react";
import { invoiceBanks, isInvoiceBank } from "@/lib/accounting/banks";
import {
  type Book,
  type DraftRow,
  type InvoiceDraft,
  type Line,
  type Kind,
  invoiceTypes,
  receiptMethod,
  draftIssues,
  defaultNotes,
  emptyLine,
  rates,
  lineAllocation,
  finalSettlement,
  money,
  cents,
  decimal,
  totals,
} from "@/lib/accounting/model";
import {
  card,
  input,
  label,
  primary,
  secondary,
  heading,
  fmtDay,
  message,
  request,
  link,
} from "./ui";

type Props = {
  sale: string;
  book: Book;
  initial: InvoiceDraft;
  row?: DraftRow;
  cancel: () => void;
  done: (s: string) => void;
};
export default function InvoiceEditor({
  sale,
  book,
  initial,
  row,
  cancel,
  done,
}: Props) {
  const [d, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const readOnly = book.role !== "full";
  const fromReceipt = d.kind === "advance" && d.mode === "paid";
  const available = book.payments.filter(
    (p) =>
      !p.invoice_id &&
      !book.drafts.some(
        (r) => r.id !== row?.id && r.payload.paymentId === p.id,
      ),
  );
  const notes = (n: string) => defaultNotes(n, book.installationAddress);
  function change(values: Partial<InvoiceDraft>) {
    setError("");
    setPreview("");
    if (values.contract !== undefined && d.notes === notes(d.contract))
      values.notes = notes(values.contract);
    setDraft({ ...d, ...values });
  }
  function field(
    key: Exclude<keyof InvoiceDraft, "lines" | "kind" | "mode" | "bankId">,
    name: string,
    type = "text",
  ) {
    return (
      <label className={label}>
        {name}
        <input
          type={type}
          className={input}
          value={d[key]}
          onChange={(e) => change({ [key]: e.target.value })}
        />
      </label>
    );
  }
  function lineChange(index: number, fields: Partial<Line>) {
    change({
      lines: d.lines.map((l, i) => (i === index ? { ...l, ...fields } : l)),
    });
  }
  async function submit(action: "save" | "preview" | "simulate") {
    if (readOnly) return;
    const errors = draftIssues(d, book, row?.id);
    if (errors.length) {
      setError(errors.join(" "));
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await request(sale, "accounting", {
        draft: d,
        trialRevision: book.trialRevision,
        id: row?.id,
        revision: row?.revision,
        action,
      });
      if (action === "preview")
        setPreview(URL.createObjectURL(await result.blob()));
      else
        done(
          action === "simulate"
            ? "Utworzono dokument testowy. Możesz sprawdzić PDF i zarejestrować próbną wpłatę."
            : "Szkic zapisany. Faktura nie została wystawiona.",
        );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={card + " space-y-5 text-sm"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">
          {book.trialRevision !== undefined ? "Tryb testowy · " : ""}Szkic
          faktury{readOnly && " · Tylko do odczytu"}
        </h2>
        <button
          type="button"
          className={link}
          onClick={() => {
            if (
              readOnly ||
              d === initial ||
              confirm("Zamknąć szkic bez zapisywania zmian?")
            )
              cancel();
          }}
        >
          Wróć do księgowości
        </button>
      </div>
      <fieldset
        disabled={busy || readOnly}
        className="min-w-0 space-y-6 disabled:grayscale disabled:[&_input]:bg-slate-100 disabled:[&_select]:bg-slate-100 disabled:[&_textarea]:bg-slate-100"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={label}>
            Rodzaj faktury
            <select
              className={input}
              value={d.kind}
              onChange={(e) =>
                change({
                  kind: e.target.value as Kind,
                  saleDate: book.today,
                  paymentId: "",
                  sourceId: "",
                  reason: "",
                  amount: book.defaults.amount,
                  dueDate:
                    e.target.value === "advance" ? book.defaults.dueDate : "",
                  mode: "paid",
                })
              }
            >
              {Object.entries(invoiceTypes).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {field("contract", "Numer umowy")}
          {field("issueDate", "Data wystawienia", "date")}
          {d.kind === "advance" && (
            <>
              <label className={label}>
                Sposób rozliczenia
                <select
                  className={input}
                  value={d.mode}
                  onChange={(e) =>
                    change({
                      mode: e.target.value === "paid" ? "paid" : "due",
                      paymentId: "",
                      amount: book.defaults.amount,
                      saleDate: book.today,
                    })
                  }
                >
                  <option value="paid">Po otrzymaniu wpłaty</option>
                  <option value="due">Z terminem płatności</option>
                </select>
              </label>
              {fromReceipt ? (
                <label className={label}>
                  Zaksięgowana wpłata
                  <select
                    className={input}
                    value={d.paymentId}
                    onChange={(e) => {
                      const p = available.find((p) => p.id === e.target.value);
                      change({
                        paymentId: p?.id || "",
                        amount: p ? decimal(cents(p.amount)!) : "",
                        saleDate: p?.paid_at || book.today,
                        method: p
                          ? receiptMethod(p, book.defaults.method)
                          : book.defaults.method,
                      });
                    }}
                  >
                    <option value="">Wybierz wpłatę</option>
                    {available.map((p) => (
                      <option key={p.id} value={p.id}>
                        {fmtDay(p.paid_at)} · {money(cents(p.amount)!)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                field("amount", "Kwota zaliczki (zł)")
              )}
            </>
          )}
          {d.kind === "correction" && (
            <>
              <label className={label}>
                Korygowana faktura
                <select
                  className={input}
                  value={d.sourceId}
                  onChange={(e) => change({ sourceId: e.target.value })}
                >
                  <option value="">Wybierz fakturę</option>
                  {book.invoices
                    .filter((i) => i.invoice_type !== "correction")
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_number}
                      </option>
                    ))}
                </select>
              </label>
              {field("reason", "Powód korekty")}
            </>
          )}
          {d.kind !== "advance" && field("saleDate", "Data sprzedaży", "date")}
          {!fromReceipt && field("dueDate", "Termin płatności", "date")}
          {field("method", "Forma płatności")}
          <div className="col-span-full grid min-w-0 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className={label}>
              Rachunek na fakturze
              <select
                className={input}
                value={d.bankId}
                onChange={(e) => {
                  const bankId = e.target.value;
                  if (isInvoiceBank(bankId)) change({ bankId });
                }}
              >
                {Object.entries(invoiceBanks).map(([id, bank]) => (
                  <option key={id} value={id}>
                    {bank.name} · …{bank.number.slice(-4)}
                  </option>
                ))}
              </select>
            </label>
            <div
              className="min-w-0 rounded-lg bg-slate-50 px-3 py-2.5 text-sm font-semibold tabular-nums text-slate-800 lg:col-span-2"
              aria-live="polite"
            >
              {invoiceBanks[d.bankId]?.number}
            </div>
          </div>
        </div>
        <div className="border-t border-slate-200 pt-4">
          <h3 className={heading}>Nabywca</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {field("buyer", "Klient 1 lub firma")}
            {field("secondBuyer", "Klient 2 (opcjonalnie)")}
            <label className={label}>
              Adres nabywcy
              <textarea
                className={input}
                value={d.address}
                rows={2}
                onChange={(e) => change({ address: e.target.value })}
              />
            </label>
            {field("nip", "NIP firmy")}
          </div>
        </div>
        <div className="border-t border-slate-200 pt-4">
          {book.trialNote && <p className="text-amber-900">{book.trialNote}</p>}
          <h3 className={heading}>
            {d.kind === "correction"
              ? "Zmiany kwot po korekcie"
              : "Pozycje umowy"}
          </h3>
          {d.kind === "advance" && (
            <p className="mt-1 text-slate-500">
              Zaliczka zostanie podzielona proporcjonalnie do wartości pozycji.
            </p>
          )}
          {d.lines.map((l, i) => (
            <div
              key={i}
              className="my-3 grid items-start gap-3 rounded-xl bg-slate-50 p-3 lg:grid-cols-[1fr_1.2fr_auto]"
            >
              <label className={label}>
                Pozycja {i + 1}
                <textarea
                  className={input}
                  rows={2}
                  value={l.name}
                  onChange={(e) => lineChange(i, { name: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1.2fr_1.8fr]">
                <label className={label}>
                  Ilość
                  <input
                    className={input}
                    inputMode="numeric"
                    value={l.quantity}
                    onChange={(e) =>
                      lineChange(i, { quantity: e.target.value })
                    }
                  />
                </label>
                <label className={label}>
                  Jedn.
                  <input
                    className={input}
                    value={l.unit}
                    onChange={(e) => lineChange(i, { unit: e.target.value })}
                  />
                </label>
                <label className={label}>
                  VAT
                  <select
                    className={input}
                    value={l.vat}
                    onChange={(e) => lineChange(i, { vat: e.target.value })}
                  >
                    <option value="">—</option>
                    {rates.map((v) => (
                      <option key={v} value={v}>
                        {v}%
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Brutto (zł)
                  <input
                    className={input}
                    inputMode="decimal"
                    value={l.gross}
                    onChange={(e) => lineChange(i, { gross: e.target.value })}
                  />
                </label>
              </div>
              <button
                type="button"
                className="text-red-700 lg:mt-8"
                disabled={d.lines.length === 1}
                onClick={() =>
                  change({ lines: d.lines.filter((_, idx) => idx !== i) })
                }
              >
                Usuń
              </button>
            </div>
          ))}
          <button
            type="button"
            className={link}
            disabled={d.lines.length >= 50}
            onClick={() =>
              change({ lines: [...d.lines, emptyLine(d.lines.at(-1)?.vat)] })
            }
          >
            + Dodaj pozycję
          </button>
        </div>
        <Breakdown draft={d} book={book} />
        <div>
          <label className={label}>
            Uwagi na fakturze
            <textarea
              className={input}
              value={d.notes}
              maxLength={600}
              rows={3}
              onChange={(e) => change({ notes: e.target.value })}
            />
          </label>
          <button
            className={link}
            type="button"
            onClick={() => change({ notes: notes(d.contract) })}
          >
            Przywróć uwagi z umowy
          </button>
        </div>
        {error && (
          <p className="rounded-xl bg-red-50 p-3 text-red-800" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            className={secondary}
            type="button"
            onClick={() => submit("preview")}
          >
            Podgląd PDF
          </button>
          <button
            className={primary}
            type="button"
            onClick={() => submit("save")}
          >
            Zapisz szkic
          </button>
          {book.trialRevision !== undefined ? (
            <button
              className={primary}
              type="button"
              onClick={() => submit("simulate")}
            >
              Wystaw testowo
            </button>
          ) : (
            <button className={secondary} type="button" disabled>
              Wystaw w wFirma
            </button>
          )}
        </div>
        <p className="text-slate-600">
          {book.trialRevision !== undefined
            ? "Próbny dokument otrzyma oznaczenie TEST. Nie wyślemy go do klienta, wFirma ani KSeF."
            : "Wystawianie wymaga połączenia z wFirma. Szkic nie otrzymuje numeru faktury."}
        </p>
      </fieldset>
      {preview && (
        <div
          className="fixed inset-0 z-[100] flex flex-col gap-3 bg-slate-950/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Podgląd faktury"
        >
          <button
            type="button"
            className={secondary + " self-end"}
            onClick={() => setPreview("")}
          >
            Zamknij podgląd
          </button>
          <iframe
            className="min-h-0 w-full flex-1 rounded-xl bg-white"
            src={preview}
            title="Podgląd PDF"
          />
        </div>
      )}
    </div>
  );
}
function Breakdown({ draft: d, book }: { draft: InvoiceDraft; book: Book }) {
  const amount = cents(d.amount);
  const sum = totals(
    d.kind === "advance" && amount ? lineAllocation(d.lines, amount) : d.lines,
  );
  if (
    !sum ||
    (d.kind === "advance" && (!amount || (d.mode === "paid" && !d.paymentId)))
  )
    return <p>Uzupełnij kwoty i VAT, aby zobaczyć podsumowanie.</p>;
  const result =
    d.kind === "final"
      ? finalSettlement(sum, book.invoices, book.payments, d.issueDate)
      : null;
  if (result && "error" in result)
    return <p className="text-red-700">{result.error}</p>;
  return (
    <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4 tabular-nums">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          {d.kind === "advance"
            ? "Zaliczka brutto"
            : d.kind === "correction"
              ? "Korekta brutto"
              : "Wartość umowy"}
        </strong>
        <strong>{money(sum.gross)}</strong>
      </div>
      {result?.references.map((r) => (
        <div key={r.number} className="flex flex-wrap justify-between gap-2">
          <span>
            {r.number} · {fmtDay(r.date)}
          </span>
          <strong>{money(-r.gross)}</strong>
        </div>
      ))}
      {result && result.references.length > 0 && (
        <div className="flex flex-wrap justify-between gap-2 border-t border-blue-200 pt-3">
          <strong>Po odliczeniu zaliczek</strong>
          <strong>{money(result.remaining)}</strong>
        </div>
      )}
      {(result?.rows ?? sum.rows).map((r) => (
        <div
          key={r.rate}
          className="flex flex-wrap justify-between gap-2 text-slate-600"
        >
          <span>Netto {money(r.net)}</span>
          <span>
            VAT {r.rate}% · {money(r.vat)}
          </span>
          <span>Brutto {money(r.gross)}</span>
        </div>
      ))}
      {result && (
        <div className="flex flex-wrap justify-between gap-2 text-lg font-bold text-[#005eac]">
          <span>{result.due < 0 ? "Do zwrotu" : "Do zapłaty"}</span>
          <span>{money(Math.abs(result.due))}</span>
        </div>
      )}
    </div>
  );
}
