"use client";

import { Box, Typography } from "@mui/material";
import Link from "@/shared/ui/Link";
import { useTariffsEnabled } from "@/shared/config/tariffs-config";

const LINKS = [
  { href: "/terms", label: "Соглашение" },
  { href: "/privacy", label: "Политика" },
  { href: "/consent", label: "Согласие" },
  { href: "/offer", label: "Оферта" },
] as const;

/** Why: полный подвал на входе раздувает страницу; здесь только копирайт и юридические ссылки. */
export function AuthFooter() {
  const year = new Date().getFullYear();
  const tariffsEnabled = useTariffsEnabled();
  const visibleLinks = tariffsEnabled
    ? LINKS
    : LINKS.filter((link) => link.href !== "/offer");

  return (
    <Box
      component="footer"
      sx={{
        bgcolor: (theme) =>
          theme.palette.mode === "light"
            ? theme.palette.background.default
            : theme.palette.background.paper,
        color: "text.primary",
        px: 2,
        py: 1.5,
      }}
    >
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          columnGap: 2,
          rowGap: 0.5,
          maxWidth: 960,
          mx: "auto",
        }}
      >
        <Typography variant="body2">© {year} Земледел</Typography>
        {visibleLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            sx={{
              color: "text.primary",
              fontWeight: 600,
              minHeight: 44,
              display: "inline-flex",
              alignItems: "center",
              textDecoration: "none",
            }}
          >
            {link.label}
          </Link>
        ))}
      </Box>
    </Box>
  );
}
