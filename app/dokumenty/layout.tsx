import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "IdeaSol — Twoje dokumenty",
  description: "Pobierz dokumenty do dotacji i odeślij podpisane pliki.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function DocumentsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
