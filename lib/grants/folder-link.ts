import { isPortalUrl, portalUrlMatchesToken } from "./portal/security";
import { decryptGrantSecret, validGrantPassword } from "./secret";

// Only expose an already prepared, password-protected client link. Never expose
// the encrypted payload or password, and never fall back to the parent folder.
export function grantFolderLink(
  encrypted: string | null | undefined,
  caseId: string,
  folderPrepared: boolean,
): string | null {
  if (!folderPrepared || !encrypted) return null;
  try {
    const secret = decryptGrantSecret<{
      mode?: string;
      auth?: string;
      token?: string;
      url?: string;
      password?: string;
      passwordAppliedVersion?: number;
    }>(encrypted, caseId);
    if (secret.mode === "portal")
      return secret.url &&
        secret.token &&
        (secret.auth === "sms_otp" || validGrantPassword(secret.password || "")) &&
        isPortalUrl(secret.url) &&
        portalUrlMatchesToken(secret.url, secret.token)
        ? secret.url
        : null;
    if (
      secret.passwordAppliedVersion !== 1 ||
      !validGrantPassword(secret.password || "") ||
      !secret.url
    )
      return null;
    const url = new URL(secret.url);
    if (
      url.protocol !== "https:" ||
      !["ideasolpv.sharepoint.com", "ideasolpv-my.sharepoint.com"].includes(
        url.hostname,
      ) ||
      url.username ||
      url.password ||
      url.port ||
      !url.pathname.startsWith("/:f:/")
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
