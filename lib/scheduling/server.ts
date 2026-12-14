import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  requireSaleAccountingRequest,
  canAccessSaleForAccounting,
} from "@/lib/auth/requireSaleAccountingRequest";
import {
  canSchedule,
  choose,
  parseAnswer,
  parseSpec,
  selectCrews,
  TrialError,
  type Crew,
  type Trial,
  type PortalView,
} from "./model";

const table = "installation_scheduling_trials";
const columns = "id,revision,spec,invitations,expires_at,choice";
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
    !canSchedule(sale.data.status) ||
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

async function activeCrews(): Promise<Crew[]> {
  const { data, error } = await db
    .from("installers")
    .select("id,company_name,phone,email")
    .eq("active", true)
    .order("company_name");
  if (error) throw error;
  return data.map((c) => ({
    id: c.id,
    name: c.company_name,
    hasPhone: !!c.phone?.trim(),
    hasEmail: !!c.email?.trim(),
  }));
}

function live(trial: Trial) {
  return !trial.choice && Date.parse(trial.expires_at) > Date.now();
}

// Compare and swap the complete snapshot so accepting one offer seals every link.
async function update(
  trial: Trial,
  patch: Pick<Trial, "choice"> | Pick<Trial, "invitations">,
) {
  const { data, error } = await db
    .from(table)
    .update({ ...patch, revision: trial.revision + 1 })
    .eq("id", trial.id)
    .eq("revision", trial.revision)
    .is("choice", null)
    .gt("expires_at", new Date().toISOString())
    .select(columns)
    .maybeSingle();
  if (error) throw error;
  return data as Trial | null;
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
  const [result, crews] = await Promise.all([
    db.from(table).select(columns).match(scope).maybeSingle(),
    activeCrews(),
  ]);
  if (result.error) throw result.error;
  const trial = result.data as Trial | null;
  if (request.method === "GET") return { trial, crews };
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
    return { trial: data, crews };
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
  if (body.action !== "choose" || !live(trial)) throw unavailable();
  if (!crews.some((c) => c.id === body.crew))
    throw new TrialError("Ta ekipa nie jest już aktywna.");
  const saved = await update(trial, {
    choice: choose(trial, body.crew, body.date),
  });
  if (!saved) throw conflict();
  return { trial: saved, crews };
}

export async function crewTrial(body: Payload): Promise<PortalView> {
  const parts = typeof body.link === "string" ? body.link.split(".") : [];
  if (
    parts.length !== 2 ||
    !uuid.test(parts[0]) ||
    !/^[0-9a-f]{64}$/.test(parts[1])
  )
    throw unavailable();
  const key = Buffer.from(parts[1], "hex");
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await db
      .from(table)
      .select(columns + ",sale_id")
      .eq("id", parts[0])
      .maybeSingle();
    if (error) throw error;
    const trial = data as (Trial & { sale_id: string }) | null;
    if (!trial || !live(trial)) throw unavailable();
    const crew = trial.invitations.find((c) =>
      timingSafeEqual(Buffer.from(c.token, "hex"), key),
    );
    if (!crew) throw unavailable();
    const [active, sale] = await Promise.all([
      db
        .from("installers")
        .select("id")
        .eq("id", crew.id)
        .eq("active", true)
        .maybeSingle(),
      db.from("sales").select("status").eq("id", trial.sale_id).maybeSingle(),
    ]);
    if (!active.data || !sale.data || !canSchedule(sale.data.status))
      throw unavailable();
    const { spec } = trial;
    if (body.action === "open")
      return { spec, name: crew.name, answer: crew.answer };
    if (body.action !== "reply") throw unavailable();
    if (crew.answer)
      throw new Failure(
        409,
        "Odpowiedź już zapisana. Odśwież stronę, aby ją zobaczyć.",
      );
    const answer = parseAnswer(body, spec);
    const invitations = trial.invitations.map((c) =>
      c.id === crew.id ? { ...c, answer } : c,
    );
    if (await update(trial, { invitations }))
      return { spec, name: crew.name, answer };
  }
  throw new Failure(
    409,
    "Inna odpowiedź jest właśnie zapisywana. Spróbuj ponownie.",
  );
}
