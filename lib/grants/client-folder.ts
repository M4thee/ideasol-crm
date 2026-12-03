import type { GrantOneDrive } from "./onedrive";
import { GrantError } from "./auth";

export type UploadedGrantFiles = Record<string, { id: string; eTag: string }>;

/** Remove only integration-owned copies, guarded by their parent folder and eTag.
 * Source documents in CRM and any changed/signed files are never deleted here.
 * This operation neither constructs a transport nor sends any messages.
 */
export async function pruneGrantClientFolder(input: {
  drive: Pick<GrantOneDrive, "removePreparedDocument">;
  folderId: string;
  files: UploadedGrantFiles;
  documentNames: string[];
  save: (files: UploadedGrantFiles) => Promise<void>;
}) {
  const wanted = new Set(input.documentNames);
  if (
    wanted.size !== 3 ||
    input.documentNames.some((name) => !name.endsWith(".pdf"))
  )
    throw new GrantError(
      "Nie udało się potwierdzić trzech dokumentów do podpisu.",
      409,
    );
  const files = { ...input.files };
  for (const [name, file] of Object.entries(files)) {
    if (wanted.has(name)) continue;
    await input.drive.removePreparedDocument(
      input.folderId,
      file.id,
      file.eTag,
    );
    delete files[name];
    await input.save({ ...files });
  }
  return files;
}
