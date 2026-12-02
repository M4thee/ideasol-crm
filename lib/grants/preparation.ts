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
import { instructionPdf } from "./instruction";
import {
  ATTACHMENT_BUCKET,
  attachmentSection,
  type GrantAttachment,
} from "./attachment-spec";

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
  documents: Document[];
  supporting_documents?: GrantAttachment[];
  data: Record<string, string>;
  status: string;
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
      ]),
    )
    .digest("hex");
}
export function validatePreparedCase(
  c: PreparedCase,
  body: Record<string, unknown>,
) {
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
  if (!d.folder_id) {
    const folder = await drive.createFolder(c.id);
    await save({ drive_id: drive.driveId, folder_id: folder.id });
  }
  if (d.drive_id !== drive.driveId)
    throw new GrantError(
      "Zmieniono dysk OneDrive. Nie można kontynuować poprzedniej wysyłki.",
      409,
    );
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
          )
        : {};
    Object.assign(secret, link, { password, passwordAppliedVersion: 1 });
    await save({
      encrypted_secret: encryptGrantSecret(secret, c.id),
      ...(secret.linkId ? { link_id: secret.linkId } : {}),
    });
  }
  if (!secret.linkId) {
    const link = await drive.protect(d.folder_id, secret.password);
    Object.assign(secret, link, { passwordAppliedVersion: 1 });
    await save({
      link_id: link.linkId,
      encrypted_secret: encryptGrantSecret(secret, c.id),
    });
  }
  await drive.verify(d.folder_id, secret.linkId!);
  const collisionSuffix = c.id.slice(0, 8);
  if (
    ![folderName, `${folderName} (${collisionSuffix})`].includes(d.folder_name)
  ) {
    const name = await drive.rename(d.folder_id, folderName, collisionSuffix);
    await save({ folder_name: name });
  }
  if (!d.uploaded) {
    const files: Record<string, { id: string; eTag: string }> = {
      ...(d.uploaded_files || {}),
    };
    const wantedNames = new Set([
      ...c.documents.map((doc) => doc.fileName),
      ...(c.supporting_documents || []).map((doc) => doc.fileName),
      "04-Instrukcja-podpisania.pdf",
    ]);
    // Remove only unchanged files previously uploaded by this integration.
    // Preserve signed or manually changed customer documents.
    for (const [name, file] of Object.entries(files)) {
      if (wantedNames.has(name)) continue;
      await drive.removePreparedDocument(d.folder_id, file.id, file.eTag);
      delete files[name];
      await save({ uploaded_files: { ...files } });
    }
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
    for (const doc of (c.supporting_documents || []) as GrantAttachment[]) {
      const section = attachmentSection(doc.kind);
      if (
        !section ||
        doc.fileName !== section.fileName ||
        !doc.path.startsWith(`${c.id}/${doc.kind}/${doc.id}/`)
      )
        throw new GrantError("Nieprawidłowy załącznik pakietu.", 409);
      const stored = await supabaseAdmin.storage
        .from(ATTACHMENT_BUCKET)
        .download(doc.path);
      if (stored.error || !stored.data)
        throw new GrantError(
          "Nie udało się pobrać dodatkowych dokumentów.",
          503,
        );
      const bytes = Buffer.from(await stored.data.arrayBuffer());
      if (
        createHash("sha256").update(bytes).digest("hex") !== doc.sha256 ||
        bytes.subarray(0, 5).toString() !== "%PDF-"
      )
        throw new GrantError("Załącznik zmienił się po przygotowaniu.", 409);
      await upload(doc.fileName, bytes);
    }
    await upload("04-Instrukcja-podpisania.pdf", await instructionPdf());
    await save({ uploaded: true });
  }
  await drive.verify(d.folder_id, secret.linkId!);
  await save({
    prepared_fingerprint: fingerprint,
    prepared_at: new Date().toISOString(),
    last_error: null,
  });
  return { delivery: d, secret, save };
}
