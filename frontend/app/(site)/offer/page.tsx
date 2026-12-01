import { publicPageMetadata } from "@/shared/lib/seo";

export const metadata = publicPageMetadata(
  "Оферта на платные услуги — Земледел",
  "Условия оказания платных услуг платформы Земледел: порядок подключения, оплаты и использования.",
  "/offer",
);

import { notFound } from "next/navigation";
import { Alert, Container, Paper, Stack, Typography } from "@mui/material";
import { sitePageContainerSx } from "@/shared/config/site-layout";
import { getTariffsEnabled } from "@/shared/config/tariffs.server";
import { loadLegalDoc } from "@/shared/lib/server";
import { Markdown } from "@/shared/ui/Markdown";

export const dynamic = "force-dynamic";

export default async function PublicOfferPage() {
  if (!(await getTariffsEnabled())) notFound();

  let error: string | null = null;
  let markdown: string | null = null;
  let version: string | null = null;
  let title = "Оферта на оказание платных услуг";

  try {
    const doc = await loadLegalDoc("offer");
    markdown = doc.markdown;
    version = doc.version;
    title = doc.title;
  } catch (e) {
    error = e instanceof Error ? e.message : "Не удалось загрузить оферту";
  }

  return (
    <Container maxWidth="md" sx={sitePageContainerSx}>
      <Paper variant="outlined" sx={{ p: { xs: 3, md: 4 } }}>
        <Stack spacing={2}>
          <Stack spacing={0.5}>
            <Typography
              variant="h1"
              component="h1"
              sx={{
                fontWeight: 700,
              }}
            >
              {title}
            </Typography>
            {version ? (
              <Typography
                variant="body2"
                sx={{
                  color: "text.secondary",
                }}
              >
                Версия: {version}
              </Typography>
            ) : null}
          </Stack>

          {error ? <Alert severity="error">{error}</Alert> : null}
          {markdown ? <Markdown markdown={markdown} skipFirstH1 /> : null}
        </Stack>
      </Paper>
    </Container>
  );
}
