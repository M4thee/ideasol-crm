import { CLIENT_DOCUMENTS } from "@/lib/grants/client-document-spec";
import {
  requestedDocument,
  isCurrentAdditionalUpload,
} from "@/lib/grants/portal/additional-spec";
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
        mode: p.mode || "signatures",
        additionalDocuments: CLIENT_DOCUMENTS.filter(
          (d) => p.mode !== "collection" || requestedDocument(p, d.id),
        ).map((d) => ({
          id: d.id,
          name: d.title,
          description:
            d.id === "osd" && p.osd_name
              ? `Dokument otrzymany od operatora sieci dystrybucyjnej ${p.osd_name} po dokonaniu przez IdeaSol zgłoszenia mikroinstalacji.`
              : d.description,
          requested: requestedDocument(p, d.id),
          uploads: uploads
            .filter(
              (u) => u.document_id === d.id && isCurrentAdditionalUpload(p, u),
            )
            .map((u) => ({
              id: u.id,
              file_name: u.file_name,
              received_at: u.received_at,
            })),
        })),
        documents: p.documents.map((d) => ({
          id: d.id,
          name: d.name,
          fileName: d.fileName,
          revision: d.sha256,
          uploads: uploads
            .filter(
              (u) => u.document_id === d.id && u.source_sha256 === d.sha256,
            )
            .map((u) => ({
              id: u.id,
              file_name: u.file_name,
              received_at: u.received_at,
              verification_status: u.verification_status,
              verification_reason: u.verification_reason,
              verification_checked_at: u.verification_checked_at,
              verification_result: {
                signers: u.verification_result?.signers || [],
              },
            })),
        })),
      },
      { headers: privateHeaders },
    );
  } catch (e) {
    return portalError(e);
  }
}
