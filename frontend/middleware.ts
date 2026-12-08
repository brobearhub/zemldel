import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

function isMaintenanceModeEnabled() {
  return process.env.MAINTENANCE_MODE === "true";
}

function withRequestPath(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  requestHeaders.set("x-search", request.nextUrl.search);
  return requestHeaders;
}

export function middleware(request: NextRequest) {
  const requestHeaders = withRequestPath(request);

  if (!isMaintenanceModeEnabled()) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const { pathname } = request.nextUrl;

  // Payment notifications must still reach the verifier during maintenance.
  if (pathname === "/maintenance" || pathname === "/api/billing/tbank/notification") {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const url = request.nextUrl.clone();
  url.pathname = "/maintenance";
  return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    /*
     * Match all paths except Next internals and common static assets.
     * Why: maintenance page and its assets must still load when the flag is on.
     */
    "/((?!_next/static|_next/image|favicon.ico|favicon.svg|favicon-16x16.png|favicon-32x32.png|favicon-48x48.png|apple-touch-icon.png|android-chrome-192x192.png|android-chrome-512x512.png|maskable-icon-512x512.png|site.webmanifest|zemledel_logo_light.svg|zemledel_logo_dark.svg|zemledel-email-logo.png).*)",
  ],
};
