"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  christmas,
  mailingSenderName,
  maxUpload,
  messageError,
  renderMail,
  type MailingMessage,
} from "@/lib/mailing/message";

export const card =
  "min-w-0 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-slate-900";
export const field =
  "mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-normal text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 dark:bg-slate-950 dark:border-slate-600 dark:text-slate-100";
export const primary =
  "rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45";
export const secondary =
  "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600";
export const subtle = "text-sm text-slate-600 dark:text-slate-300";
export const warning =
  "rounded-xl bg-amber-50 p-3 text-sm text-amber-950 [overflow-wrap:anywhere] dark:bg-amber-950 dark:text-amber-100";

async function mailingSession() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Wait only for authentication here. A late refresh must not start a send.
    const {
      data: { session },
    } = await Promise.race([
      supabase.auth.getSession(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Nie udało się potwierdzić sesji CRM. Spróbuj ponownie lub zaloguj się jeszcze raz.",
              ),
            ),
          15000,
        );
      }),
    ]);
    if (!session?.access_token) throw new Error("Zaloguj się ponownie.");
    return session;
  } finally {
    clearTimeout(timer);
  }
}

export async function api<T>(
  url = "",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const session = await mailingSession();
  const headers = new Headers({
    Authorization: "Bearer " + session.access_token,
  });
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const result = await fetch("/api/admin/mailing" + url, {
    cache: "no-store",
    method: body ? "POST" : "GET",
    headers,
    signal,
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data)
    throw new Error(
      data?.error ||
        "Nie udało się potwierdzić operacji. Sprawdź historię wysyłek.",
    );
  return data;
}

export function Preview({
  message,
  sender,
}: {
  message: MailingMessage;
  sender: string;
}) {
  const [mobile, setMobile] = useState(false);
  const { html } = renderMail(message);
  function download() {
    const url = URL.createObjectURL(
      new Blob([html], { type: "text/html;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download =
      message.image === christmas.image
        ? "IdeaSol-swieta-2026.html"
        : "IdeaSol-mailing.html";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <aside className={card}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Podgląd</h2>
        <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-semibold dark:bg-slate-950">
          {["Komputer", "Telefon"].map((item, i) => (
            <button
              key={item}
              aria-pressed={mobile === !!i}
              onClick={() => setMobile(!!i)}
              className={
                "rounded-lg px-3 py-2 " +
                (mobile === !!i
                  ? "bg-white text-blue-800 shadow-sm"
                  : "text-slate-500 dark:text-slate-300")
              }
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="rounded-2xl bg-slate-100 p-2 dark:bg-slate-800">
        <div
          className="mx-auto overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
          style={{ maxWidth: mobile ? 360 : 640 }}
        >
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">
            <p className="mb-1 font-normal text-slate-600">
              Od · {mailingSenderName} &lt;{sender}&gt;
            </p>
            {message.subject || "Bez tematu"}
          </div>
          <iframe
            title="Podgląd wiadomości"
            sandbox="allow-same-origin allow-popups"
            referrerPolicy="no-referrer"
            srcDoc={html}
            className="block h-[min(68vh,750px)] w-full border-0"
          />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className={subtle}>HTML bez załączników</span>
        <button
          className={secondary}
          disabled={!!messageError(message)}
          onClick={download}
        >
          Pobierz HTML
        </button>
      </div>
    </aside>
  );
}

export function Editor({
  message,
  change,
  busy,
  setBusy,
}: {
  message: MailingMessage;
  change: (m: MailingMessage) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
}) {
  const [error, setError] = useState("");
  const isCard = message.image === christmas.image;
  async function upload(file: File) {
    if (file.size > maxUpload) {
      setError("Wybierz grafikę do 4 MB.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const form = new FormData();
      form.append("image", file);
      const { image } = await api<{ image: string }>("", form);
      change({
        ...message,
        image,
        alt: "",
        ...(isCard && message.subject === christmas.subject
          ? { subject: "" }
          : {}),
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      <legend className="mb-4 text-xl font-bold">Wiadomość</legend>
      <div className="grid grid-cols-2 gap-2">
        <button
          className={isCard ? primary : secondary}
          aria-pressed={isCard}
          onClick={() => {
            if (!isCard) change(christmas);
            setError("");
          }}
        >
          Święta 2026
        </button>
        <button
          className={!isCard ? primary : secondary}
          aria-pressed={!isCard}
          onClick={() => {
            if (isCard) change({ subject: "", image: "", body: "", alt: "" });
            setError("");
          }}
        >
          Własna wiadomość
        </button>
      </div>
      <label className="block text-sm font-semibold">
        Temat
        <input
          className={field}
          value={message.subject}
          maxLength={160}
          placeholder="Temat e-maila"
          onChange={(e) => change({ ...message, subject: e.target.value })}
        />
      </label>
      <label className="block text-sm font-semibold">
        Treść {message.image ? "nad grafiką (opcjonalna)" : ""}
        <textarea
          className={field}
          rows={4}
          maxLength={8000}
          value={message.body}
          placeholder={
            message.image ? "Możesz zostawić samą grafikę." : "Wpisz wiadomość…"
          }
          onChange={(e) => change({ ...message, body: e.target.value })}
        />
      </label>
      <div className="rounded-2xl border border-dashed border-slate-300 p-4 dark:border-slate-600">
        <p className="mb-2 text-sm font-bold">
          {isCard
            ? "Kartka świąteczna IdeaSol"
            : message.image
              ? "Własna grafika"
              : "Grafika (opcjonalna)"}
        </p>
        <p className={subtle}>
          JPG, PNG lub WebP do 4 MB. Po wgraniu obraz będzie dostępny dla
          każdego, kto ma jego link. Nie dodawaj danych klientów.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className={secondary + " cursor-pointer focus-within:ring-2"}>
            {busy
              ? "Wgrywanie…"
              : message.image
                ? "Zmień grafikę"
                : "Wgraj grafikę"}
            <input
              type="file"
              className="sr-only"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
          </label>
          {message.image && (
            <button
              className="p-2 text-sm font-semibold text-red-700 dark:text-red-300"
              onClick={() => change({ ...message, image: "", alt: "" })}
            >
              Usuń z wiadomości
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className={warning}>
            {error}
          </p>
        )}
      </div>
      {message.image && (
        <label className="block text-sm font-semibold">
          Tekst zastępczy
          <textarea
            className={field}
            rows={4}
            maxLength={2000}
            value={message.alt}
            placeholder="Co przedstawia grafika?"
            onChange={(e) => change({ ...message, alt: e.target.value })}
          />
          <span className={subtle}>
            Dla osób korzystających z czytnika ekranu lub poczty tekstowej.
          </span>
        </label>
      )}
    </fieldset>
  );
}

type Contacts = { items: { name: string; email: string }[]; more: boolean };
export function Contacts({
  selected,
  update,
}: {
  selected: string[];
  update: (values: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Contacts | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api<Contacts>(
        "",
        { action: "contacts", query: search, page },
        ctrl.signal,
      )
        .then((data) => {
          if (!ctrl.signal.aborted) setResult(data);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setError(e.message);
        });
    }, 250);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [page, search]);
  function navigate(q: string, p: number) {
    setResult(null);
    setError("");
    setSearch(q);
    setPage(p);
  }
  return (
    <div>
      <label className="block text-sm font-semibold">
        Kontakty CRM
        <input
          type="search"
          className={field}
          value={search}
          maxLength={100}
          placeholder="Imię, nazwisko, firma lub e-mail"
          onChange={(e) => navigate(e.target.value, 0)}
        />
      </label>
      <div className="my-3 max-h-64 overflow-auto rounded-xl border border-slate-200 text-sm dark:border-slate-700">
        {error ? (
          <p role="alert" className={warning}>
            {error}
          </p>
        ) : !result ? (
          <p className="p-3">Szukam…</p>
        ) : !result.items.length ? (
          <p className="p-3">Brak kontaktów z poprawnym adresem.</p>
        ) : (
          result.items.map((c, i) => (
            <label
              key={c.email + i}
              className="flex cursor-pointer items-center gap-3 border-b border-slate-100 p-2.5 last:border-0 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <input
                className="size-4 shrink-0 accent-blue-700"
                type="checkbox"
                checked={selected.includes(c.email)}
                onChange={(e) =>
                  update(
                    e.target.checked
                      ? [...selected, c.email]
                      : selected.filter((a) => a !== c.email),
                  )
                }
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <strong className="block">{c.name}</strong>
                <span className={subtle}>{c.email}</span>
              </span>
            </label>
          ))
        )}
      </div>
      {(page > 0 || result?.more) && (
        <div className="flex items-center justify-between gap-1">
          <button
            className={secondary}
            disabled={page === 0}
            onClick={() => navigate(search, page - 1)}
          >
            Wstecz
          </button>
          <span className={subtle}>{page + 1}</span>
          <button
            className={secondary}
            disabled={!result?.more}
            onClick={() => navigate(search, page + 1)}
          >
            Dalej
          </button>
        </div>
      )}
    </div>
  );
}
