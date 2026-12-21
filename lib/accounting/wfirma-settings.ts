export const crmOrigin = "https://crm.ideasol.pl";
export const wFirmaCallback = crmOrigin + "/api/admin/wfirma/callback";
export const ideaSolNip = "9592095104";
export const wFirmaScope = "companies-read";
export const connectionMessages = {
  denied:
    "wFirma odmówiła dostępu. Sprawdź dane aplikacji i uprawnienie do odczytu firmy.",
  company:
    "ID lub NIP firmy nie odpowiada danym IdeaSol. Sprawdź, czy wybrano właściwą firmę.",
  unavailable:
    "Nie udało się potwierdzić połączenia z wFirmą. Spróbuj ponownie.",
  expired: "Autoryzacja wFirmy wygasła. Połącz konto ponownie.",
  session:
    "Autoryzacja wygasła lub została już wykorzystana. Rozpocznij połączenie ponownie.",
  cancelled: "Anulowano autoryzację w wFirmie.",
  conflict: "Ustawienia zmieniły się w trakcie tej operacji. Odśwież stronę.",
  invalid: "Sprawdź ID firmy oraz dane dostępowe aplikacji.",
  setup:
    "Konfiguracja serwera jest niedostępna. Skontaktuj się z administratorem technicznym.",
  forbidden: "Tylko aktywny administrator może zarządzać połączeniem.",
  origin: "Skorzystaj z panelu na crm.ideasol.pl.",
};
export type ConnectionError = keyof typeof connectionMessages;
export type ConnectionStatus = {
  revision: string;
  method: "keys" | "oauth" | null;
  companyId: string | null;
  companyName: string | null;
  verifiedAt: string | null;
  checkedAt: string | null;
  problem: ConnectionError | null;
  paymentsEnabled: boolean;
};
