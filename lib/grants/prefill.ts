import { normalizeGrantData, grantFolderName, type GrantData } from "./pme2";
import { getSaleInstallationCount } from "../installationCount";
import { OSD_OPTIONS } from "../ppeValidation";
type Row = Record<string, unknown>;
const record = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const text = (...values: unknown[]) => {
  const v = values.find(
    (v) =>
      (typeof v === "string" && v.trim()) ||
      (typeof v === "number" && Number.isFinite(v)),
  );
  return v === undefined ? "" : String(v).trim();
};
const join = (...v: string[]) => v.filter(Boolean).join(" ");
export type GrantContractCosts = {
  installationCount: number;
  storageGross: string;
  inverterGross: string;
};
export type GrantAddressChoice = {
  id: string;
  label: string;
  value: string;
  location: GrantData;
};
const emptyAddress = () => ({ street: "", building: "", postal: "", city: "" });
function parseAddress(raw: string) {
  const match = raw.match(
    /^(.+?)\s+(\d[\w/.-]*),?\s+(\d{2}-\d{3})\s+([^,]+)$/u,
  );
  return match
    ? { street: match[1], building: match[2], postal: match[3], city: match[4] }
    : null;
}
function addressLocation(address: ReturnType<typeof emptyAddress>): GrantData {
  const building = address.building.match(/^([^/]+)\/([^/]+)$/);
  return {
    street: address.street,
    city: address.city,
    postalCode: address.postal,
    buildingNumber: building ? building[1] : address.building,
    apartmentNumber: building ? building[2] : "",
    noStreet: address.street ? "no" : "",
    noBuilding: address.building ? "no" : "",
    noApartment: building ? "no" : address.building ? "yes" : "",
    plotNumber: "",
    postOffice: "",
    province: "",
    county: "",
    commune: "",
  };
}
export function editedGrantAddress(value: string) {
  return addressLocation(parseAddress(value) || emptyAddress());
}
/** Currency is added in cents; blank/invalid components never become a zero price. */
export function grantContractCost(
  storageType: string,
  costs?: GrantContractCosts | null,
): string | null {
  if (
    !costs ||
    costs.installationCount !== 1 ||
    !["set", "storage"].includes(storageType)
  )
    return null;
  const cents = (raw: string) => {
    const value = raw.replace(/\s/g, "").replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ""] = value.split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(amount) ? amount : null;
  };
  const storage = cents(costs.storageGross),
    inverter = cents(costs.inverterGross);
  if (storage === null || (storageType === "set" && inverter === null))
    return "";
  const total = storage + (storageType === "set" ? inverter! : 0);
  return Number.isSafeInteger(total) ? String(total / 100) : "";
}
export function applyGrantContractCost(
  data: GrantData,
  costs?: GrantContractCosts | null,
): GrantData {
  if (data.storageCostMode === "manual") return data;
  const cost = grantContractCost(data.storageType, costs);
  return cost === null ? data : { ...data, storageCost: cost };
}
/** Use recorded sale data first. Never substitute a different person's identity or an installer/company bank account. */
export function prefillGrant(client: Row, sale: Row | null = null) {
  const s = sale || {},
    c = record(s.customer_data),
    o = record(s.offer_snapshot),
    od = record(o.offer_data),
    result = record(od.result || o.result),
    form = record(od.form || o.form),
    per = record(od.perInstallation || o.perInstallation),
    perResult = record(per.result);
  const count = getSaleInstallationCount(s),
    warnings: string[] = [];
  const fullName = text(
      c.full_name,
      c.name,
      s.customer_full_name,
      client.full_name,
    ),
    names = fullName.split(/\s+/);
  // IdeaSign edits display addresses without replacing the original structured sale columns.
  // Treat each address as one source so a newer address cannot inherit stale components.
  const fromFields = (row: Row, prefix: string) => ({
    street: text(row[prefix + "street"]),
    building: text(row[prefix + "building_number"], row[prefix + "building"]),
    postal: text(row[prefix + "postal_code"], row[prefix + "postal"]),
    city: text(row[prefix + "city"]),
  });
  const hasAddress = (value: ReturnType<typeof emptyAddress>) =>
    Object.values(value).some(Boolean);
  const addressText = (value: ReturnType<typeof emptyAddress>) =>
    join(value.street, value.building, value.postal, value.city);
  const rawContract = text(c.contract_address);
  const contractSource =
    [
      fromFields(c, "contract_"),
      fromFields(s, "contract_"),
      fromFields(client, ""),
    ].find(hasAddress) || emptyAddress();
  const contract = rawContract
    ? parseAddress(rawContract) || emptyAddress()
    : contractSource;
  const contractAddress = rawContract || addressText(contract);
  const explicitInstallation =
    [fromFields(c, "installation_"), fromFields(s, "installation_")].find(
      hasAddress,
    ) || emptyAddress();
  const rawFromSale = text(c.installation_address),
    same = c.installation_same_as_contract ?? s.installation_same_as_contract;
  const useContract =
    !rawFromSale &&
    (same === true || (!hasAddress(explicitInstallation) && same !== false));
  const installation = rawFromSale
    ? parseAddress(rawFromSale) || emptyAddress()
    : useContract
      ? { ...contract }
      : { ...explicitInstallation };
  const rawInstallation =
    rawFromSale || (useContract ? contractAddress : addressText(installation));
  if (rawInstallation && !hasAddress(installation))
    warnings.push(
      "Sprzedaż zawiera adres montażu w jednym polu. Sprawdź jego podział na ulicę, numer, kod i miejscowość.",
    );
  const building = installation.building.match(/^([^/]+)\/([^/]+)$/),
    osd = text(c.osd_operator),
    capacity = text(
      count > 1 ? perResult.storageCapacityKwh : result.storageCapacityKwh,
    );
  const energy = text(result.energyStorage, o.energy_storage, o.storage_name),
    inverter = text(
      result.inverter,
      o.inverter,
      o.inverter_name,
      form.selectedInverterName,
    );
  const hasStorage = energy && !/^(brak|none)$/i.test(energy);
  const own =
    c.client_has_own_hybrid_inverter ??
    form.clientHasOwnHybridInverter ??
    result.clientHasOwnHybridInverter;
  const storageType = hasStorage
    ? own === true
      ? "storage"
      : inverter && !/^(brak|none)$/i.test(inverter)
        ? "set"
        : ""
    : "";
  const storagePrice = text(
      c.contract_storage_gross_after_discount,
      c.contract_storage_gross,
    ),
    inverterPrice = text(
      c.contract_inverter_gross_after_discount,
      c.contract_inverter_gross,
    );
  const contractCosts: GrantContractCosts = {
    installationCount: count,
    storageGross: storagePrice,
    inverterGross: inverterPrice,
  };
  const storageCost = grantContractCost(storageType, contractCosts) ?? "";
  if (count > 1)
    warnings.push(
      "Sprzedaż obejmuje kilka instalacji. Sprawdź adres, PPE i dane urządzeń dla tej inwestycji. Nie przenosimy łącznych kwot do kosztu jednej instalacji.",
    );
  if (c.second_client_name)
    warnings.push(
      "Umowa ma drugiego klienta. Potwierdź, kto jest wnioskodawcą — danych obu osób nie łączymy.",
    );
  const data = normalizeGrantData({
    firstName: text(c.first_name, names[0]),
    lastName: text(c.last_name, names.slice(1).join(" ")),
    identityType: text(c.pesel, s.customer_pesel, client.pesel) ? "pesel" : "",
    identityNumber: text(c.pesel, s.customer_pesel, client.pesel),
    email: text(c.email, s.customer_email, client.email),
    phone: text(c.phone, s.customer_phone, client.phone),
    clientAddress: contractAddress,
    correspondenceAddress: text(c.correspondence_address, contractAddress),
    installationAddress: rawInstallation,
    street: installation.street,
    buildingNumber: building ? building[1] : installation.building,
    apartmentNumber: building ? building[2] : "",
    postalCode: installation.postal,
    city: installation.city,
    province: text(
      c.installation_province,
      !sale ? client.province : undefined,
    ),
    county: text(c.installation_county),
    commune: text(c.installation_commune),
    noStreet: installation.street ? "no" : "",
    noBuilding: installation.building ? "no" : "",
    noApartment: building ? "no" : installation.building ? "yes" : "",
    ppe: text(c.ppe_number),
    osdName: OSD_OPTIONS.find((x) => x.value === osd)?.label || osd,
    storageType,
    storageModel: hasStorage ? energy : "",
    inverterModel: storageType === "set" ? inverter : "",
    storageCapacity: hasStorage ? capacity : "",
    storageCost,
  });
  return {
    data,
    warnings,
    source: {
      saleId: text(s.id),
      saleFolderName: sale ? grantFolderName(sale) : "",
      saleNumber: text(
        s.contract_number,
        s.sale_public_id,
        s.public_sale_id,
        s.sale_number,
        s.public_id,
      ),
      installationCount: count,
      contractCosts: sale ? contractCosts : null,
      addressChoices: [
        {
          id: "contract",
          label: "Adres klienta z umowy",
          value: contractAddress,
          location: addressLocation(contract),
        },
        {
          id: "installation",
          label: "Adres montażu z umowy",
          value: rawInstallation,
          location: {
            ...addressLocation(installation),
            province: data.province,
            county: data.county,
            commune: data.commune,
          },
        },
        {
          id: "correspondence",
          label: "Adres korespondencyjny z umowy",
          value: text(c.correspondence_address),
          location: editedGrantAddress(text(c.correspondence_address)),
        },
      ].filter((option) => option.value) satisfies GrantAddressChoice[],
      plannedInstallationDate: text(s.installation_date),
      copiedFields: Object.keys(data).filter((k) => data[k]),
    },
  };
}
export function mergeMissingGrantData(current: GrantData, incoming: GrantData) {
  return Object.fromEntries(
    Object.keys(incoming).map((k) => [
      k,
      current[k]?.trim() ? current[k] : incoming[k],
    ]),
  );
}
