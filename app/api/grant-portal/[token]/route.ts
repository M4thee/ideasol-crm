import {
  authorizedPortal,
  receivedUploads,
  portalError,
} from "@/lib/grants/portal/server";
import { privateHeaders } from "@/lib/grants/portal/security";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const p = await authorizedPortal(request, (await context.params).token);
    const uploads = await receivedUploads(p.case_id);
    return Response.json(
      {
        expiresAt: p.expires_at,
        documents: p.documents.map((d) => ({
          id: d.id,
          name: d.name,
          fileName: d.fileName,
          revision: d.sha256,
          uploads: uploads.filter((u) => u.document_id === d.id),
        })),
      },
      { headers: privateHeaders },
    );
  } catch (e) {
    return portalError(e);
  }
}
