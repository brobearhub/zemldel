import { Box } from "@mui/material";
import type { OAuthProviderId } from "@/shared/config/oauth-providers";

export function OAuthProviderIcon({ provider }: { readonly provider: OAuthProviderId }) {
  if (provider === "yandex") {
    return (
      <Box
        component="svg"
        aria-hidden
        viewBox="0 0 24 24"
        sx={{ width: 22, height: 22, flexShrink: 0, display: "block" }}
      >
        <circle cx="12" cy="12" r="11" fill="#FC3F1D" />
        <path
          fill="#FFFFFF"
          d="M13.52 7.2h-1.26c-1.56 0-2.42.84-2.42 2.08 0 1.38.62 2.05 1.88 2.94l1.02.72-2.96 4.46H7.64l2.66-3.98c-1.52-1.08-2.36-2.1-2.36-3.96 0-2.26 1.58-3.82 4.3-3.82h3.32v11.76h-2.04V7.2Z"
        />
      </Box>
    );
  }

  if (provider === "sber") {
    return (
      <Box
        component="svg"
        aria-hidden
        viewBox="0 0 24 24"
        sx={{ width: 22, height: 22, flexShrink: 0, display: "block" }}
      >
        <circle cx="12" cy="12" r="11" fill="#21A038" />
        <path
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.9"
          strokeLinecap="round"
          d="M17.7 10.15A6 6 0 1 1 15 6.8"
        />
        <path
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M8.9 11.3 12 13.8l5.6-6"
        />
      </Box>
    );
  }

  return (
    <Box
      component="svg"
      aria-hidden
      viewBox="0 0 24 24"
      sx={{ width: 22, height: 22, flexShrink: 0, display: "block" }}
    >
      <rect x="1" y="1" width="22" height="22" rx="6" fill="#0077FF" />
      <path
        fill="#FFFFFF"
        d="M12.78 16.5c-4.82 0-7.58-3.31-7.7-8.82h2.42c.08 4.04 1.86 5.76 3.27 6.11V7.68h2.28v3.49c1.4-.15 2.86-1.75 3.35-3.49h2.28c-.38 2.16-1.97 3.76-3.1 4.42 1.13.53 2.94 1.92 3.63 4.4h-2.51c-.54-1.69-1.88-3-3.64-3.18v3.18h-.28Z"
      />
    </Box>
  );
}
