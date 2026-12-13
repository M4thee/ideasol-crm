import type { ReactNode } from "react";

export function GrantDocumentIcon({
  className = "h-6 w-6",
}: {
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M8 13h8M8 17h5" />
    </svg>
  );
}

export function GrantProcessing({
  label,
  value,
  detail,
}: {
  label: string;
  value?: number;
  detail?: string;
}) {
  return (
    <div
      className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-800 dark:bg-emerald-950"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3">
        <span
          className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-emerald-200 border-t-emerald-700 motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="font-semibold text-emerald-950 dark:text-emerald-100">
          {label}
        </p>
      </div>
      <progress
        aria-label={label}
        max={100}
        value={value}
        className="mt-4 block h-2 w-full overflow-hidden rounded-full accent-emerald-700"
      />
      {detail && (
        <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-200">
          {detail}
        </p>
      )}
    </div>
  );
}

export function GrantWelcome({
  collectionOnly = false,
  onNext,
  disabled,
}: {
  collectionOnly?: boolean;
  onNext: () => void;
  disabled: boolean;
}) {
  return (
    <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-950">
      <div className="bg-emerald-950 px-6 py-10 text-white sm:px-12 sm:py-14">
        <div className="mb-7 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-200">
          <GrantDocumentIcon className="h-7 w-7" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-200">
          DOTACJE · PME2
        </p>
        <h2 className="mt-3 max-w-xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
          Kreator dokumentacji PME2
        </h2>
        <p className="mt-5 max-w-2xl text-base leading-7 text-emerald-50/85">
          Rozpoczynasz proces przygotowania dokumentów do dotacji Przydomowe
          Magazyny Energii cz. 2. W kolejnych krokach skompletujesz wszystkie
          {collectionOnly
            ? "załączniki i poprosisz klienta o uzupełnienie braków."
            : "załączniki oraz prześlesz klientowi dokumenty do podpisu."}
        </p>
      </div>
      <div className="p-6 sm:p-12">
        <h3 className="text-lg font-semibold">Przygotuj przed rozpoczęciem</h3>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {[
            "Faktury",
            "Potwierdzenia wpłaty",
            "Zdjęcia z montażu",
            "Zaświadczenie OSD",
          ].map((title, index) => (
            <div
              key={title}
              className="flex items-center gap-4 rounded-2xl bg-slate-50 p-4 dark:bg-slate-900"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-sm font-semibold text-emerald-800 shadow-sm dark:bg-slate-800 dark:text-emerald-200">
                0{index + 1}
              </span>
              <span className="font-medium">{title}</span>
            </div>
          ))}
        </div>
        <div className="mt-8 flex flex-col gap-5 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <p className="max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
            Nie masz wszystkich plików? Możesz je pominąć i uzupełnić później.
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={onNext}
            className="rounded-xl bg-emerald-700 px-10 py-3.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            Dalej{" "}
            <span aria-hidden="true" className="ml-4">
              →
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function GrantStepSurface({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 dark:border-slate-700 dark:bg-slate-950">
      {children}
    </div>
  );
}
