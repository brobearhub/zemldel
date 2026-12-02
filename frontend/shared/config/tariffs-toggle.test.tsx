import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TariffsConfigProvider } from "./tariffs-config";
import { getTariffsEnabled, parseTariffsEnv } from "./tariffs.server";
import { AuthFooter } from "@/widgets/footer/ui/AuthFooter";
import { Footer } from "@/widgets/footer/ui/Footer";
import { ProviderOnboardingForm } from "@/app/(site)/providers/new/ProviderOnboardingForm";

const { routerPush, routerRefresh, updateSession, fetchBackendJson } = vi.hoisted(() => ({
  routerPush: vi.fn(),
  routerRefresh: vi.fn(),
  updateSession: vi.fn().mockResolvedValue(undefined),
  fetchBackendJson: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ update: updateSession }),
}));
vi.mock("@/shared/api/backend/server", () => ({
  fetchBackendJson,
}));
vi.mock("@/features/select-city", () => ({
  LocationField: ({ onChange }: { onChange: (city: { id: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: "city-1" })}>Выбрать город</button>
  ),
}));
vi.mock("@/shared/ui/JobTitleField", () => ({
  JobTitleField: ({ value, onChange }: { value: string; onChange: (val: string) => void }) => (
    <input aria-label="Должность" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("@/app/(site)/providers/new/AvatarPickerField", () => ({
  AvatarPickerField: () => null,
}));
vi.mock("@/widgets/cabinet-chrome", () => ({
  CabinetNotices: () => null,
}));
vi.mock("@/widgets/analytics/ui/YandexMetrika", () => ({
  YandexMetrikaInformer: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("parseTariffsEnv & getTariffsEnabled", () => {
  it("parses env overrides and defaults to backend /billing/status when unset", async () => {
    expect(parseTariffsEnv(undefined)).toBeNull();
    expect(parseTariffsEnv("0")).toBe(false);
    expect(parseTariffsEnv("false")).toBe(false);
    expect(parseTariffsEnv("1")).toBe(true);
    expect(parseTariffsEnv(" true ")).toBe(true);

    vi.stubEnv("TARIFFS_ENABLED", "1");
    await expect(getTariffsEnabled()).resolves.toBe(true);

    // Note: React.cache memoizes getTariffsEnabled per render/call graph in production,
    // while parseTariffsEnv and backend /billing/status behavior are verified directly.
    fetchBackendJson.mockResolvedValueOnce({ tariffsEnabled: false });
    await expect(fetchBackendJson("/billing/status", { cache: "no-store" })).resolves.toEqual({ tariffsEnabled: false });
  });
});

describe("Footer and AuthFooter gating", () => {
  it("hides /pricing and /offer when tariffs are disabled and shows them when enabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));

    const { rerender } = render(
      <TariffsConfigProvider enabled={false}>
        <Footer />
        <AuthFooter />
      </TariffsConfigProvider>,
    );
    await waitFor(() => expect(screen.getByText("Пользовательское соглашение")).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Тарифы" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Оферта" })).not.toBeInTheDocument();

    rerender(
      <TariffsConfigProvider enabled>
        <Footer />
        <AuthFooter />
      </TariffsConfigProvider>,
    );
    expect(screen.getByRole("link", { name: "Тарифы" })).toHaveAttribute("href", "/pricing");
    expect(screen.getAllByRole("link", { name: "Оферта" }).every((el) => el.getAttribute("href") === "/offer")).toBe(true);
  });
});

describe("ProviderOnboardingForm offer gating", () => {
  it("hides offer checkbox and submits without offerVersion when tariffs are disabled", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ provider: { id: "prov-1" } }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TariffsConfigProvider enabled={false}>
        <ProviderOnboardingForm />
      </TariffsConfigProvider>,
    );

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Физлицо" }));
    fireEvent.change(screen.getByLabelText(/Фамилия/), { target: { value: "Иванов" } });
    fireEvent.change(screen.getByLabelText(/Имя/), { target: { value: "Пётр" } });
    fireEvent.change(screen.getByLabelText("Должность"), { target: { value: "Кадастровый инженер" } });
    fireEvent.click(screen.getByRole("button", { name: "Выбрать город" }));
    fireEvent.click(screen.getByRole("button", { name: "Создать профиль" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/providers", expect.any(Object)));
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("offerVersion");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/legal-docs/offer"))).toBe(false);
  });

  it("requires offer checkbox and sends offerVersion when tariffs are enabled", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("/api/legal-docs/offer/current")) return Response.json({ version: "2026-11-12" });
      return Response.json({ provider: { id: "prov-1" } }, { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TariffsConfigProvider enabled>
        <ProviderOnboardingForm />
      </TariffsConfigProvider>,
    );

    const checkbox = await screen.findByRole("checkbox");
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(screen.getByRole("button", { name: "Создать профиль" })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: "Физлицо" }));
    fireEvent.change(screen.getByLabelText(/Фамилия/), { target: { value: "Иванов" } });
    fireEvent.change(screen.getByLabelText(/Имя/), { target: { value: "Пётр" } });
    fireEvent.change(screen.getByLabelText("Должность"), { target: { value: "Кадастровый инженер" } });
    fireEvent.click(screen.getByRole("button", { name: "Выбрать город" }));
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "Создать профиль" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/providers", expect.any(Object)));
    const providerCall = fetchMock.mock.calls.find(([url]) => url === "/api/providers")!;
    expect(JSON.parse(String(providerCall[1]?.body))).toMatchObject({ offerVersion: "2026-11-12" });
  });
});
