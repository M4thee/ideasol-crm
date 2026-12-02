"use client";
import { useState } from "react";
import type { GrantAddressChoice } from "@/lib/grants/prefill";

export default function GrantAddressField({
  id,
  value,
  choices,
  disabled,
  invalid,
  describedBy,
  onChange,
}: {
  id: string;
  value: string;
  choices: GrantAddressChoice[];
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: string, choice?: GrantAddressChoice) => void;
}) {
  const [editing, setEditing] = useState(false);
  const selected = choices.find((choice) => choice.value === value);
  const style = `mt-2 min-h-12 w-full rounded-xl border bg-slate-50 p-3 dark:bg-slate-950 ${invalid ? "border-red-500 ring-1 ring-red-500" : "border-slate-300"}`;
  return (
    <div>
      <div className="flex items-start gap-2">
        <select
          id={id}
          value={selected?.id || "custom"}
          disabled={disabled}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={style}
          onChange={(event) => {
            const choice = choices.find(
              (item) => item.id === event.target.value,
            );
            if (choice) {
              onChange(choice.value, choice);
              setEditing(false);
            } else setEditing(true);
          }}
        >
          <option value="custom">
            {value ? `Własny adres: ${value}` : "Wybierz adres…"}
          </option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}: {choice.value}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled}
          className="mt-2 min-h-12 rounded-xl border border-slate-300 px-4 font-semibold text-emerald-700 disabled:opacity-50"
          aria-expanded={editing}
          aria-controls={`${id}-edit`}
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Gotowe" : "Edytuj"}
        </button>
      </div>
      {editing && (
        <textarea
          id={`${id}-edit`}
          aria-label="Edytuj adres"
          value={value}
          disabled={disabled}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          maxLength={500}
          rows={3}
          className={style}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {!editing && value && (
        <p className="mt-2 break-words text-sm text-slate-600 dark:text-slate-300">
          {value}
        </p>
      )}
      {!choices.length && !disabled && (
        <p className="mt-2 text-sm text-slate-500">
          Brak adresów w umowie. Użyj przycisku „Edytuj”.
        </p>
      )}
    </div>
  );
}
