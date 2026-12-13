import { supabaseAdmin } from "@/lib/supabase/admin";
import { normalizePolishPhoneNumber } from "@/lib/smsapi";
import { GrantError, grantErrorResponse } from "../auth";
import {
  cookieValue,
  digest,
  validToken,
  validSession,
  privateHeaders,
  sameOrigin,
  DOCUMENT_IDS,
  phoneBinding,
} from "./security";
export type PortalDocument = {
  id: string;
  name: string;
  fileName: string;
  path: string;
  sha256: string;
  mimeType: string;
};
export type Portal = {
  mode?: "signatures" | "collection";
  additional_source_hashes?: Record<string, string>;
  case_id: string;
  token_hash: string;
  password_hash: string;
  version: number;
  documents: PortalDocument[];
  supporting_revision?: number;
  client_document_requests?: string[];
  active: boolean;
  expires_at: string;
  osd_name?: string;
  recipient_phone: string;
  phone_binding: string;
};
export class PortalRateError extends GrantError {
  constructor(public retryAfter: number) {
    super("Za dużo prób. Spróbuj ponownie później.", 429);
  }
}
export async function limitPortal(key: string, limit: number, seconds = 900) {
  const r = await supabaseAdmin.rpc("claim_grant_portal_limit", {
    p_key: digest(key),
    p_limit: limit,
    p_seconds: seconds,
  });
  if (r.error)
    throw new GrantError(
      "Nie można teraz otworzyć dokumentów. Spróbuj ponownie później.",
      503,
    );
  if (r.data !== true) throw new PortalRateError(seconds);
}
export function requireOrigin(request: Request) {
  if (!sameOrigin(request))
    throw new GrantError("Odśwież stronę i spróbuj ponownie.", 403);
}
export async function portalJson(request: Request, maxBytes = 4096) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new GrantError("Niepoprawne żądanie.", 400);
  const reader = request.body?.getReader();
  if (!reader) throw new GrantError("Niepoprawne żądanie.", 400);
  let size = 0;
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new GrantError("Żądanie jest zbyt duże.", 413);
    }
    chunks.push(value);
  }
  try {
    const b = JSON.parse(Buffer.concat(chunks).toString());
    if (!b || typeof b !== "object" || Array.isArray(b)) throw Error();
    return b as Record<string, unknown>;
  } catch {
    throw new GrantError("Niepoprawne dane.", 400);
  }
}
export function portalManifest(
  caseId: string,
  version: number,
  documents: unknown,
): PortalDocument[] {
  if (!Array.isArray(documents) || documents.length !== 3)
    throw new GrantError(
      "Pakiet dokumentów wymaga ponownego przygotowania.",
      409,
    );
  const seen = new Set<string>();
  for (const d of documents) {
    if (
      !d ||
      typeof d.name !== "string" ||
      d.name.length > 100 ||
      !DOCUMENT_IDS.includes(d.id) ||
      seen.has(d.id) ||
      typeof d.path !== "string" ||
      !d.path.startsWith(`${caseId}/${version}/`) ||
      d.path.includes("..") ||
      d.path.includes("\\") ||
      d.mimeType !== "application/pdf" ||
      !/^\d{2}-[A-Za-z0-9-]+\.pdf$/.test(d.fileName) ||
      !/^[a-f0-9]{64}$/.test(d.sha256)
    )
      throw new GrantError("Nieprawidłowy pakiet dokumentów.", 409);
    seen.add(d.id);
  }
  return documents.map((d) => ({
    id: d.id,
    name: d.name,
    fileName: d.fileName,
    path: d.path,
    sha256: d.sha256,
    mimeType: d.mimeType,
  }));
}
export async function loadPortal(token: string): Promise<Portal> {
  if (!validToken(token))
    throw new GrantError("Link jest nieprawidłowy lub nieaktywny.", 404);
  const r = await supabaseAdmin
    .from("grant_portals")
    .select("*")
    .eq("token_hash", digest(token))
    .maybeSingle();
  if (r.error)
    throw new GrantError(
      "Dokumenty są chwilowo niedostępne. Spróbuj ponownie później.",
      503,
    );
  const p = r.data as Portal | null;
  if (!p || !p.active || Date.parse(p.expires_at) <= Date.now())
    throw new GrantError(
      "Link jest nieprawidłowy lub nieaktywny. Skontaktuj się z IdeaSol.",
      404,
    );
  const c = await supabaseAdmin
    .from("grant_cases")
    .select(
      "version,generated_version,documents,data,supporting_revision,client_document_requests",
    )
    .eq("id", p.case_id)
    .maybeSingle();
  if (c.error) throw new GrantError("Dokumenty są chwilowo niedostępne.", 503);
  if (c.data?.data?.workflowMode === "collection" && p.mode !== "collection")
    throw new GrantError(
      "Dokumenty do podpisu nie są jeszcze udostępnione. Trwa przygotowanie listy brakujących załączników.",
      409,
    );
  if (
    !c.data ||
    (p.mode !== "collection" &&
      (c.data.version !== p.version || c.data.generated_version !== p.version))
  )
    throw new GrantError(
      "Dokumenty są aktualizowane. Spróbuj ponownie później.",
      409,
    );
  if (p.mode === "collection") {
    if (
      !Array.isArray(p.documents) ||
      p.documents.length ||
      !p.client_document_requests?.length
    )
      throw new GrantError("Nieprawidłowy pakiet dokumentów.", 409);
    const phone = normalizePolishPhoneNumber(c.data.data?.phone || "");
    return {
      ...p,
      osd_name: String(c.data.data?.osdName || "")
        .trim()
        .slice(0, 100),
      recipient_phone: phone,
      phone_binding: phoneBinding(phone),
    };
  }
  const original = portalManifest(p.case_id, p.version, c.data.documents),
    manifest = portalManifest(p.case_id, p.version, p.documents);
  if (
    manifest.some(
      (d) =>
        !original.some(
          (o) => o.id === d.id && o.path === d.path && o.sha256 === d.sha256,
        ),
    )
  )
    throw new GrantError(
      "Dokumenty są aktualizowane. Spróbuj ponownie później.",
      409,
    );
  if (
    (p.client_document_requests?.length ||
      c.data.client_document_requests?.length) &&
    (p.supporting_revision !== c.data.supporting_revision ||
      JSON.stringify([...(p.client_document_requests || [])].sort()) !==
        JSON.stringify([...(c.data.client_document_requests || [])].sort()))
  )
    throw new GrantError(
      "Dokumenty są aktualizowane. Spróbuj ponownie później.",
      409,
    );
  const phone = normalizePolishPhoneNumber(c.data.data?.phone || "");
  return {
    ...p,
    osd_name: String(c.data.data?.osdName || "")
      .trim()
      .slice(0, 100),
    recipient_phone: phone,
    phone_binding: phoneBinding(phone),
  };
}
export async function authorizedPortal(request: Request, token: string) {
  const p = await loadPortal(token);
  if (!validSession(p, cookieValue(request, token)))
    throw new GrantError(
      "Zaloguj się kodem jednorazowym, aby otworzyć dokumenty.",
      401,
    );
  return p;
}
export function portalError(error: unknown) {
  const response = grantErrorResponse(error);
  for (const [k, v] of Object.entries(privateHeaders))
    response.headers.set(k, v);
  if (response.status === 429)
    response.headers.set(
      "Retry-After",
      String(error instanceof PortalRateError ? error.retryAfter : 900),
    );
  return response;
}
export async function receivedUploads(caseId: string) {
  const r = await supabaseAdmin
    .from("grant_portal_uploads")
    .select(
      "id,document_id,file_name,size,received_at,source_sha256,verification_status,verification_reason,verification_checked_at,verification_result,upload_source,uploaded_by,uploaded_by_name",
    )
    .eq("case_id", caseId)
    .not("received_at", "is", null)
    .order("received_at", { ascending: false });
  if (r.error)
    throw new GrantError("Nie udało się odczytać przesłanych dokumentów.", 503);
  return r.data || [];
}
export async function downloadPortalFile(
  bucket: string,
  path: string,
  fileName: string,
  sha256?: string,
) {
  const r = await supabaseAdmin.storage.from(bucket).download(path);
  if (r.error || !r.data)
    throw new GrantError("Nie udało się pobrać pliku. Spróbuj ponownie.", 503);
  const bytes = Buffer.from(await r.data.arrayBuffer());
  if (sha256 && digest(bytes) !== sha256)
    throw new GrantError("Plik wymaga sprawdzenia przez IdeaSol.", 409);
  return new Response(bytes, {
    headers: {
      ...privateHeaders,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="dokument.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
