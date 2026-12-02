import { readFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { storageSerials, validateGrantData, type GrantData } from "./pme2";

export const GRANT_DOCUMENTS = [
  { id: "dnsh", name: "Oświadczenie DNSH", fileName: "01-DNSH.docx" },
  {
    id: "protokol",
    name: "Protokół odbioru",
    fileName: "02-Protokol-odbioru.docx",
  },
  {
    id: "pelnomocnictwo",
    name: "Pełnomocnictwo",
    fileName: "03-Pelnomocnictwo.docx",
  },
] as const;
export type GrantDocument = {
  id: string;
  name: string;
  fileName: string;
  bytes: Buffer;
  mimeType: string;
};
function xml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function date(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.split("-").reverse().join(".")
    : value;
}
function yesNo(value: string) {
  return value === "yes" ? "TAK" : value === "no" ? "NIE" : "";
}

export function grantDocumentValues(d: GrantData) {
  const v: Record<string, string> = { ...d };
  const set = d.storageType === "set",
    storage = d.storageType === "storage",
    heat = d.heatIncluded === "yes";
  v.fullName = `${d.firstName} ${d.lastName}`;
  v.signingPlaceDate = `${d.signingCity}, ${date(d.signingDate)}`;
  v.bankAccount = d.bankAccount.replace(/\s/g, "");
  for (const [field, mark] of [
    ["noStreet", "noStreetMark"],
    ["noBuilding", "noBuildingMark"],
    ["noApartment", "noApartmentMark"],
  ])
    v[mark] = d[field] === "yes" ? "[X]" : "[ ]";
  if (d.noStreet === "yes") v.street = "";
  if (d.noBuilding === "yes") v.buildingNumber = "";
  else v.plotNumber = "";
  if (d.noApartment === "yes") v.apartmentNumber = "";
  v.scopeSet = set ? "TAK" : "NIE";
  v.scopeStorage = storage ? "TAK" : "NIE";
  v.scopeHeat = heat ? "TAK" : "NIE";
  v.selfInstallationAnswer = " " + yesNo(d.selfInstallation);
  v.contractorName = d.selfInstallation === "no" ? d.contractorName : "";
  v.contractorAddress = d.selfInstallation === "no" ? d.contractorAddress : "";
  v.contractorNipLabel =
    d.selfInstallation === "no" ? `NIP: ${d.contractorNip}` : "";
  const fields: Record<string, string> = {
    Cost: "storageCost",
    InstallDate: "storageInstallDate",
    ConnectionDate: "connectionDate",
    Capacity: "storageCapacity",
    Power: "storagePower",
    ModuleCount: "moduleCount",
    Country: "storageCountry",
    Manufacturer: "storageManufacturer",
    Model: "storageModel",
  };
  for (const [prefix, active] of [
    ["set", set],
    ["storage", storage],
  ] as const) {
    for (const [suffix, key] of Object.entries(fields))
      v[prefix + suffix] = active
        ? suffix.endsWith("Date")
          ? date(d[key])
          : d[key]
        : "";
    v[prefix + "Island"] = active ? yesNo(d.islandMode) : "";
    for (let n = 1; n <= 30; n++)
      v[prefix + "Serial" + n] = active ? storageSerials(d)[n - 1] || "" : "";
  }
  for (const field of [
    "inverterCountry",
    "inverterManufacturer",
    "inverterModel",
    "inverterSerial",
    "oldInverterSerial",
  ])
    v[field] = set ? d[field] : "";
  for (const field of [
    "heatCost",
    "heatCapacity",
    "heatClass",
    "heatManufacturer",
    "heatCountry",
    "heatModel",
    "heatSerial",
    "heatInstallDate",
  ])
    v[field] = heat ? (field.endsWith("Date") ? date(d[field]) : d[field]) : "";
  v.heatPower = heat && ["6", "7"].includes(d.heatType) ? d.heatPower : "";
  v.heatAutoconsumption = heat ? yesNo(d.heatAutoconsumption) : "";
  for (let n = 1; n <= 7; n++)
    v["heatType" + n] = heat && d.heatType === String(n) ? " [X]" : "";
  for (const [prefix, active] of [
    ["storage", storage],
    ["heat", heat],
  ] as const) {
    v[prefix + "Contractor"] =
      active && d.selfInstallation === "no"
        ? `[X] Podmiot trzeci – NIP ${d.contractorNip}`
        : "Podmiot trzeci – NIP";
    v[prefix + "Self"] =
      (active && d.selfInstallation === "yes" ? "[X] " : "") +
      "Montaż samodzielny";
  }
  for (const key of [
    "emsInverter",
    "emsController",
    "emsExternal",
    "cyberInformed",
    "etsiInformed",
  ])
    v[key] = yesNo(d[key]);
  if (d.emsExternal !== "yes") {
    v.emsManufacturer = "";
    v.emsName = "";
  }
  return v;
}

export function fillGrantTemplate(template: Uint8Array, data: GrantData) {
  const parts = unzipSync(template);
  let doc = strFromU8(parts["word/document.xml"]);
  // The official template has ten serial rows. Extend its existing row pattern when necessary.
  for (const prefix of ["set", "storage"] as const) {
    const active = data.storageType === (prefix === "set" ? "set" : "storage");
    const count = active ? storageSerials(data).length : 0;
    const rows = doc.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
    const last = rows.find((row) => row.includes(`{{${prefix}Serial10}}`));
    let extra = "";
    if (last && count > 10)
      for (let n = 11; n <= count; n++)
        extra += last
          .replace(`{{${prefix}Serial10}}`, `{{${prefix}Serial${n}}}`)
          .replace(/>1\.10\.10</g, `>1.10.${n}<`)
          .replace(/>10\.10</g, `>10.${n}<`)
          .replace(/>10\. Numer seryjny</g, `>${n}. Numer seryjny<`);
    doc = doc.replace(`<!--EXTRA_${prefix}_SERIAL_ROWS-->`, extra);
  }
  const values = grantDocumentValues(data);
  doc = doc.replace(/\{\{([A-Za-z0-9]+)\}\}/g, (_match, key: string) => {
    if (!(key in values))
      throw new Error(`Brak mapowania pola dokumentu: ${key}`);
    return xml(values[key] || "");
  });
  parts["word/document.xml"] = strToU8(doc);
  return Buffer.from(zipSync(parts));
}

export async function generateGrantDocuments(
  data: GrantData,
): Promise<GrantDocument[]> {
  if (Object.keys(validateGrantData(data)).length)
    throw new Error("Uzupełnij poprawnie dane przed generowaniem dokumentów.");
  return Promise.all(
    GRANT_DOCUMENTS.map(async (d) => ({
      ...d,
      bytes: fillGrantTemplate(
        await readFile(
          path.join(process.cwd(), "assets/grants/pme2", `${d.id}.docx`),
        ),
        data,
      ),
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })),
  );
}
