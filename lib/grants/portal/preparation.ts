import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError, type GrantActor } from "../auth";
import { encryptGrantSecret, decryptGrantSecret } from "../secret";
import { grantPackageFingerprint, type PreparedCase } from "../preparation";
import { grantFolderName } from "../pme2";
import { portalManifest } from "./server";
import { additionalSourceHash } from "./additional-spec";
import { clientDocumentRequests } from "../client-document-spec";
import { signatureWorkflowError } from "../workflow";
import {
  digest,
  newToken,
  portalUrl,
  hashPassword,
  portalUrlMatchesToken,
} from "./security";
export type PortalSecret = {
  mode: "portal";
  token: string;
  url: string;
  auth?: "sms_otp";
  password?: string;
};
// Holds no transport. Only the separately confirmed send endpoint sends messages.
export async function prepareGrantPortal(
  actor: GrantActor,
  c: PreparedCase,
  mode: "signatures" | "collection" = "signatures",
) {
  const collection = mode === "collection";
  const workflowError = collection
    ? c.data.workflowMode !== "collection" &&
      "Wybierz tryb Tylko brakujące załączniki."
    : signatureWorkflowError(c);
  if (workflowError) throw new GrantError(workflowError, 409);
  const requests = clientDocumentRequests(c.client_document_requests);
  if (collection && !requests.length)
    throw new GrantError("Wskaż dokumenty do uzupełnienia przez klienta.", 422);
  const docs = collection ? [] : portalManifest(c.id, c.version, c.documents);
  const initial = await supabaseAdmin
    .from("grant_deliveries")
    .upsert(
      { case_id: c.id, version: c.version, sharing_mode: "portal" },
      { onConflict: "case_id", ignoreDuplicates: true },
    );
  if (initial.error)
    throw new GrantError("Nie udało się przygotować strony klienta.", 503);
  const loaded = await supabaseAdmin
    .from("grant_deliveries")
    .select("*")
    .eq("case_id", c.id)
    .single();
  const d = loaded.data;
  if (loaded.error || !d)
    throw new GrantError("Nie udało się odczytać stanu udostępnienia.", 503);
  const started = [d.email_state, d.sms_state].some((s) => s !== "new"),
    fingerprint = grantPackageFingerprint(c);
  if (started && d.sharing_mode !== "portal")
    throw new GrantError(
      "Ten pakiet udostępniono wcześniej przez OneDrive. Rozpocznij nowy proces, aby użyć strony klienta.",
      409,
    );
  if (
    started &&
    (d.version !== c.version || d.prepared_fingerprint !== fingerprint)
  )
    throw new GrantError("Nie można zmienić wysłanego pakietu.", 409);
  if (
    [d.email_state, d.sms_state].some(
      (s) => s === "pending" || s === "uncertain",
    )
  )
    throw new GrantError(
      "Poprzednia wysyłka wymaga sprawdzenia. Wiadomości nie zostały ponownie wysłane.",
      409,
    );
  const previous = await supabaseAdmin
    .from("grant_portals")
    .select("*")
    .eq("case_id", c.id)
    .maybeSingle();
  if (previous.error)
    throw new GrantError("Nie udało się odczytać strony klienta.", 503);
  if (collection && started)
    throw new GrantError(
      "Ten link zawiera już dokumenty do podpisu. Skorzystaj z istniejącego pakietu.",
      409,
    );
  if (
    collection &&
    previous.data &&
    previous.data.collection_email_state !== "new"
  ) {
    throw new GrantError(
      "Link do uzupełnienia braków został już przekazany. Sprawdź status wysyłki.",
      409,
    );
  }
  if (
    previous.data &&
    (!previous.data.active ||
      Date.parse(previous.data.expires_at) <= Date.now())
  )
    throw new GrantError(
      "Link jest nieaktywny lub wygasł. Rozpocznij nowy proces.",
      409,
    );
  if (
    previous.data &&
    previous.data.mode !== "collection" &&
    (previous.data.version !== c.version ||
      ((previous.data.client_document_requests?.length ||
        c.client_document_requests?.length) &&
        (previous.data.supporting_revision !== c.supporting_revision ||
          JSON.stringify(previous.data.client_document_requests || []) !==
            JSON.stringify(c.client_document_requests || []))) ||
      !Array.isArray(previous.data.documents) ||
      previous.data.documents.length !== docs.length ||
      docs.some(
        (doc) =>
          !previous.data.documents.some(
            (old: typeof doc) =>
              old.id === doc.id &&
              old.path === doc.path &&
              old.sha256 === doc.sha256,
          ),
      ))
  ) {
    const received = await supabaseAdmin
      .from("grant_portal_uploads")
      .select("id")
      .eq("case_id", c.id)
      .not("received_at", "is", null)
      .limit(1);
    if (received.error || received.data?.length)
      throw new GrantError(
        "Klient odesłał już dokumenty. Rozpocznij nowy proces dla zmienionego pakietu.",
        409,
      );
  }
  let secret: PortalSecret;
  if (d.sharing_mode === "portal" && d.encrypted_secret) {
    secret = decryptGrantSecret<PortalSecret>(d.encrypted_secret, c.id);
    if (
      secret.mode !== "portal" ||
      !portalUrlMatchesToken(secret.url, secret.token)
    )
      throw new GrantError(
        "Link wymaga sprawdzenia przez administratora.",
        409,
      );
  } else {
    const token = newToken();
    secret = {
      mode: "portal",
      token,
      url: portalUrl(token),
      auth: "sms_otp",
    };
  }
  if (previous.data && previous.data.token_hash !== digest(secret.token))
    throw new GrantError("Link wymaga sprawdzenia przez administratora.", 409);
  for (const doc of docs) {
    const file = await supabaseAdmin.storage
      .from("grant-documents")
      .download(doc.path);
    if (file.error || !file.data)
      throw new GrantError(
        "Brakuje gotowego dokumentu. Wygeneruj pakiet ponownie.",
        409,
      );
    const bytes = Buffer.from(await file.data.arrayBuffer());
    if (
      digest(bytes) !== doc.sha256 ||
      !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
    )
      throw new GrantError("Plik zmienił się po wygenerowaniu.", 409);
  }
  let folderName = d.folder_name;
  if (c.source_sale_id) {
    const sale = await actor.db
      .from("sales")
      .select("id,public_id,sale_public_id,public_sale_id")
      .eq("id", c.source_sale_id)
      .eq("client_id", c.client_id)
      .maybeSingle();
    if (sale.error || !sale.data)
      throw new GrantError(
        "Nie udało się potwierdzić powiązanej sprzedaży.",
        403,
      );
    folderName = grantFolderName(sale.data);
  }
  async function save(values: Record<string, unknown>) {
    const r = await supabaseAdmin
      .from("grant_deliveries")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("case_id", c.id)
      .select("case_id")
      .single();
    if (r.error)
      throw new GrantError("Nie udało się zapisać stanu pakietu.", 503);
    Object.assign(d, values);
  }
  // Preserve issued links; static portal passwords are no longer used.
  secret = {
    mode: "portal",
    token: secret.token,
    url: secret.url,
    auth: "sms_otp",
  };
  await save({
    sharing_mode: "portal",
    version: c.version,
    folder_name: folderName,
    encrypted_secret: encryptGrantSecret(secret, c.id),
  });
  // Keep the source identity of requested attachments across the later signing stage.
  const additionalSources = Object.fromEntries(
    requests.map((kind) => [
      kind,
      previous.data?.client_document_requests?.includes(kind)
        ? additionalSourceHash(previous.data, kind)
        : additionalSourceHash(
            {
              case_id: c.id,
              version: c.version,
              supporting_revision: c.supporting_revision,
            },
            kind,
          ),
    ]),
  );
  const p = await supabaseAdmin.from("grant_portals").upsert(
    {
      case_id: c.id,
      token_hash: digest(secret.token),
      password_hash:
        previous.data?.password_hash || (await hashPassword(newToken())),
      version: c.version,
      documents: docs,
      mode,
      additional_source_hashes: additionalSources,
      supporting_revision: c.supporting_revision,
      client_document_requests: c.client_document_requests || [],
      ...(!previous.data
        ? {
            active: true,
            expires_at: new Date(Date.now() + 180 * 86400000).toISOString(),
          }
        : {}),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "case_id" },
  );
  if (p.error)
    throw new GrantError("Nie udało się przygotować strony klienta.", 503);
  await save({
    uploaded: true,
    prepared_at: new Date().toISOString(),
    prepared_fingerprint: fingerprint,
    last_error: null,
  });
  return { delivery: d, secret, save };
}
