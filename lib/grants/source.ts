import { type GrantActor, GrantError, uuid } from "./auth";
import { prefillGrant } from "./prefill";
export const CLIENT_FIELDS =
  "id,public_id,full_name,email,phone,street,building_number,postal_code,city,province,pesel";
export const SALE_FIELDS =
  "id,client_id,contract_number,sale_public_id,public_sale_id,sale_number,public_id,sale_date,customer_full_name,customer_pesel,customer_phone,customer_email,contract_street,contract_building_number,contract_postal_code,contract_city,installation_same_as_contract,installation_street,installation_building_number,installation_postal_code,installation_city,installation_date,customer_data,offer_snapshot";
export async function grantSource(
  actor: GrantActor,
  clientId: string,
  saleId?: string | null,
) {
  if (!uuid(clientId) || (saleId && !uuid(saleId)))
    throw new GrantError("Niepoprawny klient lub sprzedaż.");
  const client = await actor.db
    .from("clients")
    .select(CLIENT_FIELDS)
    .eq("id", clientId)
    .maybeSingle();
  if (client.error || !client.data)
    throw new GrantError("Nie masz dostępu do tego klienta.", 403);
  let sale = null;
  if (saleId) {
    const r = await actor.db
      .from("sales")
      .select(SALE_FIELDS)
      .eq("id", saleId)
      .eq("client_id", clientId)
      .maybeSingle();
    if (r.error || !r.data)
      throw new GrantError("Nie masz dostępu do wybranej sprzedaży.", 403);
    sale = r.data;
  }
  return prefillGrant(client.data, sale);
}
