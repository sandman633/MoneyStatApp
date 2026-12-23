import { test, expect } from "@playwright/test";

test("локальная база без API, перезапуск, отмена и перенос в заполненный аккаунт", async ({ page, request }, info) => {
  const calls: string[] = [];
  page.on("request", r => { if (r.url().includes("/v1/")) calls.push(r.url()); });
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  async function income(amount: string) {
    await click("Доход");
    await page.getByLabel("Сумма · RUB").fill(amount);
    await click("Сохранить");
    await expect(page.locator(".balance-card strong")).toContainText(amount);
  }
  await page.goto("/");
  await click("Продолжить без регистрации");
  await income("173");
  await page.reload();
  await expect(page.locator(".balance-card strong")).toContainText("173");
  await click("Настройки");
  await expect(page.locator(".financial-sync, .telegram-sync, .family-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Экспорт JSON" })).toBeVisible();
  expect(calls).toEqual([]);
  await click("Войти или создать аккаунт");
  const api = "http://127.0.0.1:8080";
  const email = `offline-${info.project.name}-${Date.now()}@example.com`;
  const password = "long enough test passphrase";
  expect((await request.post(api + "/v1/auth/register", { data: { email, password, displayName: "Локальный тест" } })).status()).toBe(202);
  const mailbox = await (await request.get(api + "/dev/mailbox")).text();
  const article = mailbox.split("<article>").find(x => x.includes(email))!;
  const token = /verify#token=([A-Za-z0-9_-]+)/.exec(article)![1];
  expect((await request.post(api + "/v1/auth/verify-email", { data: { token } })).ok()).toBe(true);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await click("Войти");
  await expect(page.locator(".account-notice")).toContainText("Синхронизировано");
  const remote = async () => {
    const bearer = await page.evaluate(() => JSON.parse(localStorage.getItem("moneystat.auth.v1")!).token);
    const result = await request.get(api + "/v1/sync", { headers: { Authorization: "Bearer " + bearer } });
    return (await result.json()).snapshot.state.entries.map((e: { amount: number }) => e.amount).sort();
  };
  expect(await remote()).toEqual([]);
  await income("200");
  await expect.poll(remote).toEqual([20000]);
  await click("Настройки");
  await click("Проверить перенос");
  await click("Отмена");
  expect(await remote()).toEqual([20000]);
  await click("Проверить перенос");
  await click("Объединить и отправить");
  await expect.poll(remote).toEqual([17300, 20000]);
  await click("Проверить перенос");
  await expect(page.getByText(/уже перенесена/)).toBeVisible();
  await click("Выйти из аккаунта");
  await click("Продолжить без регистрации");
  await expect(page.locator(".balance-card strong")).toContainText("173");
});
