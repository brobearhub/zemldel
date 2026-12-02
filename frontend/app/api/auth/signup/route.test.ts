/** @vitest-environment node */
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchBackend } from "@/shared/api/backend/server";
import { POST as complete } from "./route";
import { POST as verify } from "./verify/route";
import { GET as oauthPending } from "../oauth/pending/route";

vi.mock("@/shared/api/backend/server", () => ({ fetchBackend: vi.fn() }));

const email = "person@example.test";
const token = "one-time-registration-proof";
const fields = {
  email, password: "test-password", accountKind: "PROVIDER",
  acceptedLegal: { terms: "2026-11-21", privacy: "2026-11-21", consent: "2026-11-21" },
};

function post(body: unknown, cookie = "") {
  return new NextRequest("http://localhost/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.resetAllMocks());

it("keeps the proof for new registrations in an HttpOnly cookie and consumes it on completion", async () => {
  vi.mocked(fetchBackend).mockResolvedValueOnce(Response.json({
    status: "registration_required", email, accountKind: null, registrationToken: token,
  }));
  const checked = await verify(post({ email, code: "0123" }));
  expect(await checked.json()).toEqual({ status: "registration_required", email, accountKind: null });
  expect(checked.cookies.get("signup-proof")).toMatchObject({
    value: token, httpOnly: true, sameSite: "strict", path: "/api/auth/signup",
  });

  vi.mocked(fetchBackend).mockResolvedValueOnce(Response.json({ id: "created" }, { status: 201 }));
  const result = await complete(post(fields, `signup-proof=${token}`));
  expect(result.status).toBe(201);
  expect(JSON.parse(String(vi.mocked(fetchBackend).mock.calls[1][1]?.body))).toEqual({
    ...fields, registrationToken: token,
  });
  expect(result.cookies.get("signup-proof")?.maxAge).toBe(0);
});

it("requires a verified cookie and preserves the password step for an existing account", async () => {
  expect((await complete(post({ ...fields, registrationToken: token }))).status).toBe(403);
  expect(fetchBackend).not.toHaveBeenCalled();
  vi.mocked(fetchBackend).mockResolvedValueOnce(Response.json({ status: "password_required", email }));
  const checked = await verify(post({ email, code: "0123" }));
  expect(await checked.json()).toEqual({ status: "password_required", email });
  expect(checked.headers.has("set-cookie")).toBe(false);
});

it("stores oauth-signup-proof cookie on pending redirect and completes OAuth signup without password", async () => {
  vi.stubEnv("INTERNAL_API_SECRET", "test-secret");
  vi.stubEnv("NEXTAUTH_URL", "https://zemledel.ru");

  const oauthToken = "o".repeat(43);
  const pendingReq = new NextRequest(
    `http://0.0.0.0:3000/api/auth/oauth/pending?token=${oauthToken}`,
    {
      headers: {
        cookie: `next-auth.callback-url=${encodeURIComponent("/signin?returnTo=%2Fprofile&account=provider")}`,
      },
    },
  );
  const redirectRes = oauthPending(pendingReq);
  expect(redirectRes.status).toBe(302);
  expect(redirectRes.headers.get("location")).toBe(
    "https://zemledel.ru/signup?oauth=1&returnTo=%2Fprofile&account=provider",
  );
  expect(redirectRes.cookies.get("oauth-signup-proof")).toMatchObject({
    value: oauthToken,
    httpOnly: true,
    sameSite: "lax",
    path: "/api/auth/signup",
  });

  vi.mocked(fetchBackend).mockResolvedValueOnce(
    Response.json({ id: "created-oauth", loginTicket: "t".repeat(43) }, { status: 201 }),
  );

  const oauthCompleteRes = await complete(
    post(
      {
        authMethod: "oauth",
        email: "user@yandex.ru",
        accountKind: "PROVIDER",
        acceptedLegal: fields.acceptedLegal,
      },
      `oauth-signup-proof=${oauthToken}`,
    ),
  );

  expect(oauthCompleteRes.status).toBe(201);
  expect(vi.mocked(fetchBackend)).toHaveBeenCalledWith(
    "/auth/oauth/signup",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        oauthToken,
        email: "user@yandex.ru",
        accountKind: "PROVIDER",
        acceptedLegal: fields.acceptedLegal,
      }),
    }),
  );
  expect(oauthCompleteRes.cookies.get("oauth-signup-proof")?.maxAge).toBe(0);
  vi.unstubAllEnvs();
});
