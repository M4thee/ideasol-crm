import { getInstallationOrderScope } from "../installationOrderScope";
import { equipmentKeys, type Equipment, type Job } from "./model";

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

// The snapshot already covers every set in the contract. Keep internal costs off the portal.
function suggestions(sale: Fields, hasPv: boolean, hasStorage: boolean) {
  const offer = object(sale.offer_snapshot);
  const data = object(offer.offer_data);
  const result = object(data.result);
  const financial = object(sale.financial_data);
  const rows = [
    result.breakdown,
    object(object(data.form).result).breakdown,
    object(offer.result).breakdown,
    offer.breakdown,
    financial.breakdown,
    object(sale.customer_data).breakdown,
  ].find(Array.isArray);
  const cents = (value: unknown) => {
    const raw = String(value ?? "")
      .replace(/\s/g, "")
      .replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(raw)) return null;
    const amount = Math.round(Number(raw) * 100);
    return Number.isSafeInteger(amount) ? amount : null;
  };
  const cost = (label: string, fallback?: unknown) => {
    const row = rows?.find((item) => {
      const title = String(object(item).label ?? "").trim();
      return (
        title === label ||
        (label === "Panele" && /^Panele \(\d+ szt\.\)$/.test(title))
      );
    });
    return cents(row ? (row.value ?? row.net ?? row.costNet) : fallback);
  };
  const pv = hasPv ? cost("Montaż PV", result.pvInstallationNet) : 0;
  const storage = hasStorage
    ? cost("Montaż ME", result.storageInstallationNet)
    : 0;
  const wiring = cost("Okablowanie", result.wiringCostNet);
  const protections = cost("Zabezpieczenia", result.protectionsCostNet);
  const total = cents(
    sale.installation_cost_net ??
      financial.installation_cost_net ??
      financial.installationCostNet ??
      offer.installationCostNet ??
      result.installationCostNet,
  );
  return {
    suggestedRate:
      pv !== null && storage !== null && pv + storage > 0
        ? pv + storage
        : total || null,
    suggestedRefunds: {
      panels: hasPv ? cost("Panele", result.panelCostNet) : null,
      inverter: cost("Falownik", result.inverterCostNet),
      energy_storage: hasStorage
        ? cost("Magazyn energii", result.storageCostNet)
        : null,
      construction: hasPv ? cost("Konstrukcja / dach / grunt") : null,
      materials:
        wiring !== null && protections !== null ? wiring + protections : null,
    },
  };
}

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
  const ownInverter =
    (c.client_has_own_hybrid_inverter ??
      result.clientHasOwnHybridInverter ??
      form.clientHasOwnHybridInverter) === true;
  const equipment: Equipment = {};
  for (const key of equipmentKeys) {
    if (key === "energy_storage" && !hasStorage) continue;
    if ((key === "panels" || key === "construction") && !hasPv) continue;
    const value =
      key === "materials"
        ? "Okablowanie i zabezpieczenia"
        : items.find((item) => item.key === key)?.detail || "";
    const detail = /Brak \/ nie dotyczy|^(?:\d+ szt\. · )?auto$/i.test(value)
      ? ""
      : value;
    if (key === "inverter" && ownInverter) {
      equipment[key] = {
        detail: detail || "Falownik hybrydowy klienta",
        source: "client",
      };
    } else if (key !== "inverter" || detail || hasPv) {
      equipment[key] = { detail, source: "ideasol" };
    }
  }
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
    hasPv,
    pv: hasPv && kw > 0 ? String(Number(kw.toFixed(4))).replace(".", ",") : "",
    hasStorage,
    equipment,
    ...suggestions(sale, hasPv, hasStorage),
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
