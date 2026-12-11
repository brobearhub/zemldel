import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readLastOAuthAttempt, rememberLastOAuthAttempt } from "@/features/oauth-sign-in";
import SignInUnavailablePage from "./page";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/shared/ui/LogoFull", () => ({ LogoFull: () => null }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.searchParams = new URLSearchParams();
  sessionStorage.clear();
});

describe("SignInUnavailablePage", () => {
  it("показывает заголовок и универсальное сообщение, когда провайдер не определён", () => {
    mocks.searchParams = new URLSearchParams({ error: "OAuthCallback" });
    render(<SignInUnavailablePage />);

    expect(
      screen.getByRole("heading", { name: "Сейчас нельзя войти этим способом" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Сейчас нельзя войти с помощью данного способа входа. Пожалуйста, войдите по электронной почте или выберите другой доступный способ.",
      ),
    ).toBeVisible();
  });

  it("подставляет название Сбер ID из последней сохранённой попытки входа", () => {
    mocks.searchParams = new URLSearchParams({ error: "OAuthCallback" });
    rememberLastOAuthAttempt({ provider: "sber", mode: "signin" });

    render(<SignInUnavailablePage />);

    expect(screen.getByText("Сбер ID")).toBeVisible();
    expect(
      screen.getByText(
        "Сейчас нельзя войти с помощью Сбер ID. Пожалуйста, войдите по электронной почте или выберите другой доступный способ.",
      ),
    ).toBeVisible();
  });

  it("возвращает на /signin с сохранённым returnTo и очищает сохранённую попытку", () => {
    mocks.searchParams = new URLSearchParams({
      error: "OAuthCallback",
      returnTo: "/profile",
    });
    rememberLastOAuthAttempt({ provider: "sber", mode: "signin" });

    render(<SignInUnavailablePage />);

    const retryButton = screen.getByRole("button", { name: "Выбрать другой способ входа" });
    fireEvent.click(retryButton);

    expect(mocks.push).toHaveBeenCalledWith("/signin?returnTo=%2Fprofile");
    expect(readLastOAuthAttempt()).toBeNull();
  });
});
