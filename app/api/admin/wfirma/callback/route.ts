import { NextRequest, NextResponse } from "next/server";
import {
  type Attempt,
  cookieName,
  cookieOptions,
  seal,
  unseal,
} from "@/lib/accounting/wfirma-connection";
import { crmOrigin } from "@/lib/accounting/wfirma-settings";

export const runtime = "nodejs";

// Remove the code from the URL before loading the application. The authenticated
// POST must still confirm the initiating administrator and claim the revision.
function redirect(result: "session" | "cancelled" | "finish", value = "") {
  const response = NextResponse.redirect(
    crmOrigin + "/admin/wfirma?oauth=" + result,
    303,
  );
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.cookies.set(cookieName, value, {
    ...cookieOptions,
    maxAge: value ? 180 : 0,
  });
  return response;
}
export async function GET(request: NextRequest) {
  try {
    const url = new URL(request.url);
    const attempt = unseal<Attempt>(
      request.cookies.get(cookieName)?.value || "",
      "oauth/start",
    );
    if (
      url.origin !== crmOrigin ||
      attempt.expires <= Date.now() ||
      url.searchParams.get("state") !== attempt.state
    )
      return redirect("session");
    if (url.searchParams.has("error")) return redirect("cancelled");
    const code = url.searchParams.get("code");
    if (
      !code ||
      code.length > 1024 ||
      url.searchParams.getAll("code").length !== 1
    )
      return redirect("session");
    return redirect("finish", seal({ ...attempt, code }, "oauth/finish"));
  } catch {
    return redirect("session");
  }
}
