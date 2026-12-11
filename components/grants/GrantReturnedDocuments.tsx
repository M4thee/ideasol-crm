"use client";
import { useState } from "react";
import { grantFetch, type Delivery, panel, secondary } from "./api";
export default function GrantReturnedDocuments({
  caseId,
  documents,
  uploads,
  expiresAt,
  onRefresh,
}: {
  caseId: string;
  documents: { id: string; name: string }[];
  uploads: NonNullable<Delivery["received_documents"]>;
  expiresAt?: string | null;
  onRefresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się odczytać dokumentów.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function download(id: string, name: string) {
    const r = await grantFetch(`/${caseId}/received/${id}`);
    if (!r.ok) {
      const d = await r.json();
      throw new Error(d.error || "Nie udało się pobrać pliku.");
    }
    const url = URL.createObjectURL(await r.blob()),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-lg font-semibold">
          Dokumenty odesłane przez klienta
        </h4>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await onRefresh();
            })
          }
        >
          Odśwież
        </button>
      </div>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
        Odebrane pliki wymagają sprawdzenia podpisu.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-red-600">
          {error}
        </p>
      )}
      <div className="mt-5 divide-y divide-slate-200 dark:divide-slate-700">
        {documents.map((doc) => {
          const files = uploads.filter((u) => u.document_id === doc.id);
          return (
            <div key={doc.id} className="py-4">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{doc.name}</strong>
                <span
                  className={
                    files.length
                      ? "text-sm text-emerald-700 dark:text-emerald-300"
                      : "text-sm text-slate-500"
                  }
                >
                  {files.length
                    ? "Odebrano · do weryfikacji"
                    : "Oczekujemy na plik"}
                </span>
              </div>
              {files.map((file, i) => (
                <div
                  key={file.id}
                  className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
                >
                  <button
                    type="button"
                    disabled={busy}
                    className="break-all text-left text-emerald-700 underline dark:text-emerald-300"
                    onClick={() =>
                      void run(() => download(file.id, file.file_name))
                    }
                  >
                    ↓ {file.file_name}
                    {i > 0 ? " (poprzednia wersja)" : ""}
                  </button>
                  <time dateTime={file.received_at} className="text-slate-500">
                    {new Date(file.received_at).toLocaleString("pl-PL", {
                      timeZone: "Europe/Warsaw",
                    })}
                  </time>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {expiresAt && (
        <p className="mt-4 text-xs text-slate-500">
          Link klienta aktywny do{" "}
          {new Date(expiresAt).toLocaleDateString("pl-PL")}.
        </p>
      )}
    </section>
  );
}
