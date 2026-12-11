"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { grantFetch, secondary, type GrantCase } from "./api";

const PdfPreview = dynamic(() => import("../ideasign/PdfPreview"), {
  ssr: false,
  loading: () => (
    <p role="status" className="p-8 text-center">
      Otwieram podgląd PDF…
    </p>
  ),
});
const onRendered = () => {};

function GrantPdfDocument({
  caseId,
  documentId,
  title,
}: {
  caseId: string;
  documentId: string;
  title: string;
}) {
  const [file, setFile] = useState<ArrayBuffer | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await grantFetch(
          `/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`,
          { signal: controller.signal },
        );
        if (!response.ok) {
          const body = await response.json();
          throw new Error(body.error || "Nie udało się otworzyć dokumentu.");
        }
        if (!response.headers.get("Content-Type")?.includes("application/pdf"))
          throw new Error(
            "Ten plik nie jest dokumentem PDF. Wygeneruj dokumenty ponownie.",
          );
        const bytes = await response.arrayBuffer();
        if (!controller.signal.aborted) setFile(bytes);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error
              ? e.message
              : "Nie udało się otworzyć dokumentu.",
          );
      }
    })();
    return () => controller.abort();
  }, [caseId, documentId, attempt]);

  if (error)
    return (
      <div className="p-8 text-center">
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </p>
        <button
          type="button"
          className={`${secondary} mt-5`}
          onClick={() => {
            setError("");
            setAttempt((value) => value + 1);
          }}
        >
          Spróbuj ponownie
        </button>
      </div>
    );
  if (!file)
    return (
      <p role="status" className="p-8 text-center">
        Wczytuję dokument…
      </p>
    );
  return (
    <PdfPreview
      file={file}
      title={title}
      onRendered={onRendered}
      errorHint=""
    />
  );
}

export default function GrantDocumentPreview({
  caseId,
  documents,
  initialDocumentId,
  onClose,
}: {
  caseId: string;
  documents: GrantCase["documents"];
  initialDocumentId: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [selectedId, setSelectedId] = useState(initialDocumentId);
  const selected =
    documents.find((doc) => doc.id === selectedId) || documents[0];

  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    element?.showModal();
    closeButton.current?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="grant-document-preview-title"
      className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/70 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div className="min-w-0">
            <h2
              id="grant-document-preview-title"
              className="text-lg font-semibold"
            >
              Podgląd dokumentów
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {selected?.name}
            </p>
          </div>
          <button
            ref={closeButton}
            type="button"
            className={`${secondary} shrink-0`}
            onClick={onClose}
          >
            Zamknij podgląd
          </button>
        </header>
        <nav
          aria-label="Wybierz dokument do podglądu"
          className="flex flex-wrap gap-2 border-b border-slate-200 p-3 dark:border-slate-700"
        >
          {documents.map((doc) => (
            <button
              key={doc.id}
              type="button"
              aria-pressed={selected?.id === doc.id}
              className={`rounded-xl px-4 py-2 text-sm font-medium ${selected?.id === doc.id ? "bg-blue-700 text-white" : "bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"}`}
              onClick={() => setSelectedId(doc.id)}
            >
              {doc.name}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-hidden">
          {selected && (
            <GrantPdfDocument
              key={selected.id}
              caseId={caseId}
              documentId={selected.id}
              title={selected.name}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}
