"use client";

import { useEffect, useRef, useState } from "react";
import type { LoginInfo, PortalView } from "@/lib/scheduling/model";
import { dayLabel, rememberedDays } from "@/lib/scheduling/model";
import InstallerReply, { MessageHistory } from "./InstallerReply";
import {
  card,
  eyebrow,
  input,
  JobDetails,
  label,
  primary,
  secondary,
} from "./Shared";

type Login = { session: string; remainingMs: number; view: PortalView };
type Gate = LoginInfo | Login;

async function portal<T>(
  action:
    | "open"
    | "requestCode"
    | "verify"
    | "view"
    | "reply"
    | "comment"
    | "logout",
  data: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch("/api/montaz", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...data,
      action,
      link: window.location.hash.slice(1),
    }),
  });
  const body = await response.json();
  if (!response.ok) {
    if (
      (action === "view" || action === "reply" || action === "comment") &&
      [401, 404].includes(response.status)
    )
      window.location.reload();
    throw new Error(body.error);
  }
  return body;
}

export default function InstallerGate() {
  const tabs = useRef<BroadcastChannel | null>(null);
  const [info, setInfo] = useState<LoginInfo | null>(null);
  const [login, setLogin] = useState<Login | null>(null);
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(0);
  const [needsLink, setNeedsLink] = useState(false);
  useEffect(() => {
    let current = true;
    const reload = () => window.location.reload();
    const onPage = (event: PageTransitionEvent) => {
      if (event.persisted) reload();
    };
    window.addEventListener("hashchange", reload);
    window.addEventListener("pageshow", onPage);
    const opening = window.location.hash
      ? portal<Gate>("open")
      : Promise.resolve(null);
    opening
      .then((data) => {
        if (!current) return;
        if (!data) return setNeedsLink(true);
        if ("view" in data) return setLogin(data);
        setInfo(data);
        setWait(data.retryAfter);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
      window.removeEventListener("hashchange", reload);
      window.removeEventListener("pageshow", onPage);
    };
  }, []);
  useEffect(() => {
    if (!wait || login) return;
    const timer = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(timer);
  }, [wait, login]);
  const session = login?.session;
  const remainingMs = login?.remainingMs;
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("montaz:" + window.location.hash);
    tabs.current = channel;
    channel.onmessage = ({ data }) => {
      if ((data === "logout" && session) || (data === "login" && !session))
        window.location.reload();
    };
    return () => {
      tabs.current = null;
      channel.close();
    };
  }, [session]);
  useEffect(() => {
    if (!session || remainingMs === undefined) return;
    const timer = setTimeout(() => window.location.reload(), remainingMs);
    return () => clearTimeout(timer);
  }, [session, remainingMs]);
  useEffect(() => {
    if (!login) return;
    const { session, view: current } = login;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const view = await portal<PortalView>("view", { session });
        setLogin((previous) =>
          previous === login ? { ...login, view } : previous,
        );
      } catch {
        /* Keep the form during a temporary connection loss. */
      }
    };
    const timer =
      current.result === "open" && current.messages.some((m) => !m.response)
        ? window.setInterval(refresh, 20000)
        : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [login]);

  async function submit(action: "requestCode" | "verify") {
    if (busy) return;
    if (navigator.cookieEnabled === false) {
      setError(
        "Aby się zalogować, zezwól na pliki cookie dla tej strony i odśwież ją przed zamówieniem kodu.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await portal<Gate>(
        action,
        action === "verify" ? { code, remember } : {},
      );
      if ("view" in data) {
        setLogin(data);
        tabs.current?.postMessage("login");
      } else {
        setInfo(data);
        setWait(data.retryAfter);
      }
      setCode("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Spróbuj ponownie.");
    } finally {
      setBusy(false);
    }
  }
  if (needsLink)
    return (
      <section className={card}>
        <p className={eyebrow}>Zapytanie o montaż</p>
        <h1 className="mt-1 text-2xl font-bold">Otwórz link z zaproszenia</h1>
        <p className="mt-3 text-slate-600">
          Każda ekipa ma swój link w wiadomości od IdeaSol. Otwórz go i poproś o
          jednorazowy kod SMS. Po wyborze wykonawcy pod tym samym linkiem
          sprawdzisz wynik.
        </p>
      </section>
    );
  if (!login) {
    if (!info)
      return (
        <p className={card} role="status">
          {error || "Sprawdzam link…"}
        </p>
      );
    return (
      <section className={card + " space-y-5"}>
        <div>
          <p className={eyebrow}>Dostęp do zapytania</p>
          <h1 className="mt-1 text-2xl font-bold">Potwierdź numer telefonu</h1>
          <p className="mt-3 text-slate-600">
            Do otwarcia zapytania potrzebujesz jednorazowego kodu SMS dla numeru{" "}
            <strong className="whitespace-nowrap text-slate-900">
              {info.phone}
            </strong>
            .
          </p>
        </div>
        {info.requested && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit("verify");
            }}
          >
            <p className="rounded-xl bg-slate-50 p-4 text-sm leading-6">
              Wpisz sześciocyfrowy kod z SMS-a. Kod jest ważny 5 minut.
            </p>
            <label className={label}>
              Kod SMS
              <input
                required
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                className={
                  input + " text-center font-mono text-2xl tracking-[0.3em]"
                }
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <label className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700"
              />
              <span>
                <strong>
                  Zapamiętaj tę przeglądarkę na {rememberedDays} dni
                </strong>
                <span className="mt-1 block">
                  Odznacz na wspólnym urządzeniu. W trybie prywatnym po
                  zamknięciu okna możesz potrzebować nowego kodu.
                </span>
              </span>
            </label>
            <button
              className={primary + " w-full"}
              disabled={busy || code.length !== 6}
            >
              Potwierdź kod
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm font-bold text-red-700">
            {error}
          </p>
        )}
        <button
          className={(info.requested ? secondary : primary) + " w-full"}
          disabled={busy || wait > 0}
          onClick={() => void submit("requestCode")}
        >
          {wait
            ? "Nowy kod za " + wait + " s"
            : info.requested
              ? "Poproś o nowy kod"
              : "Poproś o kod SMS"}
        </button>
      </section>
    );
  }
  const { view } = login;
  return (
    <>
      {view.result === "notSelected" ? (
        <section className={card}>
          <p className={eyebrow}>Zapytanie zakończone</p>
          <h1 className="mt-2 text-xl font-bold">
            Do tego montażu wybrano inną ekipę.
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Dziękujemy za poświęcony czas.
          </p>
        </section>
      ) : view.result === "selected" ? (
        <>
          <section className={card + " border-teal-600"}>
            <p className={eyebrow}>{view.name}</p>
            <h1 className="mt-1 text-2xl font-bold">Wybraliśmy Waszą ekipę</h1>
            <p className="mt-3 font-semibold">{dayLabel(view.date)}</p>
          </section>
          <JobDetails
            spec={{ ...view.spec, rate: view.rate }}
            confirmedDate={view.date}
          />
        </>
      ) : (
        <InstallerReply
          view={view}
          comment={async (messageId, text) => {
            const updated = await portal<PortalView>("comment", {
              session: login.session,
              messageId,
              text,
            });
            setLogin({ ...login, view: updated });
          }}
          reply={async (payload) => {
            try {
              const updated = await portal<PortalView>("reply", {
                ...payload,
                session: login.session,
              });
              setLogin({ ...login, view: updated });
            } catch (e) {
              const latest = await portal<PortalView>("view", {
                session: login.session,
              });
              if (latest.result !== "open" || latest.answer)
                setLogin({ ...login, view: latest });
              else throw e;
            }
          }}
        />
      )}
      {view.result !== "open" && view.messages?.length ? (
        <section className={card + " space-y-3"}>
          <h2 className="text-lg font-bold">Wasze wiadomości</h2>
          <MessageHistory messages={view.messages} />
        </section>
      ) : null}
      {error && (
        <p role="alert" className="text-sm font-bold text-red-700">
          {error}
        </p>
      )}
      <button
        type="button"
        className={secondary}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await portal("logout", { session: login.session });
            tabs.current?.postMessage("logout");
            window.location.reload();
          } catch {
            setError(
              "Nie udało się potwierdzić wylogowania. Sprawdź połączenie i spróbuj ponownie.",
            );
            setBusy(false);
          }
        }}
      >
        Wyloguj
      </button>
    </>
  );
}
