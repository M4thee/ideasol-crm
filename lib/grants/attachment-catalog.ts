import { GrantError, type GrantActor } from "./auth";
import type { AttachmentCase } from "./attachment-upload";
import { GrantOneDrive } from "./onedrive";
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export function storageReference(snapshot: unknown) {
  const offer = object(snapshot),
    data = object(offer.offer_data),
    form = object(data.form || offer.form),
    result = object(data.result || offer.result);
  const custom = object(
    object(data.customEquipment || form.customEquipment).storage,
  );
  return {
    code: text(form.storage),
    name:
      text(custom.displayName) ||
      text(offer.energy_storage) ||
      text(result.energyStorage),
    url:
      data.customMode === true || form.customMode === true
        ? text(custom.catalogCardUrl)
        : "",
  };
}
export async function soldStorageCard(actor: GrantActor, c: AttachmentCase) {
  if (!c.source_sale_id)
    throw new GrantError(
      "Najpierw wybierz sprzedaż źródłową lub dodaj kartę produktu z pliku.",
      422,
    );
  const sale = await actor.db
    .from("sales")
    .select("offer_snapshot")
    .eq("id", c.source_sale_id)
    .eq("client_id", c.client_id)
    .maybeSingle();
  if (sale.error || !sale.data)
    throw new GrantError("Nie można odczytać sprzedaży źródłowej.", 404);
  const ref = storageReference(sale.data.offer_snapshot);
  let url = ref.url,
    name = ref.name;
  if (!url && ref.code && ref.code !== "none" && ref.code !== "Brak") {
    const row = await actor.db
      .from("storages")
      .select("name,display_name,catalog_card_url")
      .eq("code", ref.code)
      .maybeSingle();
    if (row.error)
      throw new GrantError("Nie można odczytać katalogu magazynów.", 503);
    if (row.data) {
      url = text(row.data.catalog_card_url);
      name = text(row.data.display_name) || text(row.data.name);
    }
  }
  if (!url && ref.name && ref.name !== "Brak") {
    const matches = await Promise.all(
      ["name", "display_name"].map((field) =>
        actor.db
          .from("storages")
          .select("code,name,display_name,catalog_card_url")
          .eq(field, ref.name)
          .limit(2),
      ),
    );
    if (matches.some((r) => r.error))
      throw new GrantError("Nie można odczytać katalogu magazynów.", 503);
    const rows = [
      ...new Map(
        matches.flatMap((r) => r.data || []).map((r) => [r.code, r]),
      ).values(),
    ];
    if (rows.length === 1) {
      url = text(rows[0].catalog_card_url);
      name = text(rows[0].display_name) || text(rows[0].name);
    }
  }
  if (!url)
    throw new GrantError(
      "Sprzedany magazyn nie ma przypisanej karty katalogowej. Dodaj plik PDF ręcznie lub uzupełnij katalog sprzętu.",
      422,
    );
  const drive = await GrantOneDrive.connect();
  return { bytes: await drive.catalogPdf(url), name };
}
