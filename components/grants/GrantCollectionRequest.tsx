"use client";
import { useState } from "react";
import { CLIENT_DOCUMENTS } from "@/lib/grants/client-document-spec";
import { button, panel, type Delivery } from "./api";

export default function GrantCollectionRequest({
  requested,
  delivery,
  email,
  phone,
  busy,
  onContact,
  onSend,
}: {
  requested: string[];
  delivery: Delivery | null;
  email: string;
  phone: string;
  busy: boolean;
  onContact: (key: "email" | "phone", value: string) => void;
  onSend: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const state = delivery?.collection_email_state || "new";
  const sent = state === "sent";
  const waiting = ["pending", "uncertain"].includes(state);
  const names = CLIENT_DOCUMENTS.filter((d) => requested.includes(d.id));
  if (delivery?.portal_mode === "signatures") return null;
  return (
    <section
      className={`${panel} mt-5 border-blue-200 dark:border-blue-900`}
      aria-label="Uzupełnienie braków przez klienta"
    >
      <h3 className="text-lg font-semibold">Brakuje dokumentów od klienta?</h3>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Wyślij link do uzupełnienia załączników. DNSH, protokół i pełnomocnictwo
        przygotujesz później, gdy zbierzesz potrzebne dane.
      </p>
      {sent ? (
        <p
          className="mt-4 rounded-xl bg-emerald-50 p-4 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
          role="status"
        >
          Link do uzupełnienia dokumentów został wysłany
          {delivery?.collection_email_sent_at
            ? ` ${new Date(delivery.collection_email_sent_at).toLocaleString("pl-PL")}`
            : ""}
          . Możesz kontynuować przygotowanie dokumentacji w tym procesie.
        </p>
      ) : waiting ? (
        <p className="mt-4 text-amber-800 dark:text-amber-200" role="status">
          Wysyłka wymaga sprawdzenia. Wiadomości nie wysłano ponownie.
        </p>
      ) : (
        <>
          {!names.length ? (
            <p className="mt-4 text-sm">
              Przy brakujących załącznikach zaznacz „Do uzupełnienia przez
              klienta”.
            </p>
          ) : (
            <div className="mt-4 rounded-xl bg-blue-50 p-4 text-blue-950 dark:bg-blue-950 dark:text-blue-100">
              <p className="font-medium">Klient zostanie poproszony o:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {names.map((d) => (
                  <li key={d.id}>{d.title}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">
              E-mail klienta
              <input
                type="email"
                value={email}
                disabled={busy}
                onChange={(e) => {
                  setConfirmed(false);
                  onContact("email", e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-3"
              />
            </label>
            <label className="text-sm font-medium">
              Telefon do kodów SMS
              <input
                type="tel"
                value={phone}
                disabled={busy}
                onChange={(e) => {
                  setConfirmed(false);
                  onContact("phone", e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-transparent p-3"
              />
            </label>
          </div>
          <label className="mt-5 flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || !names.length}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-blue-700"
            />
            Sprawdziłem listę braków, e-mail i numer telefonu. Chcę teraz wysłać
            klientowi link do uzupełnienia dokumentów.
          </label>
          <button
            type="button"
            className={`${button} mt-4 bg-blue-700 hover:bg-blue-800`}
            disabled={busy || !confirmed || !names.length || !email || !phone}
            onClick={onSend}
          >
            Wyślij link do uzupełnienia dokumentów
          </button>
        </>
      )}
    </section>
  );
}
