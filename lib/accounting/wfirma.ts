import { cents, validDay } from "./model";
import {
  ideaSolNip,
  wFirmaCallback,
  type ConnectionError,
} from "./wfirma-settings";

export type WCredentials = { company: string } & (
  | { token: string }
  | { accessKey: string; secretKey: string; appKey: string }
);
export class WFirmaError extends Error {
  code: ConnectionError;
  constructor(code: ConnectionError) {
    super(code);
    this.code = code;
  }
}
export function companyId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,17}$/.test(value.trim()))
    throw new WFirmaError("invalid");
  return value.trim();
}
export function credential(value: unknown, limit = 512) {
  if (
    typeof value !== "string" ||
    !/^[!-~]+$/.test(value.trim()) ||
    value.trim().length > limit
  )
    throw new WFirmaError("invalid");
  return value.trim();
}
async function providerJson(
  url: string,
  options: RequestInit,
  send: typeof fetch,
) {
  try {
    const response = await send(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
      redirect: "error",
    });
    if ([400, 401, 403].includes(response.status))
      throw new WFirmaError("denied");
    if (!response.ok) throw new WFirmaError("unavailable");
    return await response.json();
  } catch (e) {
    if (e instanceof WFirmaError) throw e;
    throw new WFirmaError("unavailable");
  }
}

export async function exchangeCode(
  clientId: string,
  clientSecret: string,
  code: string,
  send: typeof fetch = fetch,
) {
  const result = await providerJson(
    "https://api2.wfirma.pl/oauth2/token?oauth_version=2",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: wFirmaCallback,
      }),
    },
    send,
  );
  if (
    !result?.access_token ||
    (result.token_type && String(result.token_type).toLowerCase() !== "bearer")
  )
    throw new WFirmaError("denied");
  const seconds = Number(result.expires_in);
  if (
    result.expires_in != null &&
    (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 1e10)
  )
    throw new WFirmaError("expired");
  return {
    token: credential(result.access_token, 8192),
    expiresAt: seconds
      ? new Date(Date.now() + seconds * 1000).toISOString()
      : null,
  };
}
async function wfRequest(
  p: WCredentials,
  path: string,
  send: typeof fetch,
  body?: string,
) {
  const params = new URLSearchParams({
    company_id: companyId(p.company),
    inputFormat: "xml",
    outputFormat: "json",
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/xml",
    Accept: "application/json",
  };
  if ("token" in p) {
    params.set("oauth_version", "2");
    headers.Authorization = "Bearer " + credential(p.token, 8192);
  } else {
    headers.accessKey = credential(p.accessKey);
    headers.secretKey = credential(p.secretKey);
    headers.appKey = credential(p.appKey);
  }
  const result = await providerJson(
    "https://api2.wfirma.pl/" + path + "?" + params,
    { method: body ? "POST" : "GET", headers, body },
    send,
  );
  if (result?.status?.code !== "OK")
    throw new WFirmaError(result?.status?.code ? "denied" : "unavailable");
  return result;
}

export async function verifyCompany(
  p: WCredentials,
  send: typeof fetch = fetch,
) {
  const { companies } = await wfRequest(
    p,
    "companies/get/" + companyId(p.company),
    send,
  );
  const company = companies?.[0]?.company ?? companies?.company;
  if (!company) throw new WFirmaError("unavailable");
  const nip = String(company.nip ?? "")
    .replace(/[\s-]/g, "")
    .replace(/^PL/i, "");
  if (String(company.id) !== p.company || nip !== ideaSolNip)
    throw new WFirmaError("company");
  return typeof company.name === "string" && company.name.trim()
    ? company.name.trim().slice(0, 240)
    : "IdeaSol";
}

// Never retry an ambiguous POST. First compare the issued document and payments already booked in wFirma.
type WPayment = WCredentials & {
  providerId: string;
  number: string;
  gross: number;
  previous: number;
  amount: number;
  day: string;
  method: string;
};
export async function registerWPayment(
  p: WPayment,
  send: typeof fetch = fetch,
) {
  if (
    ![p.company, p.providerId].every((v) => /^[1-9]\d*$/.test(v)) ||
    !validDay(p.day) ||
    !["transfer", "cash", "payment_card"].includes(p.method) ||
    !Number.isSafeInteger(p.gross) ||
    !Number.isSafeInteger(p.previous) ||
    p.previous < 0 ||
    !Number.isSafeInteger(p.amount) ||
    p.amount <= 0 ||
    p.previous + p.amount > p.gross
  )
    throw Error("Dane rozliczenia");
  const request = (path: string, body?: string) =>
    wfRequest(p, path, send, body);
  const remote = (await request("invoices/get/" + p.providerId)).invoices?.[0]
    ?.invoice;
  if (
    !remote ||
    String(remote.id) !== p.providerId ||
    remote.fullnumber !== p.number ||
    remote.currency !== "PLN" ||
    cents(remote.total_composed ?? remote.total) !== p.gross ||
    cents(remote.alreadypaid) !== p.previous
  )
    throw Error("Sprawdź saldo wFirma");
  const xml =
    "<api><payments><payment><object_name>invoice</object_name><object_id>" +
    p.providerId +
    "</object_id><value>" +
    (p.amount / 100).toFixed(2) +
    "</value><date>" +
    p.day +
    "</date><payment_method>" +
    p.method +
    "</payment_method></payment></payments></api>";
  const ack = (await request("payments/add", xml)).payments?.[0]?.payment;
  if (
    !ack ||
    !/^\d+$/.test(String(ack.id)) ||
    String(ack.object_id) !== p.providerId ||
    ack.object_name !== "invoice" ||
    cents(ack.value) !== p.amount ||
    ack.date !== p.day
  )
    throw Error("Sprawdź płatność wFirma");
  return String(ack.id);
}
