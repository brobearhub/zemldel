import { NextRequest, NextResponse } from "next/server";
import { fetchBackend } from "@/shared/api/backend/server";
import { createInternalServiceToken } from "@/shared/api/backend/server/internal-auth";
import {
  OAUTH_SIGNUP_PROOF_COOKIE,
  oauthSignupProofCookieOptions,
} from "../proof-cookie";

export async function GET(request: NextRequest) {
  const oauthToken = request.cookies.get(OAUTH_SIGNUP_PROOF_COOKIE)?.value;
  if (!oauthToken) {
    return NextResponse.json(
      { error: "Сессия входа через внешний сервис истекла" },
      { status: 403 },
    );
  }

  try {
    const upstream = await fetchBackend("/auth/oauth/pending-session", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-service-auth": createInternalServiceToken("auth-oauth"),
      },
      body: JSON.stringify({ oauthToken }),
    });
    const payload = (await upstream.json().catch(() => null)) as unknown;

    if (!upstream.ok) {
      const message =
        typeof payload === "object" &&
        payload &&
        "message" in payload &&
        typeof payload.message === "string"
          ? payload.message
          : "Сессия входа через внешний сервис недействительна";
      const response = NextResponse.json({ error: message }, { status: upstream.status });
      if (upstream.status === 401 || upstream.status === 403 || upstream.status === 422) {
        response.cookies.set(OAUTH_SIGNUP_PROOF_COOKIE, "", {
          ...oauthSignupProofCookieOptions,
          maxAge: 0,
        });
      }
      return response;
    }

    return NextResponse.json(payload, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Не удалось загрузить данные регистрации. Попробуйте ещё раз." },
      { status: 502 },
    );
  }
}

export function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(OAUTH_SIGNUP_PROOF_COOKIE, "", {
    ...oauthSignupProofCookieOptions,
    maxAge: 0,
  });
  return response;
}
