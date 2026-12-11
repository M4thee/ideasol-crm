export type SignatureStatus =
  | "not_required"
  | "pending"
  | "checking"
  | "verified"
  | "unsigned"
  | "invalid"
  | "review";
export type SignatureCheck = {
  verification_status?: SignatureStatus;
  verification_reason?: string | null;
  verification_checked_at?: string | null;
  verification_result?: {
    engine?: string;
    signers?: {
      name: string;
      signedAt: string | null;
      indication: string;
      qualification: string;
      identity: string;
    }[];
  } | null;
};
export const signatureLabels: Record<SignatureStatus, string> = {
  not_required: "Dostarczono",
  pending: "Oczekuje na weryfikację",
  checking: "Sprawdzamy podpis",
  verified: "Podpis zweryfikowany",
  unsigned: "Brak podpisu elektronicznego",
  invalid: "Nieprawidłowy podpis",
  review: "Wymaga sprawdzenia",
};
export function signatureDescription(reason?: string | null) {
  const descriptions: Record<string, string> = {
    verified:
      "Podpis jest poprawny, dokument odpowiada oryginałowi, a tożsamość podpisującego jest zgodna z danymi klienta.",
    no_signature:
      "W pliku nie znaleziono podpisu elektronicznego. Jeśli przesłano skan dokumentu podpisanego odręcznie, sprawdzi go zespół IdeaSol. Jeśli wybierasz podpis elektroniczny, podpisz dokument i prześlij go ponownie.",
    invalid_signature:
      "Podpis nie przeszedł weryfikacji lub dokument został zmieniony po podpisaniu.",
    source_mismatch:
      "Nie udało się potwierdzić zgodności z dokumentem przekazanym do podpisu. Plik wymaga sprawdzenia przez IdeaSol.",
    signer_mismatch:
      "Dane podpisującego różnią się od danych klienta. Plik wymaga sprawdzenia przez IdeaSol.",
    identity_unconfirmed:
      "Nie udało się automatycznie potwierdzić tożsamości podpisującego. Plik wymaga sprawdzenia przez IdeaSol.",
    trust_unconfirmed:
      "Nie udało się jednoznacznie potwierdzić ważności podpisu. Plik wymaga sprawdzenia przez IdeaSol.",
    too_many_signatures:
      "Dokument zawiera wiele podpisów i wymaga sprawdzenia przez IdeaSol.",
    source_unavailable:
      "Oryginalny dokument został zaktualizowany. Sprawdź, czy klient odesłał właściwą wersję.",
    verification_unavailable:
      "Sprawdzenie jest chwilowo niedostępne. Odebrany plik jest bezpiecznie zapisany. Weryfikację można ponowić.",
  };
  return (
    descriptions[reason || ""] ||
    "Plik został odebrany. Automatyczna weryfikacja może potrwać kilka minut."
  );
}

export function signatureTypeLabel(qualification: string) {
  if (qualification === "PZ") return "Podpis zaufany";
  if (qualification.startsWith("QES")) return "Podpis kwalifikowany";
  if (qualification.startsWith("QESeal"))
    return "Kwalifikowana pieczęć elektroniczna";
  return "Podpis elektroniczny";
}
