import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { normalizePolishPhoneNumber } from "@/lib/smsapi";
import {
  accessFor,
  hasCode,
  phoneBinding,
  issue,
  retryIn,
  currentSession,
  legacySession,
  readSession,
  sessionCookie,
  sessionRef,
  verify,
  type ProtectedTrial,
} from "./access";
import {
  checkDelivery,
  contact,
  sendInstallerMail,
  sendInstallerSms,
  notifyMateusz,
  notifyRealization,
} from "./notifications";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { saleDeviceNames } from "./prefill";
import {
  requireSaleAccountingRequest,
  canAccessSaleForAccounting,
} from "@/lib/auth/requireSaleAccountingRequest";
import {
  canSchedule,
  afterScheduling,
  choose,
  parseAnswer,
  parseSpec,
  selectCrews,
  invitationTargets,
  inFlight,
  previewMessages,
  questionPath,
  today,
  TrialError,
  type Crew,
  type Recipient,
  type Delivery,
  type Notice,
  type QuestionView,
  type Invitation,
  type Trial,
  type PortalView,
} from "./model";

const table = "installation_scheduling_trials";
const columns =
  "id,revision,spec,invitations,choice,access_state,access_revision";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Payload = Record<string, unknown>;
class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
class ConfirmEdit extends Failure {}
const conflict = () =>
  new Failure(
    409,
    "Zgłoszenia się zmieniły. Odśwież listę i sprawdź ponownie.",
  );
const unavailable = () =>
  new Failure(404, "Zapytanie jest zamknięte lub link jest nieaktualny.");
const denied = () =>
  new Failure(403, "Nie masz dostępu do umawiania tego montażu.");

export async function handle(
  request: Request,
  action: (body: Payload, headers: Headers) => Promise<unknown>,
) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
  });
  try {
    let body: Payload = {};
    if (request.method !== "GET") {
      if (
        !request.headers.get("content-type")?.startsWith("application/json") ||
        Number(request.headers.get("content-length")) > 16384
      )
        throw new Failure(400, "Nieprawidłowe żądanie.");
      const value = await request.json().catch(() => null);
      if (!value || Array.isArray(value) || typeof value !== "object")
        throw new Failure(400, "Nieprawidłowe dane.");
      body = value;
    }
    return Response.json(await action(body, headers), { headers });
  } catch (e) {
    if (e instanceof Failure || e instanceof TrialError)
      return Response.json(
        {
          error: e.message,
          ...(e instanceof ConfirmEdit ? { confirmEdit: true } : {}),
        },
        { status: e instanceof Failure ? e.status : 400, headers },
      );
    return Response.json(
      { error: "Nie udało się obsłużyć zapytania. Spróbuj ponownie." },
      { status: 500, headers },
    );
  }
}

async function ensureAccess(
  saleId: string,
  user: NonNullable<Awaited<ReturnType<typeof requireSaleAccountingRequest>>>,
) {
  if (!uuid.test(saleId)) throw denied();
  const [sale, profile] = await Promise.all([
    db
      .from("sales")
      .select("seller_id,is_incognito,status")
      .eq("id", saleId)
      .maybeSingle(),
    db.from("profiles").select("is_active").eq("id", user.id).maybeSingle(),
  ]);
  if (
    !profile.data?.is_active ||
    !sale.data ||
    (!canSchedule(sale.data.status) && !afterScheduling(sale.data.status)) ||
    !(await canAccessSaleForAccounting({
      userId: user.id,
      role: user.role,
      sellerId: sale.data.seller_id,
      isIncognito: sale.data.is_incognito,
      canAccessIncognito: user.canAccessIncognito,
    }))
  )
    throw denied();
  return sale.data.status;
}

async function activeCrews() {
  const { data, error } = await db
    .from("installers")
    .select("id,company_name,phone,email")
    .eq("active", true)
    .order("company_name");
  if (error) throw error;
  const crews: Recipient[] = data.map((c) => {
    const phone = normalizePolishPhoneNumber(c.phone || "");
    const address = c.email?.trim() || "";
    const email = /^[^\s,;<>@"()]+@[^\s,;<>@"()]+\.[^\s,;<>@"()]+$/.test(
      address,
    )
      ? address
      : "";
    return {
      id: c.id,
      name: c.company_name,
      hasPhone: !!phone,
      hasEmail: !!email,
      phone,
      email,
    };
  });
  return crews;
}

async function loadSaleModels(saleId: string) {
  const [sale, panels, storage, inverter] = await Promise.all([
    db
      .from("sales")
      .select("offer_snapshot,sold_items,customer_data")
      .eq("id", saleId)
      .maybeSingle(),
    db.from("panels").select("code,name,display_name,manufacturer,model"),
    db.from("storages").select("code,name,display_name,manufacturer,model"),
    db.from("inverters").select("name,display_name,manufacturer,model"),
  ]);
  if (!sale.data) return {};
  return saleDeviceNames(sale.data, {
    panels: panels.data ?? [],
    energy_storage: storage.data ?? [],
    inverter: inverter.data ?? [],
  });
}

function crewInfo({ id, name, hasPhone, hasEmail }: Crew) {
  return { id, name, hasPhone, hasEmail };
}

function dashboard(trial: ProtectedTrial | null, crews: Recipient[]) {
  if (!trial) return { trial: null, crews };
  const { id, revision, spec, choice } = trial;
  const invitations = trial.invitations.map((c) => {
    const copy = { ...c, activated: Boolean(c.phoneKey) };
    delete copy.phoneKey;
    return copy;
  });
  return { trial: { id, revision, spec, choice, invitations }, crews };
}

// Business decisions and SMS logins have independent compare-and-swap revisions.
async function update(
  trial: ProtectedTrial,
  patch: Pick<Trial, "choice"> | Pick<Trial, "invitations">,
) {
  const query = db
    .from(table)
    .update({ ...patch, revision: trial.revision + 1 })
    .eq("id", trial.id)
    .eq("revision", trial.revision)
    .is("choice", null);
  if ("invitations" in patch)
    query.eq("access_revision", trial.access_revision);
  const { data, error } = await query.select(columns).maybeSingle();
  if (error) throw error;
  return data as ProtectedTrial | null;
}

// Merge only delivery receipts. A newer decision or another crew's message must survive.
async function recordReceipts(
  trial: ProtectedTrial,
  merge: (crew: Invitation) => Invitation,
) {
  let current = trial;
  for (let i = 0; i < 6; i++) {
    const { data, error } = await db
      .from(table)
      .update({
        invitations: current.invitations.map(merge),
        revision: current.revision + 1,
      })
      .eq("id", trial.id)
      .eq("revision", current.revision)
      .select(columns)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as ProtectedTrial;
    const latest = await db
      .from(table)
      .select(columns)
      .eq("id", trial.id)
      .maybeSingle();
    if (latest.error || !latest.data) throw conflict();
    current = latest.data as ProtectedTrial;
  }
  throw conflict();
}

async function dispatch(
  trial: ProtectedTrial,
  crews: Recipient[],
  confirmation: unknown,
) {
  if (trial.spec.earliest < today())
    throw new TrialError("Przed wysyłką zaktualizuj najwcześniejszy termin.");
  const now = Date.now();
  const targets = invitationTargets(trial, crews, now);
  if (!targets.length || !isDeepStrictEqual(confirmation, targets))
    throw new Failure(
      409,
      "Lista odbiorców lub ich dane się zmieniły. Odśwież zapytanie i sprawdź je ponownie.",
    );
  const pending: Delivery = {
    state: "sending",
    at: new Date(now).toISOString(),
  };
  const bindings = new Map<string, string>();
  const invitations = trial.invitations.map((c) => {
    const recipient = targets.find((r) => r.id === c.id);
    if (!recipient) return c;
    checkDelivery(recipient.phone, recipient.channels);
    const binding = phoneBinding(trial.id, c.id, recipient.phone);
    bindings.set(c.id, binding);
    if (c.phoneKey && c.phoneKey !== binding)
      throw new TrialError(
        "Zmieniono numer ekipy " +
          c.name +
          ". Usuń ją z zapytania i dodaj ponownie, aby utworzyć nowy link.",
      );
    const delivery = { ...c.delivery };
    for (const channel of recipient.channels) delivery[channel] = pending;
    return { ...c, delivery };
  });
  // Claim the exact reviewed revision before contacting any provider.
  const claimed = await update(trial, { invitations });
  if (!claimed) throw conflict();
  const receipts = new Map<
    string,
    Partial<Record<"sms" | "email", Delivery>>
  >();
  const queue = targets.slice();
  async function worker() {
    while (queue.length && Date.now() - now < 80_000) {
      const target = queue.shift()!;
      const crew = claimed!.invitations.find((c) => c.id === target.id)!;
      const preview = previewMessages(trial, crew);
      const delivery = { ...crew.delivery };
      await Promise.all(
        target.channels.map(async (channel) => {
          let state: Delivery["state"] = "sent";
          try {
            if (channel === "sms")
              await sendInstallerSms(target.phone, preview.sms);
            else
              await sendInstallerMail(
                target.email,
                trial.spec.city,
                preview.email,
                preview.link,
              );
          } catch {
            state = "unknown";
          }
          delivery[channel] = { state, at: new Date().toISOString() };
        }),
      );
      receipts.set(crew.id, delivery);
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
  const saved = await recordReceipts(claimed, (c) => {
    const target = targets.find((r) => r.id === c.id);
    if (
      !target ||
      !target.channels.every((k) => c.delivery?.[k]?.at === pending.at)
    )
      return c;
    const delivery =
      receipts.get(c.id) ??
      trial.invitations.find((old) => old.id === c.id)?.delivery;
    const active = Object.values(delivery ?? {}).some(
      (d) => d.state === "sent",
    );
    return {
      ...c,
      delivery,
      phoneKey: active ? bindings.get(c.id) : c.phoneKey,
    };
  });
  return dashboard(saved, crews);
}

async function sendNotice(
  trial: ProtectedTrial,
  crew: Invitation,
  saleId: string,
  message: string,
  messageId?: string,
) {
  const path = messageId && questionPath(saleId, trial.id, crew.id, messageId);
  const [teams, email] = await Promise.allSettled([
    notifyMateusz(message, path),
    notifyRealization(message, saleId, path),
  ]);
  function status(channel: string, result: PromiseSettledResult<void>): Notice {
    if (result.status === "fulfilled") return "sent";
    // Never log addresses, credentials or message contents from provider errors.
    const reason = result.reason;
    const code =
      reason instanceof Error ? reason.message.match(/AADSTS\d+/)?.[0] : null;
    console.error(
      channel,
      messageId ? "comment" : "interest",
      code ?? "unconfirmed",
    );
    return "failed";
  }
  const notice = status("[installer-teams]", teams);
  const emailNotice = status("[installer-email]", email);
  try {
    await recordReceipts(trial, (c) => {
      if (c.token !== crew.token) return c;
      if (messageId)
        return {
          ...c,
          messages: c.messages?.map((m) =>
            m.id === messageId ? { ...m, notice, emailNotice } : m,
          ),
        };
      return c.answer?.at === crew.answer?.at
        ? { ...c, answerNotice: notice, answerEmailNotice: emailNotice }
        : c;
    });
  } catch {
    // The reply is durable. Do not retry after an ambiguous result.
    console.error("[installer-notifications] receipt-not-saved");
  }
}

// An internal link identifies one question. It grants no access to the organizer's dashboard.
async function manageQuestion(
  saleId: string,
  userId: string,
  status: string,
  body: Payload,
): Promise<QuestionView> {
  if (
    typeof body.id !== "string" ||
    !uuid.test(body.id) ||
    typeof body.crew !== "string" ||
    typeof body.messageId !== "string" ||
    !uuid.test(body.messageId)
  )
    throw unavailable();
  const { data, error } = await db
    .from(table)
    .select(`${columns},organizer_id` as const)
    .eq("sale_id", saleId)
    .eq("id", body.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw unavailable();
  if (data.organizer_id !== userId) {
    const identity = await db.auth.admin.getUserById(userId);
    const account = identity.data.user;
    if (
      identity.error ||
      !account?.email_confirmed_at ||
      account.email?.trim().toLowerCase() !== contact
    )
      throw denied();
  }
  const trial = data as ProtectedTrial;
  const crew = trial.invitations.find((c) => c.id === body.crew);
  const message = crew?.messages?.find((m) => m.id === body.messageId);
  if (!crew || !message) throw unavailable();
  const active = await db
    .from("installers")
    .select("phone")
    .eq("id", crew.id)
    .eq("active", true)
    .maybeSingle();
  if (active.error) throw active.error;
  const number = normalizePolishPhoneNumber(active.data?.phone ?? "");
  const phone =
    number &&
    !trial.choice &&
    canSchedule(status) &&
    phoneBinding(trial.id, crew.id, number) === crew.phoneKey
      ? number
      : null;
  const result = {
    spec: trial.spec,
    name: crew.name,
    message,
    revision: trial.revision,
    phone,
  };
  if (body.action === "question") return result;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 1000)
    throw new TrialError("Wpisz odpowiedź do 1000 znaków.");
  if (!phone || body.confirmSms !== true || body.phone !== phone)
    throw new TrialError(
      "Sprawdź numer telefonu, dostęp ekipy i potwierdź powiadomienie SMS.",
    );
  if (message.response) {
    if (message.response.text === text) return result;
    throw new Failure(
      409,
      "Na to pytanie już udzielono odpowiedzi. Odśwież zlecenie.",
    );
  }
  if (trial.revision !== body.revision) throw conflict();
  checkDelivery(phone, ["sms"]);
  const at = new Date().toISOString();
  const answered = {
    ...message,
    response: { text, at },
    responseBy: userId,
    sms: { state: "sending" as const, at },
  };
  // Persist the answer once before sending. A double click or lost HTTP response
  // must never trigger another notification for the same question.
  const saved = await update(trial, {
    invitations: trial.invitations.map((c) =>
      c.id !== crew.id
        ? c
        : {
            ...c,
            messages: c.messages?.map((m) =>
              m.id === message.id ? answered : m,
            ),
          },
    ),
  });
  if (!saved) throw conflict();
  let state: Delivery["state"] = "sent";
  try {
    await sendInstallerSms(
      phone,
      `IdeaSol: Odpowiedzielismy na Wasze pytanie o montaz. Przeczytajcie odpowiedz w zleceniu: ${previewMessages(saved, crew).link}`,
    );
  } catch {
    state = "unknown";
  }
  const sms = { state, at: new Date().toISOString() };
  const final = await recordReceipts(saved, (c) =>
    c.token !== crew.token
      ? c
      : {
          ...c,
          messages: c.messages?.map((m) =>
            m.id === message.id && m.response?.at === at ? { ...m, sms } : m,
          ),
        },
  );
  return { ...result, message: { ...answered, sms }, revision: final.revision };
}

export async function manageTrial(
  request: Request,
  saleId: string,
  body: Payload,
) {
  const user = await requireSaleAccountingRequest(request, {
    requireRealization: true,
  });
  if (!user) throw denied();
  const status = await ensureAccess(saleId, user);
  if (body.action === "question" || body.action === "respond") {
    return manageQuestion(saleId, user.id, status, body);
  }
  const scope = { sale_id: saleId, organizer_id: user.id };
  const [result, crews] = await Promise.all([
    db.from(table).select(columns).match(scope).maybeSingle(),
    activeCrews(),
  ]);
  if (result.error) throw result.error;
  const trial = result.data as ProtectedTrial | null;
  if (request.method === "GET") {
    const board = dashboard(trial, crews);
    if (new URL(request.url).searchParams.get("equipment") === "1") {
      return { ...board, models: await loadSaleModels(saleId) };
    }
    return board;
  }
  if (!canSchedule(status)) throw unavailable();
  if (body.action === "create") {
    if (trial) throw conflict();
    if (status === "Oczekuje na sprawdzenie dokumentów" && body.signed !== true)
      throw new TrialError("Potwierdź podpisanie umowy.");
    const spec = parseSpec(body);
    const invitations = selectCrews(body.crews, crews).map((c) => ({
      ...crewInfo(c),
      token: randomBytes(32).toString("hex"),
      answer: null,
    }));
    const { data, error } = await db
      .from(table)
      .insert({ ...scope, spec, invitations })
      .select(columns)
      .single();
    if (error?.code === "23505") throw conflict();
    if (error) throw error;
    return dashboard(data as ProtectedTrial, crews);
  }
  if (!trial || trial.id !== body.id || trial.revision !== body.revision)
    throw conflict();
  if (
    trial.invitations.some(
      (c) =>
        Object.values(c.delivery ?? {}).some((d) => inFlight(d, Date.now())) ||
        c.messages?.some((m) => inFlight(m.sms, Date.now())),
    )
  )
    throw new Failure(
      409,
      "Trwa wysyłka wiadomości. Poczekaj na jej zakończenie.",
    );
  if (body.action === "send") {
    if (trial.choice || body.confirmSend !== true) throw conflict();
    return dispatch(trial, crews, body.targets);
  }
  if (body.action === "edit") {
    if (trial.choice) throw conflict();
    const spec = parseSpec(body);
    const selected = selectCrews(body.crews, crews);
    const changed = !isDeepStrictEqual(spec, trial.spec);
    const retained = new Set(selected.map((c) => c.id));
    const discarded = trial.invitations.filter(
      (c) =>
        (c.answer && changed) ||
        ((c.answer || c.messages?.length) && !retained.has(c.id)),
    );
    if (discarded.length && body.confirmEdit !== true) {
      throw new ConfirmEdit(
        409,
        changed
          ? "Po zmianie warunków wyczyścimy decyzje ekip. Zachowamy wiadomości pozostawionych ekip. Usunięte ekipy stracą dostęp i historię."
          : "Usuwasz ekipy, które już odpowiedziały lub napisały wiadomość. Ich odpowiedzi i wiadomości zostaną usunięte, a linki przestaną działać.",
      );
    }
    const invitations = selected.map((c) => {
      const old = trial.invitations.find((entry) => entry.id === c.id);
      return {
        ...old,
        ...crewInfo(c),
        token: old?.token ?? randomBytes(32).toString("hex"),
        answer: changed ? null : (old?.answer ?? null),
        ...(changed
          ? {
              delivery: undefined,
              answerNotice: undefined,
              answerEmailNotice: undefined,
            }
          : {}),
      };
    });
    // Keep throttles. A session that saw a different rate must not submit an old offer.
    const access_state = Object.fromEntries(
      Object.entries(trial.access_state)
        .filter(([id]) => retained.has(id))
        .map(([id, access]) => [
          id,
          changed
            ? { binding: access.binding, requests: access.requests }
            : access,
        ]),
    );
    const { data, error } = await db
      .from(table)
      .update({
        spec,
        invitations,
        access_state,
        access_revision: trial.access_revision + 1,
        revision: trial.revision + 1,
      })
      .match(scope)
      .eq("id", trial.id)
      .eq("revision", trial.revision)
      .eq("access_revision", trial.access_revision)
      .is("choice", null)
      .select(columns)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw conflict();
    return dashboard(data as ProtectedTrial, crews);
  }
  if (body.action === "reset") {
    const { data, error } = await db
      .from(table)
      .delete()
      .match(scope)
      .eq("id", trial.id)
      .eq("revision", trial.revision)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw conflict();
    return { trial: null, crews };
  }
  if (body.action !== "choose" || trial.choice) throw unavailable();
  if (!trial.invitations.find((c) => c.id === body.crew)?.phoneKey)
    throw new TrialError(
      "Nie można wybrać ekipy na podstawie odpowiedzi testowej.",
    );
  if (!crews.some((c) => c.id === body.crew))
    throw new TrialError("Ta ekipa nie jest już aktywna.");
  const saved = await update(trial, {
    choice: choose(trial, body.crew, body.date),
  });
  if (!saved) throw conflict();
  return dashboard(saved, crews);
}

function view(trial: Trial, crew: Invitation): PortalView {
  const { choice, spec } = trial;
  const messages = (crew.messages ?? []).map(({ id, text, at, response }) => ({
    id,
    text,
    at,
    ...(response && { response: { text: response.text, at: response.at } }),
  }));
  const history = messages.length ? { messages } : {};
  if (!choice)
    return {
      result: "open",
      spec,
      name: crew.name,
      answer: crew.answer,
      messages,
    };
  if (choice.crew !== crew.id) return { result: "notSelected", ...history };
  return {
    result: "selected",
    ...history,
    spec,
    name: crew.name,
    date: choice.date,
    rate: choice.rate,
  };
}

async function saveAccess(
  trial: ProtectedTrial,
  crewId: string,
  access: ReturnType<typeof accessFor>,
) {
  const { data, error } = await db
    .from(table)
    .update({
      access_state: { ...trial.access_state, [crewId]: access },
      access_revision: trial.access_revision + 1,
    })
    .eq("id", trial.id)
    .eq("access_revision", trial.access_revision)
    .select(columns)
    .maybeSingle();
  if (error) throw error;
  return data as ProtectedTrial | null;
}

export async function crewTrial(
  request: Request,
  body: Payload,
  headers: Headers,
) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    throw denied();
  const link = typeof body.link === "string" ? body.link : "";
  const short = /^[A-Za-z0-9_-]{16}$/.test(link);
  const parts = link.split(".");
  if (
    !short &&
    (parts.length !== 2 ||
      !uuid.test(parts[0]) ||
      !/^[0-9a-f]{64}$/.test(parts[1]))
  )
    throw unavailable();
  const key = short
    ? Buffer.from(link, "base64url")
    : Buffer.from(parts[1], "hex");
  for (let attempt = 0; attempt < 4; attempt++) {
    const query = short
      ? db
          .rpc("installation_trial_by_key", { p_key: key.toString("hex") })
          .select(columns + ",sale_id")
      : db
          .from(table)
          .select(columns + ",sale_id")
          .eq("id", parts[0]);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    const trial = data as (ProtectedTrial & { sale_id: string }) | null;
    if (!trial) throw unavailable();
    const matches = trial.invitations.filter((c) =>
      timingSafeEqual(Buffer.from(c.token, "hex").subarray(0, key.length), key),
    );
    if (matches.length !== 1) throw unavailable();
    const crew = matches[0];
    if (!crew.phoneKey) throw unavailable();
    const [active, sale] = await Promise.all([
      db
        .from("installers")
        .select("id,phone")
        .eq("id", crew.id)
        .eq("active", true)
        .maybeSingle(),
      db.from("sales").select("status").eq("id", trial.sale_id).maybeSingle(),
    ]);
    if (
      !active.data ||
      !sale.data ||
      !(
        canSchedule(sale.data.status) ||
        (trial.choice && afterScheduling(sale.data.status))
      )
    )
      throw unavailable();
    const phone = normalizePolishPhoneNumber(active.data.phone || "");
    if (!phone)
      throw new Failure(
        409,
        "Brak numeru do autoryzacji. Skontaktuj się z IdeaSol.",
      );
    const access = accessFor(trial, crew.id, phone);
    if (access.binding !== crew.phoneKey) throw unavailable();
    const cookie = readSession(request, crew.token);
    const activeSession = currentSession(access, cookie);
    if (
      activeSession &&
      (body.action === "open" ||
        body.action === "requestCode" ||
        body.action === "verify")
    ) {
      // Another tab may already have verified this invitation.
      return {
        session: sessionRef(cookie),
        remainingMs: activeSession.expires - Date.now(),
        view: view(trial, crew),
      };
    }
    const mask = phone[2] + "** *** " + phone.slice(-3);
    if (body.action === "open") {
      return {
        phone: mask,
        requested: hasCode(access),
        retryAfter: retryIn(access),
      };
    }
    if (body.action === "requestCode") {
      const wait = retryIn(access);
      if (wait)
        throw new Failure(429, "Kolejny kod możesz uzyskać za " + wait + " s.");
      const { access: next, code } = issue(access);
      const reserved = await saveAccess(trial, crew.id, next);
      if (!reserved) continue;
      try {
        await sendInstallerSms(
          phone,
          `IdeaSol: kod do zapytania o montaz: ${code}. Wazny 5 minut. Nie udostepniaj kodu innym osobom.`,
        );
      } catch {
        await saveAccess(reserved, crew.id, { ...next, challenge: undefined });
        throw new Failure(
          503,
          "Nie udało się potwierdzić wysyłki kodu SMS. Spróbuj ponownie za minutę.",
        );
      }
      return { phone: mask, requested: true, retryAfter: retryIn(next) };
    }
    if (body.action === "verify") {
      const remember = body.remember === true;
      const result = verify(access, body.code, Date.now(), remember);
      if (!result)
        throw new Failure(401, "Kod jest nieważny. Poproś o nowy kod.");
      const saved = await saveAccess(trial, crew.id, result.access);
      if (!saved) continue;
      if (!result.session)
        throw new Failure(
          401,
          hasCode(result.access)
            ? "Nieprawidłowy kod. Spróbuj ponownie."
            : "Limit prób wyczerpany. Poproś o nowy kod.",
        );
      headers.set(
        "Set-Cookie",
        sessionCookie(crew.token, result.session, remember),
      );
      return {
        session: sessionRef(result.session),
        remainingMs: result.expires - Date.now(),
        view: view(saved, saved.invitations.find((c) => c.id === crew.id)!),
      };
    }
    const legacy = legacySession(access, body.session);
    if (!legacy && (!activeSession || body.session !== sessionRef(cookie)))
      throw new Failure(401, "Zaloguj się ponownie kodem SMS.");
    if (body.action === "logout") {
      const next = legacy
        ? { ...access, session: undefined }
        : {
            ...access,
            sessions: access.sessions?.filter((s) => s !== activeSession),
          };
      if (!(await saveAccess(trial, crew.id, next))) continue;
      if (!legacy) headers.set("Set-Cookie", sessionCookie(crew.token, ""));
      return { ok: true };
    }
    if (body.action === "view") return view(trial, crew);
    if (trial.choice) throw new Failure(409, "Wykonawca został już wybrany.");
    if (body.action === "comment") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const id = body.messageId;
      if (
        typeof id !== "string" ||
        !uuid.test(id) ||
        !text ||
        text.length > 1000
      )
        throw new TrialError("Wpisz wiadomość do 1000 znaków.");
      const previous = crew.messages ?? [];
      const duplicate = previous.find((m) => m.id === id);
      if (duplicate) {
        if (duplicate.text !== text) throw conflict();
        return view(trial, crew);
      }
      const now = Date.now();
      if (
        previous.length >= 50 ||
        previous.filter((m) => now - Date.parse(m.at) < 3_600_000).length >= 10
      )
        throw new Failure(
          429,
          "Limit wiadomości został osiągnięty. Skontaktuj się z Mateuszem telefonicznie pod numerem 577821805.",
        );
      const note = {
        id,
        text,
        at: new Date(now).toISOString(),
        notice: "pending" as const,
        emailNotice: "pending" as const,
      };
      const entry = { ...crew, messages: [...previous, note] };
      const saved = await update(trial, {
        invitations: trial.invitations.map((c) =>
          c.id === crew.id ? entry : c,
        ),
      });
      if (!saved) continue;
      const message = `Wiadomość od ekipy ${crew.name} · ${trial.spec.postalCode} ${trial.spec.city}\n${text}`;
      await sendNotice(saved, entry, trial.sale_id, message, id);
      return view(saved, entry);
    }
    if (body.action !== "reply") throw unavailable();
    if (crew.answer)
      throw new Failure(
        409,
        "Odpowiedź już zapisana. Odśwież stronę, aby ją zobaczyć.",
      );
    const answer = parseAnswer(body, trial.spec);
    const entry = {
      ...crew,
      answer,
      answerNotice: answer.interested ? ("pending" as const) : undefined,
      answerEmailNotice: answer.interested ? ("pending" as const) : undefined,
    };
    const invitations = trial.invitations.map((c) =>
      c.id === crew.id ? entry : c,
    );
    const saved = await update(trial, { invitations });
    if (!saved) continue;
    const message = previewMessages(saved, entry).teams;
    if (message) await sendNotice(saved, entry, trial.sale_id, message);
    return view(saved, entry);
  }
  throw new Failure(409, "Trwa zapisywanie zmian. Spróbuj ponownie.");
}
