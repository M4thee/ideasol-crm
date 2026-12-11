import { GrantError } from "@/lib/grants/auth";
import { grantsKey } from "@/lib/grants/secret";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import {
  loadPortal,
  portalError,
  portalJson,
  limitPortal,
  requireOrigin,
} from "@/lib/grants/portal/server";
import {
  verifyPassword,
  createSession,
  cookieHeader,
  privateHeaders,
  digest,
  validToken,
} from "@/lib/grants/portal/security";
export const runtime = "nodejs";
type Context = { params: Promise<{ token: string }> };
export async function POST(request: Request, context: Context) {
  try {
    requireOrigin(request);
    const { token } = await context.params;
    const raw =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
    const ip = isIP(raw) ? raw : "unknown";
    const key = createHmac("sha256", grantsKey())
      .update(`grant-portal-ip:${ip}`)
      .digest("hex");
    await limitPortal(`ip:${key}`, 40);
    const body = await portalJson(request);
    await limitPortal(`login:${digest(token)}`, 12);
    const p = await loadPortal(token);
    if (
      typeof body.password !== "string" ||
      !(await verifyPassword(body.password, p.password_hash))
    )
      throw new GrantError(
        "Nieprawidłowe hasło. Wpisz hasło otrzymane SMS-em.",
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
