import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createHandler } from "../src/http.js";
import { loadConfig } from "../src/config.js";
import type { Database } from "../src/db.js";
import type { AuthService } from "../src/auth.js";

test("auth HTTP routes enforce origin, JSON, limits and safe confirmation pages", async () => {
  const config = loadConfig({ DATABASE_URL: "postgres://localhost/test", TELEGRAM_BOT_TOKEN: "test", TELEGRAM_ALLOWED_USER_IDS: "1", TELEGRAM_WEBHOOK_SECRET: "long_safe_secret_123", AUTH_ENABLED: "true", AUTH_PUBLIC_URL: "http://localhost:8080", AUTH_MAIL_MODE: "directory" });
  let calls = 0;
  const auth = { handle: async () => { calls++; return { status: 200, body: { ok: true } }; } } as unknown as AuthService;
  const server = createServer(createHandler(config, {} as Database, undefined, auth));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const page = await fetch(`${base}/auth/reset`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.match(page.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
    assert.match(await page.text(), /history.replaceState/);
    assert.equal(calls, 0); // GET does not consume links or change passwords.
    const post = (origin: string, body = "{}") => fetch(`${base}/v1/auth/verify-email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body });
    assert.equal((await post("https://evil.example")).status, 403);
    assert.equal((await post(config.auth!.publicUrl)).status, 200);
    assert.equal((await post(config.auth!.publicUrl, "invalid-json")).status, 400);
    assert.equal((await post(config.auth!.publicUrl, JSON.stringify({ value: "a".repeat(5000) }))).status, 413);
    for (let i = 0; i < 10; i++) await post(config.auth!.publicUrl);
    assert.equal((await post(config.auth!.publicUrl)).status, 429);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
