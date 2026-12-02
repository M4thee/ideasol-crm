import { readInvoiceAmounts } from "@/lib/grants/invoice-ocr";
import { createHash, randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { assertAttachmentEditable } from "@/lib/grants/attachment-upload";
import {
  ATTACHMENT_BUCKET,
  type GrantAttachment,
} from "@/lib/grants/attachment-spec";
import { invoiceAmounts } from "@/lib/grants/invoice-amounts";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let caseId: string | null = null,
    lock: string | null = null;
  try {
    const actor = await grantActor(request);
    const c = await accessibleCase(actor, (await context.params).id);
    const body = await grantJson(request);
    assertAttachmentEditable(c, body.revision, body.version);
    const doc = ((c.supporting_documents as GrantAttachment[]) || []).find(
      (d) => d.kind === "invoices",
    );
    if (!doc || body.documentId !== doc.id)
      throw new GrantError("Najpierw zapisz aktualne faktury jako PDF.", 409);
    if (doc.size > 20 * 1024 * 1024 || doc.pages > 20)
      throw new GrantError(
        "Odczyt kwot obsługuje faktury do 20 stron i 20 MB. Dla większego pliku wpisz kwotę ręcznie.",
        422,
      );
    if (!doc.path.startsWith(`${c.id}/invoices/`))
      throw new GrantError("Niepoprawny dokument źródłowy.", 409);
    if (!process.env.OPENAI_API_KEY)
      throw new GrantError(
        "Odczyt faktur jest chwilowo niedostępny. Możesz wpisać kwotę ręcznie.",
        503,
      );
    const claimId = randomUUID();
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: claimId,
        lock_until: new Date(Date.now() + 150000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .eq("supporting_revision", c.supporting_revision)
      .in("status", ["draft", "ready"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError(
        "Inna operacja już trwa. Spróbuj ponownie po jej zakończeniu.",
        409,
      );
    caseId = c.id;
    lock = claimId;
    const stored = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET)
      .download(doc.path);
    if (stored.error || !stored.data)
      throw new GrantError("Nie udało się odczytać zapisanych faktur.", 503);
    const bytes = Buffer.from(await stored.data.arrayBuffer());
    if (
      bytes.length !== doc.size ||
      createHash("sha256").update(bytes).digest("hex") !== doc.sha256
    )
      throw new GrantError(
        "Plik faktur został zmieniony. Dodaj go ponownie.",
        409,
      );
    const raw = await readInvoiceAmounts(bytes);
    // Never persist an inferred price. The editor must explicitly apply and save it.
    return Response.json(
      { result: invoiceAmounts(raw, doc.id) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  } finally {
    if (caseId && lock)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
