"use client";
import type { GrantWorkflowMode } from "@/lib/grants/workflow";

export default function GrantWorkflowChoice({
  value,
  disabled,
  onSelect,
}: {
  value: string;
  disabled: boolean;
  onSelect: (mode: GrantWorkflowMode) => void;
}) {
  return (
    <fieldset
      className="rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-950 sm:p-7"
      disabled={disabled}
    >
      <legend className="px-2 text-lg font-semibold">
        Co chcesz teraz przekazać klientowi?
      </legend>
      <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
        Wybierz cel tego etapu. Możesz wrócić do dokumentów do podpisu po
        otrzymaniu brakujących załączników.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(
          [
            [
              "collection",
              "Tylko brakujące załączniki",
              "Nie mam jeszcze wszystkich danych, np. zaświadczenia OSD. Klient uzupełni wskazane braki. DNSH, protokół i pełnomocnictwo nie będą generowane ani udostępniane.",
            ],
            [
              "signatures",
              "Dokumenty do podpisu",
              "Mam dane potrzebne do przygotowania DNSH, protokołu i pełnomocnictwa, w tym datę przyłączenia z OSD. Sprawdzę dokumenty przed wysyłką.",
            ],
          ] as const
        ).map(([mode, title, description]) => (
          <label
            key={mode}
            className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-4 ${value === mode ? "border-blue-700 bg-blue-50 dark:border-blue-400 dark:bg-blue-950" : "border-slate-200 dark:border-slate-700"}`}
          >
            <input
              type="radio"
              name="grant-workflow-mode"
              value={mode}
              checked={value === mode}
              onChange={() => onSelect(mode)}
              className="mt-1 h-5 w-5 shrink-0 accent-blue-700"
            />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="mt-2 block text-sm leading-6 text-slate-600 dark:text-slate-300">
                {description}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
