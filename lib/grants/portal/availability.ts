import { GrantError } from "../auth";
import { portalOrigin } from "./security";
// Check the public destination before sending any credentials to a client.
export async function assertPortalAvailable() {
  try {
    const r = await fetch(`${portalOrigin()}/api/grant-portal/health`, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok || (await r.json()).service !== "ideasol-grant-portal")
      throw Error();
  } catch {
    throw new GrantError(
      "Strona dokumentów klienta jest chwilowo niedostępna. Spróbuj ponownie później. Wiadomości nie zostały wysłane.",
      503,
    );
  }
}
