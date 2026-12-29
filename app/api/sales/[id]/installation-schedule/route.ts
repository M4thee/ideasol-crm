import {
  requireSaleAccountingRequest,
  canAccessSaleForAccounting,
} from "@/lib/auth/requireSaleAccountingRequest";
import { saveInstallationSchedule } from "@/lib/installationScheduleServer";
import { polishLocalDateTimeToIso } from "@/lib/polishDateTime";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await requireSaleAccountingRequest(request);
  if (!user || (user.role !== "admin" && !user.hasRealizationAccess)) {
    return Response.json(
      { error: "Brak uprawnienia Realizacja." },
      { status: 403 },
    );
  }
  const { id: saleId } = await context.params;
  const { data: sale, error } = await supabaseAdmin
    .from("sales")
    .select("seller_id,is_incognito")
    .eq("id", saleId)
    .maybeSingle();
  if (
    error ||
    !sale ||
    !(await canAccessSaleForAccounting({
      userId: user.id,
      role: user.role,
      sellerId: sale.seller_id,
      isIncognito: sale.is_incognito,
      canAccessIncognito: user.canAccessIncognito,
    }))
  ) {
    return Response.json(
      { error: "Nie znaleziono sprzedaży." },
      { status: 404 },
    );
  }

  const body = await request.json().catch(() => null);
  const { version, action, date, time } = body ?? {};
  if (
    typeof version !== "string" ||
    !Number.isFinite(Date.parse(version)) ||
    ![
      "reschedule",
      "cancel_reminder",
      "resume_reminder",
      "clear_date",
    ].includes(action)
  ) {
    return Response.json(
      { error: "Nieprawidłowa zmiana zlecenia." },
      { status: 400 },
    );
  }
  const at =
    action === "reschedule" &&
    typeof date === "string" &&
    typeof time === "string"
      ? polishLocalDateTimeToIso(date, time)
      : null;
  if (action === "reschedule" && (!at || Date.parse(at) <= Date.now())) {
    return Response.json(
      { error: "Wybierz prawidłową datę i godzinę przyszłego montażu." },
      { status: 400 },
    );
  }
  const result = await saveInstallationSchedule(
    at
      ? { action: "reschedule", at, saleId, version }
      : { action, saleId, version },
  );
  return Response.json(result, { status: result.status });
}
