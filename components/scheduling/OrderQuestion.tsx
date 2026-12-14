"use client";

import { useEffect, useRef, useState } from "react";
import type { QuestionView } from "@/lib/scheduling/model";
import { AccessDenied, load } from "./api";
import { Receipt, timestamp } from "./Invitations";
import {
  card,
  eyebrow,
  input,
  JobDetails,
  label,
  primary,
  secondary,
} from "./Shared";

type Props = {
  saleId: string;
  trialId: string;
  crew: string;
  messageId: string;
};

function failure(reason: unknown) {
  if (reason instanceof AccessDenied)
    return "Brak dostępu do tego zlecenia. Sprawdź konto i uprawnienie Realizacja.";
  return reason instanceof Error
    ? reason.message
    : "Nie udało się odczytać zlecenia.";
}

export default function OrderQuestion({
  saleId,
  trialId,
  crew,
  messageId,
}: Props) {
  const [order, setOrder] = useState<QuestionView | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    load<QuestionView>(saleId, {
      action: "question",
      id: trialId,
      crew,
      messageId,
    })
      .then((data) => {
        if (active) setOrder(data);
      })
      .catch((e) => {
        if (active) setError(failure(e));
      });
    return () => {
      active = false;
    };
  }, [saleId, trialId, crew, messageId, refresh]);

  async function respond() {
    if (
      !order?.phone ||
      order.message.response ||
      !text.trim() ||
      sending.current
    )
      return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await load<QuestionView>(saleId, {
        action: "respond",
        id: trialId,
        crew,
        messageId,
        revision: order.revision,
        text: text.trim(),
        confirmSms: true,
        phone: order.phone,
      });
      setOrder(saved);
      setText("");
    } catch (e) {
      setError(failure(e));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-2xl space-y-5 py-5">
      <header className="space-y-2">
        <a
          className="text-sm font-semibold text-teal-700 underline underline-offset-4 dark:text-teal-300"
          href={"/sales/" + saleId}
        >
          Karta sprzedaży
        </a>
        <h1 className="text-2xl font-bold tracking-tight">Zlecenie montażu</h1>
      </header>
      {error && (
        <div role="alert" className={card + " space-y-3"}>
          <p className="text-red-700">{error}</p>
          <button
            className={secondary}
            disabled={busy}
            onClick={() => {
              setOrder(null);
              setError("");
              setRefresh((n) => n + 1);
            }}
          >
            Odśwież zlecenie
          </button>
        </div>
      )}
      {!order ? (
        !error && <p role="status">Otwieram zlecenie…</p>
      ) : (
        <>
          <section className={card + " space-y-4"}>
            <div>
              <p className={eyebrow}>
                Pytanie od ekipy · {timestamp(order.message.at)}
              </p>
              <h2 className="mt-1 text-xl font-bold wrap-anywhere">
                {order.name}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {order.spec.postalCode} {order.spec.city}
              </p>
            </div>
            <p className="rounded-xl border-l-4 border-blue-500 bg-slate-50 p-4 whitespace-pre-wrap wrap-anywhere">
              {order.message.text}
            </p>
            {order.message.response ? (
              <div className="space-y-2" role="status">
                <p className={eyebrow}>
                  Odpowiedź opublikowana ·{" "}
                  {timestamp(order.message.response.at)}
                </p>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {order.message.response.text}
                </p>
                <p className="text-sm">
                  <Receipt
                    label="SMS o odpowiedzi"
                    delivery={order.message.sms}
                  />
                </p>
              </div>
            ) : order.phone ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void respond();
                }}
              >
                <label className={label}>
                  Twoja odpowiedź
                  <textarea
                    className={input + " resize-y"}
                    rows={4}
                    maxLength={1000}
                    value={text}
                    required
                    disabled={busy}
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
                <p className="text-sm text-slate-600">
                  Tylko ta ekipa zobaczy odpowiedź. Na numer +{order.phone}{" "}
                  wyślemy SMS z powiadomieniem i linkiem do zlecenia.
                </p>
                <button
                  type="submit"
                  className={primary + " w-full"}
                  disabled={busy || !text.trim() || !!error}
                >
                  {busy
                    ? "Publikuję…"
                    : "Opublikuj odpowiedź i powiadom SMS-em"}
                </button>
              </form>
            ) : (
              <p className="text-sm text-slate-600">
                Nie można odpowiedzieć. Sprawdź, czy zapytanie jest nadal
                otwarte i czy ekipa ma aktywny dostęp pod tym samym numerem
                telefonu.
              </p>
            )}
          </section>
          <JobDetails spec={order.spec} />
        </>
      )}
    </main>
  );
}
