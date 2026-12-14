import type { Metadata } from "next";
import InstallerGate from "@/components/scheduling/InstallerGate";

export const metadata: Metadata = {
  title: "Zapytanie o montaż | IdeaSol",
  manifest: null,
  appleWebApp: null,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-12">
      <header className="flex items-center justify-between gap-2">
        <div className="text-2xl font-black tracking-tight text-blue-700 dark:text-blue-300">
          Idea<span className="text-amber-500">Sol</span>
        </div>
        <span className="text-sm font-bold text-slate-600">
          Strefa instalatora
        </span>
      </header>
      <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        <strong>Tryb testowy.</strong> Odpowiedź nie rezerwuje terminu. Nikt nie
        otrzyma wiadomości.
      </div>
      <InstallerGate />
    </main>
  );
}
