import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { grantsKey } from "../secret";
const PORTAL_ORIGINS = [
  "https://dokumenty.ideasol.pl",
  "https://crm.ideasol.pl",
];
export function portalOrigin() {
  const origin = process.env.GRANT_PORTAL_ORIGIN || PORTAL_ORIGINS[0];
  if (!PORTAL_ORIGINS.includes(origin))
    throw new Error("Invalid portal origin");
  return origin;
}
export const PORTAL_PATH = "/dokumenty/";
export const PORTAL_API = "/api/grant-portal/";
export const SESSION_SECONDS = 60 * 60 * 2;
export const SIGNED_BUCKET = "grant-signed-documents";
export const MAX_SIGNED_FILE = 20 * 1024 * 1024;
export const DOCUMENT_IDS = ["dnsh", "protokol", "pelnomocnictwo"] as const;
export const digest = (v: string | Uint8Array) =>
  createHash("sha256").update(v).digest("hex");
export const validToken = (v: string) => /^[A-Za-z0-9_-]{43}$/.test(v);
export const newToken = () => randomBytes(32).toString("base64url");
export const portalUrl = (token: string) => {
  if (!validToken(token)) throw Error("Invalid portal token");
  return portalOrigin() + PORTAL_PATH + token;
};
export function isPortalUrl(value: string) {
  try {
    const u = new URL(value);
    return (
      PORTAL_ORIGINS.includes(u.origin) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.pathname.startsWith(PORTAL_PATH) &&
      validToken(u.pathname.slice(PORTAL_PATH.length))
    );
  } catch {
    return false;
  }
}
const scryptAsync = promisify(scrypt);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scryptAsync(password, salt, 32)) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  if (
    typeof password !== "string" ||
    password.length > 128 ||
    !/^scrypt:[a-f0-9]{32}:[a-f0-9]{64}$/.test(stored)
  )
    return false;
  const [, salt, hash] = stored.split(":");
  const key = (await scryptAsync(password, salt, 32)) as Buffer;
  return timingSafeEqual(key, Buffer.from(hash, "hex"));
}
export type SessionPortal = {
  case_id: string;
  token_hash: string;
  password_hash: string;
  phone_binding?: string;
  version?: number;
};
export const phoneBinding = (phone: string) =>
  createHmac("sha256", grantsKey())
    .update(`grant-portal-phone:${phone}`)
    .digest("hex");
function mac(p: SessionPortal, payload: string) {
  return createHmac("sha256", grantsKey())
    .update(
      `grant-portal-session:otp-v1:${p.case_id}:${p.token_hash}:${p.password_hash}:${p.phone_binding || ""}:${p.version || 0}:${payload}`,
    )
    .digest("hex");
}
export function createSession(p: SessionPortal, now = Date.now()) {
  const payload = `${Math.floor(now / 1000) + SESSION_SECONDS}.${newToken()}`;
  return `${payload}.${mac(p, payload)}`;
}
export function validSession(
  p: SessionPortal,
  value: string,
  now = Date.now(),
) {
  const match = value.match(/^(\d{10})\.([A-Za-z0-9_-]{43})\.([a-f0-9]{64})$/);
  if (!match) return false;
  const expires = Number(match[1]),
    current = Math.floor(now / 1000);
  if (expires <= current || expires > current + SESSION_SECONDS) return false;
  return timingSafeEqual(
    Buffer.from(match[3], "hex"),
    Buffer.from(mac(p, `${match[1]}.${match[2]}`), "hex"),
  );
}
export function sessionCookieName(token: string) {
  return `grant_portal_${digest(token).slice(0, 16)}`;
}
export function cookieHeader(token: string, value: string, secure = true) {
  return `${sessionCookieName(token)}=${value}; Path=${PORTAL_API}${token}; HttpOnly; SameSite=Strict; Max-Age=${value ? SESSION_SECONDS : 0}${secure ? "; Secure" : ""}`;
}
export function cookieValue(request: Request, token: string) {
  const prefix = sessionCookieName(token) + "=";
  return (
    (request.headers.get("cookie") || "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(prefix))
      ?.slice(prefix.length) || ""
  );
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  try {
    return !!origin && new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
export const privateHeaders = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
export function safeUploadName(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 180 ||
    !value.toLowerCase().endsWith(".pdf")
  )
    return null;
  const name = value.replace(/[\\/\u0000-\u001f\u007f<>]/g, "_").trim();
  return name.length > 4 ? name : null;
}

export function portalUrlMatchesToken(url: string, token: string) {
  return (
    validToken(token) &&
    isPortalUrl(url) &&
    new URL(url).pathname === PORTAL_PATH + token
  );
}
