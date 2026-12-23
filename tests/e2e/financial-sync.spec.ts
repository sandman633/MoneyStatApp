import { test, expect, type Page } from "@playwright/test";

test("два устройства: обмен после записи, офлайн, очередь во время запроса и отсутствие опроса в простое", async ({ page, browser, request }, info) => {
  const api = "http://127.0.0.1:8080";
  const email = `sync-${info.project.name}-${Date.now()}@example.com`;
  const password = "a sufficiently long sync password";
  expect((await request.post(`${api}/v1/auth/register`, { data: { email, password, displayName: "Синхронизация" } })).status()).toBe(202);
  const mailbox = await (await request.get(`${api}/dev/mailbox`)).text();
  const article = mailbox.split("<article>").find((part) => part.includes(email))!;
  const token = /\/auth\/verify#token=([A-Za-z0-9_-]+)/.exec(article)![1];
  expect((await request.post(`${api}/v1/auth/verify-email`, { data: { token } })).status()).toBe(200);
  const login = await (await request.post(`${api}/v1/auth/login`, { data: { email, password } })).json();
  const session = { server: api, token: login.token, user: login.user, expiresAt: Date.now() + 86400000 };
  async function initialize(target: Page) {
    const credentials = target === page ? session :
      { ...session, token: (await (await request.post(`${api}/v1/auth/login`, { data: { email, password } })).json()).token };
    if (target !== page) expect(credentials.token).not.toBe(session.token);
    await target.addInitScript((session) => localStorage.setItem("moneystat.auth.v1", JSON.stringify(session)), credentials);
    await target.goto("http://127.0.0.1:5173/");
    await expect(target.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
  }
  async function add(target: Page, kind: "Доход" | "Расход", amount: string) {
    await target.getByRole("button", { name: kind, exact: true }).click();
    await target.getByLabel("Сумма · RUB").fill(amount);
    await target.getByRole("button", { name: "Сохранить", exact: true }).click();
  }
  async function sync(target: Page) {
    if (!await target.locator(".financial-sync").evaluate((element) => (element as HTMLDetailsElement).open)) await target.locator(".financial-sync summary").click();
    await target.getByRole("button", { name: "Синхронизировать", exact: true }).click();
  }
  await initialize(page);
  await add(page, "Доход", "100");
  await expect(page.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
  const secondContext = await browser.newContext({ viewport: info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 1000 } });
  try {
    const second = await secondContext.newPage();
    await initialize(second);
    await expect(second.locator(".balance-card strong")).toContainText("100");
    await page.route(`${api}/v1/sync`, (route) => route.abort());
    await sync(page);
    await expect(page.locator(".account-notice")).toContainText("офлайн");
    await add(page, "Расход", "110");
    await expect(page.locator(".account-notice")).toContainText("офлайн");
    // Force the stale-read interleaving: the second POST reaches the server
    // only after the first client has finished its entire reconnect cycle.
    let sendSecond!: () => void;
    const delayed = new Promise<void>(resolve => { sendSecond = resolve; });
    let secondPending = false;
    await second.route(`${api}/v1/sync`, async route => {
      if (route.request().method() === "POST") { secondPending = true; await delayed; }
      await route.continue();
    });
    await add(second, "Доход", "300");
    await expect.poll(() => secondPending).toBe(true);
    await page.unroute(`${api}/v1/sync`);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    await expect(page.locator(".balance-card strong")).toContainText("-10,00");
    sendSecond();
    await expect(second.locator(".balance-card strong")).toContainText("290");
    await expect(page.locator(".balance-card strong")).toContainText("290");
    await expect(page.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let held = false;
    await page.route(`${api}/v1/sync`, async (route) => {
      if (route.request().method() === "POST" && !held) { held = true; await gate; }
      await route.continue();
    });
    await add(page, "Доход", "5");
    await expect.poll(() => held).toBe(true);
    await add(page, "Доход", "7");
    release();
    await expect.poll(async () => {
      const remote = await (await request.get(`${api}/v1/sync`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
      return remote.snapshot.state.entries.length;
    }).toBe(5);
    await expect(page.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    await page.unroute(`${api}/v1/sync`);
    await expect(second.locator(".balance-card strong")).toContainText("302");
    // A committed response is lost. After restart the local entry must still
    // exist exactly once and the other open client must see the same balance.
    let lost = false;
    await page.route(`${api}/v1/sync`, async route => {
      if (lost) return route.abort();
      if (route.request().method() !== "POST") return route.continue();
      const committed = await route.fetch();
      expect(committed.status()).toBe(200);
      lost = true;
      await route.abort();
    });
    await add(page, "Расход", "2");
    await expect.poll(() => lost).toBe(true);
    await expect(page.locator(".account-notice")).toContainText("офлайн");
    await expect(second.locator(".balance-card strong")).toContainText("300");
    await page.unroute(`${api}/v1/sync`);
    await page.reload();
    await expect(page.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    await expect(page.locator(".balance-card strong")).toContainText("300");
    const result = await (await request.get(`${api}/v1/sync`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
    expect(result.snapshot.state.entries.map((e: {amount: number}) => e.amount).sort((a: number,b: number) => a-b))
      .toEqual([200, 500, 700, 10000, 11000, 30000]);
    await page.clock.install();
    let periodicCalls = 0;
    page.on("request", (req) => { if (req.url() === `${api}/v1/sync`) periodicCalls++; });
    await page.clock.fastForward(300001);
    expect(periodicCalls).toBe(0);
    const unauthorized = await request.get(`${api}/v1/sync`);
    expect(unauthorized.status()).toBe(401);
  } finally { await secondContext.close(); }
});
