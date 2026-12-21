import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminRequest } from "@/lib/auth/requireAdminRequest";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  checkConnection,
  connectionStatus,
  connect,
  disconnect,
  readConnection,
  saveChange,
  seal,
  unseal,
  cookieName,
  cookieOptions,
  type Attempt,
} from "@/lib/accounting/wfirma-connection";
import {
  credential,
  companyId,
  exchangeCode,
  WFirmaError,
} from "@/lib/accounting/wfirma";
import {
  connectionMessages,
  crmOrigin,
  wFirmaCallback,
  wFirmaScope,
} from "@/lib/accounting/wfirma-settings";

export const runtime = "nodejs";
const json = (payload: unknown, status = 200) =>
  NextResponse.json(payload, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
async function authorize(request: Request) {
  const actor = await requireAdminRequest(request);
  if (!actor) throw new WFirmaError("forbidden");
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("id", actor.id)
    .eq("role", "admin")
    .eq("is_active", true)
    .maybeSingle();
  if (error || !data) throw new WFirmaError("forbidden");
  return actor.id;
}
function failure(e: unknown) {
  const code = e instanceof WFirmaError ? e.code : "setup";
  const status =
    code === "forbidden" || code === "origin"
      ? 403
      : code === "conflict"
        ? 409
        : code === "setup" || code === "unavailable"
          ? 503
          : 400;
  return json({ error: connectionMessages[code] }, status);
}
export async function GET(request: Request) {
  try {
    await authorize(request);
    return json(connectionStatus(await readConnection()));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: NextRequest) {
  let clear = false;
  try {
    const actor = await authorize(request);
    if (
      process.env.VERCEL_ENV !== "production" ||
      new URL(request.url).origin !== crmOrigin ||
      request.headers.get("origin") !== crmOrigin
    )
      throw new WFirmaError("origin");
    if (
      !request.headers.get("content-type")?.startsWith("application/json") ||
      Number(request.headers.get("content-length")) > 8192
    )
      throw new WFirmaError("invalid");
    const body = await request.json().catch(() => null);
    if (!body || typeof body.action !== "string")
      throw new WFirmaError("invalid");
    if (body.action === "finish") {
      clear = true;
      const attempt = unseal<Attempt & { code: string }>(
        request.cookies.get(cookieName)?.value || "",
        "oauth/finish",
      );
      if (
        attempt.actor !== actor ||
        attempt.expires <= Date.now() ||
        !attempt.code
      )
        throw new WFirmaError("session");
      // A single administrator request may exchange this code, even across tabs.
      const revision = await saveChange(attempt.revision, {});
      const { token, expiresAt } = await exchangeCode(
        attempt.clientId,
        attempt.clientSecret,
        attempt.code,
      );
      await connect(
        revision,
        actor,
        { company: attempt.company, token },
        expiresAt,
      );
    } else {
      const current = await readConnection();
      if (body.revision !== current.revision) throw new WFirmaError("conflict");
      switch (body.action) {
        case "check":
          await checkConnection(current);
          break;
        case "disconnect":
          if (body.confirmed !== true) throw new WFirmaError("invalid");
          clear = true;
          await disconnect(current.revision, actor);
          break;
        case "keys":
          clear = true;
          await connect(
            current.revision,
            actor,
            {
              company: companyId(body.companyId),
              accessKey: credential(body.accessKey),
              secretKey: credential(body.secretKey),
              appKey: credential(body.appKey),
            },
            null,
          );
          break;
        case "oauth": {
          const state = randomBytes(32).toString("base64url");
          const attempt: Attempt = {
            state,
            actor,
            company: companyId(body.companyId),
            clientId: credential(body.clientId, 256),
            clientSecret: credential(body.clientSecret, 256),
            revision: current.revision,
            expires: Date.now() + 600000,
          };
          const url = new URL("https://wfirma.pl/oauth2/auth");
          url.search = new URLSearchParams({
            response_type: "code",
            client_id: attempt.clientId,
            redirect_uri: wFirmaCallback,
            scope: wFirmaScope,
            state,
          }).toString();
          const response = json({ url: url.href });
          response.cookies.set(
            cookieName,
            seal(attempt, "oauth/start"),
            cookieOptions,
          );
          return response;
        }
        default:
          throw new WFirmaError("invalid");
      }
    }
    const response = json(connectionStatus(await readConnection()));
    if (clear)
      response.cookies.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
    return response;
  } catch (e) {
    const response = failure(e);
    if (clear)
      response.cookies.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
    return response;
  }
}
