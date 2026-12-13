import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError, type GrantActor } from "./auth";
import { normalizeGrantData, validateGrantData, grantFolderName } from "./pme2";
import {
  encryptGrantSecret,
  decryptGrantSecret,
  grantPassword,
  validGrantPassword,
} from "./secret";
import { GrantOneDrive } from "./onedrive";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
  type GrantAttachment,
} from "./attachment-spec";
import { pruneGrantClientFolder } from "./client-folder";
import {
  GRANT_INTERNAL_FOLDER,
  GRANT_SIGNATURE_FOLDER,
  hasSplitGrantFolders,
} from "./folder-layout";
import { instructionPdf } from "./instruction";
import type { UploadedGrantFiles } from "./client-folder";
import { signatureWorkflowError } from "./workflow";

type Document = {
  path: string;
  fileName: string;
  mimeType: string;
  sha256: string;
};
export type PreparedCase = {
  id: string;
  client_id: string;
  source_sale_id?: string | null;
  version: number;
  generated_version: number | null;
  supporting_revision: number;
  client_document_requests?: string[];
  documents: Document[];
  supporting_documents?: GrantAttachment[];
  data: Record<string, string>;
  status: string;
  storage_layout?: number;
};
type Secret = {
  password: string;
  url?: string;
  linkId?: string;
  passwordAppliedVersion?: number;
};
export function grantPackageFingerprint(c: PreparedCase) {
  const files = [...(c.documents || []), ...(c.supporting_documents || [])]
    .map(({ path, fileName, sha256 }) => [path, fileName, sha256])
    .sort((a, b) => a[0].localeCompare(b[0]));
  return createHash("sha256")
    .update(
      JSON.stringify([
        c.version,
        c.generated_version,
        c.supporting_revision,
        files,
        ...(hasSplitGrantFolders(c) ? [2] : []),
        ...(c.client_document_requests?.length
          ? [[...c.client_document_requests].sort()]
          : []),
      ]),
    )
    .digest("hex");
}
export function validatePreparedCase(
  c: PreparedCase,
  body: Record<string, unknown>,
) {
  const workflowError = signatureWorkflowError(c);
  if (workflowError) throw new GrantError(workflowError, 409);
  if (
    body.version !== c.version ||
    body.supportingRevision !== c.supporting_revision ||
    c.generated_version !== c.version ||
    !Array.isArray(c.documents) ||
    c.documents.length !== 3 ||
    c.documents.some(
      (doc) =>
        doc.mimeType !== "application/pdf" || !doc.fileName?.endsWith(".pdf"),
    )
  )
    throw new GrantError(
      "Najpierw zapisz dane i wygeneruj aktualny pakiet PDF.",
      409,
    );
  const fields = validateGrantData(normalizeGrantData(c.data));
  if (Object.keys(fields).length)
    throw new GrantError(
      "Popraw dane przed przygotowaniem folderu.",
      422,
      fields,
    );
}
// Caller must hold the grant_cases lock across preparation and any subsequent delivery.
// This module never constructs a mail/SMS transport or invokes a messaging provider.
export async function prepareGrantFolder(
  actor: GrantActor,
  c: PreparedCase,
  drive: GrantOneDrive,
) {
  if (!c.source_sale_id)
    throw new GrantError(
      "Powiąż sprawę ze sprzedażą, aby utworzyć folder o numerze SID.",
      422,
    );
  const sale = await actor.db
    .from("sales")
    .select("id,public_id,sale_public_id,public_sale_id")
    .eq("id", c.source_sale_id)
    .eq("client_id", c.client_id)
    .maybeSingle();
  const folderName = sale.data ? grantFolderName(sale.data) : "";
  if (sale.error || !folderName)
    throw new GrantError(
      "Nie udało się potwierdzić numeru SID sprzedaży tego klienta.",
      403,
    );
  const inserted = await supabaseAdmin
    .from("grant_deliveries")
    .upsert(
      { case_id: c.id, version: c.version },
      { onConflict: "case_id", ignoreDuplicates: true },
    );
  if (inserted.error)
    throw new GrantError("Nie udało się zapisać stanu wysyłki.", 503);
  const loaded = await supabaseAdmin
    .from("grant_deliveries")
    .select("*")
    .eq("case_id", c.id)
    .single();
  const d = loaded.data;
  if (loaded.error || !d)
    throw new GrantError("Stan pakietu wymaga sprawdzenia.", 409);
  const split = hasSplitGrantFolders(c);
  if (
    (split && d.folder_id && !d.case_folder_id) ||
    (!split && d.case_folder_id)
  )
    throw new GrantError(
      "Zapisana struktura folderów nie odpowiada sprawie. Nie przenosimy rozpoczętych pakietów.",
      409,
    );
  if (
    [d.email_state, d.sms_state].some(
      (s) => s === "pending" || s === "uncertain",
    )
  )
    throw new GrantError(
      "Poprzednia próba wymaga sprawdzenia u dostawcy poczty lub SMS. Nie powtarzamy niepotwierdzonych wiadomości.",
      409,
    );
  const fingerprint = grantPackageFingerprint(c);
  const messagesStarted = [d.email_state, d.sms_state].some(
    (state) => state !== "new",
  );
  if (
    messagesStarted &&
    (d.version !== c.version ||
      (d.prepared_fingerprint && d.prepared_fingerprint !== fingerprint))
  )
    throw new GrantError(
      "Wysyłka rozpoczęta. Nie można zmienić udostępnionego pakietu.",
      409,
    );
  async function save(values: Record<string, unknown>) {
    const r = await supabaseAdmin
      .from("grant_deliveries")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("case_id", c.id)
      .eq("version", d.version)
      .select("case_id")
      .single();
    if (r.error)
      throw new GrantError("Nie udało się zapisać etapu wysyłki.", 503);
    Object.assign(d, values);
  }
  if (
    d.version !== c.version ||
    (d.prepared_fingerprint !== fingerprint && !messagesStarted)
  )
    await save({
      version: c.version,
      uploaded: false,
      prepared_at: null,
      prepared_fingerprint: null,
    });
  const secret = d.encrypted_secret
    ? decryptGrantSecret<Secret>(d.encrypted_secret, c.id)
    : { password: grantPassword() };
  if (!d.encrypted_secret)
    await save({ encrypted_secret: encryptGrantSecret(secret, c.id) });
  if (!(split ? d.case_folder_id : d.folder_id)) {
    const folder = await drive.createFolder(c.id);
    await save({
      drive_id: drive.driveId,
      [split ? "case_folder_id" : "folder_id"]: folder.id,
    });
  }
  if (d.drive_id !== drive.driveId)
    throw new GrantError(
      "Zmieniono dysk OneDrive. Nie można kontynuować poprzedniej wysyłki.",
      409,
    );
  const caseFolderId: string | undefined = split ? d.case_folder_id : undefined;
  if (split) {
    await drive.verifyPrivateCaseFolder(caseFolderId!);
    if (!d.internal_folder_id) {
      const folder = await drive.createCaseSubfolder(
        caseFolderId!,
        GRANT_INTERNAL_FOLDER,
      );
      await save({ internal_folder_id: folder.id });
    }
    if (!d.folder_id) {
      const folder = await drive.createCaseSubfolder(
        caseFolderId!,
        GRANT_SIGNATURE_FOLDER,
      );
      await save({ folder_id: folder.id });
    }
    await drive.verifyPrivateDocuments(caseFolderId!, d.internal_folder_id);
  }
  if (
    !validGrantPassword(secret.password) ||
    (secret.linkId && secret.passwordAppliedVersion !== 1)
  ) {
    if (messagesStarted)
      throw new GrantError(
        "Hasło udostępnionego pakietu wymaga indywidualnej zmiany. Nie zmieniamy hasła wysłanego klientowi automatycznie.",
        409,
      );
    const password = validGrantPassword(secret.password)
      ? secret.password
      : grantPassword();
    const link =
      secret.linkId && d.folder_id
        ? await drive.changeProtectedPassword(
            d.folder_id,
            secret.linkId,
            password,
            caseFolderId,
          )
        : {};
    Object.assign(secret, link, { password, passwordAppliedVersion: 1 });
    await save({
      encrypted_secret: encryptGrantSecret(secret, c.id),
      ...(secret.linkId ? { link_id: secret.linkId } : {}),
    });
  }
  if (!secret.linkId) {
    const link = await drive.protect(
      d.folder_id,
      secret.password,
      caseFolderId,
    );
    Object.assign(secret, link, { passwordAppliedVersion: 1 });
    await save({
      link_id: link.linkId,
      encrypted_secret: encryptGrantSecret(secret, c.id),
    });
  }
  await drive.verify(d.folder_id, secret.linkId!, caseFolderId);
  const collisionSuffix = c.id.slice(0, 8);
  if (
    ![folderName, `${folderName} (${collisionSuffix})`].includes(d.folder_name)
  ) {
    const name = await drive.rename(
      caseFolderId || d.folder_id,
      folderName,
      collisionSuffix,
    );
    await save({ folder_name: name });
  }
  const files = await pruneGrantClientFolder({
    drive,
    folderId: d.folder_id,
    files: d.uploaded_files || {},
    documentNames: c.documents.map((doc) => doc.fileName),
    save: (uploaded_files) => save({ uploaded_files }),
  });
  if (!d.uploaded) {
    async function upload(name: string, bytes: Uint8Array) {
      const item = await drive.put(
        d.folder_id,
        name,
        bytes,
        "application/pdf",
        files[name]?.eTag,
      );
      if (!item.id || !item.eTag)
        throw new GrantError("OneDrive nie potwierdził zapisu pliku.", 503);
      files[name] = { id: item.id, eTag: item.eTag };
      await save({ uploaded_files: { ...files } });
    }
    for (const doc of c.documents as {
      path: string;
      fileName: string;
      mimeType: string;
      sha256: string;
    }[]) {
      if (!doc.path.startsWith(`${c.id}/${c.version}/`))
        throw new GrantError("Nieprawidłowy plik pakietu.", 409);
      const stored = await supabaseAdmin.storage
        .from("grant-documents")
        .download(doc.path);
      if (stored.error || !stored.data)
        throw new GrantError("Nie udało się pobrać gotowych dokumentów.", 503);
      const bytes = Buffer.from(await stored.data.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256)
        throw new GrantError("Dokument zmienił się po wygenerowaniu.", 409);
      if (
        doc.mimeType !== "application/pdf" ||
        !doc.fileName.endsWith(".pdf") ||
        !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
      )
        throw new GrantError(
          "Wygeneruj ponownie pakiet w formacie PDF przed wysłaniem.",
          409,
        );
      await upload(doc.fileName, bytes);
    }
    if (split) {
      await drive.verifyPrivateDocuments(caseFolderId!, d.internal_folder_id);
      const internalFiles: UploadedGrantFiles = {
        ...(d.internal_uploaded_files || {}),
      };
      const attachments = c.supporting_documents || [];
      const instructionName = "04-Instrukcja-podpisania.pdf";
      const wanted = new Set([
        instructionName,
        ...attachments.map((doc) => doc.fileName),
      ]);
      for (const [name, file] of Object.entries(internalFiles)) {
        if (wanted.has(name)) continue;
        await drive.removePreparedDocument(
          d.internal_folder_id,
          file.id,
          file.eTag,
        );
        delete internalFiles[name];
        await save({ internal_uploaded_files: { ...internalFiles } });
      }
      async function uploadInternal(name: string, bytes: Uint8Array) {
        const item = await drive.put(
          d.internal_folder_id,
          name,
          bytes,
          "application/pdf",
          internalFiles[name]?.eTag,
        );
        if (!item.id || !item.eTag)
          throw new GrantError(
            "OneDrive nie potwierdził zapisu załącznika.",
            503,
          );
        internalFiles[name] = { id: item.id, eTag: item.eTag };
        await save({ internal_uploaded_files: { ...internalFiles } });
      }
      for (const doc of attachments) {
        if (
          doc.fileName !== attachmentSection(doc.kind)?.fileName ||
          !doc.path.startsWith(`${c.id}/${doc.kind}/`) ||
          doc.path.includes("..") ||
          doc.mimeType !== "application/pdf" ||
          c.documents.some((signature) => signature.fileName === doc.fileName)
        )
          throw new GrantError("Nieprawidłowy załącznik wewnętrzny.", 409);
        const stored = await supabaseAdmin.storage
          .from(ATTACHMENT_BUCKET)
          .download(doc.path);
        if (stored.error || !stored.data)
          throw new GrantError("Nie udało się pobrać załącznika z CRM.", 503);
        const bytes = Buffer.from(await stored.data.arrayBuffer());
        if (
          createHash("sha256").update(bytes).digest("hex") !== doc.sha256 ||
          !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
        )
          throw new GrantError("Załącznik zmienił się po przygotowaniu.", 409);
        await uploadInternal(doc.fileName, bytes);
      }
      await uploadInternal(instructionName, await instructionPdf());
    }
    await save({ uploaded: true });
  }
  if (split)
    await drive.verifyPrivateDocuments(caseFolderId!, d.internal_folder_id);
  await drive.verify(d.folder_id, secret.linkId!, caseFolderId);
  await save({
    prepared_fingerprint: fingerprint,
    prepared_at: new Date().toISOString(),
    last_error: null,
  });
  return { delivery: d, secret, save };
}
