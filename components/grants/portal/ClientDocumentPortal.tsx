"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import PortalWelcome from "./PortalWelcome";
import PortalAdditionalDocuments, {
  type AdditionalDocument,
} from "./PortalAdditionalDocuments";
import styles from "./portal.module.css";
import {
  signatureDescription,
  signatureLabels,
  signatureTypeLabel,
  type SignatureCheck,
} from "@/lib/grants/signatures/status";
type Upload = SignatureCheck & {
  id: string;
  file_name: string;
  received_at: string;
};
type Document = {
  id: string;
  name: string;
  fileName: string;
  revision: string;
  uploads: Upload[];
};
type Package = {
  mode?: "collection" | "signatures";
  expiresAt: string;
  documents: Document[];
  additionalDocuments?: AdditionalDocument[];
};
const signingUrl =
  "https://www.gov.pl/web/gov/podpisz-dokument-elektronicznie-wykorzystaj-podpis-zaufany";
const downloadKey = (token: string) => `ideasol:grant-downloads:${token}`;
function savedDownloads(token: string): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(downloadKey(token)) || "{}",
    );
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(([, value]) => typeof value === "string"),
    );
  } catch {
    return {};
  }
}
function TransferIcon({ upload = false }: { upload?: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 16v4h16v-4" />
      <path d={upload ? "M12 16V4m-5 5 5-5 5 5" : "M12 4v12m-5-5 5 5 5-5"} />
    </svg>
  );
}
class PortalError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter = 0,
  ) {
    super(message);
  }
}
export default function ClientDocumentPortal({ token }: { token?: string }) {
  const base = `/api/grant-portal/${encodeURIComponent(token || "")}`;
  const [pack, setPack] = useState<Package | null>(null),
    [showDocuments, setShowDocuments] = useState(false),
    [finished, setFinished] = useState<"complete" | "incomplete" | null>(null),
    [pendingExit, setPendingExit] = useState<"finish" | "lock" | null>(null),
    [checking, setChecking] = useState(!!token),
    [code, setCode] = useState(""),
    [phoneHint, setPhoneHint] = useState(""),
    [codeSent, setCodeSent] = useState(false),
    [resendAt, setResendAt] = useState(0),
    [resendIn, setResendIn] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uploading, setUploading] = useState<string | null>(null),
    [downloading, setDownloading] = useState<string | null>(null),
    [downloaded, setDownloaded] = useState<Record<string, string>>({}),
    [downloadError, setDownloadError] = useState<Record<string, string>>({}),
    [progress, setProgress] = useState(0),
    [uploadError, setUploadError] = useState<Record<string, string>>({});
  const mounted = useRef(true),
    closingSession = useRef(false),
    exitDialog = useRef<HTMLDialogElement | null>(null),
    downloadRequest = useRef<AbortController | null>(null),
    xhr = useRef<XMLHttpRequest | null>(null);
  useEffect(() => {
    if (pendingExit) exitDialog.current?.showModal();
    else exitDialog.current?.close();
  }, [pendingExit]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      xhr.current?.abort();
      downloadRequest.current?.abort();
    };
  }, []);
  async function request<T>(suffix = "", init: RequestInit = {}): Promise<T> {
    const r = await fetch(base + suffix, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    const data = await r.json();
    if (!r.ok) {
      if (r.status === 401) setPack(null);
      throw new PortalError(
        data.error || "Nie udało się wykonać operacji. Spróbuj ponownie.",
        r.status,
        Number(r.headers.get("Retry-After")) || 0,
      );
    }
    return data;
  }
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch(base, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (r) => {
        const d = await r.json();
        if (r.ok) {
          setPack(d);
          setDownloaded(savedDownloads(token));
        } else if (r.status === 401) {
          const info = await fetch(base + "/login", {
            cache: "no-store",
            credentials: "same-origin",
            signal: controller.signal,
          });
          const login = await info.json();
          if (info.ok) setPhoneHint(login.phoneHint);
          else setError(login.error || "Nie udało się sprawdzić dostępu.");
        } else
          setError(
            d.error || "Link jest nieaktywny. Skontaktuj się z IdeaSol.",
          );
      })
      .catch((e) => {
        if (e.name !== "AbortError")
          setError(
            "Nie udało się połączyć. Sprawdź internet i odśwież stronę.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    return () => controller.abort();
  }, [base, token]);
  useEffect(() => {
    if (!token || pack || checking || phoneHint || finished) return;
    const controller = new AbortController();
    fetch(base + "/login", {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (r) => {
        const data = await r.json();
        if (r.ok) setPhoneHint(data.phoneHint);
        else setError(data.error || "Nie udało się sprawdzić dostępu.");
      })
      .catch((e) => {
        if (e.name !== "AbortError")
          setError("Nie udało się połączyć. Odśwież stronę.");
      });
    return () => controller.abort();
  }, [base, token, pack, checking, phoneHint, finished]);
  const verificationPending =
    pack?.documents.some((d) =>
      d.uploads.some(
        (u) =>
          !u.verification_status ||
          ["pending", "checking"].includes(u.verification_status),
      ),
    ) || false;
  useEffect(() => {
    if (!verificationPending) return;
    const controller = new AbortController();
    let working = false;
    const timer = setInterval(async () => {
      if (working || document.hidden || closingSession.current) return;
      working = true;
      try {
        const response = await fetch(base, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (response.ok) {
          const updated = await response.json();
          if (!controller.signal.aborted && !closingSession.current)
            setPack(updated);
        } else if (response.status === 401 && !closingSession.current)
          setPack(null);
      } catch {
        /* A temporary check error does not discard the received file. */
      } finally {
        working = false;
      }
    }, 8000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [base, verificationPending]);
  useEffect(() => {
    const update = () =>
      setResendIn(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    if (!resendAt) return;
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  async function sendCode() {
    setBusy(true);
    setError("");
    try {
      const result = await request<{ phoneHint: string; retryAfter: number }>(
        "/code",
        { method: "POST" },
      );
      setPhoneHint(result.phoneHint);
      setCodeSent(true);
      setCode("");
      setResendAt(Date.now() + result.retryAfter * 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nie udało się wysłać kodu.");
      if (e instanceof PortalError && e.retryAfter)
        setResendAt(Date.now() + e.retryAfter * 1000);
    } finally {
      setBusy(false);
    }
  }
  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request("/login", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      closingSession.current = false;
      setFinished(null);
      setCode("");
      setShowDocuments(false);
      setPack(await request<Package>());
      setDownloaded(savedDownloads(token || ""));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Nie udało się otworzyć dokumentów.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function lock(finish = false, confirmed = false) {
    if (closingSession.current || busy || uploading || downloading) return;
    if (!allReceived && !confirmed) {
      setPendingExit(finish ? "finish" : "lock");
      return;
    }
    setPendingExit(null);
    closingSession.current = true;
    setBusy(true);
    setError("");
    try {
      await request("/login", { method: "DELETE" });
      setPack(null);
      setShowDocuments(false);
      setCodeSent(false);
      setCode("");
      setResendAt(0);
      setFinished(finish ? (allReceived ? "complete" : "incomplete") : null);
      setError("");
      window.scrollTo({ top: 0 });
    } catch {
      closingSession.current = false;
      setError("Nie udało się zamknąć sesji. Spróbuj ponownie.");
    } finally {
      setBusy(false);
    }
  }
  async function download(doc: Document) {
    if (downloadRequest.current || !token) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(doc.id);
    setDownloadError((prev) => ({ ...prev, [doc.id]: "" }));
    try {
      const response = await fetch(`${base}/documents/${doc.id}`, {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 401) setPack(null);
        const data = await response.json().catch(() => ({}));
        throw new PortalError(
          data.error || "Nie udało się pobrać pliku. Spróbuj ponownie.",
          response.status,
        );
      }
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith("application/pdf"))
        throw new Error("Nie udało się pobrać pliku PDF. Spróbuj ponownie.");
      if (!mounted.current || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = doc.fileName;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      const next = {
        ...savedDownloads(token),
        ...downloaded,
        [doc.id]: doc.revision,
      };
      setDownloaded(next);
      try {
        localStorage.setItem(downloadKey(token), JSON.stringify(next));
      } catch {
        // A blocked browser store must not prevent this session's upload.
      }
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) {
        const message =
          e instanceof Error
            ? e.message
            : "Nie udało się pobrać pliku. Spróbuj ponownie.";
        setDownloadError((prev) => ({ ...prev, [doc.id]: message }));
        if (e instanceof PortalError && e.status === 401) setError(message);
      }
    } finally {
      downloadRequest.current = null;
      if (mounted.current) setDownloading(null);
    }
  }
  async function upload(doc: Document, file: File) {
    if (uploading || downloaded[doc.id] !== doc.revision) return;
    if (
      !file.name.toLowerCase().endsWith(".pdf") ||
      file.size < 1 ||
      file.size > 20 * 1024 * 1024
    ) {
      setUploadError((prev) => ({
        ...prev,
        [doc.id]: "Wybierz podpisany PDF o rozmiarze do 20 MB.",
      }));
      return;
    }
    setUploading(doc.id);
    setProgress(0);
    setUploadError((prev) => ({ ...prev, [doc.id]: "" }));
    try {
      const ticket = await request<{ uploadId: string; uploadUrl: string }>(
        "/uploads",
        {
          method: "POST",
          body: JSON.stringify({
            documentId: doc.id,
            fileName: file.name,
            size: file.size,
          }),
        },
      );
      await new Promise<void>((resolve, reject) => {
        const x = new XMLHttpRequest();
        xhr.current = x;
        x.open("PUT", ticket.uploadUrl);
        x.timeout = 180000;
        x.setRequestHeader("Content-Type", "application/pdf");
        x.upload.onprogress = (e) => {
          if (e.lengthComputable && mounted.current)
            setProgress(Math.min(95, Math.round((e.loaded / e.total) * 95)));
        };
        x.onload = () =>
          x.status >= 200 && x.status < 300
            ? resolve()
            : reject(
                new Error("Nie udało się przesłać pliku. Spróbuj ponownie."),
              );
        x.onerror = () =>
          reject(new Error("Połączenie zostało przerwane. Spróbuj ponownie."));
        x.ontimeout = () =>
          reject(new Error("Przesyłanie trwało zbyt długo. Spróbuj ponownie."));
        x.onabort = () => reject(new Error("Przesyłanie przerwane."));
        x.send(file);
      });
      await request("/uploads", {
        method: "PATCH",
        body: JSON.stringify({ uploadId: ticket.uploadId }),
      });
      if (mounted.current) {
        setProgress(100);
        setPack(await request<Package>());
      }
    } catch (e) {
      if (mounted.current)
        setUploadError((prev) => ({
          ...prev,
          [doc.id]:
            e instanceof Error ? e.message : "Nie udało się przesłać pliku.",
        }));
    } finally {
      if (mounted.current) setUploading(null);
      xhr.current = null;
    }
  }
  const collection = pack?.mode === "collection";
  const received = pack?.documents.filter((d) => d.uploads.length).length || 0;
  const allReceived =
    !!pack &&
    received === pack.documents.length &&
    !(pack?.additionalDocuments || []).some(
      (doc) => doc.requested && !doc.uploads.length,
    );
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <Image
            src="/brand/ideasol-portal.png"
            alt="IdeaSol"
            width={720}
            height={706}
            className={styles.logo}
            unoptimized
            loading="eager"
          />
          <span className={styles.brandLabel}>Dokumenty do dotacji</span>
        </div>
        <div className={styles.private}>Twoja bezpieczna przestrzeń</div>
      </header>
      <div className={styles.content}>
        <div className={styles.eyebrow}>
          PRZYDOMOWE MAGAZYNY ENERGII · CZĘŚĆ 2
        </div>
        <h1>
          {finished
            ? finished === "complete"
              ? "Dziękujemy, dokumenty zostały przesłane!"
              : "Możesz wrócić do dokumentów później"
            : pack
              ? showDocuments
                ? collection
                  ? "Uzupełnij dokumenty"
                  : "Dokumenty do podpisu"
                : "Witaj w kreatorze dokumentacji dotacyjnej"
              : "Twoje dokumenty,\nw jednym miejscu."}
        </h1>
        <p className={styles.lead}>
          {finished
            ? "Możesz bezpiecznie zamknąć tę stronę."
            : pack
              ? showDocuments
                ? collection
                  ? "Prześlij wskazane załączniki, abyśmy mogli przygotować dokumentację do Twojego wniosku."
                  : "Pobierz dokumenty, podpisz je elektronicznie lub odręcznie i prześlij tutaj. Wszystko pod tym samym linkiem."
                : "Program priorytetowy „Przydomowe Magazyny Energii — część 2”."
              : "Bezpiecznie przekaż dokumenty potrzebne do przygotowania wniosku o dotację."}
        </p>
        {finished ? (
          <section className={styles.completed} role="status">
            <div className={styles.completedIcon} aria-hidden="true">
              <svg
                width="36"
                height="36"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {finished === "complete" ? (
                  <path d="m5 12 4 4L19 6" />
                ) : (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </>
                )}
              </svg>
            </div>
            <h2>
              {finished === "complete"
                ? "Wszystkie wymagane pliki są zapisane"
                : "Zakończono na teraz"}
            </h2>
            <p>
              {finished === "complete"
                ? "Zespół IdeaSol sprawdzi dokumenty. Jeśli będziemy potrzebować uzupełnień, skontaktujemy się z Tobą."
                : "Przesłane dotychczas pliki pozostają zapisane. Kiedy skompletujesz brakujące dokumenty, wróć do kreatora linkiem z wiadomości e-mail i wgraj je."}
            </p>
            <p>
              Dostęp do dokumentów w tej sesji został zamknięty. W razie
              potrzeby możesz wrócić przez link z wiadomości e-mail i zalogować
              się nowym kodem SMS.
            </p>
          </section>
        ) : !token ? (
          <section className={styles.login}>
            <h2>Otwórz link z wiadomości e-mail</h2>
            <p>
              Każdy klient otrzymuje własny link. Znajdziesz go w e-mailu od
              IdeaSol dotyczącym dokumentów do dotacji.
            </p>
            <p>
              Jeśli nie masz wiadomości, napisz na{" "}
              <a href="mailto:dotacje@ideasol.pl">dotacje@ideasol.pl</a>.
            </p>
          </section>
        ) : checking ? (
          <section className={styles.login} aria-live="polite">
            Sprawdzamy dostęp do dokumentów…
          </section>
        ) : !pack ? (
          <section className={styles.login}>
            <div className={styles.lockIcon} aria-hidden="true">
              ⌑
            </div>
            <h2>Zaloguj się do dokumentów</h2>
            <p>
              Zalogowanie wymaga hasła jednorazowego, które wyślemy na numer
              telefonu{" "}
              {phoneHint ? (
                <strong className={styles.phoneHint}>{phoneHint}</strong>
              ) : (
                "z umowy"
              )}
              .
            </p>
            {codeSent && (
              <p role="status" className={styles.codeSent}>
                Kod został wysłany SMS-em. Wpisz go poniżej. Jest ważny 10
                minut.
              </p>
            )}
            {codeSent && (
              <form onSubmit={unlock}>
                <label htmlFor="portal-code">Jednorazowy kod z SMS-a</label>
                <input
                  id="portal-code"
                  className={styles.otpInput}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  autoComplete="one-time-code"
                  spellCheck={false}
                  required
                  maxLength={6}
                  aria-describedby={error ? "portal-error" : "portal-code-help"}
                />
                <p id="portal-code-help" className={styles.help}>
                  Wpisz 6 cyfr z ostatniej wiadomości.
                </p>
                <button
                  className={styles.primary}
                  disabled={busy || code.length !== 6}
                >
                  {busy ? "Sprawdzamy…" : "Zaloguj się"}
                </button>
              </form>
            )}
            {error && (
              <p id="portal-error" role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <button
              type="button"
              className={codeSent ? styles.resend : styles.primary}
              disabled={busy || !phoneHint || resendIn > 0}
              onClick={() => void sendCode()}
            >
              {resendIn > 0
                ? `Wyślij kod ponownie za ${resendIn} s`
                : busy
                  ? "Wysyłamy…"
                  : codeSent
                    ? "Wyślij kod ponownie"
                    : "Wyślij kod"}
            </button>
            <p className={styles.help}>
              Nie masz dostępu do tego numeru?{" "}
              <a href="tel:+48412020238">Zadzwoń: 41 202 02 38</a>.
            </p>
          </section>
        ) : !showDocuments ? (
          <PortalWelcome
            collection={collection}
            busy={busy}
            error={error}
            onClose={() => void lock()}
            onContinue={() => {
              setShowDocuments(true);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          <>
            <div className={styles.toolbar}>
              <button
                type="button"
                disabled={!!uploading || !!downloading || busy}
                onClick={() => {
                  setShowDocuments(false);
                  window.scrollTo({ top: 0 });
                }}
              >
                Jak przygotować dokumenty
              </button>
              <a href={`${base}/instruction`} className={styles.textLink}>
                <TransferIcon />{" "}
                {collection
                  ? "Instrukcja uzupełnienia (PDF)"
                  : "Instrukcja podpisania (PDF)"}
              </a>
              <button
                type="button"
                onClick={() => void lock()}
                disabled={busy || !!uploading || !!downloading}
              >
                Zamknij dostęp
              </button>
            </div>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            {!collection && (
              <>
                <ol className={styles.steps}>
                  <li>
                    <b>1</b>
                    <div>
                      <strong>Pobierz</strong>
                      <span>Zapisz trzy pliki PDF na urządzeniu.</span>
                    </div>
                  </li>
                  <li>
                    <b>2</b>
                    <div>
                      <strong>Podpisz</strong>
                      <a
                        href={signingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Otwórz usługę podpisu zaufanego ↗
                      </a>
                    </div>
                  </li>
                  <li>
                    <b>3</b>
                    <div>
                      <strong>Odeślij</strong>
                      <span>Wgraj poniżej podpisane pliki PDF.</span>
                    </div>
                  </li>
                </ol>
                <section className={styles.documents} aria-label="Dokumenty">
                  <div className={styles.sectionHeading}>
                    <h2>Twój pakiet dokumentów</h2>
                    <span>{received} z 3 odesłano</span>
                  </div>
                  {pack.documents.map((doc, i) => (
                    <article className={styles.card} key={doc.id}>
                      <div className={styles.documentTitle}>
                        <span className={styles.pdfIcon} aria-hidden="true">
                          PDF
                        </span>
                        <div>
                          <small>
                            DOKUMENT {String(i + 1).padStart(2, "0")}
                          </small>
                          <h3>{doc.name}</h3>
                        </div>
                        <span
                          className={
                            doc.uploads.length
                              ? styles.received
                              : styles.waiting
                          }
                        >
                          {doc.uploads.length ? "✓ Odebrano" : "Do odesłania"}
                        </span>
                      </div>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.download}
                          onClick={() => void download(doc)}
                          disabled={!!downloading}
                          aria-busy={downloading === doc.id}
                        >
                          <TransferIcon />
                          {downloading === doc.id
                            ? "Pobieranie…"
                            : "Pobierz do podpisu"}
                        </button>
                        <label
                          className={`${styles.upload} ${uploading || downloaded[doc.id] !== doc.revision ? styles.disabled : ""}`}
                        >
                          <span>
                            <TransferIcon upload />
                            {doc.uploads.length
                              ? "Wgraj poprawioną wersję"
                              : "Wgraj podpisany PDF"}
                          </span>
                          <input
                            aria-label={`Wgraj podpisany PDF: ${doc.name}`}
                            type="file"
                            accept=".pdf,application/pdf"
                            disabled={
                              !!uploading || downloaded[doc.id] !== doc.revision
                            }
                            aria-describedby={`download-status-${doc.id}`}
                            onChange={(e) => {
                              const f = e.currentTarget.files?.[0];
                              e.currentTarget.value = "";
                              if (f) void upload(doc, f);
                            }}
                          />
                        </label>
                      </div>
                      <p
                        id={`download-status-${doc.id}`}
                        className={styles.downloadStatus}
                        role="status"
                      >
                        {downloaded[doc.id] === doc.revision
                          ? "Po podpisaniu dokumentu możesz wgrać go tutaj."
                          : "Najpierw pobierz ten dokument, aby odblokować wgrywanie."}
                      </p>
                      {downloadError[doc.id] && (
                        <p role="alert" className={styles.error}>
                          {downloadError[doc.id]}
                        </p>
                      )}
                      {uploading === doc.id && (
                        <div className={styles.uploadProgress} role="status">
                          <progress value={progress} max={100} />
                          <span>
                            {progress >= 95
                              ? "Sprawdzamy plik…"
                              : `Przesyłanie ${progress}%`}
                          </span>
                        </div>
                      )}
                      {uploadError[doc.id] && (
                        <p role="alert" className={styles.error}>
                          {uploadError[doc.id]}
                        </p>
                      )}
                      {!!doc.uploads.length && (
                        <div
                          className={`${styles.receipt} ${doc.uploads[0].verification_status === "invalid" ? styles.checkFailed : doc.uploads[0].verification_status === "verified" ? styles.checkVerified : styles.checkPending}`}
                          aria-live="polite"
                        >
                          <strong>
                            {
                              signatureLabels[
                                doc.uploads[0].verification_status || "pending"
                              ]
                            }
                          </strong>
                          <p>
                            {signatureDescription(
                              doc.uploads[0].verification_reason,
                            )}
                          </p>
                          <p>
                            {new Date(
                              doc.uploads[0].received_at,
                            ).toLocaleString("pl-PL")}{" "}
                            ·{" "}
                            <a href={`${base}/uploads/${doc.uploads[0].id}`}>
                              {doc.uploads[0].file_name}
                            </a>
                          </p>
                          {!!doc.uploads[0].verification_result?.signers
                            ?.length && (
                            <details className={styles.signatureDetails}>
                              <summary>Szczegóły podpisów</summary>
                              {doc.uploads[0].verification_result.signers.map(
                                (signer, index) => (
                                  <dl key={index}>
                                    <dt>Podpisujący {index + 1}</dt>
                                    <dd>{signer.name}</dd>
                                    <dt>Data i godzina wskazana w podpisie</dt>
                                    <dd>
                                      {signer.signedAt
                                        ? new Date(
                                            signer.signedAt,
                                          ).toLocaleString("pl-PL", {
                                            timeZone: "Europe/Warsaw",
                                          })
                                        : "Brak informacji"}
                                    </dd>
                                    <dt>Status podpisu</dt>
                                    <dd>
                                      {signer.indication === "TOTAL_PASSED"
                                        ? "Ważny"
                                        : signer.indication === "TOTAL_FAILED"
                                          ? "Nieprawidłowy"
                                          : "Niepotwierdzony"}
                                    </dd>
                                    <dt>Rodzaj</dt>
                                    <dd>
                                      {signatureTypeLabel(signer.qualification)}
                                    </dd>
                                  </dl>
                                ),
                              )}
                            </details>
                          )}
                          {doc.uploads.length > 1 && (
                            <details>
                              <summary>
                                Poprzednie wersje ({doc.uploads.length - 1})
                              </summary>
                              {doc.uploads.slice(1).map((u) => (
                                <p key={u.id}>
                                  <a href={`${base}/uploads/${u.id}`}>
                                    {u.file_name}
                                  </a>{" "}
                                  ·{" "}
                                  {new Date(u.received_at).toLocaleString(
                                    "pl-PL",
                                  )}
                                </p>
                              ))}
                            </details>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </section>
                <section
                  className={styles.signing}
                  aria-labelledby="signing-heading"
                >
                  <h2 id="signing-heading">Teraz podpisz pobrane dokumenty</h2>
                  <p>
                    Przejdź na GOV.pl i podpisz każdy z trzech plików podpisem
                    zaufanym. Zapisz podpisane dokumenty na swoim urządzeniu,
                    następnie wróć tutaj i wgraj je przy odpowiednich pozycjach.
                  </p>
                  <a
                    className={styles.signingLink}
                    href={signingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-describedby="signing-new-tab"
                  >
                    Przejdź do GOV.pl i podpisz dokumenty
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path d="M14 4h6v6M20 4l-9 9M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" />
                    </svg>
                  </a>
                  <small id="signing-new-tab">
                    GOV.pl otworzy się w nowej karcie. Ta strona pozostanie
                    otwarta.
                  </small>
                </section>
              </>
            )}
            <PortalAdditionalDocuments
              collection={collection}
              documents={pack.additionalDocuments || []}
              base={base}
              request={request}
              uploading={uploading}
              onUploading={setUploading}
              onComplete={async () => {
                const updated = await request<Package>();
                if (mounted.current) setPack(updated);
              }}
            />
            <div className={styles.note} role="status">
              {allReceived ? (
                <>
                  <strong>
                    Dziękujemy! Otrzymaliśmy wszystkie wymagane dokumenty.
                  </strong>
                  <p>
                    Zespół IdeaSol sprawdzi przesłane pliki. W razie potrzeby
                    skontaktujemy się z Tobą.
                  </p>
                </>
              ) : (
                <>
                  <strong>Możesz wrócić później.</strong>
                  <p>
                    Przesłane pliki są zapisane. Pozostałe dokumenty odeślesz
                    pod tym samym linkiem.
                  </p>
                </>
              )}
              <button
                type="button"
                className={`${styles.primary} ${styles.finishButton}`}
                disabled={busy || !!uploading || !!downloading}
                onClick={() => void lock(true)}
              >
                {busy ? "Kończymy…" : "Zakończ"}
              </button>
              {error && (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              )}
              <small>
                Link aktywny do{" "}
                {new Date(pack.expiresAt).toLocaleDateString("pl-PL")}.
              </small>
            </div>
          </>
        )}
      </div>
      <dialog
        ref={exitDialog}
        className={styles.exitDialog}
        aria-labelledby="exit-title"
        aria-describedby="exit-message"
        onCancel={() => setPendingExit(null)}
      >
        <h2 id="exit-title">Wciąż brakuje dokumentów</h2>
        <p id="exit-message">
          Szanowny Kliencie. Wciąż nie dostarczyłeś wszystkich wymaganych
          dokumentów. Kiedy skompletujesz braki, wróć do kreatora linkiem z
          wiadomości e-mail i wgraj je.
        </p>
        <div className={styles.exitActions}>
          <button
            type="button"
            className={styles.exitCancel}
            onClick={() => setPendingExit(null)}
          >
            Wróć do dokumentów
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={() => void lock(pendingExit === "finish", true)}
          >
            Zakończ na teraz
          </button>
        </div>
      </dialog>
      <footer className={styles.footer}>
        <strong>Potrzebujesz pomocy?</strong>
        <a href="tel:+48412020238">Infolinia: 41 202 02 38</a>
        <a href="mailto:dotacje@ideasol.pl">dotacje@ideasol.pl</a>
        <span>IdeaSol Sp. z o.o. · ul. Złota 23/101, 25-015 Kielce</span>
      </footer>
    </main>
  );
}
