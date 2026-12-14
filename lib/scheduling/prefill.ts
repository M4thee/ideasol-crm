import { getInstallationOrderScope } from "../installationOrderScope";
import type { Job } from "./model";

type Fields = Record<string, unknown>;
function object(v: unknown): Fields {
  return v && typeof v === "object" ? (v as Fields) : {};
}
const first = (...values: unknown[]) =>
  String(
    values.find((v) =>
      typeof v === "string" ? v.trim() : typeof v === "number" && v > 0,
    ) ?? "",
  ).trim();
const number = (...values: unknown[]) =>
  Number(first(...values).replace(",", "."));

export function installationJob(
  sale: Fields,
  items: { key: string; label: string; detail: string }[],
): Job {
  const c = object(sale.customer_data);
  const offer = object(sale.offer_snapshot);
  const data = object(offer.offer_data);
  const result = object(data.result);
  const form = object(data.form);
  const address = first(
    c.installation_address,
    c.installationAddress,
    c.mounting_address,
  ).match(/(\d{2}-\d{3})\s+([^,\n]+)$/);
  const same =
    (c.installation_same_as_contract ??
      sale.installation_same_as_contract ??
      c.installationSameAsContract) === true;
  const { hasPv, hasStorage } = getInstallationOrderScope(sale);
  const kw =
    number(
      offer.pv_power_kw,
      offer.pvPowerKw,
      result.pvPowerKw,
      result.pv_power_kw,
      form.pvPowerKw,
    ) ||
    (number(offer.panel_count, form.panelCount, result.panelCount) *
      number(offer.panel_power_wp, form.panelPowerWp, result.panelPowerWp)) /
      1000;
  const construction = items.find((i) => i.key === "construction")?.detail;
  const storagePlace = first(
    c.storageInstallationPlace,
    c.storage_installation_place,
    c.storageMount,
  );
  const equipment = items
    .filter(
      (i) =>
        i.key === "inverter" ||
        (hasPv && i.key === "panels") ||
        (hasStorage && i.key === "energy_storage"),
    )
    .filter((i) => !i.detail.includes("Brak / nie dotyczy"))
    .map((i) => i.label + ": " + i.detail);
  return {
    postalCode: first(
      c.installation_postal_code,
      c.installationPostalCode,
      c.mountingPostalCode,
      sale.installation_postal_code,
      address?.[1],
      same && c.contract_postal_code,
      same && sale.contract_postal_code,
      same && c.contractPostalCode,
    ).replace(/^(\d{2})(\d{3})$/, "$1-$2"),
    city: first(
      c.installation_city,
      c.installationCity,
      c.mountingCity,
      sale.installation_city,
      address?.[2],
      same && c.contract_city,
      same && sale.contract_city,
      same && c.contractCity,
    ),
    pv: hasPv && kw > 0 ? String(Number(kw.toFixed(4))).replace(".", ",") : "",
    hasStorage,
    equipment: equipment.join("\n"),
    mounting: [
      hasPv &&
        construction &&
        !construction.includes("Brak / nie dotyczy") &&
        construction,
      hasStorage && storagePlace,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
