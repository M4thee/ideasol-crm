import { isPortalUrl } from "./portal/security";
export const grantMailbox = "dotacje@ideasol.pl";
export const grantMailSubject = "IdeaSol — dokumenty do dotacji PME2";
export function grantSmsText(password: string) {
  return `Haslo do otwarcia dokumentow dotacyjnych wyslanych na adres e-mail: ${password}`;
}
function safeLink(url: string) {
  if (isPortalUrl(url)) return url;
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
const portalPasswordInfo =
  "Po otwarciu linku kliknij „Wyślij kod”. Jednorazowy kod prześlemy SMS-em na numer telefonu z umowy. Kod jest ważny 10 minut. Nie potrzebujesz konta ani loginu do CRM.";
const portalReturnInfo =
  "Po podpisaniu dokumentów wróć pod ten sam link i wgraj podpisane pliki PDF przy odpowiednich dokumentach. Na stronie zobaczysz potwierdzenie ich odbioru. W razie pytań odpowiedz na ten e-mail.";
export function grantMailText(url: string) {
  return `Dzień dobry,\n\n${intro}\n\nDokumenty można pobrać pod tym adresem:\n${safeLink(url)}\n${isPortalUrl(url) ? portalPasswordInfo : passwordInfo}\n\n${isPortalUrl(url) ? portalReturnInfo : returnInfo}\n\nIdeaSol Sp. z o.o.\nul. Złota 23/101\n25-015 Kielce\n\nZ pozdrowieniami\nZespół IdeaSol`;
}
export function grantMailHtml(url: string) {
  const href = safeLink(url)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const font =
    "font-family:'Helvetica Neue Light','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:10px;font-weight:300;line-height:15px;";
  const paragraph = `style="${font}margin:0 0 15px;"`;
  return `<div style="${font}"><p ${paragraph}>Dzień dobry,</p><p ${paragraph}>${intro}</p><p ${paragraph}>Dokumenty można pobrać <a href="${href}" style="${font}color:#007a5c;"><strong>pod tym adresem.</strong></a> ${isPortalUrl(url) ? portalPasswordInfo : passwordInfo}</p><p ${paragraph}>${isPortalUrl(url) ? portalReturnInfo : returnInfo}</p><p ${paragraph}>IdeaSol Sp. z o.o.<br>ul. Złota 23/101<br>25-015 Kielce</p><p ${paragraph}>Z pozdrowieniami<br>Zespół IdeaSol</p></div>`;
}
