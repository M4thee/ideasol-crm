"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type GrantProgress } from "@/lib/grants/progress";
import GrantProgressPanel from "./GrantProgressPanel";
import GrantEditor from "./GrantEditor";
import {
  grantApi,
  GrantApiError,
  panel,
  button,
  secondary,
  statusLabel,
  type GrantCase,
  type Delivery,
} from "./api";
type Listing = {
  cases: GrantProgress[];
  processes?: Record<
    string,
    { status: string; completedAt: string | null; saleNumber: string | null }
  >;
  canEdit: boolean;
  canCheckConnection: boolean;
};
type Source = {
  saleId: string | null;
  sales: {
    id: string;
    contract_number: string | null;
    sale_public_id: string | null;
    public_id: number | null;
    sale_date: string | null;
  }[];
};
export default function ClientGrants({
  clientId,
  onHistoryChange,
}: {
  clientId: string;
  onHistoryChange?: () => Promise<void>;
}) {
  const [listing, setListing] = useState<Listing | null>(null),
    [source, setSource] = useState<Source | null>(null),
    [saleId, setSaleId] = useState("");
  const [active, setActive] = useState<GrantCase | null>(null),
    [delivery, setDelivery] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [manualId, setManualId] = useState<string | null>(null);
  const createSection = useRef<HTMLElement>(null);
  const request = useRef(false);
  const creation = useRef<{ key: string; id: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  useEffect(() => {
    if (showCreate)
      createSection.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
  }, [showCreate]);
  const reload = useCallback(async () => {
    const r = await grantApi<Listing>(`?clientId=${clientId}`);
    setListing(r);
    if (!r.canEdit) {
      setActive(null);
      setDelivery(null);
      setSource(null);
    }
    return r;
  }, [clientId]);
  useEffect(() => {
    const controller = new AbortController();
    grantApi<Listing>(`?clientId=${clientId}`, { signal: controller.signal })
      .then((r) => {
        if (!controller.signal.aborted) setListing(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [clientId]);
  useEffect(() => {
    if (!listing?.canEdit) return;
    const controller = new AbortController();
    grantApi<Source>(`/prefill?clientId=${clientId}`, {
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted) {
          setSource(r);
          setSaleId(r.saleId || "");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [clientId, listing?.canEdit]);
  async function run(action: () => Promise<unknown>) {
    if (request.current) return;
    request.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się wykonać operacji.",
      );
      if (e instanceof GrantApiError && e.existingId)
        await reload().catch(() => undefined);
    } finally {
      setBusy(false);
      request.current = false;
    }
  }
  async function open(id: string) {
    const result = await grantApi<{
      case: GrantCase;
      delivery: Delivery | null;
    }>(`/${id}`);
    setActive(result.case);
    setDelivery(result.delivery);
  }
  async function create(manual: boolean) {
    const key = JSON.stringify([clientId, manual, manual ? null : saleId]);
    if (creation.current?.key !== key)
      creation.current = { key, id: crypto.randomUUID() };
    const r = await grantApi<{ case: GrantCase }>("", {
      method: "POST",
      body: JSON.stringify({
        clientId,
        requestId: creation.current.id,
        program: "pme2",
        saleId: manual ? null : saleId || null,
      }),
    });
    if (manual) setManualId(r.case.id);
    await reload();
    creation.current = null;
    setShowCreate(false);
    if (!manual) {
      setActive(r.case);
      setDelivery(null);
    }
  }
  if (listing?.canEdit && active)
    return (
      <GrantEditor
        key={active.id}
        initial={active}
        delivery={delivery}
        onHistoryChange={onHistoryChange}
        onChange={(c) => setActive(c)}
        onBack={() => {
          setActive(null);
          void run(reload);
        }}
      />
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Dotacje</h2>
          <p className="mt-1 text-slate-500">
            Procesy przygotowania dokumentów i historia wniosków PME2.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            disabled={busy}
            className={secondary}
            onClick={() => void run(reload)}
          >
            Odśwież
          </button>
          {listing?.canEdit && !!listing.cases.length && (
            <button
              disabled={busy}
              className={button}
              onClick={() => setShowCreate(true)}
            >
              ＋ Rozpocznij nowy proces
            </button>
          )}
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-800"
        >
          {error}
        </p>
      )}
      {!listing && !error && <p role="status">Wczytuję…</p>}
      {listing && (
        <>
          {!listing.canEdit && (
            <p className="text-sm text-slate-500">
              Dostęp: podgląd statusu, dat i numerów wniosku.
            </p>
          )}
          {listing.cases.map((c, index) => {
            const process = listing.processes?.[c.case_id];
            const finished =
              !!process?.completedAt || process?.status === "sent";
            const date = (value: string) =>
              new Date(value).toLocaleString("pl-PL", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "Europe/Warsaw",
              });
            const progressPanel = (
              <GrantProgressPanel
                key={`${c.case_id}:${c.revision}`}
                initial={c}
                canEdit={listing.canEdit}
                startEditing={manualId === c.case_id}
                onChange={(value) => {
                  setManualId(null);
                  setListing((prev) =>
                    prev
                      ? {
                          ...prev,
                          cases: prev.cases.map((x) =>
                            x.case_id === value.case_id ? value : x,
                          ),
                        }
                      : prev,
                  );
                }}
              />
            );
            return (
              <section key={c.case_id} className={panel}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                      PME2 · Proces {listing.cases.length - index}
                    </p>
                    <h3 className="mt-2 text-lg font-bold">
                      {process?.saleNumber || "Dokumentacja dotacyjna"}
                    </h3>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Rozpoczęto {date(c.created_at)}
                    </p>
                    {process?.completedAt && (
                      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        Zakończono przygotowanie {date(process.completedAt)}
                      </p>
                    )}
                  </div>
                  {process && (
                    <span
                      className={`rounded-full px-3 py-1.5 text-sm font-medium ${finished ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}
                    >
                      {process.status === "sent"
                        ? "Wysłano do klienta"
                        : finished
                          ? "Przygotowanie zakończone"
                          : statusLabel[process.status] || "W przygotowaniu"}
                    </span>
                  )}
                </div>
                {listing.canEdit ? (
                  <>
                    <button
                      className={`${button} mt-5`}
                      disabled={busy}
                      onClick={() => void run(() => open(c.case_id))}
                    >
                      {process?.status === "sent"
                        ? "Otwórz dokumentację"
                        : finished
                          ? "Otwórz / edytuj dokumenty"
                          : "Wróć do kreatora"}{" "}
                      →
                    </button>
                    <details
                      className="mt-5"
                      open={manualId === c.case_id ? true : undefined}
                    >
                      <summary className="cursor-pointer py-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
                        Status, daty i numery wniosku
                      </summary>
                      <div className="mt-3">{progressPanel}</div>
                    </details>
                  </>
                ) : (
                  <div className="mt-5">{progressPanel}</div>
                )}
              </section>
            );
          })}
          {(!listing.cases.length || (listing.canEdit && showCreate)) && (
            <section ref={createSection} className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-bold">
                  {listing.canEdit
                    ? "Nowy proces PME2"
                    : "Brak wniosku o dotację"}
                </h3>
                {!!listing.cases.length && (
                  <button
                    className={secondary}
                    disabled={busy}
                    onClick={() => setShowCreate(false)}
                  >
                    Anuluj
                  </button>
                )}
              </div>
              {listing.canEdit ? (
                <>
                  <label className="mt-5 block font-medium">
                    Program
                    <select
                      className="mt-2 block w-full rounded-xl border border-slate-300 bg-white p-3 dark:bg-slate-900"
                      defaultValue="pme2"
                    >
                      <option value="pme2">
                        PME2 — Przydomowe Magazyny Energii
                      </option>
                    </select>
                  </label>
                  <label className="mt-5 block font-medium">
                    Sprzedaż / umowa
                    <select
                      className="mt-2 block w-full rounded-xl border border-slate-300 bg-white p-3 dark:bg-slate-900"
                      value={saleId}
                      onChange={(e) => setSaleId(e.target.value)}
                    >
                      <option value="">
                        {!source
                          ? "Wczytuję sprzedaże…"
                          : source.sales.length
                            ? "Wybierz sprzedaż"
                            : "Brak sprzedaży — dane z karty klienta"}
                      </option>
                      {source?.sales.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.contract_number ||
                            s.sale_public_id ||
                            `Sprzedaż #${s.public_id || s.id.slice(0, 8)}`}{" "}
                          {s.sale_date
                            ? `· ${new Date(s.sale_date).toLocaleDateString("pl-PL")}`
                            : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="mt-3 text-sm text-slate-500">
                    Przy przygotowaniu dokumentów dane pobierzemy automatycznie
                    ze sprzedaży.
                  </p>
                  <div className="mt-5 flex flex-wrap gap-3">
                    <button
                      className={button}
                      disabled={
                        busy || !source || (source.sales.length > 0 && !saleId)
                      }
                      onClick={() => void run(() => create(false))}
                    >
                      Rozpocznij kreator
                    </button>
                    <button
                      className={secondary}
                      disabled={busy}
                      onClick={() => void run(() => create(true))}
                    >
                      Dodaj wniosek złożony ręcznie
                    </button>
                  </div>
                  <p className="mt-3 text-sm text-slate-500">
                    Dla istniejącego wniosku wystarczy wpisać status, datę
                    złożenia i numery. Nie wymaga to generowania dokumentów.
                  </p>
                </>
              ) : (
                <p className="mt-2 text-slate-500">
                  Dla tego klienta nie dodano jeszcze informacji o wniosku.
                </p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
