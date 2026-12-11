/** @vitest-environment node */
import { X509Certificate } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OAuthConfig } from "next-auth/providers/oauth";
import {
  RUSSIAN_TRUSTED_ROOT_CA_PEM,
  RUSSIAN_TRUSTED_SUB_CA_PEM,
} from "./russian-trusted-ca";
import {
  buildSberTrustedCaList,
  decodePemFromEnv,
  extractSafeOAuthError,
  inspectClientCertificateExpiry,
} from "./sber-mtls";
import { sberOAuthAdapter, type SberProfile } from "./sber";

const mocks = vi.hoisted(() => ({
  getSberHttpsAgent: vi.fn(),
  requestSberJson: vi.fn(),
}));

vi.mock("./sber-mtls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sber-mtls")>();
  return {
    ...actual,
    getSberHttpsAgent: mocks.getSberHttpsAgent,
    requestSberJson: mocks.requestSberJson,
  };
});

const TEST_CERT_PEM = "-----BEGIN CERTIFICATE-----\nTESTCERT\n-----END CERTIFICATE-----\n";
const TEST_KEY_PEM = "-----BEGIN PRIVATE KEY-----\nTESTKEY\n-----END PRIVATE KEY-----\n";
const TEST_CLIENT_ID = "8051dc42-29d0-40a5-b159-111111111111";
const TEST_CLIENT_SECRET = "sber-secret";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

function getConfiguredProvider(): OAuthConfig<SberProfile> {
  return sberOAuthAdapter.createNextAuthProvider() as OAuthConfig<SberProfile>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSberHttpsAgent.mockReturnValue({ mockedAgent: true });
  vi.stubEnv("SBER_CLIENT_ID", TEST_CLIENT_ID);
  vi.stubEnv("SBER_CLIENT_SECRET", TEST_CLIENT_SECRET);
  vi.stubEnv("SBER_CLIENT_CERT_BASE64", Buffer.from(TEST_CERT_PEM, "utf8").toString("base64"));
  vi.stubEnv("SBER_CLIENT_KEY_BASE64", Buffer.from(TEST_KEY_PEM, "utf8").toString("base64"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sber-mtls helpers", () => {
  it("декодирует base64 PEM, raw PEM и отклоняет не-PEM строки", () => {
    const base64Cert = Buffer.from(TEST_CERT_PEM, "utf8").toString("base64");
    expect(decodePemFromEnv(base64Cert)).toBe(TEST_CERT_PEM.trim());
    expect(decodePemFromEnv(TEST_CERT_PEM.replace(/\n/g, "\\n"))).toBe(TEST_CERT_PEM);
    expect(decodePemFromEnv("not-a-pem")).toBeNull();
    expect(decodePemFromEnv("")).toBeNull();
  });

  it("извлекает httpCode, httpMessage и moreInformation без токенов и секретов", () => {
    const formatted = extractSafeOAuthError(
      JSON.stringify({
        httpCode: "400",
        httpMessage: "Bad Request",
        moreInformation: "invalid_client",
        access_token: "must-not-leak",
        client_secret: "must-not-leak",
      }),
    );

    expect(formatted).toBe("httpCode=400 httpMessage=Bad Request moreInformation=invalid_client");
    expect(formatted).not.toContain("must-not-leak");
  });

  it("встраивает валидную цепочку НУЦ Минцифры (Root CA + Sub CA) даже без SBER_CA_CERT_BASE64", () => {
    const rootCert = new X509Certificate(RUSSIAN_TRUSTED_ROOT_CA_PEM);
    const subCert = new X509Certificate(RUSSIAN_TRUSTED_SUB_CA_PEM);

    expect(rootCert.subject).toContain("Russian Trusted Root CA");
    expect(subCert.subject).toContain("Russian Trusted Sub CA");
    expect(rootCert.verify(rootCert.publicKey)).toBe(true);
    expect(subCert.verify(rootCert.publicKey)).toBe(true);

    const trustedCas = buildSberTrustedCaList(null);
    expect(trustedCas).toContain(RUSSIAN_TRUSTED_ROOT_CA_PEM);
    expect(trustedCas).toContain(RUSSIAN_TRUSTED_SUB_CA_PEM);
  });

  it("определяет статус срока действия X.509-сертификата (valid / expiring_soon / expired) и игнорирует синтетический PEM", () => {
    const subCert = new X509Certificate(RUSSIAN_TRUSTED_SUB_CA_PEM);
    const expiresAtMs = Date.parse(subCert.validTo);
    const dayMs = 86_400_000;

    expect(inspectClientCertificateExpiry(RUSSIAN_TRUSTED_SUB_CA_PEM, expiresAtMs - 60 * dayMs)).toEqual({
      status: "valid",
      validTo: new Date(expiresAtMs).toISOString(),
      daysRemaining: 60,
    });
    expect(inspectClientCertificateExpiry(RUSSIAN_TRUSTED_SUB_CA_PEM, expiresAtMs - 15 * dayMs)).toEqual({
      status: "expiring_soon",
      validTo: new Date(expiresAtMs).toISOString(),
      daysRemaining: 15,
    });
    expect(inspectClientCertificateExpiry(RUSSIAN_TRUSTED_SUB_CA_PEM, expiresAtMs + 2 * dayMs)).toEqual({
      status: "expired",
      validTo: new Date(expiresAtMs).toISOString(),
      daysRemaining: -2,
    });
    expect(inspectClientCertificateExpiry(TEST_CERT_PEM)).toBeNull();
  });
});

describe("sberOAuthAdapter token and userinfo requests", () => {
  it("отправляет RqUID, параметры code exchange и проверяет state, nonce, aud и exp", async () => {
    const futureExp = Math.floor(Date.now() / 1000) + 300;
    const idToken = makeJwt({
      sub: "sber-user-123",
      nonce: "nonce-abc",
      aud: TEST_CLIENT_ID,
      exp: futureExp,
    });
    mocks.requestSberJson.mockResolvedValueOnce({
      access_token: "access-token-1",
      id_token: idToken,
      token_type: "Bearer",
    });

    const provider = getConfiguredProvider();
    const tokenEndpoint = provider.token as {
      request: (ctx: Record<string, unknown>) => Promise<{ tokens: Record<string, unknown> }>;
    };

    const result = await tokenEndpoint.request({
      provider: { callbackUrl: "https://zemledel.ru/api/auth/callback/sber" },
      params: { code: "auth-code-1", state: "state-xyz" },
      checks: { state: "state-xyz", nonce: "nonce-abc" },
    });

    expect(result.tokens.access_token).toBe("access-token-1");
    expect(mocks.requestSberJson).toHaveBeenCalledTimes(1);

    const callArg = mocks.requestSberJson.mock.calls[0][0] as {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string;
      rquid: string;
      operation: string;
    };
    expect(callArg.url).toBe("https://oauth.sber.ru/ru/prod/tokens/v2/oidc");
    expect(callArg.method).toBe("POST");
    expect(callArg.operation).toBe("token");
    expect(callArg.rquid).toMatch(/^[0-9a-f]{32}$/);
    expect(callArg.headers.rquid).toBe(callArg.rquid);
    expect(callArg.headers["content-type"]).toBe("application/x-www-form-urlencoded");

    const form = new URLSearchParams(callArg.body);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("auth-code-1");
    expect(form.get("client_id")).toBe(TEST_CLIENT_ID);
    expect(form.get("client_secret")).toBe(TEST_CLIENT_SECRET);
    expect(form.get("redirect_uri")).toBe("https://zemledel.ru/api/auth/callback/sber");
  });

  it("отклоняет ответ при несовпадении state, nonce, aud или истёкшем exp", async () => {
    const provider = getConfiguredProvider();
    const tokenEndpoint = provider.token as {
      request: (ctx: Record<string, unknown>) => Promise<unknown>;
    };
    const futureExp = Math.floor(Date.now() / 1000) + 300;

    await expect(
      tokenEndpoint.request({
        provider: { callbackUrl: "https://zemledel.ru/api/auth/callback/sber" },
        params: { code: "auth-code-1", state: "wrong-state" },
        checks: { state: "expected-state", nonce: "nonce-1" },
      }),
    ).rejects.toThrow("state mismatch");

    mocks.requestSberJson.mockResolvedValueOnce({
      access_token: "access-token-1",
      id_token: makeJwt({
        sub: "user-1",
        nonce: "wrong-nonce",
        aud: TEST_CLIENT_ID,
        exp: futureExp,
      }),
    });
    await expect(
      tokenEndpoint.request({
        provider: { callbackUrl: "https://zemledel.ru/api/auth/callback/sber" },
        params: { code: "auth-code-1", state: "state-1" },
        checks: { state: "state-1", nonce: "expected-nonce" },
      }),
    ).rejects.toThrow("nonce mismatch");

    mocks.requestSberJson.mockResolvedValueOnce({
      access_token: "access-token-1",
      id_token: makeJwt({
        sub: "user-1",
        nonce: "nonce-1",
        aud: "another-client-id",
        exp: futureExp,
      }),
    });
    await expect(
      tokenEndpoint.request({
        provider: { callbackUrl: "https://zemledel.ru/api/auth/callback/sber" },
        params: { code: "auth-code-1", state: "state-1" },
        checks: { state: "state-1", nonce: "nonce-1" },
      }),
    ).rejects.toThrow("aud mismatch");

    mocks.requestSberJson.mockResolvedValueOnce({
      access_token: "access-token-1",
      id_token: makeJwt({
        sub: "user-1",
        nonce: "nonce-1",
        aud: TEST_CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) - 120,
      }),
    });
    await expect(
      tokenEndpoint.request({
        provider: { callbackUrl: "https://zemledel.ru/api/auth/callback/sber" },
        params: { code: "auth-code-1", state: "state-1" },
        checks: { state: "state-1", nonce: "nonce-1" },
      }),
    ).rejects.toThrow("expired");
  });

  it("запрашивает userinfo с Bearer и x-introspect-rquid и сверяет sub с id_token", async () => {
    const provider = getConfiguredProvider();
    const userinfoEndpoint = provider.userinfo as {
      request: (ctx: Record<string, unknown>) => Promise<SberProfile>;
    };
    const idToken = makeJwt({
      sub: "sber-sub-77",
      aud: TEST_CLIENT_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
    });

    mocks.requestSberJson.mockResolvedValueOnce({
      sub: "sber-sub-77",
      email: "user@sber.ru",
      given_name: "Иван",
      family_name: "Иванов",
    });

    const profile = await userinfoEndpoint.request({
      tokens: { access_token: "access-77", id_token: idToken },
    });

    expect(profile.sub).toBe("sber-sub-77");
    const callArg = mocks.requestSberJson.mock.calls[0][0] as {
      url: string;
      method: string;
      headers: Record<string, string>;
      rquid: string;
      operation: string;
    };
    expect(callArg.url).toBe("https://oauth.sber.ru/ru/prod/sberbankid/v2.1/userinfo");
    expect(callArg.method).toBe("GET");
    expect(callArg.operation).toBe("userinfo");
    expect(callArg.rquid).toMatch(/^[0-9a-f]{32}$/);
    expect(callArg.headers.authorization).toBe("Bearer access-77");
    expect(callArg.headers["x-introspect-rquid"]).toBe(callArg.rquid);

    mocks.requestSberJson.mockResolvedValueOnce({
      sub: "different-sub",
      email: "attacker@example.com",
    });
    await expect(
      userinfoEndpoint.request({
        tokens: { access_token: "access-77", id_token: idToken },
      }),
    ).rejects.toThrow("sub mismatch");
  });
});
