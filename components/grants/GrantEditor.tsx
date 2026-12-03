"use client";
import type { GrantAttorney } from "@/lib/grants/attorneys";
import Link from "next/link";
import GrantAddressField from "./GrantAddressField";
import {
  applyGrantContractCost,
  grantContractCost,
  editedGrantAddress,
} from "@/lib/grants/prefill";
import {
  GRANT_STEPS,
  grantStepForField,
  grantStepErrors,
} from "@/lib/grants/wizard";
import GrantInvoiceReview from "./GrantInvoiceReview";
import type { InvoiceAmounts } from "@/lib/grants/invoice-amounts";
import GrantAttachments from "./GrantAttachments";
import { hasSplitGrantFolders } from "@/lib/grants/folder-layout";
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
  const [step, setStep] = useState(initial.status === "draft" ? 0 : 5);
  const [pendingFiles, setPendingFiles] = useState(false);
  const [invoiceAmounts, setInvoiceAmounts] = useState<InvoiceAmounts | null>(
    null,
  );
  const stepHeading = useRef<HTMLHeadingElement>(null);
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
  const operation = useRef(false);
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
    if (!dirty && !pendingFiles) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, pendingFiles]);
  function accept(c: GrantCase) {
    setSaved(c);
    setData(normalizeGrantData(c.data));
    setContractSource(c.source_meta);
    onChange(c);
  }
  function goToStep(next: number) {
    setStep(next);
    requestAnimationFrame(() => {
      stepHeading.current?.focus({ preventScroll: true });
      stepHeading.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }
  function nextStep() {
    const invalid = grantStepErrors(data, step);
    if (Object.keys(invalid).length) {
      errors(
        new GrantApiError(
          "Sprawdź zaznaczone pola w tym kroku. W każdej chwili możesz zapisać wersję roboczą.",
          invalid,
        ),
      );
      return;
    }
    setError("");
    goToStep(step + 1);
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
      if (key) {
        setStep(grantStepForField(key));
        requestAnimationFrame(() =>
          document
            .getElementById(
              `grant-${["attorneyName", "attorneyPesel", "attorneyEmail"].includes(key) ? "attorneyId" : key}`,
            )
            ?.focus(),
        );
      }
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
              (!dirty && !pendingFiles) ||
              window.confirm(
                "Masz niezapisane zmiany lub niewysłane pliki. Opuścić kreator?",
              )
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
      <header className="rounded-3xl bg-slate-900 p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">
              DOTACJE · PME2
            </p>
            <h2 className="mt-2 text-2xl font-bold sm:text-3xl">
              Przygotuj dokumenty do dotacji
            </h2>
            <p className="mt-3 text-slate-300">
              {[data.firstName, data.lastName].filter(Boolean).join(" ") ||
                "Nowa sprawa"}
              {contractSource?.saleFolderName
                ? ` · ${contractSource.saleFolderName}`
                : ""}
            </p>
          </div>
          <Link
            className="rounded-xl border border-slate-600 px-4 py-3 text-sm font-medium hover:bg-slate-800"
            href={`/clients/${saved.client_id}`}
          >
            Karta klienta ↗
          </Link>
        </div>
        {saved.source_sale_id && (
          <p className="mt-5 border-t border-slate-700 pt-4 text-sm text-slate-300">
            Dane uzupełnione z umowy:{" "}
            <Link
              className="font-semibold text-emerald-300 underline"
              href={`/sales/${saved.source_sale_id}`}
            >
              {contractSource?.saleNumber || "Otwórz sprzedaż"}
            </Link>
            . Sprawdź je w kolejnych krokach.
          </p>
        )}
      </header>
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
          aria-label="Kroki kreatora dotacji"
          className={`${panel} min-w-0 lg:sticky lg:top-24`}
        >
          <p className="mb-4 text-xs font-bold uppercase tracking-widest text-slate-500">
            Twój postęp
          </p>
          <ol className="flex gap-2 overflow-x-auto pb-2 lg:block lg:space-y-2 lg:pb-0">
            {GRANT_STEPS.map((item, index) => {
              const missing = Object.keys(grantStepErrors(data, index)).length;
              const done =
                index === 0
                  ? !!saved.supporting_documents?.length
                  : index === 5
                    ? ready
                    : !missing;
              const hasError = Object.keys(fields).some(
                (key) => fields[key] && grantStepForField(key) === index,
              );
              return (
                <li key={item.short} className="shrink-0 lg:shrink">
                  <button
                    type="button"
                    disabled={!!busy}
                    aria-current={step === index ? "step" : undefined}
                    onClick={() => goToStep(index)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm transition-colors disabled:opacity-50 ${step === index ? "bg-emerald-700 font-semibold text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${step === index ? "bg-white/20" : hasError ? "bg-red-100 text-red-700" : done ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
                    >
                      {hasError ? "!" : done ? "✓" : index + 1}
                    </span>
                    <span>{item.short}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-5 hidden border-t border-slate-200 pt-4 text-xs leading-relaxed text-slate-500 lg:block">
            Możesz wracać do każdego kroku. „Zapisz roboczo” zachowa uzupełnione
            dane.
          </p>
        </nav>
        <div className="min-w-0 space-y-5">
          <div className="px-1">
            <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
              Krok {step + 1} z {GRANT_STEPS.length}
            </p>
            <h3
              ref={stepHeading}
              tabIndex={-1}
              className="mt-2 scroll-mt-24 text-2xl font-bold outline-none"
            >
              {GRANT_STEPS[step].title}
            </h3>
            <p className="mt-2 text-slate-500 dark:text-slate-400">
              {GRANT_STEPS[step].description}
            </p>
          </div>
          <div hidden={step !== 0}>
            <GrantAttachments
              c={saved}
              busy={!!busy}
              locked={locked}
              run={run}
              onPendingChange={setPendingFiles}
              onChange={(c) => {
                setSaved(c);
                setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
                onChange(c);
                setConfirmed(false);
                setInvoiceAmounts(null);
                setNotice(
                  "Zapisano załączniki. Możesz przejść do danych klienta.",
                );
              }}
            />
            <GrantInvoiceReview
              c={saved}
              busy={!!busy}
              locked={locked}
              run={run}
              result={invoiceAmounts}
              onResult={setInvoiceAmounts}
            />
          </div>
          {step === 3 &&
            invoiceAmounts &&
            invoiceAmounts.documentId ===
              saved.supporting_documents?.find((d) => d.kind === "invoices")
                ?.id && (
              <GrantInvoiceReview
                c={saved}
                busy={!!busy}
                locked={locked}
                run={run}
                result={invoiceAmounts}
                onResult={setInvoiceAmounts}
                storageType={data.storageType}
                onApply={(amount) => {
                  setData((current) => ({
                    ...current,
                    storageCost: amount,
                    storageCostMode: "manual",
                  }));
                  setFields((current) => ({ ...current, storageCost: "" }));
                  setConfirmed(false);
                  setNotice(
                    "Przeniesiono zatwierdzoną kwotę z faktury do kosztu kwalifikowanego.",
                  );
                }}
              />
            )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
            }}
            noValidate
            className="space-y-5"
          >
            {visible
              .filter((s) =>
                (GRANT_STEPS[step].sections as readonly string[]).includes(
                  s.id,
                ),
              )
              .map((s) => (
                <section
                  id={`section-${s.id}`}
                  key={s.id}
                  className={`${panel} scroll-mt-24`}
                >
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
                    {s.id === "storage"
                      ? "Parametry i rozliczenie"
                      : "Dane do dokumentów"}
                  </p>
                  <h3 className="mb-5 mt-1 text-xl font-bold">{s.title}</h3>
                  {s.description && (
                    <p className="mb-5 text-sm text-slate-500">
                      {s.description}
                    </p>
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
                          setFields((current) => ({
                            ...current,
                            attorneyId: "",
                          }));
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
                        Dane pochodzą z listy pełnomocników w panelu
                        administratora. Firma i NIP są stałe.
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
                        onClick={() =>
                          setShowAddressDetails(!showAddressDetails)
                        }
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
                            (f.key === "storageCost" &&
                              contractCost !== null &&
                              data.storageCostMode !== "manual"),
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
                            className={
                              f.type === "textarea" ? "md:col-span-2" : ""
                            }
                          >
                            <label
                              htmlFor={props.id}
                              className="text-sm font-semibold"
                            >
                              {f.label}
                              {f.required ? " *" : ""}
                              {saved.source_meta?.copiedFields?.includes(
                                f.key,
                              ) ? (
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
                                  f.type === "number"
                                    ? "text"
                                    : f.type || "text"
                                }
                                inputMode={
                                  f.type === "number" ? "decimal" : undefined
                                }
                                maxLength={f.max || 200}
                                autoComplete="off"
                              />
                            )}
                            {f.key === "storageCost" && !locked && (
                              <div className="mt-3 space-y-2">
                                <button
                                  type="button"
                                  disabled={!!busy}
                                  className="text-sm font-semibold text-emerald-700 underline underline-offset-4 dark:text-emerald-300"
                                  onClick={() => {
                                    setData((current) =>
                                      current.storageCostMode === "manual"
                                        ? applyGrantContractCost(
                                            {
                                              ...current,
                                              storageCostMode: "contract",
                                            },
                                            contractSource?.contractCosts,
                                          )
                                        : {
                                            ...current,
                                            storageCostMode: "manual",
                                          },
                                    );
                                    setConfirmed(false);
                                  }}
                                >
                                  {data.storageCostMode === "manual"
                                    ? "Przywróć kwotę z umowy"
                                    : "Odblokuj i popraw kwotę"}
                                </button>
                                {data.storageCostMode === "manual" && (
                                  <p className="text-sm text-amber-700 dark:text-amber-300">
                                    Kwota wpisana ręcznie. Sprawdź ją z fakturą
                                    końcową. Zmiana zakresu prac nie nadpisze
                                    tej kwoty.
                                  </p>
                                )}
                              </div>
                            )}
                            {f.key === "storageCost" &&
                              contractCost !== null && (
                                <p
                                  className={`mt-2 text-sm ${contractCost ? "text-emerald-700" : "text-amber-700"}`}
                                >
                                  {contractCost
                                    ? data.storageType === "set"
                                      ? `Z umowy: magazyn ${contractSource?.contractCosts?.storageGross} zł brutto + falownik ${contractSource?.contractCosts?.inverterGross} zł brutto.`
                                      : `Z umowy: magazyn ${contractSource?.contractCosts?.storageGross} zł brutto.`
                                    : "W umowie brakuje kwoty. Kliknij „Odblokuj i popraw kwotę” i wpisz ją z faktury."}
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
          </form>
          {step === 5 && (
            <>
              <section className={panel}>
                <h3 className="text-lg font-bold">Przed wygenerowaniem</h3>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[1, 2, 3, 4].map((index) => {
                    const count = Object.keys(
                      grantStepErrors(data, index),
                    ).length;
                    return (
                      <button
                        key={index}
                        type="button"
                        disabled={!!busy}
                        onClick={() => {
                          setFields(validateGrantData(data));
                          if (index === 2) setShowAddressDetails(true);
                          goToStep(index);
                        }}
                        className={`rounded-2xl border p-4 text-left ${count ? "border-amber-200 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100" : "border-emerald-200 bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100"}`}
                      >
                        <span className="font-semibold">
                          {GRANT_STEPS[index].short}
                        </span>
                        <span className="mt-1 block text-sm">
                          {count
                            ? `Pola do sprawdzenia: ${count} →`
                            : "✓ Dane kompletne · sprawdź"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <dl className="mt-5 grid gap-4 border-t border-slate-200 pt-5 sm:grid-cols-2">
                  <div>
                    <dt className="text-sm text-slate-500">
                      Zakres inwestycji
                    </dt>
                    <dd className="mt-1 font-semibold">
                      {data.storageType === "set"
                        ? "Magazyn + falownik"
                        : data.storageType === "storage"
                          ? "Magazyn energii"
                          : data.heatIncluded === "yes"
                            ? "Magazyn ciepła"
                            : "Do uzupełnienia"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-slate-500">
                      Koszt kwalifikowany brutto
                    </dt>
                    <dd className="mt-1 font-semibold">
                      {data.storageType !== "none" && data.storageCost
                        ? `${data.storageCost} zł`
                        : "—"}
                      {data.storageCostMode === "manual"
                        ? " · korekta ręczna"
                        : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-slate-500">
                      Załączniki dodatkowe
                    </dt>
                    <dd className="mt-1 font-semibold">
                      {saved.supporting_documents?.length || 0} z 6 sekcji{" "}
                      <button
                        type="button"
                        disabled={!!busy}
                        className="ml-2 text-emerald-700 underline"
                        onClick={() => goToStep(0)}
                      >
                        Sprawdź
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-sm text-slate-500">Pełnomocnik</dt>
                    <dd className="mt-1 font-semibold">
                      {data.attorneyName || "Do wybrania"}
                    </dd>
                  </div>
                </dl>
                {contractSource?.warnings?.map((warning) => (
                  <p
                    key={warning}
                    className="mt-3 text-sm text-amber-700 dark:text-amber-300"
                  >
                    {warning}
                  </p>
                ))}
                {!locked && (
                  <button
                    type="button"
                    className={`${button} mt-5`}
                    disabled={!!busy || pendingFiles}
                    onClick={() => void run("Generuję dokumenty…", generate)}
                  >
                    {ready
                      ? "Wygeneruj PDF ponownie"
                      : "Zapisz i wygeneruj dokumenty PDF"}
                  </button>
                )}
              </section>
              <section className={panel}>
                <h3 className="text-xl font-bold">Dokumenty i wysyłka</h3>
                <p className="mt-2 text-slate-500">
                  {hasSplitGrantFolders(saved)
                    ? "W folderze sprzedaży powstaną dwa osobne podfoldery. Klient otrzyma link wyłącznie do dokumentów do podpisu."
                    : "Folder klienta zawiera tylko trzy pliki PDF do podpisu: DNSH, protokół odbioru i pełnomocnictwo. Pozostałe dokumenty pozostają w CRM."}{" "}
                  Instrukcja jest załącznikiem do e-maila.
                </p>
                {hasSplitGrantFolders(saved) && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
                      <p className="font-semibold">Komplet dokumentów</p>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        Faktury, płatności, OSD, zdjęcia, karta produktu,
                        potwierdzenie rachunku i instrukcja. Tylko do użytku
                        wewnętrznego.
                      </p>
                    </div>
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950">
                      <p className="font-semibold">Dokumenty do podpisu</p>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        DNSH, protokół odbioru i pełnomocnictwo. Link dla
                        klienta z hasłem, bez dostępu do folderu SID i
                        pozostałych dokumentów.
                      </p>
                    </div>
                  </div>
                )}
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
                    Dane zostały zmienione. Kliknij „Zapisz i wygeneruj
                    dokumenty PDF”, aby zaktualizować pakiet.
                  </p>
                )}
                <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-3 dark:bg-slate-900">
                  <div>
                    <p className="text-xs uppercase text-slate-500">
                      {hasSplitGrantFolders(saved)
                        ? "Folder dokumentów do podpisu"
                        : "Folder klienta"}
                    </p>
                    <p className="mt-1 break-words font-semibold">
                      {delivery?.folder_name ||
                        "Folder nie został jeszcze utworzony"}
                      {hasSplitGrantFolders(saved) &&
                        delivery?.folder_name &&
                        " / Dokumenty do podpisu"}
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
                      Hasło do dokumentów — SMS
                    </p>
                    <p className="mt-1">{saved.data.phone || "—"}</p>
                  </div>
                </div>
                {delivery?.folder_url && (
                  <div className="my-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950">
                    <label
                      htmlFor="grant-folder-link"
                      className="text-sm font-semibold"
                    >
                      Link do folderu klienta
                    </label>
                    <input
                      id="grant-folder-link"
                      type="text"
                      readOnly
                      value={delivery.folder_url}
                      onFocus={(event) => event.currentTarget.select()}
                      className="mt-2 w-full min-w-0 rounded-xl border border-emerald-200 bg-white p-3 text-sm text-slate-800 dark:border-emerald-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <div className="mt-3 flex flex-wrap gap-3">
                      <a
                        href={delivery.folder_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={button}
                      >
                        Otwórz folder klienta ↗
                      </a>
                      <button
                        type="button"
                        className={secondary}
                        disabled={!!busy}
                        onClick={() =>
                          void run("Kopiuję link…", async () => {
                            try {
                              await navigator.clipboard.writeText(
                                delivery.folder_url!,
                              );
                              setNotice("Skopiowano link do folderu klienta.");
                            } catch {
                              throw new Error(
                                "Nie udało się skopiować linku. Zaznacz go w polu powyżej i skopiuj ręcznie.",
                              );
                            }
                          })
                        }
                      >
                        Kopiuj link
                      </button>
                    </div>
                    <p className="mt-3 text-sm text-emerald-900 dark:text-emerald-200">
                      To link do folderu tego klienta, zabezpieczony hasłem. Ten
                      sam link znajdzie się w wiadomości e-mail.
                    </p>
                    {(!delivery.folder_ready || !ready) && (
                      <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
                        Folder zawiera ostatnio przygotowany pakiet. Po zmianie
                        danych lub załączników przygotuj go ponownie przed
                        przekazaniem linku klientowi.
                      </p>
                    )}
                  </div>
                )}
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
                        void run(
                          "Przygotowuję folder i dokumenty…",
                          async () => {
                            try {
                              await grantApi(`/${saved.id}/prepare`, {
                                method: "POST",
                                body: JSON.stringify({
                                  version: saved.version,
                                  supportingRevision:
                                    saved.supporting_revision || 0,
                                }),
                              });
                              setNotice(
                                "Folder klienta został przygotowany i zabezpieczony hasłem. Dokumenty są w firmowym folderze. Nie wysłano e-maila ani SMS-a.",
                              );
                            } finally {
                              await refresh();
                            }
                          },
                        )
                      }
                    >
                      {busy ||
                        (delivery?.folder_name
                          ? "Zaktualizuj folder i dokumenty"
                          : "Przygotuj folder i dokumenty")}
                    </button>
                    <p className="mt-2 text-sm text-slate-500">
                      Zapisuje pliki w firmowym folderze klienta bez wysyłania
                      e-maila i SMS-a.
                    </p>
                  </div>
                )}
                {!!delivery?.extra_document_count && (
                  <div className="my-5 rounded-xl border border-amber-300 p-4">
                    <p className="mb-3 text-sm">
                      W folderze jest jeszcze {delivery.extra_document_count}{" "}
                      dodatkowych plików z wcześniejszego pakietu. Ich kopie
                      pozostaną w CRM. Porządkowanie nie wysyła e-maila ani
                      SMS-a.
                    </p>
                    <button
                      className={secondary}
                      disabled={!!busy}
                      onClick={() =>
                        void run("Porządkuję folder klienta…", async () => {
                          try {
                            await grantApi(`/${saved.id}/folder/cleanup`, {
                              method: "POST",
                              body: JSON.stringify({ version: saved.version }),
                            });
                            setNotice(
                              "W folderze pozostawiono tylko DNSH, protokół odbioru i pełnomocnictwo. Nie wysłano żadnych wiadomości.",
                            );
                          } finally {
                            await refresh();
                          }
                        })
                      }
                    >
                      Pozostaw tylko 3 dokumenty do podpisu
                    </button>
                  </div>
                )}
                {delivery && (
                  <div className="my-4 space-y-2 text-sm">
                    <p>
                      E-mail:{" "}
                      {delivery.email_state === "sent"
                        ? "przekazano do wysyłki"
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
                    {delivery.email_sent_at && (
                      <p>
                        E-mail — potwierdzenie serwera pocztowego:{" "}
                        {new Date(delivery.email_sent_at).toLocaleString(
                          "pl-PL",
                          { timeZone: "Europe/Warsaw" },
                        )}
                        .
                      </p>
                    )}
                    {delivery.sms_sent_at && (
                      <p>
                        SMS — potwierdzenie przyjęcia:{" "}
                        {new Date(delivery.sms_sent_at).toLocaleString(
                          "pl-PL",
                          { timeZone: "Europe/Warsaw" },
                        )}
                        .
                      </p>
                    )}
                    {delivery.email_sent_at && (
                      <p className="text-slate-500 dark:text-slate-400">
                        Przyjęcie e-maila do wysyłki nie potwierdza jeszcze
                        doręczenia ani odczytania. Szczegóły wysyłki zapisano w
                        historii kontaktów klienta.
                      </p>
                    )}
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
                        disabled={
                          GRANT_DELIVERY_PAUSED ||
                          !ready ||
                          pendingFiles ||
                          !!busy
                        }
                        onChange={(e) => setConfirmed(e.target.checked)}
                        className="mt-1 h-5 w-5 accent-emerald-700"
                      />
                      <span>
                        Sprawdziłem dokumenty, adres e-mail i numer telefonu
                        klienta. Chcę wysłać link i instrukcję e-mailem oraz
                        hasło SMS-em.
                      </span>
                    </label>
                    <button
                      className={button}
                      disabled={
                        GRANT_DELIVERY_PAUSED ||
                        !ready ||
                        pendingFiles ||
                        !confirmed ||
                        !!busy
                      }
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Wysłać dokumenty dotacyjne klientowi?\n\nE-mail z linkiem i instrukcją: ${saved.data.email}\nSMS z hasłem: ${saved.data.phone}\n\nWiadomości zostaną wysłane po potwierdzeniu. Już wysłane wiadomości nie będą wysyłane ponownie.`,
                          )
                        )
                          return;
                        void run("Przygotowuję folder i wysyłam…", async () => {
                          try {
                            await grantApi(`/${saved.id}/send`, {
                              method: "POST",
                              body: JSON.stringify({
                                version: saved.version,
                                supportingRevision:
                                  saved.supporting_revision || 0,
                                confirmed: true,
                              }),
                            });
                            setNotice(
                              "Wysłano klientowi link i instrukcję e-mailem oraz hasło SMS-em.",
                            );
                          } finally {
                            setConfirmed(false);
                            await onHistoryChange?.();
                            await refresh();
                          }
                        });
                      }}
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
            </>
          )}
          {pendingFiles && (
            <p
              role="status"
              className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
            >
              Wybrane pliki nie zostały jeszcze zapisane. W kroku „Dokumenty”
              kliknij „Zapisz PDF”, aby dołączyć je do pakietu.
            </p>
          )}
          <div className="sticky bottom-3 z-10 rounded-2xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-700 dark:bg-slate-900">
            <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:justify-between sm:gap-3">
              <button
                type="button"
                className={secondary}
                disabled={!!busy || step === 0}
                onClick={() => goToStep(step - 1)}
              >
                ← Wstecz
              </button>
              <div className="contents sm:flex sm:items-center sm:gap-3">
                {!locked && (
                  <button
                    type="button"
                    className={secondary}
                    disabled={!!busy || !dirty}
                    onClick={() =>
                      void run("Zapisuję…", async () => {
                        await save();
                        setNotice(
                          "Zapisano wersję roboczą. Możesz wrócić do niej później.",
                        );
                      })
                    }
                  >
                    Zapisz roboczo
                  </button>
                )}
                {step < 5 && (
                  <button
                    type="button"
                    className={`${button} col-span-2`}
                    disabled={!!busy}
                    onClick={nextStep}
                  >
                    {step === 0
                      ? "Dalej: dane klienta →"
                      : step === 4
                        ? "Przejdź do podsumowania →"
                        : "Dalej →"}
                  </button>
                )}
              </div>
            </div>
            <p
              role="status"
              className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400"
            >
              {busy ||
                (dirty
                  ? "Masz niezapisane zmiany"
                  : "Wszystkie zmiany zapisane")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
