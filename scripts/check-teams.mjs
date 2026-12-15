// Read-only check. No chats are created, no notifications sent and no tokens printed.
// Run with node --experimental-transform-types scripts/check-teams.mjs.
import { registerHooks } from "node:module";

registerHooks({
  resolve(id, ctx, next) {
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

const report = (stage, result) =>
  console.log("[teams-check]", stage, JSON.stringify(result));
let stage = "setup";
try {
  const { supabaseAdmin: db } = await import("../lib/supabase/admin.ts");
  const { readGrantMicrosoftConnection } = await import(
    "../lib/grants/microsoft-connection.ts"
  );
  const { GRANT_MICROSOFT_ACCOUNT: sender } = await import(
    "../lib/grants/microsoft-account.ts"
  );
  const { refreshMicrosoftDelegatedAccessToken } = await import(
    "../lib/microsoftGraph.ts"
  );
  const recipient = "mateusz.rapczewski@ideasol.pl";
  stage = "comments";
  const query = await db
    .from("installation_scheduling_trials")
    .select("invitations")
    .order("created_at", { ascending: false })
    .limit(50);
  const counts = { sent: 0, failed: 0, pending: 0 };
  for (const t of query.data ?? [])
    for (const c of t.invitations)
      for (const m of c.messages ?? [])
        if (Object.hasOwn(counts, m.notice)) counts[m.notice]++;
  report(stage, query.error ? { available: false } : counts);
  stage = "connection";
  const c = await readGrantMicrosoftConnection();
  report(stage, {
    connected: c?.accountLabel?.toLowerCase() === sender,
    matchesSetting:
      process.env.MICROSOFT_TEAMS_SENDER_EMAIL?.trim().toLowerCase() === sender,
  });
  if (c?.accountLabel?.toLowerCase() !== sender) throw new Error();
  stage = "refresh";
  const token = await refreshMicrosoftDelegatedAccessToken(c.refreshToken);
  const scopes = (token.scope ?? "").split(" ").map((s) => s.split("/").pop());
  report(stage, {
    renewable: !!token.refresh_token,
    canChat: scopes.includes("Chat.ReadWrite"),
    canSend: scopes.includes("ChatMessage.Send"),
  });
  const read = async (path) => {
    const r = await fetch("https://graph.microsoft.com/v1.0/" + path, {
      headers: { Authorization: "Bearer " + token.access_token },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) {
      report(stage, { http: r.status });
      throw new Error();
    }
    return r.json();
  };
  stage = "sender";
  const me = await read("me?$select=id,userPrincipalName");
  if (!me.id || me.userPrincipalName?.toLowerCase() !== sender)
    throw new Error();
  stage = "recipient";
  const user = await read(
    "users/" +
      encodeURIComponent(recipient) +
      "?$select=id,userPrincipalName,mail",
  );
  if (
    !user.id ||
    me.id === user.id ||
    ![user.mail, user.userPrincipalName].some(
      (x) => x?.toLowerCase() === recipient,
    )
  )
    throw new Error();
  report(stage, { verified: true });
  stage = "teams";
  const chats = await read("me/chats?$top=1&$select=chatType");
  report(stage, { available: Array.isArray(chats.value) });
} catch (error) {
  report(stage, {
    ok: false,
    code: String(error?.message).match(/AADSTS\d+/)?.[0] ?? "unavailable",
  });
  process.exitCode = 1;
}
