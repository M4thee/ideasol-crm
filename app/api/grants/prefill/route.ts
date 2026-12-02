import {
  grantActor,
  grantErrorResponse,
  GrantError,
  uuid,
} from "@/lib/grants/auth";
import { grantSource } from "@/lib/grants/source";
export async function GET(request: Request) {
  try {
    const actor = await grantActor(request),
      params = new URL(request.url).searchParams,
      clientId = params.get("clientId") || "",
      saleId = params.get("saleId");
    if (!uuid(clientId)) throw new GrantError("Wybierz klienta.");
    const sales = await actor.db
      .from("sales")
      .select(
        "id,contract_number,sale_public_id,public_id,sale_date,installation_city",
      )
      .eq("client_id", clientId)
      .order("sale_date", { ascending: false })
      .limit(100);
    if (sales.error)
      throw new GrantError("Nie udało się odczytać sprzedaży.", 503);
    const selected =
      saleId || (sales.data?.length === 1 ? sales.data[0].id : null);
    const source = await grantSource(actor, clientId, selected);
    return Response.json(
      { ...source, sales: sales.data || [], saleId: selected },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
