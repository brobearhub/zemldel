import { fetchBackendJson } from "@/shared/api/backend/server";
import { getTariffsEnabled } from "@/shared/config/tariffs.server";
import { buildLlmsTxt, isLlmsTxtPublic, type LlmsCategory } from "@/shared/lib/llms-txt";
import { siteOrigin } from "@/shared/lib/site-origin";

export const dynamic = "force-dynamic";

export async function GET() {
  const origin = siteOrigin();
  if (!isLlmsTxtPublic(origin)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  let categories: LlmsCategory[] = [];
  const [categoriesResult, tariffsEnabled] = await Promise.all([
    fetchBackendJson<LlmsCategory[]>("/service-categories").catch(() => [] as LlmsCategory[]),
    getTariffsEnabled(),
  ]);
  categories = categoriesResult;

  return new Response(buildLlmsTxt(origin, categories, { tariffsEnabled }), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
