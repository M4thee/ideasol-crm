import { useState } from "react";
import Invitations, { Receipt, TeamsStatus, timestamp } from "./Invitations";
import {
  dayLabel,
  paymentLabel,
  previewMessages,
  questionPath,
  today,
  type Dashboard,
  type Trial,
} from "@/lib/scheduling/model";
import { badge, card, eyebrow, JobDetails, primary, secondary } from "./Shared";

type BoardProps = {
  saleId: string;
  trial: Trial;
  crews: Dashboard["crews"];
  busy: boolean;
  archived: boolean;
  act: (payload: Record<string, unknown>) => void;
  refresh: () => void;
  edit: () => void;
};
export default function TrialBoard({
  saleId,
  trial,
  crews,
  busy,
  archived,
  act,
  refresh,
  edit,
}: BoardProps) {
  const [pick, setPick] = useState<{ crew: string; date: string } | null>(null);
  const [reset, setReset] = useState(false);
  const { invitations, choice, spec } = trial;
  const open = !choice && !archived;
  const selected = invitations.find((c) => c.id === choice?.crew);
  const total = invitations.filter((c) => c.answer).length;
  const receipts = invitations.flatMap((c) => Object.values(c.delivery ?? {}));
  const sent = receipts.filter((d) => d.state === "sent").length;
  return (
    <div className="space-y-4">
      {open && receipts.length > 0 && (
        <p
          role="status"
          className={
            "rounded-xl p-3 text-sm font-semibold " +
            (sent === receipts.length
              ? "bg-green-50 text-green-800"
              : "bg-amber-50 text-amber-900")
          }
        >
          Potwierdzone wysyłki SMS i e-maili · {sent} z {receipts.length}
          {sent < receipts.length && ". Sprawdź statusy przy ekipach."}
        </p>
      )}
      {!archived &&
        (reset ? (
          <section role="alert" className={card + " space-y-3"}>
            <h3 className="font-bold">Usunąć zapytanie o montaż?</h3>
            <p className="text-sm">
              Usuniesz wiadomości i odpowiedzi ekip i unieważnisz ich linki.
              Otworzy się nowy formularz z danymi ze sprzedaży.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                className={secondary}
                onClick={() => setReset(false)}
              >
                Anuluj
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-xl bg-red-700 px-4 py-2 text-sm font-bold text-white"
                onClick={() => act({ action: "reset" })}
              >
                Usuń i zacznij od nowa
              </button>
            </div>
          </section>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {open && (
              <button
                type="button"
                disabled={busy}
                className={secondary}
                onClick={edit}
              >
                Edytuj zapytanie
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              className="rounded-xl border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 dark:text-red-300"
              onClick={() => setReset(true)}
            >
              Usuń zapytanie
            </button>
          </div>
        ))}
      {choice && selected ? (
        <section role="status" className={card + " border-teal-600"}>
          <p className={eyebrow}>
            {selected.activated ? "Wybrana ekipa" : "Archiwalny wybór testowy"}
          </p>
          <h3 className="mt-1 text-xl font-bold">{selected.name}</h3>
          <p className="mt-2 font-semibold">
            {dayLabel(choice.date)} · {paymentLabel(spec, choice.rate)}
          </p>
          <p className="mt-2 text-sm text-slate-600">
            Linki pozostają aktywne. Ekipy mogą sprawdzić wynik po wpisaniu kodu
            SMS. Rzeczywisty termin montażu pozostał bez zmian.
          </p>
        </section>
      ) : null}
      <JobDetails spec={spec} />
      {open && !reset && (
        <Invitations trial={trial} crews={crews} busy={busy} act={act} />
      )}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold">
          Odpowiedzi ekip · {total} z {invitations.length}
        </h3>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={refresh}
        >
          Odśwież
        </button>
      </div>
      {invitations.map((c) => {
        const a = c.answer;
        const preview = previewMessages(trial, c);
        const recipient = crews.find((crew) => crew.id === c.id);
        const active = !!recipient;
        const testAnswer = !!a && !c.activated;
        const retryTeams = (messageId?: string) =>
          act({
            action: "retryTeams",
            crew: c.id,
            messageId,
            confirmTeams: true,
          });
        const offered = a?.rate && a.rate !== spec.rate;
        const date = pick?.crew === c.id ? pick.date : null;
        return (
          <section className={card + " space-y-3"} key={c.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-lg font-bold break-words">
                {recipient?.name ?? c.name}
              </h4>
              <span
                className={
                  a?.interested
                    ? "rounded-full bg-teal-100 px-3 py-1 text-xs font-bold text-teal-900 dark:bg-teal-950 dark:text-teal-200"
                    : badge
                }
              >
                {!active
                  ? "Nieaktywna"
                  : selected?.id === c.id
                    ? "Wybrana"
                    : a?.interested
                      ? "Zainteresowana"
                      : a
                        ? "Odmowa"
                        : open
                          ? "Brak odpowiedzi"
                          : "Zamknięte"}
              </span>
            </div>
            {testAnswer && (
              <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                Odpowiedź testowa. Aby zaprosić tę ekipę, usuń ją z zapytania i
                dodaj ponownie lub utwórz nowe zapytanie.
              </p>
            )}
            <div className="flex flex-col gap-1 text-xs">
              <Receipt label="SMS" delivery={c.delivery?.sms} />
              {recipient?.hasEmail || c.delivery?.email ? (
                <Receipt label="E-mail" delivery={c.delivery?.email} />
              ) : (
                <span>Brak poprawnego adresu e-mail</span>
              )}
            </div>
            {c.messages?.map((m) => (
              <div
                key={m.id}
                className="rounded-xl border-l-4 border-blue-500 bg-slate-50 p-4 text-sm"
              >
                <p className="text-xs font-bold text-blue-800 dark:text-blue-300">
                  Wiadomość od ekipy · {timestamp(m.at)}
                </p>
                <p className="my-2 whitespace-pre-wrap wrap-anywhere">
                  {m.text}
                </p>
                <TeamsStatus
                  status={m.notice}
                  busy={busy}
                  retry={
                    open && c.activated ? () => retryTeams(m.id) : undefined
                  }
                />
                {m.response ? (
                  <div className="mt-3 border-t border-slate-200 pt-3">
                    <p className={eyebrow}>
                      Odpowiedź IdeaSol · {timestamp(m.response.at)}
                    </p>
                    <p className="my-2 whitespace-pre-wrap wrap-anywhere">
                      {m.response.text}
                    </p>
                    <Receipt label="SMS o odpowiedzi" delivery={m.sms} />
                  </div>
                ) : (
                  open &&
                  active &&
                  c.activated && (
                    <div className="mt-3">
                      <a
                        className={secondary}
                        href={questionPath(saleId, trial.id, c.id, m.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Odpowiedz ekipie
                      </a>
                    </div>
                  )
                )}
              </div>
            ))}
            {a?.interested && a.rate && (
              <>
                <p className="text-sm">
                  {offered ? "Własna stawka" : "Stawka zaakceptowana"}{" "}
                  <strong>{paymentLabel(spec, a.rate)}</strong>
                </p>
                <div className="flex flex-wrap gap-2">
                  {a.dates.map((d) =>
                    open && active && !testAnswer ? (
                      <button
                        key={d}
                        disabled={busy || d < today()}
                        type="button"
                        aria-pressed={d === date}
                        className={d === date ? primary : secondary}
                        onClick={() => setPick({ crew: c.id, date: d })}
                      >
                        {dayLabel(d)}
                      </button>
                    ) : (
                      <span
                        key={d}
                        className="rounded-lg bg-slate-100 px-3 py-2 text-sm"
                      >
                        {dayLabel(d)}
                      </span>
                    ),
                  )}
                </div>
                {open &&
                  active &&
                  !testAnswer &&
                  (date ? (
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="mb-3 text-sm font-semibold">
                        {c.name} · {dayLabel(date)} ·{" "}
                        {paymentLabel(spec, a.rate)}
                      </p>
                      <button
                        type="button"
                        className={primary}
                        disabled={busy}
                        onClick={() =>
                          act({ action: "choose", crew: c.id, date })
                        }
                      >
                        Akceptuj ekipę i termin
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-600">
                      Kliknij termin, aby przejść do akceptacji.
                    </p>
                  ))}
              </>
            )}
            <TeamsStatus
              status={c.answerNotice}
              busy={busy}
              retry={open && c.activated ? () => retryTeams() : undefined}
            />
            {active && (!archived || choice) && (
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3">
                <details className="min-w-0 flex-auto text-sm">
                  <summary className="cursor-pointer font-semibold text-teal-700 dark:text-teal-300">
                    Podgląd SMS i e-maila
                  </summary>
                  <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-4 wrap-anywhere whitespace-pre-line">
                    <strong>
                      SMS{!recipient.hasPhone && " · brak telefonu"}
                    </strong>
                    <p>{preview.sms}</p>
                    <strong>
                      E-mail · Zapytanie o montaż · {spec.city}
                      {!recipient.hasEmail && " · brak adresu"}
                    </strong>
                    <p>{preview.email}</p>
                    <a
                      className="block font-semibold text-teal-700 underline dark:text-teal-300"
                      href={preview.link}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {preview.link}
                    </a>
                  </div>
                </details>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
