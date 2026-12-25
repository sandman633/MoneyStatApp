import { ApiError, serverUrl, type AuthSession } from "./authClient";

export async function familyRequest(session: AuthSession, path = "", body?: object): Promise<Record<string, any>> {
  let response: Response;
  try {
    response = await fetch(`${serverUrl(session.server)}/v1/families${path}`, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${session.token}`, ...(path.endsWith("/sync") ? { "X-MoneyStat-Schedule-Intervals": "1" } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new ApiError(0, "Нет связи с сервером. Управление семьёй требует подключения; локальные записи сохранены."); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, result.error || "Не удалось выполнить действие семьи.");
  return result;
}
