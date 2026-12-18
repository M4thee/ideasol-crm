import { trial } from "@/lib/accounting/trial";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  authorize,
  fail,
  json,
  unavailable,
  uuid,
  type Context,
} from "@/lib/accounting/server";
import { syncPayment } from "@/lib/accounting/sync";
import { cents, validDay } from "@/lib/accounting/model";

export async function POST(request: Request, { params }: Context) {
  try {
    const s = await authorize(request, (await params).id, "manage");
    if (!s) return fail("Brak pełnego dostępu do księgowości.", 403);
    const body = await request.json().catch(() => null);
    if (s.trial) return await trial(s, "payment", body);
    if (body?.trialRevision != null)
      return fail("Nie można zapisać próby w rzeczywistych płatnościach.", 409);
    if (body?.action === "sync") {
      if (!s.eligible || !uuid(body.paymentId))
        return fail("Wybierz wpłatę tej sprzedaży.");
      return json({ sync: await syncPayment(s, body.paymentId) });
    }
    const assign = body?.paymentId != null;
    const amount = assign ? null : cents(body?.amount);
    const method = body?.method ?? "transfer";
    if (!["transfer", "cash", "payment_card"].includes(method))
      return fail("Wybierz formę płatności.");
    if (!assign && (!amount || amount <= 0))
      return fail("Podaj dodatnią kwotę wpłaty z dokładnością do grosza.");
    if (
      !assign &&
      (typeof body.paidAt !== "string" ||
        !validDay(body.paidAt) ||
        body.paidAt > s.today)
    )
      return fail("Wybierz datę wpływu najpóźniej dzisiaj.");
    const note = String(body.note || "").trim();
    if (note.length > 500 || !uuid(body.requestId))
      return fail("Sprawdź notatkę i odśwież formularz.");
    if (body.invoiceId != null || assign) {
      if (
        !s.eligible ||
        !uuid(body.invoiceId) ||
        (assign && !uuid(body.paymentId))
      )
        return fail("Sprawdź powiązanie faktury ze sprzedażą.");
      const { data, error } = await db.rpc("register_accounting_payment", {
        p_sale: s.sale.id,
        p_invoice: body.invoiceId,
        p_payment: body.paymentId ?? null,
        p_user: s.profile.id,
        p_request: body.requestId,
        p_amount: amount === null ? null : amount / 100,
        p_day: assign ? null : body.paidAt,
        p_method: method,
        p_note: note || null,
      });
      if (error?.message === "unassigned")
        return fail("Taka wpłata jest w rejestrze. Wybierz ją z listy.", 409);
      if (error || !uuid(data))
        return fail(
          "Sprawdź saldo faktury i czy wpłata nie jest już przypisana. Odśwież widok.",
          409,
        );
      // The receipt is already committed. Do not report a sync error as a failed payment.
      const sync = await syncPayment(s, data).catch(() => "review");
      return json({ ok: true, id: data, sync }, 201);
    }
    if (!amount) return fail("Sprawdź kwotę.");
    const { data, error } = await db
      .from("customer_payments")
      .insert({
        sale_id: s.sale.id,
        amount: amount / 100,
        payment_method: method,
        paid_at: body.paidAt,
        note: note || null,
        created_by: s.profile.id,
        request_id: body.requestId,
      })
      .select("id")
      .single();
    if (error?.code === "23505")
      return fail("Ta wpłata została już zapisana. Odśwież listę.", 409);
    if (error) throw error;
    return json({ ok: true, id: data.id }, 201);
  } catch {
    return unavailable();
  }
}
