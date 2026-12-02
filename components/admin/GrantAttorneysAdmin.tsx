"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { GRANT_CONTRACTOR } from "@/lib/grants/pme2";
import type { GrantAttorney } from "@/lib/grants/attorneys";
import {
  button,
  secondary,
  panel,
  GrantApiError,
} from "@/components/grants/api";
const empty = { name: "", email: "", pesel: "", is_active: true };
async function request(method = "GET", body?: unknown, signal?: AbortSignal) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("Zaloguj się ponownie.");
  const response = await fetch("/api/admin/grant-attorneys", {
    method,
    cache: "no-store",
    signal,
    headers: {
      authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok)
    throw new GrantApiError(
      result.error || "Nie udało się wykonać operacji.",
      result.fields,
    );
  return result;
}
export default function GrantAttorneysAdmin() {
  const [people, setPeople] = useState<GrantAttorney[]>([]),
    [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<GrantAttorney | null>(null),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const operation = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void request("GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPeople(result.attorneys);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  async function save() {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setFields({});
    try {
      const result = await request(editing ? "PATCH" : "POST", {
        ...form,
        ...(editing ? { id: editing.id, revision: editing.revision } : {}),
      });
      setPeople((current) =>
        [
          ...current.filter((person) => person.id !== result.attorney.id),
          result.attorney,
        ].sort((a, b) => a.name.localeCompare(b.name, "pl")),
      );
      setForm(empty);
      setEditing(null);
      setNotice("Zapisano pełnomocnika.");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się zapisać danych.",
      );
      if (e instanceof GrantApiError) setFields(e.fields);
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  return (
    <section className={`${panel} space-y-5`}>
      <div>
        <h2 className="text-xl font-bold">Pełnomocnicy</h2>
        <p className="mt-2 text-slate-500">
          Osoby dostępne przy przygotowaniu dokumentów dotacyjnych. Wyłączenie
          osoby usuwa ją z wyboru w nowych dokumentach, zachowując historię.
        </p>
      </div>
      <div className="rounded-xl bg-slate-100 p-4 text-sm dark:bg-slate-900">
        <p>{GRANT_CONTRACTOR.contractorName}</p>
        <p>NIP: {GRANT_CONTRACTOR.contractorNip}</p>
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-emerald-700">
          {notice}
        </p>
      )}
      <ul className="space-y-3">
        {people.map((person) => (
          <li
            key={person.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
          >
            <div>
              <p className="font-semibold">
                {person.name} {person.is_active ? "" : "· nieaktywny"}
              </p>
              <p className="break-all text-sm">{person.email}</p>
              <p className="text-sm text-slate-500">PESEL: •••••••••••</p>
            </div>
            <button
              className={secondary}
              disabled={busy}
              onClick={() => {
                setEditing(person);
                setForm({
                  name: person.name,
                  email: person.email,
                  pesel: person.pesel,
                  is_active: person.is_active,
                });
                setFields({});
                setNotice("");
              }}
            >
              Edytuj
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-4"
        noValidate
      >
        <h3 className="font-semibold">
          {editing ? "Edytuj pełnomocnika" : "Dodaj pełnomocnika"}
        </h3>
        <div className="grid gap-4 md:grid-cols-3">
          {(
            [
              ["name", "Imię i nazwisko"],
              ["email", "E-mail"],
              ["pesel", "PESEL"],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label
                className="text-sm font-semibold"
                htmlFor={`attorney-admin-${key}`}
              >
                {label}
              </label>
              <input
                id={`attorney-admin-${key}`}
                type={key === "email" ? "email" : "text"}
                autoComplete="off"
                inputMode={key === "pesel" ? "numeric" : undefined}
                maxLength={key === "pesel" ? 11 : key === "name" ? 100 : 254}
                value={form[key]}
                disabled={busy}
                aria-invalid={!!fields[key]}
                aria-describedby={
                  fields[key] ? `attorney-error-${key}` : undefined
                }
                className={`mt-2 w-full rounded-xl border p-3 dark:bg-slate-950 ${fields[key] ? "border-red-500" : "border-slate-300"}`}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    [key]: event.target.value,
                  }))
                }
              />
              {fields[key] && (
                <p
                  id={`attorney-error-${key}`}
                  className="mt-1 text-sm text-red-600"
                >
                  {fields[key]}
                </p>
              )}
            </div>
          ))}
        </div>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={form.is_active}
            disabled={busy}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                is_active: event.target.checked,
              }))
            }
          />
          Aktywny — dostępny w formularzu dotacji
        </label>
        <div className="flex gap-3">
          <button className={button} disabled={busy}>
            {busy ? "Zapisuję…" : "Zapisz pełnomocnika"}
          </button>
          {editing && (
            <button
              className={secondary}
              disabled={busy}
              type="button"
              onClick={() => {
                setEditing(null);
                setForm(empty);
                setFields({});
              }}
            >
              Anuluj
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
