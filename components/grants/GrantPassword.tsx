"use client";
import { useEffect, useRef, useState } from "react";
import { grantApi, secondary } from "./api";
export default function GrantPassword({ caseId }: { caseId: string }) {
  const [password, setPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const hide = () => {
      request.current?.abort();
      request.current = null;
      setBusy(false);
      setPassword(null);
    };
    window.addEventListener("blur", hide);
    const hidden = () => {
      if (document.hidden) hide();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      request.current?.abort();
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  useEffect(() => {
    if (!password) return;
    const timer = setTimeout(() => setPassword(null), 30000);
    return () => clearTimeout(timer);
  }, [password]);
  async function toggle() {
    if (password) {
      setPassword(null);
      return;
    }
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await grantApi<{ password: string | null }>(
        `/${caseId}/password`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setPassword(result.password);
      if (!result.password)
        setError("Hasło powstanie podczas przygotowania folderu klienta.");
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error ? e.message : "Nie udało się odczytać hasła.",
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className="mt-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-sm font-semibold">Hasło do folderu klienta</p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <span
          className="select-text font-mono text-lg tracking-widest"
          aria-label={password ? "Hasło do folderu" : "Hasło ukryte"}
        >
          {password || "••••••••"}
        </span>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => void toggle()}
        >
          {busy ? "Odczytuję…" : password ? "Ukryj hasło" : "Pokaż hasło"}
        </button>
      </div>
      {error && (
        <p role="status" className="mt-2 text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
