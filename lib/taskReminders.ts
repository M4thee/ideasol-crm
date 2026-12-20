import type { SupabaseClient } from "@supabase/supabase-js";

export type Reminder = {
  id: string;
  client_id: string | null;
  title: string;
  description: string | null;
  event_at: string;
  status: string | null;
  client_name: string;
  event_type: string | null;
  created_by: string | null;
  owner_name?: string | null;
};

function normalizeReminderStatus(status: string | null | undefined) {
  return String(status || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isCompletedReminderStatus(status: string | null | undefined) {
  const normalizedStatus = normalizeReminderStatus(status);

  return (
    normalizedStatus === "done" ||
    normalizedStatus === "completed" ||
    normalizedStatus === "complete" ||
    normalizedStatus === "closed" ||
    normalizedStatus === "resolved" ||
    normalizedStatus === "finished" ||
    normalizedStatus === "wykonane" ||
    normalizedStatus === "wykonano" ||
    normalizedStatus === "zrobione" ||
    normalizedStatus === "zamkniete" ||
    normalizedStatus === "zakonczone" ||
    normalizedStatus.startsWith("wykonane") ||
    normalizedStatus.startsWith("wykonano") ||
    normalizedStatus.startsWith("zrobione") ||
    normalizedStatus.startsWith("zamkniete") ||
    normalizedStatus.startsWith("zakonczone")
  );
}

type EventRow = Omit<Reminder, "client_name" | "owner_name">;
type Contact = Pick<EventRow, "client_id" | "event_at" | "status">;
type Client = {
  id: string;
  full_name: string | null;
  company_name: string | null;
};
type Owner = { id: string; display_name: string | null };

const pageSize = 500;
const batchSize = 80;

// Keep each request below the REST row limit. A timestamp alone is not unique.
async function pages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

// Bound URL length for UUID lists and avoid one request per client.
async function byIds<T extends { id: string }>(
  ids: (string | null)[],
  load: (batch: string[]) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = new Map<string, T>();
  for (let i = 0; i < unique.length; i += batchSize) {
    const { data, error } = await load(unique.slice(i, i + batchSize));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) rows.set(row.id, row);
  }
  return rows;
}

export async function loadTaskReminders(
  db: SupabaseClient,
  ownerIds: string[] | null,
  signal: AbortSignal,
): Promise<Reminder[]> {
  if (ownerIds?.length === 0) return [];
  const reminders = await pages<EventRow>((from, to) => {
    let query = db
      .from("calendar_events")
      .select(
        "id, client_id, title, description, event_at, status, event_type, created_by",
      )
      .eq("event_type", "reminder")
      .or("status.is.null,status.not.ilike.Zakończone*");
    if (ownerIds) query = query.in("created_by", ownerIds);
    return query
      .order("event_at")
      .order("id")
      .range(from, to)
      .abortSignal(signal);
  });

  const active = reminders.filter((r) => !isCompletedReminderStatus(r.status));
  if (!active.length) return [];

  // A later active contact supersedes an earlier reminder, even across pages.
  const earliest = active.find((r) => r.event_at)?.event_at;
  const latest = new Map<string, number>();
  const clientIds = [
    ...new Set(
      active.map((r) => r.client_id).filter((id): id is string => !!id),
    ),
  ];
  if (earliest) {
    for (let i = 0; i < clientIds.length; i += batchSize) {
      const batch = clientIds.slice(i, i + batchSize);
      const contacts = await pages<Contact>((from, to) =>
        db
          .from("calendar_events")
          .select("client_id, event_at, status")
          .in("client_id", batch)
          .in("event_type", ["meeting", "phone_call", "reminder"])
          .gte("event_at", earliest)
          .or("status.is.null,status.not.ilike.Zakończone*")
          .order("event_at")
          .order("id")
          .range(from, to)
          .abortSignal(signal),
      );
      for (const event of contacts) {
        if (!event.client_id || isCompletedReminderStatus(event.status))
          continue;
        const time = Date.parse(event.event_at);
        if (time > (latest.get(event.client_id) ?? -Infinity))
          latest.set(event.client_id, time);
      }
    }
  }

  const visible = active.filter((r) => {
    if (!r.client_id || !r.event_at) return true;
    const lastContact = latest.get(r.client_id);
    return lastContact === undefined || lastContact <= Date.parse(r.event_at);
  });
  const [clients, owners] = await Promise.all([
    byIds<Client>(
      visible.map((r) => r.client_id),
      (batch) =>
        db
          .from("clients")
          .select("id, full_name, company_name")
          .in("id", batch)
          .abortSignal(signal),
    ),
    byIds<Owner>(
      visible.map((r) => r.created_by),
      (batch) =>
        db
          .from("profiles")
          .select("id, display_name")
          .in("id", batch)
          .abortSignal(signal),
    ),
  ]);

  return visible.map((item) => {
    const client = item.client_id ? clients.get(item.client_id) : null;
    return {
      ...item,
      client_name: client?.full_name || client?.company_name || "Klient",
      owner_name: item.created_by
        ? owners.get(item.created_by)?.display_name || "Użytkownik"
        : null,
    };
  });
}
