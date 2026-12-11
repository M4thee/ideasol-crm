import type { SignatureCheck } from "@/lib/grants/signatures/status";
import { supabase } from "@/lib/supabase";
import type {
  GrantContractCosts,
  GrantAddressChoice,
} from "@/lib/grants/prefill";
import type { GrantAttachment } from "@/lib/grants/attachment-spec";
export class GrantApiError extends Error {
  constructor(
    message: string,
    public fields: Record<string, string> = {},
    public existingId?: string,
  ) {
    super(message);
  }
}
export async function grantFetch(path: string, init: RequestInit = {}) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new GrantApiError("Zaloguj się, aby otworzyć Dotacje.");
  return fetch(`/api/grants${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
      ...init.headers,
    },
  });
}
export async function grantApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await grantFetch(path, init);
  const body = await response.json();
  if (!response.ok)
    throw new GrantApiError(
      body.error || "Nie udało się wykonać operacji.",
      body.fields,
      body.existingId,
    );
  return body as T;
}
export type GrantCase = {
  id: string;
  client_id: string;
  program: string;
  storage_layout?: number;
  data: Record<string, string>;
  source_sale_id?: string | null;
  source_meta?: {
    saleNumber?: string;
    saleFolderName?: string;
    contractCosts?: GrantContractCosts | null;
    addressChoices?: GrantAddressChoice[];
    copiedFields?: string[];
    warnings?: string[];
    plannedInstallationDate?: string;
  };
  version: number;
  generated_version: number | null;
  status: string;
  completed_at?: string | null;
  updated_at: string;
  documents: { id: string; name: string; fileName: string }[];
  supporting_documents?: GrantAttachment[];
  supporting_revision?: number;
  client_document_requests?: string[];
  received_documents?: NonNullable<Delivery["received_documents"]>;
};
export type Delivery = {
  sharing_mode?: "onedrive" | "portal";
  portal_mode?: "collection" | "signatures";
  collection_email_state?: string;
  collection_email_sent_at?: string | null;
  portal_expires_at?: string | null;
  requested_documents?: string[];
  archive_error?: string | null;
  received_documents?: (SignatureCheck & {
    id: string;
    document_id: string;
    file_name: string;
    size: number;
    received_at: string;
    source_sha256: string;
    current_version: boolean;
    upload_source?: "client" | "staff";
    uploaded_by_name?: string | null;
  })[];
  folder_ready: boolean;
  prepared_at: string | null;
  folder_name: string | null;
  folder_url?: string | null;
  extra_document_count?: number;
  email_state: string;
  sms_state: string;
  last_error: string | null;
  email_sent_at: string | null;
  sms_sent_at: string | null;
};
export type CaseSummary = Pick<
  GrantCase,
  "id" | "program" | "status" | "updated_at"
> & { clientName: string };
export const statusLabel: Record<string, string> = {
  draft: "W przygotowaniu",
  ready: "Dokumenty gotowe",
  sending: "Wysyłka w toku",
  sent: "Wysłano",
  attention: "Wymaga sprawdzenia",
};
export const panel =
  "rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";
export const button =
  "rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50";
export const secondary =
  "rounded-xl border border-slate-300 px-4 py-3 font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";
