import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import test from "node:test";

registerHooks({
  resolve(id, context, next) {
    if (id === "next/server") return next("next/server.js", context);
    if (id === "server-only" || id === "@/lib/supabase/admin")
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            id === "server-only"
              ? ""
              : "export const supabaseAdmin=globalThis.trialDb",
          ),
      };
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        context,
      );
    if (
      id.startsWith(".") &&
      context.parentURL?.endsWith(".ts") &&
      !id.endsWith(".ts")
    )
      return next(id + ".ts", context);
    return next(id, context);
  },
});

process.env.GRANTS_SECRET_KEY = "fa".repeat(32);
const table = "installation_scheduling_trials",
  saleId = randomUUID();
const actor = "owner";
const rows = {
  installers: ["Alpha", "Beta", "Inactive"].map((name, i) => ({
    company_name: name,
    id: name,
    active: i !== 2,
    phone: "50000000" + i,
    email: "test-email",
  })),
  sales: [
    {
      id: saleId,
      seller_id: "seller",
      status: "Oczekuje na umówienie montażu",
      is_incognito: false,
    },
  ],
  profiles: [
    { id: actor, role: "owner", is_active: true },
    { id: "seller", role: "seller", is_active: true },
    { id: "second", role: "admin", is_active: true },
  ],
  user_permissions: [
    { user_id: actor, realization: true },
    { user_id: "second", realization: true },
  ],
  [table]: [],
};
const writes = [];
globalThis.trialDb = {
  auth: { getUser: async (id) => ({ data: { user: { id } } }) },
  rpc(name, { p_key }) {
    assert.equal(name, "installation_trial_by_key");
    const matches = rows[table].filter((r) =>
      r.invitations.some((c) => c.token.slice(0, 24) === p_key),
    );
    return this.from(table).eq(
      "id",
      matches.length === 1 ? matches[0].id : null,
    );
  },
  from(name) {
    const filters = [];
    let op, values;
    const run = () => {
      let matches = rows[name].filter((r) => filters.every((fn) => fn(r)));
      if (op) {
        writes.push(name);
        assert.equal(name, table);
        if (op === "insert") {
          const row = {
            ...values,
            id: randomUUID(),
            revision: 1,
            choice: null,
            access_state: {},
            access_revision: 0,
            expires_at: null,
          };
          rows[name].push(row);
          matches = [row];
        }
        if (op === "update") matches.forEach((r) => Object.assign(r, values));
        if (op === "delete")
          rows[name] = rows[name].filter((r) => !matches.includes(r));
      }
      return { data: structuredClone(matches), error: null };
    };
    return {
      select() {
        return this;
      },
      eq(k, v) {
        filters.push((r) => r[k] === v);
        return this;
      },
      is(k, v) {
        return this.eq(k, v);
      },
      match(obj) {
        for (const [k, v] of Object.entries(obj)) this.eq(k, v);
        return this;
      },
      gt(k, v) {
        filters.push((r) => r[k] > v);
        return this;
      },
      insert(v) {
        op = "insert";
        values = v;
        return this;
      },
      update(v) {
        op = "update";
        values = v;
        return this;
      },
      delete() {
        op = "delete";
        return this;
      },
      order: run,
      maybeSingle() {
        return { data: run().data[0] ?? null, error: null };
      },
      single() {
        return this.maybeSingle();
      },
    };
  },
};
const staff = await import("../app/api/sales/[id]/scheduling-trial/route.ts");
const portal = await import("../app/api/montaz/route.ts");
const {
  previewMessages,
  parseAnswer,
  parseSpec,
  canSchedule,
  reimbursement,
  paymentLabel,
} = await import("../lib/scheduling/model.ts");
const { installationJob } = await import("../lib/scheduling/prefill.ts");
const payload = {
  action: "create",
  city: "Łódź",
  postalCode: "90-001",
  panels: "10 szt. · Panel 520 W",
  panelsSource: "ideasol",
  inverter: "Falownik hybrydowy",
  inverterSource: "client",
  hasInverter: true,
  energy_storage: "ME 15",
  energy_storageSource: "ideasol",
  construction: "Grunt",
  constructionSource: "installer",
  constructionRefund: "2 500,45",
  materials: "Okablowanie i zabezpieczenia",
  materialsSource: "installer",
  materialsRefund: "500",
  mounting: "Grunt",
  hasStorage: true,
  pv: "5,2",
  rate: "3 500,45",
  earliest: "2099-04-04",
  crews: ["Alpha", "Beta"],
};
const send = async (body, who = actor) => {
  const method = body ? "POST" : "GET";
  const request = new Request("https://example.invalid/", {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + who,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const response =
    who === "crew"
      ? await portal.POST(request)
      : await staff[method](request, {
          params: Promise.resolve({ id: saleId }),
        });
  return { status: response.status, ...(await response.json()) };
};
const open = (link, data = {}) =>
  send({ action: "open", link, ...data }, "crew");
test("Zakres i prywatność danych pobieranych ze sprzedaży", () => {
  const c = {
    installation_postal_code: "90001",
    installation_city: "Łódź",
    installation_street: "SECRET",
    phone: "SECRET",
    contract_city: "OTHER",
  };
  const job = installationJob(
    {
      customer_data: c,
      offer_snapshot: { offer_type: "storage", pv_power_kw: 8 },
    },
    [
      { key: "panels", detail: "SECRET" },
      { key: "energy_storage", label: "Magazyn", detail: "ME 15" },
    ],
  );
  assert.equal(job.city, "Łódź");
  assert.equal(job.postalCode, "90-001");
  assert.equal(job.pv, "");
  assert.ok(job.hasStorage);
  assert.ok(!JSON.stringify(job).includes("SECRET"));
  const pv = installationJob(
    {
      customer_data: { installation_address: "SECRET 1, 25-015 Kielce" },
      offer_snapshot: {
        offer_type: "pv",
        panel_count: 10,
        panel_power_wp: 505,
      },
    },
    [],
  );
  assert.equal(pv.pv, "5,05");
  assert.equal(pv.hasStorage, false);
  assert.equal(pv.city, "Kielce");
  assert.equal(
    canSchedule(
      "IdeaSign - umowa podpisana 1/2 - oczekiwania na drugiego klienta",
    ),
    false,
  );
  assert.equal(
    canSchedule("IdeaSign - umowa podpisana 2/2 - oczekiwanie na zaliczkę"),
    true,
  );
});
test("Stawki z karty sprzedaży rozdzielają robociznę, sprzęt i materiały", () => {
  const breakdown = [
    { label: "Montaż PV", value: 2850.25 },
    { label: "Montaż ME", value: 1450 },
    { label: "Panele", value: 4000 },
    { label: "Falownik", value: 6500 },
    { label: "Magazyn energii", value: 12000 },
    { label: "Konstrukcja / dach / grunt", value: 2500 },
    { label: "Okablowanie", value: 350 },
    { label: "Zabezpieczenia", value: "150,45" },
    { label: "Transport", value: 500 },
    { label: "Dokumentacja", value: 600 },
  ];
  const job = (type, rows = breakdown) =>
    installationJob(
      {
        customer_data: {
          installation_count: 2,
          client_has_own_hybrid_inverter: true,
        },
        offer_snapshot: {
          offer_type: type,
          pv_power_kw: 5.2,
          offer_data: { result: { breakdown: rows } },
        },
      },
      [
        { key: "panels", detail: payload.panels },
        { key: "energy_storage", detail: "ME 15" },
        { key: "inverter", detail: "auto" },
      ],
    );
  const both = job("pv_storage");
  assert.equal(both.suggestedRate, 430025);
  assert.equal(both.pv, "5,2");
  assert.equal(both.equipment.panels.detail, payload.panels);
  assert.equal(both.equipment.inverter.source, "client");
  assert.equal(both.equipment.energy_storage.detail, "ME 15");
  assert.deepEqual(both.suggestedRefunds, {
    panels: 400000,
    inverter: 650000,
    energy_storage: 1200000,
    construction: 250000,
    materials: 50045,
  });
  assert.equal(job("pv").suggestedRate, 285025);
  assert.equal(job("storage").suggestedRate, 145000);
  assert.equal(job("pv_storage", breakdown.slice(1)).suggestedRate, null);
  assert.equal(job("storage", []).suggestedRefunds.materials, null);
});
test("Tylko dostawa instalatora podlega zwrotowi i negocjacje dotyczą jedynie pracy", () => {
  const spec = parseSpec({
    ...payload,
    panelsRefund: "1000",
    inverterRefund: "2000",
    suggestedRate: 9999999,
  });
  assert.equal(spec.rate, 350045);
  assert.equal(reimbursement(spec), 300045);
  assert.equal(spec.equipment.panels.refund, undefined);
  assert.equal(spec.equipment.inverter.refund, undefined);
  assert.ok(!("suggestedRate" in spec));
  const reply = parseAnswer(
    {
      interested: true,
      rate: "3900",
      dates: [payload.earliest],
      materialsRefund: "900",
    },
    spec,
  );
  assert.equal(reply.rate, 390000);
  assert.ok(
    paymentLabel(spec, reply.rate).replace(/\s/g, "").includes("6900,45"),
  );
  const me = parseSpec({
    ...payload,
    pv: "",
    hasInverter: false,
    materialsSource: "client",
  });
  assert.equal(reimbursement(me), 0);
  assert.deepEqual(Object.keys(me.equipment), ["energy_storage", "materials"]);
  assert.equal(
    reimbursement({ ...spec, equipment: "Poprzednie zgłoszenie" }),
    0,
  );
  for (const patch of [
    { materialsSource: "other" },
    { constructionRefund: "-1" },
    { materialsRefund: "" },
    { materialsRefund: "0,004" },
  ]) {
    assert.throws(() => parseSpec({ ...payload, ...patch }));
  }
});
test("Terminy i stawki są walidowane po stronie serwera", () => {
  const spec = parseSpec(payload);
  assert.equal(spec.rate, 350045);
  for (const rate of ["0", "-1", "1.023", "abc", ""])
    assert.throws(() => parseSpec({ ...payload, rate }));
  for (const dates of [[], ["2099-04-03"], ["2099-04-31"]])
    assert.throws(() =>
      parseAnswer({ interested: true, dates, rate: null }, spec),
    );
  assert.throws(() =>
    parseAnswer({ interested: true, dates: ["2099-04-04"], rate: "-10" }, spec),
  );
  assert.equal(
    parseAnswer({ interested: true, dates: ["2099-04-04"], rate: null }, spec)
      .rate,
    spec.rate,
  );
  assert.throws(() => parseSpec({ ...payload, earliest: "1999-01-01" }));
});
test("Subdomena instalatora otwiera portal i odcina ekrany oraz API CRM", async () => {
  const { proxy } = await import("../proxy.ts");
  const { NextRequest } = await import("next/server.js");
  const domain = "https://instalator.ideasol.pl";
  for (const origin of [domain, "http://localhost:3000"]) {
    const route = (path) =>
      proxy(
        new NextRequest(origin + path, {
          headers: { host: "instalator.ideasol.pl" },
        }),
      );
    assert.equal(
      (await route("/")).headers.get("location"),
      domain + "/montaz",
    );
    const page = await route("/montaz");
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.match(page.headers.get("x-robots-tag"), /noindex/);
    assert.equal((await route("/api/montaz")).status, 200);
    for (const path of [
      "/login",
      "/clients",
      "/sales",
      "/admin/users",
      "/api/grants",
      "/api/sales/" + saleId + "/scheduling-trial",
      "/dokumenty",
      "/sign",
      "/sw.js",
    ]) {
      const response = await route(path);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("location"), null);
    }
  }
  assert.equal(
    (await proxy(new NextRequest("https://crm.ideasol.pl/montaz"))).status,
    200,
  );
  assert.equal(
    (await proxy(new NextRequest("https://dokumenty.ideasol.pl/montaz")))
      .status,
    404,
  );
});
test("Realizacja jest wymagana dla wszystkich ról, także admina i właściciela", async () => {
  const saved = rows.user_permissions;
  try {
    for (const id of [actor, "seller", "second"]) {
      rows.user_permissions = [];
      assert.equal((await send(undefined, id)).status, 403);
      rows.user_permissions = [{ user_id: id, realization: false }];
      assert.equal((await send(undefined, id)).status, 403);
      for (const action of ["create", "edit", "reset", "choose"])
        assert.equal((await send({ ...payload, action }, id)).status, 403);
      rows.user_permissions = [{ user_id: id, realization: true }];
      assert.equal((await send(undefined, id)).status, 200);
    }
    rows.sales[0].seller_id = "someone-else";
    rows.user_permissions = [{ user_id: "seller", realization: true }];
    assert.equal((await send(undefined, "seller")).status, 403);
  } finally {
    rows.user_permissions = saved;
    rows.sales[0].seller_id = "seller";
  }
});
test("Edycja zachowuje linki, chroni odpowiedzi i odrzuca stare warunki", async () => {
  const create = (await send({ ...payload, crews: ["Alpha"] })).trial;
  const codeOf = (t, i = 0) =>
    previewMessages(t, t.invitations[i]).link.split("#")[1];
  const code = codeOf(create);
  const legacy = create.id + "." + create.invitations[0].token;
  const change = (t, opts = {}) => ({
    ...payload,
    action: "edit",
    id: t.id,
    revision: t.revision,
    ...opts,
  });
  const reply = async (crew, link) => {
    assert.equal((await open(link, { action: "requestCode" })).status, 200);
    const otp = (await send()).trial.invitations.find(
      (c) => c.id === crew,
    ).testCode;
    const { session } = await open(link, { action: "verify", code: otp });
    assert.equal(
      (
        await open(link, {
          action: "reply",
          session,
          interested: true,
          dates: [payload.earliest],
          rate: null,
        })
      ).status,
      200,
    );
    return session;
  };
  try {
    assert.equal((await open(legacy)).status, 200);
    assert.equal((await open("AAAAAAAAAAAAAAAA")).status, 404);
    const session = await reply("Alpha", code);
    assert.equal((await send(change(create))).status, 409);
    const current = (await send()).trial;
    assert.equal((await send(change(current), "second")).status, 409);
    const added = (await send(change(current))).trial;
    assert.equal(added.invitations.length, 2);
    assert.equal(added.invitations[0].answer.rate, 350045);
    assert.equal(codeOf(added), code);
    const other = codeOf(added, 1);
    const otherSession = await reply("Beta", other);
    const answered = (await send()).trial;
    const remove = change(answered, { crews: ["Alpha"] });
    assert.equal((await send(remove)).confirmEdit, true);
    const retained = (await send({ ...remove, confirmEdit: true })).trial;
    assert.ok(retained.invitations[0].answer);
    assert.equal(
      (await open(other, { action: "view", session: otherSession })).status,
      404,
    );
    assert.equal((await open(legacy, { action: "view", session })).status, 200);
    const update = change(retained, {
      rate: "4380",
      earliest: "2099-04-12",
      city: "Kielce",
    });
    assert.equal((await send(update)).confirmEdit, true);
    assert.equal((await send()).trial.revision, retained.revision);
    const updated = (await send({ ...update, confirmEdit: true })).trial;
    assert.equal(updated.spec.rate, 438000);
    assert.equal(updated.spec.earliest, "2099-04-12");
    assert.equal(updated.spec.city, "Kielce");
    assert.equal(codeOf(updated), code);
    assert.notEqual(codeOf(updated, 1), other);
    assert.equal(updated.invitations[0].answer, null);
    assert.equal((await open(code, { action: "view", session })).status, 401);
    assert.equal((await open(other)).status, 404);
    assert.equal((await open(legacy)).status, 200);
    assert.equal((await send({ ...remove, action: "reset" })).status, 409);
    assert.equal(
      (await send({ ...change(updated), action: "reset" })).trial,
      null,
    );
    assert.equal((await open(code)).status, 404);
    assert.equal((await open(legacy)).status, 404);
  } finally {
    rows[table] = [];
  }
});
test("Skrót ma stały cel, bez przekazywania parametrów w adresie", async () => {
  const { GET } = await import("../app/m0nt/route.ts");
  const res = GET();
  assert.equal(res.status, 302);
  assert.equal(
    res.headers.get("location"),
    process.env.INSTALLER_PORTAL_READY === "true"
      ? "https://instalator.ideasol.pl/montaz"
      : "https://crm.ideasol.pl/montaz",
  );
  assert.match(res.headers.get("cache-control"), /no-store/);
});
test("Pełen test dwóch ekip, izolacja, prywatna akceptacja i brak wysyłek", async () => {
  const original = globalThis.fetch;
  let network = 0;
  globalThis.fetch = () => {
    network++;
    throw Error("no network");
  };
  try {
    assert.equal((await send(payload, "seller")).status, 403);
    assert.equal((await send({ ...payload, crews: ["Inactive"] })).status, 400);
    assert.equal(
      (await send({ ...payload, crews: ["Alpha", "Alpha"] })).status,
      400,
    );
    rows.sales[0].status = "Oczekuje na sprawdzenie dokumentów";
    assert.equal((await send(payload)).status, 400);
    rows.sales[0].is_incognito = true;
    assert.equal((await send({ ...payload, signed: true })).status, 403);
    rows.sales[0].is_incognito = false;
    const result = await send({ ...payload, signed: true, phone: "SECRET" });
    assert.equal(result.status, 200);
    const { trial } = result;
    assert.equal((await send(undefined, "second")).trial, null);
    assert.equal((await send(payload)).status, 409);
    const links = trial.invitations.map((c) => {
      const preview = previewMessages(trial, c);
      const shortCode = Buffer.from(c.token.slice(0, 24), "hex").toString(
        "base64url",
      );
      const expected = "https://ideasol.pl/m0nt#" + shortCode;
      assert.equal(preview.link, expected);
      assert.ok(
        preview.sms.includes(expected) && preview.email.includes(expected),
      );
      assert.equal(preview.previewPath, "/montaz#" + shortCode);
      assert.equal(
        preview.sms,
        "Szukamy ekipy do montażu po 04.04.2099. Lokalizacja: 90-001 Łódź. Sprawdź szczegóły i wskaż możliwy termin realizacji lub odrzuć zlecenie.\n" +
          expected,
      );
      assert.equal(
        preview.email,
        "Dzień dobry,\n\nZapraszamy do realizacji montażu w lokalizacji 90-001 Łódź.\nSzczegóły pod linkiem " +
          expected +
          ". Zaproponuj termin lub odrzuć zlecenie.\n\nPozdrawiamy,\nZespół IdeaSol.",
      );
      return preview.link.split("#")[1];
    });
    assert.notEqual(links[0], links[1]);
    assert.equal((await open(trial.id + "." + "0".repeat(64))).status, 404);
    const login = async (i) => {
      const gate = await open(links[i]);
      assert.deepEqual(Object.keys(gate).sort(), [
        "phone",
        "requested",
        "retryAfter",
        "status",
      ]);
      assert.match(gate.phone, /^5\*\* \*\*\* 00[01]$/);
      const issue = await open(links[i], { action: "requestCode" });
      assert.equal(issue.status, 200);
      assert.equal(issue.requested, true);
      assert.equal(
        (await open(links[i], { action: "requestCode" })).status,
        429,
      );
      const board = (await send()).trial;
      assert.ok(!board.access_state);
      assert.equal((await send(undefined, "second")).trial, null);
      const code = board.invitations[i].testCode;
      assert.match(code, /^\d{6}$/);
      assert.equal(
        (
          await open(links[i], {
            action: "verify",
            code: code === "111111" ? "222222" : "111111",
          })
        ).status,
        401,
      );
      const requests = await Promise.all(
        [0, 1].map(() => open(links[i], { action: "verify", code })),
      );
      assert.deepEqual(requests.map((r) => r.status).sort(), [200, 401]);
      assert.equal((await send()).trial.invitations[i].testCode, null);
      return requests.find((r) => r.status === 200);
    };
    const alpha = await login(0);
    const beta = await login(1);
    const first = alpha.view;
    assert.equal(first.name, "Alpha");
    assert.doesNotMatch(
      JSON.stringify(first),
      /Beta|SECRET|test-phone|test-email|token|organizer|sale_id/,
    );
    const reply = {
      action: "reply",
      interested: true,
      dates: ["2099-04-09", "2099-04-04", "2099-04-09"],
      rate: "3950,30",
    };
    assert.equal((await open(links[0], reply)).status, 401);
    assert.equal(
      (await open(links[0], { ...reply, session: beta.session })).status,
      401,
    );
    reply.session = alpha.session;
    assert.equal(
      (await open(links[0], { ...reply, dates: ["2099-04-02"] })).status,
      400,
    );
    const [one, two] = await Promise.all([
      open(links[0], reply),
      open(links[1], {
        action: "reply",
        session: beta.session,
        interested: false,
      }),
    ]);
    assert.equal(one.status, 200);
    assert.equal(two.status, 200);
    assert.equal((await open(links[0], reply)).status, 409);
    assert.deepEqual(one.answer.dates, ["2099-04-04", "2099-04-09"]);
    const board = (await send()).trial;
    assert.equal(board.revision, 3);
    assert.equal(board.choice, null);
    assert.match(previewMessages(board, board.invitations[0]).teams, /Alpha/);
    assert.equal(previewMessages(board, board.invitations[1]).teams, null);
    const choice = {
      action: "choose",
      id: board.id,
      revision: board.revision,
      crew: "Alpha",
      date: "2099-04-09",
      rate: 100,
    };
    assert.equal((await send({ ...choice, crew: "Beta" })).status, 400);
    assert.equal((await send({ ...choice, date: "2099-04-08" })).status, 400);
    assert.equal((await send({ ...choice, revision: 1 })).status, 409);
    assert.equal((await send(choice, "second")).status, 409);
    const accepted = (await send(choice)).trial;
    assert.equal(
      (
        await send({
          ...payload,
          action: "edit",
          id: accepted.id,
          revision: accepted.revision,
        })
      ).status,
      409,
    );
    assert.deepEqual(accepted.choice, {
      crew: "Alpha",
      date: choice.date,
      rate: 395030,
    });
    assert.equal((await send(choice)).status, 409);
    rows[table][0].expires_at = "2000-01-01T00:00:00Z";
    rows.sales[0].status = "Montaż umówiony";
    const winner = await login(0);
    assert.equal(winner.view.result, "selected");
    assert.equal(winner.view.date, choice.date);
    assert.equal(winner.view.rate, 395030);
    assert.equal(reimbursement(winner.view.spec), 300045);
    assert.equal(winner.view.spec.equipment.materials.source, "installer");
    assert.deepEqual((await login(1)).view, { result: "notSelected" });
    assert.equal(
      (await open(links[0], { action: "view", session: alpha.session })).status,
      401,
    );
    assert.equal(
      (await open(links[0], { ...reply, session: winner.session })).status,
      409,
    );
    assert.equal(
      (await open(links[0], { action: "logout", session: winner.session })).ok,
      true,
    );
    assert.equal(
      (await open(links[0], { action: "view", session: winner.session }))
        .status,
      401,
    );
    rows.sales[0].status = "Oczekuje na umówienie montażu";
    assert.equal(
      (await send({ ...choice, action: "reset", revision: accepted.revision }))
        .trial,
      null,
    );
    assert.equal((await open(links[0])).status, 404);
    const fresh = (await send({ ...payload, signed: true })).trial;
    const freshLink = fresh.id + "." + fresh.invitations[0].token;
    assert.equal((await open(links[0])).status, 404);
    rows.installers[0].active = false;
    assert.equal((await open(freshLink)).status, 404);
    rows.installers[0].active = true;
    rows.sales[0].status = "Anulowana";
    assert.equal((await open(freshLink)).status, 404);
    rows.sales[0].status = "Oczekuje na umówienie montażu";
    rows[table][0].expires_at = "2000-01-01T00:00:00Z";
    assert.equal((await open(freshLink)).status, 200);
    assert.equal((await open(freshLink, reply)).status, 401);
    await open(freshLink, { action: "requestCode" });
    const old = (await send()).trial.invitations[0].testCode;
    rows.installers[0].phone = "501000000";
    assert.equal(
      (await open(freshLink, { action: "verify", code: old })).status,
      401,
    );
    await open(freshLink, { action: "requestCode" });
    const current = (await send()).trial.invitations[0].testCode;
    for (let i = 0; i < 5; i++) {
      const wrong = current === "000000" ? "111111" : "000000";
      assert.equal(
        (await open(freshLink, { action: "verify", code: wrong })).status,
        401,
      );
    }
    assert.equal(
      (await open(freshLink, { action: "verify", code: current })).status,
      401,
    );
    assert.equal((await send()).trial.invitations[0].testCode, null);
    assert.equal(network, 0);
    assert.deepEqual([...new Set(writes)], [table]);
  } finally {
    globalThis.fetch = original;
  }
});

test("Kod wygasa po pięciu minutach, dostęp po piętnastu, link pozostaje", async () => {
  const { issue, verify, validSession } = await import(
    "../lib/scheduling/access.ts"
  );
  const { activeCode } = await import("../lib/scheduling/access.ts");
  const access = issue({ binding: "test", requests: [] }, 10000);
  const code = activeCode(access, 10001);
  assert.equal(verify(access, code, 310000), null);
  const login = verify(access, code, 10001);
  assert.equal(validSession(login.access, login.session, 10002), true);
  assert.equal(validSession(login.access, login.session, 910001), false);
});
