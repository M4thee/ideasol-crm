"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { Dashboard, Job } from "@/lib/scheduling/model";
import TrialSetup from "./TrialSetup";
import TrialBoard from "./TrialBoard";
import { badge, eyebrow, secondary } from "./Shared";

class AccessDenied extends Error {}
class ConfirmEdit extends Error {}

async function load(
  saleId: string,
  payload?: Record<string, unknown>,
): Promise<Dashboard> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sesja wygasła. Zaloguj się ponownie.");
  const r = await fetch("/api/sales/" + saleId + "/scheduling-trial", {
    method: payload ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + data.session.access_token,
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (r.status === 403 || r.status === 401) throw new AccessDenied();
  const result = await r.json();
  if (r.status === 409 && result.confirmEdit)
    throw new ConfirmEdit(result.error);
  if (!r.ok)
    throw new Error(result.error || "Nie udało się odczytać zapytania.");
  return result;
}

export default function ScheduleTrial({
  saleId,
  number,
  job,
  manual,
  archived,
}: {
  saleId: string;
  number: string;
  job: Job;
  manual: boolean;
  archived: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [denied, setDenied] = useState(false);
  const [available, setAvailable] = useState("");
  useEffect(() => {
    if (!archived) return;
    let current = true;
    load(saleId)
      .then((r) => {
        if (current && r.trial?.choice) setAvailable(saleId);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [saleId, archived]);
  if (denied || (archived && available !== saleId)) return null;
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-2 rounded-xl bg-[#102e49] px-4 py-3 text-sm font-bold text-white hover:bg-[#194966]"
        onClick={() => setOpen(true)}
      >
        {archived ? "Wynik testu montażu" : "Umów montaż"}{" "}
        <span className="rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-900">
          Test
        </span>
      </button>
      {open && (
        <TrialDialog
          key={saleId}
          {...{ saleId, number, job, manual, archived }}
          onDenied={setDenied}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function TrialDialog({
  saleId,
  number,
  job,
  manual,
  archived,
  onDenied,
  close,
}: {
  saleId: string;
  number: string;
  job: Job;
  manual: boolean;
  archived: boolean;
  close: () => void;
  onDenied: (denied: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<{
    message: string;
    payload: Record<string, unknown>;
  } | null>(null);
  const trial = dashboard?.trial;
  const running = useRef(false);
  const polling = Boolean(trial) && !editing;
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
      el.close();
    };
  }, []);

  useEffect(() => {
    let current = true;
    async function read() {
      if (document.hidden || running.current) return;
      try {
        const result = await load(saleId);
        if (current && !running.current) {
          setDashboard((old) =>
            old?.trial?.id === result.trial?.id &&
            old?.trial?.revision === result.trial?.revision &&
            JSON.stringify(old?.crews) === JSON.stringify(result.crews) &&
            JSON.stringify(old?.trial?.invitations.map((c) => c.testCode)) ===
              JSON.stringify(
                result.trial?.invitations.map((c) => c.testCode),
              ) &&
            old
              ? old
              : result,
          );
        }
      } catch (e) {
        if (current && e instanceof AccessDenied) return onDenied(true);
        if (current && !running.current)
          setError(e instanceof Error ? e.message : "Błąd połączenia.");
      }
    }
    if (!dashboard) void read();
    if (!polling && dashboard) return;
    const interval = polling ? window.setInterval(read, 15000) : undefined;
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      current = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [saleId, polling, dashboard, onDenied]);

  async function act(payload?: Record<string, unknown>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const data = await load(
        saleId,
        payload
          ? { ...payload, id: trial?.id, revision: trial?.revision }
          : undefined,
      );
      setDashboard(data);
      setEditing(false);
      setPending(null);
      if (payload) ref.current?.scrollTo(0, 0);
    } catch (e) {
      if (e instanceof AccessDenied) return onDenied(true);
      if (e instanceof ConfirmEdit && payload) {
        setPending({ message: e.message, payload });
        ref.current?.scrollTo(0, 0);
        return;
      }
      setPending(null);
      setError(e instanceof Error ? e.message : "Błąd połączenia.");
      ref.current?.scrollTo(0, 0);
    } finally {
      setBusy(false);
      running.current = false;
    }
  }

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) close();
      }}
      aria-labelledby="schedule-heading"
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(94vw,800px)] max-w-none overflow-y-auto overscroll-contain rounded-3xl bg-slate-50 text-slate-900 shadow-2xl backdrop:bg-slate-950/60"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
        <div>
          <p className={eyebrow}>{number}</p>
          <h2 id="schedule-heading" className="text-xl font-bold sm:text-2xl">
            {editing ? "Edytuj zapytanie" : "Umów montaż"}
          </h2>
        </div>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={close}
        >
          Zamknij
        </button>
      </header>
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span className={badge}>Tryb testowy</span>Bez wysyłki SMS, e-maili i
          Teams. Bez rezerwacji montażu.
        </div>
        {error && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800"
            role="alert"
          >
            {error}
            <button className={secondary} disabled={busy} onClick={() => act()}>
              {editing ? "Porzuć zmiany i odśwież" : "Odśwież"}
            </button>
          </div>
        )}
        {pending && (
          <section
            role="alert"
            className="space-y-3 rounded-xl border border-amber-400 bg-amber-50 p-4 text-amber-950"
          >
            <strong>Potwierdź zmianę zapytania</strong>
            <p>{pending.message}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => setPending(null)}
              >
                Wróć do edycji
              </button>
              <button
                type="button"
                className="rounded-xl bg-red-700 px-4 py-2 text-sm font-bold text-white"
                disabled={busy}
                onClick={() => act({ ...pending.payload, confirmEdit: true })}
              >
                Potwierdź i zapisz zmiany
              </button>
            </div>
          </section>
        )}
        {!dashboard ? (
          !error && <p role="status">Pobieram listę ekip…</p>
        ) : trial && !editing ? (
          <TrialBoard
            key={trial.id + ":" + trial.revision}
            trial={trial}
            archived={archived}
            crews={dashboard.crews}
            busy={busy}
            act={act}
            edit={() => {
              setEditing(true);
              setError("");
              ref.current?.scrollTo(0, 0);
            }}
            refresh={() => act()}
          />
        ) : archived ? (
          <p>Brak testowego zapytania dla tej sprzedaży.</p>
        ) : (
          <TrialSetup
            existing={editing && trial ? trial : undefined}
            onCancel={() => {
              setEditing(false);
              setError("");
              setPending(null);
              ref.current?.scrollTo(0, 0);
              void act();
            }}
            job={job}
            manual={manual}
            crews={dashboard.crews}
            busy={busy || Boolean(pending)}
            onCreate={act}
          />
        )}
      </div>
    </dialog>
  );
}
