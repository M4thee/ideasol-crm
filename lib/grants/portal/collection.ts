import { GrantError } from "../auth";
import { normalizeGrantData } from "../pme2";
import { normalizePolishPhoneNumber } from "@/lib/smsapi";
import { clientDocumentRequests } from "../client-document-spec";

export function collectionData(
  c: {
    version: number;
    supporting_revision: number;
    status: string;
    data: unknown;
    client_document_requests?: unknown;
  },
  body: Record<string, unknown>,
) {
  if (body.confirmed !== true)
    throw new GrantError(
      "Potwierdź dane kontaktowe i chęć wysłania linku do klienta.",
      422,
    );
  if (
    body.version !== c.version ||
    body.supportingRevision !== c.supporting_revision
  )
    throw new GrantError(
      "Sprawę zmieniono. Odśwież dane przed wysłaniem.",
      409,
    );
  if (!["draft", "ready"].includes(c.status))
    throw new GrantError("Wysyłka pakietu została już rozpoczęta.", 409);
  if (!clientDocumentRequests(c.client_document_requests).length)
    throw new GrantError(
      "Zaznacz przynajmniej jeden dokument do uzupełnienia przez klienta.",
      422,
    );
  const data = normalizeGrantData(c.data);
  if (data.workflowMode !== "collection")
    throw new GrantError(
      "Wybierz tryb Tylko brakujące załączniki przed wysłaniem linku.",
      409,
    );
  const fields: Record<string, string> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
    fields.email = "Wpisz poprawny e-mail klienta.";
  if (!normalizePolishPhoneNumber(data.phone))
    fields.phone = "Wpisz poprawny numer telefonu klienta do kodów SMS.";
  if (Object.keys(fields).length)
    throw new GrantError("Uzupełnij dane kontaktowe klienta.", 422, fields);
  return data;
}
