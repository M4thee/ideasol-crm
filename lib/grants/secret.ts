import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
export function grantsKey() {
  const key = process.env.GRANTS_SECRET_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(key))
    throw new Error("Nie skonfigurowano klucza ochrony dokumentów.");
  return Buffer.from(key, "hex");
}
export function encryptGrantSecret(value: unknown, caseId: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", grantsKey(), iv);
  cipher.setAAD(Buffer.from(caseId));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
export function decryptGrantSecret<T>(value: string, caseId: string): T {
  const buffer = Buffer.from(value, "base64"),
    cipher = createDecipheriv(
      "aes-256-gcm",
      grantsKey(),
      buffer.subarray(0, 12),
    );
  cipher.setAAD(Buffer.from(caseId));
  cipher.setAuthTag(buffer.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      cipher.update(buffer.subarray(28)),
      cipher.final(),
    ]).toString("utf8"),
  ) as T;
}
export function grantPassword() {
  return randomBytes(15).toString("base64url");
}
