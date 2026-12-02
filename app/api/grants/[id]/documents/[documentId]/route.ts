import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; documentId: string }> },
) {
  try {
    const actor = await grantActor(request),
      p = await context.params,
      c = await accessibleCase(actor, p.id);
    const doc = (
      c.documents as {
        id: string;
        path: string;
        fileName: string;
        mimeType: string;
      }[]
    ).find((d) => d.id === p.documentId);
    if (!doc || c.generated_version !== c.version)
      throw new GrantError("Najpierw wygeneruj aktualny pakiet.", 409);
    if (!doc.path.startsWith(`${c.id}/${c.version}/`))
      throw new GrantError("Nieprawidłowy plik.", 400);
    const { data, error } = await supabaseAdmin.storage
      .from("grant-documents")
      .download(doc.path);
    if (error || !data)
      throw new GrantError("Nie udało się pobrać dokumentu.", 503);
    return new Response(await data.arrayBuffer(), {
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Disposition": `attachment; filename="${doc.fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return grantErrorResponse(e);
  }
}
