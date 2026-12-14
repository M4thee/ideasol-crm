"use client";

import { useEffect, useState } from "react";
import { dayLabel, money, type PortalView } from "@/lib/scheduling/model";
import Availability from "./Availability";
import {
  card,
  eyebrow,
  input,
  JobDetails,
  label,
  primary,
  secondary,
} from "./Shared";

async function portal(
  action: "open" | "reply",
  data: Record<string, unknown> = {},
): Promise<PortalView> {
  const response = await fetch("/api/montaz", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...data,
      action,
      link: window.location.hash.slice(1),
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

export default function InstallerReply() {
  const [view, setView] = useState<PortalView | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dates, setDates] = useState<string[]>([]);
  const [interested, setInterested] = useState<boolean | null>(null);
  const [counter, setCounter] = useState(false);
  const [price, setPrice] = useState("");
  useEffect(() => {
    let current = true;
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    portal("open")
      .then((data) => {
        if (current) setView(data);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
      window.removeEventListener("hashchange", reload);
    };
  }, []);
  if (!view)
    return (
      <p className={card} role="status">
        {error || "Otwieram zapytanie…"}
      </p>
    );
  const { name, spec, answer } = view;
  return (
    <>
      <div>
        <p className={eyebrow}>{name}</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">
          Zapytanie o montaż
        </h1>
      </div>
      <JobDetails spec={spec} />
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
              <p className="mt-1 font-bold">{money(answer.rate)}</p>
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
            if (saving || interested === null) return;
            setSaving(true);
            setError("");
            try {
              setView(
                await portal("reply", {
                  interested,
                  dates,
                  rate: counter ? price : null,
                }),
              );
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
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {[true, false].map((v) => (
                <button
                  type="button"
                  aria-pressed={interested === v}
                  key={String(v)}
                  onClick={() => {
                    setInterested(v);
                    setError("");
                  }}
                  className={interested === v ? primary : secondary}
                >
                  {v ? "Tak, podajemy terminy" : "Nie podejmiemy się"}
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
                  Akceptujemy {money(spec.rate)}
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
                    Własna stawka za całość (zł netto)
                    <input
                      className={input}
                      inputMode="decimal"
                      required
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                    />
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
              className={primary + " w-full"}
              disabled={saving || (interested && !dates.length)}
            >
              {saving
                ? "Zapisuję…"
                : interested
                  ? "Zapisz zgłoszenie testowe"
                  : "Potwierdź odmowę"}
            </button>
          )}
        </form>
      )}
    </>
  );
}
