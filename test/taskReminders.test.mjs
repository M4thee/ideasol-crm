import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { loadTaskReminders } from "../lib/taskReminders.ts";

const day = "2026-12-28T18:00:00Z";
const later = "2027-01-04T18:00:00Z";
function reminder(id, overrides = {}) {
  return {
    id: String(id).padStart(6, "0"),
    event_at: day,
    status: "planned",
    client_id: "c" + id,
    event_type: "reminder",
    created_by: "sales",
    title: "Test",
    description: null,
    ...overrides,
  };
}

function fixture(events, failAt) {
  const requests = [];
  const db = createClient("https://test.invalid", "test", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: async (url) => {
        const { pathname, searchParams: q } = new URL(url);
        requests.push(q);
        const ids = (key) => q.get(key)?.slice(4, -1).split(",") ?? [];
        if (pathname.endsWith("/clients"))
          return Response.json(ids("id").map((id) => ({ id, full_name: id })));
        if (pathname.endsWith("/profiles"))
          return Response.json(
            ids("id").map((id) => ({ id, display_name: id })),
          );
        const offset = Number(q.get("offset"));
        if (offset === failAt)
          return Response.json(
            { message: "page unavailable" },
            { status: 400 },
          );
        const limit = Math.min(1000, Number(q.get("limit") || 1000));
        const owners = ids("created_by"),
          clients = ids("client_id");
        const rows = events
          .filter(
            (e) =>
              (!owners.length || owners.includes(e.created_by)) &&
              (!clients.length || clients.includes(e.client_id)) &&
              (q.get("event_type") === "eq.reminder"
                ? e.event_type === "reminder"
                : ids("event_type").includes(e.event_type)) &&
              (!q.has("event_at") ||
                e.event_at >= q.get("event_at").slice(4)) &&
              (!q.has("or") || !e.status?.startsWith("Zakończone")),
          )
          .sort(
            (a, b) =>
              a.event_at.localeCompare(b.event_at) || a.id.localeCompare(b.id),
          );
        return Response.json(rows.slice(offset, offset + limit));
      },
    },
  });
  return {
    requests,
    load: (owners = ["sales"]) =>
      loadTaskReminders(db, owners, new AbortController().signal),
  };
}

test("Over a thousand reminders, equal timestamps and a new year keep their order, owners and names", async () => {
  const events = Array.from({ length: 1111 }, (_, i) =>
    reminder(i, { event_at: i < 1003 ? day : later }),
  );
  events.push(reminder(9999, { created_by: "other" }));
  const { load, requests } = fixture(events.reverse());
  const rows = await load();
  assert.equal(rows.length, 1111);
  assert.equal(new Set(rows.map((r) => r.id)).size, 1111);
  assert.equal(rows.filter((r) => r.event_at === later).length, 108);
  assert.equal(rows.at(-1).client_name, "c1110");
  assert.ok(rows.every((r) => r.owner_name === "sales"));
  const queries = requests.filter((q) => q.has("event_type"));
  assert.ok(queries.every((q) => q.get("order") === "event_at.asc,id.asc"));
  assert.deepEqual(
    queries
      .filter((q) => q.has("created_by"))
      .map((q) => Number(q.get("offset"))),
    [0, 500, 1000],
  );
  assert.ok(
    requests.every((q) =>
      ["client_id", "id"].every(
        (key) => !q.has(key) || q.get(key).split(",").length <= 80,
      ),
    ),
  );
});

test("Later contacts on the next page supersede earlier tasks, except completed contacts or ties", async () => {
  const events = Array.from({ length: 500 }, (_, i) =>
    reminder(i, { client_id: "same" }),
  );
  events.push(
    reminder(501, {
      client_id: "same",
      event_at: later,
      event_type: "meeting",
    }),
  );
  events.push(reminder(502, { client_id: null, status: null }));
  events.push(reminder(503, { status: "completed" }));
  events.push(reminder(504, { status: "Zakończone - zadzwoniono" }));
  events.push(reminder(505, { status: "planned" }));
  events.push(
    reminder(506, {
      client_id: "c505",
      event_at: later,
      event_type: "phone_call",
      status: "done",
    }),
  );
  events.push(reminder(507, { client_id: "c505" }));
  assert.deepEqual(
    (await fixture(events).load()).map((r) => r.id),
    ["000502", "000505", "000507"],
  );
});

test("A failed page never looks like an empty or complete board", async () => {
  const { load } = fixture(
    Array.from({ length: 501 }, (_, i) => reminder(i)),
    500,
  );
  await assert.rejects(load(), /page unavailable/);
});

test("Empty owner scope stays empty, team and unrestricted filters remain distinct", async () => {
  const { load, requests } = fixture(
    ["sales", "manager", "other"].map((created_by, i) =>
      reminder(i, { created_by }),
    ),
  );
  assert.deepEqual(await load([]), []);
  assert.equal(requests.length, 0);
  assert.equal((await load(["sales", "manager"])).length, 2);
  assert.equal((await load(null)).length, 3);
});
