import type { ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Box } from "@mui/material";
import { getServerAuthSession } from "@/core/auth";
import { getActiveMembership, resolveAccountKind } from "@/core/auth/authorization";
import { getEnabledOAuthProviderIds } from "@/core/auth/providers/registry";
import { providerWithoutProfileRedirect } from "@/core/auth/provider-onboarding-gate";
import { OAuthProvidersConfigProvider } from "@/shared/config/oauth-providers-config";
import { TariffsConfigProvider } from "@/shared/config/tariffs-config";
import { getTariffsEnabled } from "@/shared/config/tariffs.server";
import { SiteChrome } from "./SiteChrome";

interface Props {
  readonly children: ReactNode;
}

export default async function SiteLayout({ children }: Props) {
  const [session, tariffsEnabled] = await Promise.all([
    getServerAuthSession(),
    getTariffsEnabled(),
  ]);
  const user = session?.user;
  const pathname = (await headers()).get("x-pathname") ?? "";
  const onboardingPath = providerWithoutProfileRedirect({
    accountKind: user ? resolveAccountKind(user) : null,
    systemRole: user?.systemRole,
    hasMembership: Boolean(user && getActiveMembership(user)),
    pathname,
  });
  if (onboardingPath) redirect(onboardingPath);

  const enabledOAuthProviders = getEnabledOAuthProviderIds();

  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
      <OAuthProvidersConfigProvider providers={enabledOAuthProviders}>
        <TariffsConfigProvider enabled={tariffsEnabled}>
          <SiteChrome>{children}</SiteChrome>
        </TariffsConfigProvider>
      </OAuthProvidersConfigProvider>
    </Box>
  );
}
