import { isSafeReturnToPath } from "@/core/auth/session-recovery";

const PRESERVED_PARAMS = ["intent", "kind", "serviceId", "categoryId"] as const;

export function buildOAuthCallbackUrl(
  searchParams: Pick<URLSearchParams, "get">,
): string {
  const nextParams = new URLSearchParams();

  const returnTo = searchParams.get("returnTo");
  if (isSafeReturnToPath(returnTo)) {
    nextParams.set("returnTo", returnTo);
  }

  const account = searchParams.get("account");
  if (account === "customer" || account === "provider") {
    nextParams.set("account", account);
  }

  for (const key of PRESERVED_PARAMS) {
    const value = searchParams.get(key)?.trim();
    if (value) {
      nextParams.set(key, value);
    }
  }

  const query = nextParams.toString();
  return query ? `/signin?${query}` : "/signin";
}
