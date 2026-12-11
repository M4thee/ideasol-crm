"use client";
import { useEffect, useRef, useState } from "react";
import {
  attachmentMime,
  MAX_ATTACHMENT_FILE,
  MAX_ATTACHMENT_FILES,
  MAX_ATTACHMENT_TOTAL,
} from "@/lib/grants/attachment-spec";
import styles from "./portal.module.css";

export type AdditionalDocument = {
  id: string;
  name: string;
  description?: string;
  requested: boolean;
  uploads: { id: string; file_name: string; received_at: string }[];
};
export default function PortalAdditionalDocuments({
  documents,
  collection = false,
  base,
  request,
  uploading,
  onUploading,
  onComplete,
}: {
  documents: AdditionalDocument[];
  collection?: boolean;
  base: string;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  uploading: string | null;
  onUploading: (id: string | null) => void;
  onComplete: () => Promise<void>;
}) {
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState({ value: 0, label: "" });
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function select(doc: AdditionalDocument, added: File[]) {
    const next = [...(files[doc.id] || []), ...added];
    const invalid =
      next.length > MAX_ATTACHMENT_FILES ||
      next.some(
        (f) =>
          !f.size ||
          f.size > MAX_ATTACHMENT_FILE ||
          !attachmentMime(f.name) ||
          (doc.id === "photos" && attachmentMime(f.name) === "application/pdf"),
      ) ||
      next.reduce((n, f) => n + f.size, 0) > MAX_ATTACHMENT_TOTAL;
    setErrors((previous) => ({
      ...previous,
      [doc.id]: invalid
        ? "Wybierz do 30 plików, maksymalnie 20 MB każdy i 80 MB łącznie. " +
          (doc.id === "photos"
            ? "Zdjęcia: JPG, PNG lub WebP."
            : "Formaty: PDF, JPG, PNG lub WebP.")
        : "",
    }));
    if (!invalid) setFiles((previous) => ({ ...previous, [doc.id]: next }));
  }
  async function upload(doc: AdditionalDocument) {
    const list = files[doc.id] || [];
    if (uploading || active.current || !list.length || !doc.requested) return;
    const controller = new AbortController();
    active.current = controller;
    onUploading(doc.id);
    setErrors((previous) => ({ ...previous, [doc.id]: "" }));
    setProgress({ value: 0, label: "Przygotowujemy przesyłanie…" });
    try {
      const prepared = await request<{
        ticket: string;
        uploads: { url: string; type: string }[];
      }>("/additional", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          documentId: doc.id,
          files: list.map((f) => ({ name: f.name, size: f.size })),
        }),
      });
      for (let i = 0; i < list.length; i++) {
        setProgress({
          value: Math.round((i / list.length) * 90),
          label: `Przesyłamy plik ${i + 1} z ${list.length}…`,
        });
        const r = await fetch(prepared.uploads[i].url, {
          method: "PUT",
          headers: { "Content-Type": prepared.uploads[i].type },
          body: list[i],
          signal: controller.signal,
          credentials: "omit",
        });
        if (!r.ok)
          throw Error("Nie udało się przesłać pliku. Spróbuj ponownie.");
      }
      setProgress({ value: 95, label: "Przygotowujemy dokument PDF…" });
      await request("/additional", {
        method: "PATCH",
        signal: controller.signal,
        body: JSON.stringify({ ticket: prepared.ticket }),
      });
      setFiles((previous) => ({ ...previous, [doc.id]: [] }));
      await onComplete();
    } catch (e) {
      if (!controller.signal.aborted)
        setErrors((previous) => ({
          ...previous,
          [doc.id]:
            e instanceof Error ? e.message : "Nie udało się przesłać plików.",
        }));
    } finally {
      active.current = null;
      onUploading(null);
    }
  }
  if (!documents.length) return null;
  return (
    <section className={styles.documents} aria-labelledby="additional-heading">
      <div className={styles.sectionHeading}>
        <h2 id="additional-heading">
          {collection ? "Dokumenty do uzupełnienia" : "Pozostałe dokumenty"}
        </h2>
        <span>
          {documents.filter((d) => !d.requested || d.uploads.length).length} z{" "}
          {documents.length} dostarczono
        </span>
      </div>
      <p className={styles.help}>
        Uzupełnij wskazane pozycje. Prześlij czytelne pliki, na których widać
        wszystkie wymagane dane.
      </p>
      {documents.map((doc) => {
        const delivered = !doc.requested || !!doc.uploads.length;
        const selected = files[doc.id] || [];
        return (
          <article className={styles.card} key={doc.id}>
            <div className={styles.documentTitle}>
              <span className={styles.pdfIcon} aria-hidden="true">
                {doc.id === "photos" ? "FOTO" : "PDF"}
              </span>
              <h3>{doc.name}</h3>
              <span
                className={delivered ? styles.received : styles.waiting}
                role="status"
              >
                {delivered ? "✓ Dostarczono" : "Do uzupełnienia"}
              </span>
            </div>
            {doc.description && (
              <p className={styles.help}>{doc.description}</p>
            )}
            {doc.requested && (
              <>
                <p className={styles.help}>
                  {doc.id === "photos"
                    ? "Dodaj zdjęcia instalacji w formacie JPG, PNG lub WebP."
                    : "Dodaj pliki PDF lub zdjęcia dokumentów (JPG, PNG, WebP)."}{" "}
                  Wszystkie wybrane pliki połączymy w jeden PDF. Maks. 20 MB na
                  plik, 80 MB łącznie.
                  {!!doc.uploads.length &&
                    " Nowe przesłanie zastąpi poprzedni komplet — wybierz wszystkie pliki tej pozycji."}
                </p>
                <div className={styles.actions}>
                  <label
                    className={`${styles.upload} ${uploading ? styles.disabled : ""}`}
                  >
                    <span>
                      {doc.id === "photos"
                        ? "Wybierz zdjęcia"
                        : "Wybierz pliki"}
                    </span>
                    <input
                      type="file"
                      multiple
                      disabled={!!uploading}
                      aria-label={`Dodaj pliki: ${doc.name}`}
                      accept={
                        doc.id === "photos"
                          ? ".jpg,.jpeg,.png,.webp"
                          : ".pdf,.jpg,.jpeg,.png,.webp"
                      }
                      onChange={(e) => {
                        select(doc, Array.from(e.currentTarget.files || []));
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                  {!!selected.length && (
                    <button
                      type="button"
                      className={styles.download}
                      disabled={!!uploading}
                      onClick={() => void upload(doc)}
                    >
                      Prześlij {selected.length === 1 ? "plik" : "pliki"} (
                      {selected.length})
                    </button>
                  )}
                </div>
                {!!selected.length && (
                  <ul className={styles.fileQueue}>
                    {selected.map((file, i) => (
                      <li key={`${file.name}-${i}`}>
                        <span>{file.name}</span>
                        <button
                          type="button"
                          disabled={!!uploading}
                          aria-label={`Usuń ${file.name} z wyboru`}
                          onClick={() =>
                            setFiles((previous) => ({
                              ...previous,
                              [doc.id]: selected.filter((_, n) => n !== i),
                            }))
                          }
                        >
                          Usuń
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {uploading === doc.id && (
                  <div className={styles.uploadProgress} role="status">
                    <progress value={progress.value} max={100} />
                    <span>{progress.label}</span>
                  </div>
                )}
                {errors[doc.id] && (
                  <p className={styles.error} role="alert">
                    {errors[doc.id]}
                  </p>
                )}
                {!!doc.uploads.length && (
                  <div className={`${styles.receipt} ${styles.checkVerified}`}>
                    <strong>Otrzymaliśmy dokument. Dziękujemy!</strong>
                    <p>
                      <a href={`${base}/uploads/${doc.uploads[0].id}`}>
                        {doc.uploads[0].file_name}
                      </a>{" "}
                      ·{" "}
                      {new Date(doc.uploads[0].received_at).toLocaleString(
                        "pl-PL",
                      )}
                    </p>
                  </div>
                )}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
