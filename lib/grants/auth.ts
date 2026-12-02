import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
export class GrantError extends Error {
  constructor(
    message: string,
    public status = 400,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
export async function grantActor(request: Request) {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new GrantError("Zaloguj się ponownie.", 401);
  const {
    data: { user },
    error,
  } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) throw new GrantError("Sesja wygasła.", 401);
  const [p, r] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("id,role,is_active")
      .eq("id", user.id)
      .maybeSingle(),
    supabaseAdmin
      .from("user_permissions")
      .select("grants")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  if (
    p.error ||
    r.error ||
    !p.data ||
    p.data.is_active === false ||
    !r.data?.grants
  )
    throw new GrantError("Nie masz uprawnienia Dotacje.", 403);
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  return { id: user.id, isAdmin: p.data.role === "admin", db };
}
export type GrantActor = Awaited<ReturnType<typeof grantActor>>;
export const uuid = (value: string) =>
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
export async function accessibleCase(actor: GrantActor, id: string) {
  if (!uuid(id)) throw new GrantError("Nie znaleziono sprawy.", 404);
  const { data, error } = await actor.db
    .from("grant_cases")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new GrantError("Nie udało się odczytać sprawy.", 503);
  if (!data)
    throw new GrantError(
      "Nie znaleziono sprawy lub utracono dostęp do klienta.",
      404,
    );
  return data;
}
export function grantErrorResponse(error: unknown) {
  if (error instanceof GrantError)
    return Response.json(
      { error: error.message, fields: error.fields },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  // Do not log request data, document contents, sharing links, passwords or provider responses.
  return Response.json(
    {
      error:
        "Nie udało się wykonać operacji. Spróbuj ponownie lub skontaktuj się z administratorem.",
    },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}
export async function grantJson(request: Request) {
  const text = await request.text();
  if (text.length > 45000)
    throw new GrantError("Formularz przekracza dozwolony rozmiar.", 413);
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new GrantError("Niepoprawne dane formularza.");
  }
}
