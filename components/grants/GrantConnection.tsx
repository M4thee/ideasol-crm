"use client";
import { useRef, useState } from "react";
import { grantApi, secondary } from "./api";

export default function GrantConnection() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const pending = useRef(false);
  async function connect() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await grantApi<{ url: string }>("/connection", {
        method: "POST",
        body: JSON.stringify({ returnPath: window.location.pathname }),
      });
      window.location.assign(result.url);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Nie udało się połączyć OneDrive.",
      );
      pending.current = false;
      setBusy(false);
    }
  }
  async function check() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await grantApi<{ folderName: string }>("/configuration", {
        method: "POST",
      });
      setMessage(
        `Folder „${result.folderName}”: tworzenie podfolderów i ochrona hasłem działają.`,
      );
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Nie udało się sprawdzić połączenia.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="mt-5 rounded-2xl border border-slate-200 p-4">
      <h2 className="font-semibold">Połączenie z OneDrive</h2>
      <p className="mt-1 text-sm text-slate-500">
        Połącz konto Microsoft właściciela wskazanego folderu OneDrive.
      </p>
      <button
        disabled={busy}
        className={`${secondary} mt-3 mr-3`}
        onClick={() => void connect()}
      >
        Połącz konto OneDrive
      </button>
      <p className="mt-3 text-sm text-slate-500">
        Sprawdzenie utworzy i usunie pusty folder testowy. Nie wysyła wiadomości
        do klientów.
      </p>
      <button
        disabled={busy}
        className={`${secondary} mt-3`}
        onClick={() => void check()}
      >
        {busy ? "Sprawdzam ochronę folderu…" : "Sprawdź OneDrive"}
      </button>
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
