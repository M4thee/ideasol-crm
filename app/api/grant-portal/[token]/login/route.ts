import { GrantError } from "@/lib/grants/auth";
import {
  loadPortal,
  portalError,
  portalJson,
  limitPortal,
  requireOrigin,
} from "@/lib/grants/portal/server";
import {
  createSession,
  cookieHeader,
  privateHeaders,
  digest,
  validToken,
} from "@/lib/grants/portal/security";
import {
  consumeOtp,
  limitOtpIp,
  maskedPhone,
  portalPhone,
} from "@/lib/grants/portal/otp";
export const runtime = "nodejs";
type Context = { params: Promise<{ token: string }> };
export async function GET(_request: Request, context: Context) {
  try {
    const p = await loadPortal((await context.params).token);
    return Response.json(
      { phoneHint: maskedPhone(portalPhone(p)) },
      { headers: privateHeaders },
    );
  } catch (e) {
    return portalError(e);
  }
}
export async function POST(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const { token } = await context.params;
    await limitOtpIp(request, "login");
    const body = await portalJson(request);
    await limitPortal(`login:${digest(token)}`, 12);
    const p = await loadPortal(token);
    if (!(await consumeOtp(p, body.code)))
      throw new GrantError(
        "Kod jest nieprawidłowy, wykorzystany lub wygasł. Spróbuj ponownie albo wyślij nowy kod.",
        401,
      );
    return Response.json(
      { ok: true },
      {
        headers: {
          ...privateHeaders,
          "Set-Cookie": cookieHeader(
            token,
            createSession(p),
            new URL(request.url).protocol === "https:",
          ),
        },
      },
    );
  } catch (e) {
    return portalError(e);
  }
}
export async function DELETE(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const { token } = await context.params;
    if (!validToken(token)) throw new GrantError("Nieprawidłowy link.", 404);
    return Response.json(
      { ok: true },
      {
        headers: {
          ...privateHeaders,
          "Set-Cookie": cookieHeader(
            token,
            "",
            new URL(request.url).protocol === "https:",
          ),
        },
      },
    );
  } catch (e) {
    return portalError(e);
  }
}
