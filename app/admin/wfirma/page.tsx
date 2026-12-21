"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import {
  connectionMessages,
  ideaSolNip,
  wFirmaCallback,
  wFirmaScope,
  type ConnectionStatus,
} from "@/lib/accounting/wfirma-settings";

type Method = "keys" | "oauth";
const card =
  "min-w-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-700 dark:bg-slate-900";
const secondary =
  "rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";
const muted = "text-sm leading-6 text-slate-600 dark:text-slate-300";
const link =
  "font-semibold text-blue-700 underline underline-offset-4 dark:text-blue-300";
const input =
  "mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-normal focus:outline-2 focus:outline-blue-600 dark:border-slate-600 dark:bg-slate-950";
const fields = {
  keys: [
    ["appKey", "App Key"],
    ["accessKey", "Access Key"],
    ["secretKey", "Secret Key"],
  ],
  oauth: [
    ["clientId", "ID klienta aplikacji"],
    ["clientSecret", "Hasło klienta aplikacji"],
  ],
};
function date(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleString("pl-PL", {
        timeZone: "Europe/Warsaw",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
}

async function api<T = ConnectionStatus>(
  body?: Record<string, unknown>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const {
      data: { session },
    } = await Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error("Sesja CRM nie odpowiada. Zaloguj się ponownie.")),
          15000,
        );
      }),
    ]);
    if (!session?.access_token)
      throw new Error("Zaloguj się do CRM jako administrator.");
    const result = await fetch("/api/admin/wfirma", {
      method: body ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await result.json().catch(() => null);
    if (!result.ok || !data)
      throw new Error(data?.error || connectionMessages.unavailable);
    return data;
  } finally {
    clearTimeout(timer);
  }
}
function message(e: unknown) {
  return e instanceof Error && e.name === "Error"
    ? e.message
    : connectionMessages.unavailable;
}
async function initialize() {
  const url = new URL(window.location.href);
  const result = url.searchParams.get("oauth");
  if (result) window.history.replaceState(null, "", url.pathname);
  let error = "";
  if (result === "finish") {
    try {
      return {
        data: await api({ action: "finish" }),
        error: "",
        notice: "Połączono z wFirmą. NIP IdeaSol jest zgodny.",
      };
    } catch (e) {
      error = message(e);
    }
  } else if (result === "session" || result === "cancelled")
    error = connectionMessages[result];
  return { data: await api(), error, notice: "" };
}

function Instructions({ method }: { method: Method }) {
  return (
    <section className={card}>
      <h2 className="text-xl font-bold tracking-tight">
        Co przygotować w wFirmie?
      </h2>
      <ol
        className={
          "mt-5 list-decimal space-y-4 pl-5 marker:font-bold marker:text-blue-600 " +
          muted
        }
      >
        <li className="pl-1">
          W <strong>Ustawieniach → Moja firma</strong> znajdź ID firmy IdeaSol.
          To osobny numer, różny od NIP.
        </li>
        {method === "keys" ? (
          <>
            <li className="pl-1">
              Poproś o <strong>App Key</strong> dla aplikacji IdeaSol CRM przez{" "}
              <a
                className={link}
                href="https://wfirma.pl/kontakt/1#appKey"
                target="_blank"
                rel="noopener noreferrer"
              >
                formularz wFirmy
              </a>{" "}
              lub po zalogowaniu przez{" "}
              <strong>Start → Asysta → Utwórz sprawę</strong>. Klucz otrzymasz
              e-mailem.
            </li>
            <li className="pl-1">
              Wybierz{" "}
              <strong>
                Ustawienia → Bezpieczeństwo → Aplikacje → Klucze API → Dodaj
              </strong>
              . Skopiuj Access Key i Secret Key do formularza w CRM.
            </li>
            <li className="pl-1">
              Kliknij <strong>Połącz z wFirmą</strong>. CRM sprawdzi dane spółki
              przed zapisaniem kluczy.
            </li>
          </>
        ) : (
          <>
            <li className="pl-1">
              Na koncie zweryfikowanej firmy wybierz{" "}
              <strong>
                Ustawienia → Bezpieczeństwo → Aplikacje → Aplikacje OAuth 2.0 →
                Dodaj
              </strong>
              .
            </li>
            <li className="pl-1">
              Ustaw nazwę <strong>IdeaSol CRM</strong> i zakres{" "}
              <strong>{wFirmaScope}</strong>. Wklej adres zwrotny
              <code className="my-2 block select-all rounded-lg bg-slate-100 p-2 text-xs [overflow-wrap:anywhere] dark:bg-slate-800">
                {wFirmaCallback}
              </code>
              Jeżeli formularz wymaga IP, potrzebny jest stały adres wychodzący
              serwera CRM. Przy braku potwierdzonego adresu wybierz klucze API.
            </li>
            <li className="pl-1">
              Po zatwierdzeniu przez wFirmę otwórz aplikację i przepisz jej ID
              klienta oraz hasło klienta. Po przekierowaniu potwierdź dostęp do
              odczytu firmy.
            </li>
          </>
        )}
      </ol>
      <p
        className={
          "mt-6 border-t border-slate-200 pt-4 dark:border-slate-700 " + muted
        }
      >
        Dane dostępowe wprowadź wyłącznie w tym panelu. Hasło do Twojego konta
        wFirmy nie jest potrzebne.
      </p>
    </section>
  );
}

export default function WFirmaPage() {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [method, setMethod] = useState<Method>("keys");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const initial = useRef<ReturnType<typeof initialize> | null>(null);
  useEffect(() => {
    let live = true;
    initial.current ??= initialize();
    initial.current
      .then((r) => {
        if (live) {
          setStatus(r.data);
          setError(r.error);
          setNotice(r.notice);
          setMethod(r.data.method || "keys");
        }
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function act(
    action: Method | "disconnect" | "check",
    event?: FormEvent<HTMLFormElement>,
  ) {
    event?.preventDefault();
    if (busy || !status) return;
    const disconnect = action === "disconnect";
    if (
      disconnect &&
      !window.confirm(
        "Rozłączyć wFirmę dla całego CRM i usunąć zapisane dane dostępowe? Faktury i wpłaty pozostaną bez zmian.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = event
        ? Object.fromEntries(new FormData(event.currentTarget))
        : {};
      const body = {
        ...data,
        action,
        confirmed: disconnect,
        revision: status.revision,
      };
      if (action === "oauth") {
        const { url } = await api<{ url: string }>(body);
        if (new URL(url).origin !== "https://wfirma.pl")
          throw new Error(connectionMessages.unavailable);
        window.location.assign(url);
        return;
      }
      const updated = await api(body);
      setStatus(updated);
      setEditing(false);
      if (!updated.problem)
        setNotice(
          disconnect
            ? "Rozłączono wFirmę. Klucze usunięto z CRM."
            : action === "check"
              ? "Połączenie działa. NIP IdeaSol jest zgodny."
              : "Połączono z wFirmą. NIP IdeaSol jest zgodny.",
        );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const connected = !!status?.method;
  const showForm = !connected || editing;
  return (
    <main className="mx-auto max-w-5xl space-y-5 py-5 text-slate-900 dark:text-slate-100">
      <div>
        <Link
          href="/admin/users"
          className="text-sm font-semibold text-blue-700 dark:text-blue-300"
        >
          ← Panel administratora
        </Link>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">
          Integracja z wFirmą
        </h1>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 p-4 text-amber-950 dark:bg-amber-950 dark:text-amber-100"
        >
          {error}{" "}
          <button
            type="button"
            className="ml-1 font-semibold underline"
            onClick={() => window.location.reload()}
          >
            Odśwież
          </button>
          {!status && (
            <Link href="/" className="ml-3 font-semibold underline">
              Przejdź do logowania
            </Link>
          )}
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-2xl bg-emerald-100 p-4 text-emerald-950"
        >
          {notice}
        </p>
      )}
      {!status && !error && (
        <p role="status">Sprawdzam dostęp i stan połączenia…</p>
      )}
      {status && (
        <>
          <section className="rounded-3xl bg-[#102e55] p-5 text-white sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-xl font-bold [overflow-wrap:anywhere]">
                  {status.companyName || "IdeaSol Sp. z o.o."}
                </h2>
                <p className="mt-1 text-sm text-blue-100">
                  NIP {ideaSolNip}
                  {connected &&
                    " · ID firmy " +
                      status.companyId +
                      " · " +
                      (status.method === "keys" ? "Klucze API" : "OAuth 2.0")}
                </p>
              </div>
              <span
                className={
                  "rounded-full px-3 py-1.5 text-sm font-semibold " +
                  (!connected
                    ? "bg-white/15"
                    : status.problem
                      ? "bg-amber-100 text-amber-950"
                      : "bg-emerald-100 text-emerald-950")
                }
              >
                {!connected
                  ? "Nie połączono"
                  : status.problem
                    ? "Wymaga uwagi"
                    : "Połączono"}
              </span>
            </div>
            {connected && (
              <p className="mt-4 text-sm text-blue-100">
                Ostatnia poprawna weryfikacja · {date(status.verifiedAt)}
              </p>
            )}
            {status.problem && (
              <p className="mt-2 text-sm text-amber-200" role="alert">
                {date(status.checkedAt)} · {connectionMessages[status.problem]}
              </p>
            )}
            <p className="mt-4 border-t border-white/20 pt-4 text-sm leading-6 text-blue-50">
              Samo połączenie nie wystawia faktur ani nie wysyła ich do KSeF.{" "}
              {status.paymentsEnabled
                ? "Synchronizacja wpłat jest włączona."
                : "Synchronizacja wpłat jest wyłączona."}
            </p>
          </section>
          {connected && !editing && (
            <section className={card + " flex flex-wrap items-center gap-3"}>
              <button
                type="button"
                className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                disabled={busy}
                onClick={() => act("check")}
              >
                {busy ? "Proszę czekać…" : "Sprawdź połączenie"}
              </button>
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                  setError("");
                  setNotice("");
                }}
              >
                Połącz ponownie
              </button>
              <button
                type="button"
                className="rounded-xl px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 sm:ml-auto dark:text-red-300 dark:hover:bg-red-950"
                disabled={busy}
                onClick={() => act("disconnect")}
              >
                Rozłącz
              </button>
            </section>
          )}
          {showForm && (
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <section className={card}>
                <h2 className="text-xl font-bold tracking-tight">
                  {editing ? "Zmień dane połączenia" : "Połącz konto"}
                </h2>
                <div className="my-5 flex rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
                  {(["keys", "oauth"] as const).map((m) => (
                    <button
                      type="button"
                      key={m}
                      disabled={busy}
                      aria-pressed={m === method}
                      className={
                        "flex-1 rounded-lg px-2 py-2 text-sm font-semibold " +
                        (m === method
                          ? "bg-white text-blue-800 shadow-sm dark:bg-slate-700 dark:text-blue-200"
                          : "text-slate-600 dark:text-slate-300")
                      }
                      onClick={() => {
                        setMethod(m);
                        setError("");
                      }}
                    >
                      {m === "keys" ? "Klucze API" : "OAuth 2.0"}
                    </button>
                  ))}
                </div>
                <form
                  key={method}
                  autoComplete="off"
                  method="post"
                  onSubmit={(e) => act(method, e)}
                >
                  <fieldset disabled={busy} className="min-w-0 space-y-4">
                    <label className="block text-sm font-semibold">
                      ID firmy w wFirmie
                      <input
                        className={input}
                        name="companyId"
                        inputMode="numeric"
                        pattern="[1-9][0-9]{0,17}"
                        required
                        maxLength={18}
                        defaultValue={status.companyId || ""}
                      />
                    </label>
                    {fields[method].map(([name, label]) => (
                      <label key={name} className="block text-sm font-semibold">
                        {label}
                        <input
                          type={name === "clientId" ? "text" : "password"}
                          className={input}
                          name={name}
                          required
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={method === "keys" ? 512 : 256}
                        />
                      </label>
                    ))}
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      {busy
                        ? "Sprawdzam…"
                        : method === "keys"
                          ? "Połącz z wFirmą"
                          : "Przejdź do wFirmy"}
                    </button>
                    {editing && (
                      <button
                        type="button"
                        className={secondary + " w-full"}
                        onClick={() => {
                          setMethod(status.method || "keys");
                          setEditing(false);
                          setError("");
                        }}
                      >
                        Anuluj
                      </button>
                    )}
                  </fieldset>
                </form>
              </section>
              <Instructions method={method} />
            </div>
          )}
        </>
      )}
    </main>
  );
}
