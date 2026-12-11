"use client";

import { useEffect, useState } from "react";
import { Box, Button, CircularProgress, Divider, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { signIn } from "next-auth/react";
import { reachMetrikaGoal } from "@/shared/lib/metrika";
import {
  OAUTH_PROVIDER_META,
  type OAuthProviderId,
} from "@/shared/config/oauth-providers";
import { useEnabledOAuthProviders } from "@/shared/config/oauth-providers-config";
import { buildOAuthCallbackUrl } from "./build-oauth-callback-url";
import { rememberLastOAuthAttempt } from "./last-oauth-attempt";
import { OAuthProviderIcon } from "./OAuthProviderIcon";

type Props = {
  readonly mode: "signin" | "signup";
  readonly disabled?: boolean;
  readonly searchParams: Pick<URLSearchParams, "get">;
};

export function OAuthButtons({ mode, disabled = false, searchParams }: Props) {
  const providers = useEnabledOAuthProviders();
  const [activeProvider, setActiveProvider] = useState<OAuthProviderId | null>(null);

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setActiveProvider(null);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  if (providers.length === 0) {
    return null;
  }

  const handleClick = async (providerId: OAuthProviderId) => {
    if (disabled || activeProvider) return;
    setActiveProvider(providerId);
    rememberLastOAuthAttempt({ provider: providerId, mode });
    reachMetrikaGoal("oauth_auth_started", { provider: providerId, mode });
    try {
      const callbackUrl = buildOAuthCallbackUrl(searchParams);
      await signIn(providerId, { callbackUrl });
    } catch {
      setActiveProvider(null);
    }
  };

  return (
    <Stack spacing={2}>
      <Divider
        sx={(theme) => ({
          "&::before, &::after": {
            borderColor: alpha(theme.palette.common.white, 0.24),
          },
        })}
      >
        <Typography variant="caption" sx={{ opacity: 0.85, px: 1 }}>
          или
        </Typography>
      </Divider>

      <Stack spacing={1.25}>
        {providers.map((providerId) => {
          const meta = OAUTH_PROVIDER_META[providerId];
          if (!meta) return null;
          const label = mode === "signup" ? meta.signUpLabel : meta.signInLabel;
          const isBusy = activeProvider === providerId;
          const isOtherBusy = activeProvider !== null && !isBusy;

          return (
            <Button
              key={providerId}
              type="button"
              variant="outlined"
              size="large"
              fullWidth
              aria-busy={isBusy || undefined}
              disabled={disabled || isOtherBusy}
              startIcon={<OAuthProviderIcon provider={providerId} />}
              endIcon={
                isBusy ? (
                  <CircularProgress
                    size={16}
                    thickness={5}
                    sx={{ color: "common.white" }}
                  />
                ) : undefined
              }
              onClick={() => void handleClick(providerId)}
              sx={(theme) => ({
                minHeight: 46,
                fontWeight: 700,
                textTransform: "none",
                color: theme.palette.common.white,
                borderWidth: 1,
                borderStyle: "solid",
                borderColor: isBusy
                  ? meta.accentBorder
                  : alpha(theme.palette.common.white, 0.34),
                background: isBusy
                  ? meta.activeBg
                  : alpha(theme.palette.common.black, 0.28),
                pointerEvents: isBusy ? "none" : "auto",
                transition:
                  "background 160ms ease, border-color 160ms ease, transform 120ms ease",
                "&:hover": {
                  borderColor: meta.accentBorder,
                  background: isBusy ? meta.activeBg : meta.hoverBg,
                },
                "&:active": {
                  borderColor: meta.accentBorder,
                  background: meta.activeBg,
                },
                "&.Mui-disabled": {
                  color: alpha(theme.palette.common.white, 0.45),
                  borderColor: alpha(theme.palette.common.white, 0.16),
                  background: alpha(theme.palette.common.black, 0.18),
                },
              })}
            >
              <Box component="span" sx={{ overflowWrap: "anywhere" }}>
                {label}
              </Box>
            </Button>
          );
        })}
      </Stack>
    </Stack>
  );
}
