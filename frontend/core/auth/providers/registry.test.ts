/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findOAuthProviderAdapter,
  getEnabledOAuthProviderIds,
} from "./registry";

const FAKE_CERT_BASE64 = Buffer.from(
  "-----BEGIN CERTIFICATE-----\nFAKECERTDATA\n-----END CERTIFICATE-----\n",
  "utf8",
).toString("base64");

const FAKE_KEY_BASE64 = Buffer.from(
  "-----BEGIN PRIVATE KEY-----\nFAKEKEYDATA\n-----END PRIVATE KEY-----\n",
  "utf8",
).toString("base64");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OAuth provider registry", () => {
  it("включает yandex только при наличии YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET", () => {
    vi.stubEnv("YANDEX_CLIENT_ID", "");
    vi.stubEnv("YANDEX_CLIENT_SECRET", "");
    vi.stubEnv("SBER_CLIENT_ID", "");
    vi.stubEnv("SBER_CLIENT_SECRET", "");
    vi.stubEnv("SBER_CLIENT_CERT_BASE64", "");
    vi.stubEnv("SBER_CLIENT_KEY_BASE64", "");
    expect(getEnabledOAuthProviderIds()).toEqual([]);

    vi.stubEnv("YANDEX_CLIENT_ID", "ya-client-id");
    vi.stubEnv("YANDEX_CLIENT_SECRET", "ya-client-secret");
    expect(getEnabledOAuthProviderIds()).toEqual(["yandex"]);
  });

  it("включает sber только при наличии clientId, clientSecret и валидных mTLS-ключей", () => {
    vi.stubEnv("YANDEX_CLIENT_ID", "");
    vi.stubEnv("YANDEX_CLIENT_SECRET", "");
    vi.stubEnv("SBER_CLIENT_ID", "sber-client-id");
    vi.stubEnv("SBER_CLIENT_SECRET", "sber-client-secret");
    vi.stubEnv("SBER_CLIENT_CERT_BASE64", FAKE_CERT_BASE64);
    vi.stubEnv("SBER_CLIENT_KEY_BASE64", "");
    expect(getEnabledOAuthProviderIds()).toEqual([]);

    vi.stubEnv("SBER_CLIENT_KEY_BASE64", "bm90LWEtcGVt");
    expect(getEnabledOAuthProviderIds()).toEqual([]);

    vi.stubEnv("SBER_CLIENT_KEY_BASE64", FAKE_KEY_BASE64);
    expect(getEnabledOAuthProviderIds()).toEqual(["sber"]);
  });

  it("нормализует профиль Яндекс ID с приоритетом real_name и default_email", () => {
    const adapter = findOAuthProviderAdapter("yandex");
    expect(adapter).toBeDefined();

    const identity = adapter!.normalizeProfile({
      account: {
        provider: "yandex",
        type: "oauth",
        providerAccountId: "fallback-id",
      },
      profile: {
        id: "987654321",
        default_email: "  Ivan.Petrov@Yandex.ru ",
        first_name: "Иван",
        last_name: "Петров",
        real_name: "Иван Петров",
        display_name: "cool_login_99",
      },
    });

    expect(identity).toEqual({
      provider: "yandex",
      providerAccountId: "987654321",
      email: "ivan.petrov@yandex.ru",
      emailVerified: true,
      name: "Иван Петров",
      firstName: "Иван",
      lastName: "Петров",
    });
  });

  it("нормализует профиль Сбер ID и приводит КАПС в ФИО к нормальному регистру", () => {
    const adapter = findOAuthProviderAdapter("sber");
    expect(adapter).toBeDefined();

    const capsIdentity = adapter!.normalizeProfile({
      account: {
        provider: "sber",
        type: "oauth",
        providerAccountId: "fallback-sub",
      },
      profile: {
        sub: "sber-sub-1",
        email: "  Anna@Sber.ru ",
        given_name: "АННА",
        family_name: "ПЕТРОВА-СИДОРОВА",
      },
    });

    expect(capsIdentity).toEqual({
      provider: "sber",
      providerAccountId: "sber-sub-1",
      email: "anna@sber.ru",
      emailVerified: true,
      name: "Анна Петрова-Сидорова",
      firstName: "Анна",
      lastName: "Петрова-Сидорова",
    });

    const withoutEmail = adapter!.normalizeProfile({
      account: {
        provider: "sber",
        type: "oauth",
        providerAccountId: "sber-sub-2",
      },
      profile: {
        sub: "sber-sub-2",
        given_name: "Иван",
        family_name: "Смирнов",
      },
    });

    expect(withoutEmail).toEqual({
      provider: "sber",
      providerAccountId: "sber-sub-2",
      email: null,
      emailVerified: false,
      name: "Иван Смирнов",
      firstName: "Иван",
      lastName: "Смирнов",
    });

    const unverifiedEmail = adapter!.normalizeProfile({
      account: {
        provider: "sber",
        type: "oauth",
        providerAccountId: "sber-sub-3",
      },
      profile: {
        sub: "sber-sub-3",
        email: "unverified@example.com",
        email_verified: false,
      },
    });

    expect(unverifiedEmail).toEqual({
      provider: "sber",
      providerAccountId: "sber-sub-3",
      email: "unverified@example.com",
      emailVerified: false,
      name: null,
      firstName: null,
      lastName: null,
    });
  });
});
