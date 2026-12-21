"use client";

import { useState } from "react";
import {
  profitToday, validProfitQuarantineDate, formatProfitQuarantineDate,
  type ProfitQuarantineAction, type ProfitQuarantineEntry,
} from "@/lib/profit/quarantine";

const inputClass = "mt-2 h-11 w-full rounded-xl border border-slate-300 px-3 dark:border-slate-700 dark:bg-slate-950";

export function ProfitQuarantineFields({ value, onChange, disabled = false }: {
  value: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={value !== null} disabled={disabled}
          onChange={(event) => onChange(event.target.checked ? "" : null)}
          className="h-4 w-4 accent-[#0e6b7b]" />
        Kwarantanna punktów
      </label>
      {value !== null && (
        <label className="mt-3 block text-sm font-bold">
          Kwarantanna do (włącznie)
          <input type="date" required min={profitToday()} value={value}
            disabled={disabled} onChange={(event) => onChange(event.target.value)} className={inputClass} />
        </label>
      )}
      <p className="mt-2 text-xs leading-5 text-slate-500">
        {value !== null ? "Punkty pozostaną oczekujące do końca wybranego dnia. Od następnego dnia będą dostępne na aktywowanym, aktywnym koncie." : "Bez kwarantanny punkty od razu trafią do dostępnego salda."}
      </p>
    </div>
  );
}

export type ProfitQuarantineChange = {
  action: "manage_quarantine";
  entryId: string;
  quarantineAction: ProfitQuarantineAction;
  quarantineUntil: string | null;
  reason: string;
};

const labels: Record<ProfitQuarantineAction, string> = {
  reschedule: "Zmień datę",
  release: "Odblokuj teraz",
  cancel: "Anuluj punkty",
};

export function ProfitQuarantineControls({ entry, busy, onSave }: {
  entry: ProfitQuarantineEntry;
  busy: boolean;
  onSave: (change: ProfitQuarantineChange) => Promise<boolean>;
}) {
  const [action, setAction] = useState<ProfitQuarantineAction | null>(null);
  const [date, setDate] = useState(entry.quarantine_until || "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  async function save() {
    if (!action) return;
    if (reason.trim().length < 5 || reason.trim().length > 500) {
      setError("Podaj powód (5–500 znaków).");
      return;
    }
    if (action === "reschedule" && !validProfitQuarantineDate(date)) {
      setError("Wybierz poprawną datę nie wcześniejszą niż dzisiaj.");
      return;
    }
    if (!window.confirm(`${labels[action]}: ${Number(entry.points).toLocaleString("pl-PL")} kWpkt?`)) return;
    setError("");
    if (await onSave({
      action: "manage_quarantine",
      entryId: entry.id,
      quarantineAction: action,
      quarantineUntil: action === "reschedule" ? date : null,
      reason: reason.trim(),
    })) {
      setAction(null);
      setReason("");
    } else {
      setError("Nie udało się zmienić kwarantanny. Sprawdź komunikat błędu i odśwież dane.");
    }
  }
  return (
    <div className="mt-2 min-w-48">
      <p className="text-xs font-bold text-amber-700 dark:text-amber-300">Do {formatProfitQuarantineDate(entry.quarantine_until || "")}</p>
      {!action ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {(Object.keys(labels) as ProfitQuarantineAction[]).map((item) => (
            <button key={item} type="button" disabled={busy} onClick={() => { setAction(item); setDate(entry.quarantine_until || ""); setError(""); }}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-bold disabled:opacity-50 dark:border-slate-700">{labels[item]}</button>
          ))}
        </div>
      ) : (
        <div className="mt-2 space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-sm font-bold">{labels[action]}</p>
          {action === "reschedule" && (
            <label className="block text-xs font-bold">Nowa data (włącznie)
              <input aria-label="Nowa data kwarantanny" type="date" min={profitToday()} value={date}
                onChange={(event) => setDate(event.target.value)} disabled={busy} className={inputClass} />
            </label>
          )}
          <label className="block text-xs font-bold">Powód (wymagany)
            <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} disabled={busy}
              className="mt-2 w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
          </label>
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => { setAction(null); setReason(""); setError(""); }} className="rounded-lg px-2 py-2 text-xs font-bold">Wróć</button>
            <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-[#0e6b7b] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Potwierdź</button>
          </div>
        </div>
      )}
    </div>
  );
}
