import "server-only";

import type { Provider } from "next-auth/providers/index";
import type { OAuthProviderId } from "@/shared/config/oauth-providers";
import { sberOAuthAdapter } from "./sber";
import type { OAuthProviderAdapter } from "./types";
import { yandexOAuthAdapter } from "./yandex";

/**
 * Единый реестр внешних OAuth-провайдеров.
 * Для подключения нового провайдера (например, VK ID) достаточно добавить его адаптер в массив ниже.
 */
export const OAUTH_PROVIDER_ADAPTERS: readonly OAuthProviderAdapter[] = [
  yandexOAuthAdapter,
  sberOAuthAdapter,
];

export function getEnabledOAuthProviderIds(): OAuthProviderId[] {
  return OAUTH_PROVIDER_ADAPTERS.filter((adapter) => adapter.isEnabled()).map(
    (adapter) => adapter.id,
  );
}

export function getEnabledNextAuthOAuthProviders(): Provider[] {
  return OAUTH_PROVIDER_ADAPTERS.filter((adapter) => adapter.isEnabled()).map(
    (adapter) => adapter.createNextAuthProvider(),
  );
}

export function findOAuthProviderAdapter(
  providerId: string,
): OAuthProviderAdapter | undefined {
  return OAUTH_PROVIDER_ADAPTERS.find((adapter) => adapter.id === providerId);
}
