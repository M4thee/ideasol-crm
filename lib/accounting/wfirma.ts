import { cents, validDay } from "./model";

// Never retry an ambiguous POST. First compare the issued document and payments already booked in wFirma.
type WPayment = {
  company: string;
  token: string;
  providerId: string;
  number: string;
  gross: number;
  previous: number;
  amount: number;
  day: string;
  method: string;
};
export async function registerWPayment(
  p: WPayment,
  send: typeof fetch = fetch,
) {
  if (
    ![p.company, p.providerId].every((v) => /^[1-9]\d*$/.test(v)) ||
    !p.token ||
    !validDay(p.day) ||
    !["transfer", "cash", "payment_card"].includes(p.method) ||
    !Number.isSafeInteger(p.gross) ||
    !Number.isSafeInteger(p.previous) ||
    p.previous < 0 ||
    !Number.isSafeInteger(p.amount) ||
    p.amount <= 0 ||
    p.previous + p.amount > p.gross
  )
    throw Error("Dane rozliczenia");
  const request = async (path: string, body?: string) => {
    const response = await send(
      "https://api2.wfirma.pl/" +
        path +
        "?company_id=" +
        p.company +
        "&inputFormat=xml&outputFormat=json",
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + p.token,
          "Content-Type": "application/xml",
          Accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
        redirect: "error",
      },
    );
    if (!response.ok) throw Error("Połączenie z wFirma");
    const result = await response.json();
    if (result?.status?.code !== "OK") throw Error("Brak potwierdzenia wFirma");
    return result;
  };
  const remote = (await request("invoices/get/" + p.providerId)).invoices?.[0]
    ?.invoice;
  if (
    !remote ||
    String(remote.id) !== p.providerId ||
    remote.fullnumber !== p.number ||
    remote.currency !== "PLN" ||
    cents(remote.total_composed ?? remote.total) !== p.gross ||
    cents(remote.alreadypaid) !== p.previous
  )
    throw Error("Sprawdź saldo wFirma");
  const xml =
    "<api><payments><payment><object_name>invoice</object_name><object_id>" +
    p.providerId +
    "</object_id><value>" +
    (p.amount / 100).toFixed(2) +
    "</value><date>" +
    p.day +
    "</date><payment_method>" +
    p.method +
    "</payment_method></payment></payments></api>";
  const ack = (await request("payments/add", xml)).payments?.[0]?.payment;
  if (
    !ack ||
    !/^\d+$/.test(String(ack.id)) ||
    String(ack.object_id) !== p.providerId ||
    ack.object_name !== "invoice" ||
    cents(ack.value) !== p.amount ||
    ack.date !== p.day
  )
    throw Error("Sprawdź płatność wFirma");
  return String(ack.id);
}
