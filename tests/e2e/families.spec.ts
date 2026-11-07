import { test, expect, type Page } from "@playwright/test";
import { initialState } from "../../src/model";

test("семья: приглашение, роли, авторство, исключение и возврат счетов главе", async ({ page, browser, request }, info) => {
  test.setTimeout(60000);
  const api = "http://127.0.0.1:8080", suffix = `${info.project.name}-${Date.now()}`;
  const password = "a long family account password";
  async function account(label: string, name: string) {
    const email = `${label}-${suffix}@example.com`;
    expect((await request.post(`${api}/v1/auth/register`, { data: { email, password, displayName: name } })).status()).toBe(202);
    const mailbox = await (await request.get(`${api}/dev/mailbox`)).text();
    const article = mailbox.split("<article>").find((part) => part.includes(email))!;
    const token = /\/auth\/verify#token=([A-Za-z0-9_-]+)/.exec(article)![1];
    expect((await request.post(`${api}/v1/auth/verify-email`, { data: { token } })).status()).toBe(200);
    const login = await (await request.post(`${api}/v1/auth/login`, { data: { email, password } })).json();
    return { server: api, token: login.token as string, user: login.user, expiresAt: Date.now() + 86400000 };
  }
  const owner = await account("head", "Глава"), member = await account("member", "Участник");
  const privateState = initialState(); privateState.accounts[0].name = "Личная карта главы"; privateState.accounts[0].opening = 10000;
  expect((await request.post(`${api}/v1/sync`, { headers: { Authorization: `Bearer ${owner.token}` }, data: { revision: 0, state: privateState } })).status()).toBe(200);
  async function initialize(target: Page, session: typeof owner) {
    await target.addInitScript((session) => { if (!localStorage.getItem("moneystat.auth.v1")) localStorage.setItem("moneystat.auth.v1", JSON.stringify(session)); }, session);
    await target.goto("http://127.0.0.1:5173/");
    await expect(target.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
  }
  async function settings(target: Page) { await target.getByRole("button", { name: "Настройки", exact: true }).click(); }
  async function sync(target: Page) {
    if (!await target.locator(".financial-sync").evaluate((element) => (element as HTMLDetailsElement).open)) await target.locator(".financial-sync summary").click();
    await target.getByRole("button", { name: "Синхронизировать", exact: true }).click();
    await expect(target.locator(".account-notice")).toHaveText("Синхронизировано с сервером.");
  }
  async function income(target: Page, amount: string, note: string) {
    await target.getByRole("button", { name: "Обзор", exact: true }).click();
    await target.getByRole("button", { name: "Доход", exact: true }).click();
    await target.getByLabel("Сумма · RUB").fill(amount); await target.getByLabel("Заметка").fill(note);
    await target.getByRole("button", { name: "Сохранить", exact: true }).click(); await sync(target);
  }
  await initialize(page, owner); await settings(page);
  await page.getByLabel("Название своей семьи").fill("Наша семья");
  await page.getByRole("button", { name: "Создать семью", exact: true }).click();
  await expect(page.locator(".space-label")).toContainText("глава"); await sync(page); await settings(page);
  await page.getByRole("button", { name: "Загрузить счета для переноса", exact: true }).click();
  await page.getByRole("combobox", { name: "Переносимый счёт", exact: true }).selectOption(privateState.accounts[0].id);
  await page.getByRole("button", { name: "Предварительный просмотр переноса", exact: true }).click();
  await expect(page.locator(".family-preview")).toContainText("Личная карта главы");
  await page.getByRole("button", { name: "Подтвердить перенос счетов", exact: true }).click();
  await expect(page.locator(".family-preview")).toHaveCount(0);
  await page.getByRole("button", { name: "Пригласить участника", exact: true }).click();
  const token = await page.getByLabel("Созданный код приглашения").inputValue();
  const familyList = await (await request.get(`${api}/v1/families`, { headers: { Authorization: `Bearer ${owner.token}` } })).json();
  const familyId = familyList.families[0].id;
  const context = await browser.newContext({ viewport: info.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 1000 } });
  try {
    const other = await context.newPage(); await initialize(other, member); await settings(other);
    await other.getByLabel("Код приглашения", { exact: true }).fill(token);
    other.once("dialog", (dialog) => dialog.accept());
    await other.getByRole("button", { name: "Принять приглашение", exact: true }).click();
    await expect(other.locator(".space-label")).toContainText("участник"); await sync(other);
    await other.getByRole("button", { name: "Счета", exact: true }).click();
    await expect(other.getByRole("button", { name: "Новый счёт", exact: true })).toBeDisabled();
    await expect(other.getByLabel("Валюта счёта Общий счёт")).toBeDisabled();
    await expect(other.getByRole("button", { name: "Переименовать счёт" })).toHaveCount(0);
    await income(other, "125", "Запись участника");
    await other.getByRole("button", { name: "Редактировать операцию" }).click();
    await other.getByLabel("Сумма · RUB").fill("150"); await other.getByRole("button", { name: "Сохранить", exact: true }).click(); await sync(other);
    await income(page, "50", "Запись главы"); await sync(other);
    await expect(other.locator(".entry").filter({ hasText: "Запись главы" }).getByRole("button", { name: "Удалить операцию" })).toBeDisabled();
    const snapshot = await (await request.get(`${api}/v1/families/${familyId}/sync`, { headers: { Authorization: `Bearer ${member.token}` } })).json();
    const tampered = structuredClone(snapshot.snapshot.state); tampered.accounts[0].name = "Подмена";
    expect((await request.post(`${api}/v1/families/${familyId}/sync`, { headers: { Authorization: `Bearer ${member.token}` }, data: { revision: snapshot.snapshot.revision, state: tampered, userId: owner.user.id } })).status()).toBe(403);
    await other.route(`${api}/v1/families/${familyId}/sync`, (route) => route.abort());
    await other.getByRole("button", { name: "Доход", exact: true }).click();
    await other.getByLabel("Сумма · RUB").fill("25"); await other.getByLabel("Заметка").fill("Офлайн-запись до исключения");
    await other.getByRole("button", { name: "Сохранить", exact: true }).click();
    await settings(page); await page.getByRole("button", { name: "Обновить семьи" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Исключить Участник", exact: true }).click();
    await expect.poll(async () => (await request.get(`${api}/v1/families/${familyId}/sync`, { headers: { Authorization: `Bearer ${member.token}` } })).status()).toBe(403);
    await other.unroute(`${api}/v1/families/${familyId}/sync`);
    await other.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(other.locator(".space-label")).toHaveText("Личные счета");
    await expect(other.getByText(/Доступ к семье прекращён/)).toBeVisible();
    await settings(other);
    await other.getByRole("button", { name: "Обновить семьи", exact: true }).click();
    await other.getByRole("button", { name: "Копии недоступных семей", exact: true }).click();
    await expect(other.getByRole("button", { name: /Экспорт сохранённой копии/ })).toContainText("операций: 3");
    await page.getByRole("button", { name: "Удалить свою семью", exact: true }).click();
    await page.getByRole("button", { name: "Подтвердить удаление семьи и возврат счетов", exact: true }).click();
    await expect(page.locator(".space-label")).toHaveText("Личные счета");
    await expect(page.locator(".balance-card strong")).toContainText("300");
    const returned = await (await request.get(`${api}/v1/sync`, { headers: { Authorization: `Bearer ${owner.token}` } })).json();
    const memberEntry = returned.snapshot.state.entries.find((item: { note: string }) => item.note === "Запись участника");
    expect(returned.snapshot.entryAuthors[memberEntry.id]).toBe(member.user.id);
    expect((await request.get(`${api}/v1/families/${familyId}/sync`, { headers: { Authorization: `Bearer ${owner.token}` } })).status()).toBe(403);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/families-${info.project.name}.png`, fullPage: true });
  } finally { await context.close(); }
});
