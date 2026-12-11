import { ATTACHMENT_SECTIONS } from "./attachment-spec";

export const CLIENT_DOCUMENT_IDS = [
  "invoices",
  "payments",
  "osd",
  "photos",
  "bank",
] as const;
export type ClientDocumentKind = (typeof CLIENT_DOCUMENT_IDS)[number];
export function isClientDocument(value: unknown): value is ClientDocumentKind {
  return (
    typeof value === "string" && CLIENT_DOCUMENT_IDS.some((id) => id === value)
  );
}
export const CLIENT_DOCUMENTS = ATTACHMENT_SECTIONS.filter(
  (section): section is typeof section & { id: ClientDocumentKind } =>
    isClientDocument(section.id),
);
export function clientDocumentRequests(value: unknown): ClientDocumentKind[] {
  return CLIENT_DOCUMENT_IDS.filter(
    (id) => Array.isArray(value) && value.includes(id),
  );
}
