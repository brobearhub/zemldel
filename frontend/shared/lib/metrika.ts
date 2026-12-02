export const METRIKA_COUNTER_ID = 114100847;

export type MetrikaCommand = (...args: unknown[]) => void;
export type MetrikaQueue = MetrikaCommand & { a?: unknown[][]; l?: number };

export type MetrikaGoal =
  | "signup_code_requested"
  | "signup_code_sent"
  | "signup_email_verified"
  | "signup_role_selected"
  | "signup_completed"
  | "oauth_auth_started";

export type MetrikaGoalParams = {
  account?: "customer" | "provider";
  intent?: "service-request" | "invitation" | "direct";
  provider?: string;
  mode?: "signin" | "signup";
  method?: string;
};

declare global {
  interface Window {
    ym?: MetrikaQueue;
    __zemledelMetrika?: {
      initialized: boolean;
      lastUrl?: string;
    };
  }
}

/** Sends a Yandex Metrika conversion goal safely when the counter is available. */
export function reachMetrikaGoal(goal: MetrikaGoal, params?: MetrikaGoalParams): void {
  if (typeof window === "undefined" || typeof window.ym !== "function") return;

  const cleanedEntries = Object.entries(params ?? {}).filter(([, value]) => value !== undefined);
  if (cleanedEntries.length > 0) {
    window.ym(METRIKA_COUNTER_ID, "reachGoal", goal, Object.fromEntries(cleanedEntries));
    return;
  }

  window.ym(METRIKA_COUNTER_ID, "reachGoal", goal);
}
