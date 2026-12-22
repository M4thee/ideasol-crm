import { isValidDateOnly } from "../polishDateTime";

export const equipmentLabels = {
  panels: "Panele fotowoltaiczne",
  energy_storage: "Magazyn energii",
  inverter: "Falownik",
  construction: "Konstrukcja montażowa",
  materials: "Pozostałe materiały montażowe (np. kable, zabezpieczenia itp.)",
} as const;
export const sourceLabels = {
  ideasol: "Dostawa własna IdeaSol",
  client: "Sprzęt Klienta",
  installer: "Sprzęt instalatora",
} as const;
export type EquipmentKey = keyof typeof equipmentLabels;
export type DeviceKey = Exclude<EquipmentKey, "construction" | "materials">;
export type DeviceNames = Partial<Record<DeviceKey, string>>;
export function isDevice(key: EquipmentKey): key is DeviceKey {
  return key !== "construction" && key !== "materials";
}
export const equipmentKeys = Object.keys(equipmentLabels) as EquipmentKey[];
export type Source = keyof typeof sourceLabels;
export type Equipment = Partial<
  Record<
    EquipmentKey,
    { detail: string; source: Source; refund?: number; byInvoice?: true }
  >
>;
type Site = {
  postalCode: string;
  city: string;
  pv: string;
  hasStorage: boolean;
  mounting: string;
};
export type Job = Site & {
  hasPv: boolean;
  suggestedRate: number | null;
  suggestedRefunds: Partial<Record<EquipmentKey, number | null>>;
  equipment: Equipment;
};
export type Spec = Site & {
  earliest: string;
  rate: number;
  equipment: Equipment | string; // Older trials stored a single description.
  equipmentNote?: string;
};
export type Crew = {
  id: string;
  name: string;
  hasPhone: boolean;
  hasEmail: boolean;
};
export type Recipient = Crew & { phone: string; email: string };
export type Channel = "sms" | "email";
export type Delivery = { state: "sending" | "sent" | "unknown"; at: string };
export type CrewMessage = {
  id: string;
  text: string;
  at: string;
  response?: { text: string; at: string };
};
export type Notice = "pending" | "sent" | "failed";
export type StaffMessage = CrewMessage & {
  notice: Notice;
  emailNotice?: Notice;
  responseBy?: string;
  sms?: Delivery;
};
export type QuestionView = {
  spec: Spec;
  name: string;
  message: StaffMessage;
  revision: number;
  phone: string | null;
};
export function questionPath(
  sale: string,
  trial: string,
  crew: string,
  question: string,
) {
  return `/sales/${sale}/montaz/${trial}/${crew}/${question}`;
}
export type Answer = {
  interested: boolean;
  dates: string[];
  rate: number | null;
  at: string;
};
export type Invitation = Crew & {
  token: string;
  answer: Answer | null;
  delivery?: Partial<Record<Channel, Delivery>>;
  phoneKey?: string;
  activated?: boolean;
  messages?: StaffMessage[];
  answerNotice?: Notice;
  answerEmailNotice?: Notice;
};
export type Trial = {
  id: string;
  revision: number;
  spec: Spec;
  invitations: Invitation[];
  choice: { crew: string; date: string; rate: number } | null;
};
export type PortalView =
  | {
      result: "open";
      spec: Spec;
      name: string;
      answer: Answer | null;
      messages: CrewMessage[];
    }
  | {
      result: "selected";
      spec: Spec;
      name: string;
      date: string;
      rate: number;
      messages?: CrewMessage[];
    }
  | { result: "notSelected"; messages?: CrewMessage[] };
export type LoginInfo = {
  phone: string;
  requested: boolean;
  retryAfter: number;
};
export const rememberedDays = 7;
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
export type Dashboard = {
  trial: Trial | null;
  crews: Recipient[];
  models?: DeviceNames;
};

export function inFlight(delivery: Delivery | undefined, now: number) {
  return (
    delivery?.state === "sending" && Date.parse(delivery.at) + 180_000 > now
  );
}

// An edit clears the receipts for the current terms but can leave the old link active.
export function invitationProgress(
  invitation: Invitation,
  recipient: Crew | undefined,
  now: number,
) {
  const { sms, email } = invitation.delivery ?? {};
  const channels = recipient?.hasEmail || email ? [sms, email] : [sms];
  const sent = channels.filter((d) => d?.state === "sent").length;
  const sending = channels.some((d) => inFlight(d, now));
  const started = Boolean(sms || email);
  const status = !started
    ? invitation.activated
      ? "Nie wysłano zmian"
      : "Nie wysłano zaproszenia"
    : sending
      ? "Trwa wysyłka"
      : !sent
        ? "Brak potwierdzenia wysyłki"
        : sent < channels.length
          ? "Wysłano częściowo"
          : "Brak odpowiedzi";
  return { sent, total: channels.length, started, sending, status };
}

// Only include channels that still need an invitation for these terms.
export function invitationTargets(
  trial: Trial,
  crews: Recipient[],
  now: number,
) {
  return trial.invitations.flatMap((c) => {
    const recipient = crews.find((r) => r.id === c.id);
    if (!recipient?.phone || c.answer || trial.choice) return [];
    const channels = (["sms", "email"] as const).filter(
      (key) =>
        (key === "sms" || recipient.email) &&
        c.delivery?.[key]?.state !== "sent" &&
        !inFlight(c.delivery?.[key], now),
    );
    if (!channels.length) return [];
    return [
      {
        id: c.id,
        name: recipient.name,
        phone: recipient.phone,
        email: recipient.email,
        channels,
        retry: channels.some((channel) => !!c.delivery?.[channel]),
      },
    ];
  });
}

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

export function reimbursement(spec: Spec) {
  const { equipment } = spec;
  if (typeof equipment === "string") return 0;
  return equipmentKeys.reduce(
    (total, key) =>
      total + (equipment[key]?.byInvoice ? 0 : (equipment[key]?.refund ?? 0)),
    0,
  );
}
export function hasInvoice(spec: Spec) {
  const { equipment } = spec;
  return (
    typeof equipment !== "string" &&
    equipmentKeys.some(
      (key) =>
        equipment[key]?.source === "installer" && equipment[key]?.byInvoice,
    )
  );
}
export function paymentLabel(spec: Spec, rate = spec.rate) {
  const refund = reimbursement(spec);
  if (hasInvoice(spec))
    return (
      money(rate) +
      " za montaż" +
      (refund ? " + " + money(refund) + " ustalonego zwrotu" : "") +
      " + materiały zgodnie z FV instalatora"
    );
  return refund
    ? `${money(rate)} za montaż + ${money(refund)} zwrotu za materiały (łącznie ${money(rate + refund)})`
    : `${money(rate)} za montaż`;
}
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
export function readAmount(value: unknown) {
  const clean =
    typeof value === "string"
      ? value
          .trim()
          .replace(/[ \u00a0\u202f]/g, "")
          .replace(",", ".")
      : "";
  const grosz = Math.round(Number(clean) * 100);
  return /^\d{1,8}(\.\d{1,2})?$/.test(clean) && grosz > 0 ? grosz : null;
}
function parseRate(value: unknown) {
  const grosz = readAmount(value);
  check(
    grosz !== null,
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
  const equipment: Equipment = {};
  for (const key of equipmentKeys) {
    if (key === "energy_storage" && !body.hasStorage) continue;
    if ((key === "panels" || key === "construction") && !pv) continue;
    if (key === "inverter" && body.hasInverter === false) continue;
    const source = body[key + "Source"];
    check(
      source === "ideasol" || source === "client" || source === "installer",
      "Wybierz dostawcę w polu „" + equipmentLabels[key] + "”.",
    );
    const detail = isDevice(key)
      ? field(body[key], 240, equipmentLabels[key])
      : equipmentLabels[key];
    if (source === "installer") {
      const settlement = body[key + "Settlement"];
      if (settlement === "invoice") {
        equipment[key] = { detail, source, byInvoice: true };
        continue;
      }
      check(
        settlement === undefined || settlement === "fixed",
        "Wybierz sposób rozliczenia materiałów.",
      );
      const refund = readAmount(body[key + "Refund"]);
      check(
        refund !== null,
        "Sprawdź kwotę zwrotu za pozycję „" + equipmentLabels[key] + "”.",
      );
      equipment[key] = { detail, source, refund };
    } else {
      equipment[key] = { detail, source };
    }
  }
  return {
    postalCode,
    city,
    pv,
    hasStorage: body.hasStorage,
    earliest,
    rate: parseRate(body.rate),
    equipment,
    ...(body.equipmentNote &&
    typeof body.equipmentNote === "string" &&
    body.equipmentNote.trim()
      ? {
          equipmentNote: field(
            body.equipmentNote,
            800,
            "Dodatkowy opis sprzętu",
          ),
        }
      : {}),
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

// The server and CRM preview use the same template and individual link.
export function previewMessages(trial: Trial, crew: Invitation) {
  const bytes = crew.token.slice(0, 24).match(/../g)!;
  const code = btoa(String.fromCharCode(...bytes.map((b) => parseInt(b, 16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
  const link = "https://ideasol.pl/m0nt#" + code;
  const { city, postalCode, earliest, rate } = trial.spec;
  const place = postalCode + " " + city;
  const a = crew.answer;
  return {
    link,
    sms: `Szukamy ekipy do montażu po ${earliest.split("-").reverse().join(".")}. Lokalizacja: ${place}. Sprawdź szczegóły i wskaż możliwy termin realizacji lub odrzuć zlecenie.\n${link}`,
    email: `Dzień dobry,\n\nZapraszamy do realizacji montażu w lokalizacji ${place}.\nSzczegóły pod linkiem ${link}. Zaproponuj termin lub odrzuć zlecenie.\n\nPozdrawiamy,\nZespół IdeaSol.\n\nMasz pytania? Skontaktuj się bezpośrednio z Mateuszem pod nr tel. 577821805`,
    teams:
      a?.interested && a.rate
        ? `${crew.name} zgłasza się do montażu w lokalizacji ${place}. Terminy: ${a.dates.map(dayLabel).join(", ")}. ${a.rate === rate ? "Akceptuje stawkę" : "Proponuje"} ${paymentLabel(trial.spec, a.rate)}.`
        : null,
  };
}
