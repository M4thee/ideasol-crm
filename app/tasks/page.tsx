"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { loadTaskReminders, type Reminder } from "@/lib/taskReminders";

type TaskOwner = {
  id: string;
  display_name: string | null;
  role: string | null;
};

export default function TasksPage() {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserRole, setCurrentUserRole] = useState<"admin" | "owner" | "manager" | "seller" | "cc">("seller");
  const [visibleUserIds, setVisibleUserIds] = useState<string[] | null>(null);
  const [taskOwners, setTaskOwners] = useState<TaskOwner[]>([]);
  const [selectedOwnerIds, setSelectedOwnerIds] = useState<string[]>([]);
  const [isOwnerFilterOpen, setIsOwnerFilterOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function initializeTasksPage() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) {
        setLoading(false);
        return;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("role, display_name")
        .eq("id", user.id)
        .maybeSingle();
      if (cancelled) return;

      const role = profile?.role || "seller";
      setCurrentUserRole(role);
      if (role === "manager") {
        const { data: team, error } = await supabase
          .from("profiles")
          .select("id, display_name, role")
          .eq("manager_id", user.id)
          .order("display_name");
        if (cancelled) return;
        if (error) console.error("Błąd ładowania zespołu managera do zadań", error);
        const owners: TaskOwner[] = [
          { id: user.id, display_name: profile?.display_name || "Moje zadania", role },
          ...(team || []),
        ];
        const ids = owners.map((owner) => owner.id);
        setTaskOwners(owners);
        setVisibleUserIds(ids);
        setSelectedOwnerIds(ids);
      }
      setCurrentUserId(user.id);
      if (role === "seller" || role === "manager") return;

      const { data: owners, error } = await supabase
        .from("profiles")
        .select("id, display_name, role")
        .in("role", ["seller", "manager", "admin", "owner", "cc"])
        .order("display_name");
      if (cancelled) return;
      if (error) console.error("Błąd ładowania użytkowników do filtra zadań", error);
      setTaskOwners(owners || []);
    }
    void initializeTasksPage();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!currentUserId) return;

    const controller = new AbortController();
    const ownerIds = currentUserRole === "seller"
      ? [currentUserId]
      : selectedOwnerIds.length > 0
        ? selectedOwnerIds
        : currentUserRole === "manager"
          ? visibleUserIds ?? [currentUserId]
          : null;

    async function load() {
      setLoading(true);
      setLoadError(false);
      try {
        const items = await loadTaskReminders(supabase, ownerIds, controller.signal);
        if (!controller.signal.aborted) setReminders(items);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Błąd ładowania przypomnień", error);
        setReminders([]);
        setLoadError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [currentUserId, currentUserRole, selectedOwnerIds, visibleUserIds, refresh]);

  function getReminderGroup(dateValue: string) {
    const now = new Date();
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return "Później";

    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);

    const dayAfterTomorrowStart = new Date(todayStart);
    dayAfterTomorrowStart.setDate(dayAfterTomorrowStart.getDate() + 2);

    if (date < now) return "Zaległe";
    if (date >= todayStart && date < tomorrowStart) return "Dzisiaj";
    if (date >= tomorrowStart && date < dayAfterTomorrowStart)
      return "Jutro";

    return "Później";
  }

  function toggleOwnerFilter(ownerId: string) {
    setSelectedOwnerIds((current) =>
      current.includes(ownerId)
        ? current.filter((id) => id !== ownerId)
        : [...current, ownerId]
    );
  }

  function selectAllOwners() {
    if (currentUserRole === "manager") {
      setSelectedOwnerIds(visibleUserIds || []);
      return;
    }
    setSelectedOwnerIds([]);
  }

  function selectOnlyMe() {
    if (!currentUserId) return;
    setSelectedOwnerIds([currentUserId]);
  }

  function getOwnerFilterLabel() {
    if (currentUserRole === "seller") return "Moje zadania";
    if (currentUserRole === "manager" && selectedOwnerIds.length === (visibleUserIds || []).length) return "Mój zespół";
    if (selectedOwnerIds.length === 0) return "Wszyscy użytkownicy";
    if (selectedOwnerIds.length === 1) {
      const owner = taskOwners.find((item) => item.id === selectedOwnerIds[0]);
      return owner?.display_name || "Wybrany użytkownik";
    }
    return `${selectedOwnerIds.length} użytkowników`;
  }

  return (
    <main className="text-slate-900">
      <div className="space-y-6">

        <section className="relative overflow-visible min-h-[420px] bg-white border border-slate-200 rounded-2xl shadow-sm p-6">
          <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
            <div>
              <h1 className="text-3xl font-bold">Zadania i przypomnienia</h1>

              <p className="text-slate-500 text-sm mt-1">
                Wszystkie aktywne zadania i przypomnienia CRM.
              </p>
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <div className="relative z-50">
                <button
                  type="button"
                  onClick={() => setIsOwnerFilterOpen((value) => !value)}
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  {getOwnerFilterLabel()}
                </button>

                {isOwnerFilterOpen && currentUserRole !== "seller" && (
                  <div className="absolute right-0 top-full mt-2 z-[99999] max-h-[420px] w-80 overflow-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl">
                    <div className="mb-2 flex gap-2">
                      <button
                        type="button"
                        onClick={selectAllOwners}
                        className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                      >
                        Wszyscy
                      </button>

                      <button
                        type="button"
                        onClick={selectOnlyMe}
                        className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        Moje
                      </button>
                    </div>

                    <div className="max-h-72 space-y-1 overflow-auto">
                      {taskOwners.map((owner) => (
                        <label
                          key={owner.id}
                          className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={selectedOwnerIds.includes(owner.id)}
                            onChange={() => toggleOwnerFilter(owner.id)}
                            className="h-4 w-4 accent-emerald-500"
                          />

                          <span className="font-medium text-slate-700">
                            {owner.display_name || "Użytkownik"}
                          </span>

                          <span className="ml-auto text-xs text-slate-400">
                            {owner.role}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

            <button
              type="button"
              onClick={() => setRefresh((n) => n + 1)}
              className="bg-white border border-slate-300 hover:bg-slate-50 px-4 py-2 rounded-xl text-sm"
            >
              Odśwież
            </button>
            </div>
          </div>

          {loading ? (
            <p className="text-sm text-slate-400">Ładowanie przypomnień...</p>
          ) : loadError ? (
            <p role="alert" className="text-sm text-red-700">
              Nie udało się pobrać wszystkich zadań. Kliknij „Odśwież”, aby spróbować ponownie.
            </p>
          ) : reminders.length === 0 ? (
            <p className="text-sm text-slate-400">Brak aktywnych przypomnień.</p>
          ) : (
            <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
              {["Zaległe", "Dzisiaj", "Jutro", "Później"].map((group) => {
                const items = reminders.filter(
                  (item) => getReminderGroup(item.event_at) === group
                );

                return (
                  <div
                    key={group}
                    className="border border-slate-200 rounded-2xl bg-slate-50 p-4"
                  >
                    <h2 className="font-bold mb-4">
                      {group} ({items.length})
                    </h2>

                    {items.length === 0 ? (
                      <p className="text-sm text-slate-400">Brak zadań.</p>
                    ) : (
                      <div className="space-y-3">
                        {items.map((item) => (
                          <Link
                            key={item.id}
                            href={`/event/${item.id}`}
                            prefetch={false}
                            className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-emerald-300 hover:shadow-sm"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="font-semibold text-sm text-slate-900">
                                  {item.client_name}
                                </p>
                                {currentUserRole !== "seller" && item.owner_name && (
                                  <p className="mt-1 text-[11px] font-semibold text-slate-500">
                                    Opiekun: {item.owner_name}
                                  </p>
                                )}

                                <p className="mt-1 text-xs text-slate-400">
                                  {new Date(item.event_at).toLocaleString("pl-PL")}
                                </p>
                              </div>

                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${
                                  group === "Zaległe"
                                    ? "bg-red-100 text-red-700"
                                    : group === "Dzisiaj"
                                    ? "bg-amber-100 text-amber-700"
                                    : group === "Jutro"
                                    ? "bg-blue-100 text-blue-700"
                                    : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {group}
                              </span>
                            </div>

                            <p className="mt-4 text-sm font-semibold text-slate-800">
                              {item.title}
                            </p>

                            {item.description && (
                              <p className="mt-2 whitespace-pre-wrap text-xs text-slate-500 line-clamp-4">
                                {item.description}
                              </p>
                            )}

                            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                                Reminder
                              </span>

                              <span className="text-xs font-semibold text-emerald-600">
                                Otwórz →
                              </span>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}