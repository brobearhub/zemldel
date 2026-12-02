import "server-only";

import YandexProvider, { type YandexProfile } from "next-auth/providers/yandex";
import type { OAuthProviderAdapter } from "./types";

function readEnvPair() {
  const clientId = process.env.YANDEX_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.YANDEX_CLIENT_SECRET?.trim() ?? "";
  return { clientId, clientSecret };
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export const yandexOAuthAdapter: OAuthProviderAdapter = {
  id: "yandex",
  isEnabled() {
    const { clientId, clientSecret } = readEnvPair();
    return Boolean(clientId && clientSecret);
  },
  createNextAuthProvider() {
    const { clientId, clientSecret } = readEnvPair();
    return YandexProvider({
      clientId,
      clientSecret,
      // Запрашиваем только email и ФИО, чтобы не требовать в приложении лишних скоупов (login:avatar).
      authorization: "https://oauth.yandex.ru/authorize?scope=login:email+login:info",
    });
  },
  normalizeProfile({ account, profile }) {
    const ya = (profile ?? {}) as Partial<YandexProfile>;
    const providerAccountId =
      asNonEmptyString(ya.id) ?? asNonEmptyString(account.providerAccountId) ?? "";

    const primaryEmail =
      asNonEmptyString(ya.default_email) ??
      (Array.isArray(ya.emails) ? asNonEmptyString(ya.emails[0]) : null);
    const email = primaryEmail ? primaryEmail.toLowerCase() : null;

    const firstName = asNonEmptyString(ya.first_name);
    const lastName = asNonEmptyString(ya.last_name);
    const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || null;
    const name =
      asNonEmptyString(ya.real_name) ??
      fullName ??
      asNonEmptyString(ya.display_name);

    return {
      provider: "yandex",
      providerAccountId,
      email,
      // Яндекс ID выдаёт default_email только для подтверждённого почтового ящика пользователя.
      emailVerified: Boolean(email),
      name,
      firstName,
      lastName,
    };
  },
};
