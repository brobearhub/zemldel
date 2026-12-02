import type { MetadataRoute } from "next";
import type { ServiceDto } from "@/entities/service";
import { fetchBackendJson } from "@/shared/api/backend/server";
import { getTariffsEnabled } from "@/shared/config/tariffs.server";
import { siteOrigin } from "@/shared/lib/site-origin";

const BASE_PUBLIC_PAGES = ["/", "/about", "/for-providers", "/lands", "/terms", "/privacy", "/consent"] as const;

// Read the current published catalog on every request; never cache a partial build-time snapshot.
export const dynamic = "force-dynamic";

type SitemapCategory = {
  id: string;
  slug: string;
  parentId: string | null;
};

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  // A failed dependency must return an error, not a successful but incomplete sitemap.
  const [services, categories, lands, tariffsEnabled] = await Promise.all([
    fetchBackendJson<ServiceDto[]>("/services"),
    fetchBackendJson<SitemapCategory[]>("/service-categories"),
    fetchBackendJson<Array<{ id: string; updatedAt: string }>>("/lands/sitemap"),
    getTariffsEnabled(),
  ]);

  const publicPages = tariffsEnabled
    ? ([...BASE_PUBLIC_PAGES, "/offer"] as const)
    : BASE_PUBLIC_PAGES;

  const providers = new Map<string, string>();
  for (const service of services) {
    const slug = service.provider?.slug;
    if (slug) providers.set(slug, `${origin}/providers/${encodeURIComponent(slug)}`);
  }

  return [
    ...publicPages.map((path) => ({ url: path === "/" ? origin : `${origin}${path}` })),
    ...categories
      .filter((category) => category.slug.trim() !== "")
      .map((category) => ({ url: `${origin}/service-categories/${encodeURIComponent(category.slug.trim())}` })),
    ...[...providers.values()].map((url) => ({ url })),
    ...services.map((service) => ({ url: `${origin}/services/${service.id}` })),
    ...lands.map((listing) => ({ url: `${origin}/lands/${listing.id}`, lastModified: listing.updatedAt })),
  ];
}
