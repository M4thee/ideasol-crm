export type MailingMessage = {
  subject: string;
  body: string;
  image: string;
  alt: string;
};
export const recipientLimit = 2000;
export const mailingSenderName = "IdeaSol";
export const maxUpload = 4_000_000;
export const christmas: MailingMessage = {
  subject: "Święta pełne dobrej energii od IdeaSol",
  body: "",
  image: "https://crm.ideasol.pl/mailing/ideasol-swieta-2026.png",
  alt: `Święta pełne dobrej energii

Spokojnych, pełnych rodzinnego ciepła Świąt Bożego Narodzenia, chwil wytchnienia od codziennych obowiązków i czasu na to, co naprawdę ważne.

Niech te Święta pozwolą naładować baterie, a nadchodzący 2027 rok przyniesie mnóstwo słońca, dobrej energii i spełnionych marzeń.

Wesołych Świąt i szczęśliwego Nowego Roku życzy zespół IdeaSol`,
};

export function emailAddress(value: unknown): string {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  const [local, domain, ...extra] = email.split("@");
  if (
    !domain ||
    extra.length ||
    email.length > 254 ||
    local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(domain) ||
    domain
      .split(".")
      .some(
        (part) =>
          !part ||
          part.length > 63 ||
          part.startsWith("-") ||
          part.endsWith("-"),
      )
  )
    return "";
  return email;
}

export function parseAddresses(text: string) {
  const valid = new Set<string>(),
    invalid = new Set<string>();
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    const address = emailAddress(token);
    if (address) valid.add(address);
    else invalid.add(token);
  }
  return { valid: [...valid], invalid: [...invalid] };
}

export function messageError(m: MailingMessage) {
  if (!m.subject.trim() || /[\r\n]/.test(m.subject) || m.subject.length > 160)
    return "Wpisz temat wiadomości w jednym wierszu (do 160 znaków).";
  if (!m.body.trim() && !m.image)
    return "Dodaj grafikę lub wpisz treść wiadomości.";
  if (m.image && !m.alt.trim())
    return "Dodaj opis grafiki dla osób, które nie zobaczą obrazka.";
  if (m.body.length > 8000 || m.alt.length > 2000)
    return "Skróć tekst wiadomości lub opis grafiki.";
  return "";
}

function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// The same renderer supplies the preview, downloaded HTML and SMTP message.
export function renderMail(m: MailingMessage) {
  const url = escape(m.image);
  const title = escape(m.subject);
  const text = [m.body.trim(), m.image && m.alt.trim(), m.image]
    .filter(Boolean)
    .join("\n\n");
  const intro = m.body.trim()
    ? `<tr><td style="padding:24px;font:16px/1.6 Arial,sans-serif;color:#10294b;word-break:break-word">${escape(m.body.trim()).replace(/\r?\n/g, "<br>")}</td></tr>`
    : "";
  const picture = m.image
    ? `<tr><td style="padding:0;text-align:center"><img src="${url}" width="640" border="0" alt="${escape(m.alt.replace(/\s+/g, " ").trim())}" style="display:block;width:100%;max-width:640px;height:auto;margin:0 auto;border:0;color:#10294b;font:16px/1.5 Arial,sans-serif"></td></tr>
<tr><td align="center" style="padding:16px 8px;font:14px/20px Arial,sans-serif"><a style="color:#135f99;text-decoration:underline" href="${url}" target="_blank" rel="noopener noreferrer">Otwórz grafikę w przeglądarce</a></td></tr>`
    : "";
  const html = `<!doctype html>
<html lang="pl" xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${title}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]--></head>
<body style="padding:0;margin:0;background:#f3f6fa">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;opacity:0;overflow:hidden;mso-hide:all">${escape((m.body.trim() || m.alt.trim()).replace(/\s+/g, " ").slice(0, 120))}</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#f3f6fa"><tr><td align="center" valign="top">
<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;margin:0 auto;table-layout:fixed;border-collapse:collapse">
${intro}${picture}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { subject: m.subject.trim(), html, text };
}
