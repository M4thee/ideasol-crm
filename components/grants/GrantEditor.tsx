"use client";
import type { GrantAttorney } from "@/lib/grants/attorneys";
import Link from "next/link";
import GrantDocumentPreview from "./GrantDocumentPreview";
import GrantReturnedDocuments from "./GrantReturnedDocuments";
import GrantCollectionRequest from "./GrantCollectionRequest";
import GrantWorkflowChoice from "./GrantWorkflowChoice";
import { signatureWorkflowError } from "@/lib/grants/workflow";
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
  OSD_FIELDS,
} from "@/lib/grants/wizard";
import GrantInvoiceReview from "./GrantInvoiceReview";
import type { InvoiceAmounts } from "@/lib/grants/invoice-amounts";
import GrantAttachments from "./GrantAttachments";
import { ATTACHMENT_SECTIONS } from "@/lib/grants/attachment-spec";
import {
  GrantWelcome,
  GrantProcessing,
  GrantDocumentIcon,
} from "./GrantWizardPresentation";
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
  const [welcome, setWelcome] = useState(
    initial.status === "draft" &&
      initial.version === 1 &&
      !initial.supporting_documents?.length,
  );
  const [attachmentIndex, setAttachmentIndex] = useState(0);
  const [previewDocumentId, setPreviewDocumentId] = useState<string | null>(
    null,
  );
  const [finishing, setFinishing] = useState("");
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
  const workflowMode = data.workflowMode || (locked ? "signatures" : "");
  const collectionOnly = workflowMode === "collection";
  const osdRequested = !!saved.client_document_requests?.includes("osd");
  const waitingForOsd =
    osdRequested &&
    Object.keys(validateGrantData(data)).some(
      (key) => OSD_FIELDS.has(key) && !data[key],
    );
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
    setWelcome(false);
    setStep(next);
    setNotice("");
    requestAnimationFrame(() => {
      stepHeading.current?.focus({ preventScroll: true });
      stepHeading.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }
  function nextStep() {
    const invalid = grantStepErrors(data, step, saved.client_document_requests);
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
    void run("Zapisuję dane…", async () => {
      if (dirty && !locked) await save();
      goToStep(step + 1);
    });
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
        setStep(collectionOnly ? 5 : grantStepForField(key));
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
  async function save(formData = data) {
    const result = await grantApi<{ case: GrantCase }>(`/${saved.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: saved.version, data: formData }),
    });
    accept(result.case);
    setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
    setFields({});
    return result.case;
  }
  async function generate() {
    const modeError = signatureWorkflowError({ data, status: saved.status });
    if (modeError) throw new GrantApiError(modeError);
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
    return r.case;
  }
  async function resetFiles() {
    const result = await grantApi<{ case: GrantCase }>(
      `/${saved.id}/attachments`,
      {
        method: "POST",
        body: JSON.stringify({
          action: "reset",
          version: saved.version,
          revision: saved.supporting_revision || 0,
        }),
      },
    );
    setSaved(result.case);
    onChange(result.case);
    setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
    setConfirmed(false);
    setInvoiceAmounts(null);
    setAttachmentIndex(0);
    goToStep(0);
    setNotice("Usunięto wgrane pliki z tego procesu. Możesz dodać nowe.");
  }
  async function finish() {
    const modeError = signatureWorkflowError({ data, status: saved.status });
    if (modeError) throw new GrantApiError(modeError);
    let preparing = false;
    try {
      setFinishing("Przygotowuję dokumenty do podpisu…");
      const current = ready ? saved : await generate();
      preparing = true;
      setFinishing("Przygotowuję dokumenty klienta…");
      await grantApi(`/${current.id}/prepare`, {
        method: "POST",
        body: JSON.stringify({
          version: current.version,
          supportingRevision: current.supporting_revision || 0,
        }),
      });
      setNotice("Dokumenty gotowe. Sprawdź je przed wysłaniem klientowi.");
    } finally {
      setFinishing("");
      if (preparing) await refresh();
    }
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
    <div className="mx-auto max-w-4xl space-y-6 text-slate-900 dark:text-slate-100">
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
          ← Lista procesów
        </button>
        <span className="rounded-full bg-emerald-100 px-4 py-2 text-sm font-semibold text-emerald-900">
          Pakiet dokumentów · {statusLabel[saved.status]}
        </span>
      </div>
      {!welcome &&
        !locked &&
        !!saved.supporting_documents?.length &&
        (step === 0 || step === 5) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-950">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Możesz wymienić dokumenty lub dodać je od początku.
            </p>
            <button
              type="button"
              disabled={!!busy || pendingFiles}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950"
              onClick={() => {
                if (
                  window.confirm(
                    "Usunąć wszystkie wgrane załączniki z tego procesu i dodać je od początku? Dane formularza zostaną zachowane.",
                  )
                )
                  void run("Usuwam wgrane pliki…", resetFiles);
              }}
            >
              Usuń wszystkie wgrane pliki
            </button>
          </div>
        )}
      {locked && (
        <p className="rounded-2xl bg-slate-100 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          Wysyłka tego pakietu została rozpoczęta. Aby przygotować nowe
          dokumenty, wróć do listy i rozpocznij nowy proces.
        </p>
      )}
      {!welcome && (
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-700">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-300">
              KREATOR DOKUMENTACJI PME2
            </p>
            <p className="mt-2 text-lg font-semibold">
              {[data.firstName, data.lastName].filter(Boolean).join(" ") ||
                "Nowa sprawa"}
              <span className="ml-3 text-sm font-normal text-slate-500">
                {contractSource?.saleFolderName}
              </span>
            </p>
          </div>
          <Link
            className="text-sm font-medium text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-300"
            href={`/clients/${saved.client_id}`}
          >
            Karta klienta ↗
          </Link>
        </header>
      )}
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
      {!locked && (
        <GrantWorkflowChoice
          value={workflowMode}
          disabled={!!busy || pendingFiles}
          onSelect={(mode) =>
            void run("Zapisuję wybór…", async () => {
              await save({ ...data, workflowMode: mode });
              setConfirmed(false);
              setPreviewDocumentId(null);
              setAttachmentIndex(0);
              goToStep(0);
            })
          }
        />
      )}
      {!workflowMode ? null : welcome ? (
        <GrantWelcome
          collectionOnly={collectionOnly}
          disabled={!!busy}
          onNext={() => {
            setAttachmentIndex(0);
            goToStep(0);
          }}
        />
      ) : (
        <>
          <nav
            aria-label="Etapy kreatora"
            className={`grid ${collectionOnly ? "grid-cols-2" : "grid-cols-3"} gap-2 rounded-2xl bg-slate-100 p-2 dark:bg-slate-900`}
          >
            {(collectionOnly
              ? ["Załączniki", "Podsumowanie i wysyłka"]
              : ["Załączniki", "Dane do dokumentów", "Podsumowanie"]
            ).map((title, index) => {
              const active =
                step === 0 ? 0 : collectionOnly ? 1 : step === 5 ? 2 : 1;
              return (
                <button
                  key={title}
                  type="button"
                  disabled={!!busy || pendingFiles}
                  aria-current={active === index ? "step" : undefined}
                  onClick={() =>
                    goToStep(
                      index === 0
                        ? 0
                        : collectionOnly
                          ? 5
                          : index === 1
                            ? 1
                            : 5,
                    )
                  }
                  className={`flex flex-col items-center justify-center gap-2 rounded-xl px-2 py-3 text-xs font-medium sm:flex-row sm:text-sm ${active === index ? "bg-white text-emerald-800 shadow-sm dark:bg-slate-800 dark:text-emerald-200" : "text-slate-500 dark:text-slate-400"} disabled:opacity-50`}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${active === index ? "bg-emerald-700 text-white" : "border border-slate-300 dark:border-slate-600"}`}
                  >
                    {index + 1}
                  </span>
                  {title}
                </button>
              );
            })}
          </nav>
          <div className="min-w-0 space-y-5">
            <div className="pt-3">
              <div className="flex items-center justify-between gap-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>
                  {step === 0
                    ? `Załącznik ${attachmentIndex + 1} z 6`
                    : step === 5
                      ? "Ostatni krok"
                      : `Sprawdź dane · ${step} z 4`}
                </span>
                <span>
                  {step === 0
                    ? attachmentIndex + 1
                    : collectionOnly
                      ? 7
                      : step + 6}{" "}
                  / {collectionOnly ? 7 : 11}
                </span>
              </div>
              <div
                className="mt-3 h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all"
                  style={{
                    width: `${((step === 0 ? attachmentIndex + 1 : collectionOnly ? 7 : step + 6) / (collectionOnly ? 7 : 11)) * 100}%`,
                  }}
                />
              </div>
              <h3
                ref={stepHeading}
                tabIndex={-1}
                className="mt-7 scroll-mt-24 text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
              >
                {step === 0
                  ? ATTACHMENT_SECTIONS[attachmentIndex].title
                  : collectionOnly
                    ? "Sprawdź braki i wyślij link"
                    : GRANT_STEPS[step].title}
              </h3>
              {step > 0 && (
                <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
                  {collectionOnly
                    ? "Klient otrzyma wyłącznie prośbę o zaznaczone załączniki. Dokumenty do podpisu przygotujesz po uzupełnieniu danych."
                    : GRANT_STEPS[step].description}
                </p>
              )}
            </div>
            {collectionOnly && step === 5 && !locked && (
              <GrantCollectionRequest
                key={`${saved.id}:${(saved.client_document_requests || []).join(",")}`}
                requested={saved.client_document_requests || []}
                delivery={delivery}
                email={data.email}
                phone={data.phone}
                busy={!!busy || pendingFiles}
                onContact={(key, value) =>
                  setData((current) => ({ ...current, [key]: value }))
                }
                onSend={() =>
                  void run(
                    "Wysyłam link do uzupełnienia dokumentów…",
                    async () => {
                      const current = dirty ? await save() : saved;
                      try {
                        await grantApi(`/${current.id}/collect`, {
                          method: "POST",
                          body: JSON.stringify({
                            version: current.version,
                            supportingRevision: current.supporting_revision,
                            confirmed: true,
                          }),
                        });
                        setNotice(
                          "Wysłano klientowi link do uzupełnienia dokumentów.",
                        );
                        await onHistoryChange?.();
                      } finally {
                        await refresh();
                      }
                    },
                  )
                }
              />
            )}
            {step === 0 && delivery?.portal_mode === "collection" && (
              <GrantReturnedDocuments
                caseId={saved.id}
                documents={[]}
                uploads={
                  saved.received_documents || delivery.received_documents || []
                }
                version={saved.version}
                canUpload={!busy}
                requestedDocuments={delivery.requested_documents || []}
                expiresAt={delivery.portal_expires_at}
                onRefresh={refresh}
              />
            )}
            <div hidden={step !== 0}>
              <GrantAttachments
                c={saved}
                index={attachmentIndex}
                busy={!!busy}
                locked={locked}
                run={run}
                onPendingChange={setPendingFiles}
                onBack={() => {
                  if (attachmentIndex === 0) setWelcome(true);
                  else {
                    setAttachmentIndex(attachmentIndex - 1);
                    goToStep(0);
                  }
                }}
                onNext={() => {
                  if (attachmentIndex < ATTACHMENT_SECTIONS.length - 1) {
                    setAttachmentIndex(attachmentIndex + 1);
                    goToStep(0);
                  } else goToStep(collectionOnly ? 5 : 1);
                }}
                onChange={(c) => {
                  setSaved(c);
                  setDelivery((d) => (d ? { ...d, folder_ready: false } : d));
                  onChange(c);
                  setConfirmed(false);
                  setInvoiceAmounts(null);
                }}
              />
            </div>
            {step === 1 && (
              <GrantInvoiceReview
                c={saved}
                busy={!!busy}
                locked={locked}
                run={run}
                result={invoiceAmounts}
                onResult={setInvoiceAmounts}
              />
            )}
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
                    <h3 className="mb-5 mt-1 text-xl font-bold">{s.title}</h3>
                    {s.description && (
                      <p className="mb-5 text-sm text-slate-500">
                        {s.description}
                      </p>
                    )}
                    {s.id === "osd" &&
                      !locked &&
                      !saved.supporting_documents?.some(
                        (d) => d.kind === "osd",
                      ) && (
                        <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100">
                          <label className="flex items-start gap-3 font-medium">
                            <input
                              type="checkbox"
                              checked={osdRequested}
                              disabled={!!busy}
                              className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700"
                              onChange={(event) => {
                                const requested = event.target.checked;
                                void run(
                                  "Zapisuję sposób uzupełnienia OSD…",
                                  async () => {
                                    const result = await grantApi<{
                                      case: GrantCase;
                                    }>(`/${saved.id}/attachments`, {
                                      method: "POST",
                                      body: JSON.stringify({
                                        action: "request-client",
                                        kind: "osd",
                                        requested,
                                        revision:
                                          saved.supporting_revision || 0,
                                        version: saved.version,
                                      }),
                                    });
                                    setSaved(result.case);
                                    onChange(result.case);
                                    setDelivery((d) =>
                                      d ? { ...d, folder_ready: false } : d,
                                    );
                                    setConfirmed(false);
                                    setFields((current) =>
                                      Object.fromEntries(
                                        Object.entries(current).filter(
                                          ([key]) => !OSD_FIELDS.has(key),
                                        ),
                                      ),
                                    );
                                  },
                                );
                              }}
                            />
                            Nie mam zaświadczenia OSD — do uzupełnienia przez
                            klienta
                          </label>
                          {osdRequested && (
                            <p className="mt-3 leading-6">
                              Możesz zostawić dane OSD puste i przejść dalej.
                              Wyślij klientowi link do uzupełnienia dokumentów.
                              Dane z zaświadczenia wpiszesz po jego otrzymaniu,
                              przed przygotowaniem dokumentów do podpisu.
                            </p>
                          )}
                        </div>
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
                          {data.installationAddress ||
                            "Uzupełnij adres montażu."}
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
                                {f.required && !(s.id === "osd" && osdRequested)
                                  ? " *"
                                  : ""}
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
                                      Kwota wpisana ręcznie. Sprawdź ją z
                                      fakturą końcową. Zmiana zakresu prac nie
                                      nadpisze tej kwoty.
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
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h4 className="text-lg font-semibold">Twoje załączniki</h4>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {saved.supporting_documents?.length || 0} / 6 gotowych
                    </span>
                  </div>
                  <div className="mt-5 divide-y divide-slate-100 dark:divide-slate-800">
                    {ATTACHMENT_SECTIONS.map((section, index) => {
                      const document = saved.supporting_documents?.find(
                        (item) => item.kind === section.id,
                      );
                      return (
                        <div
                          key={section.id}
                          className="flex items-center justify-between gap-4 py-3.5"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm ${document ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}`}
                            >
                              {document ? "✓" : "!"}
                            </span>
                            <div>
                              <p className="text-sm font-medium">
                                {section.title}
                              </p>
                              <p
                                className={`mt-0.5 text-xs ${document ? "text-slate-500 dark:text-slate-400" : "font-medium text-amber-700 dark:text-amber-300"}`}
                              >
                                {document
                                  ? "PDF gotowy"
                                  : saved.client_document_requests?.includes(
                                        section.id,
                                      )
                                    ? "Do uzupełnienia przez klienta"
                                    : "Brakuje dokumentu"}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={!!busy || pendingFiles}
                            onClick={() => {
                              setAttachmentIndex(index);
                              goToStep(0);
                            }}
                            className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                          >
                            {document
                              ? locked
                                ? "Sprawdź"
                                : "Edytuj pliki"
                              : locked
                                ? "Zobacz"
                                : "Uzupełnij"}{" "}
                            →
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {(saved.supporting_documents?.length || 0) < 6 && (
                    <p className="mt-4 rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                      {collectionOnly
                        ? "Sprawdź, czy wszystkie dokumenty, o które chcesz poprosić klienta, są oznaczone jako Do uzupełnienia przez klienta."
                        : "Możesz zakończyć przygotowanie pakietu. Brakujące załączniki uzupełnij przed złożeniem wniosku."}
                    </p>
                  )}
                </section>
                {!collectionOnly && (
                  <>
                    <section className={panel}>
                      <h4 className="text-lg font-semibold">
                        Dane do dokumentów
                      </h4>
                      <div className="mt-4 grid gap-2 sm:grid-cols-2">
                        {[1, 2, 3, 4].map((index) => {
                          const count = Object.keys(
                            grantStepErrors(
                              data,
                              index,
                              saved.client_document_requests,
                            ),
                          ).length;
                          return (
                            <button
                              key={index}
                              type="button"
                              disabled={!!busy}
                              onClick={() => {
                                setFields(
                                  grantStepErrors(
                                    data,
                                    index,
                                    saved.client_document_requests,
                                  ),
                                );
                                if (index === 2) setShowAddressDetails(true);
                                goToStep(index);
                              }}
                              className={`flex items-center justify-between gap-3 rounded-xl border p-4 text-left text-sm ${count ? "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" : "border-slate-200 dark:border-slate-700"}`}
                            >
                              <span>
                                <span className="block font-medium">
                                  {GRANT_STEPS[index].short}
                                </span>
                                <span className="mt-1 block text-xs">
                                  {count
                                    ? `Do uzupełnienia: ${count}`
                                    : index === 2 && waitingForOsd
                                      ? "Dane OSD uzupełnisz później"
                                      : "✓ Kompletne"}
                                </span>
                              </span>
                              <span aria-hidden="true">→</span>
                            </button>
                          );
                        })}
                      </div>
                      <dl className="mt-5 grid gap-5 border-t border-slate-100 pt-5 text-sm sm:grid-cols-2 dark:border-slate-800">
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">
                            Zakres inwestycji
                          </dt>
                          <dd className="mt-1 font-medium">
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
                          <dt className="text-slate-500 dark:text-slate-400">
                            Koszt kwalifikowany brutto
                          </dt>
                          <dd className="mt-1 font-medium">
                            {data.storageType !== "none" && data.storageCost
                              ? `${data.storageCost} zł`
                              : "—"}
                          </dd>
                        </div>
                      </dl>
                    </section>
                    <section className={panel}>
                      <div className="flex items-start gap-4">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
                          <GrantDocumentIcon />
                        </div>
                        <div>
                          <h4 className="text-lg font-semibold">
                            Dokumenty do podpisu
                          </h4>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            DNSH, protokół odbioru i pełnomocnictwo.
                          </p>
                        </div>
                      </div>
                      {ready && (
                        <div className="mt-5 grid gap-2 sm:grid-cols-3">
                          {saved.documents.map((doc) => (
                            <div
                              key={doc.id}
                              className="flex flex-col rounded-2xl border border-slate-200 p-4 dark:border-slate-700"
                            >
                              <h5 className="mb-4 flex-1 text-sm font-semibold">
                                {doc.name}
                              </h5>
                              <button
                                type="button"
                                disabled={!!busy}
                                aria-label={`Podgląd: ${doc.name}`}
                                className="flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                                onClick={() => setPreviewDocumentId(doc.id)}
                              >
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  aria-hidden="true"
                                >
                                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                                Podgląd
                              </button>
                              <button
                                type="button"
                                disabled={!!busy}
                                aria-label={`Pobierz PDF: ${doc.name}`}
                                className="mt-2 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
                                onClick={() =>
                                  void run("Pobieram PDF…", () =>
                                    download(doc.id, doc.fileName),
                                  )
                                }
                              >
                                Pobierz PDF
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {finishing ? (
                        <div className="mt-6">
                          <GrantProcessing
                            label={finishing}
                            detail="Pozostaw tę stronę otwartą."
                          />
                        </div>
                      ) : (
                        <>
                          {delivery?.folder_ready && ready ? (
                            <div className="mt-5 rounded-2xl bg-emerald-50 p-5 dark:bg-emerald-950">
                              <p className="font-semibold text-emerald-900 dark:text-emerald-100">
                                ✓ Dokumenty gotowe do udostępnienia
                              </p>
                              {delivery.folder_url && (
                                <div className="mt-3 flex flex-wrap gap-3">
                                  <a
                                    className="text-sm font-medium text-emerald-800 underline underline-offset-4 dark:text-emerald-200"
                                    href={delivery.folder_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    Otwórz dokumenty klienta ↗
                                  </a>
                                  <button
                                    type="button"
                                    disabled={!!busy}
                                    className="text-sm font-medium text-emerald-800 underline underline-offset-4 dark:text-emerald-200"
                                    onClick={() =>
                                      void run("Kopiuję link…", async () => {
                                        await navigator.clipboard.writeText(
                                          delivery.folder_url!,
                                        );
                                        setNotice(
                                          "Skopiowano link do dokumentów klienta.",
                                        );
                                      })
                                    }
                                  >
                                    Kopiuj link
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            !waitingForOsd && (
                              <p className="mt-5 text-sm leading-6 text-slate-500 dark:text-slate-400">
                                Po zakończeniu kreatora będzie gotowy
                                indywidualny link do dokumentów. Wysyłkę do
                                klienta zatwierdzisz osobno.
                              </p>
                            )
                          )}
                          {waitingForOsd && !locked ? (
                            <div className="mt-5 rounded-xl bg-blue-50 p-4 text-sm leading-6 text-blue-950 dark:bg-blue-950 dark:text-blue-100">
                              <p>
                                Czekamy na dane z zaświadczenia OSD. Aby
                                poprosić klienta o ten dokument, wybierz u góry
                                „Tylko brakujące załączniki”. Do dokumentów do
                                podpisu wrócisz po uzupełnieniu danych.
                              </p>
                              <button
                                type="button"
                                className={`${secondary} mt-4`}
                                disabled={!!busy || pendingFiles}
                                onClick={() =>
                                  void run(
                                    "Zapisuję wersję roboczą…",
                                    async () => {
                                      if (dirty) await save();
                                      onBack();
                                    },
                                  )
                                }
                              >
                                Zapisz i wróć do listy
                              </button>
                            </div>
                          ) : (
                            saved.status !== "sent" &&
                            (!locked || ready) && (
                              <button
                                type="button"
                                className={`${button} mt-5 w-full sm:w-auto`}
                                disabled={
                                  !!busy || pendingFiles || (locked && !ready)
                                }
                                onClick={() =>
                                  void run(
                                    "Zapisuję pakiet dokumentów…",
                                    finish,
                                  )
                                }
                              >
                                {delivery?.folder_ready && ready
                                  ? "Zapisz pakiet ponownie"
                                  : "Zakończ i przygotuj dokumenty →"}
                              </button>
                            )
                          )}
                        </>
                      )}
                      {hasSplitGrantFolders(saved) && (
                        <p className="mt-4 text-xs leading-5 text-slate-500 dark:text-slate-400">
                          Klient otrzyma dostęp tylko do trzech dokumentów do
                          podpisu. Pozostałe załączniki pozostają dostępne dla
                          zespołu.
                        </p>
                      )}
                      {delivery?.archive_error && (
                        <p
                          role="status"
                          className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                        >
                          Kopia w SharePoint wymaga ponowienia.{" "}
                          {delivery.archive_error} Dokumenty klienta są dostępne
                          w CRM.
                        </p>
                      )}
                      {delivery?.archive_error &&
                        delivery.sharing_mode === "portal" &&
                        saved.status === "sent" && (
                          <button
                            type="button"
                            className={`${secondary} mt-3`}
                            disabled={!!busy}
                            onClick={() =>
                              void run(
                                "Zapisuję kopię w archiwum…",
                                async () => {
                                  const result = await grantApi<{
                                    archived: boolean;
                                  }>(`/${saved.id}/prepare`, {
                                    method: "POST",
                                    body: JSON.stringify({
                                      version: saved.version,
                                      supportingRevision:
                                        saved.supporting_revision || 0,
                                      archiveOnly: true,
                                    }),
                                  });
                                  await refresh();
                                  if (result.archived)
                                    setNotice(
                                      "Kopia dokumentów została zapisana w archiwum.",
                                    );
                                },
                              )
                            }
                          >
                            Ponów zapis kopii w SharePoint
                          </button>
                        )}
                      {!!delivery?.extra_document_count && (
                        <div className="mt-5 rounded-xl border border-amber-200 p-4">
                          <p className="text-sm">
                            W folderze klienta pozostały dodatkowe pliki z
                            wcześniejszego pakietu.
                          </p>
                          <button
                            className={`${secondary} mt-3 text-sm`}
                            disabled={!!busy}
                            onClick={() =>
                              void run("Porządkuję dokumenty…", async () => {
                                try {
                                  await grantApi(
                                    `/${saved.id}/folder/cleanup`,
                                    {
                                      method: "POST",
                                      body: JSON.stringify({
                                        version: saved.version,
                                      }),
                                    },
                                  );
                                  setNotice(
                                    "Pozostawiono trzy dokumenty do podpisu.",
                                  );
                                } finally {
                                  await refresh();
                                }
                              })
                            }
                          >
                            Pozostaw tylko dokumenty do podpisu
                          </button>
                        </div>
                      )}
                    </section>
                  </>
                )}
                {(ready ||
                  delivery?.portal_mode === "collection" ||
                  !!saved.received_documents?.length) && (
                  <GrantReturnedDocuments
                    caseId={saved.id}
                    documents={collectionOnly ? [] : saved.documents}
                    uploads={
                      saved.received_documents ||
                      delivery?.received_documents ||
                      []
                    }
                    version={saved.version}
                    canUpload={
                      (ready || delivery?.portal_mode === "collection") && !busy
                    }
                    expiresAt={delivery?.portal_expires_at}
                    requestedDocuments={
                      delivery?.portal_mode === "collection"
                        ? delivery.requested_documents || []
                        : saved.client_document_requests || []
                    }
                    onRefresh={refresh}
                  />
                )}
                {!collectionOnly &&
                  ((delivery?.folder_ready && ready) ||
                    saved.status === "sent" ||
                    saved.status === "attention") && (
                    <section
                      className={`${panel} border-emerald-200 dark:border-emerald-800`}
                    >
                      <h4 className="text-lg font-semibold">
                        Przekaż dokumenty klientowi
                      </h4>
                      <dl className="mt-5 grid gap-4 rounded-2xl bg-slate-50 p-5 text-sm sm:grid-cols-2 dark:bg-slate-900">
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">
                            E-mail · link i instrukcja
                          </dt>
                          <dd className="mt-1 break-all font-medium">
                            {saved.data.email || "Brak adresu"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">
                            {delivery?.sharing_mode === "onedrive"
                              ? "SMS · hasło do dokumentów"
                              : "SMS · kod na żądanie klienta"}
                          </dt>
                          <dd className="mt-1 font-medium">
                            {saved.data.phone || "Brak numeru"}
                          </dd>
                        </div>
                      </dl>
                      {delivery && (
                        <div className="mt-4 space-y-2 text-sm">
                          {delivery.email_sent_at && (
                            <p>
                              E-mail zlecono:{" "}
                              {new Date(delivery.email_sent_at).toLocaleString(
                                "pl-PL",
                                { timeZone: "Europe/Warsaw" },
                              )}
                            </p>
                          )}
                          {delivery.sms_sent_at && (
                            <p>
                              SMS wysłano:{" "}
                              {new Date(delivery.sms_sent_at).toLocaleString(
                                "pl-PL",
                                { timeZone: "Europe/Warsaw" },
                              )}
                            </p>
                          )}
                          {delivery.email_sent_at && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Zlecenie wysyłki nie jest potwierdzeniem
                              odczytania. Szczegóły są w historii kontaktów.
                            </p>
                          )}
                          {delivery.last_error && (
                            <p
                              role="alert"
                              className="rounded-xl bg-amber-50 p-4 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                            >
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
                              className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-950"
                            >
                              {GRANT_DELIVERY_PAUSED_MESSAGE}
                            </p>
                          )}
                          <label className="my-6 flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={confirmed}
                              disabled={
                                GRANT_DELIVERY_PAUSED ||
                                !ready ||
                                !delivery?.folder_ready ||
                                pendingFiles ||
                                !!busy
                              }
                              onChange={(e) => setConfirmed(e.target.checked)}
                              className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700"
                            />
                            <span className="text-sm leading-6">
                              Sprawdziłem dokumenty i dane kontaktowe. Chcę
                              wysłać klientowi link i instrukcję e-mailem.{" "}
                              {delivery?.sharing_mode === "onedrive"
                                ? "Hasło otrzyma SMS-em."
                                : "Jednorazowy kod SMS klient zamówi na stronie dokumentów."}
                            </span>
                          </label>
                          <button
                            type="button"
                            className={button}
                            disabled={
                              GRANT_DELIVERY_PAUSED ||
                              !ready ||
                              !delivery?.folder_ready ||
                              pendingFiles ||
                              !confirmed ||
                              !!busy
                            }
                            onClick={() => {
                              if (
                                !window.confirm(
                                  `Wysłać dokumenty dotacyjne klientowi?\n\nE-mail z linkiem i instrukcją: ${saved.data.email}\n${delivery?.sharing_mode === "onedrive" ? `SMS z hasłem: ${saved.data.phone}` : `Kod SMS na żądanie klienta: ${saved.data.phone}`}\n\nWiadomości zostaną wysłane po potwierdzeniu. Już wysłane wiadomości nie będą wysyłane ponownie.`,
                                )
                              )
                                return;
                              void run("Wysyłam wiadomości…", async () => {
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
                                    delivery?.sharing_mode === "onedrive"
                                      ? "Wysłano klientowi link i instrukcję e-mailem oraz hasło SMS-em."
                                      : "Wysłano klientowi link i instrukcję e-mailem. Kod SMS otrzyma po kliknięciu „Wyślij kod” na swojej stronie dokumentów.",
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
                          type="button"
                          className={`${secondary} ml-3 mt-4`}
                          disabled={!!busy}
                          onClick={() => void run("Odświeżam…", refresh)}
                        >
                          Odśwież status
                        </button>
                      )}
                    </section>
                  )}
              </>
            )}
            {step > 0 && (
              <div className="sticky bottom-3 z-10 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    className={secondary}
                    disabled={!!busy}
                    onClick={() => {
                      if (step === 1) setAttachmentIndex(5);
                      goToStep(collectionOnly ? 0 : step - 1);
                    }}
                  >
                    ← Wstecz
                  </button>
                  <div className="flex flex-wrap items-center gap-3">
                    {!locked && (
                      <button
                        type="button"
                        className="rounded-xl px-4 py-3 text-sm font-medium text-slate-500 disabled:opacity-50 dark:text-slate-400"
                        disabled={!!busy || !dirty}
                        onClick={() =>
                          void run("Zapisuję…", async () => {
                            await save();
                            setNotice("Zapisano wersję roboczą.");
                          })
                        }
                      >
                        Zapisz i dokończ później
                      </button>
                    )}
                    {step === 5 &&
                      !dirty &&
                      !pendingFiles &&
                      ((delivery?.folder_ready && ready) ||
                        saved.status === "sent" ||
                        collectionOnly) && (
                        <button
                          type="button"
                          className={button}
                          disabled={!!busy}
                          onClick={onBack}
                        >
                          Gotowe — wróć do listy procesów
                        </button>
                      )}
                    {step < 5 && (
                      <button
                        type="button"
                        className={button}
                        disabled={!!busy}
                        onClick={nextStep}
                      >
                        {step === 4 ? "Przejdź do podsumowania →" : "Dalej →"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {ready && previewDocumentId && (
        <GrantDocumentPreview
          key={`${saved.id}:${saved.generated_version}`}
          caseId={saved.id}
          documents={saved.documents}
          initialDocumentId={previewDocumentId}
          onClose={() => setPreviewDocumentId(null)}
        />
      )}
    </div>
  );
}
