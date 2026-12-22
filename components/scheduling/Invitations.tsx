import { useEffect, useState } from "react";
import {
  inFlight,
  invitationTargets,
  today,
  type Delivery,
  type Recipient,
  type Trial,
  type Notice,
} from "@/lib/scheduling/model";
import { card, primary, secondary, eyebrow } from "./Shared";

export function timestamp(at: string) {
  return new Date(at).toLocaleString("pl-PL", {
    timeZone: "Europe/Warsaw",
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function NotificationStatus({
  teams,
  email,
}: {
  teams?: Notice;
  email?: Notice;
}) {
  if (!teams && !email) return null;
  const labels = {
    sent: "wysłano",
    pending: "wysyłanie…",
    failed: "brak potwierdzenia wysyłki",
  };
  return (
    <div
      className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold"
      role="status"
    >
      {Object.entries({ Teams: teams, "E-mail do realizacji": email }).map(
        ([label, status]) =>
          status && (
            <span
              key={label}
              className={
                status === "sent"
                  ? "text-teal-700 dark:text-teal-300"
                  : "text-amber-800 dark:text-amber-300"
              }
            >
              {label} · {labels[status]}
            </span>
          ),
      )}
    </div>
  );
}

export function Receipt({
  label,
  delivery,
}: {
  label: string;
  delivery?: Delivery;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (delivery?.state !== "sending") return;
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [delivery]);
  const sent = delivery?.state === "sent";
  return (
    <span
      className={
        sent
          ? "text-teal-700 dark:text-teal-300"
          : delivery
            ? "text-amber-800 dark:text-amber-300"
            : "text-slate-600"
      }
    >
      <strong>{label}</strong> ·{" "}
      {!delivery
        ? "nie wysłano"
        : inFlight(delivery, now)
          ? "wysyłanie…"
          : (sent ? "wysłano " : "brak potwierdzenia ") +
            timestamp(delivery.at)}
    </span>
  );
}

export default function Invitations({
  trial,
  crews,
  busy,
  act,
  now,
  sending,
  started,
}: {
  trial: Trial;
  crews: Recipient[];
  busy: boolean;
  act: (payload: Record<string, unknown>) => void;
  now: number;
  sending: boolean;
  started: boolean;
}) {
  const [review, setReview] = useState<ReturnType<
    typeof invitationTargets
  > | null>(null);
  const targets = invitationTargets(trial, crews, now);
  const stale = trial.spec.earliest < today();
  const unavailable = trial.invitations.filter(
    (c) => !c.answer && !crews.some((r) => r.id === c.id && r.phone),
  );
  const unknown = targets.some((t) => t.retry);
  const missingEmail = targets.filter((t) => !t.email);
  const count = targets.length;
  return (
    <section className={card + " space-y-3"} aria-label="Wysyłka zaproszeń">
      <p className={eyebrow}>Zaproszenia dla ekip</p>
      {!started && !review && trial.invitations.some((c) => !c.answer) && (
        <p
          role="status"
          className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          {trial.invitations.some((c) => c.activated)
            ? "Zapisano zmiany. Nie wysłano jeszcze nowych warunków."
            : "Zapytanie zapisane. Nie wysłano jeszcze zaproszeń."}
        </p>
      )}
      {unavailable.length > 0 && (
        <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
          Brak telefonu lub ekipa nieaktywna ·{" "}
          {unavailable.map((c) => c.name).join(", ")}
        </p>
      )}
      {sending ? (
        <p role="status">Trwa wysyłka zaproszeń…</p>
      ) : !count ? (
        <p className="text-sm">Brak nowych zaproszeń do wysłania.</p>
      ) : stale ? (
        <p className="text-sm">
          Przed wysyłką zaktualizuj najwcześniejszy termin montażu.
        </p>
      ) : !review ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60 text-sm">
            <p className="font-semibold wrap-anywhere">
              {count === 1
                ? targets[0].name
                : "Liczba ekip do powiadomienia · " + count}
            </p>
            <p className="text-slate-600">
              Sprawdź dane i potwierdź wysyłkę w następnym kroku.
            </p>
          </div>
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() => setReview(targets)}
          >
            Sprawdź odbiorców
          </button>
        </div>
      ) : (
        <>
          <h3 className="text-lg font-bold">Potwierdź wysyłkę zaproszeń</h3>
          <ul className="divide-y divide-slate-200 text-sm">
            {review.map((r) => (
              <li key={r.id} className="space-y-1 py-3 wrap-anywhere">
                <strong>{r.name}</strong>
                {r.channels.includes("sms") && <div>SMS · +{r.phone}</div>}
                {r.channels.includes("email") && <div>E-mail · {r.email}</div>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-slate-600">
            Każda ekipa otrzyma własny link. Kod SMS wyślemy, gdy instalator o
            niego poprosi.
          </p>
          {missingEmail.length > 0 && (
            <p className="text-sm text-amber-800 dark:text-amber-300">
              Tylko SMS z powodu braku poprawnego adresu e-mail ·{" "}
              {missingEmail.map((c) => c.name).join(", ")}
            </p>
          )}
          {unknown && (
            <p
              role="alert"
              className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
            >
              Niektóre wiadomości mogły już dotrzeć. Sprawdź statusy przed
              ponowną wysyłką. Pominiemy kanały z potwierdzoną wysyłką.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => setReview(null)}
            >
              Anuluj
            </button>
            <button
              type="button"
              className={primary}
              disabled={busy}
              onClick={() =>
                act({ action: "send", targets: review, confirmSend: true })
              }
            >
              {busy
                ? "Wysyłam…"
                : unknown
                  ? "Ponów niepotwierdzone i wyślij nowe"
                  : "Wyślij zaproszenia"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
