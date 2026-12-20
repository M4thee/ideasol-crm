"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import {
  type AccountingData,
  type Book,
  type CopyAction,
  allowed,
  type Invoice,
  type DraftRow,
  type Payment,
  invoiceTypes,
  sampleInvoiceNumber,
  receiptMethod,
  paymentStatus,
  totalPaid,
  cents,
  money,
  decimal,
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
import InvoiceEditor from "./InvoiceEditor";
import PaymentEditor from "./PaymentEditor";

type Sale = {
  id: string;
  public_id?: string | number | null;
  contract_number?: string | null;
};
export default function AccountingPanel({ sales }: { sales: Sale[] }) {
  const [chosen, setChosen] = useState("");
  const current = sales.find((s) => s.id === chosen) ?? sales[0];
  if (!current) return <p className={card}>Brak sprzedaży do rozliczenia.</p>;
  return (
    <div className="space-y-4 text-slate-900">
      {sales.length > 1 && (
        <label className={label}>
          Sprzedaż
          <select
            value={current.id}
            className={input}
            onChange={(e) => setChosen(e.target.value)}
          >
            {sales.map((s, i) => (
              <option key={s.id} value={s.id}>
                {s.contract_number || "Sprzedaż " + (s.public_id ?? i + 1)}
              </option>
            ))}
          </select>
        </label>
      )}
      <SaleBook key={current.id} sale={current.id} />
    </div>
  );
}

function SaleBook({ sale }: { sale: string }) {
  const [data, setData] = useState<AccountingData>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const [preview, setPreview] = useState<{
    url: string;
    ref: string;
    page?: number;
    pages?: number;
  }>();
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const [payment, setPayment] = useState<Invoice | null>();
  const [edit, setEdit] = useState<{ row?: DraftRow; receipt?: Payment }>();
  useEffect(() => {
    let alive = true;
    request(sale, "accounting")
      .then((r) => r.json())
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e) => {
        if (alive) setError(message(e));
      });
    return () => {
      alive = false;
    };
  }, [sale, version]);
  function done(msg: string) {
    setNotice(msg);
    setError("");
    setPayment(undefined);
    setEdit(undefined);
    setData(undefined);
    refresh((v) => v + 1);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const book =
    data?.role === "full" || data?.role === "limited" ? data : undefined;
  const readOnly = book?.role === "limited";
  const trial =
    data?.role === "resend"
      ? data.trial === true
      : book?.trialRevision !== undefined;
  async function copy(action: CopyAction, ref: string, page = 1) {
    if (!data || !allowed(data.role, action)) return;
    if (
      (action === "send" || action === "resend") &&
      !confirm(
        trial
          ? `Zasymulować ponowną wysyłkę faktury ${ref}? Klient nie otrzyma wiadomości.`
          : "Wysłać " +
              (action === "resend"
                ? "ponownie duplikat faktury "
                : "fakturę ") +
              ref +
              " na adres e-mail klienta z umowy?",
      )
    )
      return;
    await run(async () => {
      const result = await request(sale, "accounting/copy", {
        action,
        number: ref,
        ...(action === "preview" ? { page } : {}),
        ...(trial ? { trial: true } : {}),
      });
      if (action === "preview") {
        setPreview({
          url: URL.createObjectURL(await result.blob()),
          ref,
          page,
          pages: Number(result.headers.get("X-Page-Count")),
        });
      } else if (action === "download") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await result.blob());
        a.download = "Duplikat-" + ref.replace(/[^a-zA-Z0-9-]/g, "-") + ".pdf";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } else {
        done(
          trial
            ? "Symulacja zakończona. Nie wysłano wiadomości."
            : "Wiadomość została przyjęta do wysyłki.",
        );
      }
    });
  }
  function duplicateActions(ref: string, sent: boolean, available = true) {
    return (
      <>
        <button
          type="button"
          className={secondary}
          disabled={busy || !available}
          onClick={() => copy("preview", ref)}
        >
          Podgląd duplikatu
        </button>
        {sent ? (
          <button
            type="button"
            className={primary}
            disabled={busy || !available || (!trial && !data?.deliveryEnabled)}
            onClick={() => copy("resend", ref)}
          >
            {trial ? "Symuluj ponowną wysyłkę" : "Wyślij duplikat ponownie"}
          </button>
        ) : data?.role === "resend" ? (
          <span className="text-slate-600">Oczekuje na pierwszą wysyłkę</span>
        ) : (
          <button
            type="button"
            className={secondary}
            disabled={busy || readOnly || !available || !data?.deliveryEnabled}
            onClick={() => copy("send", ref)}
          >
            Wyślij klientowi
          </button>
        )}
      </>
    );
  }
  const testPdf = (invoice: Invoice) =>
    run(async () => {
      const res = await request(sale, "accounting", {
        action: "trialPdf",
        invoiceId: invoice.id,
        trialRevision: book?.trialRevision,
      });
      setPreview({
        url: URL.createObjectURL(await res.blob()),
        ref: invoice.invoice_number,
      });
    });
  if (book && edit && (!readOnly || edit.row)) {
    const { row, receipt: p } = edit;
    const draft = row
      ? { ...row.payload, bankId: row.payload.bankId ?? book.defaults.bankId }
      : p
        ? {
            ...book.defaults,
            paymentId: p.id,
            amount: decimal(cents(p.amount)!),
            saleDate: p.paid_at,
            method: receiptMethod(p, book.defaults.method),
          }
        : book.defaults;
    return (
      <InvoiceEditor
        sale={sale}
        book={book}
        initial={draft}
        row={row}
        cancel={() => setEdit(undefined)}
        done={done}
      />
    );
  }
  return (
    <div
      className={
        "space-y-4 text-sm " +
        (readOnly
          ? "[&_button:disabled]:cursor-not-allowed [&_button:disabled]:bg-slate-100 [&_button:disabled]:text-slate-500 [&_button:disabled]:opacity-100"
          : "")
      }
    >
      {notice && (
        <p role="status" className="rounded-xl bg-green-50 p-3 text-green-800">
          {notice}
        </p>
      )}
      {error && (
        <aside role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          {error}{" "}
          <button type="button" className={link} onClick={() => done("")}>
            Odśwież
          </button>
        </aside>
      )}
      {!data && !error && (
        <p role="status" className={card}>
          Wczytuję dane…
        </p>
      )}
      {trial && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <div className="max-w-2xl">
            <h3 className="font-bold">Tryb testowy · SID000128</h3>
            <p className="mt-1">
              {book && "Tylko Ty widzisz swoje próbne faktury i wpłaty. "}
              Test nie zmienia sprzedaży. Wysyłka do klienta, wFirma i KSeF jest
              wyłączona.
            </p>
          </div>
          {book && (
            <button
              type="button"
              disabled={busy || readOnly}
              className={secondary}
              onClick={() => {
                if (
                  confirm(
                    "Usunąć swoje próbne wpłaty, szkice i faktury z tej sprzedaży?",
                  )
                )
                  void run(async () => {
                    await request(sale, "accounting", {
                      action: "reset",
                      trialRevision: book.trialRevision,
                    });
                    done("Test wyzerowany.");
                  });
              }}
            >
              Wyczyść test
            </button>
          )}
        </section>
      )}
      {data?.role === "resend" && (
        <section className={card}>
          <h3 className={heading}>Duplikaty faktur</h3>
          {!data.invoices.length && (
            <p className="mt-3 text-slate-600">
              Brak duplikatów dla tej sprzedaży.
            </p>
          )}
          <div className="divide-y divide-slate-200">
            {data.invoices.map((i) => (
              <div
                key={i.invoice_number}
                className="flex flex-wrap items-center gap-3 py-4 last:pb-0"
              >
                <div className="mr-auto">
                  <h4 className="text-base font-bold">{i.invoice_number}</h4>
                  <p className="text-slate-600">
                    {invoiceTypes[i.invoice_type]} · {fmtDay(i.issued_at)}
                  </p>
                </div>
                {duplicateActions(i.invoice_number, i.sent)}
              </div>
            ))}
          </div>
          {!trial &&
            !data.deliveryEnabled &&
            data.invoices.some((i) => i.sent) && (
              <p className="mt-4 text-slate-600">
                Wysyłka duplikatów jest niedostępna.
              </p>
            )}
        </section>
      )}
      {preview && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          aria-label="Podgląd faktury"
          className="fixed inset-0 m-auto h-[96dvh] w-[96vw] max-w-5xl rounded-2xl bg-slate-100 text-slate-900 backdrop:bg-slate-950/75"
          onCancel={() => setPreview(undefined)}
        >
          <div className="flex h-full flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white p-3">
              <strong className="mr-auto">
                {preview.page ? "Duplikat" : "Faktura"} · {preview.ref}
              </strong>
              {preview.page !== undefined &&
                preview.pages &&
                preview.pages > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy || preview.page <= 1}
                      onClick={() =>
                        copy("preview", preview.ref, preview.page! - 1)
                      }
                    >
                      Poprzednia
                    </button>
                    <span aria-live="polite">
                      {preview.page} / {preview.pages}
                    </span>
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy || preview.page >= preview.pages}
                      onClick={() =>
                        copy("preview", preview.ref, preview.page! + 1)
                      }
                    >
                      Następna
                    </button>
                  </div>
                )}
              <button
                type="button"
                className={secondary}
                onClick={() => setPreview(undefined)}
              >
                Zamknij podgląd
              </button>
            </div>
            {error && (
              <p role="alert" className="bg-red-50 p-3 text-red-800">
                {error}
              </p>
            )}
            {preview.page ? (
              <div
                key={preview.url}
                className="min-h-0 flex-1 overflow-auto p-2 sm:p-5"
                aria-busy={busy}
              >
                <Image
                  unoptimized
                  src={preview.url}
                  width={1414}
                  height={2000}
                  alt={`Duplikat faktury ${preview.ref}, strona ${preview.page}`}
                  className="mx-auto h-auto w-full max-w-[900px] shadow"
                />
              </div>
            ) : (
              <iframe
                title="Testowy PDF"
                className="min-h-0 w-full flex-1"
                src={preview.url}
              />
            )}
          </div>
        </dialog>
      )}
      {book && <Overview book={book} create={() => setEdit({})} />}
      {book && (
        <section className={card}>
          <h3 className={heading}>
            {trial ? "Faktury testowe" : "Wystawione faktury"}
          </h3>
          {!book.invoices.length &&
            (trial && readOnly ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <strong className="mr-auto">
                  Przykład · {sampleInvoiceNumber}
                </strong>
                {duplicateActions(sampleInvoiceNumber, true)}
              </div>
            ) : (
              <p className="mt-3 text-slate-500">Brak wystawionych faktur.</p>
            ))}
          <div className="divide-y divide-slate-200">
            {book.invoices.map((i) => {
              const state = paymentStatus(i, book.payments);
              return (
                <div key={i.id} className="space-y-3 py-4 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-base font-bold">
                        {i.invoice_number}
                      </h4>
                      <p className="text-slate-500">
                        {invoiceTypes[i.invoice_type]} · {fmtDay(i.issued_at)}
                      </p>
                    </div>
                    <div>
                      <span
                        className={
                          "inline-flex rounded-full px-3 py-1 text-xs font-bold " +
                          (state.due === 0
                            ? "bg-green-50 text-green-800"
                            : "bg-amber-50 text-amber-800")
                        }
                      >
                        {state.label}
                        {state.last ? " · " + fmtDay(state.last) : ""}
                      </span>
                      {state.paid > 0 && state.due > 0 && (
                        <p className="mt-1 text-xs text-slate-600">
                          Pozostało {money(state.due)}
                        </p>
                      )}
                    </div>
                    <strong className="text-base tabular-nums">
                      {money(cents(i.gross_amount)!)}
                    </strong>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {state.due > 0 && (
                      <button
                        type="button"
                        className={primary}
                        disabled={busy || readOnly}
                        onClick={() => setPayment(i)}
                      >
                        Zarejestruj wpłatę
                      </button>
                    )}
                    {trial && !readOnly && (
                      <button
                        type="button"
                        className={secondary}
                        disabled={busy}
                        onClick={() => testPdf(i)}
                      >
                        Podgląd PDF
                      </button>
                    )}
                    {duplicateActions(
                      i.invoice_number,
                      trial || i.sent,
                      trial || i.hasCopy,
                    )}
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy || readOnly || (!trial && !i.hasCopy)}
                      onClick={() => copy("download", i.invoice_number)}
                    >
                      Pobierz duplikat
                    </button>
                  </div>
                  {!readOnly && payment?.id === i.id && (
                    <PaymentEditor
                      key={i.id}
                      book={book}
                      sale={sale}
                      invoice={i}
                      done={done}
                      cancel={() => setPayment(undefined)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {book && (
        <>
          {book.eligible && book.drafts.length > 0 && (
            <section className={card}>
              <h3 className={heading}>Szkice</h3>
              {book.drafts.map((r) => (
                <div
                  key={r.id}
                  className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3"
                >
                  <span className="mr-auto">
                    {invoiceTypes[r.payload.kind]} · {fmtDay(r.updated_at)}
                  </span>
                  <button
                    type="button"
                    className={link}
                    onClick={() => setEdit({ row: r })}
                  >
                    {readOnly ? "Podgląd szkicu" : "Edytuj szkic"}
                  </button>
                  <button
                    type="button"
                    className="text-red-700"
                    disabled={busy || readOnly}
                    onClick={() => {
                      if (confirm("Usunąć ten szkic faktury?"))
                        void run(async () => {
                          await request(sale, "accounting", {
                            action: "delete",
                            trialRevision: book.trialRevision,
                            id: r.id,
                            revision: r.revision,
                          });
                          done("Usunięto szkic.");
                        });
                    }}
                  >
                    Usuń
                  </button>
                </div>
              ))}
            </section>
          )}
          <section className={card + " space-y-4"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className={heading}>Zaksięgowane wpłaty</h3>
              <button
                type="button"
                className={secondary}
                disabled={busy || readOnly}
                onClick={() => setPayment(null)}
              >
                + Dodaj wpłatę
              </button>
            </div>
            {!readOnly && payment === null && (
              <PaymentEditor
                sale={sale}
                book={book}
                invoice={null}
                done={done}
                cancel={() => setPayment(undefined)}
              />
            )}
            {!book.payments.length && (
              <p className="text-slate-500">Brak zarejestrowanych wpłat.</p>
            )}
            {book.payments.map((p) => {
              const related = book.invoices.find((i) => i.id === p.invoice_id);
              const draft = book.drafts.find(
                (r) => r.payload.paymentId === p.id,
              );
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4"
                >
                  <div className="mr-auto min-w-0">
                    <span className="font-semibold">{fmtDay(p.paid_at)}</span>{" "}
                    {related && " · " + related.invoice_number}
                    {p.note && (
                      <p className="break-words text-slate-600">{p.note}</p>
                    )}
                    {p.sync_status && (
                      <p
                        className={
                          p.sync_status === "synced"
                            ? "text-green-700"
                            : "text-amber-800"
                        }
                      >
                        wFirma ·{" "}
                        {
                          {
                            pending: "Oczekuje na synchronizację",
                            sending: "W trakcie synchronizacji",
                            review: "Wymaga sprawdzenia",
                            synced: "Rozliczono",
                          }[p.sync_status]
                        }
                      </p>
                    )}
                  </div>
                  <strong className="tabular-nums text-green-800">
                    {money(cents(p.amount)!)}
                  </strong>
                  {book.eligible &&
                    !p.invoice_id &&
                    !book.invoices.some((i) => i.invoice_type === "final") && (
                      <button
                        type="button"
                        className={secondary}
                        disabled={busy || readOnly}
                        onClick={() => setEdit({ row: draft, receipt: p })}
                      >
                        {draft ? "Edytuj szkic" : "Przygotuj zaliczkową"}
                      </button>
                    )}
                  {book.syncEnabled && p.sync_status === "pending" && (
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy || readOnly}
                      onClick={() =>
                        run(async () => {
                          const r = await request(sale, "payments", {
                            action: "sync",
                            paymentId: p.id,
                          });
                          done(
                            (await r.json()).sync === "synced"
                              ? "Rozliczono w wFirma."
                              : "Sprawdź stan synchronizacji wpłaty.",
                          );
                        })
                      }
                    >
                      Synchronizuj z wFirma
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}
function Overview({ book, create }: { book: Book; create: () => void }) {
  const paid = totalPaid(book.payments),
    due = book.contractValue === null ? null : book.contractValue - paid;
  const stats = [
    ["Wartość umowy", book.contractValue, "text-slate-900"],
    ["Wpłacono", paid, "text-green-700"],
    [
      due !== null && due < 0 ? "Nadpłata" : "Pozostało do zapłaty",
      due === null ? null : Math.abs(due),
      "text-[#005eac]",
    ],
  ] as const;
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Księgowość</h2>
          <p className="mt-1 text-slate-500">
            Umowa {book.defaults.contract || "bez numeru"}
          </p>
        </div>
        {book.eligible && (
          <button
            className={primary}
            type="button"
            disabled={book.role !== "full"}
            onClick={create}
          >
            + Przygotuj fakturę
          </button>
        )}
      </div>
      <div className="my-5 grid gap-3 sm:grid-cols-3">
        {stats.map(([name, value, color]) => (
          <div key={name} className="rounded-xl bg-slate-50 p-4">
            <div className="text-slate-600">{name}</div>
            <div className={"mt-1 text-xl font-bold tabular-nums " + color}>
              {value === null ? "—" : money(value)}
            </div>
          </div>
        ))}
      </div>
      <p className="border-l-4 border-slate-300 pl-3 text-slate-600">
        {book.role === "limited"
          ? "Możesz przeglądać rozliczenia i ponownie wysyłać duplikaty faktur. Edycja jest wyłączona."
          : book.trialRevision !== undefined
            ? book.invoices.some((i) => i.invoice_type === "final")
              ? "Możesz teraz zarejestrować wpłatę do faktury FV i sprawdzić saldo."
              : book.invoices.some((i) => i.invoice_type === "advance")
                ? "Po opłaceniu zaliczki wybierz „Przygotuj fakturę” i zmień rodzaj na „Faktura (FV)”."
                : book.payments.length
                  ? "Przy wybranej wpłacie kliknij „Przygotuj zaliczkową”, sprawdź PDF i wybierz „Wystaw testowo”."
                  : "Zacznij od „Dodaj wpłatę” lub przygotuj zaliczkę z terminem płatności."
            : book.eligible
              ? "Wystawianie faktur będzie dostępne po połączeniu z wFirma. Możesz przygotować szkic i sprawdzić PDF."
              : "Fakturowanie obejmuje nowe sprzedaże z umową od 1 stycznia 2027 r."}
      </p>
    </section>
  );
}
