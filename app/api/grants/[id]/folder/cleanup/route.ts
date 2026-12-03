import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  accessibleCase,
  grantJson,
  grantErrorResponse,
  GrantError,
} from "@/lib/grants/auth";
import { GrantOneDrive } from "@/lib/grants/onedrive";
import { decryptGrantSecret } from "@/lib/grants/secret";
import { pruneGrantClientFolder } from "@/lib/grants/client-folder";
import { hasSplitGrantFolders } from "@/lib/grants/folder-layout";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  let caseId: string | null = null;
  const lock = randomUUID();
  try {
    const actor = await grantActor(request);
    const body = await grantJson(request);
    const c = await accessibleCase(actor, (await context.params).id);
    if (
      body.version !== c.version ||
      c.generated_version !== c.version ||
      c.documents.length !== 3
    )
      throw new GrantError(
        "Odśwież sprawę i sprawdź wygenerowane dokumenty.",
        409,
      );
    const claim = await supabaseAdmin
      .from("grant_cases")
      .update({
        lock_id: lock,
        lock_until: new Date(Date.now() + 600000).toISOString(),
      })
      .eq("id", c.id)
      .eq("version", c.version)
      .in("status", ["ready", "attention", "sent"])
      .or(`lock_id.is.null,lock_until.lt.${new Date().toISOString()}`)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new GrantError("Inna operacja jest w toku. Odśwież status.", 409);
    caseId = c.id;
    const { data: d, error } = await supabaseAdmin
      .from("grant_deliveries")
      .select(
        "drive_id,folder_id,case_folder_id,internal_folder_id,uploaded_files,encrypted_secret,email_state,sms_state",
      )
      .eq("case_id", c.id)
      .single();
    if (error || !d?.folder_id)
      throw new GrantError(
        "Folder klienta nie jest jeszcze przygotowany.",
        409,
      );
    if (
      [d.email_state, d.sms_state].some(
        (s) => s === "pending" || s === "uncertain",
      )
    )
      throw new GrantError("Najpierw sprawdź wynik rozpoczętej wysyłki.", 409);
    const drive = await GrantOneDrive.connect();
    if (drive.driveId !== d.drive_id)
      throw new GrantError(
        "Zmieniono firmowy folder. Operacja została przerwana.",
        409,
      );
    const secret = decryptGrantSecret<{ linkId?: string }>(
      d.encrypted_secret,
      c.id,
    );
    if (!secret.linkId)
      throw new GrantError("Nie potwierdzono zabezpieczeń folderu.", 409);
    const caseFolderId = hasSplitGrantFolders(c) ? d.case_folder_id : undefined;
    if (hasSplitGrantFolders(c)) {
      if (!caseFolderId || !d.internal_folder_id)
        throw new GrantError(
          "Nie potwierdzono struktury folderów sprawy.",
          409,
        );
      await drive.verifyPrivateDocuments(caseFolderId, d.internal_folder_id);
    }
    await drive.verify(d.folder_id, secret.linkId, caseFolderId);
    const files = await pruneGrantClientFolder({
      drive,
      folderId: d.folder_id,
      files: d.uploaded_files || {},
      documentNames: c.documents.map(
        (doc: { fileName: string }) => doc.fileName,
      ),
      save: async (uploaded_files) => {
        const result = await supabaseAdmin
          .from("grant_deliveries")
          .update({ uploaded_files, updated_at: new Date().toISOString() })
          .eq("case_id", c.id)
          .select("case_id")
          .single();
        if (result.error)
          throw new GrantError(
            "Nie udało się zapisać stanu folderu. Odśwież status.",
            503,
          );
      },
    });
    return Response.json(
      { cleaned: true, documentCount: Object.keys(files).length },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  } finally {
    if (caseId)
      await supabaseAdmin
        .from("grant_cases")
        .update({ lock_id: null, lock_until: null })
        .eq("id", caseId)
        .eq("lock_id", lock);
  }
}
