"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import GrantConnection from "@/components/grants/GrantConnection";
import GrantEditor from "@/components/grants/GrantEditor";
import {
  grantApi,
  GrantApiError,
  panel,
  button,
  secondary,
  statusLabel,
  type GrantCase,
  type CaseSummary,
  type Delivery,
} from "@/components/grants/api";
import { GRANT_PROGRAMS } from "@/lib/grants/pme2";
type Client = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  building_number: string | null;
  postal_code: string | null;
  city: string | null;
  province: string | null;
  pesel: string | null;
  public_id: number | null;
};
type Source = {
  saleId: string | null;
  sales: {
    id: string;
    contract_number: string | null;
    sale_public_id: string | null;
    public_id: number | null;
    sale_date: string | null;
    installation_city: string | null;
  }[];
  data: Record<string, string>;
  warnings: string[];
  source: { copiedFields: string[] };
};
export default function GrantsPage() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [source, setSource] = useState<Source | null>(null),
    [saleId, setSaleId] = useState("");
  const [cases, setCases] = useState<CaseSummary[]>([]),
    [active, setActive] = useState<GrantCase | null>(null),
    [delivery, setDelivery] = useState<Delivery | null>(null),
    [query, setQuery] = useState(""),
    [clients, setClients] = useState<Client[]>([]),
    [selected, setSelected] = useState<Client | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [allowed, setAllowed] = useState(false),
    [searching, setSearching] = useState(false);
  const request = useRef(false);
  const reload = useCallback(async () => {
    const r = await grantApi<{ cases: CaseSummary[]; isAdmin: boolean }>("");
    setCases(r.cases);
    setAllowed(true);
    setIsAdmin(r.isAdmin);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    grantApi<{ cases: CaseSummary[]; isAdmin: boolean }>("", {
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted) {
          setCases(r.cases);
          setAllowed(true);
          setIsAdmin(r.isAdmin);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (query.trim().length < 2 || selected) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      grantApi<{ clients: Client[] }>(
        `/clients?q=${encodeURIComponent(query)}`,
        { signal: controller.signal },
      )
        .then((r) => {
          if (!controller.signal.aborted) setClients(r.clients);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    grantApi<Source>(`/prefill?clientId=${selected.id}`, {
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
  }, [selected]);
  function changeQuery(value: string) {
    setQuery(value);
    setSelected(null);
    setClients([]);
    setSearching(false);
    setSource(null);
    setSaleId("");
  }
  function selectClient(value: Client) {
    setSelected(value);
    setQuery(value.full_name || "Klient");
    setClients([]);
    setSearching(false);
    setSource(null);
    setSaleId("");
  }
  async function open(id: string) {
    const r = await grantApi<{ case: GrantCase; delivery: Delivery | null }>(
      `/${id}`,
    );
    setActive(r.case);
    setDelivery(r.delivery);
  }
  async function run(action: () => Promise<void>) {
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
      if (e instanceof GrantApiError && e.existingId) await open(e.existingId);
    } finally {
      setBusy(false);
      request.current = false;
    }
  }
  async function create() {
    if (!selected || !source) return;
    const r = await grantApi<{ case: GrantCase }>("", {
      method: "POST",
      body: JSON.stringify({
        clientId: selected.id,
        saleId: saleId || null,
        program: "pme2",
      }),
    });
    setActive(r.case);
    setDelivery(null);
    setSelected(null);
    setQuery("");
    await reload();
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-7">
      <header className="mb-8">
        <p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-700">
          Obsługa dofinansowań
        </p>
        <h1 className="mt-2 text-4xl font-bold tracking-tight">Dotacje</h1>
        <p className="mt-3 max-w-2xl text-slate-500">
          Od danych klienta do gotowego pakietu załączników. Dokumenty, folder
          OneDrive i wysyłka w jednym miejscu.
        </p>
        {isAdmin && <GrantConnection />}
      </header>
      {error && (
        <p
          role="alert"
          className="mb-5 rounded-2xl border border-red-300 bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {busy && !active && (
        <p role="status" className="mb-4 text-slate-500">
          Wczytuję…
        </p>
      )}
      {active ? (
        <GrantEditor
          key={active.id}
          initial={active}
          delivery={delivery}
          onChange={(c) =>
            setCases((prev) =>
              prev.map((x) =>
                x.id === c.id
                  ? {
                      ...x,
                      status: c.status,
                      updated_at: c.updated_at,
                      clientName: `${c.data.firstName} ${c.data.lastName}`,
                    }
                  : x,
              ),
            )
          }
          onBack={() => {
            setActive(null);
            void run(reload);
          }}
        />
      ) : allowed ? (
        <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold">Sprawy dotacyjne</h2>
              <button
                className={secondary}
                disabled={busy}
                onClick={() => void run(reload)}
              >
                Odśwież
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              Ostatnie 150 spraw, do których masz dostęp.
            </p>
            <div className="mt-5 divide-y divide-slate-200">
              {cases.map((c) => (
                <button
                  key={c.id}
                  disabled={busy}
                  onClick={() => void run(() => open(c.id))}
                  className="flex w-full flex-wrap items-center justify-between gap-3 py-5 text-left hover:text-emerald-700"
                >
                  <div>
                    <p className="font-semibold">
                      {c.clientName || "Dane do uzupełnienia"}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      PME2 ·{" "}
                      {new Date(c.updated_at).toLocaleDateString("pl-PL")}
                    </p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold">
                    {statusLabel[c.status]} →
                  </span>
                </button>
              ))}
            </div>
            {!cases.length && (
              <div className="py-16 text-center">
                <p className="text-lg font-semibold">
                  Przygotuj pierwszy pakiet dokumentów
                </p>
                <p className="mt-2 text-slate-500">
                  Wybierz program i klienta, aby rozpocząć.
                </p>
              </div>
            )}
          </section>
          <aside className={`${panel} lg:sticky lg:top-24`}>
            <h2 className="text-xl font-bold">Nowa sprawa</h2>
            <label
              htmlFor="grant-program"
              className="mt-6 block text-sm font-semibold"
            >
              Program
            </label>
            <select
              id="grant-program"
              className="mt-2 w-full rounded-xl border border-slate-300 bg-slate-50 p-3"
              defaultValue="pme2"
            >
              {GRANT_PROGRAMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500">
              {GRANT_PROGRAMS[0].description}
            </p>
            <label
              htmlFor="grant-client"
              className="mt-6 block text-sm font-semibold"
            >
              Klient z CRM
            </label>
            <input
              id="grant-client"
              value={query}
              onChange={(e) => {
                changeQuery(e.target.value);
              }}
              placeholder="Nazwisko, telefon lub e-mail"
              className="mt-2 w-full rounded-xl border border-slate-300 bg-slate-50 p-3"
            />
            <div aria-live="polite">
              {searching ? (
                <p className="mt-2 text-sm text-slate-500">Szukam…</p>
              ) : null}
              {clients.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    selectClient(c);
                  }}
                  className="mt-2 block w-full rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-100"
                >
                  <p className="font-semibold">{c.full_name}</p>
                  <p className="text-sm text-slate-500">
                    {c.phone} · {c.city}
                  </p>
                </button>
              ))}
            </div>
            {selected && !source && (
              <p role="status" className="mt-3 text-sm text-slate-500">
                Pobieram sprzedaże klienta…
              </p>
            )}
            {source && (
              <>
                <label
                  htmlFor="grant-sale"
                  className="mt-5 block text-sm font-semibold"
                >
                  Sprzedaż / umowa
                </label>
                <select
                  id="grant-sale"
                  value={saleId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSaleId(id);
                  }}
                  className="mt-2 w-full rounded-xl border border-slate-300 bg-slate-50 p-3"
                >
                  <option value="">
                    {source.sales.length
                      ? "Wybierz właściwą sprzedaż"
                      : "Brak dostępnej sprzedaży — dane z karty klienta"}
                  </option>
                  {source.sales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.contract_number ||
                        s.sale_public_id ||
                        s.public_id ||
                        s.id.slice(0, 8)}{" "}
                      ·{" "}
                      {s.sale_date
                        ? new Date(s.sale_date).toLocaleDateString("pl-PL")
                        : ""}{" "}
                      · {s.installation_city}
                    </option>
                  ))}
                </select>
                <p className="mt-3 text-sm text-emerald-700">
                  Dane klienta, adresy, PPE i dostępne parametry urządzeń
                  zostaną pobrane automatycznie. Możesz je sprawdzić i poprawić
                  w formularzu.
                </p>
              </>
            )}
            <button
              disabled={
                !selected ||
                !source ||
                (source.sales.length > 0 && !saleId) ||
                busy
              }
              className={`${button} mt-5 w-full`}
              onClick={() => void run(create)}
            >
              Rozpocznij sprawę
            </button>
          </aside>
        </div>
      ) : null}
    </main>
  );
}
