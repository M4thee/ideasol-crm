import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { requireAdminRequest } from "@/lib/auth/requireAdminRequest";
import { supabaseAdmin as db } from "@/lib/supabase/admin";
import { mailbox } from "@/lib/mailing/delivery";
import { isMailingSender, parseSchedule } from "@/lib/mailing/schedule";
import {
  christmas,
  emailAddress,
  maxUpload,
  messageError,
  recipientLimit,
  type MailingMessage,
} from "@/lib/mailing/message";

export const runtime = "nodejs";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const bucket = "mailing-artwork";
function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
const fail = (error: string, status = 400) => json({ error }, status);

async function authorize(request: Request) {
  const admin = await requireAdminRequest(request);
  if (!admin) return null;
  const profile = await db
    .from("profiles")
    .select("id")
    .eq("id", admin.id)
    .eq("role", "admin")
    .eq("is_active", true)
    .maybeSingle();
  return profile.error ? null : profile.data?.id;
}

export async function GET(request: Request) {
  try {
    const admin = await authorize(request);
    if (!admin) return fail("Dostęp tylko dla aktywnego administratora.", 403);
    const id = new URL(request.url).searchParams.get("id");
    if (id) {
      if (!uuid.test(id)) return fail("Niepoprawny identyfikator.");
      const { data, error } = await db
        .from("admin_mailings")
        .select("id,created_at,sender,message,scheduled_at")
        .eq("id", id)
        .eq("created_by", admin)
        .maybeSingle();
      if (error || !data) return fail("Nie znaleziono wysyłki.", 404);
      const recipients = [];
      for (let i = 0; i < recipientLimit; i += 500) {
        const rows = await db
          .from("admin_mailing_recipients")
          .select("email,status,finished_at")
          .eq("mailing_id", id)
          .order("email")
          .range(i, i + 499);
        if (rows.error) throw rows.error;
        recipients.push(...rows.data);
        if (rows.data.length < 500) break;
      }
      return json({
        ...data,
        recipients,
        planned:
          !!data.scheduled_at &&
          Date.parse(data.scheduled_at) > Date.now() &&
          recipients.some((r) => r.status === "queued"),
      });
    }
    const list = () =>
      db
        .from("admin_mailings")
        .select("id,created_at,scheduled_at,subject:message->>subject")
        .eq("created_by", admin);
    const [recent, upcoming] = await Promise.all([
      list().order("created_at", { ascending: false }).limit(30),
      list().gt("scheduled_at", new Date().toISOString()).order("scheduled_at"),
    ]);
    if (recent.error || upcoming.error) throw recent.error || upcoming.error;
    const history = [
      ...new Map(
        [...recent.data, ...upcoming.data].map((item) => [item.id, item]),
      ).values(),
    ];
    const smtp = mailbox();
    const account = emailAddress(smtp?.auth.user);
    const sendingAccount = isMailingSender(account) ? account : null;
    return json({
      sender: smtp ? (sendingAccount ?? "wycena@ideasol.pl") : null,
      sendingAccount,
      history,
    });
  } catch {
    return fail("Nie udało się pobrać danych mailingu.", 503);
  }
}

async function contacts(search: unknown, page: unknown) {
  if (
    typeof search !== "string" ||
    search.length > 100 ||
    typeof page !== "number" ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 10000
  )
    return fail("Sprawdź wyszukiwaną frazę.");
  const size = 20;
  let query = db
    .from("clients")
    .select("full_name,company_name,email")
    .not("email", "is", null)
    .neq("email", "");
  const term = search
    .trim()
    .replace(/[^\p{L}\p{N} .@+'-]/gu, " ")
    .trim();
  if (search.trim() && !term) return json({ items: [], more: false });
  if (term) {
    const pattern = `"*${term.replace(/\s+/g, "*")}*"`;
    query = query.or(
      `full_name.ilike.${pattern},company_name.ilike.${pattern},email.ilike.${pattern}`,
    );
  }
  const { data, error } = await query
    .order("full_name")
    .order("id")
    .range(page * size, (page + 1) * size);
  if (error) throw error;
  return json({
    items: data
      .slice(0, size)
      .map((c) => ({
        name: c.company_name || c.full_name || "Kontakt CRM",
        email: emailAddress(c.email),
      }))
      .filter((c) => c.email),
    more: data.length > size,
  });
}

async function upload(request: Request) {
  const file = (await request.formData()).get("image");
  if (!(file instanceof File) || !file.size || file.size > maxUpload)
    return fail("Wybierz grafikę do 4 MB.");
  const source = sharp(Buffer.from(await file.arrayBuffer()), {
    limitInputPixels: 20_000_000,
    failOn: "error",
  });
  const meta = await source.metadata().catch(() => null);
  if (
    !meta ||
    !["png", "jpeg", "webp"].includes(meta.format) ||
    (meta.pages || 1) > 1
  )
    return fail("Wybierz pojedynczy obraz JPG, PNG lub WebP.");
  const bytes = await source
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer()
    .catch(() => null);
  if (!bytes || bytes.length > maxUpload)
    return fail("Nie udało się zapisać obrazu. Wybierz mniejszą grafikę.");
  const { data: existing } = await db.storage.getBucket(bucket);
  if (!existing) {
    const result = await db.storage.createBucket(bucket, {
      public: true,
      allowedMimeTypes: ["image/jpeg"],
      fileSizeLimit: maxUpload,
    });
    if (result.error) throw result.error;
  } else if (!existing.public)
    return fail("Biblioteka grafik jest niedostępna.", 503);
  const key = randomUUID() + ".jpg";
  const store = db.storage.from(bucket);
  const result = await store.upload(key, bytes, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: false,
  });
  if (result.error) throw result.error;
  return json({ image: store.getPublicUrl(key).data.publicUrl }, 201);
}

async function validImage(url: string) {
  if (!url || url === christmas.image) return true;
  const key = url.split("/").pop() || "";
  if (!key.endsWith(".jpg") || !uuid.test(key.slice(0, -4))) return false;
  const store = db.storage.from(bucket);
  if (store.getPublicUrl(key).data.publicUrl !== url) return false;
  const { data, error } = await store.exists(key);
  return !error && data;
}

export async function POST(request: Request) {
  try {
    const admin = await authorize(request);
    if (!admin) return fail("Dostęp tylko dla aktywnego administratora.", 403);
    const kind = request.headers.get("content-type") || "";
    if (kind.startsWith("multipart/form-data")) return await upload(request);
    if (!kind.startsWith("application/json")) return fail("Niepoprawne dane.");
    const input = await request.json().catch(() => null);
    if (input?.action === "contacts")
      return await contacts(input.query, input.page);
    if (
      !["send", "schedule", "cancel"].includes(input?.action) ||
      input.confirmed !== true ||
      typeof input.id !== "string" ||
      !uuid.test(input.id)
    )
      return fail("Potwierdź wysyłkę.");
    if (input.action === "cancel") {
      const { data, error } = await db.rpc("cancel_scheduled_mailing", {
        p_id: input.id,
        p_actor: admin,
      });
      if (error) throw error;
      if (!data)
        return fail(
          "Nie można już odwołać tej wysyłki. Sprawdź jej status.",
          409,
        );
      return json({ cancelled: true });
    }
    const sender = input.sender;
    if (!mailbox() || !isMailingSender(sender))
      return fail("Sprawdź nadawcę i ustawienia poczty CRM.", 409);
    let scheduledAt: string | null = null;
    if (input.action === "schedule") {
      const parsed = parseSchedule(input.schedule);
      if (!parsed.iso) return fail(parsed.error, 422);
      scheduledAt = parsed.iso;
    } else if (input.schedule != null) {
      return fail("Potwierdź wybrany termin wysyłki.", 422);
    }
    const { subject, body, image, alt } = input.message || {};
    if ([subject, body, image, alt].some((value) => typeof value !== "string"))
      return fail("Niepoprawna treść wiadomości.");
    const message: MailingMessage = {
      subject,
      body,
      image,
      alt: image ? alt : "",
    };
    const validation = messageError(message);
    if (validation) return fail(validation);
    if (!(await validImage(image)))
      return fail("Wybierz gotową kartkę lub ponownie dodaj grafikę.");
    if (
      !Array.isArray(input.recipients) ||
      !input.recipients.length ||
      input.recipients.length > recipientLimit
    )
      return fail("Sprawdź liczbę odbiorców.");
    const addresses: string[] = input.recipients.map(emailAddress);
    const recipients = [...new Set(addresses)].sort();
    if (recipients.includes("") || recipients.length !== input.count)
      return fail(
        "Lista adresów nie zgadza się z potwierdzeniem. Sprawdź odbiorców.",
      );
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ sender, message, recipients, scheduledAt }))
      .digest("hex");
    const result = await db.rpc("enqueue_admin_mailing", {
      p_id: input.id,
      p_actor: admin,
      p_message: message,
      p_sender: sender,
      p_scheduled_at: scheduledAt,
      p_recipients: recipients,
      p_fingerprint: fingerprint,
    });
    if (result.error?.code === "22007")
      return fail("Wybierz termin w przyszłości.", 422);
    if (result.error) throw result.error;
    if (!result.data)
      return fail(
        "Zapisana wysyłka ma inne ustawienia. Sprawdź historię.",
        409,
      );
    return json(
      { id: input.id, count: recipients.length, scheduled_at: scheduledAt },
      202,
    );
  } catch {
    return fail(
      "Nie udało się potwierdzić operacji. Przed ponowieniem sprawdź historię wysyłek.",
      503,
    );
  }
}
