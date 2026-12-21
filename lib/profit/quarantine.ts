// Quarantine dates are inclusive calendar days in Poland, not UTC timestamps.
export function profitToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function validProfitQuarantineDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value >= profitToday();
}
export function formatProfitQuarantineDate(value: string) {
  return value.split("-").reverse().join(".");
}
export type ProfitQuarantineAction = "reschedule" | "release" | "cancel";
export type ProfitQuarantineEntry = {
  id: string;
  entry_type: string;
  status: string;
  points: number | string;
  reason: string | null;
  quarantine_until: string | null;
};
export function isManualQuarantine(entry: ProfitQuarantineEntry) {
  return entry.status === "pending" && Number(entry.points) > 0 &&
    ["manual_bonus", "manual_correction"].includes(entry.entry_type) && !!entry.quarantine_until;
}
