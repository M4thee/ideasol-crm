import { grantActor, grantErrorResponse, GrantError } from "@/lib/grants/auth";
export async function GET(request: Request) {
  try {
    const actor = await grantActor(request),
      q =
        new URL(request.url).searchParams.get("q")?.trim().slice(0, 100) || "";
    if (q.length < 2) return Response.json({ clients: [] });
    // Escape PostgREST filter syntax and LIKE metacharacters, retaining names/phone/mail.
    const safe = q.replace(/[%_(),.*"\\]/g, " ").trim();
    if (safe.length < 2) return Response.json({ clients: [] });
    const { data, error } = await actor.db
      .from("clients")
      .select(
        "id,public_id,full_name,email,phone,street,building_number,postal_code,city,province,pesel",
      )
      .or(
        `full_name.ilike.%${safe}%,phone.ilike.%${safe}%,email.ilike.%${safe}%`,
      )
      .order("full_name")
      .limit(20);
    if (error) throw new GrantError("Nie udało się wyszukać klientów.", 503);
    return Response.json(
      { clients: data || [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
