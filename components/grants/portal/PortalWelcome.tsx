import styles from "./portal.module.css";

export default function PortalWelcome({
  collection = false,
  onContinue,
  onClose,
  busy,
  error,
}: {
  collection?: boolean;
  onContinue: () => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  return (
    <section className={styles.welcome} aria-label="Jak przygotować dokumenty">
      {collection ? (
        <>
          <p className={styles.welcomeIntro}>
            W kolejnym kroku uzupełnisz brakujące załączniki potrzebne do
            przygotowania dokumentacji do wniosku o dofinansowanie.
          </p>
          <div className={styles.postalInstructions}>
            <h2>Przygotuj wskazane dokumenty</h2>
            <p>
              Przy każdej pozycji znajdziesz opis wymaganego dokumentu. Wybierz
              czytelne pliki PDF lub zdjęcia i kliknij „Prześlij”. Poczekaj na
              potwierdzenie odbioru.
            </p>
            <p>
              Jeśli nie masz jeszcze wszystkich załączników, możesz wrócić
              później, korzystając z tego samego linku z wiadomości e-mail.
              Przesłane pliki zostaną zachowane.
            </p>
          </div>
        </>
      ) : (
        <>
          <p className={styles.welcomeIntro}>
            W kolejnym kroku pobierzesz dokumenty, które wymagają Twojego
            podpisu i są niezbędne do złożenia wniosku o dofinansowanie. Jeśli
            będzie to potrzebne, uzupełnisz również brakujące załączniki.
          </p>
          <div className={styles.welcomeOptions}>
            <section>
              <span className={styles.welcomeBadge}>Najszybszy sposób</span>
              <h2>Podpisz elektronicznie</h2>
              <p>
                Dokumenty najszybciej podpiszesz podpisem zaufanym lub
                kwalifikowanym. Następnie prześlij podpisane pliki do nas w tym
                samym kreatorze.
              </p>
            </section>
            <section>
              <span className={styles.welcomeBadge}>Wersja papierowa</span>
              <h2>Wydrukuj i podpisz</h2>
              <p>
                Jeśli wolisz podpisać dokumenty odręcznie, wydrukuj je i złóż
                podpisy w miejscach oznaczonych jako „podpis wnioskodawcy”.
              </p>
            </section>
          </div>
          <aside className={styles.notaryNotice}>
            <strong>Pamiętaj!</strong>
            <p>
              Jeśli wybierzesz dokumenty papierowe,{" "}
              <strong>
                podpis złożony na pełnomocnictwie musi zostać poświadczony przez
                notariusza.
              </strong>
            </p>
          </aside>
          <div className={styles.postalInstructions}>
            <h2>Jak przekazać dokumenty papierowe?</h2>
            <p>
              Podpisane dokumenty możesz zeskanować i przesłać w kreatorze jako
              pliki PDF albo wysłać pocztą lub kurierem na adres:
            </p>
            <address>
              <strong>IdeaSol Sp. z o.o.</strong>
              <br />
              ul. Złota 23/101
              <br />
              25-015 Kielce
            </address>
            <p>
              Z dopiskiem: <strong>PME2</strong>.
            </p>
          </div>
        </>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className={styles.primary}
        onClick={onContinue}
        disabled={busy}
      >
        Dalej — przejdź do dokumentów
      </button>
      <button
        type="button"
        className={styles.welcomeClose}
        onClick={onClose}
        disabled={busy}
      >
        Zamknij dostęp
      </button>
    </section>
  );
}
