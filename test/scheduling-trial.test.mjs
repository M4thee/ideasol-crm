import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import test from "node:test";

// Never use a real provider or address. Exercise the server and templates in process.
Object.assign(process.env, {
  VERCEL_ENV: "production",
  SMS_TEST_MODE: "false",
  SMSAPI_TOKEN: "mock",
  SMTP_HOST: "smtp.example.invalid",
  SMTP_PORT: "587",
  SMTP_USER: "crm@example.invalid",
  SMTP_PASS: "mock",
});
const outbox = { sms: [], email: [], teams: [] };
const failing = new Set();
globalThis.mockSend = async (channel, data) => {
  outbox[channel].push(data);
  if (failing.has(channel)) throw new Error("mock failure");
  return {
    providerMessageId: "mock",
    actualRecipientPhone: data.to,
    accepted: [data.to],
    rejected: [],
    messageId: "mock",
  };
};
const mockModules = {
  nodemailer:
    'export default {createTransport:()=>({sendMail:data=>globalThis.mockSend("email",data)})}',
  "@/lib/microsoftTeams":
    'export const sendTeamsDirectNotification=data=>globalThis.mockSend("teams",data)',
  "@/lib/smsapi":
    'export {resolveSmsDelivery,normalizePolishPhoneNumber} from "' +
    new URL("../lib/smsapi.ts", import.meta.url).href +
    '"; export const sendSmsApiMessage=data=>globalThis.mockSend("sms",data)',
};
registerHooks({
  resolve(id, context, next) {
    if (Object.hasOwn(mockModules, id))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(mockModules[id]),
      };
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
  panels: [{ code: "PV_525", manufacturer: "Sun", model: "SUN-525" }],
  storages: [{ code: "ME_15", manufacturer: "Power", model: "ESS-15" }],
  inverters: [{ name: "INV-5", manufacturer: "Solar", model: "INV-5" }],
  installers: ["Alpha", "Beta", "Inactive"].map((name, i) => ({
    company_name: name,
    id: name,
    active: i !== 2,
    phone: "50000000" + i,
    email: name.toLowerCase() + "@example.invalid",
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
  auth: {
    getUser: async (id) => ({ data: { user: { id } } }),
    admin: {
      getUserById: async (id) => ({
        data: {
          user: {
            id,
            email: rows.profiles.find((p) => p.id === id)?.email,
            email_confirmed_at: "2026-01-01",
          },
        },
      }),
    },
  },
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
      then(resolve, reject) {
        return Promise.resolve(run()).then(resolve, reject);
      },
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
  invitationProgress,
  invitationTargets,
  parseAnswer,
  parseSpec,
  canSchedule,
  reimbursement,
  paymentLabel,
} = await import("../lib/scheduling/model.ts");
const { installationJob, saleDeviceNames } = await import(
  "../lib/scheduling/prefill.ts"
);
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
const installerOrigin = "https://instalator.ideasol.pl";
const portalRequest = (body, cookie = "", origin = installerOrigin) =>
  portal.POST(
    new Request(installerOrigin + "/api/montaz", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    }),
  );
const devices = new Map();
const send = async (body, who = actor, equipment = false) => {
  const method = body ? "POST" : "GET";
  const request = new Request(
    "https://example.invalid/" + (equipment ? "?equipment=1" : ""),
    {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + who,
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const response = await staff[method](request, {
    params: Promise.resolve({ id: saleId }),
  });
  return { status: response.status, ...(await response.json()) };
};
// Simulate different browser profiles. Only tests explicitly reusing a tab send its cookie.
const open = async (link, data = {}) => {
  const response = await portalRequest(
    { action: "open", link, ...data },
    devices.get(data.session),
  );
  const body = await response.json();
  const cookie = response.headers.get("set-cookie");
  if (cookie && body.session) devices.set(body.session, cookie.split(";")[0]);
  return { status: response.status, ...body };
};
const confirm = ({ trial, crews }) => ({
  action: "send",
  id: trial.id,
  revision: trial.revision,
  targets: invitationTargets(trial, crews, Date.now()),
  confirmSend: true,
});
const deliver = async (board) => {
  const result = await send(confirm(board));
  assert.equal(result.status, 200);
  return result.trial;
};
const lastCode = (i = 0) =>
  outbox.sms
    .findLast(
      (s) =>
        s.to === "48" + rows.installers[i].phone &&
        s.message.includes("kod do zapytania"),
    )
    ?.message.match(/\b\d{6}\b/)?.[0];
const advanceCooldown = (i) => {
  const a = rows[table][0].access_state[rows.installers[i].id];
  if (a) a.requests = a.requests.map((t) => t - 61000);
};
const resetData = () => {
  devices.clear();
  rows[table] = [];
  for (const list of Object.values(outbox)) list.length = 0;
  failing.clear();
};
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
      for (const action of ["create", "edit", "reset", "choose", "send"])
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
  resetData();
  const create = await deliver(await send({ ...payload, crews: ["Alpha"] }));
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
    const otp = lastCode(crew === "Alpha" ? 0 : 1);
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
    await deliver(await send());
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
  resetData();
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
    const trial = await deliver(result);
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

      assert.equal(
        preview.sms,
        "Szukamy ekipy do montażu po 04.04.2099. Lokalizacja: 90-001 Łódź. Sprawdź szczegóły i wskaż możliwy termin realizacji lub odrzuć zlecenie.\n" +
          expected,
      );
      assert.equal(
        preview.email,
        "Dzień dobry,\n\nZapraszamy do realizacji montażu w lokalizacji 90-001 Łódź.\nSzczegóły pod linkiem " +
          expected +
          ". Zaproponuj termin lub odrzuć zlecenie.\n\nPozdrawiamy,\nZespół IdeaSol.\n\nMasz pytania? Skontaktuj się bezpośrednio z Mateuszem pod nr tel. 577821805",
      );
      return preview.link.split("#")[1];
    });
    assert.notEqual(links[0], links[1]);
    assert.equal((await open(trial.id + "." + "0".repeat(64))).status, 404);
    const login = async (i) => {
      advanceCooldown(i);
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
      const code = lastCode(i);
      assert.ok(!("testCode" in board.invitations[i]));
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
      assert.equal((await open(links[i])).requested, false);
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
    assert.equal(board.revision, trial.revision + 3);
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
      (await open(links[0], { action: "view", session: alpha.session })).result,
      "selected",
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
    const fresh = await deliver(await send({ ...payload, signed: true }));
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
    const old = lastCode();
    const phone = rows.installers[0].phone;
    rows.installers[0].phone = "501000000";
    assert.equal(
      (await open(freshLink, { action: "verify", code: old })).status,
      404,
    );
    assert.equal(
      (await open(freshLink, { action: "requestCode" })).status,
      404,
    );
    rows.installers[0].phone = phone;
    advanceCooldown(0);
    await open(freshLink, { action: "requestCode" });
    const current = lastCode();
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
    assert.equal((await open(freshLink)).requested, false);
    assert.equal(network, 0);
    assert.deepEqual([...new Set(writes)], [table]);
  } finally {
    globalThis.fetch = original;
    resetData();
  }
});

test("Kod wygasa po 5 minutach, dostęp po 8 godzinach lub 7 dniach, link pozostaje", async () => {
  const { issue, verify, currentSession } = await import(
    "../lib/scheduling/access.ts"
  );
  const { access, code } = issue({ binding: "test", requests: [] }, 10000);
  assert.deepEqual(Object.keys(access.challenge).sort(), [
    "digest",
    "expires",
    "nonce",
    "remaining",
  ]);
  assert.equal(verify(access, code, 310000), null);
  const login = verify(access, code, 10001);
  const hour = 3600000;
  assert.ok(currentSession(login.access, login.session, 910001));
  assert.ok(!currentSession(login.access, login.session, 10001 + 8 * hour));
  const remembered = verify(access, code, 10001, true);
  assert.ok(
    currentSession(
      remembered.access,
      remembered.session,
      10000 + 7 * 24 * hour,
    ),
  );
  assert.ok(
    !currentSession(
      remembered.access,
      remembered.session,
      10001 + 7 * 24 * hour,
    ),
  );
});

test("Zapamiętane zaproszenie otwiera się w kolejnych kartach bez kolejnego SMS-a", async () => {
  resetData();
  const trial = await deliver(await send(payload));
  const [link, other] = trial.invitations.map(
    (c) => previewMessages(trial, c).link.split("#")[1],
  );
  const login = async (remember) => {
    advanceCooldown(0);
    assert.equal((await open(link, { action: "requestCode" })).status, 200);
    const response = await portalRequest({
      action: "verify",
      link,
      code: lastCode(),
      remember,
    });
    assert.equal(response.status, 200);
    const header = response.headers.get("set-cookie");
    assert.match(
      header,
      /^__Host-montaz-[0-9a-f]+=([0-9a-f]{64}); Path=\/; Secure; HttpOnly; SameSite=Strict/,
    );
    if (remember) assert.match(header, /Max-Age=604800/);
    else assert.doesNotMatch(header, /Max-Age|Expires/i);
    assert.ok(!header.includes(link));
    const data = await response.json();
    const cookie = header.split(";")[0];
    const raw = cookie.split("=")[1];
    assert.ok(!JSON.stringify(data).includes(raw));
    assert.ok(!JSON.stringify(rows[table]).includes(raw));
    return { cookie, session: data.session };
  };
  const first = await login(true);
  const count = outbox.sms.length;
  for (const action of ["open", "requestCode", "open"]) {
    const data = await (
      await portalRequest({ action, link }, first.cookie)
    ).json();
    assert.equal(data.view.name, "Alpha");
    assert.equal(data.session, first.session);
    assert.ok(data.remainingMs > 6 * 86400000);
  }
  assert.equal(outbox.sms.length, count);
  assert.equal(
    (
      await (
        await portalRequest({ link: other, action: "open" }, first.cookie)
      ).json()
    ).view,
    undefined,
  );
  assert.equal(
    (await (await portalRequest({ link, action: "open" })).json()).view,
    undefined,
  );
  const view = { action: "view", link, session: first.session };
  assert.equal((await portalRequest(view)).status, 401);
  assert.equal(
    (await portalRequest(view, first.cookie, "https://other.invalid")).status,
    403,
  );
  const second = await login(false);
  assert.equal((await portalRequest(view, second.cookie)).status, 401);
  assert.equal((await portalRequest(view, first.cookie)).status, 200);
  const logout = await portalRequest(
    { ...view, action: "logout" },
    first.cookie,
  );
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await portalRequest(view, first.cookie)).status, 401);
  assert.equal(
    (await portalRequest({ ...view, session: second.session }, second.cookie))
      .status,
    200,
  );
  const third = await login(true);
  await login(true);
  await login(true);
  assert.equal(
    (await portalRequest({ ...view, session: second.session }, second.cookie))
      .status,
    401,
  );
  assert.equal(
    (await portalRequest({ ...view, session: third.session }, third.cookie))
      .status,
    200,
  );
  const updated = (await send()).trial;
  await send({
    ...payload,
    action: "edit",
    id: trial.id,
    revision: updated.revision,
    rate: "3800",
  });
  assert.equal(
    (await (await portalRequest({ link, action: "open" }, third.cookie)).json())
      .view,
    undefined,
  );
  const next = await login(true);
  assert.equal(
    (await portalRequest({ ...view, session: third.session }, next.cookie))
      .status,
    401,
  );
  assert.equal(
    (await portalRequest({ ...view, session: next.session }, next.cookie))
      .status,
    200,
  );
  resetData();
});

test("Równoczesne prośby o kod z dwóch kart powodują jedną wysyłkę", async () => {
  resetData();
  const trial = await deliver(await send(payload));
  const link = previewMessages(trial, trial.invitations[0]).link.split("#")[1];
  const count = outbox.sms.length;
  const responses = await Promise.all(
    [0, 1].map(() => open(link, { action: "requestCode" })),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429]);
  assert.equal(outbox.sms.length, count + 1);
  assert.ok((await open(link)).requested);
  resetData();
});

test("Rozliczenie zgodnie z FV pomija kwotę ze sprzedaży również przy negocjacji", () => {
  const mixed = parseSpec({
    ...payload,
    materialsSettlement: "invoice",
    panelsSettlement: "invoice",
  });
  assert.equal(mixed.equipment.materials.byInvoice, true);
  assert.equal(mixed.equipment.materials.refund, undefined);
  assert.equal(mixed.equipment.panels.byInvoice, undefined);
  assert.equal(reimbursement(mixed), 250045);
  assert.match(paymentLabel(mixed, 400000), /FV instalatora/);
  assert.doesNotMatch(paymentLabel(mixed), /łącznie/);
  const all = parseSpec({
    ...payload,
    constructionSettlement: "invoice",
    constructionRefund: "",
    materialsSettlement: "invoice",
    materialsRefund: undefined,
  });
  assert.equal(reimbursement(all), 0);
  assert.match(
    paymentLabel(all),
    /montaż \+ materiały zgodnie z FV instalatora/,
  );
  assert.throws(() => parseSpec({ ...payload, materialsSettlement: "other" }));
  assert.throws(() =>
    parseSpec({
      ...payload,
      materialsSettlement: "fixed",
      materialsRefund: "",
    }),
  );
});

test("Zapisanie zapytania to jeszcze nie oczekiwanie na odpowiedź ekipy", async () => {
  resetData();
  const draft = await send({ ...payload, crews: ["Alpha"] });
  const recipient = draft.crews.find((c) => c.id === "Alpha");
  const invitation = draft.trial.invitations[0];
  const now = Date.now();
  const progress = (delivery, time = now) =>
    invitationProgress({ ...invitation, delivery }, recipient, time);
  assert.deepEqual(invitationProgress(invitation, recipient, now), {
    status: "Nie wysłano zaproszenia",
    total: 2,
    sent: 0,
    started: false,
    sending: false,
  });
  assert.deepEqual(confirm(draft).targets[0].channels, ["sms", "email"]);
  assert.deepEqual(outbox, { sms: [], email: [], teams: [] });
  const sms = { state: "sending", at: new Date(now).toISOString() };
  assert.equal(progress({ sms }).status, "Trwa wysyłka");
  assert.equal(
    progress({ sms }, now + 180001).status,
    "Brak potwierdzenia wysyłki",
  );
  assert.equal(
    progress({ sms: { ...sms, state: "unknown" } }).status,
    "Brak potwierdzenia wysyłki",
  );
  const sent = { ...sms, state: "sent" };
  assert.equal(progress({ sms: sent }).status, "Wysłano częściowo");
  const delivered = await deliver(draft);
  assert.equal(
    invitationProgress(delivered.invitations[0], recipient, now).status,
    "Brak odpowiedzi",
  );
  const edited = await send({
    ...payload,
    action: "edit",
    crews: ["Alpha"],
    city: "Radom",
    id: delivered.id,
    revision: delivered.revision,
  });
  assert.equal(
    invitationProgress(edited.trial.invitations[0], recipient, now).status,
    "Nie wysłano zmian",
  );
  assert.equal(outbox.sms.length, 1);
  assert.equal(outbox.email.length, 1);
  resetData();
});

test("Zapis, edycja i podgląd są ciche, potwierdzenie wiąże odbiorców i nie dubluje zaproszeń", async () => {
  resetData();
  const draft = await send(payload);
  const link = previewMessages(
    draft.trial,
    draft.trial.invitations[0],
  ).link.split("#")[1];
  assert.equal((await open(link, { action: "requestCode" })).status, 404);
  const edited = await send({
    ...payload,
    action: "edit",
    id: draft.trial.id,
    revision: draft.trial.revision,
    materialsSettlement: "invoice",
  });
  assert.equal(edited.status, 200);
  const request = confirm(edited);
  assert.equal((await send({ ...request, confirmSend: false })).status, 409);
  assert.equal((await send({ ...request, targets: [] })).status, 409);
  assert.equal((await send(request, "second")).status, 409);
  const saved = rows.installers[0].email;
  rows.installers[0].email = "changed@example.invalid";
  assert.equal((await send(request)).status, 409);
  rows.installers[0].email = saved;
  assert.deepEqual(outbox, { sms: [], email: [], teams: [] });
  const batch = await Promise.all([send(request), send(request)]);
  assert.deepEqual(batch.map((b) => b.status).sort(), [200, 409]);
  assert.equal((await send(confirm(await send()))).status, 409);
  assert.equal(outbox.sms.length, 2);
  assert.equal(outbox.email.length, 2);
  assert.equal(outbox.teams.length, 0);
  for (const [i, c] of edited.trial.invitations.entries()) {
    const expected = previewMessages(edited.trial, c);
    assert.equal(outbox.sms[i].to, "48" + rows.installers[i].phone);
    assert.equal(outbox.sms[i].message, expected.sms);
    assert.equal(outbox.email[i].to.address, rows.installers[i].email);
    assert.equal(outbox.email[i].text, expected.email);
    assert.ok(outbox.email[i].html.includes('href="' + expected.link + '"'));
    assert.match(
      outbox.email[i].text,
      /Masz pytania\? Skontaktuj się bezpośrednio z Mateuszem pod nr tel\. 577821805$/,
    );
  }
  assert.equal((await open(link)).requested, false);
  assert.equal(outbox.sms.length, 2);
  resetData();
});

test("Błąd e-maila nie powtarza SMS-a, brak adresu nie wysyła poczty, błędny kod nie trafia do CRM", async () => {
  resetData();
  const saved = rows.installers[1].email;
  try {
    rows.installers[1].email = "wrong@example.invalid,other@example.invalid";
    failing.add("email");
    const trial = await deliver(await send(payload));
    assert.equal(trial.invitations[0].delivery.email.state, "unknown");
    assert.equal(trial.invitations[1].delivery.email, undefined);
    const [both, smsOnly] = trial.invitations;
    assert.equal(
      invitationProgress(both, both, Date.now()).status,
      "Wysłano częściowo",
    );
    assert.equal(
      invitationProgress(smsOnly, smsOnly, Date.now()).status,
      "Brak odpowiedzi",
    );
    assert.equal(outbox.email.length, 1);
    failing.clear();
    await deliver(await send());
    assert.equal(outbox.sms.length, 2);
    assert.equal(outbox.email.length, 2);
    assert.equal(outbox.email[0].to.address, outbox.email[1].to.address);
    failing.add("sms");
    const link = previewMessages(trial, trial.invitations[0]).link.split(
      "#",
    )[1];
    assert.equal((await open(link, { action: "requestCode" })).status, 503);
    assert.equal((await open(link)).requested, false);
    assert.equal(
      (await open(link, { action: "verify", code: lastCode() })).status,
      401,
    );
    assert.equal((await open(link, { action: "requestCode" })).status, 429);
  } finally {
    rows.installers[1].email = saved;
    resetData();
  }
});

test("Prywatne pytanie pozostawia decyzję otwartą i jest idempotentne także po awarii Teams", async () => {
  resetData();
  const trial = await deliver(
    await send({ ...payload, materialsSettlement: "invoice" }),
  );
  const links = trial.invitations.map(
    (c) => previewMessages(trial, c).link.split("#")[1],
  );
  const login = async (i) => {
    await open(links[i], { action: "requestCode" });
    return (await open(links[i], { action: "verify", code: lastCode(i) }))
      .session;
  };
  const session = await login(0);
  const second = await login(1);
  const comment = {
    action: "comment",
    messageId: randomUUID(),
    text: " Czy <teren> jest dostępny? ",
    session,
  };
  assert.equal((await open(links[1], comment)).status, 401);
  assert.equal((await open(links[0], { ...comment, text: "  " })).status, 400);
  assert.equal(
    (await open(links[0], { ...comment, text: "X".repeat(1001) })).status,
    400,
  );
  const results = await Promise.all([
    open(links[0], comment),
    open(links[0], comment),
  ]);
  assert.ok(
    results.every(
      (r) => r.status === 200 && r.answer === null && r.messages.length === 1,
    ),
  );
  assert.equal(results[0].messages[0].text, comment.text.trim());
  assert.equal(results[0].messages[0].notice, undefined);
  assert.doesNotMatch(JSON.stringify(results), /emailNotice|realizacja@|Teams/);
  assert.equal(outbox.email.length, 3);
  const mail = outbox.email[2];
  assert.equal(mail.to.address, "realizacja@ideasol.pl");
  assert.match(mail.subject, /wiadomość od ekipy/);
  assert.match(mail.text, /Alpha/);
  assert.ok(mail.text.includes(comment.text.trim()));
  assert.match(mail.html, /&lt;teren&gt;/);
  assert.doesNotMatch(mail.html, /<teren>/);
  assert.equal(
    (await send()).trial.invitations[0].messages[0].emailNotice,
    "sent",
  );
  assert.deepEqual(
    (await open(links[1], { action: "view", session: second })).messages,
    [],
  );
  assert.equal(outbox.teams.length, 1);
  assert.equal(outbox.teams[0].userEmail, "mateusz.rapczewski@ideasol.pl");
  assert.match(outbox.teams[0].message, /&lt;teren&gt;/);
  assert.equal((await send()).trial.invitations[0].messages[0].notice, "sent");
  const fail = { ...comment, text: "Drugie pytanie", messageId: randomUUID() };
  failing.add("teams");
  assert.equal((await open(links[0], fail)).status, 200);
  assert.equal((await open(links[0], fail)).messages.length, 2);
  const draft = await send();
  assert.equal(draft.trial.invitations[0].messages[1].notice, "failed");
  assert.equal(draft.trial.invitations[0].messages[1].emailNotice, "sent");
  assert.equal(outbox.email.length, 4);
  assert.ok(outbox.email[3].text.includes(fail.text));
  assert.equal(draft.trial.invitations[0].answer, null);
  assert.equal(outbox.teams.length, 2);
  failing.clear();
  const reply = {
    action: "reply",
    session,
    interested: true,
    dates: [payload.earliest],
    rate: null,
  };
  assert.equal((await open(links[0], reply)).status, 200);
  assert.equal((await open(links[0], reply)).status, 409);
  assert.equal(outbox.teams.length, 3);
  assert.match(outbox.teams[2].message, /FV instalatora/);
  assert.equal(
    (await open(links[1], { ...reply, interested: false, session: second }))
      .status,
    200,
  );
  assert.equal(outbox.teams.length, 3);
  const latest = (await send()).trial;
  assert.equal(latest.invitations[0].answerNotice, "sent");
  assert.equal(latest.invitations[0].answerEmailNotice, "sent");
  assert.equal(outbox.email.length, 5);
  const interest = outbox.email[4];
  assert.equal(interest.to.address, "realizacja@ideasol.pl");
  assert.match(interest.subject, /zgłosiła się/);
  assert.match(interest.text, /FV instalatora/);
  assert.ok(interest.text.includes("https://crm.ideasol.pl/sales/" + saleId));
  assert.ok(links.every((link) => !interest.text.includes(link)));
  assert.equal(latest.invitations[0].messages.length, 2);
  assert.equal(
    (
      await send({
        action: "choose",
        id: trial.id,
        revision: latest.revision,
        crew: "Alpha",
        date: payload.earliest,
      })
    ).status,
    200,
  );
  assert.equal(
    (await open(links[0], { ...comment, messageId: randomUUID() })).status,
    409,
  );
  assert.equal(outbox.teams.length, 3);
  resetData();
});

test("Linki w Teams i mailu prowadzą do konkretnego pytania. Tylko właściwa ekipa dostaje odpowiedź i powiadomienie", async () => {
  resetData();
  const trial = await deliver(await send(payload));
  const links = trial.invitations.map((c) => previewMessages(trial, c).link);
  const urls = links.map((link) => link.split("#")[1]);
  const sessions = [];
  for (const url of urls) {
    const i = sessions.length;
    await open(url, { action: "requestCode" });
    sessions.push(
      (await open(url, { action: "verify", code: lastCode(i) })).session,
    );
  }
  const view = (i) => open(urls[i], { action: "view", session: sessions[i] });
  const messageId = randomUUID();
  for (const i of [0, 1]) {
    const comment = {
      action: "comment",
      messageId,
      text: "Pytanie " + i,
      session: sessions[i],
    };
    assert.equal((await open(urls[i], comment)).status, 200);
    const teams = outbox.teams[i];
    assert.equal(teams.userEmail, "mateusz.rapczewski@ideasol.pl");
    const link =
      "https://crm.ideasol.pl/sales/" +
      saleId +
      "/montaz/" +
      trial.id +
      "/" +
      trial.invitations[i].id +
      "/" +
      messageId;
    assert.ok(teams.message.includes('href="' + link + '"'));
    assert.ok(!teams.message.includes(urls[i]));
    const mail = outbox.email[2 + i];
    assert.equal(mail.to.address, "realizacja@ideasol.pl");
    assert.ok(mail.html.includes('href="' + link + '"'));
    assert.ok(mail.text.includes(link));
    assert.ok(mail.text.includes(comment.text));
    assert.ok(!mail.text.includes("Pytanie " + (1 - i)));
    assert.ok(urls.every((key) => !JSON.stringify(mail).includes(key)));
  }
  const ref = { action: "question", id: trial.id, crew: "Alpha", messageId };
  const staffView = await send(ref);
  assert.equal(staffView.message.text, "Pytanie 0");
  assert.doesNotMatch(
    JSON.stringify(staffView),
    /Pytanie 1|phoneKey|access_state|token|Beta/,
  );
  assert.equal((await send(ref, "seller")).status, 403);
  assert.equal((await send(ref, "second")).status, 403);
  const peer = rows.profiles.find((p) => p.id === "second");
  peer.email = "mateusz.rapczewski@ideasol.pl";
  try {
    assert.equal((await send(ref, "second")).status, 200);
    assert.equal((await send(undefined, "second")).trial, null);
    const body = {
      ...ref,
      action: "respond",
      revision: staffView.revision,
      phone: staffView.phone,
      confirmSms: true,
      text: "Wyłącznie dla Alfy",
    };
    const before = outbox.sms.length;
    assert.equal((await send({ ...body, confirmSms: false })).status, 400);
    assert.equal((await send({ ...body, crew: "Beta" })).status, 400);
    assert.equal(
      (await send({ ...body, messageId: randomUUID() })).status,
      404,
    );
    assert.equal((await send({ ...body, text: "   " })).status, 400);
    assert.equal((await send({ ...body, text: "a".repeat(1001) })).status, 400);
    assert.equal((await send({ ...body, revision: 0 })).status, 409);
    const number = rows.installers[0].phone;
    rows.installers[0].phone = "501123456";
    try {
      assert.equal((await send(body)).status, 400);
    } finally {
      rows.installers[0].phone = number;
    }
    assert.equal(outbox.sms.length, before);
    const answers = await Promise.all([
      send(body, "second"),
      send(body, "second"),
    ]);
    assert.ok(answers.some((r) => r.message?.sms.state === "sent"));
    assert.equal((await send(body)).status, 200);
    assert.equal((await send({ ...body, text: "Inne" })).status, 409);
    assert.equal(outbox.sms.length, before + 1);
    assert.equal(outbox.sms.at(-1).to, staffView.phone);
    assert.ok(outbox.sms.at(-1).message.includes(links[0]));
    assert.ok(!outbox.sms.at(-1).message.includes(body.text));
    const alpha = await view(0);
    assert.equal(alpha.answer, null);
    assert.equal(alpha.messages[0].response.text, body.text);
    assert.doesNotMatch(
      JSON.stringify(alpha),
      /responseBy|notice|sms|Pytanie 1/,
    );
    const beta = await view(1);
    assert.equal(beta.messages[0].response, undefined);
    assert.doesNotMatch(JSON.stringify(beta), /Pytanie 0|Alfy/);
    const refB = { ...ref, crew: "Beta" };
    const staffB = await send(refB);
    failing.add("sms");
    const responseB = {
      ...body,
      crew: "Beta",
      revision: staffB.revision,
      phone: staffB.phone,
      text: "Tylko dla Bety",
    };
    assert.equal((await send(responseB)).message.sms.state, "unknown");
    failing.clear();
    assert.equal((await send(responseB)).message.sms.state, "unknown");
    assert.equal(outbox.sms.length, before + 2);
    assert.equal((await view(1)).messages[0].response.text, responseB.text);
    assert.equal(
      (
        await open(urls[0], {
          action: "reply",
          session: sessions[0],
          interested: true,
          dates: [payload.earliest],
          rate: null,
        })
      ).status,
      200,
    );
    const latest = (await send()).trial;
    assert.equal(
      (
        await send({
          action: "choose",
          id: trial.id,
          revision: latest.revision,
          crew: "Alpha",
          date: payload.earliest,
        })
      ).status,
      200,
    );
    assert.equal((await view(0)).result, "selected");
    assert.equal((await view(1)).result, "notSelected");
    assert.equal((await view(0)).messages[0].response.text, body.text);
    assert.equal((await view(1)).messages[0].response.text, responseB.text);
    assert.doesNotMatch(
      JSON.stringify(await view(1)),
      /Pytanie 0|Alfy|Alpha|responseBy|sms|notice/,
    );
    assert.doesNotMatch(
      JSON.stringify(await view(0)),
      /Pytanie 1|Bety|Beta|responseBy|sms|notice/,
    );
    assert.equal((await send(body)).status, 400);
    assert.equal(outbox.sms.length, before + 2);
  } finally {
    delete peer.email;
    resetData();
  }
});

test("Awaria poczty nie blokuje Teams ani zapisu. Brak ręcznego ponowienia i danych wewnętrznych u ekipy", async () => {
  resetData();
  const trial = await deliver(await send(payload));
  const crew = trial.invitations[0];
  const link = previewMessages(trial, crew).link.split("#")[1];
  await open(link, { action: "requestCode" });
  const { session } = await open(link, { action: "verify", code: lastCode() });
  const sms = outbox.sms.length;
  const comment = {
    action: "comment",
    messageId: randomUUID(),
    session,
    text: "Czy jest dostęp do dachu?",
    email: "wrong@example.invalid",
  };
  failing.add("email");
  try {
    assert.equal((await open(link, comment)).status, 200);
    assert.equal((await open(link, comment)).messages.length, 1);
    const reply = await open(link, {
      action: "reply",
      session,
      interested: true,
      dates: [payload.earliest],
      rate: null,
    });
    assert.equal(reply.status, 200);
    assert.doesNotMatch(
      JSON.stringify(reply),
      /notice|teams|realizacja@|failed/i,
    );
    const latest = (await send()).trial;
    const c = latest.invitations[0];
    assert.equal(c.messages[0].emailNotice, "failed");
    assert.equal(c.messages[0].notice, "sent");
    assert.equal(c.answerEmailNotice, "failed");
    assert.equal(c.answerNotice, "sent");
    assert.equal(outbox.teams.length, 2);
    assert.equal(outbox.email.length, 4);
    assert.ok(
      outbox.email
        .slice(2)
        .every((m) => m.to.address === "realizacja@ideasol.pl"),
    );
    failing.add("teams");
    const next = {
      ...comment,
      messageId: randomUUID(),
      text: "Drugie pytanie",
    };
    assert.equal((await open(link, next)).status, 200);
    const after = (await send()).trial;
    const saved = after.invitations[0].messages[1];
    assert.equal(saved.notice, "failed");
    assert.equal(saved.emailNotice, "failed");
    failing.clear();
    assert.equal((await open(link, next)).messages.length, 2);
    const stale = await send({
      action: "retryTeams",
      id: trial.id,
      revision: after.revision,
      crew: crew.id,
      messageId: next.messageId,
      confirmTeams: true,
    });
    assert.equal(stale.status, 404);
    assert.equal(outbox.teams.length, 3);
    assert.equal(outbox.email.length, 5);
    assert.equal(outbox.sms.length, sms);
  } finally {
    resetData();
  }
});

test("Powrót po zalogowaniu dopuszcza tylko wewnętrzny adres pytania o montaż", async () => {
  const { isQuestionPath } = await import("../lib/scheduling/questionLink.ts");
  const path =
    "/sales/" +
    saleId +
    "/montaz/" +
    [randomUUID(), randomUUID(), randomUUID()].join("/");
  assert.ok(isQuestionPath(path));
  for (const wrong of [
    null,
    "",
    "https://example.invalid" + path,
    "//example.invalid" + path,
    path + "/..",
    path + "?x=1",
    path.slice(0, -1),
  ])
    assert.equal(isQuestionPath(wrong), false);
});

test("Kody ze sprzedaży rozwijają się do marek i modeli bez cen ani danych klienta", async () => {
  resetData();
  const sale = rows.sales[0];
  sale.offer_snapshot = {
    offer_type: "pv_storage",
    panel_count: 12,
    panel_model: "PV_525",
    energy_storage: "ME_15",
    inverter: "auto",
    offer_data: { result: { inverter: "INV-5", panelCostNet: 123 } },
  };
  sale.customer_data = { address: "SECRET", installation_count: 2 };
  try {
    assert.equal((await send(undefined, "seller", true)).status, 403);
    const draft = await send(undefined, actor, true);
    assert.deepEqual(draft.models, {
      panels: "12 szt. · SUN-525",
      inverter: "2 szt. · Solar INV-5",
      energy_storage: "2 szt. · Power ESS-15",
    });
    assert.doesNotMatch(JSON.stringify(draft.models), /SECRET|123/);
    const original = structuredClone(sale);
    const saved = await send({
      ...payload,
      ...draft.models,
      inverter: "Inna marka 5500",
      construction: undefined,
      materials: "SECRET",
    });
    const equipment = saved.trial.spec.equipment;
    assert.equal(equipment.inverter.detail, "Inna marka 5500");
    assert.equal(equipment.construction.detail, "Konstrukcja montażowa");
    assert.equal(
      equipment.materials.detail,
      "Pozostałe materiały montażowe (np. kable, zabezpieczenia itp.)",
    );
    assert.deepEqual(sale, original);
  } finally {
    delete sale.offer_snapshot;
    delete sale.customer_data;
    resetData();
  }
});

test("Sprzęt niestandardowy, marka spoza katalogu i brak dopasowania", () => {
  const models = saleDeviceNames(
    {
      offer_snapshot: {
        offer_type: "pv_storage",
        panel_model: "CUSTOM_PANEL",
        offer_data: {
          customEquipment: { panel: { displayName: "Panel na zamówienie" } },
          result: {
            energyStorage: { brand: "Marka", model: "ES 10" },
            inverterModel: "MX-2",
            inverterBrand: "Przykład",
          },
        },
      },
    },
    { inverter: [{ manufacturer: "Inny", model: "MX-20" }] },
  );
  assert.deepEqual(models, {
    panels: "Panel na zamówienie",
    energy_storage: "Marka ES 10",
    inverter: "Przykład MX-2",
  });
});
