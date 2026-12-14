import { isValidDateOnly } from "../polishDateTime";
import { installerPortal } from "./portal";

export type Job = {
  postalCode: string;
  city: string;
  pv: string;
  hasStorage: boolean;
  equipment: string;
  mounting: string;
};
export type Spec = Job & { earliest: string; rate: number };
export type Crew = {
  id: string;
  name: string;
  hasPhone: boolean;
  hasEmail: boolean;
};
export type Answer = {
  interested: boolean;
  dates: string[];
  rate: number | null;
  at: string;
};
export type Invitation = Crew & {
  token: string;
  answer: Answer | null;
  testCode?: string | null;
};
export type Trial = {
  id: string;
  revision: number;
  spec: Spec;
  invitations: Invitation[];
  choice: { crew: string; date: string; rate: number } | null;
};
export type PortalView =
  | { result: "open"; spec: Spec; name: string; answer: Answer | null }
  | { result: "selected"; spec: Spec; name: string; date: string; rate: number }
  | { result: "notSelected" };
export type LoginInfo = {
  phone: string;
  requested: boolean;
  retryAfter: number;
};
export function afterScheduling(status: string) {
  return (
    [
      "Montaż umówiony",
      "W trakcie montażu",
      "Montaż zakończony - oczekiwanie na pełną wpłatę",
      "Zakończony",
    ].includes(status) || status?.startsWith("Zakończony - ")
  );
}
export type Dashboard = { trial: Trial | null; crews: Crew[] };

export function canSchedule(status: string) {
  return [
    "IdeaSign - umowa podpisana - oczekiwanie na zaliczkę",
    "IdeaSign - umowa podpisana 2/2 - oczekiwanie na zaliczkę",
    "Oczekuje na sprawdzenie dokumentów",
    "Oczekiwanie na zaliczkę",
    "Oczekuje na umówienie montażu",
    "Utrzymanie - uratowana",
  ].includes(status);
}

export const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
export const dayLabel = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("pl-PL", {
    dateStyle: "medium",
    timeZone: "Europe/Warsaw",
  });
export const money = (grosz: number) =>
  (grosz / 100).toLocaleString("pl-PL", {
    style: "currency",
    currency: "PLN",
  }) + " netto";

export class TrialError extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new TrialError(message);
}
function field(value: unknown, max: number, label: string) {
  check(
    typeof value === "string" && value.trim() && value.trim().length <= max,
    "Sprawdź pole „" + label + "”.",
  );
  return value.trim();
}
function parseRate(value: unknown) {
  const clean =
    typeof value === "string"
      ? value
          .trim()
          .replace(/[ \u00a0\u202f]/g, "")
          .replace(",", ".")
      : "";
  const grosz = Math.round(Number(clean) * 100);
  check(
    /^\d{1,8}(\.\d{1,2})?$/.test(clean) && grosz > 0,
    "Podaj dodatnią stawkę netto z dokładnością do grosza.",
  );
  return grosz;
}
export function parseSpec(body: Record<string, unknown>, now = today()): Spec {
  const postalCode = field(body.postalCode, 6, "Kod pocztowy");
  check(
    /^\d{2}-\d{3}$/.test(postalCode),
    "Wpisz kod pocztowy w formacie 00-000.",
  );
  const city = field(body.city, 80, "Miejscowość");
  check(
    /^[\p{L}\p{M} .’'()-]+$/u.test(city),
    "Podaj samą miejscowość bez ulicy i numeru domu.",
  );
  const pv =
    body.pv === "" ? "" : field(body.pv, 12, "Moc PV").replace(",", ".");
  check(
    !pv || (/^\d{1,7}(\.\d{1,4})?$/.test(pv) && Number(pv) > 0),
    "Sprawdź moc instalacji PV.",
  );
  check(
    typeof body.hasStorage === "boolean" && (pv || body.hasStorage),
    "Wpisz moc PV lub zaznacz magazyn energii.",
  );
  const earliest = field(body.earliest, 10, "Najwcześniejszy termin");
  check(
    isValidDateOnly(earliest) && earliest >= now,
    "Wybierz najwcześniejszy termin od dzisiaj.",
  );
  return {
    postalCode,
    city,
    pv,
    hasStorage: body.hasStorage,
    earliest,
    rate: parseRate(body.rate),
    equipment: field(body.equipment, 800, "Sprzęt"),
    mounting: field(body.mounting, 200, "Miejsce montażu"),
  };
}

export function selectCrews(ids: unknown, crews: Crew[]) {
  check(
    Array.isArray(ids) && ids.length && ids.length <= crews.length,
    "Wybierz co najmniej jedną aktywną ekipę.",
  );
  const selected = crews.filter((c) => ids.includes(c.id));
  check(
    selected.length === ids.length,
    "Lista ekip się zmieniła. Odśwież formularz.",
  );
  check(
    selected.every((c) => c.hasPhone),
    "Uzupełnij poprawny numer telefonu ekipy w panelu administratora.",
  );
  return selected;
}

export function parseAnswer(
  body: Record<string, unknown>,
  spec: Spec,
  now = today(),
): Answer {
  const at = new Date().toISOString();
  if (body.interested === false)
    return { interested: false, dates: [], rate: null, at };
  check(body.interested === true, "Wybierz, czy interesuje Cię montaż.");
  const dates = body.dates;
  check(
    Array.isArray(dates) && dates.length >= 1 && dates.length <= 60,
    "Wybierz od 1 do 60 terminów montażu.",
  );
  check(
    dates.every(
      (d) =>
        typeof d === "string" &&
        isValidDateOnly(d) &&
        d >= spec.earliest &&
        d >= now,
    ),
    "Wybierz dostępne dni od najwcześniejszego terminu.",
  );
  return {
    interested: true,
    dates: [...new Set<string>(dates)].sort(),
    rate: body.rate === null ? spec.rate : parseRate(body.rate),
    at,
  };
}

export function choose(
  trial: Trial,
  crew: unknown,
  date: unknown,
  now = today(),
) {
  const entry = trial.invitations.find((item) => item.id === crew);
  const a = entry?.answer;
  check(
    !trial.choice &&
      entry &&
      a?.interested &&
      a.rate &&
      typeof date === "string" &&
      a.dates.includes(date) &&
      date >= now &&
      date >= trial.spec.earliest,
    "Wybierz dostępny termin zgłoszony przez tę ekipę.",
  );
  return { crew: entry.id, date, rate: a.rate };
}

// These previews are rendered only for the organizer. No delivery queue or transport.
export function previewMessages(trial: Trial, crew: Invitation) {
  const fragment = "#" + trial.id + "." + crew.token;
  const link = installerPortal + fragment;
  const { city, postalCode, earliest, rate } = trial.spec;
  const place = postalCode + " " + city;
  const a = crew.answer;
  return {
    link,
    previewPath: "/montaz" + fragment,
    sms: `IdeaSol: montaż w lokalizacji ${place}, od ${dayLabel(earliest)}. Wejście z kodem SMS. Podaj dostępne terminy: ${link}`,
    email: `Dzień dobry,\n\nZapraszamy do realizacji montażu w lokalizacji ${place}. Najwcześniejszy termin to ${dayLabel(earliest)}. Proponujemy ${money(rate)} za całość prac.\n\nSprawdź szczegóły, wybierz dogodne dni i zaakceptuj stawkę lub zaproponuj własną. Możesz również odmówić. Dostęp wymaga jednorazowego kodu SMS. Po wyborze wykonawcy pod tym samym linkiem sprawdzisz wynik.\n${link}\n\nZespół IdeaSol`,
    teams:
      a?.interested && a.rate
        ? `${crew.name} zgłasza się do montażu w lokalizacji ${place}. Terminy: ${a.dates.map(dayLabel).join(", ")}. ${a.rate === rate ? "Akceptuje stawkę" : "Proponuje"} ${money(a.rate)}.`
        : null,
  };
}
