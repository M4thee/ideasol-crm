import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Exercise the real Graph request and one-on-one chat builders without a network.
const sender = "crm@ideasol.pl",
  recipient = "mateusz.rapczewski@ideasol.pl";
Object.assign(process.env, {
  MICROSOFT_CLIENT_ID: "mock",
  MICROSOFT_CLIENT_SECRET: "mock",
  MICROSOFT_TENANT_ID: "mock",
  MICROSOFT_REDIRECT_URI: "https://example.invalid",
  MICROSOFT_TEAMS_SENDER_EMAIL: sender,
  MICROSOFT_DELEGATED_REFRESH_TOKEN: "expired",
  VERCEL_ENV: "production",
});
const mock = {
  "server-only": "",
  nodemailer: "export default {}",
  "@/lib/smsapi":
    "export const resolveSmsDelivery = null, sendSmsApiMessage = null",
  "./grants/microsoft-connection": `
    export const readGrantMicrosoftConnection=async()=>({...globalThis.connection});
    export const rotateGrantMicrosoftConnection=async(old,value)=>{
      if (old===globalThis.connection.encrypted)
        globalThis.connection={...globalThis.connection,encrypted:"sealed:"+value,refreshToken:value};
    };`,
};
registerHooks({
  resolve(id, ctx, next) {
    if (Object.hasOwn(mock, id))
      return {
        url: "data:text/javascript," + encodeURIComponent(mock[id]),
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
const {
  sendTeamsDirectMetaLeadNotification: lead,
  sendTeamsDirectNoteMentionNotification: mention,
} = await import("../lib/microsoftTeams.ts");
const { notifyMateusz } = await import("../lib/scheduling/notifications.ts");
const { getTeamsConnection } = await import("../lib/teamsConnection.ts");

function setup(t, options = {}) {
  globalThis.connection = {
    accountLabel: sender,
    refreshToken: "current",
    encrypted: "sealed:current",
  };
  const calls = { refresh: [], chats: [], posts: [] };
  t.mock.method(globalThis, "fetch", async (raw, init = {}) => {
    const url = new URL(raw);
    if (url.hostname === "login.microsoftonline.com") {
      const rt = init.body.get("refresh_token");
      calls.refresh.push(rt);
      if (rt === "expired")
        return Response.json(
          { error_description: "AADSTS700082" },
          { status: 400 },
        );
      if (options.reconnect)
        globalThis.connection = {
          accountLabel: sender,
          refreshToken: "reconnected",
          encrypted: "sealed:reconnected",
        };
      return Response.json({
        access_token: "access",
        refresh_token: rt + "+",
        scope:
          options.scope ??
          "Chat.ReadWrite ChatMessage.Send User.Read User.ReadBasic.All",
      });
    }
    assert.equal(url.hostname, "graph.microsoft.com");
    assert.equal(init.headers.Authorization, "Bearer access");
    if (url.pathname === "/v1.0/me")
      return Response.json({
        id: "technical",
        userPrincipalName: options.sender ?? sender,
      });
    if (decodeURIComponent(url.pathname) === "/v1.0/users/" + recipient)
      return Response.json({ id: "recipient" });
    assert.equal(init.method, "POST");
    if (url.pathname === "/v1.0/chats") {
      calls.chats.push(JSON.parse(init.body));
      return Response.json({ id: "private" });
    }
    assert.equal(url.pathname, "/v1.0/chats/private/messages");
    calls.posts.push(JSON.parse(init.body).body.content);
    return Response.json({ id: "receipt" });
  });
  return calls;
}

test("Komentarze ekip, leady i wzmianki korzystają z jednego nadawcy Teams i odnawiają połączenie", async (t) => {
  const calls = setup(t);
  await Promise.all([
    notifyMateusz("Pytanie <ekipy>", "/sales/example/montaz/mock"),
    lead({ userEmail: recipient, message: "Nowy lead" }),
  ]);
  await mention({
    userEmail: recipient,
    mentionedByName: "A",
    clientName: "B",
    noteUrl: "https://example.invalid",
  });
  assert.deepEqual(calls.refresh, ["current", "current+"]);
  assert.equal(globalThis.connection.refreshToken, "current++");
  assert.equal(calls.chats.length, 3);
  for (const chat of calls.chats) {
    assert.equal(chat.chatType, "oneOnOne");
    assert.deepEqual(
      chat.members.map((m) => m["user@odata.bind"]),
      ["technical", "recipient"].map(
        (id) => "https://graph.microsoft.com/v1.0/users('" + id + "')",
      ),
    );
  }
  assert.equal(calls.posts.length, 3);
  assert.ok(
    calls.posts.some(
      (m) =>
        m.includes("&lt;ekipy&gt;") &&
        m.includes("https://crm.ideasol.pl/sales/example/montaz/mock"),
    ),
  );
});
test("Błędny nadawca nie otwiera czatu ani nie zastępuje połączenia", async (t) => {
  const calls = setup(t, { sender: recipient });
  await assert.rejects(notifyMateusz("test"), /nadawcy/);
  assert.equal(calls.chats.length, 0);
  assert.equal(globalThis.connection.refreshToken, "current");
});
test("Brak zgody na czat blokuje wysyłkę przed otwarciem rozmowy", async (t) => {
  const calls = setup(t, { scope: "Files.ReadWrite.All User.Read" });
  await assert.rejects(notifyMateusz("test"), /Brak dostępu/);
  assert.equal(calls.posts.length, 0);
  assert.equal(globalThis.connection.refreshToken, "current");
});
test("Równoczesne ponowne połączenie ma pierwszeństwo przed odświeżeniem", async (t) => {
  const calls = setup(t, { reconnect: true });
  await getTeamsConnection();
  assert.equal(globalThis.connection.refreshToken, "reconnected");
  assert.equal(calls.posts.length, 0);
});
test("Diagnostyka sprawdza konto bez zmiany połączenia ani wysyłki", async (t) => {
  const calls = setup(t);
  assert.equal(
    (await getTeamsConnection({ persist: false })).senderId,
    "technical",
  );
  assert.equal(globalThis.connection.refreshToken, "current");
  assert.equal(calls.chats.length, 0);
  assert.equal(calls.posts.length, 0);
});
