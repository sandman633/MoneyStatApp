import { createServer } from "node:http";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { Database } from "./db.js";
import { createHandler, json } from "./http.js";
import { AuthService } from "./auth.js";
import { LocalAuthStore } from "./local-auth-store.js";
import { createAuthMailer } from "./auth-mail.js";
import { LocalFinancialStore } from "./financial-store.js";

if (process.env.NODE_ENV === "production") throw Error("Use the PostgreSQL server entry point in production");
const port = Number(process.env.PORT ?? 8080);
const config = loadConfig({ ...process.env, PORT: String(port), TELEGRAM_ENABLED: "false", AUTH_ENABLED: "true",
  AUTH_PUBLIC_URL: `http://127.0.0.1:${port}`, AUTH_MAIL_MODE: process.env.AUTH_MAIL_MODE ?? "disabled", DATABASE_URL: "postgres://localhost/unused",
  AUTH_RATE_LIMIT_PER_MINUTE: process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? "120",
  RATE_LIMIT_PER_MINUTE: process.env.RATE_LIMIT_PER_MINUTE ?? "10000",
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS ?? "http://127.0.0.1:5173,http://localhost:5173,null" });
const store = await LocalAuthStore.open(resolve(".local-auth/accounts.json"));
// This pool is never connected: auth uses the file adapter and health is handled below.
const db = new Database(config.databaseUrl, false);
const auth = new AuthService(store, config.auth!, createAuthMailer(config.auth!));
const finances = await LocalFinancialStore.open(resolve(".local-auth/finances.json"));
const handler = createHandler(config, db, undefined, auth, finances);
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const server = createServer(async (req, res) => {
  if (!["127.0.0.1", "localhost"].includes((req.headers.host ?? "").split(":")[0]!)) { json(res, 403, { error: "Local host required" }); return; }
  const path = new URL(req.url ?? "/", config.auth!.publicUrl).pathname;
  if (req.method === "GET" && path === "/healthz") { json(res, 200, { ok: true, mode: "local-development" }); return; }
  if (req.method === "GET" && path === "/dev/mailbox") {
    if (config.auth!.mailMode !== "directory") { json(res, 404, { error: "not found" }); return; }
    try {
      const files = await readdir(resolve(".mail-preview")).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; });
      const mails = await Promise.all(files.filter((file) => /^[a-f0-9-]+\.json$/.test(file)).map(async (file) => {
        const mail = JSON.parse(await readFile(resolve(".mail-preview", file), "utf8")) as { to: string; subject: string; text: string };
        const link = mail.text.match(/http:\/\/127\.0\.0\.1:\d+\/auth\/(?:verify|reset)#token=[A-Za-z0-9_-]+/)?.[0];
        return `<article><h2>${escape(mail.subject)}</h2><p>${escape(mail.to)}</p><pre>${escape(mail.text)}</pre>${link ? `<a href="${escape(link)}">Открыть ссылку</a>` : ""}</article>`;
      }));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'", "x-content-type-options": "nosniff" });
      res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Тестовая почта MoneyStat</title><h1>Тестовая почта MoneyStat</h1><p>Только локальная разработка. Письма не отправляются в интернет. Обновите страницу после нового запроса.</p>${mails.join("<hr>") || "<p>Писем пока нет.</p>"}</html>`);
    } catch { json(res, 500, { error: "Не удалось прочитать тестовые письма." }); }
    return;
  }
  await handler(req, res);
});
server.listen(port, "127.0.0.1", () => console.log(`Local MoneyStat API: http://127.0.0.1:${port}; email mode: ${config.auth!.mailMode}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
  handler.closeEvents();
  server.close(() => { void db.close().then(() => process.exit(0)); });
  setTimeout(() => process.exit(1), 5000).unref();
});
