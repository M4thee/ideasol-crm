"use client";
import { useEffect, useRef, useState } from "react";
import { invoiceBanks, isInvoiceBank } from "@/lib/accounting/banks";
import {
  type Book,
  type DraftRow,
  type InvoiceDraft,
  type Line,
  type TaxRow,
  lineNet,
  updateLine,
  sumTaxRows,
  type Kind,
  invoiceTypes,
  receiptMethod,
  draftIssues,
  invalidDraftFields,
  invalidLineFields,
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
  const fields = useRef<HTMLFieldSetElement>(null);
  const invalid = invalidDraftFields(d, book);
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
    key: Exclude<keyof typeof invalid, "bankId"> | "secondBuyer",
    name: string,
    type = "text",
  ) {
    const required =
      key !== "secondBuyer" &&
      (key !== "nip" || !!d.splitPayment) &&
      (key !== "dueDate" || d.kind === "advance");
    return (
      <label className={label}>
        {name}
        <input
          type={type}
          inputMode={key === "amount" ? "decimal" : undefined}
          required={required}
          aria-invalid={key !== "secondBuyer" && invalid[key]}
          className={input}
          value={d[key]}
          onChange={(e) => change({ [key]: e.target.value })}
        />
      </label>
    );
  }
  function lineChange(index: number, fields: Partial<Line>) {
    change({
      lines: d.lines.map((l, i) => (i === index ? updateLine(l, fields) : l)),
    });
  }
  async function submit(action: "save" | "preview" | "simulate") {
    if (readOnly) return;
    const errors = draftIssues(d, book, row?.id);
    if (errors.length) {
      setError(errors.join(" "));
      fields.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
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
        ref={fields}
        disabled={busy || readOnly}
        className="@container min-w-0 space-y-6 disabled:grayscale disabled:[&_input]:bg-slate-100 disabled:[&_select]:bg-slate-100 disabled:[&_textarea]:bg-slate-100"
      >
        <div className="grid items-end gap-3 @min-[520px]:grid-cols-2 @min-[840px]:grid-cols-4">
          <label className={label}>
            Rodzaj faktury
            <select
              className={input}
              value={d.kind}
              onChange={(e) =>
                change({
                  kind: e.target.value as Kind,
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
          {field("saleDate", "Data sprzedaży", "date")}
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
                    required
                    aria-invalid={invalid.paymentId}
                    value={d.paymentId}
                    onChange={(e) => {
                      const p = available.find((p) => p.id === e.target.value);
                      change({
                        paymentId: p?.id || "",
                        amount: p ? decimal(cents(p.amount)!) : "",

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
                  required
                  aria-invalid={invalid.sourceId}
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
          {!fromReceipt && field("dueDate", "Termin płatności", "date")}
          {field("method", "Forma płatności")}
          <div className="col-span-full grid min-w-0 items-start gap-3 @min-[520px]:grid-cols-2 @min-[840px]:grid-cols-4">
            <label className={label}>
              Rachunek na fakturze
              <select
                className={input}
                required
                aria-invalid={invalid.bankId}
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
              className={label + " @min-[840px]:col-span-3"}
              aria-live="polite"
            >
              Rachunek rozliczeniowy
              <div className="flex min-h-11 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold tabular-nums text-slate-800">
                {invoiceBanks[d.bankId]?.number}
              </div>
              {d.splitPayment && book.vatAccounts?.[d.bankId] && (
                <div className="text-sm font-medium text-slate-600">
                  Rachunek VAT · tylko w CRM
                  <div className="font-semibold">
                    {book.vatAccounts[d.bankId]}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="border-t border-slate-200 pt-4">
          <h3 className={heading}>Nabywca</h3>
          <div className="mt-3 grid items-end gap-3 @min-[660px]:grid-cols-3">
            {field("buyer", "Klient 1 lub firma")}
            {field("secondBuyer", "Klient 2 (opcjonalnie)")}
            {field("nip", "NIP firmy")}
            <label className={label + " col-span-full"}>
              Adres nabywcy
              <textarea
                className={input}
                required
                aria-invalid={invalid.address}
                value={d.address}
                rows={2}
                onChange={(e) => change({ address: e.target.value })}
              />
            </label>
            {(d.nip.trim() || d.splitPayment) && (
              <label className="col-span-full flex cursor-pointer items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-[#005eac]"
                  checked={!!d.splitPayment}
                  onChange={(e) => change({ splitPayment: e.target.checked })}
                />
                <span>
                  <span className="block font-semibold text-slate-900">
                    Mechanizm podzielonej płatności (Split Payment)
                  </span>
                  <span className="mt-1 block text-slate-600">
                    {d.splitPayment
                      ? "Adnotacja MPP pojawi się przy numerze rachunku na fakturze."
                      : "Sprawdź, czy pozycje faktury wymagają oznaczenia MPP."}
                  </span>
                </span>
              </label>
            )}
          </div>
        </div>
        <div className="@container border-t border-slate-200 pt-4">
          {book.trialNote && <p className="text-amber-900">{book.trialNote}</p>}
          <h3 className={heading}>
            {d.kind === "correction"
              ? "Zmiany kwot po korekcie"
              : "Pozycje umowy"}
          </h3>
          <p className="mt-1 text-slate-600">
            Wpisz netto lub brutto za całą pozycję. Przy zmianie VAT zachowamy
            ostatnią wpisaną kwotę.
          </p>
          {d.kind === "advance" && (
            <p className="mt-1 text-slate-500">
              Zaliczka zostanie podzielona proporcjonalnie do wartości pozycji.
            </p>
          )}
          {d.lines.map((l, i) => {
            const bad = invalidLineFields(l, d.kind);
            return (
              <div
                key={i}
                className="my-3 grid min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 @min-[820px]:grid-cols-[minmax(0,1fr)_minmax(490px,1.65fr)_auto]"
              >
                <label className={label}>
                  Pozycja {i + 1}
                  <textarea
                    className={input + " min-h-11 field-sizing-content"}
                    rows={2}
                    required
                    aria-invalid={bad.name}
                    value={l.name}
                    onChange={(e) => lineChange(i, { name: e.target.value })}
                  />
                </label>
                <div className="grid min-w-0 grid-cols-6 gap-2 @min-[530px]:grid-cols-[minmax(62px,0.65fr)_minmax(65px,0.75fr)_minmax(82px,0.85fr)_minmax(0,1.35fr)_minmax(0,1.35fr)]">
                  <label
                    className={label + " col-span-2 @min-[530px]:col-span-1"}
                  >
                    Ilość
                    <input
                      className={input}
                      inputMode="numeric"
                      required
                      aria-invalid={bad.quantity}
                      value={l.quantity}
                      onChange={(e) =>
                        lineChange(i, { quantity: e.target.value })
                      }
                    />
                  </label>
                  <label
                    className={label + " col-span-2 @min-[530px]:col-span-1"}
                  >
                    Jedn.
                    <input
                      className={input}
                      required
                      aria-invalid={bad.unit}
                      value={l.unit}
                      onChange={(e) => lineChange(i, { unit: e.target.value })}
                    />
                  </label>
                  <label
                    className={label + " col-span-2 @min-[530px]:col-span-1"}
                  >
                    VAT
                    <select
                      className={input}
                      required
                      aria-invalid={bad.vat}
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
                  {(["net", "gross"] as const).map((key) => {
                    const value = key === "net" ? lineNet(l) : l.gross;

                    return (
                      <label
                        className={
                          label + " col-span-3 @min-[530px]:col-span-1"
                        }
                        key={key}
                      >
                        {key === "net" ? "Netto (zł)" : "Brutto (zł)"}
                        <input
                          className={input + " text-right tabular-nums"}
                          inputMode="decimal"
                          value={value}
                          required
                          aria-invalid={bad.amount}
                          onChange={(e) =>
                            lineChange(i, { [key]: e.target.value })
                          }
                        />
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="justify-self-end text-red-700 disabled:opacity-40 @min-[820px]:mt-9"
                  disabled={d.lines.length === 1}
                  onClick={() =>
                    change({ lines: d.lines.filter((_, idx) => idx !== i) })
                  }
                >
                  Usuń
                </button>
              </div>
            );
          })}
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
            : "Wystawianie faktur jest wyłączone. Szkic nie otrzymuje numeru faktury."}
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
function Amounts({ title, rows }: { title: string; rows: TaxRow[] }) {
  const values = sumTaxRows(rows);
  return (
    <div>
      <h4 className="font-semibold text-slate-800">{title}</h4>
      <dl className="mt-2 grid gap-2 @min-[510px]:grid-cols-3">
        {(["net", "vat", "gross"] as const).map((key) => (
          <div
            key={key}
            className="flex flex-wrap items-baseline justify-between gap-x-2 @min-[510px]:block"
          >
            <dt className="text-sm text-slate-600">
              {key === "net"
                ? "Netto"
                : key === "vat"
                  ? rows.length === 1
                    ? "VAT (" + rows[0].rate + "%)"
                    : "VAT"
                  : "Brutto"}
            </dt>
            <dd
              className={
                "text-lg font-bold " +
                (key === "gross" ? "text-[#005eac]" : "text-slate-900")
              }
            >
              {money(values[key])}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Breakdown({ draft: d, book }: { draft: InvoiceDraft; book: Book }) {
  const sum = totals(d.lines);
  const partial = sum
    ? null
    : totals(
        d.lines.filter(
          (l) =>
            cents(l.gross) !== null && rates.some((rate) => rate === l.vat),
        ),
      );
  const netRounding = sum
    ? sumTaxRows(sum.rows).net -
      d.lines.reduce((net, l) => net + (cents(lineNet(l)) ?? 0), 0)
    : 0;
  const isAdvance = d.kind === "advance";
  const amount = cents(d.amount);
  const result =
    sum && d.kind === "final"
      ? finalSettlement(sum, book.invoices, book.payments, d.issueDate)
      : null;
  const settled = result && !("error" in result) ? result : null;
  const error = result && "error" in result ? result.error : null;
  const advance =
    isAdvance &&
    sum &&
    sum.gross > 0 &&
    amount &&
    amount > 0 &&
    (d.mode === "due" || d.paymentId)
      ? totals(lineAllocation(d.lines, amount))
      : null;
  const rows = isAdvance ? advance?.rows : (settled?.rows ?? sum?.rows);
  const breakdown = rows ?? sum?.rows ?? [];
  const difference =
    sum && d.kind !== "correction" && book.contractValue != null
      ? book.contractValue - sum.gross
      : 0;
  return (
    <section
      aria-label="Podsumowanie faktury"
      aria-live="polite"
      className="@container space-y-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4 tabular-nums"
    >
      {!sum ? (
        <>
          {!!partial?.rows.length && (
            <Amounts title="Suma uzupełnionych pozycji" rows={partial.rows} />
          )}
          <p>Uzupełnij kwoty i stawki VAT, aby zobaczyć pełne rozliczenie.</p>
        </>
      ) : (
        <>
          <Amounts
            title={
              isAdvance || settled?.references.length || error
                ? "Suma pozycji umowy"
                : d.kind === "correction"
                  ? "Wartość korekty"
                  : "Wartość faktury"
            }
            rows={sum.rows}
          />
          {netRounding !== 0 && (
            <p className="text-sm text-slate-600">
              VAT liczymy łącznie dla każdej stawki. Różnica w sumie netto po
              zaokrągleniu wynosi {money(netRounding)}.
            </p>
          )}
          {difference !== 0 && (
            <p className="text-amber-900">
              {difference > 0
                ? "Do wartości umowy brakuje "
                : "Wartość umowy przekroczona o "}
              {money(Math.abs(difference))}.
            </p>
          )}
          {error && <p className="text-red-700">{error}</p>}
          {settled?.references.map((r) => (
            <div
              key={r.number}
              className="flex flex-wrap justify-between gap-2"
            >
              <span>
                {r.number} · {fmtDay(r.date)}
              </span>
              <strong>{money(-r.gross)}</strong>
            </div>
          ))}
          {isAdvance && !advance && (
            <p className="text-slate-600">
              {d.mode === "paid"
                ? "Wybierz wpłatę, aby zobaczyć wartość faktury zaliczkowej."
                : "Podaj kwotę zaliczki, aby zobaczyć wartość faktury zaliczkowej."}
            </p>
          )}
          {rows && (isAdvance || !!settled?.references.length) && (
            <div className="border-t border-blue-200 pt-3">
              <Amounts
                title={
                  isAdvance
                    ? "Wartość faktury zaliczkowej"
                    : "Wartość faktury po odliczeniu zaliczek"
                }
                rows={rows}
              />
            </div>
          )}
          {breakdown.length > 1 &&
            breakdown.map((r) => (
              <div
                key={r.rate}
                className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm text-slate-600"
              >
                <span>Netto {money(r.net)}</span>
                <span>
                  VAT {r.rate}% · {money(r.vat)}
                </span>
                <span>Brutto {money(r.gross)}</span>
              </div>
            ))}
          {settled && settled.paid > settled.gross && (
            <div className="flex flex-wrap justify-between gap-2">
              <span>
                {settled.references.length
                  ? "Wpłaty poza zaliczkami"
                  : "Zaksięgowane wpłaty"}
              </span>
              <strong>{money(settled.gross - settled.paid)}</strong>
            </div>
          )}
          {settled && (
            <div className="flex flex-wrap justify-between gap-2 border-t border-blue-200 pt-3 text-lg font-bold text-[#005eac]">
              <span>{settled.due < 0 ? "Do zwrotu" : "Do zapłaty"}</span>
              <span>{money(Math.abs(settled.due))}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
