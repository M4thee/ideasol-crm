import { isCurrentAdditionalUpload } from "@/lib/grants/portal/additional-spec";
import { grantSource } from "@/lib/grants/source";
import { applyGrantContractCost } from "@/lib/grants/prefill";
import { grantAttorneyData } from "@/lib/grants/attorneys";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { validateGrantData, normalizeGrantData } from "@/lib/grants/pme2";
import { grantPackageFingerprint } from "@/lib/grants/preparation";
import { receivedUploads } from "@/lib/grants/portal/server";
import { grantFolderLink } from "@/lib/grants/folder-link";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id);
    const { data: d, error: deliveryError } = await supabaseAdmin
      .from("grant_deliveries")
      .select(
        "folder_name,email_state,sms_state,email_sent_at,sms_sent_at,last_error,uploaded,prepared_at,prepared_fingerprint,encrypted_secret,uploaded_files,sharing_mode,archive_error",
      )
      .eq("case_id", c.id)
      .maybeSingle();
    if (deliveryError)
      throw new GrantError(
        "Nie udało się odczytać stanu folderu klienta.",
        503,
      );
    const portal =
      d?.sharing_mode === "portal"
        ? await supabaseAdmin
            .from("grant_portals")
            .select(
              "active,expires_at,version,case_id,supporting_revision,client_document_requests,mode,additional_source_hashes,collection_email_state,collection_email_sent_at",
            )
            .eq("case_id", c.id)
            .maybeSingle()
        : null;
    if (portal?.error)
      throw new GrantError("Nie udało się odczytać strony klienta.", 503);
    const portalActive = !!(
      portal?.data?.active &&
      Date.parse(portal.data.expires_at) > Date.now() &&
      (portal.data.mode === "collection" || portal.data.version === c.version)
    );
    const uploads = (await receivedUploads(c.id)).map((upload) => ({
      ...upload,
      current_version:
        ((portal?.data?.mode === "collection" ||
          (c.version === c.generated_version &&
            (!portal?.data ||
              (portal.data.version === c.version &&
                portal.data.supporting_revision === c.supporting_revision)))) &&
          isCurrentAdditionalUpload(
            portal?.data || {
              case_id: c.id,
              version: c.version,
              supporting_revision: c.supporting_revision,
              client_document_requests: c.client_document_requests,
            },
            upload,
          )) ||
        (c.version === c.generated_version &&
          c.documents.some(
            (doc: { id: string; sha256: string }) =>
              doc.id === upload.document_id &&
              doc.sha256 === upload.source_sha256,
          )),
    }));
    const folderReady =
      portal?.data?.mode !== "collection" &&
      (d?.sharing_mode !== "portal" || portalActive) &&
      !!(d?.uploaded && d.prepared_fingerprint === grantPackageFingerprint(c));
    return Response.json(
      {
        case: { ...c, received_documents: uploads },
        delivery: d
          ? {
              sharing_mode: d.sharing_mode,
              portal_mode: portal?.data?.mode,
              collection_email_state: portal?.data?.collection_email_state,
              collection_email_sent_at: portal?.data?.collection_email_sent_at,
              requested_documents: portal?.data?.client_document_requests || [],
              received_documents: uploads,
              portal_expires_at: portal?.data?.expires_at || null,
              archive_error: d.archive_error,
              folder_name: d.folder_name,
              extra_document_count:
                d.sharing_mode === "portal"
                  ? 0
                  : Object.keys(d.uploaded_files || {}).filter(
                      (name) =>
                        !c.documents.some(
                          (doc: { fileName: string }) => doc.fileName === name,
                        ),
                    ).length,
              folder_url: grantFolderLink(
                d.encrypted_secret,
                c.id,
                !!d.uploaded &&
                  !!d.prepared_at &&
                  (d.sharing_mode !== "portal" || portalActive),
              ),
              email_state: d.email_state,
              sms_state: d.sms_state,
              email_sent_at: d.email_sent_at,
              sms_sent_at: d.sms_sent_at,
              last_error: d.last_error,
              prepared_at: d.prepared_at,
              folder_ready: folderReady,
            }
          : null,
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await grantActor(request),
      c = await accessibleCase(actor, (await context.params).id),
      body = await grantJson(request);
    if (
      c.status === "sent" ||
      c.status === "sending" ||
      c.status === "attention"
    )
      throw new GrantError(
        "Wysyłka tego pakietu została rozpoczęta. Dane są zabezpieczone przed zmianą.",
        409,
      );
    if (body.version !== c.version)
      throw new GrantError(
        "Sprawę zmieniono w innym oknie. Odśwież dane.",
        409,
      );
    const source = c.source_sale_id
      ? await grantSource(actor, c.client_id, c.source_sale_id)
      : null;
    const data = applyGrantContractCost(
        normalizeGrantData(body.data).workflowMode === "collection"
          ? normalizeGrantData(body.data)
          : await grantAttorneyData(body.data),
        source?.source.contractCosts,
      ),
      fields = Object.fromEntries(
        Object.entries(validateGrantData(data, false)).filter(
          ([key]) =>
            data.workflowMode !== "collection" ||
            ["email", "phone"].includes(key),
        ),
      );
    if (Object.keys(fields).length)
      throw new GrantError("Popraw zaznaczone pola.", 422, fields);
    const result = await supabaseAdmin
      .from("grant_cases")
      .update({
        data,
        ...(source
          ? { source_meta: { ...source.source, warnings: source.warnings } }
          : {}),
        version: c.version + 1,
        status: "draft",
        documents: [],
        generated_version: null,
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", c.id)
      .eq("version", body.version)
      .in("status", ["draft", "ready"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("*")
      .maybeSingle();
    if (result.error) throw new GrantError("Nie udało się zapisać zmian.", 503);
    if (!result.data)
      throw new GrantError("Inna operacja jest w toku. Odśwież sprawę.", 409);
    return Response.json(
      { case: result.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
