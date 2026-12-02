import { METRIKA_COUNTER_ID, reachMetrikaGoal } from "./metrika";

afterEach(() => {
  delete window.ym;
});

it("does not throw when window.ym is unavailable", () => {
  expect(() => reachMetrikaGoal("signup_code_requested", { account: "customer" })).not.toThrow();
});

it("omits empty params object when all param values are undefined", () => {
  const ym = vi.fn();
  window.ym = ym;

  reachMetrikaGoal("signup_code_requested", { account: undefined });

  expect(ym).toHaveBeenCalledTimes(1);
  expect(ym).toHaveBeenCalledWith(METRIKA_COUNTER_ID, "reachGoal", "signup_code_requested");
});

it("passes defined funnel parameters to window.ym", () => {
  const ym = vi.fn();
  window.ym = ym;

  reachMetrikaGoal("signup_completed", { account: "customer", intent: "service-request" });

  expect(ym).toHaveBeenCalledTimes(1);
  expect(ym).toHaveBeenCalledWith(METRIKA_COUNTER_ID, "reachGoal", "signup_completed", {
    account: "customer",
    intent: "service-request",
  });
});
