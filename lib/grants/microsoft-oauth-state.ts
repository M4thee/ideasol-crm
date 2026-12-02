import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { encryptGrantSecret, decryptGrantSecret } from "./secret";

export const grantOAuthCookie = "__Host-grants-microsoft";
export const grantOAuthContext = "grants-microsoft-oauth-v1";
export const hashOAuthState = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function createGrantOAuthState(
  actorId: string,
  returnPath: unknown,
  now = Date.now(),
) {
  const state = "grants." + randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const payload = {
    state,
    verifier,
    actorId,
    expiresAt: now + 10 * 60 * 1000,
    returnPath:
      typeof returnPath === "string" &&
      /^\/clients\/[a-f0-9-]{36}$/i.test(returnPath)
        ? returnPath
        : "/clients",
  };
  return {
    ...payload,
    cookie: encryptGrantSecret(payload, grantOAuthContext),
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}
export function readGrantOAuthState(
  cookie: string | undefined,
  state: string | null,
  now = Date.now(),
) {
  if (!cookie || !state || !/^grants\.[A-Za-z0-9_-]{43}$/.test(state))
    throw new Error("Invalid OAuth state");
  const data = decryptGrantSecret<ReturnType<typeof createGrantOAuthState>>(
    cookie,
    grantOAuthContext,
  );
  const a = Buffer.from(data.state),
    b = Buffer.from(state);
  if (
    a.length !== b.length ||
    !timingSafeEqual(a, b) ||
    data.expiresAt <= now ||
    data.expiresAt > now + 10 * 60 * 1000
  )
    throw new Error("Invalid OAuth state");
  return data;
}
