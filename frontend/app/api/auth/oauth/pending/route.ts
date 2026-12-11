import { NextRequest, NextResponse } from "next/server";
import { isSafeReturnToPath } from "@/core/auth/session-recovery";
import {
  OAUTH_SIGNUP_PROOF_COOKIE,
  oauthSignupProofCookieOptions,
} from "../../signup/proof-cookie";

const PROOF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const FORWARDED_PARAMS = ["intent", "kind", "serviceId", "categoryId"] as const;

function resolvePublicBaseUrl(request: NextRequest): string {
  const configured = process.env.NEXTAUTH_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fallback to request origin below.
    }
  }
  return request.nextUrl.origin;
}

function readCallbackSearchParams(request: NextRequest): URLSearchParams | null {
  const rawCookie =
    request.cookies.get("__Secure-next-auth.callback-url")?.value ??
    request.cookies.get("next-auth.callback-url")?.value;
  if (!rawCookie) return null;

  try {
    const parsed = new URL(decodeURIComponent(rawCookie), "http://localhost");
    return parsed.searchParams;
  } catch {
    try {
      const parsed = new URL(rawCookie, "http://localhost");
      return parsed.searchParams;
    } catch {
      return null;
    }
  }
}

export function GET(request: NextRequest) {
  const baseOrigin = resolvePublicBaseUrl(request);
  const token = request.nextUrl.searchParams.get("token")?.trim() ?? "";

  if (!PROOF_TOKEN_PATTERN.test(token)) {
    const fallbackUrl = new URL("/signin/unavailable?error=OAuthCallback", baseOrigin);
    return NextResponse.redirect(fallbackUrl, 302);
  }

  const targetUrl = new URL("/signup", baseOrigin);
  targetUrl.searchParams.set("oauth", "1");

  const savedParams = readCallbackSearchParams(request);
  if (savedParams) {
    const returnTo = savedParams.get("returnTo");
    if (isSafeReturnToPath(returnTo)) {
      targetUrl.searchParams.set("returnTo", returnTo);
    }

    const account = savedParams.get("account");
    if (account === "customer" || account === "provider") {
      targetUrl.searchParams.set("account", account);
    }

    for (const key of FORWARDED_PARAMS) {
      const value = savedParams.get(key)?.trim();
      if (value) {
        targetUrl.searchParams.set(key, value);
      }
    }
  }

  const response = NextResponse.redirect(targetUrl, 302);
  response.headers.set("cache-control", "no-store");
  response.cookies.set(OAUTH_SIGNUP_PROOF_COOKIE, token, {
    ...oauthSignupProofCookieOptions,
    maxAge: 3600,
  });
  return response;
}
