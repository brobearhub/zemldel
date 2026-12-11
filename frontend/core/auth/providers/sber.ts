import "server-only";

import type { OAuthConfig } from "next-auth/providers/oauth";
import {
  checkAndWarnClientCertificateExpiry,
  decodePemFromEnv,
  generateSberRqUid,
  getSberHttpsAgent,
  requestSberJson,
} from "./sber-mtls";
import type { OAuthProviderAdapter } from "./types";

const DEFAULT_SBER_SCOPE = "openid name email";
const DEFAULT_SBER_AUTHORIZE_URL = "https://id.sber.ru/CSAFront/oidc/authorize.do";
const DEFAULT_SBER_TOKEN_URL = "https://oauth.sber.ru/ru/prod/tokens/v2/oidc";
const DEFAULT_SBER_USERINFO_URL = "https://oauth.sber.ru/ru/prod/sberbankid/v2.1/userinfo";
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

export type SberProfile = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  given_name?: string;
  family_name?: string;
  middle_name?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  phone_number?: string;
};

type SberTokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
};

type SberConfig = {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly certPem: string | null;
  readonly keyPem: string | null;
  readonly extraCaPem: string | null;
  readonly scope: string;
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly userinfoUrl: string;
};

function readSberConfig(): SberConfig {
  const certPem = decodePemFromEnv(process.env.SBER_CLIENT_CERT_BASE64);
  const keyPem = decodePemFromEnv(process.env.SBER_CLIENT_KEY_BASE64);
  const extraCaPem = decodePemFromEnv(process.env.SBER_CA_CERT_BASE64);

  return {
    clientId: process.env.SBER_CLIENT_ID?.trim() ?? "",
    clientSecret: process.env.SBER_CLIENT_SECRET?.trim() ?? "",
    certPem: certPem && certPem.includes("-----BEGIN CERTIFICATE-----") ? certPem : null,
    keyPem: keyPem && keyPem.includes("PRIVATE KEY-----") ? keyPem : null,
    extraCaPem: extraCaPem && extraCaPem.includes("-----BEGIN CERTIFICATE-----") ? extraCaPem : null,
    scope: process.env.SBER_SCOPE?.trim() || DEFAULT_SBER_SCOPE,
    authorizeUrl: process.env.SBER_AUTHORIZE_URL?.trim() || DEFAULT_SBER_AUTHORIZE_URL,
    tokenUrl: process.env.SBER_TOKEN_URL?.trim() || DEFAULT_SBER_TOKEN_URL,
    userinfoUrl: process.env.SBER_USERINFO_URL?.trim() || DEFAULT_SBER_USERINFO_URL,
  };
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeSberWord(word: string): string {
  if (word.length < 2 || word !== word.toUpperCase() || word === word.toLowerCase()) {
    return word;
  }

  return word
    .split("-")
    .map((segment) =>
      segment.length > 0
        ? `${segment[0].toLocaleUpperCase("ru-RU")}${segment.slice(1).toLocaleLowerCase("ru-RU")}`
        : segment,
    )
    .join("-");
}

function normalizeSberNameText(value: unknown): string | null {
  const trimmed = asNonEmptyString(value);
  if (!trimmed) return null;

  return trimmed
    .split(/\s+/)
    .map(normalizeSberWord)
    .join(" ");
}

function decodeIdTokenClaims(idToken: string): Record<string, unknown> {
  const segments = idToken.split(".");
  if (segments.length < 2 || !segments[1]) {
    throw new Error("Sber id_token has invalid JWT structure");
  }

  const parsed = JSON.parse(
    Buffer.from(segments[1], "base64url").toString("utf8"),
  ) as unknown;

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Sber id_token payload is not an object");
  }

  return parsed as Record<string, unknown>;
}

function assertValidIdTokenClaims(
  claims: Record<string, unknown>,
  expected: { readonly clientId: string; readonly nonce?: string },
): string {
  const sub = asNonEmptyString(claims.sub);
  if (!sub) {
    throw new Error("Sber id_token is missing sub claim");
  }

  if (expected.nonce && claims.nonce !== expected.nonce) {
    throw new Error("Sber id_token nonce mismatch");
  }

  const audMatches =
    typeof claims.aud === "string"
      ? claims.aud === expected.clientId
      : Array.isArray(claims.aud) && claims.aud.includes(expected.clientId);
  if (!audMatches) {
    throw new Error("Sber id_token aud mismatch");
  }

  if (typeof claims.exp === "number" && claims.exp * 1000 + CLOCK_SKEW_TOLERANCE_MS <= Date.now()) {
    throw new Error("Sber id_token has expired");
  }

  return sub;
}

function extractNamesAndEmail(profile: SberProfile) {
  const rawEmail = asNonEmptyString(profile.email);
  const email = rawEmail ? rawEmail.toLowerCase() : null;
  const firstName = normalizeSberNameText(profile.given_name ?? profile.first_name);
  const lastName = normalizeSberNameText(profile.family_name ?? profile.last_name);
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || null;
  const name = fullName ?? normalizeSberNameText(profile.name);

  return { email, firstName, lastName, name };
}

export const sberOAuthAdapter: OAuthProviderAdapter = {
  id: "sber",
  isEnabled() {
    const config = readSberConfig();
    return Boolean(config.clientId && config.clientSecret && config.certPem && config.keyPem);
  },
  createNextAuthProvider(): OAuthConfig<SberProfile> {
    const config = readSberConfig();
    const { clientId, clientSecret, certPem, keyPem, extraCaPem } = config;
    if (certPem) {
      checkAndWarnClientCertificateExpiry(certPem);
    }

    return {
      id: "sber",
      name: "Сбер ID",
      type: "oauth",
      clientId,
      clientSecret,
      checks: ["state", "nonce"],
      authorization: {
        url: config.authorizeUrl,
        params: {
          scope: config.scope,
          response_type: "code",
        },
      },
      token: {
        url: config.tokenUrl,
        async request({ provider, params, checks }) {
          const code = asNonEmptyString(params.code);
          if (!code) {
            throw new Error("Sber OAuth callback is missing authorization code");
          }
          if (typeof checks.state === "string" && params.state !== checks.state) {
            throw new Error("Sber OAuth state mismatch");
          }
          if (!certPem || !keyPem) {
            throw new Error("Sber mTLS client certificate or key is not configured");
          }

          const rquid = generateSberRqUid();
          const agent = getSberHttpsAgent({ certPem, keyPem, extraCaPem });
          const body = new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: provider.callbackUrl,
          }).toString();

          const tokens = await requestSberJson<SberTokenResponse>({
            url: config.tokenUrl,
            method: "POST",
            headers: {
              accept: "application/json",
              "content-type": "application/x-www-form-urlencoded",
              rquid,
            },
            body,
            agent,
            rquid,
            operation: "token",
            debugContext:
              process.env.NODE_ENV !== "production"
                ? { redirectUri: provider.callbackUrl }
                : undefined,
          });

          if (!asNonEmptyString(tokens.access_token)) {
            throw new Error(`Sber token response is missing access_token (rquid: ${rquid})`);
          }
          const idToken = asNonEmptyString(tokens.id_token);
          if (!idToken) {
            throw new Error(`Sber token response is missing id_token (rquid: ${rquid})`);
          }

          const claims = decodeIdTokenClaims(idToken);
          const expectedNonce =
            "nonce" in checks && typeof checks.nonce === "string" ? checks.nonce : undefined;
          assertValidIdTokenClaims(claims, {
            clientId,
            nonce: expectedNonce,
          });

          return { tokens };
        },
      },
      userinfo: {
        url: config.userinfoUrl,
        async request({ tokens }) {
          const accessToken = asNonEmptyString(tokens.access_token);
          if (!accessToken) {
            throw new Error("Sber userinfo request is missing access_token");
          }
          if (!certPem || !keyPem) {
            throw new Error("Sber mTLS client certificate or key is not configured");
          }

          const rquid = generateSberRqUid();
          const agent = getSberHttpsAgent({ certPem, keyPem, extraCaPem });
          const userinfo = await requestSberJson<SberProfile>({
            url: config.userinfoUrl,
            method: "GET",
            headers: {
              accept: "application/json",
              authorization: `Bearer ${accessToken}`,
              "x-introspect-rquid": rquid,
              rquid,
            },
            agent,
            rquid,
            operation: "userinfo",
          });

          const idToken = asNonEmptyString(tokens.id_token);
          const idTokenSub = idToken ? asNonEmptyString(decodeIdTokenClaims(idToken).sub) : null;
          const userinfoSub = asNonEmptyString(userinfo.sub);

          if (userinfoSub && idTokenSub && userinfoSub !== idTokenSub) {
            throw new Error(`Sber userinfo sub mismatch (rquid: ${rquid})`);
          }

          return {
            ...userinfo,
            sub: userinfoSub ?? idTokenSub ?? "",
          };
        },
      },
      profile(profile) {
        const { email, name } = extractNamesAndEmail(profile);
        return {
          id: asNonEmptyString(profile.sub) ?? "",
          name,
          email,
        };
      },
    };
  },
  normalizeProfile({ account, profile }) {
    const sber = (profile ?? {}) as SberProfile;
    const providerAccountId =
      asNonEmptyString(sber.sub) ?? asNonEmptyString(account.providerAccountId) ?? "";
    const { email, firstName, lastName, name } = extractNamesAndEmail(sber);

    return {
      provider: "sber",
      providerAccountId,
      email,
      emailVerified: Boolean(email) && sber.email_verified !== false,
      name,
      firstName,
      lastName,
    };
  },
};
