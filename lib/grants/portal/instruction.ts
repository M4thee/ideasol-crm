import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
export const SIGNING_URL =
  "https://www.gov.pl/web/gov/podpisz-dokument-elektronicznie-wykorzystaj-podpis-zaufany";
export async function portalInstructionPdf(collection = false) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(
    await readFile(path.join(process.cwd(), "public/fonts/DejaVuSans.ttf")),
    { subset: false },
  );
  const bold = await pdf.embedFont(
    await readFile(
      path.join(process.cwd(), "assets/grants/pme2/Carlito-Bold.ttf"),
    ),
    { subset: true },
  );
  const page = pdf.addPage([595.28, 841.89]);
  let y = 780;
  const ink = rgb(0.08, 0.14, 0.23),
    green = rgb(0, 0.43, 0.32);
  function text(value: string, size = 11, font = regular, color = ink) {
    const lines: string[] = [];
    let line = "";
    for (const word of value.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > 485 && line) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) lines.push(line);
    for (const l of lines) {
      page.drawText(l, { x: 55, y, size, font, color });
      y -= size * 1.6;
    }
    y -= 8;
  }
  text(
    collection
      ? "IDEASOL / UZUPEŁNIENIE DOKUMENTÓW"
      : "IDEASOL / DOKUMENTY DO PODPISU",
    12,
    bold,
    green,
  );
  y -= 12;
  text("Przydomowe Magazyny Energii cz. 2", 23, bold);
  text(
    collection
      ? "Instrukcja uzupełnienia dokumentów"
      : "Instrukcja podpisania i odesłania dokumentów",
    15,
    bold,
  );
  y -= 18;
  const steps = collection
    ? [
        [
          "1. Otwórz kreator",
          "Skorzystaj z indywidualnego linku w wiadomości e-mail od IdeaSol. Kliknij „Wyślij kod” i wpisz jednorazowy kod z SMS-a. Kod jest ważny 10 minut. Nie potrzebujesz konta ani loginu do CRM.",
        ],
        [
          "2. Sprawdź listę brakujących dokumentów",
          "Przy każdej pozycji znajdziesz wyjaśnienie, jaki dokument jest potrzebny. Przygotuj czytelne pliki, na których widać wszystkie wymagane dane.",
        ],
        [
          "3. Wgraj załączniki",
          "Przy odpowiedniej pozycji kliknij „Wybierz pliki”, wskaż dokumenty i kliknij „Prześlij”. Możesz dodać PDF lub zdjęcia JPG, PNG i WebP. Do dokumentacji fotograficznej wybierz zdjęcia. Maksymalnie 20 MB na plik i 80 MB w jednej pozycji.",
        ],
        [
          "4. Sprawdź potwierdzenie i zakończ",
          "Po wgraniu pliku zobaczysz status „Dostarczono”. Kliknij „Zakończ”. Jeśli nie masz jeszcze wszystkich załączników, wróć później, korzystając z tego samego linku. Wcześniej przesłane pliki pozostaną zapisane.",
        ],
      ]
    : [
        [
          "1. Otwórz swoją stronę dokumentów",
          "Skorzystaj z indywidualnego linku w wiadomości e-mail od IdeaSol. Kliknij „Wyślij kod” i wpisz jednorazowy kod z SMS-a. Kod jest ważny 10 minut. Nie potrzebujesz konta ani loginu do CRM.",
        ],
        [
          "2. Pobierz trzy dokumenty",
          "Zapisz na swoim urządzeniu oświadczenie DNSH, protokół odbioru i pełnomocnictwo. Sprawdź dane przed podpisaniem. Jeżeli wymagają poprawy, skontaktuj się z IdeaSol.",
        ],
        [
          "3. Podpisz każdy plik",
          "Otwórz rządową usługę „Podpisz dokument elektronicznie” (adres poniżej). Wybierz pobrany plik PDF i podpis zaufany. Postępuj według instrukcji usługi, a następnie pobierz podpisany PDF na urządzenie. Powtórz dla pozostałych dokumentów.",
        ],
        [
          "4. Odeślij podpisane dokumenty",
          "Wróć do tego samego linku z e-maila. Przy odpowiednim dokumencie wybierz „Wgraj podpisany PDF” i wskaż podpisany plik. Poczekaj na potwierdzenie odbioru. Możesz wrócić później i przesłać brakujące dokumenty.",
        ],
      ];
  for (const [title, body] of steps) {
    text(title, 14, bold, green);
    text(body);
    y -= 9;
  }
  if (!collection) {
    text(
      "Nie edytuj ani nie scalaj PDF-ów po podpisaniu. Prześlij dokładnie plik pobrany z usługi podpisywania. Przyjmujemy pliki PDF do 20 MB.",
      10,
    );
    y -= 6;
    text("Rządowa usługa podpisywania:", 10, bold);
    text(SIGNING_URL, 8);
    text(
      "Po przesłaniu pliku zobaczysz status sprawdzenia podpisu. Jeżeli dokument wymaga wyjaśnienia, pomoże Ci zespół IdeaSol.",
      10,
    );
  }
  page.drawLine({
    start: { x: 55, y: 71 },
    end: { x: 540, y: 71 },
    color: rgb(0.85, 0.89, 0.88),
    thickness: 1,
  });
  page.drawText("Pomoc: dotacje@ideasol.pl  |  41 202 02 38", {
    x: 55,
    y: 48,
    size: 10,
    font: regular,
    color: ink,
  });
  pdf.setTitle(
    collection
      ? "IdeaSol — instrukcja uzupełnienia dokumentów PME2"
      : "IdeaSol — instrukcja podpisania dokumentów PME2",
  );
  pdf.setAuthor("IdeaSol");
  return Buffer.from(await pdf.save());
}
