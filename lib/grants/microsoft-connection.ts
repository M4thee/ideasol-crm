import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError } from "./auth";
import { decryptGrantSecret, encryptGrantSecret } from "./secret";

const context = "grants-microsoft-onedrive-v1";
export async function readGrantMicrosoftConnection() {
  const { data, error } = await supabaseAdmin
    .from("grant_microsoft_connections")
    .select("encrypted_refresh_token,account_label")
    .eq("id", "onedrive")
    .maybeSingle();
  if (error)
    throw new GrantError("Nie udało się odczytać połączenia OneDrive.", 503);
  if (!data) return null;
  return {
    refreshToken: decryptGrantSecret<string>(
      data.encrypted_refresh_token,
      context,
    ),
    encrypted: data.encrypted_refresh_token as string,
    accountLabel: data.account_label as string,
  };
}
export async function saveGrantMicrosoftConnection(
  refreshToken: string,
  accountLabel: string,
  actorId: string,
) {
  const { error } = await supabaseAdmin
    .from("grant_microsoft_connections")
    .upsert({
      id: "onedrive",
      encrypted_refresh_token: encryptGrantSecret(refreshToken, context),
      account_label: accountLabel,
      connected_by: actorId,
      updated_at: new Date().toISOString(),
    });
  if (error)
    throw new GrantError("Nie udało się zapisać połączenia OneDrive.", 503);
}
export async function rotateGrantMicrosoftConnection(
  previousEncrypted: string,
  refreshToken: string,
) {
  // Compare-and-swap prevents a parallel refresh from replacing a newly connected account.
  const { error } = await supabaseAdmin
    .from("grant_microsoft_connections")
    .update({
      encrypted_refresh_token: encryptGrantSecret(refreshToken, context),
      updated_at: new Date().toISOString(),
    })
    .eq("id", "onedrive")
    .eq("encrypted_refresh_token", previousEncrypted);
  if (error)
    throw new GrantError("Nie udało się odnowić połączenia OneDrive.", 503);
}
