import "server-only";

import { cache } from "react";
import { fetchBackendJson } from "@/shared/api/backend/server";

const requestCache: typeof cache =
  typeof cache === "function" ? cache : ((fn) => fn);

export function parseTariffsEnv(value: string | undefined): boolean | null {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true") return true;
  if (normalized === "0" || normalized === "false") return false;
  return null;
}

export const getTariffsEnabled = requestCache(async (): Promise<boolean> => {
  const envOverride = parseTariffsEnv(process.env.TARIFFS_ENABLED);
  if (envOverride !== null) return envOverride;
  try {
    const status = await fetchBackendJson<{ tariffsEnabled?: boolean }>(
      "/billing/status",
      { cache: "no-store" },
    );
    return status.tariffsEnabled === true;
  } catch {
    return false;
  }
});
