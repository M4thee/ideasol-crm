import {
  clientDocumentRequests,
  isClientDocument,
} from "../client-document-spec";
import { digest } from "./security";

export type AdditionalPackage = {
  case_id: string;
  version: number;
  supporting_revision?: number;
  client_document_requests?: unknown;
  additional_source_hashes?: Record<string, string>;
};
export function additionalSourceHash(p: AdditionalPackage, kind: string) {
  const saved = p.additional_source_hashes?.[kind];
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
  return digest(
    `grant-client-document:${p.case_id}:${p.version}:${p.supporting_revision || 0}:${kind}`,
  );
}
export function requestedDocument(p: AdditionalPackage, kind: unknown) {
  return (
    isClientDocument(kind) &&
    clientDocumentRequests(p.client_document_requests).includes(kind)
  );
}
export function isCurrentAdditionalUpload(
  p: AdditionalPackage,
  upload: { document_id: string; source_sha256: string },
) {
  return (
    requestedDocument(p, upload.document_id) &&
    upload.source_sha256 === additionalSourceHash(p, upload.document_id)
  );
}
