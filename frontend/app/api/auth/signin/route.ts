import { NextRequest, NextResponse } from "next/server";
import { isSafeReturnToPath } from "@/core/auth/session-recovery";
import { BackendApiError, fetchBackendJson } from "@/shared/api/backend/server";

type FieldErrors = Partial<Record<"email" | "password", string>>;

const FORWARDED_FUNNEL_PARAMS = ["intent", "kind", "serviceId", "categoryId"] as const;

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

function parseCallbackSearchParams(raw: string | undefined): URLSearchParams | null {
  if (!raw) return null;

  try {
    return new URL(decodeURIComponent(raw), "http://localhost").searchParams;
  } catch {
    try {
      return new URL(raw, "http://localhost").searchParams;
    } catch {
      return null;
    }
  }
}

function appendPreservedFunnelParams(
  target: URLSearchParams,
  sources: readonly URLSearchParams[],
): void {
  for (const source of sources) {
    const returnTo = source.get("returnTo");
    if (isSafeReturnToPath(returnTo)) {
      target.set("returnTo", returnTo);
      break;
    }
  }

  for (const source of sources) {
    const account = source.get("account");
    if (account === "customer" || account === "provider") {
      target.set("account", account);
      break;
    }
  }

  for (const key of FORWARDED_FUNNEL_PARAMS) {
    for (const source of sources) {
      const value = source.get(key)?.trim();
      if (value) {
        target.set(key, value);
        break;
      }
    }
  }
}

export function GET(request: NextRequest) {
  const baseOrigin = resolvePublicBaseUrl(request);
  const directParams = request.nextUrl.searchParams;
  const callbackParamSources = [
    parseCallbackSearchParams(directParams.get("callbackUrl") ?? undefined),
    parseCallbackSearchParams(
      request.cookies.get("__Secure-next-auth.callback-url")?.value ??
        request.cookies.get("next-auth.callback-url")?.value,
    ),
  ].filter((source): source is URLSearchParams => source !== null);

  const sources = [directParams, ...callbackParamSources];
  const error = directParams.get("error")?.trim();

  const targetUrl = new URL(error ? "/signin/unavailable" : "/signin", baseOrigin);
  if (error) {
    targetUrl.searchParams.set("error", error);
  }
  appendPreservedFunnelParams(targetUrl.searchParams, sources);

  const response = NextResponse.redirect(targetUrl, 302);
  response.headers.set("cache-control", "no-store");
  return response;
}

function isValidEmail(value: string): boolean {
  // Why: серверная валидация должна быть предсказуемой и не слишком строгой.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: unknown; password?: unknown };

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const fieldErrors: FieldErrors = {};
    if (!email) fieldErrors.email = "Введите email";
    else if (!isValidEmail(email)) fieldErrors.email = "Введите корректный email";
    if (!password) fieldErrors.password = "Введите пароль";

    if (Object.keys(fieldErrors).length > 0) {
      return NextResponse.json({ fieldErrors }, { status: 400 });
    }

    // Проверяем креды на бэкенде тем же эндпоинтом, что использует CredentialsProvider.
    const user = await fetchBackendJson<{
      accountKind?: unknown;
      memberships?: unknown;
    }>("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });

    return NextResponse.json(
      {
        ok: true,
        accountKind: user.accountKind === "PROVIDER" ? "PROVIDER" : "CUSTOMER",
        hasProviderMembership: Array.isArray(user.memberships) && user.memberships.length > 0,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof BackendApiError && error.status === 401) {
      return NextResponse.json(
        { fieldErrors: { password: "Неверный email или пароль" } satisfies FieldErrors },
        { status: 401 },
      );
    }

    console.error("Error validating sign in:", error);
    return NextResponse.json({ error: "Failed to sign in" }, { status: 500 });
  }
}

