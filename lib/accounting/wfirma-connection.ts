import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { WFirmaError, verifyCompany, type WCredentials } from "./wfirma";
import {
  type ConnectionStatus,
  type ConnectionError,
  ideaSolNip,
} from "./wfirma-settings";

const table = "accounting_wfirma_connection";
export const cookieName = "__Host-ideasol-wfirma";
export const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 600,
};
export type Attempt = {
  actor: string;
  revision: string;
  company: string;
  state: string;
  expires: number;
  clientId: string;
  clientSecret: string;
};
type Connection = {
  revision: string;
  method: ConnectionStatus["method"];
  company_id: string | null;
  company_name: string | null;
  verified_at: string | null;
  expires_at: string | null;
  checked_at: string | null;
  last_error: ConnectionError | null;
  sealed: string | null;
};

function key() {
  const raw = process.env.WFIRMA_ENCRYPTION_KEY;
  if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) throw new WFirmaError("setup");
  return Buffer.from(raw, "hex");
}

export function seal(payload: unknown, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from("wfirma/v1/" + context));
  const body = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}
export function unseal<T>(value: string, context: string): T {
  try {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      bytes.subarray(0, 12),
    );
    cipher.setAuthTag(bytes.subarray(12, 28));
    cipher.setAAD(Buffer.from("wfirma/v1/" + context));
    return JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    );
  } catch {
    throw new WFirmaError(context.startsWith("oauth/") ? "session" : "setup");
  }
}

export async function readConnection(): Promise<Connection> {
  const { data, error } = await db
    .from(table)
    .select(
      "revision,method,company_id,company_name,verified_at,expires_at,checked_at,last_error,sealed",
    )
    .eq("singleton", true)
    .single();
  if (error || !data) throw new WFirmaError("setup");
  return data;
}
// Rotating the revision also invalidates authorization attempts that predate a disconnect.
export async function saveChange(
  revision: string,
  changes: Partial<Connection> & { changed_by?: string },
) {
  const next = randomUUID();
  const { data, error } = await db
    .from(table)
    .update({ ...changes, revision: next })
    .eq("singleton", true)
    .eq("revision", revision)
    .select("revision")
    .maybeSingle();
  if (error) throw new WFirmaError("setup");
  if (!data) throw new WFirmaError("conflict");
  return next;
}
export function connectionStatus(c: Connection): ConnectionStatus {
  const expired = c.expires_at && Date.parse(c.expires_at) <= Date.now();
  const problem = expired ? "expired" : c.last_error;
  return {
    method: c.method,
    companyId: c.company_id,
    companyName: c.company_name,
    revision: c.revision,
    verifiedAt: c.verified_at,
    checkedAt: c.checked_at,
    problem,
    paymentsEnabled: !!(c.method === "keys" && !problem && paymentSwitch()),
  };
}
export function paymentSwitch() {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.WFIRMA_PAYMENTS_ENABLED === "true"
  );
}
function context(company: string) {
  return "connection/" + ideaSolNip + "/" + company;
}
function credentials(c: Connection) {
  if (!c.company_id || !c.sealed || !c.method)
    throw new WFirmaError("conflict");
  const p = unseal<WCredentials>(c.sealed, context(c.company_id));
  if (p.company !== c.company_id || ("token" in p) !== (c.method === "oauth"))
    throw new WFirmaError("setup");
  return p;
}
export async function paymentCredentials() {
  if (!paymentSwitch()) return null;
  try {
    const c = await readConnection();
    return connectionStatus(c).paymentsEnabled ? credentials(c) : null;
  } catch {
    return null;
  }
}

export async function connect(
  revision: string,
  actor: string,
  p: WCredentials,
  expiresAt: string | null,
) {
  const sealed = seal(p, context(p.company));
  const name = await verifyCompany(p);
  const checked = new Date().toISOString();
  await saveChange(revision, {
    method: "token" in p ? "oauth" : "keys",
    company_id: p.company,
    company_name: name,
    sealed,
    verified_at: checked,
    checked_at: checked,
    expires_at: expiresAt,
    changed_by: actor,
    last_error: null,
  });
}
export async function checkConnection(c: Connection) {
  const p = credentials(c);
  const checked = new Date().toISOString();
  let name: string;
  try {
    if (connectionStatus(c).problem === "expired")
      throw new WFirmaError("expired");
    name = await verifyCompany(p);
  } catch (e) {
    const reason =
      e instanceof WFirmaError &&
      ["denied", "company", "expired"].includes(e.code)
        ? e.code
        : "unavailable";
    await saveChange(c.revision, { checked_at: checked, last_error: reason });
    return;
  }
  await saveChange(c.revision, {
    company_name: name,
    verified_at: checked,
    checked_at: checked,
    last_error: null,
  });
}
export async function disconnect(revision: string, actor: string) {
  await saveChange(revision, {
    method: null,
    company_id: null,
    company_name: null,
    sealed: null,
    verified_at: null,
    checked_at: null,
    expires_at: null,
    changed_by: actor,
    last_error: null,
  });
}
