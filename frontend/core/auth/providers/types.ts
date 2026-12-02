import "server-only";

import type { Account } from "next-auth";
import type { Provider } from "next-auth/providers/index";
import type { OAuthProviderId } from "@/shared/config/oauth-providers";

export type NormalizedOAuthIdentity = {
  readonly provider: OAuthProviderId;
  readonly providerAccountId: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
};

export type OAuthProviderAdapter = {
  readonly id: OAuthProviderId;
  isEnabled: () => boolean;
  createNextAuthProvider: () => Provider;
  normalizeProfile: (input: {
    account: Account;
    profile?: Record<string, unknown>;
  }) => NormalizedOAuthIdentity;
};
