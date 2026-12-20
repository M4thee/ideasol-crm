"use client";

import { accountingAccess, roles as accountingRoles } from "@/lib/accounting/model";
import { useRef, useState, type ReactNode } from "react";
import {
  ROLES,
  ROLE_NAMES,
  STICKY_NOTE_COLORS,
  type Profile,
  type NewUser,
  type Role,
  type StickyNoteColor,
  type UserSort,
} from "./types";

const input =
  "mt-2 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500";
const primary =
  "rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40";
const secondary =
  "rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40";

type Props = {
  profiles: Profile[];
  allProfiles: Profile[];
  edits: Record<string, Partial<Profile>>;
  loading: boolean;
  busy: boolean;
  search: string;
  onSearch: (value: string) => void;
  sort: UserSort;
  onSort: (value: UserSort) => void;
  selectedIds: string[];
  onToggleSelected: (id: string) => void;
  onToggleAll: () => void;
  onClearSelected: () => void;
  onEdit: (id: string, value: Partial<Profile>) => void;
  onDiscard: (id: string) => void;
  onSave: (profile: Profile) => Promise<boolean>;
  onSaveSelected: () => Promise<void>;
  onDeactivate: (ids: string[]) => void;
  onActivate: (ids: string[]) => Promise<void>;
  onRestore: (ids: string[]) => Promise<void>;
  onResetPassword: (id: string) => void;
  newUser: NewUser;
  onNewUserChange: (value: NewUser) => void;
  onCreate: () => Promise<boolean>;
  creating: boolean;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-slate-100 px-5 py-6 sm:px-7">
      <h3 className="mb-4 text-base font-bold text-slate-900">{title}</h3>
      {children}
    </section>
  );
}
function Permission({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`flex min-w-0 items-start gap-3 rounded-xl border p-4 transition ${checked ? "border-blue-200 bg-blue-50/60" : "border-slate-200 bg-white"} ${disabled ? "cursor-default" : "cursor-pointer hover:border-blue-300"}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600"
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-900">
          {label}
        </span>
        {description && (
          <span className="mt-1 block text-xs leading-5 text-slate-500">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

export default function UserManagement(props: Props) {
  const {
    profiles,
    allProfiles,
    edits,
    search,
    onSearch,
    sort,
    onSort,
    loading,
    busy,
    selectedIds,
    newUser,
    onNewUserChange,
  } = props;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [feedback, setFeedback] = useState<{ id: string; text: string } | null>(
    null,
  );
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const active = profiles.find((p) => p.id === activeId) || profiles[0];
  const draft = active ? { ...active, ...edits[active.id] } : null;
  const dirty =
    !!active && !!edits[active.id] && Object.keys(edits[active.id]).length > 0;
  const disabled = busy || loading;
  const managers = allProfiles.filter((p) => p.role === "manager");
  const change = (value: Partial<Profile>) => {
    if (!active) return;
    setFeedback(null);
    props.onEdit(active.id, value);
  };
  function choose(id: string) {
    setActiveId(id);
    setCreating(false);
    requestAnimationFrame(() => {
      detailHeading.current?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 1023px)").matches)
        detailHeading.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
    });
  }
  const basicFields = (
    value: NewUser | Profile,
    onChange: (value: Partial<NewUser>) => void,
    isNew: boolean,
  ) => (
    <div className="grid min-w-0 gap-5 sm:grid-cols-2">
      <label className="min-w-0 text-sm font-medium text-slate-600">
        Imię i nazwisko
        <input
          className={input}
          value={value.display_name || ""}
          autoComplete={isNew ? "off" : "name"}
          required
          onChange={(e) => onChange({ display_name: e.target.value })}
        />
      </label>
      <label className="min-w-0 text-sm font-medium text-slate-600">
        Adres e-mail
        <input
          type="email"
          className={input}
          value={value.email || ""}
          autoComplete="off"
          required
          onChange={(e) => onChange({ email: e.target.value })}
        />
      </label>
      <label className="min-w-0 text-sm font-medium text-slate-600">
        Rola
        <select
          className={input}
          value={value.role}
          onChange={(e) =>
            onChange({
              role: e.target.value as Role,
              manager_id:
                e.target.value === "seller" ? value.manager_id || "" : "",
            })
          }
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_NAMES[role]}
            </option>
          ))}
        </select>
      </label>
      <label className="min-w-0 text-sm font-medium text-slate-600">
        Manager
        <select
          className={input}
          disabled={value.role !== "seller"}
          value={value.role === "seller" ? value.manager_id || "" : ""}
          onChange={(e) => onChange({ manager_id: e.target.value })}
        >
          <option value="">
            {value.role === "seller" ? "Brak managera" : "Nie dotyczy tej roli"}
          </option>
          {managers.map((manager) => (
            <option key={manager.id} value={manager.id}>
              {manager.display_name || manager.email}
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  return (
    <div className="min-w-0">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Użytkownicy CRM</h2>
          <p className="mt-1 text-sm text-slate-500">
            Wybierz osobę z listy, aby zarządzać jej kontem i uprawnieniami.
          </p>
        </div>
        <button
          type="button"
          className={primary}
          disabled={disabled}
          onClick={() => {
            setCreating(true);
            requestAnimationFrame(() =>
              detailHeading.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              }),
            );
          }}
        >
          ＋ Dodaj użytkownika
        </button>
      </div>
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
        <aside
          className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 lg:sticky lg:top-24"
          aria-label="Lista użytkowników"
        >
          <div className="space-y-3 border-b border-slate-200 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900">
                Użytkownicy{" "}
                <span className="ml-1 font-normal text-slate-400">
                  {profiles.length}
                </span>
              </span>
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-40"
                aria-pressed={bulk}
                disabled={disabled}
                onClick={() => {
                  setBulk(!bulk);
                  if (bulk) props.onClearSelected();
                }}
              >
                {bulk ? "Zakończ wybór" : "Zaznacz wielu"}
              </button>
            </div>
            <label className="block">
              <span className="sr-only">Szukaj użytkownika</span>
              <input
                type="search"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                placeholder="Imię, e-mail, UID lub rola…"
                className={`${input} mt-0`}
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-500">
              Sortuj
              <select
                aria-label="Sortowanie użytkowników"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white p-2 text-slate-700"
                value={`${sort.key}:${sort.direction}`}
                onChange={(e) => {
                  const [key, direction] = e.target.value.split(":");
                  onSort({
                    key: key as UserSort["key"],
                    direction: direction as UserSort["direction"],
                  });
                }}
              >
                <option value="surname:asc">Nazwisko A–Z</option>
                <option value="surname:desc">Nazwisko Z–A</option>
                <option value="display_name:asc">Nazwa A–Z</option>
                <option value="display_name:desc">Nazwa Z–A</option>
                <option value="user_number:asc">UID rosnąco</option>
                <option value="user_number:desc">UID malejąco</option>
                <option value="role:asc">Rola A–Z</option>
                <option value="role:desc">Rola Z–A</option>
              </select>
            </label>
            {bulk && (
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={
                    !!profiles.length &&
                    profiles.every((p) => selectedIds.includes(p.id))
                  }
                  onChange={props.onToggleAll}
                  disabled={disabled}
                  className="h-4 w-4 accent-blue-600"
                />
                Zaznacz widocznych
              </label>
            )}
          </div>
          <nav
            className="max-h-72 overflow-y-auto p-2 lg:max-h-[calc(100dvh-20rem)]"
            aria-label="Wybierz użytkownika"
          >
            {loading && !profiles.length ? (
              <p role="status" className="p-5 text-sm text-slate-500">
                Wczytuję użytkowników…
              </p>
            ) : !profiles.length ? (
              <p className="p-5 text-sm text-slate-500">
                Brak użytkowników pasujących do wyszukiwania.
              </p>
            ) : (
              profiles.map((profile) => {
                const selected = !creating && active?.id === profile.id;
                const name =
                  profile.display_name ||
                  profile.email ||
                  `Użytkownik #${profile.user_number}`;
                return (
                  <div
                    key={profile.id}
                    className={`mb-1 flex min-w-0 items-center gap-2 rounded-xl ${selected ? "bg-white shadow-sm ring-1 ring-blue-200" : "hover:bg-white"}`}
                  >
                    {bulk && (
                      <input
                        type="checkbox"
                        aria-label={`Zaznacz ${name}`}
                        checked={selectedIds.includes(profile.id)}
                        disabled={disabled}
                        onChange={() => props.onToggleSelected(profile.id)}
                        className="ml-3 h-4 w-4 shrink-0 accent-blue-600"
                      />
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => choose(profile.id)}
                      aria-pressed={selected}
                      className="flex min-w-0 flex-1 items-start gap-3 rounded-xl p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${selected ? "bg-blue-600 text-white" : "bg-slate-200 text-slate-600"}`}
                      >
                        {name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((part) => part[0])
                          .join("")
                          .toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block break-words text-sm font-semibold ${selected ? "text-blue-800" : "text-slate-800"}`}
                        >
                          {name}
                        </span>
                        <span className="mt-0.5 block break-all text-xs text-slate-500">
                          {profile.email}
                        </span>
                        <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-slate-500">
                          <span>
                            #{profile.user_number} ·{" "}
                            {ROLE_NAMES[profile.role] || profile.role}
                          </span>
                          {profile.is_active === false && (
                            <span className="font-semibold text-red-600">
                              Nieaktywny
                            </span>
                          )}
                          {edits[profile.id] && (
                            <span className="font-semibold text-amber-700">
                              Niezapisane zmiany
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </div>
                );
              })
            )}
          </nav>
          {Object.keys(edits).length > 0 && (
            <p className="border-t border-slate-200 px-4 py-3 text-xs text-amber-800">
              Osoby z niezapisanymi zmianami: {Object.keys(edits).length}
            </p>
          )}
        </aside>
        <div className="min-w-0 space-y-4">
          {bulk && (
            <section
              className="rounded-2xl border border-blue-200 bg-blue-50 p-4"
              aria-label="Operacje na zaznaczonych użytkownikach"
            >
              <p className="mb-3 text-sm font-semibold text-blue-950">
                Zaznaczeni użytkownicy: {selectedIds.length}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={primary}
                  disabled={disabled || !selectedIds.length}
                  onClick={() => void props.onSaveSelected()}
                >
                  Zapisz zaznaczonych
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled || !selectedIds.length}
                  onClick={() => void props.onActivate(selectedIds)}
                >
                  Włącz
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled || !selectedIds.length}
                  onClick={() => props.onDeactivate(selectedIds)}
                >
                  Wyłącz
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled || !selectedIds.length}
                  onClick={() => void props.onRestore(selectedIds)}
                >
                  Przywróć klientów z logu
                </button>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled || selectedIds.length !== 1}
                  onClick={() => props.onResetPassword(selectedIds[0])}
                >
                  Reset hasła
                </button>
              </div>
            </section>
          )}
          {creating ? (
            <form
              className="min-w-0 rounded-2xl border border-slate-200 bg-white"
              onSubmit={async (event) => {
                event.preventDefault();
                if (await props.onCreate()) setCreating(false);
              }}
            >
              <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-6 sm:px-7">
                <h2
                  ref={detailHeading}
                  tabIndex={-1}
                  className="scroll-mt-24 text-xl font-bold text-slate-900 outline-none"
                >
                  Nowy użytkownik
                </h2>
                <button
                  type="button"
                  className={secondary}
                  disabled={disabled}
                  onClick={() => setCreating(false)}
                >
                  Zamknij
                </button>
              </header>
              <fieldset disabled={disabled}>
                <Section title="Dane konta">
                  {basicFields(
                    newUser,
                    (value) => onNewUserChange({ ...newUser, ...value }),
                    true,
                  )}
                  <label className="mt-5 block text-sm font-medium text-slate-600">
                    Hasło początkowe
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={newUser.password}
                      onChange={(e) =>
                        onNewUserChange({
                          ...newUser,
                          password: e.target.value,
                        })
                      }
                      className={input}
                    />
                  </label>
                </Section>
                <Section title="Obszary działalności">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Permission
                      label="IdeaSol"
                      checked={newUser.ideasol_access}
                      onChange={(checked) =>
                        onNewUserChange({ ...newUser, ideasol_access: checked })
                      }
                    />
                    <Permission
                      label="IdeaTermo"
                      checked={newUser.ideatermo_access}
                      onChange={(checked) =>
                        onNewUserChange({
                          ...newUser,
                          ideatermo_access: checked,
                        })
                      }
                    />
                  </div>
                </Section>
                <div className="flex justify-end border-t border-slate-100 p-5">
                  <button type="submit" className={primary}>
                    {props.creating ? "Tworzę konto…" : "Utwórz użytkownika"}
                  </button>
                </div>
              </fieldset>
            </form>
          ) : active && draft ? (
            <div className="min-w-0 rounded-2xl border border-slate-200 bg-white">
              <header className="flex flex-wrap items-start justify-between gap-3 px-5 py-6 sm:px-7">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Konto użytkownika · #{active.user_number}
                  </p>
                  <h2
                    ref={detailHeading}
                    tabIndex={-1}
                    className="mt-2 scroll-mt-24 break-words text-2xl font-bold text-slate-900 outline-none"
                  >
                    {active.display_name || active.email}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {ROLE_NAMES[active.role]}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1.5 text-xs font-bold ${active.is_active === false ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}
                >
                  {active.is_active === false ? "Nieaktywny" : "Aktywny"}
                </span>
              </header>
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (await props.onSave(active))
                    setFeedback({
                      id: active.id,
                      text: "Zmiany zostały zapisane.",
                    });
                }}
              >
                <fieldset disabled={disabled}>
                  <Section title="Dane i przypisanie">
                    {basicFields(
                      draft,
                      (value) =>
                        change({
                          ...value,
                          ...("manager_id" in value
                            ? { manager_id: value.manager_id || null }
                            : {}),
                        }),
                      false,
                    )}
                    <div className="mt-5">
                      <Permission
                        label="Widoczny w przypisaniach"
                        description="Użytkownika można wybrać jako opiekuna klienta."
                        checked={!draft.hidden_from_assignment}
                        onChange={(checked) =>
                          change({ hidden_from_assignment: !checked })
                        }
                      />
                    </div>
                  </Section>
                  <Section title="Obszary działalności">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Permission
                        label="IdeaSol"
                        checked={draft.ideasol_access}
                        onChange={(checked) =>
                          change({ ideasol_access: checked })
                        }
                      />
                      <Permission
                        label="IdeaTermo"
                        checked={draft.ideatermo_access}
                        onChange={(checked) =>
                          change({ ideatermo_access: checked })
                        }
                      />
                    </div>
                  </Section>
                  <Section title="Dostęp do modułów">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Permission
                        label="Realizacja"
                        checked={draft.realization_access}
                        onChange={(checked) =>
                          change({ realization_access: checked })
                        }
                      />
                      <Permission
                        label="SMS"
                        checked={draft.sms_access}
                        onChange={(checked) => change({ sms_access: checked })}
                      />
                      <Permission
                        label="Kalkulator ARiMR"
                        checked={draft.arimr_calculator_access}
                        onChange={(checked) =>
                          change({ arimr_calculator_access: checked })
                        }
                      />
                      <Permission
                        label="Custom Mode"
                        checked={draft.custom_mode_access}
                        onChange={(checked) =>
                          change({ custom_mode_access: checked })
                        }
                      />
                      <Permission
                        label="Rabat specjalny"
                        checked={draft.incognito_sales_access}
                        onChange={(checked) =>
                          change({ incognito_sales_access: checked })
                        }
                      />
                    </div>
                  </Section>
                  <Section title="Księgowość">
                    <label className="block text-sm font-medium text-slate-600">
                      Poziom dostępu
                      <select className={input} value={draft.accounting_access || "none"}
                        onChange={(e) => change({ accounting_access: accountingAccess(e.target.value) })}>
                        {Object.entries(accountingRoles).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                    </label>
                    <p className="mt-2 text-sm text-slate-600">
                      {{none:"Moduł ukryty.",full:"Pełny dostęp do rozliczeń, księgowania wpłat, przygotowania i wysyłki faktur oraz korekt.",
                        limited:"Podgląd wszystkich rozliczeń, wpłat, szkiców i faktur oraz ponowna wysyłka duplikatów. Bez edycji.",
                        resend:"Tylko podgląd duplikatów faktur i ponowna wysyłka na adres klienta."}[draft.accounting_access || "none"]}
                      {draft.accounting_access && draft.accounting_access !== "none" && " Wyłącznie dla sprzedaży dostępnych dla tego użytkownika."}
                    </p>
                  </Section>
                  <Section title="Dotacje">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Permission
                        label="Podgląd dotacji"
                        description="Status, daty i numery wniosków."
                        checked={
                          draft.grants_view_access || draft.grants_access
                        }
                        disabled={draft.grants_access}
                        onChange={(checked) =>
                          change({ grants_view_access: checked })
                        }
                      />
                      <Permission
                        label="Edycja dotacji"
                        description="Pełne dane, dokumenty i wysyłka. Obejmuje podgląd."
                        checked={draft.grants_access}
                        onChange={(checked) =>
                          change({ grants_access: checked })
                        }
                      />
                    </div>
                  </Section>
                  <Section title="IdeaSign">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Permission
                        label="Przygotowywanie dokumentów"
                        checked={draft.ideasign_prepare_access}
                        onChange={(checked) =>
                          change({ ideasign_prepare_access: checked })
                        }
                      />
                      <Permission
                        label="Wysyłka do podpisu"
                        checked={draft.ideasign_send_access}
                        onChange={(checked) =>
                          change({ ideasign_send_access: checked })
                        }
                      />
                    </div>
                  </Section>
                  <Section title="Personalizacja">
                    <label className="block text-sm font-medium text-slate-600">
                      Kolor karteczek
                      <span className="mt-2 flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4">
                        <span
                          aria-hidden="true"
                          className="h-7 w-7 shrink-0 rounded-md border border-black/10"
                          style={{
                            backgroundColor:
                              STICKY_NOTE_COLORS.find(
                                ([value]) => value === draft.sticky_note_color,
                              )?.[2] || "#fff2a8",
                          }}
                        />
                        <select
                          className="min-w-0 flex-1 rounded-lg bg-transparent py-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          value={draft.sticky_note_color || "yellow"}
                          onChange={(e) =>
                            change({
                              sticky_note_color: e.target
                                .value as StickyNoteColor,
                            })
                          }
                        >
                          {STICKY_NOTE_COLORS.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </span>
                    </label>
                  </Section>
                </fieldset>
                <div className="sticky bottom-3 z-10 mx-3 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 p-4 shadow-sm backdrop-blur sm:mx-5">
                  <p
                    role="status"
                    className={`text-xs font-medium ${dirty ? "text-amber-700" : "text-slate-500"}`}
                  >
                    {dirty
                      ? "Masz niezapisane zmiany"
                      : feedback?.id === active.id
                        ? feedback.text
                        : "Wszystkie zmiany zapisane"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={disabled || !dirty}
                      className={secondary}
                      onClick={() => {
                        props.onDiscard(active.id);
                        setFeedback(null);
                      }}
                    >
                      Cofnij zmiany
                    </button>
                    <button
                      type="submit"
                      disabled={disabled || !dirty}
                      className={primary}
                    >
                      {busy ? "Zapisuję…" : "Zapisz zmiany"}
                    </button>
                  </div>
                </div>
              </form>
              <Section title="Zarządzanie kontem">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={secondary}
                    disabled={disabled}
                    onClick={() => props.onResetPassword(active.id)}
                  >
                    Zmień hasło
                  </button>
                  {active.is_active === false ? (
                    <>
                      <button
                        type="button"
                        className={secondary}
                        disabled={disabled}
                        onClick={() => void props.onActivate([active.id])}
                      >
                        Włącz konto
                      </button>
                      <button
                        type="button"
                        className={secondary}
                        disabled={disabled}
                        onClick={() => void props.onRestore([active.id])}
                      >
                        Przywróć z klientami
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`${secondary} border-red-200 text-red-700 hover:bg-red-50`}
                      disabled={disabled}
                      onClick={() => props.onDeactivate([active.id])}
                    >
                      Wyłącz konto
                    </button>
                  )}
                </div>
              </Section>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 px-6 py-20 text-center text-sm text-slate-500">
              {loading
                ? "Wczytuję ustawienia…"
                : "Wybierz użytkownika lub zmień wyszukiwanie."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
