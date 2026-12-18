import { getSaleInstallationCount } from "../installationCount";
import { saleDeviceNames } from "../scheduling/prefill";
import {
  cents,
  decimal,
  defaultNotes,
  emptyLine,
  rates,
  type InvoiceDraft,
  type Line,
} from "./model";

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});
const text = (...values: unknown[]) =>
  String(
    values.find((v) =>
      typeof v === "string" ? !!v.trim() : typeof v === "number",
    ) ?? "",
  ).trim();
const join = (...v: string[]) => v.filter(Boolean).join(" ");
function street(c: Row, s: Row, prefix: string) {
  const field = (k: string) => text(c[prefix + k], s[prefix + k]);
  return [
    join(field("street"), field("building_number")),
    join(field("postal_code"), field("city")),
  ]
    .filter(Boolean)
    .join(", ");
}
const numberText = (v: unknown) => text(v).replace(".", ",");
export function invoiceDefaults(s: Row, today: string) {
  const c = obj(s.customer_data),
    o = obj(s.offer_snapshot),
    data = obj(o.offer_data),
    result = obj(data.result ?? o.result),
    form = obj(data.form ?? o.form),
    per = obj(data.perInstallation);
  const contract = text(s.contract_number, c.contract_number);
  const address = text(c.contract_address, street(c, s, "contract_"));
  const installationAddress = text(
    c.installation_address,
    street(c, s, "installation_"),
    (c.installation_same_as_contract ?? s.installation_same_as_contract) ===
      true
      ? address
      : "",
  );
  const count = getSaleInstallationCount(s),
    devices = saleDeviceNames(s);
  const rate = text(
    o.vat_rate,
    o.vatRate,
    result.vatRate,
    result.vat_rate,
    data.vatRate,
    c.vatRate,
  )
    .replace("%", "")
    .trim();
  const vat = rates.some((r) => r === rate) ? rate : "";
  const lines: Line[] = [];
  const legacy = obj(data.contractBreakdown ?? result.contractBreakdown);
  function append(key: string, name: string, qty = count) {
    const value = cents(
      c["contract_" + key + "_gross_after_discount"] ??
        c["contract_" + key + "_gross"] ??
        obj(legacy[key === "additional_services" ? "additionalServices" : key])
          .grossAfterDiscount,
    );
    if (value && value > 0)
      lines.push({
        name,
        quantity: String(qty),
        unit: "szt.",
        gross: decimal(value),
        vat,
      });
  }
  const kw = numberText(
    per.pvPowerKw ?? (Number(o.pv_power_kw ?? result.pvPowerKw) / count || ""),
  );
  const capacity = numberText(
    per.storageCapacityKwh ?? (Number(result.storageCapacityKwh) / count || ""),
  );
  const inverterPower = numberText(
    result.inverterPowerKw ??
      o.inverter_power_kw ??
      form.inverterPowerKw ??
      data.inverterPowerKw,
  );
  const inverter = text(
    typeof result.inverter === "string" && result.inverter !== "auto"
      ? result.inverter
      : "",
    devices.inverter,
    o.inverter_name,
    result.inverter,
    form.selectedInverterName,
  ).replace(/^\d+ szt\. · /, "");
  const storage = text(
    typeof result.energyStorage === "string" ? result.energyStorage : "",
    devices.energy_storage,
    o.energy_storage,
    result.energyStorage,
  ).replace(/^\d+ szt\. · /, "");
  const ems = [
    c.with_ems,
    result.withEms,
    result.hasEms,
    form.withEms,
    form.hasEms,
    form.includeEms,
    data.withEms,
  ].includes(true);
  append(
    "pv",
    "Instalacja fotowoltaiczna o mocy " +
      (kw
        ? Number(kw.replace(",", ".")).toFixed(2).replace(".", ",")
        : "[moc]") +
      " kWp wraz z montażem",
  );
  if (
    !(
      c.client_has_own_hybrid_inverter ??
      form.clientHasOwnHybridInverter ??
      result.clientHasOwnHybridInverter
    )
  )
    append(
      "inverter",
      join(
        "Inwerter hybrydowy",
        inverter || "[model]",
        inverterPower ? inverterPower + " kW" : "",
        ems ? "z wbudowanym EMS" : "",
        "wraz z montażem i uruchomieniem",
      ),
    );
  append(
    "storage",
    join(
      "Magazyn energii",
      storage || "[model]",
      /kwh/i.test(storage) ? "" : (capacity || "[pojemność]") + " kWh",
      form.hasBackup === false ||
        result.hasBackup === false ||
        result.withBackup === false
        ? ""
        : "z funkcją pracy wyspowej",
      "wraz z montażem",
    ),
  );
  append("additional_services", "Usługi dodatkowe zgodnie z umową", 1);
  const draft: InvoiceDraft = {
    kind: "advance",
    mode: "paid",
    contract,
    buyer: text(c.company_name, c.full_name, c.name, s.customer_full_name),
    secondBuyer: text(c.second_client_name),
    address,
    nip: text(c.nip),
    bankId: s.is_incognito === true ? "bnp" : "mbank",
    method: text(c.payment_method, s.payment_method, "przelew")
      .replace(/^cash$/, "gotówka")
      .replace(/^transfer$/, "przelew"),
    paymentId: "",
    sourceId: "",
    issueDate: today,
    saleDate: today,
    dueDate: text(c.deposit_due_date),
    amount: decimal(cents(s.deposit_amount ?? c.deposit_amount) ?? 0),
    reason: "",
    notes: defaultNotes(contract, installationAddress),
    lines: lines.length ? lines : [emptyLine(vat)],
  };
  return { defaults: draft, installationAddress };
}
