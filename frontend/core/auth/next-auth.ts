import "server-only";

import type { NextAuthOptions } from "next-auth";
import { getServerSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import type { AuthMembership, AuthorizedUser, AuthPerson } from "@/core/auth/authorization";
import {
  findOAuthProviderAdapter,
  getEnabledNextAuthOAuthProviders,
} from "@/core/auth/providers/registry";
import { refreshAuthToken } from "@/core/auth/refresh-auth-context";
import {
  BackendApiError,
  fetchBackendJson,
  fetchBackendJsonAsService,
  fetchBackendJsonAsUser,
} from "@/shared/api/backend/server";

type UserAuthContext = AuthorizedUser;

type OAuthAuthenticateResponse =
  | { status: "authenticated"; user: UserAuthContext }
  | { status: "registration_required"; oauthToken: string };

const OAUTH_CONTEXT_FIELD = "__authContext";

async function getUserAuthContext(userId: string): Promise<UserAuthContext | null> {
  try {
    return await fetchBackendJsonAsUser<UserAuthContext>("/auth/context", userId);
  } catch (error) {
    if (error instanceof BackendApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

function assignAuthContext(token: Record<string, unknown>, user: UserAuthContext) {
  token.id = user.id;
  token.sub = user.id;
  token.name = user.name;
  token.person = user.person ?? null;
  token.email = user.email;
  token.image = user.image;
  token.phone = user.phone ?? null;
  token.systemRole = user.systemRole;
  token.accountKind = user.accountKind === "PROVIDER" ? "PROVIDER" : "CUSTOMER";
  token.activeProviderId = user.activeProviderId;
  token.customerCity = user.customerCity;
  token.memberships = user.memberships;
}

export function buildAuthOptions(): NextAuthOptions {
  return {
    session: {
      strategy: "jwt",
    },
    pages: {
      signIn: "/signin",
      error: "/signin/unavailable",
    },
    providers: [
      CredentialsProvider({
        id: "credentials",
        name: "credentials",
        credentials: {
          email: { label: "Email", type: "email" },
          password: { label: "Пароль", type: "password" },
        },
        async authorize(credentials) {
          const email =
            typeof credentials?.email === "string" ? credentials.email.trim().toLowerCase() : "";
          const password = typeof credentials?.password === "string" ? credentials.password : "";

          if (!email || !password) return null;

          try {
            return await fetchBackendJson<UserAuthContext>("/auth/login", {
              method: "POST",
              headers: {
                "content-type": "application/json",
              },
              body: JSON.stringify({ email, password }),
            });
          } catch (error) {
            if (error instanceof BackendApiError && error.status === 401) {
              return null;
            }
            throw error;
          }
        },
      }),
      CredentialsProvider({
        id: "auth-ticket",
        name: "auth-ticket",
        credentials: {
          ticket: { label: "Ticket", type: "text" },
        },
        async authorize(credentials) {
          const ticket = typeof credentials?.ticket === "string" ? credentials.ticket.trim() : "";
          if (!ticket) return null;

          try {
            return await fetchBackendJsonAsService<UserAuthContext>("/auth/oauth/consume-ticket", {
              method: "POST",
              headers: {
                "content-type": "application/json",
              },
              body: JSON.stringify({ ticket }),
            });
          } catch (error) {
            if (
              error instanceof BackendApiError &&
              (error.status === 401 || error.status === 403 || error.status === 422)
            ) {
              return null;
            }
            throw error;
          }
        },
      }),
      ...getEnabledNextAuthOAuthProviders(),
    ],
    callbacks: {
      async signIn({ user, account, profile }) {
        if (!account || account.type === "credentials") {
          return true;
        }

        const adapter = findOAuthProviderAdapter(account.provider);
        if (!adapter) {
          return false;
        }

        const identity = adapter.normalizeProfile({
          account,
          profile: profile as Record<string, unknown> | undefined,
        });
        if (!identity.providerAccountId) {
          return false;
        }

        const response = await fetchBackendJsonAsService<OAuthAuthenticateResponse>(
          "/auth/oauth/authenticate",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
            },
            body: JSON.stringify({
              provider: identity.provider,
              providerAccountId: identity.providerAccountId,
              ...(identity.email ? { email: identity.email } : {}),
              emailVerified: identity.emailVerified,
              ...(identity.name ? { name: identity.name } : {}),
              ...(identity.firstName ? { firstName: identity.firstName } : {}),
              ...(identity.lastName ? { lastName: identity.lastName } : {}),
            }),
          },
        );

        if (response.status === "authenticated") {
          user.id = response.user.id;
          (user as unknown as Record<string, unknown>)[OAUTH_CONTEXT_FIELD] = response.user;
          return true;
        }

        if (response.status === "registration_required" && response.oauthToken) {
          return `/api/auth/oauth/pending?token=${encodeURIComponent(response.oauthToken)}`;
        }

        return false;
      },
      async jwt({ token, user }) {
        if (user) {
          const rawUser = user as unknown as Record<string, unknown>;
          const authUser = (rawUser[OAUTH_CONTEXT_FIELD] ?? user) as UserAuthContext;
          assignAuthContext(token as Record<string, unknown>, authUser);
          return token;
        }

        return refreshAuthToken(
          token,
          (userId) => getUserAuthContext(userId),
          (current, authUser) => {
            assignAuthContext(current as Record<string, unknown>, authUser as UserAuthContext);
          },
        );
      },
      session({ session, token }) {
        if (session.user) {
          session.user.id = typeof token.id === "string" ? token.id : "";
          session.user.name = typeof token.name === "string" ? token.name : null;
          session.user.person =
            typeof token.person === "object" && token.person ? (token.person as AuthPerson) : null;
          session.user.email = typeof token.email === "string" ? token.email : null;
          session.user.image = typeof token.image === "string" ? token.image : null;
          session.user.phone = typeof token.phone === "string" ? token.phone : null;
          session.user.systemRole =
            token.systemRole === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : "CUSTOMER";
          session.user.accountKind =
            token.accountKind === "PROVIDER" ? "PROVIDER" : "CUSTOMER";
          session.user.activeProviderId =
            typeof token.activeProviderId === "string" ? token.activeProviderId : null;
          session.user.customerCity =
            typeof token.customerCity === "object" && token.customerCity
              ? (token.customerCity as UserAuthContext["customerCity"])
              : null;
          session.user.memberships = Array.isArray(token.memberships)
            ? (token.memberships as AuthMembership[])
            : [];
        }
        return session;
      },
    },
  };
}

export const authOptions: NextAuthOptions = buildAuthOptions();

export function getServerAuthSession() {
  return getServerSession(buildAuthOptions());
}
