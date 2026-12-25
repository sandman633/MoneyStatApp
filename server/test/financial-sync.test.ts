import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalFinancialStore } from "../src/financial-store.js";
import { initialState } from "../src/financialModel.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { AuthService } from "../src/auth.js";
import type { AuthStore } from "../src/auth-store.js";
import { loadConfig } from "../src/config.js";
import { createHandler } from "../src/http.js";
import type { Database } from "../src/db.js";

test("financial revisions isolate users, survive restart and reject stale writes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-sync-test-"));
  try {
    const file = join(directory, "finance.json");
    let store = await LocalFinancialStore.open(file);
    const original = initialState();
    const first = await store.write("user-a", 0, original);
    assert.equal(first.snapshot?.revision, 1);
    assert.equal(await store.read("user-b"), null);
    assert.equal((await store.write("user-a", 0, original)).snapshot?.revision, 1);
    const changed = structuredClone(original); changed.accounts[0]!.name = "Новая карта";
    const [left, right] = await Promise.all([store.write("user-a", 1, changed), store.write("user-a", 1, { ...original, rates: { RUB: 1 } })]);
    assert.equal(left.conflict, false); assert.equal(right.conflict, true);
    store = await LocalFinancialStore.open(file);
    assert.equal((await store.read("user-a"))?.state.accounts[0]?.name, "Новая карта");
    assert.equal((await store.read("user-a"))?.revision, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("sync API requires a verified session, validates snapshots and isolates accounts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-sync-http-"));
  const config = loadConfig({ DATABASE_URL: "postgres://unused", TELEGRAM_ENABLED: "false", AUTH_ENABLED: "true", AUTH_PUBLIC_URL: "http://localhost:8080", AUTH_MAIL_MODE: "directory" });
  const authStore = { session: async (token: string) => token === "x".repeat(43) ? null : ({ id: token[0]!, email: "test@example.com", displayName: "Тест", emailVerified: token[0] !== "u" }) } as unknown as AuthStore;
  const auth = new AuthService(authStore, config.auth!, async () => undefined);
  const finances = await LocalFinancialStore.open(join(directory, "finances.json"));
  const server = createServer(createHandler(config, {} as Database, undefined, auth, finances));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/sync`;
  const headers = (token: string) => ({ authorization: `Bearer ${token.repeat(43)}`, "content-type": "application/json" });
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url.replace("/sync", "/families"))).status, 401);
    assert.equal((await fetch(url.replace("/sync", "/families"), { headers: headers("u") })).status, 403);
    assert.equal((await fetch(url, { headers: headers("x") })).status, 401);
    assert.equal((await fetch(url, { headers: headers("u") })).status, 403);
    const events = url + "-events";
    assert.equal((await fetch(events)).status, 401);
    assert.equal((await fetch(events, { headers: headers("u") })).status, 403);
    const stream = await fetch(events, { headers: headers("a"), signal: AbortSignal.timeout(5000) });
    assert.equal(stream.headers.get("content-type"), "text/event-stream");
    const reader = stream.body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    assert.equal(await read(), "data: ready\n\n");
    const valid = initialState();
    assert.equal((await fetch(url, { method: "POST", headers: headers("a"), body: JSON.stringify({ revision: 0, state: valid }) })).status, 200);
    assert.equal(await read(), "data: changed\n\n");
    await reader.cancel();
    const invalid = structuredClone(valid); invalid.accounts[0]!.opening = 1.5;
    assert.equal((await fetch(url, { method: "POST", headers: headers("a"), body: JSON.stringify({ revision: 1, state: invalid }) })).status, 400);
    assert.equal((await (await fetch(url, { headers: headers("b") })).json()).snapshot, null);
    assert.equal((await (await fetch(url, { headers: headers("a") })).json()).snapshot.revision, 1);
    const rule = { id: "one", accountId: valid.accounts[0]!.id, currency: "RUB", kind: "income",
      categoryId: valid.categories.find(c => c.kind === "income")!.id, day: 15, amount: 100,
      nextMonth: "2027-01", paused: false, note: "" };
    const write = (revision: number, monthlyRules?: unknown[]) => fetch(url, {
      method: "POST", headers: headers("a"), body: JSON.stringify({ revision, state: valid, monthlyRules }),
    });
    assert.equal((await write(1, [rule, rule])).status, 400);
    assert.equal((await write(1, [rule])).status, 200);
    valid.accounts[0]!.name = "Старый клиент";
    const legacy = (await (await write(2)).json()).snapshot;
    assert.deepEqual(legacy.monthlyRules, [rule]);
    assert.equal(legacy.state.monthlyRules, undefined);
    assert.equal((await write(2, [])).status, 409);
    assert.deepEqual((await (await write(3, [])).json()).snapshot.monthlyRules, []);
    const extended = { ...rule, intervalMonths: 6 };
    const newHeaders = { ...headers("a"), "X-MoneyStat-Schedule-Intervals": "1" };
    const writeNew = (revision: number, monthlyRules?: unknown[]) => fetch(url, {
      method: "POST", headers: newHeaders, body: JSON.stringify({ revision, state: valid, monthlyRules }),
    });
    assert.equal((await writeNew(4, [{ ...rule, intervalMonths: 4 }])).status, 400);
    assert.equal((await write(4, [extended])).status, 426);
    const created = await (await writeNew(4, [extended])).json();
    assert.equal(created.scheduleIntervals, true);
    assert.equal(created.snapshot.revision, 5);
    assert.deepEqual(created.snapshot.monthlyRules, [extended]);
    // Do not hand incompatible schedules to old clients, including stale POST conflicts.
    assert.equal((await fetch(url, { headers: headers("a") })).status, 426);
    assert.equal((await write(4, [rule])).status, 426);
    assert.equal((await write(5, [])).status, 426);
    const exact = await (await fetch(url, { headers: newHeaders })).json();
    assert.deepEqual(exact.snapshot.monthlyRules, [extended]);
    assert.equal(exact.snapshot.revision, 5);
    assert.equal((await writeNew(5, [])).status, 200);
    assert.equal((await fetch(url, { headers: headers("a") })).status, 200);

  } finally {
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test("mail-disabled HTTP: same auth guards, sync, SSE and families without email verification", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-no-mail-http-"));
  const config = loadConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://unused", TELEGRAM_ENABLED: "false", AUTH_ENABLED: "true", AUTH_PUBLIC_URL: "https://api.example.com", AUTH_MAIL_MODE: "disabled" });
  const authStore = { session: async (token: string) => token === "x".repeat(43) ? null : ({ id: token[0]!, email: "test@example.com", displayName: "Тест", emailVerified: false }) } as unknown as AuthStore;
  const auth = new AuthService(authStore, config.auth!, async () => assert.fail("No email must be sent"));
  const finances = await LocalFinancialStore.open(join(directory, "finances.json"));
  const handler = createHandler(config, {} as Database, undefined, auth, finances);
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = (token: string) => ({ authorization: `Bearer ${token.repeat(43)}`, "content-type": "application/json" });
  try {
    assert.deepEqual(await (await fetch(base + "/v1/auth/capabilities")).json(), { emailEnabled: false });
    for (const route of ["/auth/verify", "/auth/reset"]) assert.equal((await fetch(base + route)).status, 404);
    for (const route of ["forgot-password", "resend-verification", "verify-email", "reset-password"]) assert.equal((await fetch(`${base}/v1/auth/${route}`, { method: "POST", headers: headers("a"), body: "{}" })).status, 404);
    assert.equal((await fetch(base + "/v1/sync")).status, 401);
    assert.equal((await fetch(base + "/v1/families", { headers: headers("x") })).status, 401);
    const stream = await fetch(base + "/v1/sync-events", { headers: headers("a"), signal: AbortSignal.timeout(5000) });
    assert.equal(stream.status, 200);
    const reader = stream.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "data: ready\n\n");
    const state = initialState();
    assert.equal((await fetch(base + "/v1/sync", { method: "POST", headers: headers("a"), body: JSON.stringify({ revision: 0, state }) })).status, 200);
    assert.equal(new TextDecoder().decode((await reader.read()).value), "data: changed\n\n");
    await reader.cancel();
    assert.equal((await (await fetch(base + "/v1/sync", { headers: headers("b") })).json()).snapshot, null);
    const created = await fetch(base + "/v1/families", { method: "POST", headers: headers("a"), body: JSON.stringify({ name: "Семья" }) });
    assert.equal(created.status, 200);
    const { family } = await created.json();
    assert.equal((await fetch(`${base}/v1/families/${family.id}/sync`, { headers: headers("b") })).status, 403);
    assert.equal((await fetch(`${base}/v1/families/${family.id}/sync`, { headers: headers("a") })).status, 200);
  } finally {
    handler.closeEvents(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
