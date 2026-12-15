import "server-only";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { grantsKey } from "../grants/secret";
import { rememberedDays, type Trial } from "./model";

type Challenge = {
  digest: string;
  nonce: string;
  expires: number;
  remaining: number;
};
type Session = { digest: string; expires: number };
type Access = {
  binding: string;
  requests: number[];
  challenge?: Challenge;
  // Old in-memory logins remain usable until their original 15-minute expiry.
  session?: Session;
  sessions?: Session[];
};
export type ProtectedTrial = Trial & {
  access_state: Record<string, Access>;
  access_revision: number;
};

const minute = 60_000;
const hour = 60 * minute;
const deviceLimit = 3;
export const sessionDuration = rememberedDays * 24 * hour;
export function phoneBinding(trialId: string, crewId: string, phone: string) {
  return createHmac("sha256", grantsKey())
    .update("installation-live:" + trialId + ":" + crewId + ":" + phone)
    .digest("hex");
}
export function accessFor(
  trial: ProtectedTrial,
  crewId: string,
  phone: string,
): Access {
  const binding = phoneBinding(trial.id, crewId, phone);
  const old = trial.access_state[crewId];
  return old?.binding === binding ? old : { binding, requests: [] };
}
export function hasCode(access: Access, now = Date.now()) {
  const challenge = access.challenge;
  return (
    !!challenge &&
    challenge.remaining > 0 &&
    challenge.expires > now &&
    !!challenge.digest
  );
}
function codeDigest(binding: string, nonce: string, code: string) {
  return createHmac("sha256", grantsKey())
    .update(`installation-code:${binding}:${nonce}:${code}`)
    .digest("hex");
}
export function retryIn(access: Access, now = Date.now()) {
  const sent = access.requests.filter((t) => now - t < 60 * minute);
  if (sent.length >= 10) return Math.ceil((sent[0] + 60 * minute - now) / 1000);
  return sent.length
    ? Math.max(0, Math.ceil((sent[sent.length - 1] + minute - now) / 1000))
    : 0;
}
export function issue(access: Access, now = Date.now()) {
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const nonce = randomBytes(16).toString("hex");
  return {
    code,
    access: {
      ...access,
      requests: [...access.requests.filter((t) => now - t < 60 * minute), now],
      challenge: {
        digest: codeDigest(access.binding, nonce, code),
        nonce,
        expires: now + 5 * minute,
        remaining: 5,
      },
    },
  };
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function verify(
  access: Access,
  code: unknown,
  now = Date.now(),
  remember = false,
) {
  if (!hasCode(access, now) || !access.challenge) return null;
  if (
    typeof code !== "string" ||
    !/^\d{6}$/.test(code) ||
    !timingSafeEqual(
      Buffer.from(
        codeDigest(access.binding, access.challenge.nonce, code),
        "hex",
      ),
      Buffer.from(access.challenge.digest, "hex"),
    )
  ) {
    return {
      access: {
        ...access,
        challenge: {
          ...access.challenge,
          remaining: access.challenge.remaining - 1,
        },
      },
      session: null,
    };
  }
  const session = randomBytes(32).toString("hex");
  const expires = now + (remember ? sessionDuration : 8 * hour);
  const active = (access.sessions ?? []).filter((s) => s.expires > now);
  return {
    access: {
      binding: access.binding,
      requests: access.requests,
      sessions: [
        ...active.slice(1 - deviceLimit),
        { digest: digest(session), expires },
      ],
    },
    session,
    expires,
  };
}
function matches(entry: Session, value: string, now: number) {
  if (entry.expires <= now || !/^[a-f0-9]{64}$/.test(value)) return false;
  return timingSafeEqual(
    Buffer.from(entry.digest, "hex"),
    Buffer.from(digest(value), "hex"),
  );
}

export function legacySession(access: Access, value: unknown) {
  return (
    !!access.session &&
    typeof value === "string" &&
    matches(access.session, value, Date.now())
  );
}

export function currentSession(
  access: Access,
  value: string,
  now = Date.now(),
) {
  return access.sessions?.find((s) => matches(s, value, now));
}

// A tab must still be displaying the terms for the session it submits under.
// This identifier cannot authorize a request without the HttpOnly cookie.
export function sessionRef(value: string) {
  return digest("montaz-tab:" + value).slice(0, 32);
}

function cookieName(token: string) {
  return "__Host-montaz-" + digest(token).slice(0, 24);
}

export function readSession(request: Request, token: string) {
  const key = cookieName(token) + "=";
  return (
    (request.headers.get("cookie") ?? "")
      .split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(key))
      ?.slice(key.length) ?? ""
  );
}

export function sessionCookie(token: string, value: string, remember = false) {
  const lifetime = !value
    ? "; Max-Age=0"
    : remember
      ? `; Max-Age=${sessionDuration / 1000}`
      : "";
  return `${cookieName(token)}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict${lifetime}`;
}
