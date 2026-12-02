export const GRANT_PROGRAMS = [
  {
    id: "pme2",
    name: "PME2",
    description:
      "Przydomowe Magazyny Energii — część 2 (Fundusz Modernizacyjny)",
  },
] as const;
export const GRANT_CONTRACTOR = {
  contractorName: "IDEASOL SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ",
  contractorAddress: "ZŁOTA 23/101, 25-015 KIELCE",
  contractorNip: "9592095104",
} as const;
export type GrantData = Record<string, string>;
export type GrantField = {
  key: string;
  label: string;
  type?: "text" | "email" | "tel" | "date" | "number" | "textarea" | "select";
  required?: boolean;
  readonly?: boolean;
  hidden?: boolean;
  options?: readonly (readonly [string, string])[];
  hint?: string;
  when?: (data: GrantData) => boolean;
  max?: number;
};
const yesNo = [
  ["yes", "Tak"],
  ["no", "Nie"],
] as const;
const storage = (d: GrantData) =>
  d.storageType === "set" || d.storageType === "storage";
const set = (d: GrantData) => d.storageType === "set";
const heat = (d: GrantData) => d.heatIncluded === "yes";
const contractor = (d: GrantData) => d.selfInstallation === "no";
export const PME2_SECTIONS: {
  id: string;
  title: string;
  description?: string;
  fields: GrantField[];
}[] = [
  {
    id: "applicant",
    title: "Wnioskodawca",
    fields: [
      { key: "firstName", label: "Imię", required: true, max: 50 },
      { key: "lastName", label: "Nazwisko", required: true, max: 80 },
      {
        key: "identityType",
        label: "Dokument identyfikacyjny",
        type: "select",
        required: true,
        options: [
          ["pesel", "PESEL"],
          ["passport", "Paszport — osoba bez PESEL"],
        ],
      },
      {
        key: "identityNumber",
        label: "PESEL / numer paszportu",
        required: true,
        max: 30,
      },
      {
        key: "email",
        label: "E-mail klienta",
        type: "email",
        required: true,
        max: 150,
      },
      {
        key: "phone",
        label: "Telefon klienta — hasło SMS-em",
        type: "tel",
        required: true,
        max: 30,
      },
      {
        key: "bankAccount",
        label: "Rachunek bankowy wnioskodawcy",
        required: true,
        hint: "Polski numer rachunku: 26 cyfr, opcjonalnie z prefiksem PL.",
        max: 40,
      },
    ],
  },
  {
    id: "addresses",
    title: "Adres klienta i adres do korespondencji",
    description:
      "Wybierz adres zapisany w umowie. Opcja „Edytuj” pozwala wprowadzić poprawkę.",
    fields: [
      {
        key: "clientAddress",
        label: "Adres klienta / umowy",
        type: "textarea",
        max: 500,
      },
      {
        key: "correspondenceAddress",
        label: "Adres do korespondencji",
        type: "textarea",
        max: 500,
      },
      {
        key: "installationAddress",
        label: "Adres montażu",
        type: "textarea",
        max: 500,
        hint: "Dane poniżej muszą odpowiadać temu adresowi — to one trafią do załączników.",
      },
    ],
  },
  {
    id: "location",
    title: "Miejsce inwestycji",
    fields: [
      ...[
        ["province", "Województwo"],
        ["county", "Powiat"],
        ["commune", "Gmina"],
        ["city", "Miejscowość"],
      ].map(([key, label]) => ({ key, label, required: true, max: 70 })),
      {
        key: "noStreet",
        label: "Brak nazwy ulicy w miejscowości",
        type: "select",
        options: yesNo,
        required: true,
      },
      {
        key: "street",
        label: "Ulica",
        required: true,
        when: (d) => d.noStreet === "no",
        max: 80,
      },
      {
        key: "noBuilding",
        label: "Brak numeru domu — numer działki",
        type: "select",
        options: yesNo,
        required: true,
      },
      {
        key: "buildingNumber",
        label: "Numer domu",
        required: true,
        when: (d) => d.noBuilding === "no",
        max: 20,
      },
      {
        key: "plotNumber",
        label: "Numer działki",
        required: true,
        when: (d) => d.noBuilding === "yes",
        max: 40,
      },
      {
        key: "noApartment",
        label: "Brak numeru lokalu",
        type: "select",
        options: yesNo,
        required: true,
      },
      {
        key: "apartmentNumber",
        label: "Numer lokalu",
        required: true,
        when: (d) => d.noApartment === "no",
        max: 15,
      },
      { key: "postalCode", label: "Kod pocztowy", required: true, max: 6 },
      { key: "postOffice", label: "Poczta", required: true, max: 70 },
    ],
  },
  {
    id: "osd",
    title: "Dane z OSD",
    description:
      "Operator i PPE są pobierane z umowy. Uzupełnij datę przyłączenia wymaganą we wzorze protokołu.",
    fields: [
      {
        key: "osdName",
        label: "Operator sieci dystrybucyjnej",
        required: true,
        max: 100,
      },
      { key: "ppe", label: "Numer PPE", required: true, max: 40 },
      {
        key: "osdDocumentNumber",
        label: "Numer zaświadczenia OSD",
        max: 100,
        hidden: true,
        when: () => false,
      },
      {
        key: "osdDocumentDate",
        hidden: true,
        when: () => false,
        label: "Data zaświadczenia OSD",
        type: "date",
      },
      {
        key: "connectionDate",
        label: "Data przyłączenia magazynu według OSD",
        type: "date",
        required: true,
        when: storage,
      },
    ],
  },
  {
    id: "scope",
    title: "Zakres prac",
    description:
      "Wykonawca: IdeaSol Sp. z o.o., ul. Złota 23/101, 25-015 Kielce, NIP 9592095104. Dane i pieczątki są uzupełniane automatycznie.",
    fields: [
      {
        key: "storageType",
        label: "Magazynowanie energii",
        type: "select",
        required: true,
        options: [
          ["set", "Zestaw magazyn + falownik (ME-F/U)"],
          ["storage", "Sam magazyn energii (ME)"],
          ["none", "Bez magazynu energii"],
        ],
      },
      {
        key: "heatIncluded",
        label: "Magazyn ciepła (MC)",
        type: "select",
        required: true,
        options: yesNo,
      },
      {
        key: "selfInstallation",
        label: "Montaż wykonany samodzielnie przez wnioskodawcę",
        type: "select",
        required: true,
        options: yesNo,
      },
      {
        key: "contractorName",
        hidden: true,
        readonly: true,
        label: "Pełna nazwa wykonawcy",
        required: true,
        when: contractor,
        max: 140,
      },
      {
        key: "contractorAddress",
        hidden: true,
        readonly: true,
        label: "Adres wykonawcy",
        required: true,
        when: contractor,
        max: 180,
      },
      {
        key: "contractorNip",
        hidden: true,
        readonly: true,
        label: "NIP wykonawcy",
        required: true,
        when: contractor,
        max: 15,
      },
    ],
  },
  {
    id: "storage",
    title: "Magazyn energii",
    fields: [
      {
        key: "storageCostMode",
        label: "Źródło kwoty",
        hidden: true,
        options: [
          ["contract", "Z umowy"],
          ["manual", "Ręcznie zatwierdzona"],
        ],
      },
      ...[
        ["storageCost", "Koszt kwalifikowany brutto (zł)"],
        ["storageCapacity", "Pojemność nominalna (kWh)"],
        ["storagePower", "Moc (kW)"],
        ["moduleCount", "Liczba modułów"],
      ].map(([key, label]) => ({
        key,
        label,
        type: "number" as const,
        required: true,
        when: storage,
      })),
      {
        key: "storageInstallDate",
        label: "Data zakończenia montażu",
        type: "date",
        required: true,
        when: storage,
      },
      ...[
        ["storageCountry", "Kraj pochodzenia"],
        ["storageManufacturer", "Producent"],
        ["storageModel", "Dokładny model z karty produktu"],
      ].map(([key, label]) => ({
        key,
        label,
        required: true,
        when: storage,
        max: 100,
      })),
      {
        key: "storageSerials",
        label: "Numery seryjne wszystkich modułów",
        type: "textarea",
        required: true,
        when: storage,
        max: 4000,
        hint: "Jeden numer w wierszu. Liczba numerów musi odpowiadać liczbie modułów.",
      },
      {
        key: "islandMode",
        label: "Instalacja posiada system pracy wyspowej",
        type: "select",
        options: yesNo,
        required: true,
        when: storage,
      },
    ],
  },
  {
    id: "inverter",
    title: "Falownik hybrydowy / urządzenie tożsame",
    fields: [
      ["inverterCountry", "Kraj pochodzenia"],
      ["inverterManufacturer", "Producent"],
      ["inverterModel", "Model"],
      ["inverterSerial", "Numer seryjny"],
      [
        "oldInverterSerial",
        "Numer seryjny falownika zdemontowanego / pozostałego",
      ],
    ].map(([key, label]) => ({
      key,
      label,
      required: true,
      when: set,
      max: 100,
    })),
  },
  {
    id: "heat",
    title: "Magazyn ciepła",
    fields: [
      {
        key: "heatType",
        label: "Rodzaj magazynu ciepła",
        type: "select",
        required: true,
        when: heat,
        options: [
          ["1", "Zasobnik CWU zasilany pompą ciepła / kotłem elektrycznym"],
          ["2", "Zasobnik CWU z grzałką elektryczną"],
          ["3", "Bufor ciepła zasilany pompą ciepła / kotłem elektrycznym"],
          ["4", "Bufor ciepła z grzałką elektryczną"],
          ["5", "Bufor ciepła z zasobnikiem CWU — jedno urządzenie"],
          ["6", "Pompa powietrze/woda do CWU + zasobnik"],
          ["7", "Pompa do CWU ze zintegrowanym zasobnikiem"],
        ],
      },
      ...[
        ["heatCost", "Koszt kwalifikowany brutto (zł)"],
        ["heatCapacity", "Pojemność (dm³)"],
      ].map(([key, label]) => ({
        key,
        label,
        type: "number" as const,
        required: true,
        when: heat,
      })),
      {
        key: "heatPower",
        label: "Moc pompy do CWU (kW)",
        type: "number",
        required: true,
        when: (d) => heat(d) && ["6", "7"].includes(d.heatType),
      },
      ...[
        ["heatClass", "Klasa efektywności energetycznej"],
        ["heatManufacturer", "Producent"],
        ["heatCountry", "Kraj pochodzenia"],
        ["heatModel", "Model"],
        ["heatSerial", "Numer seryjny"],
      ].map(([key, label]) => ({
        key,
        label,
        required: true,
        when: heat,
        max: 100,
      })),
      {
        key: "heatInstallDate",
        label: "Data zakończenia montażu",
        type: "date",
        required: true,
        when: heat,
      },
      {
        key: "heatAutoconsumption",
        label: "Magazyn ciepła zwiększa autokonsumpcję energii z OZE",
        type: "select",
        options: yesNo,
        required: true,
        when: heat,
      },
    ],
  },
  {
    id: "ems",
    title: "System EMS",
    description:
      "Odpowiedzi muszą wynikać z dokumentacji i stanu instalacji. Nie zaznaczamy oświadczeń automatycznie.",
    fields: [
      ...[
        ["emsInverter", "Zarządzanie wbudowane w falownik"],
        ["emsController", "Moduł sterujący magazynem"],
        ["emsExternal", "Zewnętrzny system EMS"],
      ].map(([key, label]) => ({
        key,
        label,
        type: "select" as const,
        required: true,
        options: yesNo,
      })),
      {
        key: "emsManufacturer",
        label: "Producent zewnętrznego EMS",
        required: true,
        when: (d) => d.emsExternal === "yes",
        max: 100,
      },
      {
        key: "emsName",
        label: "Nazwa zewnętrznego EMS",
        required: true,
        when: (d) => d.emsExternal === "yes",
        max: 100,
      },
      {
        key: "cyberInformed",
        label: "Wnioskodawca poinformowany o wymogach NIS2, CRA i RED DA",
        type: "select",
        required: true,
        options: yesNo,
      },
      {
        key: "etsiInformed",
        label: "Wnioskodawca poinformowany o ETSI EN 303 645",
        type: "select",
        required: true,
        options: yesNo,
      },
    ],
  },
  {
    id: "attorney",
    title: "Pełnomocnictwo",
    fields: [
      { key: "attorneyId", label: "Pełnomocnik", max: 36 },
      {
        key: "attorneyEmail",
        label: "E-mail pełnomocnika",
        type: "email",
        readonly: true,
        max: 254,
      },
      {
        key: "attorneyNip",
        label: "NIP firmy pełnomocnika",
        readonly: true,
        max: 10,
      },
      {
        key: "attorneyName",
        label: "Imię i nazwisko pełnomocnika",
        readonly: true,
        required: true,
        max: 100,
      },
      {
        key: "attorneyPesel",
        label: "PESEL pełnomocnika",
        readonly: true,
        required: true,
        max: 11,
      },
      {
        key: "attorneyEmployer",
        label: "Firma pełnomocnika",
        readonly: true,
        required: true,
        max: 160,
      },
      {
        key: "signingCity",
        label: "Miejscowość wystawienia",
        required: true,
        max: 70,
      },
      {
        key: "signingDate",
        label: "Data wystawienia",
        type: "date",
        required: true,
      },
    ],
  },
];
export const PME2_FIELDS = PME2_SECTIONS.flatMap((s) => s.fields);
export function normalizeGrantData(input: unknown): GrantData {
  const obj =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  return {
    ...Object.fromEntries(
      PME2_FIELDS.map((f) => [
        f.key,
        typeof obj[f.key] === "string" ? (obj[f.key] as string).trim() : "",
      ]),
    ),
    ...GRANT_CONTRACTOR,
    attorneyEmployer: GRANT_CONTRACTOR.contractorName,
    attorneyNip: GRANT_CONTRACTOR.contractorNip,
  };
}
export function hasGrantDataChanges(saved: unknown, current: GrantData) {
  // JSONB may return keys in a different order than the form. Compare values
  // against the same normalized baseline used when opening or saving it.
  const baseline = normalizeGrantData(saved);
  return PME2_FIELDS.some(({ key }) => baseline[key] !== current[key]);
}
export function storageSerials(data: GrantData) {
  return (data.storageSerials || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
export function validPesel(value: string) {
  if (!/^\d{11}$/.test(value) || /^0+$/.test(value)) return false;
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  return (
    (10 - (weights.reduce((sum, w, i) => sum + w * Number(value[i]), 0) % 10)) %
      10 ===
    Number(value[10])
  );
}
export function validBankAccount(value: string) {
  const digits = value.replace(/\s/g, "").replace(/^PL/i, "");
  if (!/^\d{26}$/.test(digits)) return false;
  let remainder = 0;
  for (const digit of digits.slice(2) + "2521" + digits.slice(0, 2))
    remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}
export function validateGrantData(data: GrantData, complete = true) {
  const errors: Record<string, string> = {};
  for (const f of PME2_FIELDS) {
    if (f.when && !f.when(data)) continue;
    const value = data[f.key] || "";
    if (!value) {
      if (complete && f.required) errors[f.key] = "Uzupełnij to pole.";
      continue;
    }
    if (value.length > (f.max ?? 200))
      errors[f.key] = `Maksymalnie ${f.max ?? 200} znaków.`;
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value))
      errors[f.key] = "Usuń niedozwolone znaki.";
    if (f.options && !f.options.some((o) => o[0] === value))
      errors[f.key] = "Wybierz wartość z listy.";
    if (
      f.type === "number" &&
      (!/^\d+(?:[.,]\d{1,3})?$/.test(value) ||
        Number(value.replace(",", ".")) <= 0)
    )
      errors[f.key] = "Podaj liczbę większą od zera.";
    if (f.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      errors[f.key] = "Podaj poprawny adres e-mail.";
    if (
      ["storageCost", "heatCost"].includes(f.key) &&
      !/^\d+(?:[.,]\d{1,2})?$/.test(value)
    )
      errors[f.key] =
        "Podaj kwotę brutto z dokładnością do dwóch miejsc po przecinku.";
    if (
      f.type === "date" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      errors[f.key] = "Podaj poprawną datę.";
  }
  if (
    data.identityNumber &&
    data.identityType === "pesel" &&
    !validPesel(data.identityNumber)
  )
    errors.identityNumber = "Niepoprawny PESEL.";
  if (data.attorneyPesel && !validPesel(data.attorneyPesel))
    errors.attorneyPesel = "Niepoprawny PESEL pełnomocnika.";
  if (data.bankAccount && !validBankAccount(data.bankAccount))
    errors.bankAccount = "Niepoprawny numer rachunku bankowego.";
  if (data.postalCode && !/^\d{2}-\d{3}$/.test(data.postalCode))
    errors.postalCode = "Format kodu: 25-015.";
  if (
    data.phone &&
    !/^(?:\+?48)?\d{9}$/.test(data.phone.replace(/[\s()-]/g, ""))
  )
    errors.phone = "Podaj polski numer telefonu: 9 cyfr lub +48 i 9 cyfr.";
  if (data.storageType === "none" && data.heatIncluded === "no")
    errors.storageType = "Wybierz co najmniej jeden rodzaj magazynu.";
  if (
    storage(data) &&
    data.moduleCount &&
    (!/^\d+$/.test(data.moduleCount) || Number(data.moduleCount) > 30)
  )
    errors.moduleCount = "Podaj od 1 do 30 modułów.";
  if (storage(data) && (complete || data.storageSerials)) {
    const serials = storageSerials(data);
    if (complete && serials.length !== Number(data.moduleCount))
      errors.storageSerials =
        "Wpisz numer seryjny każdego modułu — zgodnie z liczbą modułów.";
    if (new Set(serials.map((s) => s.toUpperCase())).size !== serials.length)
      errors.storageSerials = "Numery seryjne nie mogą się powtarzać.";
    if (serials.some((s) => s.length > 100))
      errors.storageSerials = "Numer seryjny może mieć maksymalnie 100 znaków.";
  }
  if (
    storage(data) &&
    data.storageInstallDate &&
    data.connectionDate &&
    data.connectionDate < data.storageInstallDate
  )
    errors.connectionDate =
      "Data przyłączenia nie może poprzedzać zakończenia montażu.";
  return errors;
}
export function grantFolderName(sale: Record<string, unknown>) {
  for (const value of [sale.sale_public_id, sale.public_sale_id]) {
    if (typeof value === "string" && /^SID\d{1,20}$/i.test(value.trim()))
      return value.trim().toUpperCase();
  }
  const number = String(sale.public_id ?? "");
  if (/^[1-9]\d{0,19}$/.test(number)) return `SID${number.padStart(6, "0")}`;
  if (
    typeof sale.id === "string" &&
    /^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(sale.id)
  )
    return `SID-${sale.id.slice(0, 8).toUpperCase()}`;
  return "";
}
