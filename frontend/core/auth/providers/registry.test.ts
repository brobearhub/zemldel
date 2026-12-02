/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findOAuthProviderAdapter,
  getEnabledOAuthProviderIds,
} from "./registry";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OAuth provider registry", () => {
  it("включает yandex только при наличии YANDEX_CLIENT_ID и YANDEX_CLIENT_SECRET", () => {
    vi.stubEnv("YANDEX_CLIENT_ID", "");
    vi.stubEnv("YANDEX_CLIENT_SECRET", "");
    expect(getEnabledOAuthProviderIds()).toEqual([]);

    vi.stubEnv("YANDEX_CLIENT_ID", "ya-client-id");
    vi.stubEnv("YANDEX_CLIENT_SECRET", "ya-client-secret");
    expect(getEnabledOAuthProviderIds()).toEqual(["yandex"]);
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
});
