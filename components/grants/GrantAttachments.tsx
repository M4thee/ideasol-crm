"use client";
import { useEffect, useState } from "react";
import { hasSplitGrantFolders } from "@/lib/grants/folder-layout";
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
  panel,
  button,
  secondary,
  type GrantCase,
} from "./api";
type Props = {
  c: GrantCase;
  busy: boolean;
  locked: boolean;
  run: (label: string, action: () => Promise<void>) => Promise<void>;
  onChange: (c: GrantCase) => void;
  onPendingChange?: (pending: boolean) => void;
};
export default function GrantAttachments({
  c,
  busy,
  locked,
  run,
  onChange,
  onPendingChange,
}: Props) {
  const [files, setFiles] = useState<Partial<Record<AttachmentKind, File[]>>>(
    {},
  );
  const [errors, setErrors] = useState<Partial<Record<AttachmentKind, string>>>(
    {},
  );
  const [progress, setProgress] = useState("");
  const pending = Object.values(files).some((list) => !!list?.length);
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  function select(kind: AttachmentKind, selected: File[]) {
    const next = [...(files[kind] || []), ...selected];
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
        ? "Wybierz do 30 plików, maks. 20 MB każdy i 80 MB łącznie. Obsługiwane: " +
          (kind === "photos" ? "JPG, PNG, WebP." : "PDF, JPG, PNG, WebP.")
        : "",
    }));
    if (!invalid) setFiles((p) => ({ ...p, [kind]: next }));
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
    const selected = files[kind] || [];
    try {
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
          files: selected.map((f) => ({ name: f.name, size: f.size })),
        }),
      });
      for (let i = 0; i < selected.length; i++) {
        setProgress(`Przesyłam plik ${i + 1} z ${selected.length}…`);
        const u = prepared.uploads[i];
        const { error } = await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .uploadToSignedUrl(u.path, u.token, selected[i], {
            contentType: u.type,
          });
        if (error)
          throw new GrantApiError(
            "Nie udało się przesłać pliku. Dotychczasowy dokument pozostał bez zmian; możesz ponowić próbę.",
          );
      }
      setProgress("Przygotowuję PDF…");
      await mutate(kind, "finalize", { ticket: prepared.ticket });
      setFiles((p) => ({ ...p, [kind]: [] }));
    } finally {
      setProgress("");
    }
  }
  async function download(kind: AttachmentKind) {
    const { url } = await grantApi<{ url: string }>(
      `/${c.id}/attachments/${kind}`,
    );
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noreferrer";
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  const documents = c.supporting_documents || [];
  return (
    <section className={panel} aria-labelledby="grant-attachments-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="grant-attachments-title" className="text-xl font-bold">
          Faktury i załączniki
        </h3>
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          Gotowe: {documents.length} / 6
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Możesz dodać dokumenty przed uzupełnieniem danych. Ustawiona kolejność
        będzie kolejnością stron w PDF.{" "}
        {hasSplitGrantFolders(c)
          ? "Przy przygotowaniu folderów załączniki trafią do wewnętrznego folderu „Komplet dokumentów”."
          : "Te załączniki pozostają w CRM do przygotowania wniosku."}{" "}
        Klient otrzyma tylko DNSH, protokół odbioru i pełnomocnictwo do podpisu.
      </p>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        PDF, JPG, PNG lub WebP · do 30 plików w sekcji · 20 MB na plik · 80 MB
        łącznie
      </p>
      <div className="mt-5 space-y-3">
        {ATTACHMENT_SECTIONS.map((s) => {
          const doc = documents.find((d) => d.kind === s.id),
            selected = files[s.id] || [];
          return (
            <details
              open={s.id === "invoices" ? true : undefined}
              key={s.id}
              className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900"
            >
              <summary className="cursor-pointer text-base font-semibold marker:text-emerald-700">
                {s.title}
                <span
                  className={`ml-3 text-xs font-medium ${doc ? "text-emerald-700 dark:text-emerald-300" : "text-slate-500"}`}
                >
                  {doc
                    ? "✓ Gotowe"
                    : selected.length
                      ? `${selected.length} do zapisania`
                      : "Dodaj dokument"}
                </span>
              </summary>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {s.description}
              </p>
              <p className="mt-3 break-words text-xs font-semibold tracking-wide text-emerald-800 dark:text-emerald-300">
                {s.fileName}
              </p>
              {doc ? (
                <div className="mt-3 rounded-xl bg-white p-3 dark:bg-slate-950">
                  <p className="text-sm font-medium">
                    ✓ PDF gotowy · {doc.pages} str. ·{" "}
                    {(doc.size / 1024 / 1024).toFixed(1)} MB
                  </p>
                  {doc.productName && (
                    <p className="mt-1 break-words text-sm">
                      {doc.productName}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={secondary}
                      disabled={busy}
                      onClick={() =>
                        void run("Pobieram dokument…", () => download(s.id))
                      }
                    >
                      Pobierz PDF
                    </button>
                    {!locked && (
                      <button
                        type="button"
                        className="rounded-xl px-3 py-2 text-sm text-red-700 disabled:opacity-50 dark:text-red-300"
                        disabled={busy}
                        onClick={() =>
                          void run("Usuwam z pakietu…", () =>
                            mutate(s.id, "remove"),
                          )
                        }
                      >
                        Usuń z pakietu
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                  Nie dodano dokumentu
                </p>
              )}
              {!locked && (
                <>
                  <label className="mt-4 block text-sm font-medium">
                    {doc
                      ? "Wybierz pliki zastępujące obecny PDF"
                      : "Dodaj pliki"}
                    <input
                      type="file"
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
                      className="mt-2 block w-full min-w-0 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-100 file:px-3 file:py-2 file:text-emerald-900 disabled:opacity-50"
                    />
                  </label>
                  {errors[s.id] && (
                    <p
                      role="alert"
                      className="mt-2 text-sm text-red-700 dark:text-red-300"
                    >
                      {errors[s.id]}
                    </p>
                  )}
                  {selected.length > 0 && (
                    <ol className="mt-3 space-y-2">
                      {selected.map((f, i) => (
                        <li
                          key={`${i}-${f.name}`}
                          className="flex items-center gap-2 rounded-lg bg-white p-2 dark:bg-slate-950"
                        >
                          <span className="min-w-0 flex-1 break-words text-sm">
                            {i + 1}. {f.name}
                          </span>
                          <button
                            type="button"
                            aria-label={`Przesuń ${f.name} w górę`}
                            disabled={busy || i === 0}
                            className="rounded px-2 py-1 disabled:opacity-25"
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
                            aria-label={`Usuń ${f.name} z wyboru`}
                            disabled={busy}
                            className="rounded px-2 py-1 text-red-700 dark:text-red-300"
                            onClick={() =>
                              setFiles((p) => ({
                                ...p,
                                [s.id]: (p[s.id] || []).filter(
                                  (_, j) => j !== i,
                                ),
                              }))
                            }
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selected.length > 0 && (
                      <button
                        type="button"
                        className={button}
                        disabled={busy}
                        onClick={() =>
                          void run("Przygotowuję załącznik…", () =>
                            upload(s.id),
                          )
                        }
                      >
                        {s.id === "photos"
                          ? "Utwórz PDF ze zdjęć"
                          : selected.length > 1
                            ? "Scal i zapisz PDF"
                            : "Zapisz PDF"}
                      </button>
                    )}
                    {s.id === "product" && (
                      <button
                        type="button"
                        className={secondary}
                        disabled={busy || !c.source_sale_id}
                        onClick={() =>
                          void run("Pobieram kartę magazynu…", () =>
                            mutate(s.id, "catalog"),
                          )
                        }
                      >
                        Pobierz kartę magazynu ze sprzedaży
                      </button>
                    )}
                  </div>
                  {s.id === "product" && !c.source_sale_id && (
                    <p className="mt-2 text-xs text-slate-500">
                      Wybierz sprzedaż źródłową, aby pobrać kartę z katalogu,
                      albo dodaj ją ręcznie.
                    </p>
                  )}
                </>
              )}
            </details>
          );
        })}
      </div>
      {progress && (
        <p
          role="status"
          className="mt-4 font-medium text-emerald-800 dark:text-emerald-300"
        >
          {progress}
        </p>
      )}
    </section>
  );
}
