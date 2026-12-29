"use client";

export type ScheduleAction =
  | "reschedule"
  | "cancel_reminder"
  | "resume_reminder"
  | "clear_date";

export type SavedSchedule = {
  installation_date: string | null;
  installation_time: string | null;
  installation_at: string | null;
  installation_installer_id: string | null;
  installation_sms_reminder_cancelled_at: string | null;
  installation_sms_reminder_sent_at: string | null;
  installation_sms_reminder_error: string | null;
};

function slot(date: string, time: string) {
  return [date.split("-").reverse().join("."), time.slice(0, 5)]
    .filter(Boolean)
    .join(" · ");
}

export default function InstallationSchedule({
  schedule,
  date,
  time,
  setDate,
  setTime,
  busy,
  onChange,
}: {
  schedule?: SavedSchedule;
  date: string;
  time: string;
  setDate: (value: string) => void;
  setTime: (value: string) => void;
  busy: boolean;
  onChange: (action: ScheduleAction) => void;
}) {
  const savedDate = schedule?.installation_date || "";
  const savedTime = schedule?.installation_time?.slice(0, 5) || "";
  const change = !!schedule && (date !== savedDate || time !== savedTime);
  const current = slot(savedDate, savedTime);
  const sent = schedule?.installation_sms_reminder_sent_at;
  const cancelled = !!schedule?.installation_sms_reminder_cancelled_at;
  const paused = cancelled && !schedule?.installation_at;
  const badge = sent
    ? "Przypomnienie SMS wysłane"
    : cancelled
      ? "Przypomnienie SMS anulowane"
      : schedule?.installation_sms_reminder_error
        ? "Błąd wysyłki przypomnienia"
        : schedule?.installation_at
          ? "Przypomnienie SMS włączone"
          : "Brak zaplanowanego przypomnienia";

  function confirmChange(action: ScheduleAction, text: string) {
    if (window.confirm(text)) onChange(action);
  }

  const field =
    "mt-1.5 block min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-normal text-slate-950 focus:border-blue-500";
  const secondary =
    "rounded-xl border bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50";
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {schedule && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-600">
                Termin w zleceniu
              </p>
              <p className="text-lg font-bold text-slate-950">
                {current || "Do ustalenia"}
              </p>
            </div>
            <span
              className={
                "rounded-xl px-3 py-1.5 text-sm font-semibold " +
                (cancelled ||
                (!sent &&
                  (!schedule.installation_at ||
                    schedule.installation_sms_reminder_error))
                  ? "bg-amber-100 text-amber-900"
                  : "bg-emerald-100 text-emerald-900")
              }
            >
              {badge}
            </span>
          </div>
          {paused && (
            <p className="text-sm text-slate-600">
              Termin odwołany. Dane ekipy i materiałów pozostają w zleceniu.
            </p>
          )}
          {sent && (
            <p className="text-sm text-slate-600">
              SMS wysłano{" "}
              {new Date(sent).toLocaleString("pl-PL", {
                timeZone: "Europe/Warsaw",
                dateStyle: "short",
                timeStyle: "short",
              })}
              . Nie można go cofnąć.
            </p>
          )}
          {schedule.installation_at && (
            <div className="flex flex-wrap gap-2">
              {!sent &&
                (cancelled ? (
                  <button
                    type="button"
                    className={secondary + " border-blue-200 text-blue-700"}
                    onClick={() =>
                      confirmChange(
                        "resume_reminder",
                        "Przywrócić automatyczne przypomnienie SMS dla terminu " +
                          current +
                          "?",
                      )
                    }
                  >
                    Przywróć przypomnienie SMS
                  </button>
                ) : (
                  <button
                    type="button"
                    className={secondary + " border-amber-300 text-amber-900"}
                    onClick={() =>
                      confirmChange(
                        "cancel_reminder",
                        "Anulować przypomnienie SMS dla terminu " +
                          current +
                          "? Termin montażu pozostanie bez zmian.",
                      )
                    }
                  >
                    Anuluj przypomnienie SMS
                  </button>
                ))}
              <button
                type="button"
                className={secondary + " border-red-200 text-red-700"}
                onClick={() =>
                  confirmChange(
                    "clear_date",
                    "Odwołać termin " +
                      current +
                      " i wyłączyć przyszłe przypomnienia? Dane zlecenia zostaną zachowane. Klient nie otrzyma SMS-a o odwołaniu.",
                  )
                }
              >
                Odwołaj termin
              </button>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-bold text-slate-700">
          Data montażu *
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className={field}
          />
        </label>
        <label className="min-w-0 text-sm font-bold text-slate-700">
          Godzina montażu *
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            required
            className={field}
          />
        </label>
      </div>
      {schedule && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-64 text-sm text-slate-600">
            {change && date && time
              ? "Po zapisie przypomnienie będzie dotyczyło tylko nowego terminu. Potwierdzenie dla klienta wyślesz osobno w zakładce SMS."
              : "Możesz zapisać sam termin bez generowania PDF-u i wysyłania potwierdzenia."}
          </p>
          <button
            type="button"
            disabled={!change || !date || !time}
            className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            onClick={() => onChange("reschedule")}
          >
            Zapisz nowy termin
          </button>
        </div>
      )}
    </fieldset>
  );
}
