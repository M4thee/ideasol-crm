import type {
  Crew,
  DeviceNames,
  DeviceKey,
  Job,
  EquipmentKey,
  Source,
  Trial,
} from "@/lib/scheduling/model";
import {
  today,
  equipmentKeys,
  equipmentLabels,
  isDevice,
  sourceLabels,
  readAmount,
  money,
} from "@/lib/scheduling/model";
import { useState } from "react";
import { card, eyebrow, input, label, primary, secondary } from "./Shared";

function editableAmount(value?: number | null) {
  return value ? (value / 100).toFixed(2).replace(".", ",") : "";
}

export default function TrialSetup({
  job,
  models,
  crews,
  manual,
  busy,
  existing,
  onCancel,
  onCreate,
}: {
  job: Job;
  models: DeviceNames;
  crews: Crew[];
  manual: boolean;
  busy: boolean;
  existing?: Trial;
  onCancel: () => void;
  onCreate: (data: Record<string, unknown>) => void;
}) {
  const saved = existing?.spec;
  const initial = saved ?? job;
  const equipment =
    typeof initial.equipment === "string" ? job.equipment : initial.equipment;
  const note =
    typeof saved?.equipment === "string"
      ? saved.equipment
      : saved?.equipmentNote;
  const [picked, setPicked] = useState<string[]>(
    () =>
      existing?.invitations
        .filter((c) => crews.some((crew) => crew.id === c.id && crew.hasPhone))
        .map((c) => c.id) ?? [],
  );
  const [pv, setPv] = useState(
    saved ? Boolean(saved.pv) : job.hasPv || !job.hasStorage,
  );
  const [storage, setStorage] = useState(initial.hasStorage);
  const [inverter, setInverter] = useState(
    Boolean(equipment.inverter || (!saved && models.inverter)),
  );
  const [edits, setEdits] = useState<DeviceNames>({});
  const fromSale = (key: DeviceKey) =>
    models[key] || job.equipment[key]?.detail || "";
  const deviceValue = (key: DeviceKey) =>
    edits[key] ??
    (typeof saved?.equipment === "object"
      ? saved.equipment[key]?.detail
      : undefined) ??
    fromSale(key);
  const [sources, setSources] = useState<Partial<Record<EquipmentKey, Source>>>(
    {},
  );
  const [refunds, setRefunds] = useState<Partial<Record<EquipmentKey, string>>>(
    {},
  );
  const [rate, setRate] = useState(
    editableAmount(saved?.rate ?? job.suggestedRate),
  );
  const [settlement, setSettlement] = useState<
    Partial<Record<EquipmentKey, string>>
  >({});
  const byInvoice = (key: EquipmentKey) =>
    settlement[key] ? settlement[key] === "invoice" : !equipment[key]?.refund;
  const labour = readAmount(rate);
  const keys = equipmentKeys.filter((key) => {
    if (key === "panels" || key === "construction") return pv;
    if (key === "energy_storage") return storage;
    if (key === "inverter") return inverter;
    return true;
  });
  const sourceFor = (key: EquipmentKey) =>
    sources[key] ??
    equipment[key]?.source ??
    job.equipment[key]?.source ??
    "ideasol";
  const refundFor = (key: EquipmentKey) =>
    refunds[key] ??
    editableAmount(equipment[key]?.refund ?? job.suggestedRefunds[key]);
  const supplied = keys.filter((key) => sourceFor(key) === "installer");
  const invoiced = supplied.some(byInvoice);
  const amounts = supplied
    .filter((key) => !byInvoice(key))
    .map((key) => readAmount(refundFor(key)));
  const refund = amounts.reduce<number>(
    (total, value) => total + (value ?? 0),
    0,
  );
  const complete = !amounts.includes(null);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onCreate({
          ...Object.fromEntries(data),
          action: existing ? "edit" : "create",
          crews: picked,
          hasStorage: storage,
          hasInverter: inverter,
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
              defaultValue={initial.postalCode}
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
              defaultValue={initial.city}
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
              checked={storage}
              onChange={(e) => setStorage(e.target.checked)}
            />
            Magazyn energii
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-teal-700"
              checked={inverter}
              onChange={(e) => setInverter(e.target.checked)}
            />
            Falownik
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
                defaultValue={(initial.pv || job.pv).replace(".", ",")}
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
              defaultValue={initial.mounting}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className={card} disabled={busy}>
        <h3 className="text-lg font-bold">Sprzęt i dostawa</h3>
        <p className="mt-1 text-sm text-slate-600">
          Wybierz dostawcę i sposób rozliczenia każdej pozycji dostarczanej
          przez instalatora.
        </p>
        <div className="mt-3 divide-y divide-slate-200">
          {keys.map((key) => (
            <div
              key={key}
              className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
            >
              {isDevice(key) ? (
                <label className={label}>
                  {equipmentLabels[key]} · marka i model
                  <input
                    name={key}
                    className={input}
                    required
                    maxLength={240}
                    value={deviceValue(key)}
                    onChange={(e) =>
                      setEdits({ ...edits, [key]: e.target.value })
                    }
                    placeholder="Uzupełnij markę i model"
                  />
                  {fromSale(key) && fromSale(key) !== deviceValue(key) && (
                    <button
                      type="button"
                      className="mt-1 text-xs text-teal-700 underline dark:text-teal-300"
                      onClick={() =>
                        setEdits({ ...edits, [key]: fromSale(key) })
                      }
                    >
                      Przywróć ze sprzedaży
                    </button>
                  )}
                </label>
              ) : (
                <p className="self-center text-sm font-semibold text-slate-800">
                  {equipmentLabels[key]}
                </p>
              )}
              <label className={label}>
                Dostawca
                <select
                  className={input}
                  name={key + "Source"}
                  aria-label={"Dostawca · " + equipmentLabels[key]}
                  value={sourceFor(key)}
                  onChange={(e) =>
                    setSources({ ...sources, [key]: e.target.value as Source })
                  }
                >
                  {Object.entries(sourceLabels).map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              {sourceFor(key) === "installer" && (
                <div className="col-span-full grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
                  <label className={label}>
                    Rozliczenie
                    <select
                      className={input}
                      name={key + "Settlement"}
                      aria-label={"Rozliczenie · " + equipmentLabels[key]}
                      value={byInvoice(key) ? "invoice" : "fixed"}
                      onChange={(e) =>
                        setSettlement({ ...settlement, [key]: e.target.value })
                      }
                    >
                      <option value="invoice">Zgodnie z FV instalatora</option>
                      <option value="fixed">Ustalona kwota zwrotu</option>
                    </select>
                  </label>
                  {!byInvoice(key) && (
                    <label className={label}>
                      <span>
                        Zwrot za tę pozycję (zł netto)
                        {!job.suggestedRefunds[key] &&
                          !equipment[key]?.refund && (
                            <span className="block text-xs font-normal">
                              Brak kwoty na sprzedaży
                            </span>
                          )}
                      </span>
                      <input
                        name={key + "Refund"}
                        className={input}
                        inputMode="decimal"
                        required
                        aria-label={"Zwrot · " + equipmentLabels[key]}
                        value={refundFor(key)}
                        aria-invalid={readAmount(refundFor(key)) === null}
                        placeholder="Wpisz kwotę zwrotu"
                        onChange={(e) =>
                          setRefunds({ ...refunds, [key]: e.target.value })
                        }
                      />
                      {refundFor(key) && !readAmount(refundFor(key)) && (
                        <span className="text-sm text-red-700 dark:text-red-300">
                          Podaj dodatnią kwotę do dwóch miejsc po przecinku.
                        </span>
                      )}
                    </label>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        {note && (
          <label className={label}>
            Dodatkowy opis sprzętu
            <textarea
              className={input}
              rows={3}
              name="equipmentNote"
              maxLength={800}
              defaultValue={note}
            />
          </label>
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
              defaultValue={saved?.earliest}
              min={today()}
              required
              className={input}
            />
          </label>
          <label className={label}>
            Stawka za montaż (zł netto)
            <input
              inputMode="decimal"
              name="rate"
              value={rate}
              aria-invalid={rate !== "" && !labour}
              onChange={(event) => setRate(event.target.value)}
              placeholder="np. 3 500"
              required
              className={input}
            />
            {rate && !labour && (
              <span className="text-sm text-red-700 dark:text-red-300">
                Podaj dodatnią stawkę do dwóch miejsc po przecinku.
              </span>
            )}
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
          {job.suggestedRate ? (
            <>
              <span>Stawka ze sprzedaży · {money(job.suggestedRate)}</span>
              {labour !== job.suggestedRate && (
                <button
                  type="button"
                  className="font-semibold text-teal-700 underline dark:text-teal-300"
                  onClick={() => setRate(editableAmount(job.suggestedRate))}
                >
                  Przywróć stawkę
                </button>
              )}
            </>
          ) : (
            "Brak pełnej stawki na sprzedaży. Wpisz kwotę za montaż."
          )}
        </div>
        {(pv !== job.hasPv || storage !== job.hasStorage) && (
          <p className="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
            Zakres prac różni się od sprzedaży. Sprawdź stawkę za montaż.
          </p>
        )}
        <dl
          aria-live="polite"
          className="mt-4 space-y-2 rounded-xl bg-[#102e49] p-4 text-sm text-white"
        >
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Montaż</dt>
            <dd>{labour ? money(labour) : "Uzupełnij stawkę"}</dd>
          </div>
          {!!amounts.length && (
            <div className="flex flex-wrap justify-between gap-2">
              <dt>Ustalony zwrot za materiały</dt>
              <dd>{complete ? money(refund) : "Uzupełnij kwoty"}</dd>
            </div>
          )}
          {invoiced && (
            <div className="flex flex-wrap justify-between gap-2">
              <dt>Materiały na fakturę</dt>
              <dd>Zgodnie z FV instalatora</dd>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-2 border-t border-white/25 pt-2 text-lg font-bold">
            <dt>{invoiced ? "Kwota bez pozycji na FV" : "Razem dla ekipy"}</dt>
            <dd>{labour && complete ? money(labour + refund) : "—"}</dd>
          </div>
        </dl>
      </fieldset>
      {manual && !existing && (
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
        {existing ? (
          <button
            className={secondary}
            disabled={busy}
            type="button"
            onClick={onCancel}
          >
            Anuluj edycję
          </button>
        ) : (
          <span className="text-sm text-slate-600">
            Stały link dla każdej ekipy · dostęp kodem SMS
          </span>
        )}
        <button
          className={primary}
          disabled={busy || !picked.length || !complete || !labour}
        >
          {busy
            ? "Proszę czekać…"
            : existing
              ? "Zapisz zmiany"
              : "Zapisz zapytanie"}
        </button>
      </div>
    </form>
  );
}
