"use client";

import { useId, useRef, useState } from "react";
import { secondary } from "./api";

export default function GrantReceivedUpload({
  title,
  disabled,
  hasFile,
  onUpload,
}: {
  title: string;
  disabled: boolean;
  hasFile: boolean;
  onUpload: (file: File) => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  function reset() {
    setFile(null);
    setError("");
    if (input.current) input.current.value = "";
  }
  return (
    <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-600">
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        aria-label={`Plik od klienta: ${title}`}
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.files?.[0];
          reset();
          if (!next) return;
          if (
            !next.name.toLowerCase().endsWith(".pdf") ||
            next.size < 1 ||
            next.size > 20 * 1024 * 1024
          ) {
            setError("Wybierz dokument PDF o rozmiarze do 20 MB.");
            return;
          }
          setFile(next);
        }}
      />
      {file ? (
        <>
          <p className="break-all text-sm font-medium">{file.name}</p>
          <p
            id={hint}
            className="mt-1 text-sm text-slate-500 dark:text-slate-400"
          >
            {hasFile
              ? "Ten plik stanie się aktualną wersją. Poprzednie pliki pozostaną w historii."
              : "Plik zostanie dodany do dokumentacji tego klienta."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              disabled={disabled}
              aria-describedby={hint}
              aria-label={`Wgraj PDF: ${title}`}
              onClick={async () => {
                if (await onUpload(file)) reset();
              }}
            >
              Wgraj PDF
            </button>
            <button
              type="button"
              className={secondary}
              disabled={disabled}
              onClick={reset}
            >
              Anuluj
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className={`${secondary} inline-flex items-center gap-2 text-sm`}
          disabled={disabled}
          aria-label={`Wgraj plik od klienta: ${title}`}
          onClick={() => input.current?.click()}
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
            <path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5" />
          </svg>
          {hasFile ? "Wgraj nowszy plik od klienta" : "Wgraj plik od klienta"}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
