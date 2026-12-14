"use client";

import { useState, useRef } from "react";
import {
  dayLabel,
  hasInvoice,
  paymentLabel,
  readAmount,
  reimbursement,
  type CrewMessage,
  type PortalView,
} from "@/lib/scheduling/model";
import Availability from "./Availability";
import { card, eyebrow, input, JobDetails, label, secondary } from "./Shared";

const decisionButton =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 disabled:cursor-not-allowed disabled:opacity-50";
const accept =
  "bg-green-700 text-white hover:bg-green-800 focus-visible:outline-green-600";
const decline =
  "bg-red-700 text-white hover:bg-red-800 focus-visible:outline-red-600";

export function MessageHistory({ messages }: { messages: CrewMessage[] }) {
  const date = (at: string) =>
    new Date(at).toLocaleString("pl-PL", {
      timeZone: "Europe/Warsaw",
      dateStyle: "short",
      timeStyle: "short",
    });
  if (!messages.length) return null;
  return (
    <div className="space-y-4" aria-live="polite">
      {messages.map((m) => (
        <div key={m.id} className="space-y-2">
          <div className="mr-3 rounded-xl bg-slate-50 p-3">
            <p className="text-xs font-bold text-slate-600">
              Wasza wiadomość · {date(m.at)}
            </p>
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-sm">
              {m.text}
            </p>
          </div>
          {m.response && (
            <div className="ml-3 rounded-xl border-l-4 border-teal-600 bg-teal-50 p-3 dark:bg-teal-950">
              <p className="text-xs font-bold text-teal-800 dark:text-teal-200">
                Odpowiedź IdeaSol · {date(m.response.at)}
              </p>
              <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-sm">
                {m.response.text}
              </p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function InstallerReply({
  view,
  reply,
  comment,
}: {
  view: Extract<PortalView, { result: "open" }>;
  reply: (payload: Record<string, unknown>) => Promise<void>;
  comment: (messageId: string, text: string) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState("");
  const [sending, setSending] = useState(false);
  const messageId = useRef<string | null>(null);
  const [dates, setDates] = useState<string[]>([]);
  const [interested, setInterested] = useState<boolean | null>(null);
  const [counter, setCounter] = useState(false);
  const [price, setPrice] = useState("");
  const { name, spec, answer } = view;
  const proposal = readAmount(price);
  const refund = reimbursement(spec);
  return (
    <>
      <div>
        <p className={eyebrow}>{name}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">
          Zapytanie o montaż
        </h1>
      </div>
      <JobDetails spec={spec} />
      <section className={card + " space-y-3"}>
        <h2 className="text-lg font-bold">Pytanie lub komentarz</h2>
        <p className="text-sm text-slate-600">
          Masz pytania przed podjęciem decyzji? Zadaj je.
        </p>
        <MessageHistory messages={view.messages} />
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!message.trim() || saving || sending) return;
            setSending(true);
            setMessageError("");
            try {
              messageId.current ??= crypto.randomUUID();
              await comment(messageId.current, message.trim());
              messageId.current = null;
              setMessage("");
            } catch (err) {
              setMessageError(
                err instanceof Error
                  ? err.message
                  : "Nie udało się wysłać wiadomości.",
              );
            } finally {
              setSending(false);
            }
          }}
        >
          <textarea
            aria-label="Pytanie lub komentarz"
            className={input + " resize-y"}
            rows={3}
            maxLength={1000}
            placeholder="Np. Czy na miejscu będzie dostępne rusztowanie?"
            value={message}
            disabled={sending || saving}
            onChange={(e) => {
              setMessage(e.target.value);
              messageId.current = null;
              setMessageError("");
            }}
          />
          {messageError && (
            <p role="alert" className="text-sm font-bold text-red-700">
              {messageError}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-600">
              {message.length} / 1000
            </span>
            <button
              type="submit"
              className={secondary}
              disabled={saving || sending || !message.trim()}
            >
              {sending ? "Wysyłam…" : "Wyślij wiadomość"}
            </button>
          </div>
        </form>
      </section>
      {answer ? (
        <section className={card} role="status">
          <p className={eyebrow}>Odpowiedź zapisana</p>
          <h2 className="my-2 text-xl font-bold">
            {answer.interested
              ? "Dziękujemy za zgłoszenie!"
              : "Dziękujemy za odpowiedź."}
          </h2>
          {answer.interested && answer.rate ? (
            <>
              <p>{answer.dates.map(dayLabel).join(" · ")}</p>
              <p className="mt-1 font-bold">
                {paymentLabel(spec, answer.rate)}
              </p>
              <p className="mt-3 text-sm text-slate-600">
                Ostateczny termin wybiera koordynator IdeaSol. Możesz zamknąć tę
                stronę.
              </p>
            </>
          ) : (
            <p>
              Ekipa nie podejmie się tego montażu. Możesz zamknąć tę stronę.
            </p>
          )}
        </section>
      ) : (
        <form
          className={card + " space-y-5"}
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving || sending || interested === null) return;
            setSaving(true);
            setError("");
            try {
              await reply({ interested, dates, rate: counter ? price : null });
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : "Nie udało się zapisać odpowiedzi.",
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          <fieldset disabled={saving}>
            <legend className="text-lg font-bold">
              Czy interesuje Was ten montaż?
            </legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {[true, false].map((v) => (
                <button
                  type="button"
                  aria-pressed={interested === v}
                  key={String(v)}
                  onClick={() => {
                    setInterested(v);
                    setError("");
                  }}
                  className={[
                    decisionButton,
                    v ? accept : decline,
                    interested === v
                      ? "ring-2 ring-offset-2 dark:ring-offset-slate-900 " +
                        (v ? "ring-green-600" : "ring-red-600")
                      : "",
                  ].join(" ")}
                >
                  <svg
                    aria-hidden="true"
                    className="size-5 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={v ? "m5 12 4 4L19 6" : "M6 6l12 12M18 6 6 18"} />
                  </svg>
                  {v ? "Tak, podajemy terminy" : "Nie decydujemy się"}
                </button>
              ))}
            </div>
          </fieldset>
          {interested && (
            <fieldset disabled={saving}>
              <legend className="text-lg font-bold">Wybierz dogodne dni</legend>
              <p className="mt-1 text-sm text-slate-600">
                Możesz zaznaczyć kilka terminów, również w kolejnych miesiącach.
              </p>
              <Availability
                earliest={spec.earliest}
                dates={dates}
                onChange={setDates}
              />
              <div className="mt-3 space-y-3 border-t border-slate-200 pt-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    className="size-5 accent-teal-700"
                    type="radio"
                    name="price"
                    checked={!counter}
                    onChange={() => setCounter(false)}
                  />
                  Akceptujemy {paymentLabel(spec)}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    className="size-5 accent-teal-700"
                    type="radio"
                    name="price"
                    checked={counter}
                    onChange={() => setCounter(true)}
                  />
                  Proponujemy inną stawkę
                </label>
                {counter && (
                  <label className={label}>
                    Własna stawka za montaż (zł netto)
                    <input
                      className={input}
                      inputMode="decimal"
                      required
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                    />
                    {(refund > 0 || hasInvoice(spec)) && (
                      <span className="mt-2 block text-sm" aria-live="polite">
                        Zasady zwrotu za materiały pozostają bez zmian.
                        {proposal && (
                          <strong className="block">
                            {paymentLabel(spec, proposal)}
                          </strong>
                        )}
                      </span>
                    )}
                  </label>
                )}
              </div>
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              {error}
            </p>
          )}
          {interested !== null && (
            <button
              className={
                decisionButton + " w-full " + (interested ? accept : decline)
              }
              disabled={saving || sending || (interested && !dates.length)}
            >
              {saving
                ? "Zapisuję…"
                : interested
                  ? "Wyślij zgłoszenie"
                  : "Potwierdź odmowę"}
            </button>
          )}
        </form>
      )}
    </>
  );
}
