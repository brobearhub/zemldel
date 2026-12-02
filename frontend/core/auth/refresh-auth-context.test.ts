import { describe, expect, it } from "vitest";
import { refreshAuthToken } from "./refresh-auth-context";

describe("refreshAuthToken", () => {
  it("записывает контекст, когда он пришёл", async () => {
    const token: { sub?: string; id?: string } = { sub: "user-1" };
    const next = await refreshAuthToken(
      token,
      async () => ({ id: "user-1" }),
      (current, user) => {
        current.id = (user as { id: string }).id;
      },
    );
    expect(next.id).toBe("user-1");
  });

  it("не подменяет токен, если контекст ответил 401", async () => {
    const token = { sub: "user-1", id: "user-1" };
    const next = await refreshAuthToken(
      token,
      async () => null,
      () => {
        throw new Error("assign");
      },
    );
    expect(next).toEqual({ sub: "user-1", id: "user-1" });
  });

  it("оставляет токен при временной ошибке контекста", async () => {
    const token = { sub: "user-1", id: "user-1" };
    const next = await refreshAuthToken(
      token,
      async () => {
        throw new Error("timeout");
      },
      () => {
        throw new Error("assign");
      },
    );
    expect(next).toEqual({ sub: "user-1", id: "user-1" });
  });

  it("использует внутренний UUID из token.id вместо внешнего provider sub от OAuth", async () => {
    const token: { sub?: string; id?: string } = {
      sub: "205455364",
      id: "22222222-2222-4222-8222-222222222222",
    };
    let requestedUserId = "";
    const next = await refreshAuthToken(
      token,
      async (userId) => {
        requestedUserId = userId;
        return { id: userId };
      },
      (current, user) => {
        const resolved = (user as { id: string }).id;
        current.id = resolved;
        current.sub = resolved;
      },
    );
    expect(requestedUserId).toBe("22222222-2222-4222-8222-222222222222");
    expect(next.sub).toBe("22222222-2222-4222-8222-222222222222");
  });
});
