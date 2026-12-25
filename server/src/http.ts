import { requireIntervalSupport } from "./scheduleCompatibility.js";
import { checkedRules, withRules, type SyncState } from "./monthlyRules.js";
import type { Snapshot } from "./syncModel.js";
import { SyncEvents } from "./syncEvents.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "./config.js";
import type { Database } from "./db.js";
import { parseBearer, randomToken, safeEqualText } from "./security.js";
import { TelegramBot, type TelegramUpdate } from "./telegram.js";
import { validateAck, validateCatalog } from "./validation.js";
import { AuthService } from "./auth.js";
import { AuthError } from "./auth-security.js";
import { PostgresAuthStore } from "./auth-store.js";
import { createAuthMailer } from "./auth-mail.js";
import { authPage } from "./auth-page.js";
import { PostgresFinancialStore, type FinancialStore } from "./financial-store.js";
import { validate, type State } from "./financialModel.js";

function wireSnapshot(snapshot: Snapshot | null) {
  if (!snapshot) return null;
  const { monthlyRules = [], ...state } = snapshot.state;
  return { ...snapshot, state, monthlyRules };
}

type Json = Record<string, unknown> | unknown[];

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

class RateLimiter {
  private readonly buckets = new Map<string, { start: number; count: number }>();
  constructor(private readonly limit: number) {}
  allow(key: string, now = Date.now()): boolean {
    const current = this.buckets.get(key);
    if (!current || now - current.start >= 60_000) { this.buckets.set(key, { start: now, count: 1 }); return true; }
    current.count += 1;
    if (this.buckets.size > 10_000) for (const [k, value] of this.buckets) if (now - value.start >= 60_000) this.buckets.delete(k);
    return current.count <= this.limit;
  }
}

export function json(res: ServerResponse, status: number, body: Json): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload), "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(payload);
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const type = req.headers["content-type"]?.split(";", 1)[0]?.trim();
  if (type !== "application/json") throw new HttpError(415, "content-type must be application/json");
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "request body too large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > limit) throw new HttpError(413, "request body too large");
    chunks.push(value);
  }
  if (!size) throw new HttpError(400, "request body required");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new HttpError(400, "invalid JSON"); }
}

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function createHandler(config: Config, db: Database, bot = new TelegramBot(config, db),
  auth = config.auth ? new AuthService(new PostgresAuthStore(db.pool), config.auth, createAuthMailer(config.auth)) : undefined,
  finances: FinancialStore = new PostgresFinancialStore(db.pool)) {
  const events = new SyncEvents();
  const limiter = new RateLimiter(config.rateLimitPerMinute);
  const authLimiter = new RateLimiter(config.authRateLimitPerMinute);
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const origin = req.headers.origin;
      if (origin && config.corsOrigins.has(origin)) {
        res.setHeader("access-control-allow-origin", origin); res.setHeader("vary", "Origin");
        res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
        res.setHeader("access-control-allow-headers", "Authorization, Content-Type, X-MoneyStat-Schedule-Intervals");
        res.setHeader("access-control-max-age", "600");
      }
      if (req.method === "OPTIONS") {
        if (!origin || !config.corsOrigins.has(origin)) throw new HttpError(403, "origin not allowed");
        res.writeHead(204); res.end(); return;
      }
      const remote = config.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim() : req.socket.remoteAddress;
      if (!limiter.allow(remote || "unknown")) throw new HttpError(429, "rate limit exceeded");
      const url = new URL(req.url ?? "/", "http://localhost");
      const supportsIntervals = req.headers["x-moneystat-schedule-intervals"] === "1";

      if ((url.pathname === "/v1/families" || url.pathname.startsWith("/v1/families/")) && auth) {
        if (origin && origin !== config.auth?.publicUrl && !config.corsOrigins.has(origin)) throw new HttpError(403, "origin not allowed");
        const user = await auth.financialUser(req.headers.authorization);
        const body = req.method === "POST" ? await readJson(req, 10 * 1024 * 1024) : {};
        if (!object(body)) throw new HttpError(400, "Некорректный запрос.");
        const parts = url.pathname.split("/").filter(Boolean);
        let action = "";
        if (parts.length === 2) action = req.method === "GET" ? "list" : req.method === "POST" ? "create" : "";
        else if (parts.length === 3 && req.method === "POST" && ["preview-invite", "accept-invite"].includes(parts[2]!)) action = parts[2]!;
        else if (parts.length === 4) {
          const suffix = parts[3]!;
          if (suffix === "sync-events" && req.method === "GET") action = "read";
          else if (suffix === "sync") action = req.method === "GET" ? "read" : req.method === "POST" ? "write" : "";
          else if (suffix === "invites" && req.method === "GET") action = "invites";
          else if (req.method === "POST" && ["invite", "revoke-invite", "leave", "remove-member", "transfer-preview", "transfer", "delete-preview", "delete"].includes(suffix)) action = suffix;
        }
        if (!action) throw new HttpError(404, "Маршрут семьи не найден.");
        const result = await finances.family(user, { action, ...(parts.length === 4 ? { familyId: parts[2]! } : {}), body, supportsIntervals: parts[3] === "sync" ? supportsIntervals : true });
        const channel = `family:${parts[2]}`;
        if (parts[3] === "sync-events") { events.subscribe(channel, res); return; }
        if (!result.conflict && ["write", "transfer", "delete", "remove-member", "leave"].includes(action)) {
          events.notify(channel, ["delete", "remove-member", "leave"].includes(action));
          if (action === "transfer" || action === "delete") events.notify(`personal:${user.id}`);
        }
        if (action === "write" || action === "read") { result.snapshot = wireSnapshot(result.snapshot as Snapshot); result.scheduleIntervals = true; }
        json(res, result.conflict ? 409 : 200, result); return;
      }

      if ((url.pathname === "/v1/sync" || url.pathname === "/v1/sync-events") && auth) {
        if (origin && origin !== config.auth?.publicUrl && !config.corsOrigins.has(origin)) throw new HttpError(403, "origin not allowed");
        const user = await auth.financialUser(req.headers.authorization);
        if (url.pathname === "/v1/sync-events") {
          if (req.method !== "GET") throw new HttpError(405, "method not allowed");
          events.subscribe(`personal:${user.id}`, res);
          return;
        }
        if (req.method === "GET") {
          const snapshot = await finances.read(user.id);
          requireIntervalSupport(snapshot?.state.monthlyRules, supportsIntervals);
          json(res, 200, { snapshot: wireSnapshot(snapshot), scheduleIntervals: true }); return;
        }
        if (req.method === "POST") {
          const body = await readJson(req, 10 * 1024 * 1024);
          if (!object(body) || !Number.isSafeInteger(body.revision) || (body.revision as number) < 0) throw new HttpError(400, "Некорректная версия базы.");
          try { validate(body.state as State); } catch { throw new HttpError(400, "Финансовая база не прошла проверку. Локальные данные сохранены."); }
          const state: SyncState = withRules(body.state as State);
          if (body.monthlyRules !== undefined) {
            try { state.monthlyRules = checkedRules(body.monthlyRules); }
            catch { throw new HttpError(400, "Некорректное расписание автоплатежей."); }
          }
          const result = await finances.write(user.id, body.revision as number, state, supportsIntervals);
          if (!result.conflict) events.notify(`personal:${user.id}`);
          json(res, result.conflict ? 409 : 200, { snapshot: wireSnapshot(result.snapshot), scheduleIntervals: true }); return;
        }
        throw new HttpError(405, "method not allowed");
      }

      if (auth && req.method === "GET" && ["/auth/verify", "/auth/reset"].includes(url.pathname)) {
        if (config.auth?.mailMode === "disabled") throw new HttpError(404, "not found");
        authPage(res, url.pathname.endsWith("reset") ? "reset" : "verify"); return;
      }
      if (url.pathname.startsWith("/v1/auth/")) {
        if (!auth) throw new HttpError(404, "not found");
        if (origin && origin !== config.auth?.publicUrl && !config.corsOrigins.has(origin)) throw new HttpError(403, "origin not allowed");
        if (req.method !== "GET" && !authLimiter.allow(remote || "unknown")) throw new HttpError(429, "Слишком много попыток. Повторите через минуту.");
        const body = req.method === "POST" ? await readJson(req, Math.min(config.bodyLimitBytes, 4096)) : undefined;
        const result = await auth.handle(req.method ?? "", url.pathname, body, req.headers.authorization);
        json(res, result.status, result.body); return;
      }

      if (req.method === "GET" && url.pathname === "/healthz") { await db.health(); json(res, 200, { ok: true }); return; }
      if (!config.telegramEnabled) throw new HttpError(404, "not found");
      if (req.method === "POST" && url.pathname === "/telegram/webhook") {
        if (!safeEqualText(req.headers["x-telegram-bot-api-secret-token"] as string | undefined, config.webhookSecret)) throw new HttpError(401, "invalid webhook secret");
        const update = await readJson(req, config.bodyLimitBytes) as TelegramUpdate;
        if (!object(update) || !Number.isSafeInteger(update.update_id)) throw new HttpError(400, "invalid Telegram update");
        await bot.handle(update); json(res, 200, { ok: true }); return;
      }
      if (req.method === "POST" && url.pathname === "/v1/link") {
        const body = await readJson(req, config.bodyLimitBytes);
        if (!object(body) || typeof body.code !== "string" || !/^\d{8}$/.test(body.code) || typeof body.deviceName !== "string" || body.deviceName.trim().length < 1 || body.deviceName.length > 80) throw new HttpError(400, "invalid link request");
        const token = randomToken();
        const linked = await db.consumePairCode(body.code, body.deviceName.trim(), token);
        if (!linked) throw new HttpError(401, "invalid or expired pairing code");
        json(res, 201, { token }); return;
      }

      if (url.pathname.startsWith("/v1/")) {
        const token = parseBearer(req.headers.authorization);
        if (!token) throw new HttpError(401, "bearer token required");
        const deviceId = await db.authenticate(token);
        if (!deviceId) throw new HttpError(401, "invalid bearer token");
        if (req.method === "PUT" && url.pathname === "/v1/catalog") {
          const catalog = validateCatalog(await readJson(req, config.bodyLimitBytes));
          if (!catalog) throw new HttpError(400, "invalid catalog");
          await db.putCatalog(deviceId, catalog);
          json(res, 200, { ok: true }); return;
        }
        if (req.method === "GET" && url.pathname === "/v1/entries/pending") {
          json(res, 200, { entries: await db.pendingEntries() }); return;
        }
        if (req.method === "POST" && url.pathname === "/v1/entries/ack") {
          const ids = validateAck(await readJson(req, config.bodyLimitBytes));
          if (!ids) throw new HttpError(400, "invalid acknowledgement");
          json(res, 200, { acknowledged: await db.acknowledge(ids) }); return;
        }
      }
      throw new HttpError(404, "not found");
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError || error instanceof AuthError) { json(res, error.status, { error: error.message, ...(error instanceof AuthError && error.code ? { code: error.code } : {}) }); return; }
      console.error("Request failed", error);
      json(res, 500, { error: "internal server error" });
    }
  };
  return Object.assign(handle, { closeEvents: () => events.close() });
}
