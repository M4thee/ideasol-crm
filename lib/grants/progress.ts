export const registrationLabels = {
  in_progress: "W trakcie rejestracji",
  registered: "Zarejestrowany",
  submitted: "Wysłany do programu PME2",
} as const;
export type RegistrationStatus = keyof typeof registrationLabels;
export type GrantProgress = {
  case_id: string;
  program: string;
  client_name: string;
  registration_status: RegistrationStatus;
  registered_at: string | null;
  submitted_at: string | null;
  technical_number: string;
  program_number: string;
  revision: number;
  created_at: string;
  updated_at: string;
};
// Explicit projection also prevents accidental future columns from entering API responses.
export const PROGRESS_FIELDS =
  "case_id,program,client_name,registration_status,registered_at,submitted_at,technical_number,program_number,revision,created_at,updated_at";
export function grantAccess(
  permissions: { grants?: boolean; grants_view?: boolean } | null,
) {
  const canEdit = permissions?.grants === true;
  return { canEdit, canView: canEdit || permissions?.grants_view === true };
}
export function validateProgress(body: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  const status = body.registration_status;
  if (typeof status !== "string" || !Object.hasOwn(registrationLabels, status))
    fields.registration_status = "Wybierz status wniosku.";
  const number = (key: string) => {
    if (
      typeof body[key] !== "string" ||
      body[key].length > 120 ||
      /[\u0000-\u001f]/.test(body[key])
    ) {
      fields[key] = "Podaj numer o długości do 120 znaków.";
      return "";
    }
    return body[key].trim();
  };
  const date = (key: string) => {
    const raw = body[key];
    if (raw === null || raw === "" || raw === undefined) return null;
    if (
      typeof raw !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
        raw,
      ) ||
      !Number.isFinite(Date.parse(raw)) ||
      new Date(raw.slice(0, 10) + "T00:00:00Z").toISOString().slice(0, 10) !==
        raw.slice(0, 10)
    ) {
      fields[key] = "Podaj poprawną datę i godzinę.";
      return null;
    }
    return new Date(raw).toISOString();
  };
  const data = {
    registration_status: status as RegistrationStatus,
    registered_at: date("registered_at"),
    submitted_at: date("submitted_at"),
    technical_number: number("technical_number"),
    program_number: number("program_number"),
  };
  if (status === "registered" && !data.registered_at)
    fields.registered_at = "Podaj datę rejestracji.";
  if (status === "submitted" && !data.submitted_at)
    fields.submitted_at = "Podaj datę wysłania wniosku.";
  if (status === "in_progress" && (data.registered_at || data.submitted_at))
    fields.registration_status =
      "Daty rejestracji i wysłania wymagają odpowiedniego statusu.";
  if (status === "registered" && data.submitted_at)
    fields.submitted_at = "Zmień status na wysłany lub usuń datę wysłania.";
  if (
    data.submitted_at &&
    data.registered_at &&
    data.submitted_at < data.registered_at
  )
    fields.submitted_at = "Wysyłka nie może poprzedzać rejestracji.";
  return { data, fields };
}
