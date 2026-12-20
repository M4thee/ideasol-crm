"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  isMailingSender,
  mailingSenders,
  mailingZone,
  parseSchedule,
  warsawMinute,
} from "@/lib/mailing/schedule";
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

type Summary = {
  id: string;
  subject: string;
  created_at: string;
  scheduled_at: string | null;
};
type Config = {
  sender: string | null;
  sendingAccount: string | null;
  history: Summary[];
};
const labels = {
  cancelled: "Odwołano",
  sender_denied: "Brak uprawnienia nadawcy",
  queued: "W kolejce",
  sending: "Wysyłanie",
  accepted: "Przyjęto przez serwer",
  failed: "Nie wysłano",
  unknown: "Brak potwierdzenia",
};
type Report = {
  id: string;
  sender: string;
  scheduled_at: string | null;
  planned: boolean;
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
    timeZone: mailingZone,
  });
}

function History({
  items,
  sendingAccount,
  current,
  choose,
  reuse,
}: {
  items: Summary[];
  sendingAccount: string | null;
  current: string;
  choose: (id: string) => void;
  reuse: (source: Pick<Report, "message" | "sender">) => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reload, setReload] = useState(0);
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
          timer = setTimeout(
            load,
            data.planned && data.scheduled_at
              ? Math.max(
                  1000,
                  Math.min(
                    60000,
                    Date.parse(data.scheduled_at) - Date.now() + 500,
                  ),
                )
              : 12000,
          );
      } catch (e) {
        if (!ctrl.signal.aborted) setError((e as Error).message);
      }
    }
    void load();
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [current, reload]);
  const active = report?.id === current ? report : null;
  const cancelled = active?.recipients.some((r) => r.status === "cancelled");
  async function cancel() {
    if (
      !active?.planned ||
      !active.scheduled_at ||
      cancelling ||
      !window.confirm(
        "Odwołać wysyłkę „" +
          active.message.subject +
          "” zaplanowaną na " +
          date(active.scheduled_at) +
          "?",
      )
    )
      return;
    setCancelling(true);
    try {
      await api("", { action: "cancel", id: active.id, confirmed: true });
      setReport(null);
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCancelling(false);
    }
  }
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
            disabled={cancelling}
            value={current}
            onChange={(e) => choose(e.target.value)}
          >
            {items.map((row) => (
              <option key={row.id} value={row.id}>
                {date(row.scheduled_at || row.created_at)} · {row.subject}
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
            {active.scheduled_at && (
              <div className="space-y-2 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
                <p className="font-semibold" role="status">
                  {cancelled
                    ? "Wysyłka odwołana"
                    : active.planned
                      ? "Zaplanowano wysyłkę"
                      : "Planowany termin"}
                </p>
                <p className={subtle}>
                  {date(active.scheduled_at)} · czas polski
                </p>
                {active.planned && (
                  <button
                    className={secondary}
                    disabled={cancelling}
                    onClick={cancel}
                  >
                    Odwołaj wysyłkę
                  </button>
                )}
              </div>
            )}
            {active.recipients.some((r) => r.status === "sender_denied") && (
              <p className={warning}>
                Serwer pocztowy odmówił wysyłki jako {active.sender}.{" "}
                {sendingAccount && sendingAccount !== active.sender
                  ? `Sprawdź w Microsoft 365, czy konto ${sendingAccount} ma uprawnienie „Wyślij jako” dla tej skrzynki.`
                  : "Sprawdź uprawnienia nadawcy w Microsoft 365."}
              </p>
            )}
            {!active.planned && !cancelled && (
              <>
                <p role="status" className="font-bold">
                  Serwer pocztowy przyjął {accepted} z{" "}
                  {active.recipients.length} wiadomości
                </p>
                <p className={subtle}>
                  {active.recipients.some(
                    (r) => r.status === "queued" || r.status === "sending",
                  ) && "Wysyłka działa w tle. "}
                  Przyjęcie przez serwer nie potwierdza dostarczenia do skrzynki
                  odbiorcy.
                </p>
              </>
            )}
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
                        : r.status === "failed" ||
                            r.status === "unknown" ||
                            r.status === "sender_denied"
                          ? "text-red-700 dark:text-red-300"
                          : "text-blue-700 dark:text-blue-300")
                    }
                  >
                    {active.planned && r.status === "queued"
                      ? "Zaplanowano"
                      : labels[r.status]}
                  </span>
                  {r.finished_at && (
                    <time className="w-full text-xs text-slate-500">
                      {date(r.finished_at)}
                    </time>
                  )}
                </div>
              ))}
            </div>
            <button className={secondary} onClick={() => reuse(active)}>
              Użyj treści bez odbiorców
            </button>
          </>
        )}
      </section>
      {active && <Preview message={active.message} sender={active.sender} />}
    </div>
  );
}

export default function MailingPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [message, setMessage] = useState(christmas);
  const [sender, setSender] = useState("wycena@ideasol.pl");
  const [schedule, setSchedule] = useState<{
    day: string;
    time: string;
  } | null>(null);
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
          if (result.sender) setSender(result.sender);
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
        {error && (
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              className={primary}
              onClick={() => window.location.reload()}
            >
              Spróbuj ponownie
            </button>
            <Link href="/" target="_blank" rel="noopener" className={secondary}>
              Przejdź do logowania
            </Link>
          </div>
        )}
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
  const localTime = schedule ? schedule.day + "T" + schedule.time : null;
  const parsed = schedule ? parseSchedule(localTime) : null;
  const senderPicker = (
    <label className="block text-sm font-semibold">
      Nadawca
      <select
        className={field}
        disabled={busy}
        value={sender}
        onChange={(event) => {
          change();
          setSender(event.target.value);
        }}
      >
        {mailingSenders.map((address) => (
          <option key={address} value={address}>
            {address}
          </option>
        ))}
      </select>
    </label>
  );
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
  function reuse(source: Pick<Report, "message" | "sender">) {
    change();
    setSchedule(null);
    setMessage(source.message);
    if (isMailingSender(source.sender)) setSender(source.sender);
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
      parsed?.error ||
      problem ||
      recipientError
    )
      return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      requestId.current ||= crypto.randomUUID();
      const result = await api<{ id: string; scheduled_at: string | null }>(
        "",
        {
          action: schedule ? "schedule" : "send",
          schedule: localTime,
          id: requestId.current,
          confirmed: true,
          count,
          sender,
          message,
          recipients,
        },
      );
      const item = {
        id: result.id,
        subject: message.subject,
        created_at: new Date().toISOString(),
        scheduled_at: result.scheduled_at,
      };
      setConfig({
        ...config,
        history: [item, ...config.history.filter((m) => m.id !== item.id)],
      });
      setSelected(result.id);
      setCrm([]);
      setManual("");
      setSchedule(null);
      setChecked(false);
      setStep(0);
      setHistory(true);
      requestId.current = "";
      setNotice(
        (result.scheduled_at
          ? "Zaplanowano wysyłkę na " +
            date(result.scheduled_at) +
            " (czas polski). "
          : "Dodano do kolejki. ") +
          "Liczba osobnych wiadomości · " +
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
          sendingAccount={config.sendingAccount}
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
                <>
                  {senderPicker}
                  <Editor
                    message={message}
                    change={(m) => {
                      change();
                      setMessage(m);
                    }}
                    busy={busy}
                    setBusy={setBusy}
                  />
                </>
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
                    <>
                      <div className="rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-800 [overflow-wrap:anywhere]">
                        <p className={subtle}>Temat</p>
                        <p className="mb-3 font-semibold">{message.subject}</p>
                        {senderPicker}
                      </div>
                      <fieldset disabled={busy} className="min-w-0 space-y-3">
                        <legend className="mb-2 text-sm font-semibold">
                          Termin wysyłki
                        </legend>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            aria-pressed={!schedule}
                            className={!schedule ? primary : secondary}
                            onClick={() => {
                              if (schedule) {
                                change();
                                setSchedule(null);
                              }
                            }}
                          >
                            Teraz
                          </button>
                          <button
                            aria-pressed={!!schedule}
                            className={schedule ? primary : secondary}
                            onClick={() => {
                              if (!schedule) {
                                change();
                                setSchedule({ day: "", time: "" });
                              }
                            }}
                          >
                            Zaplanuj
                          </button>
                        </div>
                        {schedule && (
                          <>
                            <div className="grid gap-3 sm:grid-cols-[3fr_2fr]">
                              <label className="min-w-0 text-sm font-semibold">
                                Data
                                <input
                                  className={field + " min-w-0"}
                                  type="date"
                                  required
                                  min={warsawMinute(Date.now()).slice(0, 10)}
                                  value={schedule.day}
                                  onChange={(event) => {
                                    change();
                                    setSchedule({
                                      ...schedule,
                                      day: event.target.value,
                                    });
                                  }}
                                />
                              </label>
                              <label className="min-w-0 text-sm font-semibold">
                                Godzina
                                <input
                                  className={field + " min-w-0"}
                                  type="time"
                                  required
                                  step={60}
                                  value={schedule.time}
                                  onChange={(event) => {
                                    change();
                                    setSchedule({
                                      ...schedule,
                                      time: event.target.value,
                                    });
                                  }}
                                />
                              </label>
                            </div>
                            <p className={subtle}>
                              Czas polski (Warszawa). To termin rozpoczęcia
                              wysyłki. Wiadomości wychodzą kolejno.
                            </p>
                            {parsed?.error && schedule.day && schedule.time && (
                              <p role="alert" className={warning}>
                                {parsed.error}
                              </p>
                            )}
                          </>
                        )}
                      </fieldset>
                    </>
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
                        disabled={busy || !!parsed?.error}
                        checked={checked}
                        onChange={(e) => setChecked(e.target.checked)}
                      />
                      <span>
                        Potwierdzam wysyłkę z adresu <strong>{sender}</strong>{" "}
                        do wszystkich wskazanych osób
                        {parsed?.iso
                          ? " w terminie " + date(parsed.iso) + " (czas polski)"
                          : ""}
                        .
                      </span>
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
                    disabled={
                      busy || !config.sender || !checked || !!parsed?.error
                    }
                    onClick={send}
                  >
                    {busy
                      ? "Zapisywanie…"
                      : (schedule ? "Zaplanuj wysyłkę (" : "Wyślij (") +
                        count +
                        ")"}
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
            <Preview message={message} sender={sender} />
          </div>
        </>
      )}
    </main>
  );
}
