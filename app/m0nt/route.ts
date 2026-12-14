import { NextResponse } from "next/server";
import { installerPortal } from "@/lib/scheduling/portal";

// ideasol.pl forwards four-character paths here. Keep the invitation in the browser fragment.
export function GET() {
  const destination =
    process.env.INSTALLER_PORTAL_READY === "true"
      ? installerPortal
      : "https://crm.ideasol.pl/montaz";
  return NextResponse.redirect(destination, {
    status: 302,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
