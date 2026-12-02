import { NextResponse } from "next/server";
import {
  grantActor,
  grantErrorResponse,
  GrantError,
  grantJson,
} from "@/lib/grants/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  createGrantOAuthState,
  grantOAuthCookie,
  hashOAuthState,
} from "@/lib/grants/microsoft-oauth-state";
import { readGrantMicrosoftConnection } from "@/lib/grants/microsoft-connection";
import { GRANT_MICROSOFT_ACCOUNT } from "@/lib/grants/microsoft-account";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const actor = await grantActor(request);
    if (!actor.canCheckConnection)
      throw new GrantError("Brak uprawnień do połączenia OneDrive.", 403);
    const connection = await readGrantMicrosoftConnection();
    return Response.json(
      { accountLabel: connection?.accountLabel || null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await grantActor(request);
    if (!actor.canCheckConnection)
      throw new GrantError("Brak uprawnień do połączenia OneDrive.", 403);
    const redirect = new URL(process.env.MICROSOFT_REDIRECT_URI || "");
    if (
      redirect.protocol !== "https:" ||
      redirect.pathname !== "/api/microsoft/oauth/callback" ||
      new URL(request.url).origin !== redirect.origin ||
      request.headers.get("origin") !== redirect.origin
    )
      throw new GrantError("Połącz OneDrive na głównej stronie CRM.", 400);
    const body = await grantJson(request);
    const state = createGrantOAuthState(actor.id, body.returnPath);
    await supabaseAdmin
      .from("grant_microsoft_oauth_states")
      .delete()
      .lt("expires_at", new Date().toISOString());
    const { error } = await supabaseAdmin
      .from("grant_microsoft_oauth_states")
      .insert({
        state_hash: hashOAuthState(state.state),
        actor_id: actor.id,
        expires_at: new Date(state.expiresAt).toISOString(),
      });
    if (error)
      throw new GrantError("Nie udało się rozpocząć połączenia OneDrive.", 503);
    const url = new URL(
      `https://login.microsoftonline.com/${encodeURIComponent(process.env.MICROSOFT_TENANT_ID || "")}/oauth2/v2.0/authorize`,
    );
    url.search = new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID || "",
      response_type: "code",
      redirect_uri: redirect.href,
      response_mode: "query",
      scope:
        "offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Files.ReadWrite.All",
      prompt: "select_account",
      login_hint: GRANT_MICROSOFT_ACCOUNT,
      state: state.state,
      code_challenge: state.challenge,
      code_challenge_method: "S256",
    }).toString();
    const response = NextResponse.json(
      { url: url.href },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(grantOAuthCookie, state.cookie, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    return response;
  } catch (e) {
    return grantErrorResponse(e);
  }
}
