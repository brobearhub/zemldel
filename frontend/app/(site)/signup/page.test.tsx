import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { createLegacyAuthTheme } from "@/core/theme/legacyAuthTheme";
import { clearRegistrationProgress, saveRegistrationProgress } from "@/features/registration/registration-progress";
import { METRIKA_COUNTER_ID } from "@/shared/lib/metrika";
import { OAuthProvidersConfigProvider } from "@/shared/config/oauth-providers-config";
import SignUpPage from "./page";

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  refresh: vi.fn(),
  signIn: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => state.params,
  useRouter: () => ({ replace: state.replace, refresh: state.refresh }),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: null, status: "unauthenticated" }),
  signIn: state.signIn,
}));
vi.mock("@/features/select-city", () => ({
  LocationField: ({ onChange }: { onChange: (city: { id: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: "city-id" })}>Выберите город</button>
  ),
}));
vi.mock("@/features/continue-request", () => ({
  usePendingRequestContext: () => ({ draft: null, loaded: true }),
}));
vi.mock("@/shared/ui/LogoIcon", () => ({ LogoIcon: () => null }));

const theme = createLegacyAuthTheme("light");
const email = "signup@example.test";
function renderPage() {
  return render(<ThemeProvider theme={theme}><SignUpPage /></ThemeProvider>);
}
beforeEach(() => {
  vi.resetAllMocks();
  state.params = new URLSearchParams();
  clearRegistrationProgress();
  vi.stubGlobal("fetch", state.fetch);
});
afterEach(() => {
  delete window.ym;
  vi.unstubAllGlobals();
});

it("при обычной регистрации предлагает выбрать роль после подтверждения email", async () => {
  const ym = vi.fn();
  window.ym = ym;
  state.fetch
    .mockResolvedValueOnce(Response.json({ status: "verification_required", resendAt: new Date(Date.now() + 60000).toISOString() }))
    .mockResolvedValueOnce(Response.json({ status: "registration_required", email, accountKind: null }));
  renderPage();
  const emailField = await screen.findByLabelText("Email");
  expect(screen.queryByRole("button", { name: "Исполнитель" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Пароль")).not.toBeInTheDocument();
  expect(state.fetch).not.toHaveBeenCalled();
  fireEvent.change(emailField, { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Получить код" }));
  const code = await screen.findByLabelText("Код из письма");
  fireEvent.change(code, { target: { value: "0001" } });
  fireEvent.click(screen.getByRole("button", { name: "Подтвердить email" }));
  expect(await screen.findByRole("button", { name: "Клиент" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Исполнитель" }));
  expect(state.replace).toHaveBeenCalledWith("/signup?account=provider");
  expect(ym).toHaveBeenCalledWith(METRIKA_COUNTER_ID, "reachGoal", "signup_role_selected", { account: "provider" });
});

it("после обновления страницы восстанавливает подтверждённый адрес, а при истёкшем подтверждении возвращает к получению кода", async () => {
  state.params.set("account", "provider");
  saveRegistrationProgress({ stage: "verified", email, accountKind: "PROVIDER" });
  state.fetch.mockImplementation(async (path: string) => path === "/api/auth/signup"
    ? Response.json({ error: "Подтвердите email ещё раз" }, { status: 403 })
    : Response.json({ version: "v1" }));
  renderPage();
  const emailField = await screen.findByLabelText("Email");
  expect(screen.getByText("Почта подтверждена — придумайте пароль для входа")).toBeVisible();
  expect(emailField).toHaveValue(email);
  expect(emailField).toHaveAttribute("readonly");
  fireEvent.change(screen.getByLabelText("Пароль", { selector: "input" }), { target: { value: "secret1" } });
  fireEvent.change(screen.getByLabelText("Подтвердите пароль", { selector: "input" }), { target: { value: "secret1" } });
  const terms = screen.getAllByRole("checkbox");
  await waitFor(() => expect(terms[0]).toBeEnabled());
  terms.forEach((checkbox) => fireEvent.click(checkbox));
  fireEvent.click(screen.getByRole("button", { name: "Завершить регистрацию" }));
  expect(await screen.findByRole("button", { name: "Получить код" })).toBeEnabled();
  expect(screen.getByLabelText("Email")).toHaveValue(email);
  expect(screen.queryByLabelText("Пароль")).not.toBeInTheDocument();
});

it("по приглашению использует адрес из карточки даже при сохранённой регистрации другого исполнителя", async () => {
  const path = "/client-invitations/" + "x".repeat(43);
  state.params.set("returnTo", path);
  state.params.set("account", "provider");
  saveRegistrationProgress({ stage: "verified", email: "other@example.test", accountKind: "PROVIDER" });
  state.fetch
    .mockResolvedValueOnce(Response.json({ email, providerName: "Бюро", accepted: false }))
    .mockResolvedValueOnce(Response.json({ status: "verification_required", resendAt: new Date(Date.now() + 60000).toISOString() }));
  renderPage();
  const field = await screen.findByLabelText("Email");
  expect(field).toHaveValue(email);
  expect(field).toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "Получить код" }));
  expect(await screen.findByLabelText("Код из письма")).toBeVisible();
  expect(state.fetch).toHaveBeenCalledWith("/api/auth/signup/start", expect.objectContaining({
    body: JSON.stringify({ email, accountKind: "CUSTOMER" }),
  }));
});

it.each([true, false])("завершает регистрацию клиента и учитывает результат подключения по приглашению (%s)", async (connected) => {
  const ym = vi.fn();
  window.ym = ym;
  const path = "/client-invitations/" + "x".repeat(43);
  state.params.set("returnTo", path);
  saveRegistrationProgress({ stage: "verified", email, accountKind: "CUSTOMER" });
  state.signIn.mockResolvedValue({ ok: true });
  state.fetch.mockImplementation(async (url: string) => {
    if (url === `/api${path}`) return Response.json({ email, providerName: "Бюро", accepted: false });
    if (url === "/api/auth/signup") return Response.json({ id: "customer" }, { status: 201 });
    if (url === `/api${path}/accept`) {
      expect(state.signIn).toHaveBeenCalled();
      return Response.json({}, { status: connected ? 200 : 503 });
    }
    return Response.json({ version: "v1" });
  });
  renderPage();
  expect(await screen.findByRole("heading", { name: "Завершите регистрацию" })).toBeVisible();
  expect(screen.getByText("Почта подтверждена — укажите имя, город и пароль")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "Анна" } });
  fireEvent.change(screen.getByLabelText("Пароль", { selector: "input" }), { target: { value: "secret1" } });
  fireEvent.change(screen.getByLabelText("Подтвердите пароль", { selector: "input" }), { target: { value: "secret1" } });
  fireEvent.click(screen.getByRole("button", { name: "Выберите город" }));
  const submit = screen.getByRole("button", { name: "Завершить регистрацию" });
  await waitFor(() => expect(submit).toBeEnabled());
  screen.getAllByRole("checkbox").forEach((checkbox) => fireEvent.click(checkbox));
  fireEvent.click(submit);
  await waitFor(() => expect(state.replace).toHaveBeenCalledWith(connected ? "/profile?section=requests" : path));
  expect(ym).toHaveBeenCalledWith(METRIKA_COUNTER_ID, "reachGoal", "signup_completed", {
    account: "customer",
    intent: "invitation",
  });
  expect(state.replace).toHaveBeenCalledTimes(1);
  expect(state.fetch).toHaveBeenCalledWith(`/api${path}/accept`, expect.objectContaining({ method: "POST", body: "{}" }));
});

it("после регистрации по письму о создании заявки перенаправляет сразу в заявку", async () => {
  const path = "/client-invitations/" + "y".repeat(43);
  state.params.set("returnTo", path);
  saveRegistrationProgress({ stage: "verified", email, accountKind: "CUSTOMER" });
  state.signIn.mockResolvedValue({ ok: true });
  state.fetch.mockImplementation(async (url: string) => {
    if (url === `/api${path}`) return Response.json({ email, providerName: "Бюро", accepted: false, requestId: "req-99" });
    if (url === "/api/auth/signup") return Response.json({ id: "customer" }, { status: 201 });
    if (url === `/api${path}/accept`) return Response.json({ clientId: "client", requestId: "req-99" });
    return Response.json({ version: "v1" });
  });
  renderPage();
  expect(await screen.findByRole("heading", { name: "Завершите регистрацию" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "Анна" } });
  fireEvent.change(screen.getByLabelText("Пароль", { selector: "input" }), { target: { value: "secret1" } });
  fireEvent.change(screen.getByLabelText("Подтвердите пароль", { selector: "input" }), { target: { value: "secret1" } });
  fireEvent.click(screen.getByRole("button", { name: "Выберите город" }));
  const submit = screen.getByRole("button", { name: "Завершить регистрацию" });
  await waitFor(() => expect(submit).toBeEnabled());
  screen.getAllByRole("checkbox").forEach((checkbox) => fireEvent.click(checkbox));
  fireEvent.click(submit);
  await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/profile/requests/req-99"));
});

it("на первом шаге показывает почту первой и Яндекс ID ниже, а после возврата из Яндекс ID завершает регистрацию без пароля", async () => {
  const firstRender = render(
    <ThemeProvider theme={theme}>
      <OAuthProvidersConfigProvider providers={["yandex"]}>
        <SignUpPage />
      </OAuthProvidersConfigProvider>
    </ThemeProvider>,
  );

  const emailCta = await screen.findByRole("button", { name: "Получить код" });
  const yandexCta = screen.getByRole("button", { name: "Продолжить с Яндекс ID" });
  expect(
    emailCta.compareDocumentPosition(yandexCta) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  firstRender.unmount();

  state.params = new URLSearchParams({ oauth: "1", account: "customer" });
  state.signIn.mockResolvedValue({ ok: true });
  let resolveOAuthSession: (res: Response) => void = () => undefined;
  state.fetch.mockImplementation(async (url: string) => {
    if (url === "/api/auth/signup/oauth-session") {
      return new Promise<Response>((resolve) => {
        resolveOAuthSession = resolve;
      });
    }
    if (url === "/api/auth/signup") {
      return Response.json({ id: "oauth-user", loginTicket: "t".repeat(43) }, { status: 201 });
    }
    return Response.json({ version: "v1" });
  });

  renderPage();
  expect(screen.getByRole("heading", { name: "Подключение аккаунта" })).toBeVisible();
  expect(
    screen.getByText("Получаем подтверждённые данные и подготавливаем регистрацию…"),
  ).toBeVisible();
  expect(screen.getByRole("progressbar")).toBeVisible();

  resolveOAuthSession(
    Response.json({
      provider: "yandex",
      email: "ivan@yandex.ru",
      emailVerified: true,
      name: "Иван Петров",
    }),
  );

  expect(await screen.findByText("Аккаунт подтверждён через Яндекс ID — укажите имя и город")).toBeVisible();
  expect(screen.getByLabelText("Имя")).toHaveValue("Иван Петров");
  expect(screen.getByLabelText("Email")).toHaveValue("ivan@yandex.ru");
  expect(screen.queryByLabelText("Пароль", { selector: "input" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Выберите город" }));
  const submit = screen.getByRole("button", { name: "Завершить регистрацию" });
  await waitFor(() => expect(submit).toBeEnabled());
  screen.getAllByRole("checkbox").forEach((checkbox) => fireEvent.click(checkbox));
  fireEvent.click(submit);

  await waitFor(() =>
    expect(state.signIn).toHaveBeenCalledWith("auth-ticket", {
      ticket: "t".repeat(43),
      redirect: false,
    }),
  );
  await waitFor(() =>
    expect(state.replace).toHaveBeenCalledWith("/profile?section=requests&welcome=1"),
  );
});
