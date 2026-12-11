import { isOAuthProviderId, type OAuthProviderId } from "@/shared/config/oauth-providers";

const STORAGE_KEY = "zemledel:last-oauth-attempt";
const ATTEMPT_TTL_MS = 15 * 60_000;

export type LastOAuthAttempt = {
  readonly provider: OAuthProviderId;
  readonly mode: "signin" | "signup";
};

type StoredLastOAuthAttempt = LastOAuthAttempt & {
  readonly at: number;
};

export function rememberLastOAuthAttempt(input: LastOAuthAttempt): void {
  if (typeof window === "undefined") return;
  try {
    const payload: StoredLastOAuthAttempt = {
      provider: input.provider,
      mode: input.mode,
      at: Date.now(),
    };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

export function readLastOAuthAttempt(): LastOAuthAttempt | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLastOAuthAttempt> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (!isOAuthProviderId(parsed.provider)) return null;
    if (parsed.mode !== "signin" && parsed.mode !== "signup") return null;
    if (typeof parsed.at !== "number" || !Number.isFinite(parsed.at)) return null;
    if (Date.now() - parsed.at > ATTEMPT_TTL_MS || parsed.at > Date.now() + 60_000) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      provider: parsed.provider,
      mode: parsed.mode,
    };
  } catch {
    return null;
  }
}

export function clearLastOAuthAttempt(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}
