export const grantMailbox = "dotacje@ideasol.pl";
export const grantMailSubject = "IdeaSol — dokumenty do dotacji PME2";
export function grantSmsText(password: string) {
  return `Haslo do otwarcia dokumentow dotacyjnych wyslanych na adres e-mail: ${password}`;
}
function safeLink(url: string) {
  const link = new URL(url);
  if (
    link.protocol !== "https:" ||
    !/^[a-z0-9-]+\.sharepoint\.com$/i.test(link.hostname)
  )
    throw new Error("Niepoprawny link do dokumentów.");
  return link.href;
}
const intro =
  "W załączniku przesyłamy instrukcję podpisania dokumentów do dotacji Przydomowe Magazyny Energii cz.2. Polecamy podpisanie dokumentów podpisem zaufanym.";
const passwordInfo =
  "Do otwarcia folderu z dokumentami wymagane jest hasło, które wysłaliśmy na numer telefonu z umowy.";
const returnInfo =
  "Podpisane elektronicznie dokumenty prosimy odesłać w odpowiedzi na ten e-mail lub w przypadku dokumentów papierowych na adres";
export function grantMailText(url: string) {
  return `Dzień dobry,\n\n${intro}\n\nDokumenty można pobrać pod tym adresem:\n${safeLink(url)}\n${passwordInfo}\n\n${returnInfo}\n\nIdeaSol Sp. z o.o.\nul. Złota 23/101\n25-015 Kielce\n\nZ pozdrowieniami\nZespół IdeaSol`;
}
export function grantMailHtml(url: string) {
  const href = safeLink(url)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<p>Dzień dobry,</p><p>${intro}</p><p>Dokumenty można pobrać <a href="${href}"><strong>pod tym adresem.</strong></a> ${passwordInfo}</p><p>${returnInfo}</p><p>IdeaSol Sp. z o.o.<br>ul. Złota 23/101<br>25-015 Kielce</p><p>Z pozdrowieniami<br>Zespół IdeaSol</p>`;
}
