import type { Crew, Job } from "@/lib/scheduling/model";
import { today } from "@/lib/scheduling/model";
import { useState } from "react";
import { card, eyebrow, input, label, primary } from "./Shared";

export default function TrialSetup({
  job,
  crews,
  manual,
  busy,
  onCreate,
}: {
  job: Job;
  crews: Crew[];
  manual: boolean;
  busy: boolean;
  onCreate: (data: Record<string, unknown>) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [pv, setPv] = useState(Boolean(job.pv) || !job.hasStorage);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onCreate({
          ...Object.fromEntries(data),
          action: "create",
          crews: picked,
          hasStorage: data.has("hasStorage"),
          pv: pv ? data.get("pv") : "",
          signed: data.has("signed"),
        });
      }}
    >
      <fieldset disabled={busy} className={card}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-bold">Wybierz ekipy</h3>
          <span className={eyebrow}>
            Wybrano {picked.length} z {crews.length}
          </span>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {crews.map((crew) => {
            const selected = picked.includes(crew.id);
            return (
              <label
                key={crew.id}
                className={
                  "flex cursor-pointer items-center gap-3 rounded-xl border p-3 " +
                  (selected
                    ? "border-teal-600 bg-teal-50 dark:bg-teal-950"
                    : "border-slate-200")
                }
              >
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-teal-700"
                  disabled={!crew.hasPhone}
                  checked={selected}
                  onChange={() =>
                    setPicked(
                      selected
                        ? picked.filter((id) => id !== crew.id)
                        : [...picked, crew.id],
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  <span className="block text-sm font-bold">{crew.name}</span>
                  <span className="text-xs text-slate-600">
                    {crew.hasPhone ? "SMS" : "Uzupełnij telefon w CRM"} ·{" "}
                    {crew.hasEmail ? "E-mail" : "Brak e-maila"}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {!crews.length && (
          <p>Brak aktywnych ekip. Dodaj instalatora w panelu administratora.</p>
        )}
      </fieldset>
      <fieldset className={card} disabled={busy}>
        <h3 className="text-lg font-bold">Termin i wynagrodzenie</h3>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={label}>
            Najwcześniejszy termin
            <input
              type="date"
              name="earliest"
              min={today()}
              required
              className={input}
            />
          </label>
          <label className={label}>
            Stawka za cały montaż (zł netto)
            <input
              inputMode="decimal"
              name="rate"
              placeholder="np. 3 500"
              required
              className={input}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className={card} disabled={busy}>
        <h3 className="text-lg font-bold">Dane widoczne dla ekip</h3>
        <p className="mt-1 text-sm text-slate-600">
          Sprawdź dane ze sprzedaży. Pomiń nazwisko, ulicę, numer domu i kontakt
          do klienta.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
          <label className={label}>
            Kod pocztowy
            <input
              className={input}
              name="postalCode"
              required
              defaultValue={job.postalCode}
              maxLength={6}
              placeholder="00-000"
            />
          </label>
          <label className={label}>
            Miejscowość
            <input
              className={input}
              name="city"
              required
              maxLength={80}
              defaultValue={job.city}
            />
          </label>
        </div>
        <div className="my-4 flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-teal-700"
              checked={pv}
              onChange={(e) => setPv(e.target.checked)}
            />
            Fotowoltaika
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-teal-700"
              name="hasStorage"
              defaultChecked={job.hasStorage}
            />
            Magazyn energii
          </label>
        </div>
        <div
          className={
            "grid grid-cols-1 gap-4 " + (pv ? "sm:grid-cols-[1fr_2fr]" : "")
          }
        >
          {pv && (
            <label className={label}>
              Moc PV (kWp)
              <input
                className={input}
                inputMode="decimal"
                name="pv"
                required
                defaultValue={job.pv}
              />
            </label>
          )}
          <label className={label}>
            Miejsce montażu
            <input
              className={input}
              name="mounting"
              required
              placeholder="np. dach z blachy, garaż"
              maxLength={200}
              defaultValue={job.mounting}
            />
          </label>
          <label className={label + " col-span-full"}>
            Sprzęt
            <textarea
              className={input}
              name="equipment"
              rows={3}
              maxLength={800}
              required
              placeholder="Modele i liczba urządzeń"
              defaultValue={job.equipment}
            />
          </label>
        </div>
      </fieldset>
      {manual && (
        <label className="flex items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className="size-5 accent-teal-700"
            name="signed"
            required
          />
          Potwierdzam, że umowa została podpisana.
        </label>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-slate-600">
          Stały link dla każdej ekipy · dostęp kodem SMS
        </span>
        <button className={primary} disabled={busy || !picked.length}>
          {busy ? "Przygotowuję…" : "Przygotuj zapytanie testowe"}
        </button>
      </div>
    </form>
  );
}
