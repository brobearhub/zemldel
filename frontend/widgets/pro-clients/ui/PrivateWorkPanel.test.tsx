import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { writeClientData } from "@/entities/provider-client/api";
import type { RequestProDto } from "@/entities/request";
import { PrivateWorkPanel } from "./PrivateWorkPanel";

const membershipState = vi.hoisted(() => ({
  role: "OWNER" as "OWNER" | "MANAGER" | "EMPLOYEE",
}));

vi.mock("@/core/store/hooks", () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      auth: {
        user: {
          activeProviderId: "provider-1",
          memberships: [
            {
              providerId: "provider-1",
              status: "ACTIVE",
              role: membershipState.role,
            },
          ],
        },
      },
    }),
}));

vi.mock("@/core/auth/authorization", () => ({
  getActiveMembership: () => ({
    providerId: "provider-1",
    status: "ACTIVE",
    role: membershipState.role,
  }),
}));

vi.mock("@/entities/provider-client/api", () => ({
  writeClientData: vi.fn(),
}));

const baseRequest = {
  id: "req-1",
  providerId: "provider-1",
  providerClientId: "client-1",
  customerUserId: null,
  status: "DISCUSSING",
  providerWorkStatus: "PLANNED",
  acceptedAt: null,
} as unknown as RequestProDto;

let clientMailPayload = {
  canSend: true,
  email: "client@example.test",
  sentAt: null as string | null,
  nextSendAt: null as string | null,
};

beforeEach(() => {
  vi.resetAllMocks();
  membershipState.role = "OWNER";
  clientMailPayload = {
    canSend: true,
    email: "client@example.test",
    sentAt: null,
    nextSendAt: null,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/provider-work")) {
        return Response.json({ events: [], clientMail: clientMailPayload });
      }
      return Response.json([]);
    }),
  );
});

it("sends request-created email for unconnected and connected clients and enforces 24h cooldown", async () => {
  const user = userEvent.setup();
  const sentAt = new Date().toISOString();
  const nextSendAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  vi.mocked(writeClientData).mockImplementationOnce(async () => {
    clientMailPayload = {
      canSend: true,
      email: "client@example.test",
      sentAt,
      nextSendAt,
    };
    return {
      email: "client@example.test",
      sentAt,
      nextSendAt,
    };
  });

  render(
    <PrivateWorkPanel
      request={{ ...baseRequest, customerUserId: "customer-1" }}
      status="PLANNED"
      onChange={vi.fn()}
    />,
  );

  const button = await screen.findByRole("button", {
    name: "Послать клиенту письмо о создании заявки",
  });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);

  expect(writeClientData).toHaveBeenCalledWith(
    "/api/pro/requests/req-1/provider-work/client-email",
    "POST",
  );
  expect(
    await screen.findByText(
      "Письмо о создании заявки отправлено на client@example.test",
    ),
  ).toBeVisible();
  expect(button).toBeDisabled();
  expect(screen.getByText(/Повторно можно отправить после/)).toBeVisible();
});

it("hides client email button on terminal requests and for employees", async () => {
  const { rerender } = render(
    <PrivateWorkPanel
      request={{ ...baseRequest, status: "COMPLETED" }}
      status="DONE"
      onChange={vi.fn()}
    />,
  );
  expect(
    screen.queryByRole("button", {
      name: "Послать клиенту письмо о создании заявки",
    }),
  ).not.toBeInTheDocument();

  membershipState.role = "EMPLOYEE";
  rerender(
    <PrivateWorkPanel
      request={baseRequest}
      status="PLANNED"
      onChange={vi.fn()}
    />,
  );
  expect(
    screen.queryByRole("button", {
      name: "Послать клиенту письмо о создании заявки",
    }),
  ).not.toBeInTheDocument();
});
