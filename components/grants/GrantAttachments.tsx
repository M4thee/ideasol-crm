"use client";
import { isClientDocument } from "@/lib/grants/client-document-spec";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  ATTACHMENT_BUCKET,
  ATTACHMENT_SECTIONS,
  MAX_ATTACHMENT_FILE,
  MAX_ATTACHMENT_TOTAL,
  MAX_ATTACHMENT_FILES,
  attachmentMime,
  type AttachmentKind,
} from "@/lib/grants/attachment-spec";
import {
  grantApi,
  GrantApiError,
  button,
  secondary,
  type GrantCase,
} from "./api";
import {
  GrantDocumentIcon,
  GrantProcessing,
  GrantStepSurface,
} from "./GrantWizardPresentation";

type Props = {
  c: GrantCase;
  index: number;
  busy: boolean;
  locked: boolean;
  run: (label: string, action: () => Promise<void>) => Promise<void>;
  onChange: (c: GrantCase) => void;
  onPendingChange?: (pending: boolean) => void;
  onNext: () => void;
  onBack: () => void;
};
const instructions: Record<AttachmentKind, string> = {
  invoices:
    "Dodaj fakturę końcową i fakturę zaliczkową, jeśli była wystawiona.",
  payments: "Dodaj potwierdzenie wpłaty zaliczki oraz płatności końcowej.",
  osd: "Dodaj zaświadczenie OSD potwierdzające przyłączenie instalacji.",
  photos: "Dodaj zdjęcia zamontowanego magazynu, falownika i instalacji.",
  product: "Wybierz kartę sprzedanego magazynu lub dodaj własny plik.",
  bank: "Dodaj dokument potwierdzający numer rachunku bankowego klienta.",
};
export default function GrantAttachments({
  c,
  index,
  busy,
  locked,
  run,
  onChange,
  onPendingChange,
  onNext,
  onBack,
}: Props) {
  const [files, setFiles] = useState<Partial<Record<AttachmentKind, File[]>>>(
    {},
  );
  const [errors, setErrors] = useState<Partial<Record<AttachmentKind, string>>>(
    {},
  );
  const [progress, setProgress] = useState<{
    label: string;
    value?: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [useCatalog, setUseCatalog] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const s = ATTACHMENT_SECTIONS[index];
  const selected = files[s.id] || [];
  const clientRequested = !!c.client_document_requests?.includes(s.id);
  const doc = c.supporting_documents?.find((d) => d.kind === s.id);
  const catalogPending = s.id === "product" && useCatalog;
  const pending =
    Object.values(files).some((list) => !!list?.length) || useCatalog;
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  function select(kind: AttachmentKind, added: File[]) {
    if (busy || locked) return;
    const next = [...(files[kind] || []), ...added];
    const invalid =
      next.length > MAX_ATTACHMENT_FILES ||
      next.some(
        (f) =>
          !attachmentMime(f.name) ||
          !f.size ||
          f.size > MAX_ATTACHMENT_FILE ||
          (kind === "photos" && attachmentMime(f.name) === "application/pdf"),
      ) ||
      next.reduce((n, f) => n + f.size, 0) > MAX_ATTACHMENT_TOTAL;
    setErrors((p) => ({
      ...p,
      [kind]: invalid
        ? "Wybierz do 30 plików: maks. 20 MB każdy i 80 MB łącznie. " +
          (kind === "photos"
            ? "Zdjęcia: JPG, PNG lub WebP."
            : "Formaty: PDF, JPG, PNG lub WebP.")
        : "",
    }));
    if (!invalid) {
      setFiles((p) => ({ ...p, [kind]: next }));
      if (kind === "product") setUseCatalog(false);
    }
  }
  async function mutate(
    kind: AttachmentKind,
    action: string,
    extra: Record<string, unknown> = {},
  ) {
    const result = await grantApi<{ case: GrantCase }>(`/${c.id}/attachments`, {
      method: "POST",
      body: JSON.stringify({
        action,
        kind,
        revision: c.supporting_revision || 0,
        version: c.version,
        ...extra,
      }),
    });
    onChange(result.case);
  }
  async function upload(kind: AttachmentKind) {
    const list = files[kind] || [];
    setProgress({ label: "Przesyłam pliki…", value: 0 });
    const prepared = await grantApi<{
      ticket: string;
      uploads: { path: string; token: string; type: string }[];
    }>(`/${c.id}/attachments`, {
      method: "POST",
      body: JSON.stringify({
        action: "prepare",
        kind,
        version: c.version,
        revision: c.supporting_revision || 0,
        files: list.map((f) => ({ name: f.name, size: f.size })),
      }),
    });
    for (let i = 0; i < list.length; i++) {
      setProgress({
        label: `Przesyłam plik ${i + 1} z ${list.length}…`,
        value: Math.round((i / list.length) * 100),
      });
      const u = prepared.uploads[i];
      const { error } = await supabase.storage
        .from(ATTACHMENT_BUCKET)
        .uploadToSignedUrl(u.path, u.token, list[i], { contentType: u.type });
      if (error)
        throw new GrantApiError(
          "Nie udało się przesłać pliku. Spróbuj ponownie — dotychczasowy dokument pozostał bez zmian.",
        );
    }
    setProgress({ label: "Tworzę dokument PDF…" });
    await mutate(kind, "finalize", { ticket: prepared.ticket });
    setFiles((p) => ({ ...p, [kind]: [] }));
  }
  function next() {
    if (!selected.length && !catalogPending) {
      onNext();
      return;
    }
    void run("Przygotowuję PDF…", async () => {
      try {
        if (catalogPending) {
          setProgress({ label: "Przygotowuję kartę produktu…" });
          await mutate("product", "catalog");
          setUseCatalog(false);
        } else await upload(s.id);
        onNext();
      } finally {
        setProgress(null);
      }
    });
  }
  async function download() {
    const { url } = await grantApi<{ url: string }>(
      `/${c.id}/attachments/${s.id}`,
    );
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noreferrer";
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  return (
    <GrantStepSurface>
      <div className="flex items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
          <GrantDocumentIcon />
        </div>
        <div>
          <p className="text-base leading-7 text-slate-600 dark:text-slate-300">
            {instructions[s.id]}
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {s.id === "photos"
              ? "Zdjęcia połączymy w jeden PDF."
              : "Dodane pliki połączymy w jeden PDF."}
          </p>
        </div>
      </div>
      {isClientDocument(s.id) && !doc && (
        <label className="mt-6 flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-800 dark:bg-blue-950">
          <input
            type="checkbox"
            checked={clientRequested}
            disabled={busy || locked || selected.length > 0}
            className="mt-1 h-5 w-5 shrink-0 accent-blue-700"
            onChange={(e) => {
              const requested = e.target.checked;
              void run("Zapisuję wybór…", () =>
                mutate(s.id, "request-client", { requested }),
              );
            }}
          />
          <span>
            <span className="block font-semibold">
              Do uzupełnienia przez klienta
            </span>
            <span className="mt-1 block text-sm text-slate-600 dark:text-slate-300">
              Klient będzie mógł przesłać{" "}
              {s.id === "photos" ? "zdjęcia" : "brakujące pliki"} na swojej
              stronie dokumentów.
            </span>
          </span>
        </label>
      )}
      {doc && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950">
          <div>
            <p className="font-semibold text-emerald-900 dark:text-emerald-100">
              ✓ Dokument gotowy
            </p>
            <p className="mt-1 break-words text-sm text-emerald-800 dark:text-emerald-200">
              {doc.fileName} · {doc.pages} str.
            </p>
            {doc.productName && (
              <p className="mt-1 text-sm">{doc.productName}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => void run("Pobieram dokument…", download)}
            >
              Pobierz PDF
            </button>
            {!locked && !clientRequested && (
              <button
                type="button"
                className={`${secondary} border-red-200 text-red-700 dark:text-red-300`}
                disabled={busy || selected.length > 0 || catalogPending}
                onClick={() => {
                  if (
                    window.confirm(
                      `Usunąć dokument „${s.title}” i wszystkie pliki użyte do jego przygotowania z tego procesu?`,
                    )
                  )
                    void run("Usuwam dokument…", () => mutate(s.id, "remove"));
                }}
              >
                Usuń dokument
              </button>
            )}
          </div>
          {!!doc.sources?.length && (
            <ul className="w-full space-y-1 border-t border-emerald-200 pt-3 text-sm text-emerald-900 dark:border-emerald-800 dark:text-emerald-100">
              {doc.sources.map((file, i) => (
                <li key={file.path} className="break-words">
                  {i + 1}. {file.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!locked && !clientRequested && (
        <>
          {s.id === "product" && c.source_sale_id && (
            <button
              type="button"
              disabled={busy || selected.length > 0}
              aria-pressed={useCatalog}
              onClick={() => setUseCatalog(!useCatalog)}
              className={`mt-6 flex w-full items-center justify-between gap-4 rounded-2xl border p-5 text-left disabled:opacity-50 ${useCatalog ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950" : "border-slate-200 hover:border-emerald-500 dark:border-slate-700"}`}
            >
              <span>
                <span className="block font-semibold">
                  Użyj karty magazynu ze sprzedaży
                </span>
                <span className="mt-1 block text-sm text-slate-500 dark:text-slate-400">
                  Pobierzemy ją po kliknięciu „Dalej”.
                </span>
              </span>
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${useCatalog ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-300"}`}
                aria-hidden="true"
              >
                {useCatalog ? "✓" : ""}
              </span>
            </button>
          )}
          {!useCatalog && (
            <div
              className={`mt-6 rounded-2xl border-2 border-dashed p-6 text-center transition-colors sm:p-9 ${dragging ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950" : "border-slate-200 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900"}`}
              onDragOver={(event) => {
                event.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                select(s.id, Array.from(event.dataTransfer.files));
              }}
            >
              <p className="font-semibold">
                {doc
                  ? "Chcesz zmienić dokument? Dodaj nowe pliki"
                  : "Przeciągnij pliki tutaj"}
              </p>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                {s.id === "photos" ? "JPG, PNG, WebP" : "PDF, JPG, PNG, WebP"} ·
                do 20 MB na plik
              </p>
              <input
                ref={inputRef}
                type="file"
                aria-label={`Dodaj pliki: ${s.title}`}
                multiple
                disabled={busy}
                accept={
                  s.id === "photos"
                    ? ".jpg,.jpeg,.png,.webp"
                    : ".pdf,.jpg,.jpeg,.png,.webp"
                }
                onChange={(e) => {
                  select(s.id, Array.from(e.target.files || []));
                  e.target.value = "";
                }}
                className="sr-only"
                tabIndex={-1}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className={`${secondary} mt-5 bg-white dark:bg-slate-950`}
              >
                ＋ Wybierz {s.id === "photos" ? "zdjęcia" : "pliki"}
              </button>
            </div>
          )}
          {errors[s.id] && (
            <p
              role="alert"
              className="mt-3 text-sm text-red-700 dark:text-red-300"
            >
              {errors[s.id]}
            </p>
          )}
          {selected.length > 0 && (
            <div className="mt-5">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Kolejność stron · {selected.length} plików
              </p>
              <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                {selected.map((file, i) => (
                  <li
                    key={`${i}-${file.name}`}
                    className="flex items-center gap-3 py-3"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold dark:bg-slate-800">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">
                        {file.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {(file.size / 1024 / 1024).toFixed(1)} MB
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Przesuń ${file.name} w górę`}
                      disabled={busy || i === 0}
                      className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 disabled:opacity-25 dark:border-slate-700"
                      onClick={() =>
                        setFiles((p) => {
                          const a = [...(p[s.id] || [])];
                          [a[i - 1], a[i]] = [a[i], a[i - 1]];
                          return { ...p, [s.id]: a };
                        })
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Usuń ${file.name} z wyboru`}
                      disabled={busy}
                      className="h-10 w-10 shrink-0 rounded-lg text-xl text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                      onClick={() =>
                        setFiles((p) => ({
                          ...p,
                          [s.id]: (p[s.id] || []).filter((_, j) => j !== i),
                        }))
                      }
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}
      {progress && (
        <div className="mt-6">
          <GrantProcessing
            {...progress}
            detail="Po zakończeniu przejdziesz do następnego kroku."
          />
        </div>
      )}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-6 dark:border-slate-800">
        <button
          type="button"
          disabled={busy || pending}
          className={secondary}
          onClick={onBack}
        >
          ← Wstecz
        </button>
        <div className="flex flex-wrap items-center gap-3">
          {!doc && !selected.length && !catalogPending && !clientRequested && (
            <button
              type="button"
              disabled={busy}
              className="rounded-xl px-4 py-3 text-sm font-medium text-slate-500 underline-offset-4 hover:underline disabled:opacity-50 dark:text-slate-400"
              onClick={onNext}
            >
              Pomiń na razie
            </button>
          )}
          <button
            type="button"
            className={`${button} min-w-32`}
            disabled={
              busy ||
              (!doc &&
                !selected.length &&
                !catalogPending &&
                !locked &&
                !clientRequested)
            }
            onClick={next}
          >
            {busy ? "Przygotowuję…" : "Dalej →"}
          </button>
        </div>
      </div>
    </GrantStepSurface>
  );
}
