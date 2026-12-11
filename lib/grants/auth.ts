import { grantAccess } from "./progress";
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
export async function grantActor(
  request: Request,
  access: "view" | "edit" = "edit",
) {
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
      .select("id,role,is_active,display_name")
      .eq("id", user.id)
      .maybeSingle(),
    supabaseAdmin
      .from("user_permissions")
      .select("grants,grants_view")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  const permissions = grantAccess(r.data);
  if (
    p.error ||
    r.error ||
    !p.data ||
    p.data.is_active === false ||
    !(access === "edit" ? permissions.canEdit : permissions.canView)
  )
    throw new GrantError(
      access === "edit"
        ? "Wymagane uprawnienie Dotacje — edycja."
        : "Nie masz uprawnienia Dotacje — podgląd.",
      403,
    );
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  return {
    id: user.id,
    displayName: String(p.data.display_name || "Pracownik IdeaSol").slice(
      0,
      160,
    ),
    isAdmin: p.data.role === "admin",
    canCheckConnection:
      permissions.canEdit && ["admin", "owner"].includes(p.data.role),
    ...permissions,
    db,
  };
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
