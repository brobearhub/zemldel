export const OAUTH_PROVIDER_IDS = ["yandex", "sber", "vk"] as const;

export type OAuthProviderId = (typeof OAUTH_PROVIDER_IDS)[number];

export type OAuthProviderUiMeta = {
  readonly id: OAuthProviderId;
  readonly shortName: string;
  readonly signInLabel: string;
  readonly signUpLabel: string;
  readonly accentBorder: string;
  readonly hoverBg: string;
  readonly activeBg: string;
};

export const OAUTH_PROVIDER_META: Record<OAuthProviderId, OAuthProviderUiMeta> = {
  yandex: {
    id: "yandex",
    shortName: "Яндекс ID",
    signInLabel: "Войти с Яндекс ID",
    signUpLabel: "Продолжить с Яндекс ID",
    accentBorder: "#FC3F1D",
    hoverBg:
      "linear-gradient(90deg, rgba(252, 63, 29, 0.20) 0%, rgba(252, 63, 29, 0.12) 100%), rgba(20, 22, 28, 0.68)",
    activeBg:
      "linear-gradient(90deg, rgba(252, 63, 29, 0.36) 0%, rgba(196, 40, 16, 0.28) 100%), rgba(24, 18, 20, 0.88)",
  },
  sber: {
    id: "sber",
    shortName: "Сбер ID",
    signInLabel: "Войти по Сбер ID",
    signUpLabel: "Продолжить со Сбер ID",
    accentBorder: "#21A038",
    hoverBg:
      "linear-gradient(90deg, rgba(33, 160, 56, 0.22) 0%, rgba(33, 160, 56, 0.12) 100%), rgba(20, 24, 22, 0.68)",
    activeBg:
      "linear-gradient(90deg, rgba(33, 160, 56, 0.38) 0%, rgba(20, 122, 39, 0.28) 100%), rgba(18, 24, 20, 0.88)",
  },
  vk: {
    id: "vk",
    shortName: "VK ID",
    signInLabel: "Войти с VK ID",
    signUpLabel: "Продолжить с VK ID",
    accentBorder: "#0077FF",
    hoverBg:
      "linear-gradient(90deg, rgba(0, 119, 255, 0.20) 0%, rgba(0, 119, 255, 0.12) 100%), rgba(20, 22, 28, 0.68)",
    activeBg:
      "linear-gradient(90deg, rgba(0, 119, 255, 0.36) 0%, rgba(0, 88, 204, 0.28) 100%), rgba(18, 22, 30, 0.88)",
  },
};

export function isOAuthProviderId(value: unknown): value is OAuthProviderId {
  return typeof value === "string" && (OAUTH_PROVIDER_IDS as readonly string[]).includes(value);
}
