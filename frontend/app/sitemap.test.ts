import sitemap from "./sitemap";
import { fetchBackendJson } from "@/shared/api/backend/server";
import { getTariffsEnabled } from "@/shared/config/tariffs.server";

vi.mock("@/shared/api/backend/server", () => ({ fetchBackendJson: vi.fn() }));
vi.mock("@/shared/config/tariffs.server", () => ({
  getTariffsEnabled: vi.fn(async () => false),
}));

describe("public sitemap", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getTariffsEnabled).mockResolvedValue(false);
  });

  it("includes child hubs, deduplicates providers, and gates /offer by TARIFFS_ENABLED", async () => {
    vi.mocked(fetchBackendJson).mockImplementation(async (path) => {
      if (path === "/lands/sitemap") return [{ id: "land-one", updatedAt: "2026-11-17T00:00:00Z" }];
      if (path === "/service-categories") return [
        { id: "root", slug: "root-slug", parentId: null },
        { id: "child", slug: "child-slug", parentId: "root" },
      ];
      return [
        { id: "one", provider: { slug: "specialist" } },
        { id: "two", provider: { slug: "specialist" } },
      ];
    });
    const urls = (await sitemap()).map((item) => new URL(item.url).pathname);
    expect(urls).toContain("/for-providers");
    expect(urls).toContain("/service-categories/child-slug");
    expect(urls).toContain("/services/one");
    expect(urls).toContain("/lands/land-one");
    expect(urls).not.toContain("/offer");
    expect(urls.filter((url) => url === "/providers/specialist")).toHaveLength(1);

    vi.mocked(getTariffsEnabled).mockResolvedValue(true);
    const urlsWithTariffs = (await sitemap()).map((item) => new URL(item.url).pathname);
    expect(urlsWithTariffs).toContain("/offer");
  });

  it("does not publish a partial successful sitemap when a dependency fails", async () => {
    vi.mocked(fetchBackendJson).mockImplementation(async (path) => {
      if (path === "/services") throw new Error("Backend unavailable");
      return [];
    });
    await expect(sitemap()).rejects.toThrow("Backend unavailable");
  });
});
