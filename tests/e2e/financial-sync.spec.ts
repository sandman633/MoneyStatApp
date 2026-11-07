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
    await target.addInitScript((session) => localStorage.setItem("moneystat.auth.v1", JSON.stringify(session)), session);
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
    await add(page, "Расход", "10");
    await expect(page.locator(".account-notice")).toContainText("офлайн");
    await add(second, "Доход", "200");
    await expect(second.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    await page.unroute(`${api}/v1/sync`);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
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
    await page.clock.install();
    let periodicCalls = 0;
    page.on("request", (req) => { if (req.url() === `${api}/v1/sync`) periodicCalls++; });
    await page.clock.fastForward(300001);
    expect(periodicCalls).toBe(0);
    const unauthorized = await request.get(`${api}/v1/sync`);
    expect(unauthorized.status()).toBe(401);
  } finally { await secondContext.close(); }
});
