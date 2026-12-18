import { trial } from "@/lib/accounting/trial";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import {
  authorize,
  fail,
  loadBook,
  invoiceList,
  json,
  unavailable,
  uuid,
  deliveryEnabled,
  type Context,
} from "@/lib/accounting/server";
import { draftIssues, readDraft } from "@/lib/accounting/model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: Context) {
  try {
    const s = await authorize(request, (await params).id, "open");
    if (!s) return fail("Brak dostępu do księgowości tej sprzedaży.", 403);
    if (s.trial) return await trial(s, "read");
    const role = s.profile.accounting;
    if (role === "resend")
      return json({ role, deliveryEnabled: s.eligible && deliveryEnabled() });
    if (role === "limited")
      return json({
        role,
        invoices: await invoiceList(s),
        deliveryEnabled: s.eligible && deliveryEnabled(),
      });
    return json(await loadBook(s));
  } catch {
    return unavailable();
  }
}

// No local invoice creation. Only a reviewed provider response may enter sale_invoices.
export async function POST(request: Request, { params }: Context) {
  try {
    const s = await authorize(request, (await params).id, "manage");
    if (!s) return fail("Brak pełnego dostępu do księgowości.", 403);
    if (s.trial)
      return await trial(s, "document", await request.json().catch(() => null));
    if (!s.eligible)
      return fail(
        "Fakturowanie obejmuje nowe sprzedaże i umowy od 01.01.2027.",
        409,
      );
    const body = await request.json().catch(() => null);
    if (body?.trialRevision != null)
      return fail("Wybierz sprzedaż testową.", 409);
    if (!body || !["save", "delete", "preview"].includes(body.action))
      return fail("Wystawianie wymaga połączenia z wFirma.", 409);
    if (body.id != null && (!uuid(body.id) || !Number.isInteger(body.revision)))
      return fail("Nieprawidłowa wersja szkicu.");
    const saleId = s.sale.id;
    if (body.action === "delete") {
      if (!uuid(body.id)) return fail("Wybierz szkic.");
      const { data, error } = await db
        .from("accounting_drafts")
        .delete()
        .eq("sale_id", saleId)
        .eq("id", body.id)
        .eq("revision", body.revision)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      return data
        ? json({ ok: true })
        : fail("Szkic zmienił się. Odśwież widok.", 409);
    }
    const draft = readDraft(body.draft);
    if (!draft) return fail("Sprawdź dane szkicu.");
    const book = await loadBook(s);
    const errors = draftIssues(draft, book, body.id);
    if (errors.length) return fail(errors.join(" "));
    if (body.action === "preview") {
      const { renderInvoicePreview } = await import("@/lib/accounting/pdf");
      const { IDEASOL_BANK_ACCOUNT, IDEASOL_INCOGNITO_BANK_ACCOUNT } =
        await import("@/lib/saleSms");

      const bytes = await renderInvoicePreview(draft, {
        bank: s.sale.is_incognito
          ? IDEASOL_INCOGNITO_BANK_ACCOUNT
          : IDEASOL_BANK_ACCOUNT,
        invoices: book.invoices,
        payments: book.payments,
        correctionNumber: book.invoices.find((i) => i.id === draft.sourceId)
          ?.invoice_number,
      });
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "private, no-store",
          "Content-Disposition": 'inline; filename="szkic.pdf"',
        },
      });
    }
    const values = {
      payload: draft,
      invoice_type: draft.kind,
      payment_id: draft.paymentId || null,
      source_invoice_id: draft.sourceId || null,
      updated_by: s.profile.id,
      updated_at: new Date().toISOString(),
    };
    const table = db.from("accounting_drafts");
    const op = body.id
      ? table
          .update({ ...values, revision: body.revision + 1 })
          .eq("sale_id", saleId)
          .eq("id", body.id)
          .eq("revision", body.revision)
      : table.insert({ ...values, sale_id: saleId });
    const { data, error } = await op.select("id,revision").maybeSingle();
    if (error?.code === "23505")
      return fail(
        "Szkic dla tej wpłaty lub rozliczenia już istnieje. Odśwież widok.",
        409,
      );
    if (error) throw error;
    return data
      ? json(data)
      : fail("Szkic zmienił się w innym oknie. Odśwież widok.", 409);
  } catch {
    return unavailable();
  }
}
