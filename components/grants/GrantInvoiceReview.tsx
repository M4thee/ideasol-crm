"use client";
import {
  invoiceEligibleCost,
  type InvoiceAmounts,
} from "@/lib/grants/invoice-amounts";
import { grantApi, panel, secondary, button, type GrantCase } from "./api";
const money = (value: string) =>
  new Intl.NumberFormat("pl-PL", {
    style: "currency",
    currency: "PLN",
  }).format(Number(value));
export default function GrantInvoiceReview({
  c,
  busy,
  locked,
  run,
  result,
  onResult,
  storageType,
  onApply,
}: {
  c: GrantCase;
  busy: boolean;
  locked: boolean;
  run: (label: string, action: () => Promise<void>) => Promise<void>;
  result: InvoiceAmounts | null;
  onResult: (result: InvoiceAmounts) => void;
  storageType?: string;
  onApply?: (amount: string) => void;
}) {
  const doc = c.supporting_documents?.find((d) => d.kind === "invoices");
  if (!doc || locked) return null;
  const current = result?.documentId === doc.id ? result : null;
  const amount = current ? invoiceEligibleCost(current, storageType || "") : "";
  return (
    <section
      className={`${panel} mt-5 border-emerald-200 dark:border-emerald-800`}
    >
      <h3 className="text-lg font-bold">Kwoty z faktury końcowej</h3>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Odczytaj zapisany PDF, a potem porównaj wynik z fakturą. Kwota nie
        zmieni się automatycznie. Zaliczki nie są doliczane do wartości
        końcowej.
      </p>
      {current && (
        <div className="mt-4 rounded-2xl bg-slate-50 p-4 dark:bg-slate-900">
          <p className="text-sm font-semibold">
            {current.invoiceNumber
              ? `Faktura ${current.invoiceNumber}`
              : "Wynik odczytu"}
          </p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-slate-500">Magazyn · brutto</dt>
              <dd className="font-bold">
                {current.storageGross
                  ? money(current.storageGross)
                  : "Nie odczytano jednoznacznie"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-slate-500">Falownik · brutto</dt>
              <dd className="font-bold">
                {current.inverterGross
                  ? money(current.inverterGross)
                  : "Nie odczytano jednoznacznie"}
              </dd>
            </div>
          </dl>
          {current.evidence && (
            <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-300">
              {current.evidence}
            </p>
          )}
          {current.notes && (
            <p className="mt-3 text-sm text-amber-800 dark:text-amber-200">
              {current.notes}
            </p>
          )}
          {onApply ? (
            <>
              <p className="mt-4 text-sm">
                {amount
                  ? `Dla wybranego zakresu: ${money(amount)} brutto.`
                  : "Wybierz zakres prac poniżej. Jeśli odczyt jest niepełny, odblokuj pole i wpisz kwotę ręcznie."}
              </p>
              <button
                type="button"
                className={`${button} mt-3`}
                disabled={busy || !amount}
                onClick={() => onApply(amount)}
              >
                Sprawdziłem — użyj tej kwoty
              </button>
            </>
          ) : (
            <p className="mt-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              Wynik możesz zatwierdzić w kroku „Zakres i kwoty”.
            </p>
          )}
        </div>
      )}
      {!onApply && (
        <button
          type="button"
          className={`${secondary} mt-4`}
          disabled={busy}
          onClick={() =>
            void run("Odczytuję kwoty z faktur…", async () => {
              const response = await grantApi<{ result: InvoiceAmounts }>(
                `/${c.id}/invoice-amounts`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    version: c.version,
                    revision: c.supporting_revision || 0,
                    documentId: doc.id,
                  }),
                },
              );
              onResult(response.result);
            })
          }
        >
          {current ? "Odczytaj ponownie" : "Odczytaj kwoty z faktur (OCR)"}
        </button>
      )}
    </section>
  );
}
