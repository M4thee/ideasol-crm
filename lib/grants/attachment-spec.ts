export const ATTACHMENT_BUCKET = "grant-attachments";
export const MAX_ATTACHMENT_FILE = 20 * 1024 * 1024;
export const MAX_ATTACHMENT_TOTAL = 80 * 1024 * 1024;
export const MAX_ATTACHMENT_FILES = 30;
export const ATTACHMENT_SECTIONS = [
  {
    id: "invoices",
    title: "Faktury",
    description: "Faktura końcowa i faktura zaliczkowa — w jednym PDF.",
    fileName: "01-FAKTURA.pdf",
  },
  {
    id: "payments",
    title: "Potwierdzenie płatności",
    description:
      "Dokument bankowy potwierdzający wykonanie przez wnioskodawcę wszystkich płatności na rzecz wykonawcy zgodnie z fakturami.",
    fileName: "02-POTWIERDZENIE PLATNOSCI.pdf",
  },
  {
    id: "osd",
    title: "Zaświadczenie OSD",
    description:
      "Dokument otrzymany od operatora sieci dystrybucyjnej po dokonaniu przez IdeaSol zgłoszenia mikroinstalacji.",
    fileName: "03-POTWIERDZENIE_PRZYLACZENIA.pdf",
  },
  {
    id: "photos",
    title: "Dokumentacja fotograficzna",
    description: "Zdjęcia instalacji — jedno zdjęcie na stronę PDF.",
    fileName: "05-DOKUMENTACJA FOTOGRAFICZNA.pdf",
  },
  {
    id: "product",
    title: "Karta produktu",
    description: "Karta katalogowa magazynu energii z wybranej sprzedaży.",
    fileName: "06-KARTA PRODUKTU.pdf",
  },
  {
    id: "bank",
    title: "Dokument potwierdzający rachunek bankowy Wnioskodawcy",
    description:
      "Zaświadczenie uzyskane w oddziale banku lub dokument wygenerowany w bankowości elektronicznej (np. potwierdzenie dowolnej płatności lub wyciąg z konta), na którym znajdują się dane wnioskodawcy jako posiadacza rachunku oraz numer tego rachunku.",
    fileName: "07-POTWIERDZENIE RACHUNKU BANKOWEGO.pdf",
  },
] as const;
export type AttachmentKind = (typeof ATTACHMENT_SECTIONS)[number]["id"];
export type AttachmentFile = {
  name: string;
  size: number;
  type: string;
  path: string;
};
export type GrantAttachment = {
  id: string;
  kind: AttachmentKind;
  fileName: string;
  path: string;
  sha256: string;
  mimeType: "application/pdf";
  size: number;
  pages: number;
  sources: AttachmentFile[];
  createdAt: string;
  productName?: string;
};
export const attachmentSection = (kind: unknown) =>
  ATTACHMENT_SECTIONS.find((s) => s.id === kind);
export function attachmentMime(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  return (
    (
      {
        pdf: "application/pdf",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        webp: "image/webp",
      } as Record<string, string>
    )[ext || ""] || ""
  );
}
