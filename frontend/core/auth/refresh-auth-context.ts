/**
 * Подмешивает свежий auth context в jwt.
 * Ошибка, отличная от «контекста нет», не стирает уже записанный токен:
 * getUserAuthContext сам превращает 401 в null, а сеть и 5xx бросает.
 */
export async function refreshAuthToken<T extends { sub?: unknown; id?: unknown }>(
  token: T,
  load: (userId: string) => Promise<unknown>,
  assign: (token: T, user: unknown) => void,
): Promise<T> {
  const userId =
    typeof token.id === "string" && token.id.length > 0
      ? token.id
      : typeof token.sub === "string"
        ? token.sub
        : "";
  if (userId.length === 0) return token;

  try {
    const user = await load(userId);
    if (user) assign(token, user);
  } catch {
    // Временный сбой /auth/context оставляет прежний токен.
  }

  return token;
}
