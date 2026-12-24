export interface AuthUser { id: string; email: string; displayName: string; emailVerified: boolean }
import type { FamilySummary } from "../server/src/familyTypes";
export interface AuthSession { server: string; token: string; user: AuthUser; expiresAt: number; emailEnabled?: boolean; space?: FamilySummary }
export const sessionKey = "moneystat.auth.v1";
export const familyAccessRevokedEvent = "moneystat-family-access-revoked";
export const defaultServer = import.meta.env.VITE_API_URL || "http://127.0.0.1:8080";

export function serverUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw Error("Введите полный адрес сервера."); }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw Error("Нужен HTTPS-адрес сервера. Для localhost разрешён HTTP.");
  }
  return url.origin;
}
export function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) return false;
  const user = value as AuthUser;
  return typeof user.id === "string" && !!user.id && typeof user.email === "string" && typeof user.displayName === "string" && typeof user.emailVerified === "boolean";
}
export function readSession(): AuthSession | null {
  try {
    const value = JSON.parse(localStorage.getItem(sessionKey) ?? "null") as AuthSession | null;
    if (!value || !isAuthUser(value.user) || typeof value.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value.token) || !Number.isFinite(value.expiresAt)) return null;
    if (value.emailEnabled !== undefined && typeof value.emailEnabled !== "boolean") return null;
    if (value.space && (typeof value.space.id !== "string" || typeof value.space.name !== "string" || typeof value.space.ownerId !== "string" || !["owner", "member"].includes(value.space.role) || !Array.isArray(value.space.members))) return null;
    return { ...value, server: serverUrl(value.server) };
  } catch { return null; }
}
export function saveSession(session: AuthSession | null): void {
  if (session) localStorage.setItem(sessionKey, JSON.stringify(session));
  else localStorage.removeItem(sessionKey);
}
// Missing policy means a legacy server/session: require real verification.
export const canSync = (session: AuthSession) => session.emailEnabled === false || session.user.emailVerified;
export const profileId = (session: AuthSession) => `${session.server}:${session.user.id}${session.space ? `:family:${session.space.id}` : ""}`;
export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export async function authRequest(server: string, path: string, body?: object, token?: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${serverUrl(server)}/v1/auth/${path}`, {
      method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(12000),
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new ApiError(0, "Сервер недоступен. Проверьте соединение и адрес сервера."); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, typeof result.error === "string" ? result.error : "Не удалось выполнить запрос.");
  return result;
}
