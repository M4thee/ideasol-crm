import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GrantError } from "./auth";
import {
  grantOAuthCookie,
  hashOAuthState,
  readGrantOAuthState,
} from "./microsoft-oauth-state";
import { GrantOneDrive } from "./onedrive";
import { saveGrantMicrosoftConnection } from "./microsoft-connection";

import { GRANT_MICROSOFT_ACCOUNT } from "./microsoft-account";
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export async function grantMicrosoftCallback(request: NextRequest) {
  let message =
      "Nie udało się połączyć OneDrive. Wróć do CRM i rozpocznij połączenie ponownie.",
    returnPath = "/clients",
    status = 400;
  try {
    const url = new URL(request.url);
    const state = readGrantOAuthState(
      request.cookies.get(grantOAuthCookie)?.value,
      url.searchParams.get("state"),
    );
    returnPath = state.returnPath;
    // Atomically consume the attempt before exchanging the authorization code.
    const attempt = await supabaseAdmin
      .from("grant_microsoft_oauth_states")
      .delete()
      .eq("state_hash", hashOAuthState(state.state))
      .eq("actor_id", state.actorId)
      .gt("expires_at", new Date().toISOString())
      .select("actor_id")
      .maybeSingle();
    if (attempt.error || !attempt.data)
      throw new Error("Expired OAuth attempt");
    const [profile, permission] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("role,is_active")
        .eq("id", state.actorId)
        .maybeSingle(),
      supabaseAdmin
        .from("user_permissions")
        .select("grants")
        .eq("user_id", state.actorId)
        .maybeSingle(),
    ]);
    if (
      profile.error ||
      permission.error ||
      !profile.data ||
      profile.data.is_active === false ||
      !["owner", "admin"].includes(profile.data.role) ||
      permission.data?.grants !== true
    )
      throw new Error("No longer authorized");
    const code = url.searchParams.get("code");
    if (!code || url.searchParams.has("error"))
      throw new Error("OAuth cancelled");
    const response = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(process.env.MICROSOFT_TENANT_ID || "")}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
        body: new URLSearchParams({
          client_id: process.env.MICROSOFT_CLIENT_ID || "",
          client_secret: process.env.MICROSOFT_CLIENT_SECRET || "",
          grant_type: "authorization_code",
          code,
          redirect_uri: process.env.MICROSOFT_REDIRECT_URI || "",
          code_verifier: state.verifier,
          scope:
            "offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Files.ReadWrite.All",
        }),
      },
    );
    const token = await response.json();
    if (
      !response.ok ||
      typeof token.refresh_token !== "string" ||
      typeof token.access_token !== "string"
    )
      throw new Error("OAuth exchange failed");
    const me = await fetch(
      "https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName",
      {
        headers: { Authorization: `Bearer ${token.access_token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    const account = await me.json();
    if (!me.ok || typeof account.id !== "string")
      throw new Error("Microsoft account unavailable");
    const label = String(
      account.userPrincipalName || account.displayName || "Microsoft 365",
    ).slice(0, 254);
    if (
      String(account.userPrincipalName || "").toLowerCase() !==
      GRANT_MICROSOFT_ACCOUNT
    )
      throw new GrantError(
        `Połącz konto ${GRANT_MICROSOFT_ACCOUNT}. Dotychczasowe połączenie nie zostało zmienione.`,
        400,
      );
    // Verify folder access before replacing a working connection. No files or messages are created here.
    await GrantOneDrive.connect(token.refresh_token);
    await saveGrantMicrosoftConnection(
      token.refresh_token,
      label,
      state.actorId,
    );
    status = 200;
    message = `Połączono OneDrive: ${label}. Wróć na kartę klienta → Dotacje i kliknij „Sprawdź OneDrive”, aby zweryfikować tworzenie folderu z hasłem.`;
  } catch (e) {
    if (e instanceof GrantError) message = e.message;
  }
  const result = new NextResponse(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Połączenie OneDrive</title><body><main><h1>Połączenie OneDrive</h1><p>${escape(message)}</p><p><a href="${escape(returnPath)}">Wróć do CRM</a></p></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
  result.cookies.set(grantOAuthCookie, "", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return result;
}
