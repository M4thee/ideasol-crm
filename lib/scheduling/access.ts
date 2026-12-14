import "server-only";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import {
  grantsKey,
  encryptGrantSecret,
  decryptGrantSecret,
} from "../grants/secret";
import type { Trial } from "./model";

type Challenge = { preview: string; expires: number; remaining: number };
type Session = { digest: string; expires: number };
type Access = {
  binding: string;
  requests: number[];
  challenge?: Challenge;
  session?: Session;
};
export type ProtectedTrial = Trial & {
  access_state: Record<string, Access>;
  access_revision: number;
};

const minute = 60_000;
export const sessionDuration = 15 * minute;
export function phoneBinding(trialId: string, crewId: string, phone: string) {
  return createHmac("sha256", grantsKey())
    .update("installation-otp:" + trialId + ":" + crewId + ":" + phone)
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
export function activeCode(access: Access, now = Date.now()) {
  const challenge = access.challenge;
  if (!challenge || challenge.remaining <= 0 || challenge.expires <= now)
    return null;
  return decryptGrantSecret<string>(
    challenge.preview,
    "installation-test:" + access.binding,
  );
}
export function retryIn(access: Access, now = Date.now()) {
  const sent = access.requests.filter((t) => now - t < 60 * minute);
  if (sent.length >= 10) return Math.ceil((sent[0] + 60 * minute - now) / 1000);
  return access.challenge
    ? Math.max(0, Math.ceil(((sent.at(-1) ?? 0) + minute - now) / 1000))
    : 0;
}
// Test delivery is an encrypted SMS preview, only readable by the organizer.
export function issue(access: Access, now = Date.now()): Access {
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  return {
    ...access,
    requests: [...access.requests.filter((t) => now - t < 60 * minute), now],
    challenge: {
      preview: encryptGrantSecret(code, "installation-test:" + access.binding),
      expires: now + 5 * minute,
      remaining: 5,
    },
  };
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function verify(access: Access, code: unknown, now = Date.now()) {
  const correct = activeCode(access, now);
  if (!correct || !access.challenge) return null;
  if (
    typeof code !== "string" ||
    !/^\d{6}$/.test(code) ||
    !timingSafeEqual(Buffer.from(code), Buffer.from(correct))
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
  return {
    access: {
      binding: access.binding,
      requests: access.requests,
      session: { digest: digest(session), expires: now + sessionDuration },
    },
    session,
  };
}
export function validSession(
  access: Access,
  session: unknown,
  now = Date.now(),
) {
  if (
    !access.session ||
    access.session.expires <= now ||
    typeof session !== "string" ||
    !/^[a-f0-9]{64}$/.test(session)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(access.session.digest, "hex"),
    Buffer.from(digest(session), "hex"),
  );
}
