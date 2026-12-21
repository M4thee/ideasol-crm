import { supabase } from "@/lib/supabase";
export const card =
  "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6";
export const input =
  "block box-border w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium leading-5 text-slate-900 [&:is(input,select)]:h-11 focus:border-[#005eac] focus:ring-2 focus:ring-blue-100 aria-invalid:border-red-500! aria-invalid:bg-red-50! aria-invalid:text-red-950! aria-invalid:focus:ring-red-100";
export const label =
  "grid min-w-0 content-start gap-1.5 text-sm font-medium text-slate-600";
export const heading = "text-lg font-bold tracking-tight text-slate-900";
const base =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
export const primary = base + " bg-[#005eac] text-white hover:bg-[#004880]";
export const secondary =
  base + " border border-slate-200 bg-white text-[#005eac] hover:bg-blue-50";
export const link =
  "inline-block py-1 text-sm font-semibold text-[#005eac] hover:underline disabled:opacity-50";
export const fmtDay = (day: string) =>
  day.slice(0, 10).split("-").reverse().join(".");
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Spróbuj ponownie.";
export async function request(id: string, path: string, body?: object) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw Error("Zaloguj się ponownie.");
  const response = await fetch("/api/sales/" + id + "/" + path, {
    cache: "no-store",
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + session.access_token,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => null))?.error ||
        "Nie udało się połączyć z CRM.",
    );
  return response;
}
