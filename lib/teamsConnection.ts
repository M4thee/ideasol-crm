import { GRANT_MICROSOFT_ACCOUNT } from "./grants/microsoft-account";
import {
  readGrantMicrosoftConnection,
  rotateGrantMicrosoftConnection,
} from "./grants/microsoft-connection";
import {
  graphApiRequestWithAccessToken,
  refreshMicrosoftDelegatedAccessToken,
} from "./microsoftGraph";

type TeamsIdentity = { accessToken: string; senderId: string };

// The same Microsoft client and service account are used by Teams and SharePoint.
// Request a Teams token only. Never persist an access token or use a personal login.
async function connect(persist: boolean): Promise<TeamsIdentity> {
  const sender =
    process.env.MICROSOFT_TEAMS_SENDER_EMAIL?.trim().toLowerCase() ||
    GRANT_MICROSOFT_ACCOUNT;
  const stored =
    sender === GRANT_MICROSOFT_ACCOUNT
      ? await readGrantMicrosoftConnection().catch(() => {
          console.warn(
            "[teams] Nie udało się odczytać połączenia Microsoft 365.",
          );
          return null;
        })
      : null;
  const connection =
    stored?.accountLabel.trim().toLowerCase() === sender ? stored : null;
  const refresh =
    connection?.refreshToken ||
    process.env.MICROSOFT_DELEGATED_REFRESH_TOKEN?.trim();
  if (!refresh) throw new Error("Brak połączenia z kontem Teams.");
  const token = await refreshMicrosoftDelegatedAccessToken(refresh);
  const scopes = new Set(
    token.scope?.split(" ").map((s) => s.split("/").pop()),
  );
  if (
    !token.access_token ||
    !scopes.has("Chat.ReadWrite") ||
    !scopes.has("ChatMessage.Send")
  )
    throw new Error("Brak dostępu do wysyłania wiadomości Teams.");
  const me = await graphApiRequestWithAccessToken<{
    id: string;
    userPrincipalName: string;
  }>(
    "https://graph.microsoft.com/v1.0/me?$select=id,userPrincipalName",
    token.access_token,
    { cache: "no-store", signal: AbortSignal.timeout(10000) },
  );
  if (!me.id || me.userPrincipalName?.toLowerCase() !== sender)
    throw new Error("Konto Microsoft 365 nie odpowiada nadawcy Teams.");
  if (
    persist &&
    connection &&
    token.refresh_token &&
    token.refresh_token !== refresh
  ) {
    // Compare-and-swap also protects a simultaneous SharePoint refresh or reconnection.
    await rotateGrantMicrosoftConnection(
      connection.encrypted,
      token.refresh_token,
    ).catch(() => {
      console.warn("[teams] Nie zapisano odnowienia połączenia Microsoft 365.");
    });
  }
  return { accessToken: token.access_token, senderId: me.id };
}

// Parallel notifications for the same event can share a refresh, never a message.
let pending: Promise<TeamsIdentity> | undefined;
export function getTeamsConnection({ persist = true } = {}) {
  if (!persist) return connect(false);
  return (pending ??= connect(true).finally(() => {
    pending = undefined;
  }));
}
