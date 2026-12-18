"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  christmas,
  messageError,
  parseAddresses,
  recipientLimit,
  type MailingMessage,
} from "@/lib/mailing/message";
import {
  api,
  card,
  Contacts,
  Editor,
  field,
  Preview,
  primary,
  secondary,
  subtle,
  warning,
} from "./editor";

type Summary = { id: string; subject: string; created_at: string };
type Config = { sender: string | null; history: Summary[] };
const labels = {
  queued: "W kolejce",
  sending: "Wysyłanie",
  accepted: "Przyjęto przez serwer",
  failed: "Nie wysłano",
  unknown: "Brak potwierdzenia",
};
type Report = {
  id: string;
  sender: string;
  message: MailingMessage;
  recipients: {
    email: string;
    status: keyof typeof labels;
    finished_at: string | null;
  }[];
};
function date(value: string) {
  return new Date(value).toLocaleString("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function History({
  items,
  current,
  choose,
  reuse,
}: {
  items: Summary[];
  current: string;
  choose: (id: string) => void;
  reuse: (m: MailingMessage) => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!current) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await api<Report>(
          "?id=" + current,
          undefined,
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setReport(data);
        setError("");
        if (
          data.recipients.some(
            (r) => r.status === "queued" || r.status === "sending",
          )
        )
          timer = setTimeout(load, 12000);
      } catch (e) {
        if (!ctrl.signal.aborted) setError((e as Error).message);
      }
    }
    void load();
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [current]);
  const active = report?.id === current ? report : null;
  const accepted =
    active?.recipients.filter((r) => r.status === "accepted").length || 0;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className={card + " space-y-4"}>
        <h2 className="text-xl font-bold">Historia wysyłek</h2>
        {items.length ? (
          <select
            className={field}
            aria-label="Ostatnie wysyłki"
            value={current}
            onChange={(e) => choose(e.target.value)}
          >
            {items.map((row) => (
              <option key={row.id} value={row.id}>
                {date(row.created_at)} · {row.subject}
              </option>
            ))}
          </select>
        ) : (
          <p className={subtle}>Nie masz jeszcze żadnych wysyłek.</p>
        )}
        {error && (
          <p role="alert" className={warning}>
            {error}
          </p>
        )}
        {current && !active && !error && <p>Wczytywanie…</p>}
        {active && (
          <>
            <p className={subtle}>Nadawca · {active.sender}</p>
            <p role="status" className="font-bold">
              Serwer pocztowy przyjął {accepted} z {active.recipients.length}{" "}
              wiadomości
            </p>
            <p className={subtle}>
              Wysyłka działa w tle. Przyjęcie przez serwer nie potwierdza
              dostarczenia do skrzynki odbiorcy.
            </p>
            <div className="max-h-96 divide-y divide-slate-200 overflow-auto text-sm dark:divide-slate-700">
              {active.recipients.map((r) => (
                <div
                  key={r.email}
                  className="flex flex-wrap justify-between gap-1 py-3"
                >
                  <span className="[overflow-wrap:anywhere]">{r.email}</span>
                  <span
                    className={
                      "font-semibold " +
                      (r.status === "accepted"
                        ? "text-emerald-700 dark:text-emerald-300"
                        : r.status === "failed" || r.status === "unknown"
                          ? "text-red-700 dark:text-red-300"
                          : "text-blue-700 dark:text-blue-300")
                    }
                  >
                    {labels[r.status]}
                  </span>
                  {r.finished_at && (
                    <time className="w-full text-xs text-slate-500">
                      {date(r.finished_at)}
                    </time>
                  )}
                </div>
              ))}
            </div>
            <button className={secondary} onClick={() => reuse(active.message)}>
              Użyj treści bez odbiorców
            </button>
          </>
        )}
      </section>
      {active && <Preview message={active.message} />}
    </div>
  );
}

export default function MailingPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [message, setMessage] = useState(christmas);
  const [crm, setCrm] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const requestId = useRef("");
  const sending = useRef(false);
  useEffect(() => {
    const ctrl = new AbortController();
    api<Config>("", undefined, ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) {
          setConfig(result);
          setSelected(result.history[0]?.id || "");
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, []);
  if (!config)
    return (
      <main className={card}>
        <p role="status">{error || "Sprawdzam dostęp…"}</p>
      </main>
    );
  const { valid, invalid } = parseAddresses(manual);
  const recipients = [...new Set([...crm, ...valid])];
  const count = recipients.length;
  const duplicates =
    crm.length + manual.split(/[\s,;]+/).filter(Boolean).length - count;
  const recipientError = invalid.length
    ? "Popraw adresy · " + invalid.join(", ")
    : count > recipientLimit
      ? "W jednej wysyłce możesz wskazać do " + recipientLimit + " adresów."
      : count === 0
        ? "Wybierz przynajmniej jeden adres."
        : "";
  const problem = messageError(message);
  function navigate(n: number) {
    setError("");
    setStep(n);
    setChecked(false);
    setNotice("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function change() {
    requestId.current = "";
    setError("");
    setChecked(false);
  }
  function reuse(m: MailingMessage) {
    change();
    setMessage(m);
    setManual("");
    setCrm([]);
    setHistory(false);
    navigate(0);
  }
  async function send() {
    if (
      sending.current ||
      !config?.sender ||
      busy ||
      step !== 2 ||
      !checked ||
      problem ||
      recipientError
    )
      return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      requestId.current ||= crypto.randomUUID();
      const result = await api<{ id: string }>("", {
        action: "send",
        id: requestId.current,
        confirmed: true,
        count,
        sender: config.sender,
        message,
        recipients,
      });
      const item = {
        id: result.id,
        subject: message.subject,
        created_at: new Date().toISOString(),
      };
      setConfig({
        ...config,
        history: [item, ...config.history.filter((m) => m.id !== item.id)],
      });
      setSelected(result.id);
      setCrm([]);
      setManual("");
      setChecked(false);
      setStep(0);
      setHistory(true);
      requestId.current = "";
      setNotice(
        "Dodano do kolejki. Liczba osobnych wiadomości · " +
          count +
          ". Możesz zamknąć tę stronę.",
      );
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError((e as Error).message);
      setChecked(false);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="space-y-5 py-5 text-slate-900 dark:text-slate-100">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link
            href="/admin/users"
            className="text-sm font-semibold text-blue-700 dark:text-blue-300"
          >
            Panel administratora
          </Link>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">Mailing</h1>
        </div>
        <button
          className={secondary}
          disabled={busy}
          onClick={() => {
            setHistory(!history);
            setChecked(false);
            setNotice("");
          }}
        >
          {history ? "Wróć do edytora" : "Historia wysyłek"}
        </button>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-2xl bg-emerald-100 p-4 font-medium text-emerald-900"
        >
          {notice}
        </p>
      )}
      {history ? (
        <History
          items={config.history}
          current={selected}
          choose={setSelected}
          reuse={reuse}
        />
      ) : (
        <>
          <nav aria-label="Etapy mailingu" className="flex flex-wrap gap-2">
            {["Wiadomość", "Odbiorcy", "Podsumowanie"].map((item, i) => (
              <button
                key={i}
                onClick={() => navigate(i)}
                disabled={
                  busy || (i > 0 && !!problem) || (i > 1 && !!recipientError)
                }
                aria-current={i === step ? "step" : undefined}
                className={i === step ? primary : secondary}
              >
                {i + 1}. {item}
                {i === 1 && count > 0 ? " (" + count + ")" : ""}
              </button>
            ))}
          </nav>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <section className={card + " space-y-5"}>
              {!config.sender && (
                <p className={warning}>
                  Wysyłka jest niedostępna. Sprawdź konfigurację poczty w
                  głównym CRM.
                </p>
              )}
              {step === 0 ? (
                <Editor
                  message={message}
                  change={(m) => {
                    change();
                    setMessage(m);
                  }}
                  busy={busy}
                  setBusy={setBusy}
                />
              ) : (
                <>
                  <h2 className="text-xl font-bold">
                    {step === 1
                      ? "Wybierz odbiorców"
                      : "Sprawdź przed wysłaniem"}
                  </h2>
                  {step === 1 ? (
                    <>
                      <Contacts
                        selected={crm}
                        update={(values) => {
                          change();
                          setCrm(values);
                        }}
                      />
                      <label className="block text-sm font-semibold">
                        Dodatkowe adresy e-mail
                        <textarea
                          className={field}
                          rows={3}
                          value={manual}
                          placeholder="np. kontakt@example.com"
                          onChange={(e) => {
                            change();
                            setManual(e.target.value);
                          }}
                        />
                        <span className={subtle}>
                          Rozdziel adresy przecinkiem, średnikiem lub nowym
                          wierszem.
                        </span>
                      </label>
                    </>
                  ) : (
                    <div className="rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-800 [overflow-wrap:anywhere]">
                      <p className={subtle}>Nadawca</p>
                      <p className="mb-3 font-semibold">
                        IdeaSol &lt;{config.sender}&gt;
                      </p>
                      <p className={subtle}>Temat</p>
                      <p className="font-semibold">{message.subject}</p>
                    </div>
                  )}
                  <div>
                    <p className="mb-1 font-bold">Odbiorcy · {count}</p>
                    <p className={subtle}>
                      Każda osoba otrzyma osobny e-mail. Pozostałe adresy będą
                      niewidoczne.
                    </p>
                    {!invalid.length && duplicates > 0 && (
                      <p className="mt-2 text-sm font-medium text-blue-700 dark:text-blue-300">
                        Pominięte powtórzenia · {duplicates}
                      </p>
                    )}
                    <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-auto text-sm dark:divide-slate-700">
                      {recipients.map((address) => (
                        <li
                          key={address}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <span className="[overflow-wrap:anywhere]">
                            {address}
                          </span>
                          {step === 1 && (
                            <button
                              className="p-1 text-sm font-semibold text-red-700 dark:text-red-300"
                              aria-label={"Usuń " + address}
                              onClick={() => {
                                change();
                                setCrm(crm.filter((a) => a !== address));
                                setManual(
                                  manual
                                    .split(/[\s,;]+/)
                                    .filter(
                                      (a) => a && a.toLowerCase() !== address,
                                    )
                                    .join("\n"),
                                );
                              }}
                            >
                              Usuń
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {step === 2 && (
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-blue-50 p-4 text-sm font-semibold text-blue-950 dark:bg-blue-950 dark:text-blue-100">
                      <input
                        className="mt-0.5 size-5 shrink-0 accent-blue-700"
                        type="checkbox"
                        disabled={busy}
                        checked={checked}
                        onChange={(e) => setChecked(e.target.checked)}
                      />
                      Sprawdziłem treść i listę odbiorców. Potwierdzam wysyłkę
                      do wszystkich wskazanych osób.
                    </label>
                  )}
                </>
              )}
              {error && (
                <p role="alert" className={warning}>
                  {error}
                </p>
              )}
              {(step === 0 ? problem : recipientError) && (
                <p role="status" className={warning}>
                  {step === 0 ? problem : recipientError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-700">
                {step > 0 && (
                  <button
                    className={secondary}
                    disabled={busy}
                    onClick={() => navigate(step - 1)}
                  >
                    Wstecz
                  </button>
                )}
                {step === 2 ? (
                  <button
                    className={primary}
                    disabled={busy || !config.sender || !checked}
                    onClick={send}
                  >
                    {busy ? "Dodawanie do kolejki…" : "Wyślij (" + count + ")"}
                  </button>
                ) : (
                  <button
                    className={primary + " ml-auto"}
                    disabled={
                      busy || !!problem || (step === 1 && !!recipientError)
                    }
                    onClick={() => navigate(step + 1)}
                  >
                    {step === 0 ? "Wybierz odbiorców" : "Sprawdź wysyłkę"}
                  </button>
                )}
              </div>
            </section>
            <Preview message={message} />
          </div>
        </>
      )}
    </main>
  );
}
