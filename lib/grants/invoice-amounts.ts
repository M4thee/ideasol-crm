import { grantContractCost } from "./prefill";
export type InvoiceAmounts = {
  documentId: string;
  storageGross: string;
  inverterGross: string;
  invoiceNumber: string;
  evidence: string;
  notes: string;
};
// OCR is a suggestion, never a trusted amount or an instruction to change a case.
export function invoiceAmounts(
  input: unknown,
  documentId: string,
): InvoiceAmounts {
  const value =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const amount = (raw: unknown) => {
    if (typeof raw !== "string") return "";
    const normalized = raw.trim().replace(/\s/g, "").replace(",", ".");
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(normalized) || Number(normalized) <= 0)
      return "";
    return normalized;
  };
  const text = (raw: unknown, max: number) =>
    typeof raw === "string"
      ? raw
          .replace(/[\u0000-\u001f]/g, " ")
          .trim()
          .slice(0, max)
      : "";
  const eligible =
    value.currency === "PLN" &&
    value.documentType === "final" &&
    value.unambiguous === true;
  return {
    documentId,
    storageGross: eligible ? amount(value.storageGross) : "",
    inverterGross: eligible ? amount(value.inverterGross) : "",
    invoiceNumber: text(value.invoiceNumber, 100),
    evidence: text(value.evidence, 1200),
    notes: text(value.notes, 1200),
  };
}
export function invoiceEligibleCost(
  result: InvoiceAmounts,
  storageType: string,
) {
  return (
    grantContractCost(storageType, {
      installationCount: 1,
      storageGross: result.storageGross,
      inverterGross: result.inverterGross,
    }) || ""
  );
}
