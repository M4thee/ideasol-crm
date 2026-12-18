import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  christmas,
  renderMail,
  parseAddresses,
  emailAddress,
} from "../lib/mailing/message.ts";

const sent = [];
const jobs = new Map();
const pending = [];
let active = true;
Object.assign(process.env, {
  VERCEL_ENV: "production",
  SMTP_USER: "sender@example.invalid",
  SMTP_PASS: "mock",
  SMTP_HOST: "smtp.example.invalid",
  CRON_SECRET: "local-mock",
});
globalThis.mailingTest = {
  storage: {
    getBucket: async () => ({ data: { public: true } }),
    from(bucket) {
      assert.equal(bucket, "mailing-artwork");
      return {
        async upload(key, data, options) {
          assert.match(key, /^[a-f0-9-]+\.jpg$/);
          assert.equal(options.upsert, false);
          assert.equal(options.contentType, "image/jpeg");
          assert.equal(data.readUInt16BE(0), 0xffd8);
          return { error: null };
        },
        getPublicUrl(key) {
          return { data: { publicUrl: "https://example.invalid/" + key } };
        },
      };
    },
  },
  sendMail: async (m) => {
    sent.push(m);
    return { accepted: [m.to.address], rejected: [] };
  },
  auth: { getUser: async (token) => ({ data: { user: { id: token } } }) },
  from(table) {
    return {
      select() {
        return this;
      },
      eq(k, v) {
        if (k === "id") this.id = v;
        return this;
      },
      async maybeSingle() {
        assert.equal(table, "profiles");
        return { data: active ? { id: this.id, role: this.id } : null };
      },
      update(values) {
        this.values = values;
        return this;
      },
      async single() {
        assert.equal(table, "admin_mailing_recipients");
        return { data: this.values };
      },
    };
  },
  async rpc(name, p) {
    if (name === "claim_admin_mailing") return { data: pending.splice(0, 1) };
    assert.equal(name, "enqueue_admin_mailing");
    if (jobs.has(p.p_id))
      return { data: jobs.get(p.p_id).p_fingerprint === p.p_fingerprint };
    jobs.set(p.p_id, p);
    return { data: true };
  },
};
const mocks = {
  "server-only": "",
  "@/lib/supabase/admin": "export const supabaseAdmin=globalThis.mailingTest",
  nodemailer: "export default {createTransport:()=>globalThis.mailingTest}",
};
registerHooks({
  resolve(id, ctx, next) {
    if (Object.hasOwn(mocks, id))
      return {
        url: "data:text/javascript," + encodeURIComponent(mocks[id]),
        shortCircuit: true,
      };
    if (id.startsWith("@/"))
      return next(
        new URL("../" + id.slice(2) + ".ts", import.meta.url).href,
        ctx,
      );
    if (
      id.startsWith(".") &&
      ctx.parentURL?.endsWith(".ts") &&
      !id.endsWith(".ts")
    )
      return next(id + ".ts", ctx);
    return next(id, ctx);
  },
});
const admin = await import("../app/api/admin/mailing/route.ts");
test("Własna grafika wymaga konta admina i poprawnego formatu pliku", async () => {
  function form(token, bytes) {
    const data = new FormData();
    data.append("image", new Blob([bytes], { type: "image/png" }), "plik.png");
    return new Request("https://example.invalid/api/admin/mailing", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: data,
    });
  }
  const png = readFileSync(
    new URL("../public/mailing/ideasol-swieta-2026.png", import.meta.url),
  );
  assert.equal((await admin.POST(form("seller", png))).status, 403);
  assert.equal((await admin.POST(form("admin", "<html>"))).status, 400);
  const response = await admin.POST(form("admin", png));
  assert.equal(response.status, 201);
  assert.match(
    (await response.json()).image,
    /^https:\/\/example\.invalid\/[a-f0-9-]+\.jpg$/,
  );
});
const cron = await import("../app/api/cron/mailing/route.ts");
const req = (token, payload) =>
  new Request("https://example.invalid/api/admin/mailing", {
    method: payload ? "POST" : "GET",
    headers: {
      authorization: token ? "Bearer " + token : "",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
const draft = {
  action: "send",
  id: randomUUID(),
  sender: "sender@example.invalid",
  confirmed: true,
  recipients: [
    "One@example.invalid",
    "one@example.invalid",
    "two@example.invalid",
  ],
  count: 2,
  message: christmas,
};

test("Grafika HTTPS, szerokość mobilna, treść tekstowa i bezpieczne znaki HTML", () => {
  const m = renderMail(christmas);
  assert.ok(m.html.includes('src="' + christmas.image + '"'));
  assert.match(m.html, /width:100%;max-width:640px;height:auto/);
  assert.doesNotMatch(m.html, /data:image|cid:|<script/i);
  assert.ok(m.text.includes(christmas.alt));
  const escaped = renderMail({
    ...christmas,
    subject: "</title><script>",
    body: "<img onerror=ask()>",
    alt: '"><script>',
  });
  assert.doesNotMatch(escaped.html, /<script>|<img onerror/);
  assert.equal(escaped.html.split("<img ").length, 2);
});
test("Adresy z CRM i listy ręcznej są pojedyncze i jednoznaczne", () => {
  assert.deepEqual(
    parseAddresses(
      "A@example.invalid; a@example.invalid,\n b@example.invalid  zły",
    ),
    { valid: ["a@example.invalid", "b@example.invalid"], invalid: ["zły"] },
  );
  for (const v of [
    "a@b.c,a@x.co",
    "a@b.pl\r\nBcc:spam@example.org",
    "a@b..pl",
    "a@b",
    "A <a@b.pl>",
    null,
  ])
    assert.equal(emailAddress(v), "");
});
test("Brak dostępu bez aktywnego konta administratora i niezależna autoryzacja kolejki", async () => {
  for (const token of ["", "seller", "owner"]) {
    assert.equal((await admin.GET(req(token))).status, 403);
    assert.equal((await admin.POST(req(token, draft))).status, 403);
  }
  active = false;
  assert.equal((await admin.POST(req("admin", draft))).status, 403);
  active = true;
  assert.equal((await cron.GET(req("admin"))).status, 401);
  assert.equal(jobs.size, 0);
});
test("Wymagane potwierdzenie, poprawny temat, własna grafika i liczba odbiorców", async () => {
  for (const patch of [
    { confirmed: false },
    { count: 3 },
    { sender: "x@example.org" },
    { message: { ...christmas, subject: "OK\nBcc: injected" } },
    { message: { ...christmas, image: "https://evil.invalid/x.png" } },
    { recipients: ["a@example.org", ""] },
  ]) {
    assert.ok(
      (await admin.POST(req("admin", { ...draft, ...patch }))).status >= 400,
    );
  }
  assert.equal(jobs.size, 0);
});
test("Zlecenie jest powtarzalne, jedna wiadomość na adres, bez załączników ani UDW", async () => {
  for (let i = 0; i < 2; i++)
    assert.equal((await admin.POST(req("admin", draft))).status, 202);
  assert.equal(
    (
      await admin.POST(
        req("admin", { ...draft, message: { ...christmas, body: "inna" } }),
      )
    ).status,
    409,
  );
  assert.equal(jobs.size, 1);
  assert.equal(sent.length, 0);
  const job = jobs.get(draft.id);
  assert.deepEqual(job.p_recipients, [
    "one@example.invalid",
    "two@example.invalid",
  ]);
  for (const email of job.p_recipients)
    pending.push({ mailing_id: draft.id, email, message: job.p_message });
  const result = await cron.GET(req("local-mock"));
  assert.equal((await result.json()).processed, 2);
  assert.deepEqual(
    sent.map((m) => m.to.address),
    job.p_recipients,
  );
  for (const m of sent) {
    for (const key of ["bcc", "cc", "attachments"])
      assert.equal(m[key], undefined);
    assert.equal(m.html, renderMail(christmas).html);
    assert.ok(!m.html.includes("@example.invalid"));
  }
});
