"use client";
import { useRef, useState } from "react";
import {
  type GrantProgress,
  type RegistrationStatus,
  registrationLabels,
} from "@/lib/grants/progress";
import { grantApi, GrantApiError, panel, button, secondary } from "./api";
function localDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function displayDate(value: string | null) {
  return value
    ? new Date(value).toLocaleString("pl-PL", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "Europe/Warsaw",
      })
    : "Nie podano";
}
export default function GrantProgressPanel({
  initial,
  canEdit,
  startEditing = false,
  onChange,
}: {
  initial: GrantProgress;
  canEdit: boolean;
  startEditing?: boolean;
  onChange: (value: GrantProgress) => void;
}) {
  const [saved, setSaved] = useState(initial),
    [editing, setEditing] = useState(startEditing && canEdit);
  const [status, setStatus] = useState<RegistrationStatus>(
    initial.registration_status,
  );
  const [registered, setRegistered] = useState(
      localDate(initial.registered_at),
    ),
    [submitted, setSubmitted] = useState(localDate(initial.submitted_at));
  const [technical, setTechnical] = useState(initial.technical_number),
    [programNumber, setProgramNumber] = useState(initial.program_number);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [fields, setFields] = useState<Record<string, string>>({});
  const request = useRef(false);
  function reset() {
    setStatus(saved.registration_status);
    setRegistered(localDate(saved.registered_at));
    setSubmitted(localDate(saved.submitted_at));
    setTechnical(saved.technical_number);
    setProgramNumber(saved.program_number);
    setFields({});
    setError("");
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (request.current || !canEdit) return;
    request.current = true;
    setBusy(true);
    setError("");
    setFields({});
    try {
      const result = await grantApi<{ progress: GrantProgress }>(
        `/${saved.case_id}/progress`,
        {
          method: "PATCH",
          body: JSON.stringify({
            revision: saved.revision,
            registration_status: status,
            registered_at: registered
              ? new Date(registered).toISOString()
              : null,
            submitted_at: submitted ? new Date(submitted).toISOString() : null,
            technical_number: technical,
            program_number: programNumber,
          }),
        },
      );
      setSaved(result.progress);
      onChange(result.progress);
      setEditing(false);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się zapisać statusu.",
      );
      if (e instanceof GrantApiError) setFields(e.fields);
    } finally {
      request.current = false;
      setBusy(false);
    }
  }
  const values = [
    ["Status", registrationLabels[saved.registration_status]],
    ["Data rozpoczęcia obsługi w CRM", displayDate(saved.created_at)],
    ["Data rejestracji", displayDate(saved.registered_at)],
    ["Data złożenia wniosku", displayDate(saved.submitted_at)],
    ["Numer techniczny", saved.technical_number || "Nie podano"],
    ["Numer wniosku PME2", saved.program_number || "Nie nadano / nie podano"],
  ];
  const inputStyle = (key: string) =>
    `mt-2 w-full rounded-xl border p-3 dark:bg-slate-900 ${fields[key] ? "border-red-500 bg-red-50" : "border-slate-300 bg-white"}`;
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-emerald-700">PME2</p>
          <h2 className="text-xl font-bold">Status wniosku o dotację</h2>
        </div>
        {canEdit && !editing && (
          <button
            className={secondary}
            onClick={() => {
              reset();
              setEditing(true);
            }}
          >
            Edytuj status i numery
          </button>
        )}
      </div>
      {editing && canEdit ? (
        <form onSubmit={save} className="mt-5 space-y-5">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Wpisz informacje z programu PME2, również dla wniosku złożonego
            wcześniej ręcznie. Zapis aktualizuje tylko dane w CRM.
          </p>
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
              {error}
            </p>
          )}
          <fieldset disabled={busy} className="grid gap-5 sm:grid-cols-2">
            <label className="sm:col-span-2">
              Status
              <select
                aria-invalid={!!fields.registration_status}
                className={inputStyle("registration_status")}
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as RegistrationStatus)
                }
              >
                {Object.entries(registrationLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {fields.registration_status && (
                <span className="text-sm text-red-700">
                  {fields.registration_status}
                </span>
              )}
            </label>
            <label>
              Data rejestracji
              <input
                type="datetime-local"
                value={registered}
                onChange={(e) => setRegistered(e.target.value)}
                aria-invalid={!!fields.registered_at}
                className={inputStyle("registered_at")}
              />
              {fields.registered_at && (
                <span className="text-sm text-red-700">
                  {fields.registered_at}
                </span>
              )}
            </label>
            <label>
              Data złożenia wniosku
              <input
                type="datetime-local"
                value={submitted}
                onChange={(e) => setSubmitted(e.target.value)}
                aria-invalid={!!fields.submitted_at}
                className={inputStyle("submitted_at")}
              />
              {fields.submitted_at && (
                <span className="text-sm text-red-700">
                  {fields.submitted_at}
                </span>
              )}
            </label>
            <label>
              Numer techniczny
              <input
                value={technical}
                maxLength={120}
                onChange={(e) => setTechnical(e.target.value)}
                aria-invalid={!!fields.technical_number}
                className={inputStyle("technical_number")}
              />
              {fields.technical_number && (
                <span className="text-sm text-red-700">
                  {fields.technical_number}
                </span>
              )}
            </label>
            <label>
              Numer wniosku PME2
              <input
                value={programNumber}
                maxLength={120}
                onChange={(e) => setProgramNumber(e.target.value)}
                aria-invalid={!!fields.program_number}
                className={inputStyle("program_number")}
              />
              {fields.program_number && (
                <span className="text-sm text-red-700">
                  {fields.program_number}
                </span>
              )}
            </label>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} className={button}>
              {busy ? "Zapisuję…" : "Zapisz informacje o wniosku"}
            </button>
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => {
                reset();
                setEditing(false);
              }}
            >
              Anuluj
            </button>
          </div>
        </form>
      ) : (
        <dl className="mt-5 grid gap-x-8 sm:grid-cols-2">
          {values.map(([label, value]) => (
            <div key={label} className="border-t border-slate-200 py-4">
              <dt className="text-sm text-slate-500">{label}</dt>
              <dd className="mt-1 break-words font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
