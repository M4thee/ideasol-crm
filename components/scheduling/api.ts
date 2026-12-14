import { supabase } from "@/lib/supabase";
import type { Dashboard } from "@/lib/scheduling/model";

export class AccessDenied extends Error {}
export class ConfirmEdit extends Error {}

export async function load<T = Dashboard>(
  saleId: string,
  payload?: Record<string, unknown>,
  equipment = false,
): Promise<T> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sesja wygasła. Zaloguj się ponownie.");
  const r = await fetch(
    "/api/sales/" +
      saleId +
      "/scheduling-trial" +
      (equipment ? "?equipment=1" : ""),
    {
      method: payload ? "POST" : "GET",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + data.session.access_token,
      },
      body: payload ? JSON.stringify(payload) : undefined,
    },
  );
  if (r.status === 403 || r.status === 401) throw new AccessDenied();
  const result = await r.json();
  if (r.status === 409 && result.confirmEdit)
    throw new ConfirmEdit(result.error);
  if (!r.ok)
    throw new Error(result.error || "Nie udało się odczytać zapytania.");
  return result;
}
