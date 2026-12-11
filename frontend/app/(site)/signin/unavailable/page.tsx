"use client";

import { Suspense, useEffect, useState } from "react";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { useRouter, useSearchParams } from "next/navigation";
import { themedAuthBackground } from "@/app/(site)/auth-background";
import { authCardShellSx } from "@/app/(site)/auth-card-shell";
import { isSafeReturnToPath } from "@/core/auth/session-recovery";
import {
  clearLastOAuthAttempt,
  OAuthProviderIcon,
  readLastOAuthAttempt,
} from "@/features/oauth-sign-in";
import {
  isOAuthProviderId,
  OAUTH_PROVIDER_META,
  type OAuthProviderId,
} from "@/shared/config/oauth-providers";
import Link from "@/shared/ui/Link";
import { LogoFull } from "@/shared/ui/LogoFull";
import { RainGlassPaper } from "@/shared/ui/RainGlassPaper";

const PRESERVED_PARAMS = ["intent", "kind", "serviceId", "categoryId"] as const;

const unavailableShellSx = {
  ...authCardShellSx,
  backgroundImage: themedAuthBackground,
} as const;

function buildPreservedQuery(searchParams: Pick<URLSearchParams, "get">): string {
  const nextParams = new URLSearchParams();

  const returnTo = searchParams.get("returnTo");
  if (isSafeReturnToPath(returnTo)) {
    nextParams.set("returnTo", returnTo);
  }

  const account = searchParams.get("account");
  if (account === "customer" || account === "provider") {
    nextParams.set("account", account);
  }

  for (const key of PRESERVED_PARAMS) {
    const value = searchParams.get(key)?.trim();
    if (value) {
      nextParams.set(key, value);
    }
  }

  return nextParams.toString();
}

export default function SignInUnavailablePage() {
  return (
    <Suspense fallback={<SignInUnavailableFallback />}>
      <SignInUnavailableContent />
    </Suspense>
  );
}

function SignInUnavailableFallback() {
  return (
    <Box sx={unavailableShellSx}>
      <RainGlassPaper sx={{ width: "100%", maxWidth: 420, p: { xs: 2.5, sm: 3.5 } }}>
        <Stack spacing={2} sx={{ alignItems: "center" }}>
          <LogoFull size={56} layout="right" tone="auto" priority />
          <CircularProgress size={24} thickness={4.5} />
        </Stack>
      </RainGlassPaper>
    </Box>
  );
}

function SignInUnavailableContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [storedProvider, setStoredProvider] = useState<OAuthProviderId | null>(null);

  useEffect(() => {
    setStoredProvider(readLastOAuthAttempt()?.provider ?? null);
  }, []);

  const queryProvider = searchParams.get("provider");
  const providerId = isOAuthProviderId(queryProvider) ? queryProvider : storedProvider;
  const providerMeta = providerId ? OAUTH_PROVIDER_META[providerId] : null;
  const errorCode = searchParams.get("error")?.trim() ?? "";

  let description: string;
  if (errorCode === "AccessDenied") {
    description = providerMeta
      ? `Вход через ${providerMeta.shortName} был отменён или не завершён. Вы можете выбрать другой способ входа или войти по электронной почте.`
      : "Вход через внешний сервис был отменён или не завершён. Вы можете выбрать другой способ входа или войти по электронной почте.";
  } else {
    description = providerMeta
      ? `Сейчас нельзя войти с помощью ${providerMeta.shortName}. Пожалуйста, войдите по электронной почте или выберите другой доступный способ.`
      : "Сейчас нельзя войти с помощью данного способа входа. Пожалуйста, войдите по электронной почте или выберите другой доступный способ.";
  }

  const preservedQuery = buildPreservedQuery(searchParams);
  const signInHref = preservedQuery ? `/signin?${preservedQuery}` : "/signin";
  const signUpHref = preservedQuery ? `/signup?${preservedQuery}` : "/signup";

  return (
    <Box sx={unavailableShellSx}>
      <RainGlassPaper sx={{ width: "100%", maxWidth: 420, p: { xs: 2.5, sm: 3.5 } }}>
        <Stack spacing={2}>
          <Stack spacing={1.5} sx={{ alignItems: "center" }}>
            <LogoFull size={56} layout="right" tone="auto" priority />
            <Typography component="h1" variant="h5" sx={{ fontWeight: 700, textAlign: "center" }}>
              Сейчас нельзя войти этим способом
            </Typography>
            {providerMeta ? (
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  justifyContent: "center",
                  px: 1.5,
                  py: 0.5,
                  borderRadius: 2,
                  border: "1px solid",
                  borderColor: providerMeta.accentBorder,
                  bgcolor: "action.hover",
                }}
              >
                <OAuthProviderIcon provider={providerMeta.id} />
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {providerMeta.shortName}
                </Typography>
              </Stack>
            ) : null}
          </Stack>

          <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
            {description}
          </Typography>

          <Button
            type="button"
            variant="contained"
            size="medium"
            fullWidth
            sx={{ minHeight: 44 }}
            onClick={() => {
              clearLastOAuthAttempt();
              router.push(signInHref);
            }}
          >
            Выбрать другой способ входа
          </Button>

          <Typography
            variant="body2"
            sx={{
              opacity: 0.9,
              minHeight: 44,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
            }}
          >
            Нет аккаунта?{" "}
            <Link
              href={signUpHref}
              onClick={() => clearLastOAuthAttempt()}
              sx={{ color: "inherit", fontWeight: 600, ml: 0.5 }}
            >
              Регистрация
            </Link>
          </Typography>
        </Stack>
      </RainGlassPaper>
    </Box>
  );
}
