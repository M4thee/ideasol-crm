import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError, uuid } from "./auth";
import { normalizeGrantData, validPesel, type GrantData } from "./pme2";
import { requireAdminRequest } from "@/lib/auth/requireAdminRequest";
export const ATTORNEY_FIELDS = "id,name,email,pesel,is_active,revision";
export type GrantAttorney = {
  id: string;
  name: string;
  email: string;
  pesel: string;
  is_active: boolean;
  revision: number;
};
export async function attorneyAdministrator(request: Request) {
  const actor = await requireAdminRequest(request);
  if (!actor) throw new GrantError("Wymagane uprawnienia administratora.", 403);
  const profile = await supabaseAdmin
    .from("profiles")
    .select("is_active")
    .eq("id", actor.id)
    .maybeSingle();
  if (profile.error || !profile.data || profile.data.is_active === false)
    throw new GrantError("Konto administratora jest nieaktywne.", 403);
  return actor;
}
export function validateAttorney(input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const pesel = typeof input.pesel === "string" ? input.pesel.trim() : "";
  const fields: Record<string, string> = {};
  if (!name || name.length > 100 || /[\x00-\x1f]/.test(name))
    fields.name = "Podaj imię i nazwisko (maks. 100 znaków).";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fields.email = "Podaj poprawny adres e-mail.";
  if (!validPesel(pesel)) fields.pesel = "Podaj poprawny PESEL.";
  if (typeof input.is_active !== "boolean")
    fields.is_active = "Wybierz status pełnomocnika.";
  if (Object.keys(fields).length)
    throw new GrantError("Popraw zaznaczone dane pełnomocnika.", 422, fields);
  return { name, email, pesel, is_active: input.is_active as boolean };
}
export async function grantAttorneyData(
  input: unknown,
  required = false,
): Promise<GrantData> {
  const data = normalizeGrantData(input);
  let query = supabaseAdmin
    .from("grant_attorneys")
    .select(ATTORNEY_FIELDS)
    .eq("is_active", true);
  if (data.attorneyId) {
    if (!uuid(data.attorneyId))
      throw new GrantError("Wybierz pełnomocnika z listy.", 422, {
        attorneyId: "Niepoprawny pełnomocnik.",
      });
    query = query.eq("id", data.attorneyId);
  }
  const result = await query.order("name").limit(2);
  if (result.error)
    throw new GrantError("Nie udało się pobrać danych pełnomocnika.", 503);
  const attorney =
    result.data?.length === 1 ? (result.data[0] as GrantAttorney) : null;
  if (!attorney && (required || data.attorneyId))
    throw new GrantError(
      "Wybierz aktywnego pełnomocnika z listy administratora.",
      422,
      { attorneyId: "Wybierz pełnomocnika." },
    );
  return {
    ...data,
    attorneyId: attorney?.id || "",
    attorneyName: attorney?.name || "",
    attorneyPesel: attorney?.pesel || "",
    attorneyEmail: attorney?.email || "",
  };
}
export async function assertCurrentAttorney(data: Record<string, string>) {
  const current = await grantAttorneyData(data, true);
  if (
    ["attorneyId", "attorneyName", "attorneyPesel", "attorneyEmail"].some(
      (key) => current[key] !== data[key],
    )
  )
    throw new GrantError(
      "Dane pełnomocnika zostały zmienione. Odśwież formularz, zapisz dane i wygeneruj dokumenty ponownie.",
      409,
    );
}
