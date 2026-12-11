import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantOneDrive } from "../onedrive";
import { GrantError } from "../auth";
import { ATTACHMENT_BUCKET, attachmentSection } from "../attachment-spec";
import {
  GRANT_INTERNAL_FOLDER,
  GRANT_SIGNATURE_FOLDER,
} from "../folder-layout";
import { type PreparedCase, grantPackageFingerprint } from "../preparation";
import { digest } from "./security";
import { portalInstructionPdf } from "./instruction";
// Internal archive only. Never creates a sharing link or changes folder permissions.
// A separate folder prevents reusing any legacy folder already shared with a client.
export async function archivePortalPackage(
  c: PreparedCase,
  d: Record<string, unknown>,
  save: (values: Record<string, unknown>) => Promise<void>,
) {
  try {
    if (!d.folder_name)
      throw new GrantError(
        "Do archiwizacji w SharePoint potrzebny jest numer SID sprzedaży.",
        409,
      );
    const drive = await GrantOneDrive.connect();
    const archive = (d.portal_archive || {}) as {
      folderId?: string;
      signatureId?: string;
      internalId?: string;
      driveId?: string;
      fingerprint?: string;
      files?: Record<string, { id: string; eTag: string; sha256: string }>;
    };
    if (archive.driveId && archive.driveId !== drive.driveId)
      throw new GrantError(
        "Zmieniono miejsce archiwizacji. Sprawdź ustawienia SharePoint.",
        409,
      );
    if (!archive.folderId) {
      const folder = await drive.createFolder(`portal-${c.id}`);
      archive.folderId = folder.id;
      archive.driveId = drive.driveId;
      await save({ portal_archive: archive });
    }
    await drive.verifyPrivateCaseFolder(archive.folderId!);
    if (archive.fingerprint === grantPackageFingerprint(c)) {
      await save({ archive_error: null });
      return;
    }
    if (!archive.signatureId) {
      archive.signatureId = (
        await drive.createCaseSubfolder(
          archive.folderId!,
          GRANT_SIGNATURE_FOLDER,
        )
      ).id;
      await save({ portal_archive: archive });
    }
    if (!archive.internalId) {
      archive.internalId = (
        await drive.createCaseSubfolder(
          archive.folderId!,
          GRANT_INTERNAL_FOLDER,
        )
      ).id;
      await save({ portal_archive: archive });
    }
    // Revalidates the exact, still private signature subfolder before every upload.
    const signature = await drive.createCaseSubfolder(
      archive.folderId!,
      GRANT_SIGNATURE_FOLDER,
    );
    if (signature.id !== archive.signatureId)
      throw new GrantError(
        "Zmieniono folder dokumentów. Sprawdź archiwum.",
        409,
      );
    await drive.verifyPrivateFolderLink(archive.signatureId!);
    await drive.verifyPrivateDocuments(archive.folderId!, archive.internalId!);
    await drive.rename(
      archive.folderId!,
      String(d.folder_name),
      `${c.id.slice(0, 8)}-portal`,
    );
    archive.files ||= {};
    async function put(folder: string, name: string, bytes: Buffer) {
      const key = `${folder}/${name}`,
        old = archive.files![key],
        hash = digest(bytes);
      if (old?.sha256 === hash) return;
      const item = await drive.put(
        folder,
        name,
        bytes,
        "application/pdf",
        old?.eTag,
      );
      if (!item.id || !item.eTag)
        throw new GrantError("Nie potwierdzono archiwizacji pliku.", 503);
      archive.files![key] = { id: item.id, eTag: item.eTag, sha256: hash };
      await save({ portal_archive: archive });
    }
    const desired = new Set<string>();
    for (const doc of c.documents) {
      if (
        !doc.path.startsWith(`${c.id}/${c.version}/`) ||
        doc.path.includes("..")
      )
        throw new GrantError("Nieprawidłowy dokument.", 409);
      const stored = await supabaseAdmin.storage
        .from("grant-documents")
        .download(doc.path);
      if (stored.error || !stored.data)
        throw new GrantError("Nie udało się odczytać dokumentu.", 503);
      const bytes = Buffer.from(await stored.data.arrayBuffer());
      if (digest(bytes) !== doc.sha256)
        throw new GrantError("Dokument zmienił się po przygotowaniu.", 409);
      desired.add(`${archive.signatureId}/${doc.fileName}`);
      await put(archive.signatureId!, doc.fileName, bytes);
    }
    for (const doc of c.supporting_documents || []) {
      if (
        doc.fileName !== attachmentSection(doc.kind)?.fileName ||
        !doc.path.startsWith(`${c.id}/${doc.kind}/`) ||
        doc.path.includes("..") ||
        doc.mimeType !== "application/pdf"
      )
        throw new GrantError("Nieprawidłowy załącznik.", 409);
      const stored = await supabaseAdmin.storage
        .from(ATTACHMENT_BUCKET)
        .download(doc.path);
      if (stored.error || !stored.data)
        throw new GrantError("Nie udało się odczytać załącznika.", 503);
      const bytes = Buffer.from(await stored.data.arrayBuffer());
      if (digest(bytes) !== doc.sha256)
        throw new GrantError("Załącznik zmienił się po przygotowaniu.", 409);
      desired.add(`${archive.internalId}/${doc.fileName}`);
      await put(archive.internalId!, doc.fileName, bytes);
    }
    const instruction = "04-Instrukcja-podpisania.pdf";
    desired.add(`${archive.internalId}/${instruction}`);
    await put(archive.internalId!, instruction, await portalInstructionPdf());
    for (const [key, file] of Object.entries(archive.files)) {
      if (!desired.has(key)) {
        const folder = key.startsWith(`${archive.internalId}/`)
          ? archive.internalId
          : key.startsWith(`${archive.signatureId}/`)
            ? archive.signatureId
            : null;
        if (!folder) throw new GrantError("Nieprawidłowy wpis archiwum.", 409);
        await drive.removePreparedDocument(folder, file.id, file.eTag);
        delete archive.files[key];
        await save({ portal_archive: archive });
      }
    }
    archive.fingerprint = grantPackageFingerprint(c);
    await save({ portal_archive: archive, archive_error: null });
  } catch (e) {
    await save({
      archive_error:
        e instanceof GrantError
          ? e.message
          : "Nie udało się zapisać kopii w SharePoint. Dokumenty pozostają bezpiecznie zapisane w CRM.",
    });
  }
}
