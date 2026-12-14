import {
  dayLabel,
  money,
  type Spec,
  equipmentKeys,
  equipmentLabels,
  sourceLabels,
  reimbursement,
  hasInvoice,
  isDevice,
} from "@/lib/scheduling/model";

export const primary =
  "inline-flex items-center justify-center rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50";
export const secondary =
  "inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";
export const input =
  "mt-1.5 block min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-normal text-slate-900 focus:border-teal-600 focus:outline-teal-600";
export const card = "rounded-2xl border border-slate-200 bg-white p-4 sm:p-5";
export const label = "block min-w-0 text-sm font-semibold text-slate-700";
export const eyebrow =
  "text-xs font-bold tracking-widest uppercase text-teal-700 dark:text-teal-300";
export const badge =
  "inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200";

export function JobDetails({
  spec,
  confirmedDate,
}: {
  spec: Spec;
  confirmedDate?: string;
}) {
  const { equipment } = spec;
  const refund = reimbursement(spec);
  const invoiced = hasInvoice(spec);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#102e49] p-5 text-white">
        <div>
          <p className="mb-1 text-xs font-semibold tracking-widest text-teal-200 uppercase">
            Miejsce realizacji
          </p>
          <h2 className="text-xl font-bold">
            {spec.postalCode} {spec.city}
          </h2>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold tracking-widest text-teal-200 uppercase">
            {invoiced ? "Kwota bez pozycji na FV" : "Razem dla ekipy"}
          </p>
          <p className="text-xl font-bold">{money(spec.rate + refund)}</p>
          {invoiced && (
            <p className="text-sm font-semibold text-teal-200">
              + materiały zgodnie z FV instalatora
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 bg-slate-50 px-5 py-3 text-sm">
        <p>
          Montaż <strong>{money(spec.rate)}</strong>
        </p>
        {refund > 0 && (
          <p>
            Zwrot za materiały <strong>{money(refund)}</strong>
          </p>
        )}
      </div>
      <dl className="grid gap-4 p-5 sm:grid-cols-2">
        {[
          confirmedDate
            ? ["Uzgodniony termin montażu", dayLabel(confirmedDate)]
            : ["Najwcześniejszy termin", dayLabel(spec.earliest)],
          [
            "Zakres prac",
            [
              spec.pv && "PV " + spec.pv.replace(".", ",") + " kWp",
              spec.hasStorage ? "Magazyn energii" : "Bez magazynu energii",
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          ["Miejsce montażu", spec.mounting],
        ].map(([title, value]) => (
          <div key={title} className="min-w-0">
            <dt className="text-xs text-slate-500">{title}</dt>
            <dd className="mt-1 text-sm font-semibold break-words whitespace-pre-line">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mx-5 border-t border-slate-200 py-4">
        <p className={eyebrow}>Sprzęt i dostawa</p>
        {typeof equipment === "string" ? (
          <p className="mt-2 text-sm whitespace-pre-line">{equipment}</p>
        ) : (
          <dl className="mt-2 divide-y divide-slate-200">
            {equipmentKeys.map((key) => {
              const item = equipment[key];
              return (
                item && (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <dt className="min-w-0 flex-1 basis-52">
                      {isDevice(key) && (
                        <span className="block text-xs text-slate-600">
                          {equipmentLabels[key]}
                        </span>
                      )}
                      <span className="font-semibold break-words">
                        {isDevice(key) ? item.detail : equipmentLabels[key]}
                      </span>
                    </dt>
                    <dd className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          item.source === "installer"
                            ? badge
                            : "text-sm text-slate-600"
                        }
                      >
                        {sourceLabels[item.source]}
                      </span>
                      {item.byInvoice ? (
                        <span className="text-xs font-semibold">
                          Zgodnie z FV instalatora
                        </span>
                      ) : (
                        item.refund && (
                          <span className="text-xs font-semibold">
                            Zwrot {money(item.refund)}
                          </span>
                        )
                      )}
                    </dd>
                  </div>
                )
              );
            })}
          </dl>
        )}
        {spec.equipmentNote && (
          <p className="mb-2 text-sm whitespace-pre-line break-words">
            {spec.equipmentNote}
          </p>
        )}
      </div>
    </section>
  );
}
