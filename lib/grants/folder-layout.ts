export const GRANT_SIGNATURE_FOLDER = "Dokumenty do podpisu";
export const GRANT_INTERNAL_FOLDER = "Komplet dokumentów";

// Persisted when a case is opened. Missing values retain the original layout.
export const hasSplitGrantFolders = (c: { storage_layout?: number }) =>
  c.storage_layout === 2;
