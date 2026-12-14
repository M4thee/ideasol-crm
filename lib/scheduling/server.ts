import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { normalizePolishPhoneNumber } from "@/lib/smsapi";
import {
  accessFor,
  activeCode,
  issue,
  retryIn,
  validSession,
  verify,
  type ProtectedTrial,
} from "./access";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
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
  TrialError,
  type Crew,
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
  action: (body: Payload) => Promise<unknown>,
) {
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
  };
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
    return Response.json(await action(body), { headers });
  } catch (e) {
    if (e instanceof Failure || e instanceof TrialError)
      return Response.json(
        { error: e.message },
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
  if (
    !uuid.test(saleId) ||
    !(["admin", "owner"].includes(user.role) || user.hasRealizationAccess)
  )
    throw denied();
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
  const phones = new Map<string, string>();
  const crews: Crew[] = data.map((c) => {
    const phone = normalizePolishPhoneNumber(c.phone || "");
    phones.set(c.id, phone);
    return {
      id: c.id,
      name: c.company_name,
      hasPhone: !!phone,
      hasEmail: !!c.email?.trim(),
    };
  });
  return { crews, phones };
}

function dashboard(
  trial: ProtectedTrial | null,
  crews: Crew[],
  phones: Map<string, string>,
) {
  if (!trial) return { trial: null, crews };
  const { id, revision, spec, choice } = trial;
  const invitations = trial.invitations.map((c) => {
    const phone = phones.get(c.id);
    return {
      ...c,
      testCode: phone ? activeCode(accessFor(trial, c.id, phone)) : null,
    };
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

export async function manageTrial(
  request: Request,
  saleId: string,
  body: Payload,
) {
  const user = await requireSaleAccountingRequest(request);
  if (!user) throw denied();
  const status = await ensureAccess(saleId, user);
  const scope = { sale_id: saleId, organizer_id: user.id };
  const [result, { crews, phones }] = await Promise.all([
    db.from(table).select(columns).match(scope).maybeSingle(),
    activeCrews(),
  ]);
  if (result.error) throw result.error;
  const trial = result.data as ProtectedTrial | null;
  if (request.method === "GET") return dashboard(trial, crews, phones);
  if (!canSchedule(status)) throw unavailable();
  if (body.action === "create") {
    if (trial) throw conflict();
    if (status === "Oczekuje na sprawdzenie dokumentów" && body.signed !== true)
      throw new TrialError("Potwierdź podpisanie umowy.");
    const spec = parseSpec(body);
    const invitations = selectCrews(body.crews, crews).map((c) => ({
      ...c,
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
    return dashboard(data as ProtectedTrial, crews, phones);
  }
  if (!trial || trial.id !== body.id || trial.revision !== body.revision)
    throw conflict();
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
  if (!crews.some((c) => c.id === body.crew))
    throw new TrialError("Ta ekipa nie jest już aktywna.");
  const saved = await update(trial, {
    choice: choose(trial, body.crew, body.date),
  });
  if (!saved) throw conflict();
  return dashboard(saved, crews, phones);
}

function view(trial: Trial, crew: Invitation): PortalView {
  const { choice, spec } = trial;
  if (!choice)
    return { result: "open", spec, name: crew.name, answer: crew.answer };
  if (choice.crew !== crew.id) return { result: "notSelected" };
  return {
    result: "selected",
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

export async function crewTrial(body: Payload) {
  const parts = typeof body.link === "string" ? body.link.split(".") : [];
  if (
    parts.length !== 2 ||
    !uuid.test(parts[0]) ||
    !/^[0-9a-f]{64}$/.test(parts[1])
  )
    throw unavailable();
  const key = Buffer.from(parts[1], "hex");
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await db
      .from(table)
      .select(columns + ",sale_id")
      .eq("id", parts[0])
      .maybeSingle();
    if (error) throw error;
    const trial = data as (ProtectedTrial & { sale_id: string }) | null;
    if (!trial) throw unavailable();
    const crew = trial.invitations.find((c) =>
      timingSafeEqual(Buffer.from(c.token, "hex"), key),
    );
    if (!crew) throw unavailable();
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
    const mask = phone[2] + "** *** " + phone.slice(-3);
    if (body.action === "open") {
      return {
        phone: mask,
        requested: !!activeCode(access),
        retryAfter: retryIn(access),
      };
    }
    if (body.action === "requestCode") {
      const wait = retryIn(access);
      if (wait)
        throw new Failure(429, "Kolejny kod możesz uzyskać za " + wait + " s.");
      const next = issue(access);
      if (!(await saveAccess(trial, crew.id, next))) continue;
      return { phone: mask, requested: true, retryAfter: retryIn(next) };
    }
    if (body.action === "verify") {
      const result = verify(access, body.code);
      if (!result)
        throw new Failure(401, "Kod jest nieważny. Poproś o nowy kod.");
      const saved = await saveAccess(trial, crew.id, result.access);
      if (!saved) continue;
      if (!result.session)
        throw new Failure(
          401,
          activeCode(result.access)
            ? "Nieprawidłowy kod. Spróbuj ponownie."
            : "Limit prób wyczerpany. Poproś o nowy kod.",
        );
      return {
        session: result.session,
        view: view(
          saved,
          saved.invitations.find((c) => c.id === crew.id)!,
        ),
      };
    }
    if (!validSession(access, body.session))
      throw new Failure(401, "Zaloguj się ponownie kodem SMS.");
    if (body.action === "logout") {
      if (
        !(await saveAccess(trial, crew.id, { ...access, session: undefined }))
      )
        continue;
      return { ok: true };
    }
    if (body.action === "view") return view(trial, crew);
    if (body.action !== "reply") throw unavailable();
    if (trial.choice) throw new Failure(409, "Wykonawca został już wybrany.");
    if (crew.answer)
      throw new Failure(
        409,
        "Odpowiedź już zapisana. Odśwież stronę, aby ją zobaczyć.",
      );
    const answer = parseAnswer(body, trial.spec);
    const invitations = trial.invitations.map((c) =>
      c.id === crew.id ? { ...c, answer } : c,
    );
    if (await update(trial, { invitations }))
      return view(trial, { ...crew, answer });
  }
  throw new Failure(409, "Trwa zapisywanie zmian. Spróbuj ponownie.");
}
