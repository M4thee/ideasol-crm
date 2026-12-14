import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { installerHost, installerPortal } from "./lib/scheduling/portal";

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const isInstallerHost =
    request.nextUrl.hostname === installerHost ||
    request.headers.get("host")?.toLowerCase().split(":")[0] === installerHost;
  if (isInstallerHost) {
    if (path === "/") return NextResponse.redirect(installerPortal);
    if (!["/montaz", "/api/montaz", "/logo.png", "/favicon.ico"].includes(path)) {
      return new NextResponse(
        "Nie znaleziono strony. Otwórz indywidualny link do zapytania o montaż.",
        {
          status: 404,
          headers: {
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex, nofollow",
            "Content-Type": "text/plain; charset=utf-8",
          },
        },
      );
    }
  }
  const documentHost =
    request.nextUrl.hostname === "dokumenty.ideasol.pl" ||
    request.headers.get("host")?.toLowerCase().split(":")[0] ===
      "dokumenty.ideasol.pl";
  const publicDocuments =
    path === "/dokumenty" || path.startsWith("/dokumenty/");
  const publicDocumentApi = path.startsWith("/api/grant-portal/");
  if (documentHost && path === "/")
    return NextResponse.redirect("https://dokumenty.ideasol.pl/dokumenty");
  if (
    documentHost &&
    !publicDocuments &&
    !publicDocumentApi &&
    !path.startsWith("/_next/") &&
    !["/favicon.ico", "/logo.png", "/brand/ideasol-portal.png", "/manifest.webmanifest", "/sw.js"].includes(
      path,
    )
  ) {
    return new NextResponse(
      "Nie znaleziono strony. Otwórz indywidualny link z e-maila od IdeaSol.",
      {
        status: 404,
        headers: {
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
          "Content-Type": "text/plain; charset=utf-8",
        },
      },
    );
  }
  if (publicDocuments || publicDocumentApi || (documentHost && path === "/brand/ideasol-portal.png")) {
    const response = NextResponse.next();
    const storageOrigin = new URL(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "https://invalid.example",
    ).origin;
    response.headers.set(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'" +
          (process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self'",
        `connect-src 'self' ${storageOrigin}`,
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
      ].join("; "),
    );
    response.headers.set("Cache-Control", "no-store, private");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return response;
  }
  const maintenanceModeValue = process.env.MAINTENANCE_MODE?.trim()
    .replace(/^['\"]|['\"]$/g, "")
    .toLowerCase();
  const maintenanceMode =
    maintenanceModeValue === "true" ||
    maintenanceModeValue === "1" ||
    maintenanceModeValue === "yes" ||
    maintenanceModeValue === "on";

  const { pathname } = request.nextUrl;

  if (
    maintenanceMode &&
    !isInstallerHost &&
    pathname !== "/maintenance" &&
    !pathname.startsWith("/kalkulator-magazynu-energii") &&
    !pathname.startsWith("/_next") &&
    !pathname.startsWith("/favicon") &&
    !pathname.startsWith("/logo.png")
  ) {
    return NextResponse.redirect(new URL("/maintenance", request.url));
  }

  if (pathname.startsWith("/sign") || pathname === "/montaz") {
    const response = NextResponse.next();
    if (pathname === "/montaz")
      response.headers.set("Cache-Control", "private, no-store");
    const scriptPolicy =
      process.env.NODE_ENV === "production"
        ? "script-src 'self' 'unsafe-inline'"
        : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    response.headers.set(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        scriptPolicy,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-src 'self' blob:",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
      ].join("; "),
    );
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
