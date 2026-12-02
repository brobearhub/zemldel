"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OAuthProviderId } from "./oauth-providers";

const OAuthProvidersConfigContext = createContext<readonly OAuthProviderId[]>([]);

export function OAuthProvidersConfigProvider({
  providers,
  children,
}: {
  readonly providers: readonly OAuthProviderId[];
  readonly children: ReactNode;
}) {
  return (
    <OAuthProvidersConfigContext.Provider value={providers}>
      {children}
    </OAuthProvidersConfigContext.Provider>
  );
}

export function useEnabledOAuthProviders(): readonly OAuthProviderId[] {
  return useContext(OAuthProvidersConfigContext);
}
