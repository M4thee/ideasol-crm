import { createHmac } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { SIGNED_BUCKET, DOCUMENT_IDS } from "@/lib/grants/portal/security";
import type { SignatureStatus } from "./status";
const ENGINE = "DSS 6.5.1 / IdeaSol 1";
type Job = {
  id: string;
  case_id: string;
  document_id: string;
  path: string;
  source_sha256: string;
  sha256: string;
  verification_lease: string;
};
type Signer = {
  name: string;
  signedAt: string | null;
  indication: string;
  qualification: string;
  identity: string;
};
type Result = {
  status: SignatureStatus;
  reason: string;
  checkedAt?: string;
  engine?: string;
  sourceSha256?: string;
  uploadedSha256?: string;
  signatureCount?: number;
  signers?: Signer[];
};
const terminal = new Set(["verified", "unsigned", "invalid", "review"]);
const reasons = new Set([
  "verified",
  "no_signature",
  "invalid_signature",
  "source_mismatch",
  "signer_mismatch",
  "identity_unconfirmed",
  "trust_unconfirmed",
  "too_many_signatures",
]);
export function checkedResult(
  value: unknown,
  source: string,
  upload: string,
): Result {
  if (!value || typeof value !== "object") throw Error("Invalid response");
  const r = value as Result;
  if (
    !terminal.has(r.status) ||
    !reasons.has(r.reason) ||
    r.engine !== ENGINE ||
    r.sourceSha256 !== source ||
    r.uploadedSha256 !== upload ||
    !r.checkedAt ||
    !Number.isFinite(Date.parse(r.checkedAt)) ||
    Math.abs(Date.now() - Date.parse(r.checkedAt)) > 300000 ||
    !Array.isArray(r.signers) ||
    r.signers.length > 8 ||
    !Number.isInteger(r.signatureCount) ||
    r.signatureCount! < 0 ||
    r.signatureCount! > 8
  )
    throw Error("Invalid response");
  const signers = r.signers.map((s) => {
    if (
      !s ||
      typeof s.name !== "string" ||
      s.name.length > 160 ||
      !["match", "mismatch", "unknown"].includes(s.identity) ||
      !["TOTAL_PASSED", "TOTAL_FAILED", "INDETERMINATE"].includes(
        s.indication,
      ) ||
      typeof s.qualification !== "string" ||
      s.qualification.length > 80 ||
      (s.signedAt !== null &&
        (typeof s.signedAt !== "string" ||
          !Number.isFinite(Date.parse(s.signedAt))))
    )
      throw Error("Invalid signer");
    return {
      name: s.name.replace(/\d{11}/g, "[ukryte]"),
      signedAt: s.signedAt,
      indication: s.indication,
      qualification: s.qualification,
      identity: s.identity,
    };
  });
  if (
    r.status === "verified" &&
    (r.reason !== "verified" ||
      !signers.length ||
      r.signatureCount !== signers.length ||
      signers.some((s) => s.indication !== "TOTAL_PASSED") ||
      !signers.some((s) => s.identity === "match"))
  )
    throw Error("Unproven signature");
  if (
    r.status === "unsigned" &&
    (r.reason !== "no_signature" || r.signatureCount !== 0 || signers.length)
  )
    throw Error("Invalid response");
  return {
    status: r.status,
    reason: r.reason,
    engine: ENGINE,
    checkedAt: r.checkedAt,
    sourceSha256: source,
    uploadedSha256: upload,
    signatureCount: r.signatureCount,
    signers,
  };
}
async function verify(job: Job): Promise<Result> {
  if (
    !DOCUMENT_IDS.some((id) => id === job.document_id) ||
    job.path !== `${job.case_id}/${job.document_id}/${job.id}.pdf`
  )
    throw Error("Invalid scope");
  const c = await supabaseAdmin
    .from("grant_cases")
    .select("data,documents,version,generated_version")
    .eq("id", job.case_id)
    .maybeSingle();
  if (c.error) throw Error("Source unavailable");
  const doc = c.data?.documents?.find(
    (d: { id: string; sha256: string }) =>
      d.id === job.document_id && d.sha256 === job.source_sha256,
  );
  if (
    c.data?.version !== c.data?.generated_version ||
    !doc ||
    typeof doc.path !== "string" ||
    !doc.path.startsWith(`${job.case_id}/`) ||
    doc.path.includes("..")
  )
    return { status: "review", reason: "source_unavailable" };
  const endpoint = process.env.GRANT_SIGNATURE_VALIDATOR_URL,
    secret = process.env.GRANT_SIGNATURE_VALIDATOR_SECRET;
  if (
    !endpoint ||
    !secret ||
    secret.length < 48 ||
    new URL(endpoint).protocol !== "https:"
  )
    throw Error("Validator unavailable");
  const [original, uploaded] = await Promise.all([
    supabaseAdmin.storage
      .from("grant-documents")
      .createSignedUrl(doc.path, 180),
    supabaseAdmin.storage.from(SIGNED_BUCKET).createSignedUrl(job.path, 180),
  ]);
  if (original.error || uploaded.error || !original.data || !uploaded.data)
    throw Error("File unavailable");
  const data = c.data?.data || {};
  const body = JSON.stringify({
    originalUrl: original.data.signedUrl,
    uploadedUrl: uploaded.data.signedUrl,
    sourceSha256: job.source_sha256,
    uploadedSha256: job.sha256,
    identity: {
      firstName: data.firstName || "",
      lastName: data.lastName || "",
      pesel: data.identityType === "pesel" ? data.identityNumber : null,
    },
  });
  const time = String(Date.now()),
    signature = createHmac("sha256", secret)
      .update(`${time}.${body}`)
      .digest("hex");
  const response = await fetch(new URL("/verify", endpoint), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Validation-Time": time,
      "X-Validation-Signature": signature,
    },
    body,
    signal: AbortSignal.timeout(105000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw Error("Validator unavailable");
  const text = await response.text();
  if (text.length > 65536) throw Error("Invalid response");
  return checkedResult(JSON.parse(text), job.source_sha256, job.sha256);
}
export async function verifyNextUpload(id?: string) {
  const claimed = await supabaseAdmin.rpc("claim_grant_signature_check", {
    p_id: id || null,
  });
  if (claimed.error) throw Error("Verification queue unavailable");
  const job = claimed.data?.[0] as Job | undefined;
  if (!job) return false;
  let result: Result,
    retry = false;
  try {
    result = await verify(job);
  } catch {
    result = { status: "review", reason: "verification_unavailable" };
    retry = true;
  }
  const saved = await supabaseAdmin.rpc("finish_grant_signature_check", {
    p_id: job.id,
    p_lease: job.verification_lease,
    p_sha256: job.sha256,
    p_result: result,
    p_retry: retry,
  });
  if (saved.error || saved.data !== true)
    throw Error("Verification result not saved");
  return true;
}
export async function verifyUploadSafely(id: string) {
  // The durable queue retries even when the response lifecycle is interrupted.
  try {
    await verifyNextUpload(id);
  } catch {
    console.warn("Grant signature check deferred");
  }
}
