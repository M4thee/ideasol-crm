export type GrantWorkflowMode = "collection" | "signatures";

export function signatureWorkflowError(c: {
  data: Record<string, string>;
  status: string;
}): string | null {
  if (c.data.workflowMode === "collection")
    return "Wybrano tylko brakujące załączniki. DNSH, protokół i pełnomocnictwo nie będą generowane ani udostępniane. Po otrzymaniu braków wybierz Dokumenty do podpisu.";
  // Existing deliveries remain available for status checks and archive retries.
  if (
    c.data.workflowMode !== "signatures" &&
    ["draft", "ready"].includes(c.status)
  )
    return "Wybierz, czy przygotowujesz dokumenty do podpisu, czy tylko prosisz klienta o brakujące załączniki.";
  return null;
}
