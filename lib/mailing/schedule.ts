export const mailingSenders = [
  "kontakt@ideasol.pl",
  "wycena@ideasol.pl",
  "dotacje@ideasol.pl",
  "no-reply@ideasol.pl",
] as const;
export type MailingSender = (typeof mailingSenders)[number];

export function isMailingSender(value: unknown): value is MailingSender {
  return mailingSenders.some((address) => address === value);
}

export const mailingZone = "Europe/Warsaw";
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: mailingZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function warsawMinute(ms: number) {
  const parts = Object.fromEntries(
    clock.formatToParts(ms).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// Inputs are wall-clock times in Poland, regardless of the browser's own time zone.
// Compare both sides of a clock change so neither gaps nor repeated hours slip through.
export function parseSchedule(value: unknown, now = Date.now()) {
  const invalid = {
    error: "Wybierz prawidłową datę i godzinę wysyłki.",
    iso: null,
  };
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))
    return invalid;
  const wall = Date.parse(value + ":00Z");
  if (
    !Number.isFinite(wall) ||
    new Date(wall).toISOString().slice(0, 16) !== value
  )
    return invalid;
  const candidates = new Set<number>();
  for (const sample of [wall - 86400000, wall + 86400000]) {
    const offset = Date.parse(warsawMinute(sample) + ":00Z") - sample;
    const candidate = wall - offset;
    if (warsawMinute(candidate) === value) candidates.add(candidate);
  }
  if (candidates.size !== 1)
    return {
      error:
        "Ta godzina jest pomijana lub powtarza się przy zmianie czasu. Wybierz inną godzinę.",
      iso: null,
    };
  const [timestamp] = candidates;
  if (timestamp <= now)
    return { error: "Wybierz termin w przyszłości.", iso: null };
  return { error: "", iso: new Date(timestamp).toISOString() };
}
