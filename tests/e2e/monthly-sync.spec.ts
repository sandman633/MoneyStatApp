import { test, expect, type Page } from "@playwright/test";

test("один автоплатёж на срок при одновременном запуске двух офлайн-клиентов", async ({ page, browser, request }, info) => {
  const api = "http://127.0.0.1:8080";
  const email = `monthly-${info.project.name}-${Date.now()}@example.com`;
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
    await target.clock.setFixedTime(new Date(2027, 0, 3, 12));
    await target.goto("http://127.0.0.1:5173/");
    await expect(target.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const second = await context.newPage();
    await initialize(page);
    await initialize(second);
    const clients = [page, second];
    const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
    const snapshot = async () => (await (await request.get(`${api}/v1/sync`, {
      headers: { Authorization: `Bearer ${login.token}`, "X-MoneyStat-Schedule-Intervals": "1" },
    })).json()).snapshot;
    await Promise.all(clients.map(p => click(p, "Счета")));
    await click(page, "Новый автоплатёж");
    const panel = page.locator(".recurring");
    await panel.getByRole("combobox", { name: "Куда", exact: true }).selectOption({ index: 1 });
    await panel.getByLabel("Периодичность").selectOption("6");
    await panel.getByLabel("Категория").selectOption({ index: 1 });
    await panel.getByLabel("Сумма · RUB").fill("100");
    await panel.getByLabel("Число месяца").fill("15");
    await panel.getByLabel("Начать с месяца").fill("2027-01");
    await click(page, "Сохранить автоплатёж");
    await expect(second.locator(".recurring")).toContainText("15.01.2027");
    await click(second, "Пауза");
    await expect(panel).toContainText("На паузе");
    await click(page, "Продолжить");
    await expect(second.locator(".recurring")).toContainText("15.01.2027");
    const rule = (await snapshot()).monthlyRules[0];
    await Promise.all(clients.map(async p => {
      await p.route(`${api}/v1/sync`, route => route.abort());
      await p.clock.setFixedTime(new Date(2027, 0, 15, 12));
      await p.reload();
      await expect(p.locator(".entry")).toHaveCount(1);
      await expect(p.locator(".account-notice")).toContainText("офлайн");
    }));
    expect((await snapshot()).state.entries).toHaveLength(0);
    await Promise.all(clients.map(async p => {
      await p.unroute(`${api}/v1/sync`);
      await p.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(p.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
    }));
    const first = await snapshot();
    expect(first.state.entries).toHaveLength(1);
    expect(first.state.entries[0].id).toBe(`monthly:${rule.id}:2027-01`);
    expect(first.state.monthlyRules).toBeUndefined();
    expect(first.monthlyRules[0].nextMonth).toBe("2027-07");
    expect(first.monthlyRules[0].intervalMonths).toBe(6);
    await Promise.all(clients.map(async p => {
      await p.clock.setFixedTime(new Date(2028, 0, 20, 12));
      await p.reload();
      await expect(p.locator(".balance-card strong")).toContainText("300,00");
      await expect(p.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
      await click(p, "Счета");
      await expect(p.locator(".recurring")).toContainText("15.07.2028");
    }));
    await expect.poll(async () => (await snapshot()).state.entries.length).toBe(3);
    second.once("dialog", dialog => dialog.accept());
    await click(second, "Удалить");
    await expect(panel.locator(".recurring-item")).toHaveCount(0);
    expect((await snapshot()).state.entries).toHaveLength(3);
  } finally { await context.close(); }
});
