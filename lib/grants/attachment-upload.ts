import { randomUUID } from "node:crypto";
import { GrantError, type GrantActor } from "./auth";
import { encryptGrantSecret, decryptGrantSecret } from "./secret";
import {
  ATTACHMENT_BUCKET,
  MAX_ATTACHMENT_FILE,
  MAX_ATTACHMENT_TOTAL,
  MAX_ATTACHMENT_FILES,
  attachmentMime,
  attachmentSection,
  type AttachmentFile,
  type AttachmentKind,
} from "./attachment-spec";
import { supabaseAdmin } from "@/lib/supabase/admin";
export type AttachmentCase = {
  id: string;
  version: number;
  status: string;
  supporting_revision: number;
  source_sale_id?: string | null;
  client_id: string;
};
export type UploadTicket = {
  id: string;
  actor: string;
  caseId: string;
  kind: AttachmentKind;
  revision: number;
  version: number;
  expires: number;
  files: AttachmentFile[];
};
export function assertAttachmentEditable(
  c: AttachmentCase,
  revision: unknown,
  version: unknown,
) {
  if (!["draft", "ready"].includes(c.status))
    throw new GrantError(
      "Wysyłka pakietu została rozpoczęta. Załączników nie można już zmieniać.",
      409,
    );
  if (revision !== c.supporting_revision || version !== c.version)
    throw new GrantError(
      "Sprawę zmieniono w innym oknie. Odśwież ją przed dodaniem załączników.",
      409,
    );
}
export function uploadTicket(
  c: AttachmentCase,
  actorId: string,
  kind: unknown,
  files: unknown,
): UploadTicket {
  const section = attachmentSection(kind);
  if (!section) throw new GrantError("Niepoprawna sekcja dokumentów.", 422);
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.length > MAX_ATTACHMENT_FILES
  )
    throw new GrantError("Wybierz od 1 do 30 plików.", 422);
  const id = randomUUID();
  const normalized = files.map((v, index) => {
    if (
      !v ||
      typeof v !== "object" ||
      typeof v.name !== "string" ||
      !v.name.trim() ||
      v.name.length > 200 ||
      !Number.isInteger(v.size) ||
      v.size <= 0 ||
      v.size > MAX_ATTACHMENT_FILE
    )
      throw new GrantError(
        "Plik musi mieć nazwę i rozmiar od 1 bajta do 20 MB.",
        422,
      );
    const type = attachmentMime(v.name);
    if (!type || (section.id === "photos" && type === "application/pdf"))
      throw new GrantError(
        section.id === "photos"
          ? "Wybierz zdjęcia JPG, PNG lub WebP."
          : "Obsługiwane pliki: PDF, JPG, PNG i WebP.",
        422,
      );
    return {
      name: v.name.replace(/[\u0000-\u001f]/g, ""),
      size: v.size as number,
      type,
      path: `${c.id}/${section.id}/${id}/source-${index}.${v.name.split(".").pop()!.toLowerCase()}`,
    };
  });
  if (normalized.reduce((n, f) => n + f.size, 0) > MAX_ATTACHMENT_TOTAL)
    throw new GrantError(
      "Łączny rozmiar plików w sekcji nie może przekraczać 80 MB.",
      413,
    );
  return {
    id,
    actor: actorId,
    caseId: c.id,
    kind: section.id,
    revision: c.supporting_revision,
    version: c.version,
    expires: Date.now() + 60 * 60 * 1000,
    files: normalized,
  };
}
export function sealUploadTicket(ticket: UploadTicket) {
  return encryptGrantSecret(ticket, `grant-attachment:${ticket.caseId}`);
}
export function openUploadTicket(
  raw: unknown,
  c: AttachmentCase,
  actorId: string,
): UploadTicket {
  try {
    if (typeof raw !== "string" || raw.length > 30000) throw new Error();
    const ticket = decryptGrantSecret<UploadTicket>(
      raw,
      `grant-attachment:${c.id}`,
    );
    if (
      ticket.caseId !== c.id ||
      ticket.actor !== actorId ||
      ticket.expires < Date.now() ||
      !attachmentSection(ticket.kind) ||
      !ticket.files.length
    )
      throw new Error();
    return ticket;
  } catch {
    throw new GrantError(
      "Sesja dodawania plików wygasła. Wybierz pliki ponownie.",
      409,
    );
  }
}
export async function prepareUpload(
  c: AttachmentCase,
  actor: GrantActor,
  kind: unknown,
  files: unknown,
) {
  const ticket = uploadTicket(c, actor.id, kind, files);
  const uploads = [];
  for (const file of ticket.files) {
    const { data, error } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUploadUrl(file.path, { upsert: false });
    if (error || !data)
      throw new GrantError(
        "Nie udało się przygotować przesyłania plików.",
        503,
      );
    uploads.push({ path: file.path, token: data.token, type: file.type });
  }
  return { ticket: sealUploadTicket(ticket), uploads };
}
