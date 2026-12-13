import { PME2_SECTIONS, validateGrantData, type GrantData } from "./pme2";

export const GRANT_STEPS = [
  {
    title: "Dokumenty źródłowe",
    short: "Dokumenty",
    description:
      "Zacznij od faktur i załączników. Możesz dodać je teraz lub wrócić do nich później.",
    sections: [],
  },
  {
    title: "Dane klienta",
    short: "Klient",
    description: "Sprawdź dane pobrane z umowy i wybierz właściwe adresy.",
    sections: ["applicant", "addresses"],
  },
  {
    title: "Miejsce inwestycji i OSD",
    short: "Inwestycja",
    description: "Uzupełnij dane miejsca montażu i potwierdzenia przyłączenia.",
    sections: ["location", "osd"],
  },
  {
    title: "Urządzenia i kwoty",
    short: "Zakres i kwoty",
    description:
      "Wybierz zakres prac, sprawdź urządzenia i zatwierdź koszt kwalifikowany brutto.",
    sections: ["scope", "storage", "inverter", "heat"],
  },
  {
    title: "Oświadczenia i pełnomocnik",
    short: "Oświadczenia",
    description:
      "Potwierdź informacje o instalacji i wybierz pełnomocnika z listy.",
    sections: ["ems", "attorney"],
  },
  {
    title: "Sprawdź i zakończ",
    short: "Podsumowanie",
    description:
      "Sprawdź listę załączników i zapisz gotowy pakiet na OneDrive.",
    sections: [],
  },
] as const;

export function grantStepForField(key: string) {
  const section = PME2_SECTIONS.find((s) =>
    s.fields.some((f) => f.key === key),
  );
  const index = GRANT_STEPS.findIndex((s) =>
    (s.sections as readonly string[]).includes(section?.id || ""),
  );
  return index < 0 ? 5 : index;
}
export const OSD_FIELDS = new Set(
  PME2_SECTIONS.find((s) => s.id === "osd")!.fields.map((f) => f.key),
);

export function grantStepErrors(
  data: GrantData,
  step: number,
  requestedDocuments: readonly string[] = [],
) {
  const deferredOsd = requestedDocuments.includes("osd");
  return Object.fromEntries(
    Object.entries(validateGrantData(data)).filter(
      ([key]) =>
        grantStepForField(key) === step &&
        !(deferredOsd && OSD_FIELDS.has(key) && !data[key]),
    ),
  );
}
