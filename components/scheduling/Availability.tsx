"use client";
import { useState } from "react";
import { dayLabel, today } from "@/lib/scheduling/model";
import { secondary } from "./Shared";

export default function Availability({
  earliest,
  dates,
  onChange,
}: {
  earliest: string;
  dates: string[];
  onChange: (dates: string[]) => void;
}) {
  const min = earliest > today() ? earliest : today();
  const [offset, setOffset] = useState(0);
  const month = new Date(min.slice(0, 7) + "-01T12:00:00Z");
  month.setUTCMonth(month.getUTCMonth() + offset);
  const start = (month.getUTCDay() + 6) % 7;
  const count = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const monthKey = month.toISOString().slice(0, 7);
  const toggle = (iso: string) =>
    onChange(
      dates.includes(iso)
        ? dates.filter((d) => d !== iso)
        : [...dates, iso].sort(),
    );
  return (
    <div>
      <div className="my-4 flex items-center justify-between gap-1">
        <button
          type="button"
          className={secondary}
          aria-label="Poprzedni miesiąc"
          disabled={!offset}
          onClick={() => setOffset(offset - 1)}
        >
          ‹
        </button>
        <strong className="capitalize" aria-live="polite">
          {month.toLocaleDateString("pl-PL", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}
        </strong>
        <button
          type="button"
          className={secondary}
          aria-label="Następny miesiąc"
          disabled={monthKey === "9999-12"}
          onClick={() => setOffset(offset + 1)}
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"].map((d) => (
          <span key={d} className="pb-1 font-medium text-slate-500">
            {d}
          </span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const iso = monthKey + "-" + String(i + 1).padStart(2, "0");
          const selected = dates.includes(iso);
          return (
            <button
              type="button"
              key={iso}
              style={i === 0 ? { gridColumnStart: start + 1 } : undefined}
              aria-label={dayLabel(iso)}
              aria-pressed={selected}
              disabled={iso < min || (!selected && dates.length >= 60)}
              className={
                "min-h-11 rounded-lg font-semibold disabled:cursor-not-allowed disabled:opacity-30 " +
                (selected
                  ? "bg-teal-700 text-white"
                  : "bg-slate-50 hover:bg-teal-100 dark:hover:bg-teal-900")
              }
              onClick={() => toggle(iso)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-2" aria-live="polite">
        {dates.map((d) => (
          <button
            type="button"
            key={d}
            onClick={() => toggle(d)}
            className="rounded-full bg-teal-50 px-3 py-2 text-xs font-bold text-teal-800 dark:bg-teal-950 dark:text-teal-200"
            aria-label={"Usuń " + dayLabel(d)}
          >
            {dayLabel(d)} ×
          </button>
        ))}
      </div>
    </div>
  );
}
