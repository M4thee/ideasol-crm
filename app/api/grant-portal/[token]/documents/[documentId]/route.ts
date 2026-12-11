import { GrantError } from "@/lib/grants/auth";
import {
  authorizedPortal,
  downloadPortalFile,
  portalError,
} from "@/lib/grants/portal/server";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string; documentId: string }> },
) {
  try {
    const { token, documentId } = await context.params,
      p = await authorizedPortal(request, token),
      d = p.documents.find((d) => d.id === documentId);
    if (!d) throw new GrantError("Nie znaleziono dokumentu.", 404);
    return await downloadPortalFile(
      "grant-documents",
      d.path,
      d.fileName,
      d.sha256,
    );
  } catch (e) {
    return portalError(e);
  }
}
