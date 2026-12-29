import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

type Change = {
  saleId: string;
  version: string | null;
} & (
  | { action: "cancel_reminder" | "resume_reminder" | "clear_date" }
  | { action: "reschedule"; at: string }
  | {
      action: "pdf";
      at: string;
      installerId: string;
      snapshot: object;
      sources: object;
      actor: string;
    }
);

export async function saveInstallationSchedule(change: Change) {
  const { data, error } = await supabaseAdmin.rpc(
    "save_installation_schedule",
    {
      p_sale_id: change.saleId,
      p_version: change.version,
      p_action: change.action,
      ...("at" in change && { p_at: change.at }),
      ...(change.action === "pdf" && {
        p_installer_id: change.installerId,
        p_snapshot: change.snapshot,
        p_sources: change.sources,
        p_actor: change.actor,
      }),
    },
  );
  if (error || !data) {
    console.error("Błąd zapisu terminu montażu", error?.code);
    return {
      status: 500,
      error:
        "Nie udało się zapisać zlecenia. Otwórz je ponownie i sprawdź termin.",
    };
  }
  if (data.conflict) {
    return {
      status: 409,
      error:
        data.conflict === "sending"
          ? "Trwa wysyłka przypomnienia. Nie zapisano zmian. Za chwilę otwórz zlecenie ponownie i sprawdź status SMS-a."
          : "Zlecenie lub status SMS-a uległy zmianie. Otwórz zlecenie ponownie przed zapisem.",
    };
  }
  return { status: 200, version: data.version as string };
}
