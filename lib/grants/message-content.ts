import { isPortalUrl } from "./portal/security";
export const grantMailbox = "dotacje@ideasol.pl";
export const grantMailSubject = "IdeaSol — dokumenty do dotacji PME2";
export const grantMailLogoCid = "ideasol-logo@ideasol.pl";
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
const portalIntro =
  "Przesyłamy link do kreatora dokumentacji dotacyjnej, z którego pobiorą Państwo dokumenty wymagające podpisu oraz w razie konieczności uzupełnią Państwo pozostałe brakujące dokumenty.";
const portalLoginInfo =
  "Logowanie do kreatora odbywa się za pomocą jednorazowego kodu SMS, który wyślemy na numer telefonu z umowy.";
const collectionIntro =
  "Przesyłamy link do kreatora dokumentacji dotacyjnej. Prosimy o uzupełnienie wskazanych w nim brakujących dokumentów, abyśmy mogli przygotować wniosek o dofinansowanie w programie Przydomowe Magazyny Energii cz. 2.";
export function grantMailText(url: string, collection = false) {
  const link = safeLink(url);
  if (isPortalUrl(url))
    return `Dzień dobry,\n\n${collection ? collectionIntro : portalIntro}\n\n${portalLoginInfo}\n\nPrzejdź do dokumentów:\n${link}\n\nZ pozdrowieniami\nZespół IdeaSol`;
  return `Dzień dobry,\n\n${intro}\n\nDokumenty można pobrać pod tym adresem:\n${link}\n${passwordInfo}\n\n${returnInfo}\n\nIdeaSol Sp. z o.o.\nul. Złota 23/101\n25-015 Kielce\n\nZ pozdrowieniami\nZespół IdeaSol`;
}
export function grantMailHtml(url: string, collection = false) {
  const href = safeLink(url)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const font =
    "font-family:'Helvetica Neue Light','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:9.5pt;font-weight:300;line-height:14.25pt;";
  const paragraph = `style="${font}margin:0 0 15px;"`;
  if (isPortalUrl(url))
    return `<div lang="pl" style="${font}color:#18354c;max-width:560px;">
<p style="margin:0 0 24px;"><img src="cid:${grantMailLogoCid}" alt="IdeaSol" width="120" height="118" style="display:block;border:0;width:120px;height:118px;"></p>
<p ${paragraph}>Dzień dobry,</p>
<p ${paragraph}>${collection ? collectionIntro : portalIntro}</p>
<p ${paragraph}>${portalLoginInfo}</p>
<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:20px 0 24px;"><tr><td align="center" bgcolor="#006ab5" style="border-radius:8px;mso-padding-alt:14px 24px;"><a href="${href}" style="${font}display:inline-block;padding:14px 24px;border:1px solid #006ab5;border-radius:8px;background:#006ab5;color:#ffffff;text-decoration:none;font-weight:600;mso-padding-alt:0;">Przejdź do dokumentów</a></td></tr></table>
<p ${paragraph}>Z pozdrowieniami<br>Zespół IdeaSol</p>
</div>`;
  return `<div style="${font}"><p ${paragraph}>Dzień dobry,</p><p ${paragraph}>${intro}</p><p ${paragraph}>Dokumenty można pobrać <a href="${href}" style="${font}color:#007a5c;"><strong>pod tym adresem.</strong></a> ${passwordInfo}</p><p ${paragraph}>${returnInfo}</p><p ${paragraph}>IdeaSol Sp. z o.o.<br>ul. Złota 23/101<br>25-015 Kielce</p><p ${paragraph}>Z pozdrowieniami<br>Zespół IdeaSol</p></div>`;
}
