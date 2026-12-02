"use client";
import type { GrantAttorney } from "@/lib/grants/attorneys";
import Link from "next/link";
import GrantAddressField from "./GrantAddressField";
import {
  applyGrantContractCost,
  grantContractCost,
  editedGrantAddress,
} from "@/lib/grants/prefill";
import GrantPassword from "./GrantPassword";
import GrantAttachments from "./GrantAttachments";
import { useEffect, useRef, useState } from "react";
import {
  GRANT_DELIVERY_PAUSED,
  GRANT_DELIVERY_PAUSED_MESSAGE,
} from "@/lib/grants/delivery-policy";
import {
  PME2_SECTIONS,
  validateGrantData,
  type GrantData,
  normalizeGrantData,
  hasGrantDataChanges,
} from "@/lib/grants/pme2";
import {
  grantApi,
  grantFetch,
  GrantApiError,
  statusLabel,
  panel,
  button,
  secondary,
  type GrantCase,
  type Delivery,
} from "./api";
export default function GrantEditor({
  initial,
  delivery: initialDelivery,
  onBack,
  onChange,
  onHistoryChange,
}: {
  initial: GrantCase;
  delivery: Delivery | null;
  onBack: () => void;
  onChange: (c: GrantCase) => void;
  onHistoryChange?: () => Promise<void>;
}) {
  const [saved, setSaved] = useState(initial),
    [data, setData] = useState<GrantData>(() =>
      normalizeGrantData(initial.data),
    ),
    [delivery, setDelivery] = useState(initialDelivery);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [fields, setFields] = useState<Record<string, string>>({}),
    [confirmed, setConfirmed] = useState(false);
  const [attorneys, setAttorneys] = useState<GrantAttorney[]>([]);
  const [attorneyError, setAttorneyError] = useState("");
  const [contractSource, setContractSource] = useState(initial.source_meta);
  const [sourceError, setSourceError] = useState("");
  const contractCost = grantContractCost(
    data.storageType,
    contractSource?.contractCosts,
  );
  const [showAddressDetails, setShowAddressDetails] = useState(() => {
    const initialData = normalizeGrantData(initial.data);
    return PME2_SECTIONS.find((s) => s.id === "location")!.fields.some(
      (f) =>
        f.required && (!f.when || f.when(initialData)) && !initialData[f.key],
    );
  });
  const operation = useRef(false),
    formRef = useRef<HTMLFormElement>(null);
  const dirty = hasGrantDataChanges(saved.data, data),
    locked = !["draft", "ready"].includes(saved.status);
  const ready =
    saved.generated_version === saved.version &&
    saved.documents.length === 3 &&
    saved.documents.every((d) => d.fileName.endsWith(".pdf")) &&
    !dirty;
  useEffect(() => {
    if (locked || !saved.source_sale_id) return;
    const controller = new AbortController();
    void grantApi<{ source: NonNullable<GrantCase["source_meta"]> }>(
      `/prefill?clientId=${saved.client_id}&saleId=${saved.source_sale_id}`,
      { signal: controller.signal },
    )
      .then(({ source }) => {
        if (controller.signal.aborted) return;
        setContractSource(source);
        setSourceError("");
        setData((current) =>
          applyGrantContractCost(current, source.contractCosts),
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setSourceError(
            e instanceof Error
              ? e.message
              : "Nie udało się odczytać danych umowy.",
          );
      });
    return () => controller.abort();
  }, [saved.id, saved.client_id, saved.source_sale_id, locked]);
  useEffect(() => {
    if (locked) return;
    const controller = new AbortController();
    void grantApi<{ attorneys: GrantAttorney[] }>("/attorneys", {
      signal: controller.signal,
    })
      .then(({ attorneys: list }) => {
        if (controller.signal.aborted) return;
        setAttorneys(list);
        setData((current) => {
          const person =
            list.find((a) => a.id === current.attorneyId) ||
            (!current.attorneyId && list.length === 1 ? list[0] : null);
          return person
            ? {
                ...current,
                attorneyId: person.id,
                attorneyName: person.name,
                attorneyPesel: person.pesel,
                attorneyEmail: person.email,
              }
            : current;
        });
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setAttorneyError(
            e instanceof Error
              ? e.message
              : "Nie udało się pobrać pełnomocników.",
          );
      });
    return () => controller.abort();
  }, [saved.id, locked]);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function accept(c: GrantCase) {
    setSaved(c);
    setData(normalizeGrantData(c.data));
    setContractSource(c.source_meta);
    onChange(c);
  }
  function errors(e: unknown) {
    setError(
      e instanceof Error ? e.message : "Nie udało się wykonać operacji.",
    );
    if (e instanceof GrantApiError) {
      setFields(e.fields || {});
      if (
        PME2_SECTIONS.find((s) => s.id === "location")!.fields.some(
          (f) => e.fields?.[f.key],
        )
      )
        setShowAddressDetails(true);
      const key = Object.keys(e.fields || {})[0];
      if (key)
        requestAnimationFrame(() =>
          document.getElementById(`grant-${key}`)?.focus(),
        );
    }
  }
  async function run(label: string, action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      errors(e);
    } finally {
      operation.current = false;
      setBusy("");
    }
  }
  async function save() {
    const result = await grantApi<{ case: GrantCase }>(`/${saved.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: saved.version, data }),
    });
    accept(result.case);
    setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
    setFields({});
    return result.case;
  }
  async function generate() {
    const invalid = validateGrantData(data);
    if (Object.keys(invalid).length)
      throw new GrantApiError(
        "Uzupełnij zaznaczone pola przed generowaniem.",
        invalid,
      );
    const current = dirty ? await save() : saved;
    const r = await grantApi<{ case: GrantCase }>(`/${saved.id}/generate`, {
      method: "POST",
      body: JSON.stringify({ version: current.version }),
    });
    accept(r.case);
    setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
    setNotice(
      "Pakiet PDF jest gotowy. Pobierz i sprawdź dokumenty przed wysyłką.",
    );
  }
  async function refresh() {
    const r = await grantApi<{ case: GrantCase; delivery: Delivery | null }>(
      `/${saved.id}`,
    );
    accept(r.case);
    setDelivery(r.delivery);
  }
  async function download(id: string, fileName: string) {
    const r = await grantFetch(`/${saved.id}/documents/${id}`);
    if (!r.ok) {
      const e = await r.json();
      throw new Error(e.error);
    }
    const url = URL.createObjectURL(await r.blob()),
      a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const visible = PME2_SECTIONS.map((s) => ({
    ...s,
    fields: s.fields.filter((f) => !f.hidden && (!f.when || f.when(data))),
  })).filter((s) => s.fields.length);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          className={secondary}
          disabled={!!busy}
          onClick={() => {
            if (
              !dirty ||
              window.confirm("Masz niezapisane zmiany. Opuścić formularz?")
            )
              onBack();
          }}
        >
          ← Powrót do wniosku
        </button>
        <span className="rounded-full bg-emerald-100 px-4 py-2 text-sm font-semibold text-emerald-900">
          Pakiet dokumentów · {statusLabel[saved.status]}
        </span>
      </div>
      <div className={panel}>
        <h2 className="text-2xl font-bold">
          {data.firstName} {data.lastName || "Nowa sprawa"}
        </h2>
        <p className="mt-2 text-slate-500">
          Wypełnij dane z dokumentów klienta i instalacji. Pola oznaczone * są
          wymagane do wygenerowania pakietu.
        </p>
        <Link
          className="mt-3 inline-block font-semibold text-emerald-700"
          href={`/clients/${saved.client_id}`}
        >
          Otwórz kartę klienta ↗
        </Link>
        {saved.source_sale_id && (
          <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            <p>
              Pobrano {saved.source_meta?.copiedFields?.length || 0} pól z CRM
              dla sprzedaży{" "}
              <Link
                className="underline"
                href={`/sales/${saved.source_sale_id}`}
              >
                {saved.source_meta?.saleNumber || "Otwórz sprzedaż"} ↗
              </Link>
              . Sprawdź dane przed wygenerowaniem dokumentów.
            </p>
            {saved.source_meta?.warnings?.map((w) => (
              <p className="mt-2" key={w}>
                {w}
              </p>
            ))}
          </div>
        )}
      </div>
      {sourceError && (
        <p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-900">
          {sourceError} Odśwież formularz, aby pobrać kwoty i adresy z umowy.
        </p>
      )}
      <div role="alert" aria-live="assertive">
        {error && (
          <p className="rounded-2xl border border-red-300 bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200">
            {error}
          </p>
        )}
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-2xl bg-emerald-100 p-4 text-emerald-900"
        >
          {notice}
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav
          aria-label="Sekcje formularza"
          className={`${panel} lg:sticky lg:top-24`}
        >
          <ol className="flex flex-wrap gap-2 lg:block lg:space-y-3">
            {visible.map((s, i) => (
              <li key={s.id}>
                <a
                  href={`#section-${s.id}`}
                  className="text-sm hover:text-emerald-700"
                >
                  {String(i + 1).padStart(2, "0")} · {s.title}
                  {s.fields.some((f) => fields[f.key]) ? (
                    <span className="ml-2 text-red-600">!</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <form
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            void run("Zapisuję…", async () => {
              await save();
              setNotice("Zapisano roboczą wersję sprawy.");
            });
          }}
          noValidate
          className="min-w-0 space-y-5"
        >
          {visible.map((s, i) => (
            <section
              id={`section-${s.id}`}
              key={s.id}
              className={`${panel} scroll-mt-24`}
            >
              <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
                Sekcja {i + 1}
              </p>
              <h3 className="mb-5 mt-1 text-xl font-bold">{s.title}</h3>
              {s.description && (
                <p className="mb-5 text-sm text-slate-500">{s.description}</p>
              )}
              {s.id === "attorney" && !locked && (
                <div className="mb-5">
                  <label
                    htmlFor="grant-attorneyId"
                    className="text-sm font-semibold"
                  >
                    Pełnomocnik *
                  </label>
                  <select
                    id="grant-attorneyId"
                    value={data.attorneyId || ""}
                    disabled={!!busy}
                    aria-invalid={!!fields.attorneyId}
                    className={`mt-2 min-h-12 w-full rounded-xl border bg-slate-50 p-3 dark:bg-slate-950 ${fields.attorneyId ? "border-red-500" : "border-slate-300"}`}
                    onChange={(event) => {
                      const person = attorneys.find(
                        (a) => a.id === event.target.value,
                      );
                      setData((current) => ({
                        ...current,
                        attorneyId: person?.id || "",
                        attorneyName: person?.name || "",
                        attorneyPesel: person?.pesel || "",
                        attorneyEmail: person?.email || "",
                      }));
                      setConfirmed(false);
                      setFields((current) => ({ ...current, attorneyId: "" }));
                    }}
                  >
                    <option value="">Wybierz pełnomocnika…</option>
                    {attorneys.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {a.email}
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-sm text-slate-500">
                    Dane pochodzą z listy pełnomocników w panelu administratora.
                    Firma i NIP są stałe.
                  </p>
                  {(attorneyError || fields.attorneyId) && (
                    <p role="alert" className="mt-2 text-sm text-red-600">
                      {attorneyError || fields.attorneyId}
                    </p>
                  )}
                </div>
              )}
              {s.id === "location" && (
                <div className="mb-5">
                  <p className="text-sm text-slate-500">
                    Dane adresowe są pobierane z wybranego adresu montażu.
                    Uzupełnij brakujące informacje wymagane we wzorach
                    dokumentów.
                  </p>
                  <button
                    type="button"
                    className={`${secondary} mt-3`}
                    onClick={() => setShowAddressDetails(!showAddressDetails)}
                    aria-expanded={showAddressDetails}
                  >
                    {showAddressDetails
                      ? "Zwiń szczegóły adresu"
                      : "Edytuj szczegóły adresu"}
                  </button>
                </div>
              )}
              <div className="grid gap-5 md:grid-cols-2">
                {s.fields
                  .filter(
                    (f) =>
                      f.key !== "attorneyId" &&
                      (s.id !== "location" || showAddressDetails),
                  )
                  .map((f) => {
                    const props = {
                      id: `grant-${f.key}`,
                      name: f.key,
                      value: data[f.key] || "",
                      disabled:
                        locked ||
                        !!busy ||
                        !!f.readonly ||
                        (f.key === "storageCost" && contractCost !== null),
                      "aria-invalid": !!fields[f.key],
                      "aria-describedby": fields[f.key]
                        ? `error-${f.key}`
                        : f.hint
                          ? `hint-${f.key}`
                          : undefined,
                      onChange: (
                        e: React.ChangeEvent<
                          | HTMLInputElement
                          | HTMLSelectElement
                          | HTMLTextAreaElement
                        >,
                      ) => {
                        const value = e.target.value;
                        setData((d) =>
                          f.key === "storageType"
                            ? applyGrantContractCost(
                                { ...d, storageType: value },
                                contractSource?.contractCosts,
                              )
                            : { ...d, [f.key]: value },
                        );
                        setFields((prev) => ({ ...prev, [f.key]: "" }));
                        setConfirmed(false);
                      },
                      className: `mt-2 min-h-12 w-full rounded-xl border bg-slate-50 px-3 py-3 text-base outline-none focus:ring-2 focus:ring-emerald-600 dark:bg-slate-950 ${fields[f.key] ? "border-red-500 ring-1 ring-red-500" : "border-slate-300"}`,
                    };
                    return (
                      <div
                        key={f.key}
                        className={f.type === "textarea" ? "md:col-span-2" : ""}
                      >
                        <label
                          htmlFor={props.id}
                          className="text-sm font-semibold"
                        >
                          {f.label}
                          {f.required ? " *" : ""}
                          {saved.source_meta?.copiedFields?.includes(f.key) ? (
                            <span className="ml-2 text-xs font-normal text-emerald-700">
                              z CRM
                            </span>
                          ) : null}
                        </label>
                        {s.id === "addresses" ? (
                          <GrantAddressField
                            id={props.id}
                            value={props.value}
                            choices={contractSource?.addressChoices || []}
                            disabled={locked || !!busy}
                            invalid={!!fields[f.key]}
                            describedBy={props["aria-describedby"]}
                            onChange={(value, choice) => {
                              if (f.key === "installationAddress")
                                setShowAddressDetails(true);
                              setData((current) => ({
                                ...current,
                                [f.key]: value,
                                ...(f.key === "installationAddress"
                                  ? choice?.location ||
                                    editedGrantAddress(value)
                                  : {}),
                              }));
                              setFields((current) => ({
                                ...current,
                                [f.key]: "",
                              }));
                              setConfirmed(false);
                            }}
                          />
                        ) : f.type === "select" ? (
                          <select {...props}>
                            <option value="">Wybierz…</option>
                            {f.options?.map(([v, l]) => (
                              <option key={v} value={v}>
                                {l}
                              </option>
                            ))}
                          </select>
                        ) : f.type === "textarea" ? (
                          <textarea
                            {...props}
                            rows={5}
                            maxLength={f.max || 4000}
                          />
                        ) : (
                          <input
                            {...props}
                            type={
                              f.type === "number" ? "text" : f.type || "text"
                            }
                            inputMode={
                              f.type === "number" ? "decimal" : undefined
                            }
                            maxLength={f.max || 200}
                            autoComplete="off"
                          />
                        )}
                        {f.key === "storageCost" && contractCost !== null && (
                          <p
                            className={`mt-2 text-sm ${contractCost ? "text-emerald-700" : "text-amber-700"}`}
                          >
                            {contractCost
                              ? data.storageType === "set"
                                ? `Z umowy: magazyn ${contractSource?.contractCosts?.storageGross} zł brutto + falownik ${contractSource?.contractCosts?.inverterGross} zł brutto.`
                                : `Z umowy: magazyn ${contractSource?.contractCosts?.storageGross} zł brutto.`
                              : "Uzupełnij w sprzedaży kwotę brutto magazynu oraz — dla zestawu — falownika, a następnie odśwież formularz."}
                          </p>
                        )}
                        {f.hint && (
                          <p
                            id={`hint-${f.key}`}
                            className="mt-1 text-xs text-slate-500"
                          >
                            {f.hint}
                          </p>
                        )}
                        {fields[f.key] && (
                          <p
                            id={`error-${f.key}`}
                            className="mt-1 text-sm font-medium text-red-600 dark:text-red-300"
                          >
                            {fields[f.key]}
                          </p>
                        )}
                      </div>
                    );
                  })}
              </div>
            </section>
          ))}
          {!locked && (
            <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-lg">
              <button
                type="submit"
                disabled={!!busy || !dirty}
                className={secondary}
              >
                Zapisz roboczo
              </button>
              <button
                type="button"
                className={button}
                disabled={!!busy}
                onClick={() => void run("Generuję dokumenty…", generate)}
              >
                Generuj dokumenty
              </button>
              <span role="status" className="text-sm text-slate-500">
                {busy || (dirty ? "Niezapisane zmiany" : "Zapisano")}
              </span>
            </div>
          )}
        </form>
      </div>
      <GrantAttachments
        c={saved}
        busy={!!busy}
        locked={locked}
        run={run}
        onChange={(c) => {
          setSaved(c);
          setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
          onChange(c);
          setConfirmed(false);
          setNotice("Zaktualizowano załączniki.");
        }}
      />
      <section className={panel}>
        <h3 className="text-xl font-bold">Dokumenty i wysyłka</h3>
        <p className="mt-2 text-slate-500">
          DNSH, protokół odbioru i pełnomocnictwo. Po wysłaniu klient otrzyma
          pliki PDF oraz instrukcję podpisania.
        </p>
        <div className="my-5 flex flex-wrap gap-3">
          {saved.documents.map((d) => (
            <button
              key={d.id}
              className={secondary}
              disabled={!!busy || !ready}
              onClick={() =>
                void run("Pobieram…", () => download(d.id, d.fileName))
              }
            >
              ↓ {d.name}
            </button>
          ))}
        </div>
        {dirty && (
          <p className="mb-4 text-amber-700 dark:text-amber-300">
            Dane zostały zmienione. Zapisz je i wygeneruj dokumenty ponownie.
          </p>
        )}
        <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-3">
          <div>
            <p className="text-xs uppercase text-slate-500">Folder klienta</p>
            <p className="mt-1 break-words font-semibold">
              {delivery?.folder_name || "Folder nie został jeszcze utworzony"}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {delivery?.folder_ready && ready
                ? "Dokumenty aktualne · ochrona hasłem sprawdzona"
                : delivery?.folder_name
                  ? "Dokumenty wymagają przygotowania lub sprawdzenia"
                  : contractSource?.saleFolderName
                    ? `Planowana nazwa: ${contractSource.saleFolderName}`
                    : "Folder wymaga powiązania sprawy ze sprzedażą SID."}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase text-slate-500">
              Link i instrukcja — e-mail
            </p>
            <p className="mt-1 break-all">{saved.data.email || "—"}</p>
          </div>
          <div>
            <p className="text-xs uppercase text-slate-500">
              Hasło do OneDrive — SMS
            </p>
            <p className="mt-1">{saved.data.phone || "—"}</p>
          </div>
        </div>
        {saved.status !== "sent" && (
          <div className="my-5">
            <button
              className={button}
              disabled={
                !!busy ||
                !ready ||
                !["ready", "attention"].includes(saved.status)
              }
              onClick={() =>
                void run("Przygotowuję folder i dokumenty…", async () => {
                  try {
                    await grantApi(`/${saved.id}/prepare`, {
                      method: "POST",
                      body: JSON.stringify({
                        version: saved.version,
                        supportingRevision: saved.supporting_revision || 0,
                      }),
                    });
                    setNotice(
                      "Folder klienta został przygotowany i zabezpieczony hasłem. Dokumenty są na OneDrive. Nie wysłano e-maila ani SMS-a.",
                    );
                  } finally {
                    await refresh();
                  }
                })
              }
            >
              {busy ||
                (delivery?.folder_name
                  ? "Zaktualizuj folder i dokumenty"
                  : "Przygotuj folder i dokumenty")}
            </button>
            <p className="mt-2 text-sm text-slate-500">
              Zapisuje pliki na OneDrive bez wysyłania e-maila i SMS-a.
            </p>
          </div>
        )}
        <GrantPassword
          key={`${saved.id}-${delivery?.prepared_at || ""}`}
          caseId={saved.id}
        />
        {delivery?.folder_name &&
          dirty &&
          saved.generated_version === saved.version &&
          saved.status === "ready" && (
            <button
              type="button"
              className={`${secondary} mt-3`}
              disabled={!!busy}
              onClick={() =>
                void run("Sprawdzam zabezpieczenia…", async () => {
                  await grantApi(`/${saved.id}/prepare`, {
                    method: "POST",
                    body: JSON.stringify({
                      version: saved.version,
                      supportingRevision: saved.supporting_revision || 0,
                    }),
                  });
                  const result = await grantApi<{ delivery: Delivery | null }>(
                    `/${saved.id}`,
                  );
                  setDelivery(result.delivery);
                  setNotice(
                    "Zabezpieczenia zapisanego pakietu zostały sprawdzone. Niezapisane zmiany formularza nie zostały przeniesione do dokumentów. Nie wysłano wiadomości.",
                  );
                })
              }
            >
              Sprawdź zabezpieczenia zapisanego pakietu
            </button>
          )}
        {delivery && (
          <div className="my-4 space-y-2 text-sm">
            <p>
              E-mail:{" "}
              {delivery.email_state === "sent"
                ? "wysłano"
                : delivery.email_state === "new"
                  ? "oczekuje"
                  : "wymaga sprawdzenia"}{" "}
              · SMS:{" "}
              {delivery.sms_state === "sent"
                ? "wysłano"
                : delivery.sms_state === "new"
                  ? "oczekuje"
                  : "wymaga sprawdzenia"}
            </p>
            {delivery.last_error && (
              <p className="text-amber-700 dark:text-amber-300">
                {delivery.last_error}
              </p>
            )}
          </div>
        )}
        {saved.status !== "sent" && (
          <>
            {GRANT_DELIVERY_PAUSED && (
              <p
                role="status"
                className="my-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
              >
                {GRANT_DELIVERY_PAUSED_MESSAGE}
              </p>
            )}
            <label className="my-5 flex items-start gap-3">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={GRANT_DELIVERY_PAUSED || !ready || !!busy}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-1 h-5 w-5 accent-emerald-700"
              />
              <span>
                Sprawdziłem dokumenty, adres e-mail i numer telefonu klienta.
              </span>
            </label>
            <button
              className={button}
              disabled={GRANT_DELIVERY_PAUSED || !ready || !confirmed || !!busy}
              onClick={() =>
                void run("Przygotowuję folder i wysyłam…", async () => {
                  try {
                    await grantApi(`/${saved.id}/send`, {
                      method: "POST",
                      body: JSON.stringify({
                        version: saved.version,
                        supportingRevision: saved.supporting_revision || 0,
                        confirmed: true,
                      }),
                    });
                    setNotice(
                      "Wysłano klientowi link i instrukcję e-mailem oraz hasło SMS-em.",
                    );
                  } finally {
                    await onHistoryChange?.();
                    await refresh();
                  }
                })
              }
            >
              {GRANT_DELIVERY_PAUSED
                ? "Wysyłka wstrzymana"
                : busy || "Wyślij do klienta"}
            </button>
          </>
        )}
        {locked && (
          <button
            className={`${secondary} ml-3`}
            disabled={!!busy}
            onClick={() => void run("Odświeżam…", refresh)}
          >
            Odśwież status
          </button>
        )}
      </section>
    </div>
  );
}
