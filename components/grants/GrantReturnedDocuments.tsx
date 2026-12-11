"use client";
import { CLIENT_DOCUMENTS } from "@/lib/grants/client-document-spec";
import { useState, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import GrantReceivedUpload from "./GrantReceivedUpload";
import {
  signatureDescription,
  signatureLabels,
  signatureTypeLabel,
} from "@/lib/grants/signatures/status";
import { grantApi, grantFetch, type Delivery, panel, secondary } from "./api";
export default function GrantReturnedDocuments({
  caseId,
  documents,
  uploads,
  expiresAt,
  requestedDocuments = [],
  version,
  canUpload,
  onRefresh,
}: {
  caseId: string;
  documents: { id: string; name: string }[];
  uploads: NonNullable<Delivery["received_documents"]>;
  expiresAt?: string | null;
  requestedDocuments?: string[];
  version: number;
  canUpload: boolean;
  onRefresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState("");
  const operation = useRef(false);
  const refresh = useRef(onRefresh);
  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);
  const pending = uploads.some(
    (u) =>
      u.current_version &&
      (!u.verification_status ||
        ["pending", "checking"].includes(u.verification_status)),
  );
  useEffect(() => {
    if (!pending) return;
    let working = false;
    const timer = setInterval(async () => {
      if (working || document.hidden) return;
      working = true;
      try {
        await refresh.current();
      } catch {
        /* The refresh button remains available. */
      } finally {
        working = false;
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [pending]);
  async function retry(id: string) {
    const response = await grantFetch(`/${caseId}/received/${id}/verify`, {
      method: "POST",
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || "Nie udało się ponowić weryfikacji.");
    await onRefresh();
  }
  async function run(work: () => Promise<void>) {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się odczytać dokumentów.",
      );
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
      setProgress("");
    }
  }
  async function upload(documentId: string, file: File) {
    return run(async () => {
      setProgress("Przygotowuję przesyłanie…");
      const prepared = await grantApi<{
        uploadId: string;
        path: string;
        token: string;
      }>(`/${caseId}/received`, {
        method: "POST",
        body: JSON.stringify({
          documentId,
          fileName: file.name,
          size: file.size,
          version,
        }),
      });
      setProgress("Przesyłam plik…");
      const stored = await supabase.storage
        .from("grant-signed-documents")
        .uploadToSignedUrl(prepared.path, prepared.token, file, {
          contentType: "application/pdf",
        });
      if (stored.error)
        throw new Error("Nie udało się przesłać pliku. Spróbuj ponownie.");
      setProgress("Zapisuję dokument…");
      await grantApi(`/${caseId}/received`, {
        method: "PATCH",
        body: JSON.stringify({ uploadId: prepared.uploadId }),
      });
      setNotice("Plik od klienta został zapisany.");
      try {
        await onRefresh();
      } catch {
        setNotice(
          "Plik został zapisany. Kliknij „Odśwież”, aby zobaczyć jego status.",
        );
      }
    });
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
        Dokumenty otrzymane e-mailem możesz wgrać przy odpowiedniej pozycji. PDF
        do 20 MB. Podpis elektroniczny sprawdzimy automatycznie. Skan podpisu
        odręcznego wymaga sprawdzenia przez zespół.
      </p>
      {(progress || notice) && (
        <p
          role="status"
          className="mt-3 text-sm text-blue-700 dark:text-blue-300"
        >
          {progress || notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-red-600">
          {error}
        </p>
      )}
      <div className="mt-5 divide-y divide-slate-200 dark:divide-slate-700">
        {documents.map((doc) => {
          const files = uploads.filter((u) => u.document_id === doc.id);
          const current = files.filter((u) => u.current_version);
          return (
            <div key={doc.id} className="py-4">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{doc.name}</strong>
                <span
                  className={
                    current[0]?.verification_status === "verified"
                      ? "text-sm text-emerald-700 dark:text-emerald-300"
                      : current[0]?.verification_status === "invalid"
                        ? "text-sm font-semibold text-red-700 dark:text-red-300"
                        : ["review", "unsigned"].includes(
                              current[0]?.verification_status || "",
                            )
                          ? "text-sm font-semibold text-amber-700 dark:text-amber-300"
                          : "text-sm text-slate-500"
                  }
                >
                  {current.length
                    ? signatureLabels[
                        current[0].verification_status || "pending"
                      ]
                    : "Oczekujemy na plik"}
                </span>
              </div>
              {!!files.length && !current.length && (
                <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">
                  Odesłane pliki dotyczą poprzedniej wersji dokumentu.
                  Oczekujemy na podpis aktualnej wersji.
                </p>
              )}
              {current[0] && (
                <div
                  className="mt-3 rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-900"
                  aria-live="polite"
                >
                  <p>{signatureDescription(current[0].verification_reason)}</p>
                  {current[0].verification_checked_at && (
                    <p className="mt-2 text-slate-500">
                      Ostatnie sprawdzenie:{" "}
                      {new Date(
                        current[0].verification_checked_at,
                      ).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" })}
                    </p>
                  )}
                  {!!current[0].verification_result?.signers?.length && (
                    <details className="mt-3" open>
                      <summary className="cursor-pointer font-semibold">
                        Szczegóły podpisów
                      </summary>
                      {current[0].verification_result.signers.map(
                        (signer, index) => (
                          <dl
                            key={index}
                            className="mt-3 grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-700"
                          >
                            <dt className="text-slate-500">
                              Podpisujący {index + 1}
                            </dt>
                            <dd className="break-words font-semibold">
                              {signer.name}
                            </dd>
                            <dt className="text-slate-500">
                              Data i godzina wskazana w podpisie
                            </dt>
                            <dd>
                              {signer.signedAt
                                ? new Date(signer.signedAt).toLocaleString(
                                    "pl-PL",
                                    { timeZone: "Europe/Warsaw" },
                                  )
                                : "Brak informacji"}
                            </dd>
                            <dt className="text-slate-500">Status podpisu</dt>
                            <dd>
                              {signer.indication === "TOTAL_PASSED"
                                ? "Ważny"
                                : signer.indication === "TOTAL_FAILED"
                                  ? "Nieprawidłowy"
                                  : "Niepotwierdzony"}
                            </dd>
                            <dt className="text-slate-500">Rodzaj</dt>
                            <dd>{signatureTypeLabel(signer.qualification)}</dd>
                            <dt className="text-slate-500">
                              Zgodność z danymi klienta
                            </dt>
                            <dd>
                              {signer.identity === "match"
                                ? "Potwierdzona"
                                : signer.identity === "mismatch"
                                  ? "Inna osoba"
                                  : "Wymaga sprawdzenia"}
                            </dd>
                          </dl>
                        ),
                      )}
                    </details>
                  )}
                  {["review", "unsigned", "invalid"].includes(
                    current[0].verification_status || "",
                  ) && (
                    <button
                      type="button"
                      className={`${secondary} mt-3`}
                      disabled={busy}
                      onClick={() => void run(() => retry(current[0].id))}
                    >
                      Ponów weryfikację
                    </button>
                  )}
                </div>
              )}
              {files.map((file) => (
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
                    {file.id !== current[0]?.id ? " (poprzednia wersja)" : ""}
                  </button>
                  <time dateTime={file.received_at} className="text-slate-500">
                    {new Date(file.received_at).toLocaleString("pl-PL", {
                      timeZone: "Europe/Warsaw",
                    })}
                  </time>
                  <span className="text-slate-500">
                    {file.upload_source === "staff"
                      ? `Wgrano w CRM: ${file.uploaded_by_name || "Pracownik IdeaSol"}`
                      : "Przesłano przez klienta"}
                  </span>
                </div>
              ))}
              <GrantReceivedUpload
                title={doc.name}
                disabled={busy || !canUpload}
                hasFile={!!current.length}
                onUpload={(file) => upload(doc.id, file)}
              />
            </div>
          );
        })}
      </div>
      {!!requestedDocuments.length && (
        <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-700">
          <h4 className="font-semibold">
            Załączniki do uzupełnienia przez klienta
          </h4>
          {CLIENT_DOCUMENTS.filter((doc) =>
            requestedDocuments.includes(doc.id),
          ).map((doc) => {
            const files = uploads.filter(
              (u) => u.document_id === doc.id && u.current_version,
            );
            return (
              <div
                key={doc.id}
                className="mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{doc.title}</strong>
                  <span
                    className={
                      files.length
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-amber-700 dark:text-amber-300"
                    }
                  >
                    {files.length ? "✓ Dostarczono" : "Oczekujemy na klienta"}
                  </span>
                </div>
                {files.map((file, i) => (
                  <div
                    key={file.id}
                    className="mt-3 flex flex-wrap items-center gap-3 text-sm"
                  >
                    <button
                      type="button"
                      className="break-all text-left text-blue-700 underline dark:text-blue-300"
                      disabled={busy}
                      onClick={() =>
                        void run(() => download(file.id, file.file_name))
                      }
                    >
                      {file.file_name}
                      {i > 0 ? " (poprzednia wersja)" : ""}
                    </button>
                    <time dateTime={file.received_at}>
                      {new Date(file.received_at).toLocaleString("pl-PL", {
                        timeZone: "Europe/Warsaw",
                      })}
                    </time>
                    <span className="text-slate-500">
                      {file.upload_source === "staff"
                        ? `Wgrano w CRM: ${file.uploaded_by_name || "Pracownik IdeaSol"}`
                        : "Przesłano przez klienta"}
                    </span>
                  </div>
                ))}
                <GrantReceivedUpload
                  title={doc.title}
                  disabled={busy || !canUpload}
                  hasFile={!!files.length}
                  onUpload={(file) => upload(doc.id, file)}
                />
              </div>
            );
          })}
        </div>
      )}
      {expiresAt && (
        <p className="mt-4 text-xs text-slate-500">
          Link klienta aktywny do{" "}
          {new Date(expiresAt).toLocaleDateString("pl-PL")}.
        </p>
      )}
    </section>
  );
}
