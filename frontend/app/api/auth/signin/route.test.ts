/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

vi.mock("@/shared/api/backend/server", () => ({
  BackendApiError: class extends Error {},
  fetchBackendJson: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/auth/signin", () => {
  it("перенаправляет ошибки OAuth на /signin/unavailable и сохраняет параметры из callback cookie", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://zemledel.ru");

    const request = new NextRequest(
      "http://0.0.0.0:3000/api/auth/signin?error=OAuthCallback",
      {
        headers: {
          cookie: `next-auth.callback-url=${encodeURIComponent("/signin?returnTo=%2Fprofile&account=provider&intent=service-request")}`,
        },
      },
    );

    const response = GET(request);
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBe(
      "https://zemledel.ru/signin/unavailable?error=OAuthCallback&returnTo=%2Fprofile&account=provider&intent=service-request",
    );
  });

  it("отбрасывает небезопасный returnTo для защиты от open-redirect", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://zemledel.ru");

    const request = new NextRequest(
      "http://localhost:4000/api/auth/signin?error=OAuthCallback&returnTo=https%3A%2F%2Fevil.example&callbackUrl=https%3A%2F%2Fevil.example%2Fsignin%3FreturnTo%3D%2F%2Fevil.example",
    );

    const response = GET(request);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://zemledel.ru/signin/unavailable?error=OAuthCallback",
    );
  });

  it("перенаправляет GET /api/auth/signin без error на /signin", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://zemledel.ru");

    const request = new NextRequest("http://0.0.0.0:3000/api/auth/signin");
    const response = GET(request);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://zemledel.ru/signin");
  });
});
